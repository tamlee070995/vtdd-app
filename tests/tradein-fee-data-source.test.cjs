const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { Workbook } = require("exceljs");
const { randomUUID } = require("node:crypto");
const load = require("../scripts/pmh-runtime-loader.cjs");

test("lookup uses the old-device column across sources and exports both IMEIs as text", async t => {
  const work=fs.mkdtempSync(path.join(os.tmpdir(),"fee-source-fixture-"));
  t.after(()=>{fs.unlinkSync(path.join(work,"source.json"));fs.rmdirSync(work);});
  process.env.VTDD_TRADEIN_FEE_DB=":memory:";
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=path.join(work,"source.json");
  const { feeDataSourceForExport, feeDataSources }=load("lib/tradein-fee-operations.ts");
  const { lookupTradeinFeePreview, runTradeinFeePreview }=load("lib/tradein-fee-preview.ts");
  const { streamFeeDataWorkbook }=load("lib/tradein-fee-template.ts");
  const { putRecord }=load("lib/tradein-fee-system.ts");
  const shared="000000010000008", upgraded="000000020000006", unrelated="000000030000004";
  const base={date:"2026-10-05",program:"123",partner:"56542",partnerName:"Đối tác thử",oldGrade:"1",
    sku:"000245",label:"",newModel:"Máy đổi lên",oldModel:"Máy cũ đúng",original:{base:11000000,brand:5000000,mwg:0}};
  const wrong={...base,oldModel:"Máy cũ giao dịch khác",primaryImei:shared,imei:shared,identifiers:[shared,unrelated],
    date:"2026-09-18",original:{base:4450000,brand:5000000,mwg:0}};
  const right={...base,primaryImei:upgraded,imei:upgraded,identifiers:[upgraded,shared],
    reference:{model:wrong.oldModel,grade:"3",actual:{base:2,brand:0,mwg:0},amount:200,direction:"recover"}};
  const onlyOld={...base,imei:"000000040000002",oldImei:"000000040000002",newImei:""};
  fs.writeFileSync(process.env.VTDD_TRADEIN_FEE_SNAPSHOT,JSON.stringify({full:true,transactions:[wrong,right,onlyOld],prices:[],listPrices:[],rules:[]}));
  putRecord("tx-source","test-upload",{name:"Nguồn thử",state:"published",entries:[wrong],by:"admin"});

  const result=lookupTradeinFeePreview(shared);
  assert.equal(result.oldModel,right.oldModel);
  assert.equal(result.mappedModel,right.oldModel);
  assert.equal(result.mappingSource,"catalog");
  assert.equal(result.date,right.date);
  assert.equal(result.matchedBy,"old");
  assert.equal(result.oldImei,shared);
  assert.equal(result.newImei,upgraded);
  assert.equal(runTradeinFeePreview(shared,"return","","").amount,16000000);
  assert.equal(lookupTradeinFeePreview(shared,wrong).oldModel,wrong.oldModel);
  assert.equal(runTradeinFeePreview(shared,"return","","",wrong).amount,9450000);
  assert.equal(lookupTradeinFeePreview(upgraded).matchedBy,"new");
  assert.equal(lookupTradeinFeePreview(onlyOld.imei).newImei,"");

  const actor={id:"category",name:"Ngành hàng thử",role:"category"};
  assert.throws(()=>feeDataSourceForExport({...actor,permissions:["SOURCES.VIEW"]},"gas-source"),{status:403});
  assert.throws(()=>feeDataSourceForExport(actor,"missing"),{status:404});
  const original=feeDataSourceForExport(actor,"gas-source");
  assert.equal(feeDataSources(actor).find(row=>row.id==="gas-source").preview[1].oldImei,shared);
  const book=new Workbook();
  await book.xlsx.load(await new Response(await streamFeeDataWorkbook(original.entries)).arrayBuffer());
  const sheet=book.getWorksheet("DATA_TCDM");
  assert.deepEqual(sheet.getRow(1).values.slice(1,3),["IMEI","IMEI_1"]);
  assert.equal(sheet.rowCount,4);
  assert.equal(sheet.getCell("A3").value,upgraded);
  assert.equal(sheet.getCell("B3").value,shared);
  assert.equal(sheet.getCell("E3").value,"000245");
  assert.equal(sheet.getCell("I3").value,11000000);
  assert.equal(sheet.getCell("M3").value,"56542 - Đối tác thử");
});

test("a newly available serial updates a pending case and can be counted in a full price refresh", t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"fee-serial-")),source=path.join(dir,"source.json");
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=source;
  fs.writeFileSync(source,JSON.stringify({full:true,transactions:[],prices:[],listPrices:[],rules:[]}));
  t.after(()=>{fs.unlinkSync(source);fs.rmdirSync(dir);});
  const {getTradeinFeeCase,saveTradeinFeeCase,transitionTradeinFeeCase}=load("lib/tradein-fee-cases.ts");
  const {putRecord}=load("lib/tradein-fee-system.ts");
  const {lookupTradeinFeePreview}=load("lib/tradein-fee-preview.ts");
  const {recalculateOpenFeeCases}=load("lib/tradein-fee-operations.ts");
  const admin={id:"admin",name:"Quản trị",role:"admin"},imei="G9AB12345L";
  const draft=saveTradeinFeeCase(admin,randomUUID(),{id:"",revision:0,imei,mode:"return",model:"",grade:"",note:"Kiểm thử",categoryFirst:false},[],[]);
  const pending=transitionTradeinFeeCase(admin,randomUUID(),{id:draft.id,revision:draft.revision,action:"submit",note:"Kiểm thử"});
  assert.match(pending.calculationIssue,/Chưa tìm thấy IMEI/);
  const tx={imei,oldImei:"g9ab\u200B12345l",newImei:"NEWDEVICE5",date:"2027-01-09",oldModel:"Máy thử",oldGrade:"2",program:"3407",partner:"56542",sku:"00123",original:{base:700000,brand:0,mwg:0}};
  putRecord("period","2026-12",{month:"2026-12",open:true,from:"2026-12-01",to:"2027-01-15"});
  putRecord("tx-source","newly-applied",{name:"Nguồn mới",state:"published",entries:[tx],by:"admin"});
  assert.equal(lookupTradeinFeePreview(" g9ab\u200b12345l ").oldImei,imei);
  const ready=getTradeinFeeCase(admin,pending.id);
  assert.equal(ready.automaticPeriod,"2026-12");
  assert.equal(ready.oldGrade,"2");
  assert.match(ready.calculationIssue,/Đã tìm thấy giao dịch/);
  const result=recalculateOpenFeeCases(admin,[pending.id]).recalculation;
  assert.equal(result.updated,1);
  assert.equal(getTradeinFeeCase(admin,pending.id).calculation.amount,700000);
});
