// Import into an INACTIVE, EMPTY native PMH database. Does not touch Google/GAS.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),ts=require('typescript');
const loaded=new Map();function load(file){file=path.resolve(file);if(loaded.has(file))return loaded.get(file);const m={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>n.startsWith('@/')?load(n.slice(2)+'.ts'):n.startsWith('.')?load(path.resolve(path.dirname(file),n+'.ts')):require(n),m,m.exports);loaded.set(file,m.exports);return m.exports;}
const {openPmhDatabase,pmhTransaction}=load('lib/pmh-database.ts'),{planPmhImport}=load('lib/pmh-import-plan.ts');
const snapshotPath=process.argv[2],databasePath=process.argv[3];
if(!snapshotPath||!databasePath)throw Error('Usage: node scripts/import-pmh-snapshot.cjs <source.snapshot.json> <new-database.sqlite> [--hold-duplicate-pin]');
if(process.env.NODE_ENV==='production'&&!process.argv.includes('--source-frozen')&&!process.argv.includes('--rehearsal'))throw Error('Production import requires --source-frozen or an explicitly inactive --rehearsal');
const snapshot=JSON.parse(fs.readFileSync(snapshotPath,'utf8'));
if(snapshot.spreadsheetId!=='1AzRRPdXR6RMk5Ej9T0GRdozn4jaC13XORBM0eHIkrK8')throw Error('Wrong PMH source');
const plan=planPmhImport(snapshot.requests,snapshot.pins);
const blockers=plan.blockers.filter(b=>!(b.type==='PIN_ASSIGNED_TWICE'&&process.argv.includes('--hold-duplicate-pin')));
if(blockers.length)throw Error('Import blocked: '+blockers.map(b=>b.type).join(','));
function sourceTime(value){const raw=String(value||'').trim();if(/^\d{4}-\d{2}-\d{2}/.test(raw)){const d=new Date(/[zZ]|[+-]\d\d:\d\d$/.test(raw)?raw:raw.replace(' ','T')+'+07:00');if(Number.isFinite(d.getTime()))return d.toISOString();}const m=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);if(m){const d=new Date(`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}T${m[4].padStart(2,'0')}:${m[5]}:${m[6]||'00'}+07:00`);if(Number.isFinite(d.getTime()))return d.toISOString();}throw Error('Unsupported source timestamp; preserve source and review before import');}
const propertiesArg=process.argv.indexOf('--properties');
if(process.env.NODE_ENV==='production'&&propertiesArg<0)throw Error('Production import requires a complete source properties export');
let sourceProperties={};
if(propertiesArg>=0){const config=JSON.parse(fs.readFileSync(process.argv[propertiesArg+1],'utf8'));if(!config.complete||config.project!=='1Q5K8JPs-JseLYhZGZkwPm88ei7B6jDVPwR_b_vEj5uuFRFEfHDTuKaJO')throw Error('Wrong or incomplete properties export');sourceProperties=config.properties;}
function sourceMap(key){const map=JSON.parse(sourceProperties[key]||'{}');if(!map||typeof map!=='object'||Array.isArray(map))throw Error('Invalid source guard map');return map;}
const approvedAt=sourceMap('TCDM_SPAM_APPROVED_AT_V1');
const db=openPmhDatabase(path.resolve(databasePath));
try{
  if(Number(db.prepare('SELECT count(*) AS n FROM pmh_requests').get().n)||Number(db.prepare('SELECT count(*) AS n FROM pmh_codes').get().n))throw Error('Destination must be empty; never overwrite an existing PMH book');
  if(db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==='true')throw Error('Destination must be inactive');
  pmhTransaction(db,()=>{
    const code=db.prepare('INSERT INTO pmh_codes(pin,denomination,suffix,state,source_row,historical,notes) VALUES(?,?,?,?,?,?,?)');
    for(const item of plan.codes)code.run(item.pin,item.denomination,item.suffix,item.state,item.sourceRow,Number(item.historical),JSON.stringify(item.notes));
    const request=db.prepare('INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,is_event,created_at,status,body,pin,denomination,reason,reject_slots,deadline,completed,source_row,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for(const item of plan.requests){
      const r=item.values,id='legacy-'+item.sourceRow,flow=r[18]||'NgoaiDS',created=sourceTime(r[0]);
      const file=url=>({url,type:'image/jpeg',name:'Hồ sơ lưu từ bản cũ'});
      const body={imei:r[3],imeiMoi:r[24],modelCu:r[16],modelMoi:r[17],loaiYeuCau:flow,doiThu:r[21],loaiThuVao:r[22],soTienDoiThu:Number(r[23].replace(/[^0-9]/g,''))||0,images:r.slice(4,flow==='ChienGia'?9:10).map(file),imeiMoiImage:file(r[25])};
      const slots=(r[19].match(/[1-6]/g)||[]).map(Number),deadline=r[20]?Date.parse(r[20]):0;
      if(r[10]==='Rejected_Soft'&&(!Number.isFinite(deadline)||!deadline))throw Error('Soft reject deadline needs review');
      request.run(id,r[2],r[1],r[3],r[24],flow,Number(/-event$/i.test(r[15])),created,r[10]||'Pending',JSON.stringify(body),r[11],r[15],r[12],JSON.stringify(slots),deadline||0,Number(r[14]==='Done'),item.sourceRow,JSON.stringify(item.notes));
      db.prepare('INSERT INTO pmh_events(request_id,actor,event,created_at,detail) VALUES(?,?,?,?,?)').run(id,'MIGRATION','IMPORTED',new Date().toISOString(),JSON.stringify({sourceRow:item.sourceRow,sourceReviewer:r[13],sourceTime:r[0],notes:item.notes}));
      if(r[10]==='Pending')db.prepare('INSERT INTO pmh_jobs(request_id,next_at) VALUES(?,?)').run(id,Date.now());
      if(r[10]==='Approved'&&approvedAt[String(item.sourceRow)]){const time=Number(approvedAt[String(item.sourceRow)]);if(!Number.isFinite(time)||time<1)throw Error('Invalid approval time');db.prepare('INSERT INTO pmh_events(request_id,actor,event,created_at,detail) VALUES(?,?,?,?,?)').run(id,'MIGRATION','APPROVED',new Date(time).toISOString(),JSON.stringify({sourceApprovalTime:true}));}
      if(r[10]==='Approved'&&r[11])db.prepare("UPDATE pmh_codes SET request_id=? WHERE pin=? AND state='used' AND request_id IS NULL").run(id,r[11]);
    }
    for(const [kind,key] of [['user','TCDM_SPAM_USERS_V1'],['store','TCDM_SPAM_STORES_V1']])for(const [identifier,item] of Object.entries(sourceMap(key))){if(!/^[0-9]{1,15}$/.test(identifier)||!item||typeof item!=='object')throw Error('Invalid blocked identity');const date=item.blockedAt?new Date(item.blockedAt).toISOString():new Date().toISOString();db.prepare('INSERT INTO pmh_blocks(kind,identifier,note,by_actor,created_at) VALUES(?,?,?,?,?)').run(kind,identifier,String(item.note||''),String(item.blockedBy||'MIGRATION'),date);}
    db.prepare("INSERT OR REPLACE INTO pmh_settings(key,value) VALUES('active','false')").run();
    db.prepare("INSERT OR REPLACE INTO pmh_settings(key,value) VALUES('source_snapshot',?)").run(JSON.stringify({frozen:process.argv.includes('--source-frozen'),digest:crypto.createHash('sha256').update(JSON.stringify({requests:snapshot.requests,pins:snapshot.pins})).digest('hex'),observedAt:snapshot.observedAt,importedAt:new Date().toISOString()}));
  });
  console.log(JSON.stringify({active:false,imported:plan.summary,integrity:db.prepare('PRAGMA integrity_check').get().integrity_check}));
}finally{db.close();}
