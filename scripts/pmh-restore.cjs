// Creates a NEW inactive book, never restores over a running database.
const fs=require('node:fs'),path=require('node:path');
require('@next/env').loadEnvConfig(process.cwd());
const load=require('./pmh-runtime-loader.cjs');
const {openPmhDatabase}=load('lib/pmh-database.ts'),{restorePmhSnapshot,replayPmhEvent}=load('lib/pmh-recovery.ts'),{decryptPmhPayload}=load('lib/pmh-crypto.ts');
const [backup,output]=process.argv.slice(2);
if(!backup||!output||fs.existsSync(output))throw Error('Usage: node scripts/pmh-restore.cjs <private-backup.json> <new.sqlite> [--remote]');
const input=JSON.parse(fs.readFileSync(backup,'utf8'));if(input.pmhNative?.schema!==1||!input.pmhNative.encrypted?.startsWith('enc:v1:'))throw Error('Encrypted native PMH backup required');
const plaintext=decryptPmhPayload(input.pmhNative.encrypted);if(!plaintext)throw Error('Cannot decrypt backup; use the matching FIELD_ENCRYPTION_KEY');
const snapshot=JSON.parse(plaintext),db=openPmhDatabase(path.resolve(output));
(async()=>{try{
  restorePmhSnapshot(db,snapshot);let replayed=0;
  if(process.argv.includes('--remote')){
    const {selectRows}=load('lib/supabase-rest.ts');
    const rows=await selectRows('system_settings',{select:'value',filters:{key:'eq.PMH_V2_CURRENT_DATABASE'},limit:1,signal:AbortSignal.timeout(15000)});
    const manifest=rows.length?JSON.parse(rows[0].value):null,baseline=JSON.parse(db.prepare("SELECT value FROM pmh_settings WHERE key='source_snapshot'").get()?.value||'{}');
    if(manifest?.databaseId!==snapshot.databaseId||manifest?.sourceDigest!==baseline.digest)throw Error('Remote baseline mismatch; restored book remains inactive');
    const prefix='PMH_V2_EVENT_'+snapshot.databaseId+'_';
    for(let offset=0;;offset+=500){const events=await selectRows('system_settings',{select:'key,value',filters:{key:'like.'+prefix+'*'},order:'key.asc',offset,limit:500,signal:AbortSignal.timeout(20000)});for(const event of events){if(!new RegExp('^'+prefix+'[0-9]{12}$').test(event.key)||!event.value.startsWith('enc:v1:'))throw Error('Invalid remote event');const decrypted=decryptPmhPayload(event.value);if(!decrypted)throw Error('Remote event authentication failed');const p=JSON.parse(decrypted);if(String(p.seq).padStart(12,'0')!==event.key.slice(prefix.length))throw Error('Remote event key mismatch');if(replayPmhEvent(db,decrypted,event.value))replayed++;}if(events.length<500)break;}
  }
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Restored integrity check failed');
  console.log(JSON.stringify({restored:true,active:false,replayed,requests:db.prepare('SELECT count(*) n FROM pmh_requests').get().n}));
}finally{db.close();}})().catch(()=>{console.error('PMH restore did not finish. The destination remains inactive. Keep the original backup and inspect the restore before activation.');process.exitCode=1;});
