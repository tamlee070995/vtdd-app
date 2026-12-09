const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),{randomUUID}=require('node:crypto'),{Worker}=require('node:worker_threads');
const cache=new Map();function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);const m={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>n.startsWith('@/')?load(n.slice(2)+'.ts'):n.startsWith('.')?load(path.resolve(path.dirname(file),n+'.ts')):require(n),m,m.exports);cache.set(file,m.exports);return m.exports;}
test('two independent workers contend for the final PIN and only one transaction commits',async()=>{
  const dir=path.resolve('.codex-run/pmh-race-'+randomUUID());assert.ok(dir.startsWith(path.resolve('.codex-run')+path.sep));fs.mkdirSync(dir,{recursive:true});const filename=path.join(dir,'test.sqlite');
  const {openPmhDatabase}=load('lib/pmh-database.ts'),store=load('lib/pmh-store.ts'),db=openPmhDatabase(filename);
  const file={url:'https://example.invalid/test.jpg',type:'image/jpeg',name:'test.jpg'};
  const body={imei:'490154203237518',imeiMoi:'356938035643809',modelCu:'Máy thử',modelMoi:'Máy mới',loaiYeuCau:'NgoaiDS',doiThu:'',loaiThuVao:'',soTienDoiThu:0,images:Array(6).fill(file),imeiMoiImage:file};
  db.prepare("INSERT INTO pmh_settings VALUES('active','true')").run();db.prepare("INSERT INTO pmh_codes(pin,denomination,suffix,state) VALUES('LAST-TEST-PIN','500K MNDS','MNDS','available')").run();
  const people=[{id:'101',name:'NV A',store:'1',review:true,manage:false},{id:'102',name:'NV B',store:'1',review:true,manage:false}];
  const records=people.map((actor,i)=>{const form=i?{...body,imei:body.imeiMoi,imeiMoi:body.imei}:body;const r=store.createPmh(form,actor,randomUUID(),false,db);store.claimPmh(r.id,actor,db);return r;});
  const workers=[];
  try{
    const ready=[];
    const outcomes=people.map((actor,index)=>new Promise((resolve,reject)=>{
      let markReady;ready.push(new Promise(r=>markReady=r));
      const code=`const fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),{randomUUID}=require('node:crypto'),{parentPort,workerData}=require('node:worker_threads'),cache=new Map();const load=${load.toString()};const {openPmhDatabase}=load('lib/pmh-database.ts'),store=load('lib/pmh-store.ts'),db=openPmhDatabase(workerData.filename);parentPort.on('message',()=>{try{const result=store.decidePmh(workerData.id,workerData.actor,randomUUID(),{kind:'approve',denomination:'500K MNDS',eligibilityVerified:true},db);parentPort.postMessage({done:true,pin:result.pin});}catch(e){parentPort.postMessage({done:true,error:e.message});}finally{db.close();parentPort.close();}});parentPort.postMessage({ready:true});`;
      const worker=new Worker(code,{eval:true,workerData:{filename,id:records[index].id,actor}});workers.push(worker);
      worker.on('message',m=>{if(m.ready)markReady();if(m.done)resolve(m);});worker.on('error',reject);worker.on('exit',code=>{if(code)reject(Error('worker failed'));});
    }));
    await Promise.all(ready);for(const w of workers)w.postMessage('go');const results=await Promise.all(outcomes);
    assert.equal(results.filter(r=>r.pin==='LAST-TEST-PIN').length,1);assert.equal(results.filter(r=>r.error).length,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pmh_requests WHERE status='Approved'").get().n,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pmh_events WHERE event='APPROVED'").get().n,1);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{for(const w of workers)await w.terminate();db.close();for(const suffix of ['','-wal','-shm']){const target=filename+suffix;if(fs.existsSync(target))fs.unlinkSync(target);}fs.rmdirSync(dir);}
});
