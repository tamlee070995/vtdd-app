const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {test}=require("node:test");
const {Workbook}=require("exceljs");
const {randomUUID}=require("node:crypto");
const load=require("../scripts/pmh-runtime-loader.cjs");

test("the exported workbook can be filled and reimported to mark matching cases ready without changing their fee",async t=>{
  process.env.VTDD_TRADEIN_FEE_DB=":memory:";
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"fee-model-queue-")),source=path.join(dir,"snapshot.json");
  const dates={from:"2099-01-01",to:"2099-01-31"}, tx={imei:"000000000910001",partner:"56542",date:dates.from,program:"123",oldModel:"Máy tên đầy đủ",
    oldGrade:"2",sku:"12345",original:{base:500000,brand:0,mwg:0}};
  const known={...tx,imei:"000000000910002",partner:"25264",program:"124"};
  fs.writeFileSync(source,JSON.stringify({
    full:true,transactions:[tx,known],listPrices:[],rules:[{...dates,program:"123",partner:tx.partner,rule:{percent:0,min:0,max:0}}],
    prices:[tx,known].map(item=>({...dates,partner:item.partner,gradeCount:5,models:{"MODEL THỬ":{platform:"ANDROID",grades:{"3":{base:300000,mwg:0}}}}})),
  }));
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=source;
  t.after(()=>{fs.unlinkSync(source);fs.rmdirSync(dir);});
  const db=load("lib/tradein-fee-db.ts").tradeinFeeDatabase();
  for(const [index,item] of [tx,known].entries()){
    db.prepare("INSERT INTO fee_cases(id,owner,partner,imei,status,revision,created_at,updated_at,payload) VALUES(?,?,?,?,'category',1,?,?,?)")
      .run("case"+index,"pbh",item.partner,item.imei,item.date,item.date,JSON.stringify({...item,mode:"difference",grade:"3",model:"",calculation:null}));
  }
  const admin={id:"admin",name:"Quản trị",role:"admin"};
  const apple={id:"apple",name:"Ngành hàng Apple",role:"category-apple"};
  const android={id:"android",name:"Ngành hàng Android",role:"category-android"};
  const {feeModelQueue,feeModelQueueExport,importFeeMappings}=load("lib/tradein-fee-operations.ts");
  const {feeMappingGuide}=load("lib/tradein-fee-import-guide.ts");
  const {buildFeeImportWorkbook}=load("lib/tradein-fee-template.ts");
  assert.equal(feeModelQueue(admin).filter(item=>item.state==="unmapped").length,2);
  for (const category of [apple,android]) {
    assert.deepEqual(feeModelQueueExport(category),feeModelQueueExport(admin));
    assert.equal(feeModelQueue(category).length,2);
    assert.ok(feeModelQueue(category).every(item=>!("note" in item.row)));
  }
  assert.throws(()=>feeModelQueueExport({id:"partner",name:"Đối tác",role:"partner",partner:tx.partner}),{status:403});
  const wb=new Workbook();
  await wb.xlsx.load(await buildFeeImportWorkbook(feeMappingGuide,feeModelQueueExport(admin)));
  assert.ok(wb.getWorksheet("HUONG_DAN"));
  const sheet=wb.worksheets[0];
  assert.equal(sheet.rowCount,3);
  sheet.getCell("B2").value="MODEL KHÔNG CÓ";
  assert.match((await importFeeMappings(admin,new File([await wb.xlsx.writeBuffer()],"model.xlsx")))[0].error,/chưa có/);
  sheet.getCell("B2").value="MODEL THỬ";sheet.getCell("B3").value="MODEL THỬ";
  for (const cell of ["C2","C3","D2","D3"]) sheet.getCell(cell).value=null;
  assert.ok((await importFeeMappings(apple,new File([await wb.xlsx.writeBuffer()],"model.xlsx"))).every(item=>item.ok));
  const mappings=db.prepare("SELECT data FROM fee_model_mappings").all().map(row=>JSON.parse(row.data));
  assert.deepEqual(mappings.map(({partner,program})=>[partner,program]),[["",""]]);
  const queue=feeModelQueue(admin);
  assert.equal(queue.find(item=>item.row.imei===tx.imei).state,"ready");
  assert.match(queue.find(item=>item.row.imei===known.imei).issue,/Thiếu trợ giá/);
  assert.ok(queue.every(item=>!item.row.calculation));
});

test("imports the Vietnam issue date, distinguishes variants and calculates only after a scoped confirmation",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"fee-model-suggestions-"));
  const snapshot=path.join(dir,"snapshot.json");
  process.env.VTDD_TRADEIN_FEE_DB=path.join(dir,"fee.sqlite");
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=snapshot;
  const dates={from:"2099-11-01",to:"2099-11-30"};
  const variants=["GALAXY NOTE 20 ULTRA_256G","GALAXY NOTE 20 ULTRA_512G","GALAXY NOTE 20 ULTRA 5G_256G","GALAXY NOTE 20_256G"];
  fs.writeFileSync(snapshot,JSON.stringify({full:true,transactions:[],listPrices:[],
    rules:[{...dates,from:"2099-11-29",program:"3407",partner:"56542",rule:{percent:0,min:0,max:0}}],
    prices:[{...dates,partner:"56542",gradeCount:5,models:Object.fromEntries(variants.map((name,i)=>
      [name,{platform:"ANDROID",grades:{"4":{base:300000+i*100000,mwg:0}}}]))}]}));
  const db=load("lib/tradein-fee-db.ts").tradeinFeeDatabase();
  t.after(()=>{db.close();for(const file of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,file));fs.rmdirSync(dir);});
  const {saveTradeinFeeCase,transitionTradeinFeeCase,getTradeinFeeCase}=load("lib/tradein-fee-cases.ts");
  const {feeModelQueue,confirmFeeModelSuggestion,uploadFeeDataSource,changeFeeDataSource}=load("lib/tradein-fee-operations.ts");
  const {lookupTradeinFeePreview}=load("lib/tradein-fee-preview.ts");
  const {feeDataGuide}=load("lib/tradein-fee-import-guide.ts");
  const admin={id:"admin",name:"Quản trị",role:"admin"},imei="000000000910019",otherImei="000000000910020";
  const originalName="Samsung Galaxy Note20 Ultra N985 Đồng";
  const draft=saveTradeinFeeCase(admin,randomUUID(),{id:"",revision:0,imei,mode:"difference",model:"",grade:"4",note:"",categoryFirst:false},[],[]);
  const pending=transitionTradeinFeeCase(admin,randomUUID(),{id:draft.id,revision:draft.revision,action:"submit",note:""});
  const workbook=new Workbook(),sheet=workbook.addWorksheet("DATA_TCDM");
  const headers=feeDataGuide.columns.map(column=>column.key);
  sheet.addRow(headers);
  for(const [oldImei,sku] of [[imei,"001234"],[otherImei,"001235"]]){
    const cells={IMEI:"000000000910900",IMEI_1:oldImei,"Tên chương trình":"3407 - Kiểm thử","Ngày xuất":new Date("2099-11-28T19:42:00Z"),
      "Tên sản phẩm_1":originalName,"Mã sản phẩm_1":sku,"Nhóm tình trạng":"Loại 4","Đối tác thu mua":"56542 - Ecoswap",
      "Đơn giá thu mua (có VAT)":500000};
    sheet.addRow(headers.map(header=>cells[header]??""));
  }
  const sources=await uploadFeeDataSource(admin,new File([await workbook.xlsx.writeBuffer()],"nguon.xlsx"));
  changeFeeDataSource(admin,{id:sources.find(source=>source.state==="draft").id,change:"publish"});
  assert.equal(lookupTradeinFeePreview(imei).date,"2099-11-29");
  assert.equal(lookupTradeinFeePreview(imei,{date:"2099-11-28",partner:"56542",oldModel:originalName}).date,"2099-11-29");
  const row=feeModelQueue(admin).find(item=>item.row.id===pending.id);
  assert.deepEqual(new Set(row.suggestions),new Set(variants.slice(0,3)));
  assert.equal(row.sku,"001234");
  const checked=transitionTradeinFeeCase(admin,randomUUID(),{id:pending.id,revision:pending.revision,action:"recalculate",note:""});
  assert.match(checked.calculationIssue,/Chưa ghép được model/);
  assert.equal(checked.partner,"56542");
  assert.equal(checked.period,"2099-11");
  assert.throws(()=>confirmFeeModelSuggestion(admin,{id:checked.id,revision:checked.revision,target:variants[3]}),{status:409});
  assert.ok(confirmFeeModelSuggestion(admin,{id:checked.id,revision:checked.revision,target:variants[1]}).calculated);
  assert.equal(getTradeinFeeCase(admin,checked.id).calculation.actual.base,400000);
  assert.equal(lookupTradeinFeePreview(otherImei).mappedModel,originalName);
});
