import type { DatabaseSync } from "node:sqlite";
import { pmhTransaction } from "./pmh-database";

const tables=["pmh_settings","pmh_codes","pmh_requests","pmh_events","pmh_operations","pmh_jobs","pmh_outbox","pmh_blocks","pmh_replication"] as const;
type Row=Record<string,string|number|null>;
export type PmhSnapshot={schema:1;createdAt:string;databaseId:string;tables:Record<string,Row[]>};
/** A single SQLite transaction: requests, stock and audit always describe the same commit. */
export function snapshotPmh(db:DatabaseSync):PmhSnapshot {
  return pmhTransaction(db,()=>({schema:1,createdAt:new Date().toISOString(),databaseId:String(db.prepare("SELECT value FROM pmh_settings WHERE key='database_id'").get()?.value||""),tables:Object.fromEntries(tables.map(table=>[table,db.prepare(`SELECT * FROM ${table}`).all() as Row[]]))}));
}
function writeRow(db:DatabaseSync,table:typeof tables[number],row:Row,upsert=false){
  if ((table==="pmh_codes"||table==="pmh_requests") && !("cycle" in row)) row={...row,cycle:""};
  const columns=db.prepare(`PRAGMA table_info(${table})`).all().map(c=>String(c.name));
  if(Object.keys(row).length!==columns.length||columns.some(c=>!(c in row)))throw Error("PMH_RECOVERY_SCHEMA_MISMATCH");
  const names=columns.join(","),params=columns.map(()=>"?").join(",");
  db.prepare(`INSERT ${upsert?"OR REPLACE ":""}INTO ${table}(${names}) VALUES(${params})`).run(...columns.map(c=>row[c]));
}
/** Restore is offline and refuses any existing book. Activation is a separate operator step. */
export function restorePmhSnapshot(db:DatabaseSync,snapshot:PmhSnapshot){
  if(snapshot.schema!==1||!/^[a-f0-9]{32}$/.test(snapshot.databaseId))throw Error("PMH_BACKUP_INVALID");
  for(const table of tables.filter(t=>t!=="pmh_settings"))if(Number(db.prepare(`SELECT count(*) n FROM ${table}`).get()?.n))throw Error("PMH_RESTORE_REQUIRES_EMPTY_DATABASE");
  if(db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==="true")throw Error("PMH_RESTORE_REQUIRES_INACTIVE_DATABASE");
  pmhTransaction(db,()=>{
    db.prepare("DELETE FROM pmh_settings").run();
    for(const table of tables){
      if(!Array.isArray(snapshot.tables[table]))throw Error("PMH_BACKUP_TABLE_MISSING");
      for(const row of snapshot.tables[table])writeRow(db,table,table==="pmh_settings"&&row.key==="active"?{...row,value:"false"}:row);
    }
    if(db.prepare("SELECT value FROM pmh_settings WHERE key='database_id'").get()?.value!==snapshot.databaseId)throw Error("PMH_BACKUP_ID_MISMATCH");
    db.prepare("INSERT OR REPLACE INTO pmh_settings VALUES('active','false')").run();
    db.prepare("UPDATE pmh_requests SET claimed_by='',claim_until=0").run();
    db.prepare("UPDATE pmh_jobs SET lease_until=0").run();
  });
}
type EventPayload={schema:number;databaseId:string;seq:number;event:Row;request:Row|null;codes:Row[];blocks?:Row[];configuration?:string;settingsRows?:Row[];purgedCycle?:string};
/** Call in ascending sequence order with decrypted, authenticated remote events. */
export function replayPmhEvent(db:DatabaseSync,payloadText:string,ciphertext:string){
  if(db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==="true")throw Error("PMH_REPLAY_REQUIRES_INACTIVE_DATABASE");
  const p=JSON.parse(payloadText) as EventPayload;
  if(p.schema!==1||p.databaseId!==db.prepare("SELECT value FROM pmh_settings WHERE key='database_id'").get()?.value||!Number.isSafeInteger(p.seq)||p.seq<1||p.event.seq!==p.seq)throw Error("PMH_REPLAY_EVENT_INVALID");
  return pmhTransaction(db,()=>{
    const old=db.prepare("SELECT * FROM pmh_events WHERE seq=?").get(p.seq);
    if(old){if(JSON.stringify(old)!==JSON.stringify(p.event))throw Error("PMH_REPLAY_EVENT_CONFLICT");return false;}
    if(p.seq<=Number(db.prepare("SELECT max(seq) n FROM pmh_events").get()?.n||0))throw Error("PMH_REPLAY_OUT_OF_ORDER");
    if(p.request)writeRow(db,"pmh_requests",p.request,true);
    for(const row of p.codes)writeRow(db,"pmh_codes",row,true);
    if(p.blocks){db.prepare("DELETE FROM pmh_blocks").run();for(const row of p.blocks)writeRow(db,"pmh_blocks",row);}
    if(p.configuration!==undefined)db.prepare("INSERT OR REPLACE INTO pmh_settings VALUES('configuration',?)").run(p.configuration);
    if(p.settingsRows)for(const row of p.settingsRows)writeRow(db,"pmh_settings",row,true);
    if(p.purgedCycle){
      db.prepare("DELETE FROM pmh_codes WHERE cycle=?").run(p.purgedCycle);
      db.prepare("DELETE FROM pmh_jobs WHERE request_id IN (SELECT id FROM pmh_requests WHERE cycle=?)").run(p.purgedCycle);
    }
    writeRow(db,"pmh_events",p.event);
    db.prepare("INSERT INTO pmh_replication(seq,payload,remote_value,synced) VALUES(?,?,?,1)").run(p.seq,payloadText,ciphertext);
    if(p.request){
      db.prepare("UPDATE pmh_requests SET claimed_by='',claim_until=0 WHERE id=?").run(p.request.id);
      const current=db.prepare("SELECT value FROM pmh_settings WHERE key='monthly_current'").get()?.value??"";
      if(p.request.status==="Pending" && (p.request.cycle??"")===current)db.prepare("INSERT OR IGNORE INTO pmh_jobs(request_id,next_at) VALUES(?,?)").run(p.request.id,Date.now());
      else db.prepare("DELETE FROM pmh_jobs WHERE request_id=?").run(p.request.id);
    }
    return true;
  });
}
