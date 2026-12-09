// Read-only readiness probe. Does not send LINE messages or ask AI to judge a case.
require('@next/env').loadEnvConfig(process.cwd());
const load=require(require('node:path').resolve('scripts/pmh-runtime-loader.cjs'));
const {pmhDatabase}=load('lib/pmh-database.ts'),{pmhConfiguration}=load('lib/pmh-master.ts');
(async()=>{const db=pmhDatabase(),props=pmhConfiguration();
  const result={integrity:db.prepare('PRAGMA integrity_check').get().integrity_check,active:db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==='true',requests:db.prepare('SELECT count(*) n FROM pmh_requests').get().n,available:db.prepare("SELECT count(*) n FROM pmh_codes WHERE state='available'").get().n,held:db.prepare("SELECT count(*) n FROM pmh_codes WHERE state='held'").get().n,pendingReplication:db.prepare('SELECT count(*) n FROM pmh_replication WHERE synced=0').get().n,geminiConfigured:Boolean(props.GEMINI_API_KEY),lineConfigured:Boolean(props.LINE_TOKEN&&props.LINE_ADM_ID)};
  if(process.argv.includes('--connections')){
    async function status(url,headers){try{return(await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(15000)})).status;}catch{return 0;}}
    result.geminiStatus=props.GEMINI_API_KEY?await status('https://generativelanguage.googleapis.com/v1beta/models?key='+encodeURIComponent(props.GEMINI_API_KEY)):0;
    result.lineStatus=props.LINE_TOKEN?await status('https://api.line.me/v2/bot/info',{Authorization:'Bearer '+props.LINE_TOKEN}):0;
  }
  console.log(JSON.stringify(result));
})().catch(()=>{console.error('PMH readiness probe failed; no data was changed.');process.exitCode=1;});
