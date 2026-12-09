const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {test}=require("node:test");
const load=require("../scripts/pmh-runtime-loader.cjs");

test("corrects imported bonus amounts and bands in đồng and preserves later edits", t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"fee-bonus-"));
  const snapshot=path.join(dir,"source.json");
  t.after(()=>{fs.unlinkSync(snapshot);fs.rmdirSync(dir);});
  process.env.VTDD_TRADEIN_FEE_DB=":memory:";
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=snapshot;
  const {tradeinFeeDatabase,repairFeeBonusImport}=load("lib/tradein-fee-db.ts");
  const {putRecord,record}=load("lib/tradein-fee-system.ts");
  const {feeBonusReport}=load("lib/tradein-fee-operations.ts");
  const db=tradeinFeeDatabase();
  const id="daabc6fa-6278-4add-a88f-8ce7609157ff";
  const untouched="6fa89e99-67c2-4305-ab1b-ddd9e5254bba";
  const common={partner:"25264",from:"2026-09-01",to:"2026-12-31",active:true,note:"Ghi chú thử"};
  putRecord("bonus",id,{...common,low:0,high:0,bonus:200},db);
  putRecord("bonus",untouched,{...common,low:10000000,high:100000000,bonus:310000},db);
  putRecord("bonus","new",{...common,low:0,high:0,bonus:200},db);
  assert.equal(repairFeeBonusImport(db),1);
  const expected={...common,low:5000000,high:9999999,bonus:200000};
  assert.deepEqual(record("bonus",id,db),expected);
  assert.equal(record("bonus",untouched,db).bonus,310000);
  assert.equal(record("bonus","new",db).bonus,200);
  assert.equal(repairFeeBonusImport(db),0);
  const tx={imei:"000000010000008",oldImei:"000000010000008",newImei:"",date:"2026-11-01",partner:"25264",
    oldModel:"Máy thử",program:"123",original:{base:7500000,brand:0,mwg:0},oldGrade:"1",sku:"001"};
  fs.writeFileSync(snapshot,JSON.stringify({full:true,transactions:[tx],prices:[],rules:[],listPrices:[]}));
  assert.equal(feeBonusReport({id:"test-admin",name:"Quản trị thử",role:"admin"},"2026-11")[0][8],200000);
});
