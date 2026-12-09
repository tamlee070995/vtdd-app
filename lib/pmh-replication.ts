import "server-only";
import { insertRows,selectRows } from "@/lib/supabase-rest";
import { pmhDatabase } from "@/lib/pmh-database";
import { encryptPmhPayload } from "@/lib/pmh-crypto";
let running=false;
let registered="";
export async function registerPmhBaseline(db=pmhDatabase()){
  const databaseId=String(db.prepare("SELECT value FROM pmh_settings WHERE key='database_id'").get()?.value||"");
    if(!/^[a-f0-9]{32}$/.test(databaseId))throw Error("PMH_DATABASE_ID_INVALID");
  if(registered!==databaseId){
      const baseline=JSON.parse(String(db.prepare("SELECT value FROM pmh_settings WHERE key='source_snapshot'").get()?.value||"{}"));
      if(process.env.NODE_ENV==="production"&&baseline.frozen!==true)throw Error("PMH_SOURCE_NOT_FROZEN");
      if(!/^[a-f0-9]{64}$/.test(baseline.digest||""))throw Error("PMH_BASELINE_MISSING");
      const key="PMH_V2_CURRENT_DATABASE",value=JSON.stringify({schema:1,databaseId,sourceDigest:baseline.digest,importedAt:baseline.importedAt});
      try{await insertRows("system_settings",[{key,value,type:"PMH_MANIFEST",updated_at_text:new Date().toISOString(),updated_by:"PMH_REPLICATION"}],{returning:"minimal",signal:AbortSignal.timeout(8000)});}
      catch(error){if(!/23505|duplicate key/i.test(String(error)))throw error;const rows=await selectRows<{value:string}>("system_settings",{select:"value",filters:{key:`eq.${key}`},limit:1,signal:AbortSignal.timeout(8000)});const existing=rows.length?JSON.parse(rows[0].value):null;if(existing?.databaseId!==databaseId||existing?.sourceDigest!==baseline.digest)throw Error("PMH_DATABASE_ID_CONFLICT");}
      registered=databaseId;
    }
  return databaseId;
}
/** Append-only remote events, using the website's existing private Supabase store. */
export async function drainPmhReplication(){
  if(running||!process.env.PMH_DATABASE_PATH)return;const db=pmhDatabase();
  if(db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value!=="true")return;
  running=true;
  try{
    const databaseId=await registerPmhBaseline(db);
    const events=db.prepare("SELECT seq,payload FROM pmh_replication WHERE synced=0 ORDER BY seq LIMIT 30").all();
    for(const event of events){
      const key=`PMH_V2_EVENT_${databaseId}_${String(event.seq).padStart(12,"0")}`;
      // Persist the randomized ciphertext before sending so a retry can compare
      // exactly with the append-only remote row, including after process restart.
      db.prepare("UPDATE pmh_replication SET remote_value=? WHERE seq=? AND remote_value IS NULL").run(encryptPmhPayload(String(event.payload)),Number(event.seq));
      const value=String(db.prepare("SELECT remote_value FROM pmh_replication WHERE seq=?").get(Number(event.seq))?.remote_value||"");
      try{await insertRows("system_settings",[{key,value,type:"PMH_EVENT",updated_at_text:new Date().toISOString(),updated_by:"PMH_REPLICATION"}],{returning:"minimal",signal:AbortSignal.timeout(8000)});}
      catch(error){
        if(!/23505|duplicate key/i.test(String(error)))break;
        // Never overwrite a different event after a mistaken restore/sequence reuse.
        const existing=await selectRows<{value:string}>("system_settings",{select:"value",filters:{key:`eq.${key}`},limit:1,signal:AbortSignal.timeout(8000)});
        if(existing.length!==1||existing[0].value!==value)break;
      }
      db.prepare("UPDATE pmh_replication SET synced=1 WHERE seq=? AND remote_value=?").run(Number(event.seq),value);
    }
  }finally{running=false;}
}
