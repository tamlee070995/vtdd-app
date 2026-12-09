// Run from the prepared release as vtdd, AFTER GAS has stopped and the final
// source has been imported. Never call from a browser or during a rehearsal.
const fs=require('node:fs'),path=require('node:path');
require('@next/env').loadEnvConfig(process.cwd());
const load=require(path.resolve('scripts/pmh-runtime-loader.cjs'));
const {openPmhDatabase}=load('lib/pmh-database.ts'),{decryptPmhPayload}=load('lib/pmh-crypto.ts'),{snapshotPmh}=load('lib/pmh-recovery.ts'),{registerPmhBaseline}=load('lib/pmh-replication.ts');
const backup=process.argv[2];
if(!process.argv.includes('--gas-stopped')||!process.argv.includes('--offsite-backup-confirmed')||!backup)throw Error('Require a verified private backup, --gas-stopped and --offsite-backup-confirmed');
const filename=process.env.PMH_DATABASE_PATH,config=process.env.PMH_CONFIG_PATH;
if(!filename||!path.isAbsolute(filename)||!fs.existsSync(filename)||!config||!path.isAbsolute(config)||!fs.existsSync(config))throw Error('Persistent PMH paths required');
const db=openPmhDatabase(filename);
(async()=>{try{
  if(db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==='true')throw Error('Book already active');
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Integrity check failed');
  const baseline=JSON.parse(db.prepare("SELECT value FROM pmh_settings WHERE key='source_snapshot'").get()?.value||'{}');
  if(baseline.frozen!==true)throw Error('GAS source was not frozen for this import');
  if(!baseline.importedAt||Date.now()-Date.parse(baseline.importedAt)>1800000)throw Error('Final import must be recent; source must still be frozen');
  const wrapped=JSON.parse(fs.readFileSync(backup,'utf8')),saved=JSON.parse(decryptPmhPayload(wrapped.pmhNative.encrypted)),current=snapshotPmh(db);
  if(saved.databaseId!==current.databaseId)throw Error('Backup belongs to another book');
  for(const table of ['pmh_settings','pmh_codes','pmh_requests','pmh_events','pmh_blocks'])if(JSON.stringify(saved.tables[table])!==JSON.stringify(current.tables[table]))throw Error('Book changed after the verified backup');
  const properties=JSON.parse(fs.readFileSync(config,'utf8'));if(!properties.complete||!properties.properties)throw Error('Complete native configuration required');
  if(Number(db.prepare("SELECT count(*) n FROM pmh_codes WHERE state='available' AND request_id IS NOT NULL").get().n))throw Error('Available inventory has an allocation');
  await registerPmhBaseline(db);
  db.prepare("INSERT OR REPLACE INTO pmh_settings VALUES('active','true')").run();
  console.log(JSON.stringify({activated:true,requests:current.tables.pmh_requests.length,codes:current.tables.pmh_codes.length}));
}finally{db.close();}})().catch(()=>{console.error('PMH activation did not finish. Keep GAS stopped and check the inactive native book before retrying.');process.exitCode=1;});
