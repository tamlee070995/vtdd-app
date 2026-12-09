const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");

test("case names use the old IMEI and all four trade-in and partner combinations", t => {
  const work=fs.mkdtempSync(path.join(os.tmpdir(),"fee-case-name-"));
  const snapshot=path.join(work,"source.json");
  t.after(()=>{fs.unlinkSync(snapshot);fs.rmdirSync(work);});
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=snapshot;
  process.env.VTDD_TRADEIN_FEE_DB=":memory:";
  const { getTradeinFeeCase, listTradeinFeeCases, saveTradeinFeeCase }=load("lib/tradein-fee-cases.ts");
  const { tradeinFeeDatabase }=load("lib/tradein-fee-db.ts");
  const admin={id:"naming-test",name:"Quản trị thử",role:"admin"};
  const common={oldGrade:"1",label:"",date:"2026-11-27",program:"123",sku:"001",
    original:{base:1000000,brand:0,mwg:0}};
  const examples=[
    {partner:"56542",oldImei:"000000010000008",newImei:"000000060000001",newModel:"Máy mới",oldModel:"Máy A",name:"TCDM-ECO-000000010000008--Máy A"},
    {partner:"25264",oldImei:"000000020000006",newImei:"000000070000005",newModel:"",oldModel:"Máy B",name:"TCDM-MWG-000000020000006--Máy B"},
    {partner:"56542",oldImei:"000000030000004",newImei:"",newModel:"",oldModel:"Máy C",name:"TCKDM-ECO-000000030000004--Máy C"},
    {partner:"25264",oldImei:"000000040000002",newImei:"",newModel:"—",oldModel:"Máy D",name:"TCKDM-MWG-000000040000002--Máy D"},
    {partner:"99999",oldImei:"000000050000009",newImei:"",newModel:"",oldModel:"Máy E",name:"LT-5 · Máy E"},
  ];
  const transactions=examples.map(({name,...row})=>({...common,...row,imei:row.oldImei}));
  fs.writeFileSync(snapshot,JSON.stringify({full:true,transactions,prices:[],rules:[],listPrices:[]}));
  const db=tradeinFeeDatabase(), saved=new Map();
  for(const [index,example] of examples.entries()){
    const row=saveTradeinFeeCase(admin,randomUUID(),{id:"",revision:0,
      imei:index===0?example.newImei:example.oldImei,mode:"return",model:"",grade:"",note:"Thử cách đặt tên.",categoryFirst:false},[],[]);
    assert.equal(row.title,example.name);
    saved.set(row.id,example.name);
    if(index===1){
      // Older database rows, including cases just entered before rollout, do not have frozen device metadata.
      db.prepare("UPDATE fee_cases SET payload=json_remove(payload,'$.devices') WHERE id=?").run(row.id);
      assert.equal(getTradeinFeeCase(admin,row.id).title,example.name);
    }
  }
  for(const row of listTradeinFeeCases(admin))assert.equal(row.title,saved.get(row.id));
  const alias=listTradeinFeeCases(admin).find(row=>row.title===examples[0].name);
  assert.equal(alias.oldImei,examples[0].oldImei);
  assert.equal(getTradeinFeeCase(admin,alias.id).imei,examples[0].oldImei);
  db.prepare("UPDATE fee_cases SET imei=?,payload=json_remove(payload,'$.devices') WHERE id=?").run(examples[0].newImei,alias.id);
  assert.equal(getTradeinFeeCase(admin,alias.id).title,examples[0].name);

  const missingImei="000000080000003";
  const pending=saveTradeinFeeCase(admin,randomUUID(),{id:"",revision:0,imei:missingImei,
    mode:"return",model:"",grade:"",note:"Thiếu nguồn giao dịch.",categoryFirst:false},[],[]);
  assert.equal(pending.title,`${missingImei} · Chờ dữ liệu giao dịch`);
  const late={...common,imei:missingImei,oldImei:missingImei,newImei:"",newModel:"",partner:"56542",oldModel:"Máy bổ sung"};
  fs.writeFileSync(snapshot,JSON.stringify({full:true,transactions:[...transactions,late],prices:[],rules:[],listPrices:[]}));
  fs.utimesSync(snapshot, new Date(), new Date(Date.now()+2000));
  assert.equal(getTradeinFeeCase(admin,pending.id).title,`TCKDM-ECO-${missingImei}--Máy bổ sung`);
});
