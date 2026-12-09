const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),{NextRequest}=require('next/server'),{randomUUID}=require('node:crypto');
const base=require('../scripts/pmh-runtime-loader.cjs'),{openPmhDatabase}=base('lib/pmh-database.ts');
function fixture({configuration={},listedModel=false,allowUploads=false}={}){
  const db=openPmhDatabase(':memory:');db.prepare("INSERT INTO pmh_settings VALUES('active','true')").run();let actor={id:'123',name:'NV',store:'001',review:false,manage:false},uploads=0;const cache=new Map();
  const contract=base('lib/pmh-contract.ts');
  const fingerprint=file=>({url:'',name:file.name,type:file.type,digest:'test-digest'});
  const stubs={'server-only':{},'next/server':{...require('next/server'),after:()=>{}},'@/lib/pmh-contract':contract,'@/lib/pmh-engine':base('lib/pmh-engine.ts'),'@/lib/pmh-auth':{currentPmhActor:async()=>actor},'@/lib/pmh-database':{...base('lib/pmh-database.ts'),pmhDatabase:()=>db},'@/lib/pmh-master':{getPmhMaster:async()=>({tables:{model_moi:[['tensanphamdoilen'],['Máy thử']],model_cu:listedModel?[['tensanphamthuvao','bonho'],['Apple iPhone 13','4GB/128GB']]:[['Model'],[' Máy cũ thử '],['Máy cũ thử'],['']]}}),pmhConfiguration:()=>configuration,pmhIdentity:()=>({store:'001',isEvent:false})},'@/lib/pmh-files':{checkPmhUpload:(file,imageOnly)=>{if(imageOnly&&!file?.type.startsWith('image/'))throw new contract.PmhError('Ảnh không đúng định dạng.');return file;},pmhFileFingerprint:fingerprint,uploadPmhFile:async file=>{uploads++;if(!allowUploads)throw Error('Unexpected upload');return {...fingerprint(file),url:'fixture-'+uploads};}},'@/lib/pmh-replication':{drainPmhReplication:async()=>{}},'@/lib/pmh-settings':{assertPmhWindow:()=>{},publicPmhSettings:()=>{throw new contract.PmhError('Forbidden',403);}}};
  function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);const box={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(n=>n in stubs?stubs[n]:n.startsWith('@/')?load(n.slice(2)+'.ts'):n.startsWith('.')?load(path.resolve(path.dirname(file),n+'.ts')):require(n),box,box.exports);cache.set(file,box.exports);return box.exports;}
  const api=load('app/api/pmh/route.ts');
  const request=(body,origin='https://vienthongdidong.com',query='')=>new NextRequest('https://vienthongdidong.com/api/pmh'+query,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({...body,operationId:randomUUID()})});
  return{db,api,exportApi:load('app/api/pmh/export/route.ts'),request,actor:next=>{actor=next;},uploads:()=>uploads};
}
test('public API denies cross-origin writes and staff review, import, block and settings access',async()=>{const f=fixture();try{assert.equal((await f.api.POST(f.request({action:'claim',id:'x'},'https://foreign.example'))).status,403);for(const action of ['approve','import','block','rerun-ai'])assert.equal((await f.api.POST(f.request({action,id:'x',kind:'user',identifier:'999',note:'test',codes:[]}))).status,403);for(const op of ['blocks','settings','events'])assert.equal((await f.api.GET(new NextRequest('https://vienthongdidong.com/api/pmh?op='+op))).status,403);assert.equal(f.uploads(),0);}finally{f.db.close();}});
test('an inactive staging book rejects writes before any attachment upload',async()=>{const f=fixture();try{f.db.prepare("UPDATE pmh_settings SET value='false' WHERE key='active'").run();const response=await f.api.POST(f.request({action:'submit',form:{}}));assert.equal(response.status,503);assert.equal((await response.json()).code,'PMH_NOT_ACTIVE');assert.equal(f.uploads(),0);assert.equal(f.db.prepare('SELECT count(*) n FROM pmh_requests').get().n,0);}finally{f.db.close();}});

const photo={name:'anh.jpg',type:'image/jpeg'};
const twoPhotos={imei:'490154203237518',imeiMoi:'356938035643809',modelCu:'iPhone 13',ramRomCu:'4GB/128GB',modelMoi:'Máy thử',loaiYeuCau:'NgoaiDS',images:[photo,photo],imeiMoiImage:photo};

test('automatic IMEI checks remain read-only and can run during a staff write',async()=>{
  const f=fixture();
  const busy=globalThis.__vtddPmhPostBusy??=new Set();
  busy.add('123');
  const request=body=>f.api.POST(f.request(body,undefined,'?op=preflight'));
  try{
    const allowed=await request({action:'preflight',imei:twoPhotos.imei});
    assert.equal(allowed.status,200);
    assert.match((await allowed.json()).message,/Có thể tiếp tục gởi/);
    assert.equal((await request({action:'submit',form:twoPhotos})).status,400);
    assert.equal((await request({action:'preflight',imei:twoPhotos.imei,extra:'x'.repeat(1100)})).status,413);
    assert.equal(busy.has('123'),true);
    assert.equal(f.uploads(),0);
  }finally{busy.delete('123');f.db.close();}
});

test('manually entered RAM and ROM are stored in the same format as the suggested options',async()=>{
  const f=fixture({allowUploads:true});
  try{
    const send=ramRomCu=>f.api.POST(f.request({action:'submit',form:{...twoPhotos,ramRomCu,samplesViewed:{1:true,2:true,7:true}}}));
    assert.equal((await send('4GB')).status,400);
    assert.equal(f.uploads(),0);
    const response=await send(' 6G + 256g ');
    const saved=await response.json();
    assert.equal(response.status,200,saved.message);
    assert.equal(saved.item.body.modelCu,'iPhone 13 (6GB/256GB)');
  }finally{f.db.close();}
});

test('both forms require both old photo samples and the new IMEI sample',async()=>{
  for(const flow of ['NgoaiDS','ChienGia']){
    const f=fixture({allowUploads:true});
    try{
      const form=flow==='NgoaiDS'?twoPhotos:{...twoPhotos,loaiYeuCau:flow,doiThu:'CPS',images:[photo,photo,photo,photo,null]};
      const sameImei=await f.api.POST(f.request({action:'submit',form:{...form,imeiMoi:'490 154 203 237 518',samplesViewed:{1:true,2:true,7:true}}}));
      assert.equal(sameImei.status,400);
      assert.equal((await sameImei.json()).code,'PMH_IDENTICAL_IMEI');
      assert.equal((await f.api.POST(f.request({action:'submit',form:{...form,samplesViewed:{1:true,7:true}}}))).status,400);
      const missingNewSample=await f.api.POST(f.request({action:'submit',form:{...form,samplesViewed:{1:true,2:true}}}));
      assert.equal(missingNewSample.status,400);
      assert.match((await missingNewSample.json()).message,/mẫu IMEI máy mới/);
      assert.equal((await f.api.POST(f.request({action:'submit',form:{...form,images:[{type:'application/pdf'},...form.images.slice(1)],samplesViewed:{1:true,2:true,7:true}}}))).status,400);
      assert.equal(f.uploads(),0);
      const response=await f.api.POST(f.request({action:'submit',form:{...form,samplesViewed:{1:true,2:true,7:true}}}));
      const saved=await response.json();
      assert.equal(response.status,200,saved.message);
      assert.equal(saved.item.body.images.length,flow==='NgoaiDS'?2:5);
      assert.equal(f.uploads(),flow==='NgoaiDS'?3:5);
    }finally{f.db.close();}
  }
});

test('replacing the new IMEI photo requires looking at its sample again',async()=>{
  const f=fixture({allowUploads:true});
  try{
    const body={...twoPhotos,images:[],imeiMoiImage:{...photo,url:'original'}};
    f.db.prepare(`INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,created_at,status,body,reject_slots,deadline)
      VALUES('supplement','123','001',?,?,'NgoaiDS',?,'Rejected_Soft',?,'[7]',?)`)
      .run(body.imei,body.imeiMoi,new Date().toISOString(),JSON.stringify(body),Date.now()+900000);
    const request={action:'resubmit',id:'supplement',files:{7:photo}};
    assert.equal((await f.api.POST(f.request(request))).status,400);
    assert.equal(f.uploads(),0);
    const response=await f.api.POST(f.request({...request,samplesViewed:{7:true}}));
    const saved=await response.json();
    assert.equal(response.status,200,saved.message);
    assert.equal(saved.item.status,'Pending');
    assert.equal(f.uploads(),1);
  }finally{f.db.close();}
});

test('manual approval accepts a listed model with AI off and leaves approval to the authorized reviewer',async()=>{
  for(const enabled of [false,true]){
    const f=fixture({allowUploads:true,listedModel:true,configuration:{AI_NGOAIDS_ENABLED:String(enabled)}});
    try{
      const response=await f.api.POST(f.request({action:'submit',form:{...twoPhotos,samplesViewed:{1:true,2:true,7:true}}}));
      const {item:{id}}=await response.json();
      f.actor({id:'456',name:'Ngành hàng',store:'001',review:true,manage:true});
      assert.equal((await f.api.POST(f.request({action:'claim',id}))).status,200);
      const inventory=await f.api.GET(new NextRequest(`https://vienthongdidong.com/api/pmh?op=inventory&id=${id}`));
      assert.equal((await inventory.json()).aiEnabled,enabled);
      if(!enabled)assert.equal((await f.api.POST(f.request({action:'rerun-ai',id}))).status,409);
      const denomination='150K MNDS';
      f.db.prepare("INSERT INTO pmh_codes(pin,denomination,suffix,state) VALUES('FIXTURE_ONLY',?,'MNDS','available')").run(denomination);
      const approved=await f.api.POST(f.request({action:'approve',id,denomination}));
      const result=await approved.json();
      assert.equal(approved.status,200,result.message);
      assert.equal(result.item.status,enabled?'Rejected_Hard':'Approved');
      assert.equal(f.db.prepare('SELECT state FROM pmh_codes').get().state,enabled?'available':'used');
      if(!enabled)assert.equal(JSON.parse(f.db.prepare("SELECT detail FROM pmh_events WHERE event='APPROVED'").get().detail).manualReview,true);
    }finally{f.db.close();}
  }
});

test('Excel export requires review rights and preserves codes and formula-looking values as text',async()=>{const f=fixture();try{const req=new NextRequest('https://vienthongdidong.com/api/pmh/export?q=001');assert.equal((await f.exportApi.GET(req)).status,403);f.actor({id:'123',name:'Reviewer',store:'001',review:true,manage:false});const body=JSON.stringify({modelCu:'=1+1',modelMoi:'Máy thử',images:[]});f.db.prepare("INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,created_at,status,body,pin) VALUES('legacy-1','123','001','000123456789012','356938035643809','NgoaiDS','2026-11-27T00:00:00Z','Approved',?,'0000123')").run(body);const response=await f.exportApi.GET(req);assert.equal(response.status,200);const {Workbook}=require('exceljs'),book=new Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()));const sheet=book.worksheets[0];assert.equal(sheet.rowCount,2);assert.equal(sheet.getCell('F2').value,'=1+1');assert.equal(sheet.getCell('F2').type,3);assert.equal(sheet.getCell('G2').value,'000123456789012');assert.equal(sheet.getCell('L2').value,'0000123');}finally{f.db.close();}});
test('PMH bootstrap provides both model catalogs; lookup returns only codes issued to the confirmed pair', async () => {
  const f = fixture();
  const get = query => f.api.GET(new NextRequest('https://vienthongdidong.com/api/pmh?' + query));
  try {
    const catalog = await (await get('op=bootstrap')).json();
    assert.deepEqual(catalog.models, ['Máy thử']);
    assert.deepEqual(catalog.oldModels, ['Máy cũ thử']);
    const insert = f.db.prepare(`INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,created_at,status,body,pin)
      VALUES(?,?,?,?,?,'NgoaiDS','2026-11-27T00:00:00Z',?,'{"images":[]}',?)`);
    const imei = '490154203237518';
    insert.run('mine', '123', '001', imei, '356938035643809', 'Approved', '1111');
    insert.run('other-store', '123', '002', imei, '356938035643809', 'Approved', '2222');
    insert.run('other-user', '321', '001', imei, '356938035643809', 'Approved', '3333');
    insert.run('cancelled', '123', '001', imei, '356938035643809', 'Cancelled', '4444');
    insert.run('new-imei-only', '123', '001', '356938035643809', imei, 'Approved', '5555');
    insert.run('pending', '123', '001', imei, '356938035643809', 'Pending', '');
    f.actor({ id: '123', name: 'Reviewer', store: '001', review: true, manage: true });
    const list = await (await get('op=issued')).json();
    assert.equal(list.total, 2);
    const match = await (await get('op=issued&q=' + imei)).json();
    assert.deepEqual(match.items.map(item => [item.id, item.pin]), [['mine', '']]);
    assert.equal((await get('op=issued&q=490154203237519')).status, 400);
    assert.equal((await (await get('op=detail&id=mine')).json()).item.pin, '1111');
  } finally {
    f.db.close();
  }
});

test('PMH review separates its queue from audit; the public history is scoped to its employee', async () => {
  const f = fixture();
  const get = query => f.api.GET(new NextRequest('https://vienthongdidong.com/api/pmh?' + query));
  const ids = response => response.items.map(item => item.id);
  try {
    assert.equal((await get('op=review-bootstrap')).status, 403);
    assert.equal((await get('op=list&review=1')).status, 403);
    const insert = f.db.prepare(`INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,created_at,status,body)
      VALUES(?,?,'001','490154203237518','356938035643809','NgoaiDS','2026-11-28T00:00:00Z',?,'{"images":[]}')`);
    insert.run('pending', '321', 'Pending');
    insert.run('closed', '321', 'Approved');
    insert.run('mine', '123', 'Rejected_Hard');
    f.actor({ id: '123', name: 'Reviewer', store: '001', review: true, manage: false });
    const review = await (await get('op=review-bootstrap')).json();
    assert.equal(review.active, true);
    assert.equal(review.models, undefined);
    assert.deepEqual(ids(await (await get('op=list&review=1&status=Pending')).json()), ['pending']);
    assert.deepEqual(ids(await (await get('op=list&review=1&audit=1')).json()).sort(), ['closed', 'mine']);
    assert.deepEqual(ids(await (await get('op=list&own=1')).json()), ['mine']);
  } finally {
    f.db.close();
  }
});

test('the owner first opens the issued PIN, while reviewer access is recorded separately',async t=>{
  const firstView='2026-12-03T07:00:00.000Z';
  t.mock.timers.enable({apis:['Date'],now:new Date(firstView)});
  const f=fixture();
  const staff={id:'123',name:'Nhân viên thử',store:'001',review:false,manage:false};
  const reviewer={...staff,id:'456',review:true,manage:true};
  const get=query=>f.api.GET(new NextRequest('https://vienthongdidong.com/api/pmh?'+query));
  const reveal=(view,id='issued')=>f.api.POST(f.request({action:'reveal-pin',id,view}));
  try{
    const insert=f.db.prepare(`INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,created_at,status,body,pin,completed)
      VALUES(?,?,'001','490154203237518','356938035643809',?,? ,?,'{"images":[]}',?,?)`);
    insert.run('issued',staff.id,'NgoaiDS',firstView,'Approved','DEMO-PIN',1);
    insert.run('second',staff.id,'ChienGia',firstView,'Approved','DEMO-CGIA',0);
    insert.run('pending',staff.id,'NgoaiDS',firstView,'Pending','',0);
    assert.equal((await reveal('employee','pending')).status,409);
    assert.equal((await reveal('audit')).status,403);
    f.actor(reviewer);
    assert.equal((await reveal('employee')).status,403);
    const audit=await (await reveal('audit')).json();
    assert.equal(audit.pin,'DEMO-PIN');
    assert.equal(audit.employeeViewedAt,null);
    assert.equal((await (await get('op=detail&id=issued')).json()).item.employeeViewedAt,null);

    f.actor(staff);
    const result=await (await reveal('employee')).json();
    assert.deepEqual(result,{success:true,pin:'DEMO-PIN',employeeViewedAt:firstView});
    t.mock.timers.setTime(Date.parse('2026-12-03T07:25:00.000Z'));
    assert.equal((await (await reveal('employee')).json()).employeeViewedAt,firstView);
    assert.equal((await (await reveal('employee','second')).json()).employeeViewedAt,'2026-12-03T07:25:00.000Z');
    f.actor(reviewer);
    assert.equal((await (await reveal('audit')).json()).employeeViewedAt,firstView);
    const history=await (await get('op=events&id=issued')).json();
    assert.deepEqual(history.items.map(event=>[event.event,event.actor,JSON.parse(event.detail)]),[
      ['PIN_AUDIT_VIEWED',reviewer.id,{}],['PIN_VIEWED',staff.id,{}],
    ]);
    const list=await (await get('op=list&review=1&audit=1')).json();
    assert.equal(list.items.find(item=>item.id==='issued').employeeViewedAt,firstView);
    assert.equal(f.db.prepare("SELECT count(*) n FROM pmh_replication WHERE json_extract(payload,'$.event.event') IN ('PIN_VIEWED','PIN_AUDIT_VIEWED')").get().n,3);
  }finally{f.db.close();}
});

test('monthly administration validates XLSX directories and only exposes the program hours publicly', async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-04T01:00:00Z')});
  const f = fixture();
  const get = query => f.api.GET(new NextRequest('https://vienthongdidong.com/api/pmh?' + query));
  const dates = {month:'2026-12',start:'2026-12-04T07:30',end:'2026-12-31T22:30',dailyStart:'07:30',dailyEnd:'22:30'};
  const {Workbook} = require('exceljs');
  async function excel(fileName, headers, cells){
    const book = new Workbook(), sheet = book.addWorksheet('Bảng thử');
    sheet.addRow(headers);
    sheet.addRow(cells);
    return {name:fileName,data:Buffer.from(await book.xlsx.writeBuffer()).toString('base64')};
  }
  try {
    assert.equal((await get('op=monthly')).status,403);
    assert.equal((await get('op=dashboard')).status,403);
    assert.equal((await f.api.POST(f.request({action:'line',mode:'check'}))).status,403);
    const setup={action:'monthly',expected:'',dates,
      storeFile:await excel('st.xlsx',['Mã ST','Tên ST','Event'],['001','Cửa hàng thử','Event']),
      employeeFile:await excel('nv.xlsx',['Mã NV','Tên NV','Mã ST'],['000123','Nhân viên thử','001'])};
    f.actor({id:'456',name:'Reviewer',store:'001',review:true,manage:false});
    assert.equal((await get('op=dashboard')).status,200);
    assert.equal((await f.api.POST(f.request(setup))).status,403);
    f.actor({id:'456',name:'Quản trị',store:'001',review:true,manage:true});
    const saved=await f.api.POST(f.request(setup));
    assert.equal(saved.status,200,JSON.stringify(await saved.json()));
    const pinFile=await excel('pmh.xlsx',['Pincode','Mệnh giá'],['000031','300K MNDS-event']);
    const stock=await f.api.POST(f.request({action:'import',month:dates.month,file:pinFile}));
    assert.equal(stock.status,200);
    assert.equal((await stock.json()).added,1);
    assert.equal(f.db.prepare('SELECT pin FROM pmh_codes').get().pin,'000031');
    const monthly=await (await get('op=monthly')).json();
    assert.equal(monthly.cycle.employeeCount,1);
    assert.equal(monthly.cycle.storeCount,1);
    assert.equal(monthly.stock[0].count,1);
    assert.doesNotMatch(JSON.stringify(monthly),/000123|000031|Cửa hàng thử/);
    const external=await (await get('op=window')).json();
    assert.deepEqual(external.window,{...dates,status:'open'});
    assert.equal((await (await f.api.POST(f.request({action:'preflight',imei:'4901542032375181'}))).json()).success,false);
    assert.equal(f.uploads(),0);
  } finally { f.db.close(); }
});

test('only management can replace model lists, with atomic validation and only name and memory for used models', async () => {
  const f = fixture();
  const get = query => f.api.GET(new NextRequest('https://vienthongdidong.com/api/pmh?' + query));
  const csv = (name, text) => ({name,data:Buffer.from(text).toString('base64')});
  const oldFile=csv('model_cu.csv','tensanphamthuvao;bonho;Loại 1;Loại 2;Loại 3;Loại 4;Loại 5\nOPPO A5 PRO 5G;8GB/256GB;3.170.000;2.690.000;2.210.000;1.660.000;260.000');
  const newFile=csv('model_moi.csv','tensanphamdoilen,hang\nModel mới,Thương hiệu thử');
  try {
    f.actor({id:'456',name:'Reviewer',store:'001',review:true,manage:false});
    assert.equal((await get('op=models')).status,403);
    assert.equal((await f.api.POST(f.request({action:'models',oldFile,newFile}))).status,403);
    f.actor({id:'456',name:'Quản trị',store:'001',review:true,manage:true});
    const invalid=await f.api.POST(f.request({action:'models',oldFile,newFile:csv('missing.csv','tensanphamdoilen,hang\nTên thiếu hãng,')}));
    assert.equal(invalid.status,400);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM pmh_settings WHERE key LIKE 'models:%'").get().n,0);
    const saved=await f.api.POST(f.request({action:'models',oldFile,newFile}));
    assert.equal(saved.status,200);
    const dbList=JSON.parse(f.db.prepare("SELECT value FROM pmh_settings WHERE key='models:model_cu'").get().value);
    assert.deepEqual(dbList.rows,[['tensanphamthuvao','bonho'],['OPPO A5 PRO 5G','8GB/256GB']]);
    const {models}=await (await get('op=models')).json();
    assert.equal(models.model_cu.count,1);
    assert.equal(models.model_moi.count,1);
    const event=f.db.prepare("SELECT payload FROM pmh_replication WHERE payload LIKE '%MODEL_LIST_REPLACED%' ORDER BY seq LIMIT 1").get();
    assert.equal(JSON.parse(event.payload).settingsRows[0].key,'models:model_cu');
    const second=await f.api.POST(f.request({action:'models',newFile:csv('new.csv','tensanphamdoilen,hang\nModel thay,Thử')}));
    assert.equal(second.status,200);
    assert.deepEqual(JSON.parse(f.db.prepare("SELECT value FROM pmh_settings WHERE key='models:model_cu'").get().value),dbList);
  } finally { f.db.close(); }
});
