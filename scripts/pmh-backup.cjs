// Run as the website user. Never prints records, tokens or decrypted settings.
const fs=require('node:fs'),path=require('node:path');
require('@next/env').loadEnvConfig(process.cwd());
const load=require('./pmh-runtime-loader.cjs');
const {openPmhDatabase}=load('lib/pmh-database.ts'),{snapshotPmh}=load('lib/pmh-recovery.ts'),{encryptPmhPayload}=load('lib/pmh-crypto.ts');
const [source,output]=process.argv.slice(2);if(!source||!output||!fs.existsSync(source)||path.resolve(source)===path.resolve(output))throw Error('Usage: node scripts/pmh-backup.cjs <existing.sqlite> <new-private-backup.json>');
const db=openPmhDatabase(path.resolve(source));
try{const snapshot=snapshotPmh(db);fs.writeFileSync(output,JSON.stringify({pmhNative:{schema:1,encrypted:encryptPmhPayload(JSON.stringify(snapshot))}}),{mode:0o600,flag:'wx'});console.log(JSON.stringify({saved:true,requests:snapshot.tables.pmh_requests.length,events:snapshot.tables.pmh_events.length}));}finally{db.close();}
