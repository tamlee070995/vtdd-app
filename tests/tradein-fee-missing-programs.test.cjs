const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");
process.env.VTDD_TRADEIN_FEE_DB = ":memory:";
const { tradeinFeeDatabase } = load("lib/tradein-fee-db.ts");
const { saveFeeRule, changeFeeSourcePrice, feeRuleKey } = load("lib/tradein-fee-price-store.ts");
const { feePriceSnapshotOverview, lookupTradeinFeePreview } = load("lib/tradein-fee-preview.ts");
const { feeMissingPrograms, importFeeRules, recalculateFeeRuleCases } = load("lib/tradein-fee-operations.ts");

test("suggestions avoid covered days and save and recalculate only the requested partner and period", async t => {
  const actor={ id:"nh",name:"Ngành hàng",role:"category" };
  const original={base:2000000,brand:200000,mwg:0};
  const days=["2026-10-02","2026-10-12","2026-10-17","2026-10-29"];
  const cases=days.map((date,index)=>({id:"fee-"+index,imei:String(index+1).padStart(15,"0"),date,partner:index===3?"02":"01",program:"3218 - CT thử",
    oldModel:"Máy thử",oldGrade:"2",sku:"S00",original}));
  const book={from:"2026-10-01",to:"2026-10-31",partner:"01",gradeCount:5,models:{"Máy thử":{platform:"ANDROID",grades:{"5":{base:700000,mwg:0}}}}};
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"vtdd-missing-program-"));
  const snapshot=path.join(dir,"source.json");
  fs.writeFileSync(snapshot,JSON.stringify({full:true,transactions:cases,prices:[book],rules:[],listPrices:[]}));
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=snapshot;
  t.after(()=>{fs.unlinkSync(snapshot);fs.rmdirSync(dir);});

  const db=tradeinFeeDatabase();
  const insert=db.prepare("INSERT INTO fee_cases(id,owner,partner,imei,status,revision,created_at,updated_at,payload) VALUES(?,?,?,?,'category',1,?,?,?)");
  for(const item of cases){
    const body={date:item.date,program:item.program,oldModel:item.oldModel,oldGrade:"2",model:"Máy thử",grade:"5",mode:"difference",
      pricePeriod:{from:"",to:""},period:"2026-10",ownerName:"PBH",note:"",calculation:null,calculationIssue:"Chưa khai báo trợ giá"};
    insert.run(item.id,"pbh",item.partner,item.imei,item.date,item.date,JSON.stringify(body));
  }
  const known={program:"3218",partner:"01",from:"2026-10-01",to:"2026-10-10",percent:20,min:0,max:0};
  saveFeeRule(actor,known);
  const gaps=feeMissingPrograms(actor);
  assert.deepEqual(gaps.map(row=>[row.partner,row.from,row.to,row.caseIds]),[
    ["01","2026-10-11","2026-10-31",["fee-2","fee-1"]],["02","2026-10-01","2026-10-31",["fee-3"]]
  ]);
  for (const role of ["category-apple","category-android"]) {
    const category={...actor,role};
    assert.deepEqual(feeMissingPrograms(category),feeMissingPrograms({ ...actor,role:"admin" }));
  }
  assert.throws(()=>feeMissingPrograms({role:"partner",id:"dt",name:"Đối tác",partner:"01"}),{status:403});
  const missingFile=new File(["MA_CT,DOI_TAC_AP_DUNG,HIEU_LUC_TU,HIEU_LUC_DEN,HANG_HO_TRO_PCT,HO_TRO_TOI_THIEU,HO_TRO_TOI_DA\n3218,01,2026-10-11,2026-10-31,,,,\n"],"missing.csv");
  assert.match((await importFeeRules(actor,missingFile)).rows[0].error,/Xin điền tỉ lệ/);
  const rule=saveFeeRule(actor,{...known,from:gaps[0].from,to:gaps[0].to});
  assert.equal(recalculateFeeRuleCases(actor,[rule]).updated,2);
  assert.deepEqual(feeMissingPrograms(actor).map(row=>row.partner),["02"]);
  const updated=JSON.parse(db.prepare("SELECT payload FROM fee_cases WHERE id='fee-1'").get().payload);
  assert.equal(updated.calculation.actual.base,700000);

  const source=feePriceSnapshotOverview().base[0];
  changeFeeSourcePrice(actor,source,true);
  assert.equal(feePriceSnapshotOverview().base[0].state,"withdrawn");
  assert.deepEqual(lookupTradeinFeePreview(cases[0].imei).availableModels,[]);
  changeFeeSourcePrice(actor,source,false);
  assert.equal(lookupTradeinFeePreview(cases[0].imei).availableModels.length,1);
});

test("editing a subsidy replaces its old scope and preserves another rule on conflict", () => {
  const admin={id:"admin",name:"Quản trị",role:"admin"},db=tradeinFeeDatabase();
  const base={program:"9831",partner:"56542",from:"2099-10-01",to:"2099-10-31",percent:50,min:1_000_000,max:3_000_000};
  const local=saveFeeRule(admin,base,db),oldId=feeRuleKey(local);
  const changed={...base,previousId:oldId,partner:"25264",from:"2099-11-01",to:"2099-11-20",percent:42,min:600_000,max:2_500_000};
  const moved=saveFeeRule(admin,changed,db);
  const find=db.prepare("SELECT data FROM fee_price_rules WHERE id=?");
  assert.equal(find.get(oldId),undefined);
  assert.equal(JSON.parse(find.get(feeRuleKey(moved)).data).rule.percent,42);
  const source={...base,program:"9832"},original=feeRuleKey(source),sourceKeys=new Set([original]);
  assert.throws(()=>saveFeeRule(admin,{...changed,previousId:original},db,sourceKeys),{status:409});
  const revised=saveFeeRule(admin,{...source,previousId:original,to:"2099-11-30"},db,sourceKeys);
  const {record}=load("lib/tradein-fee-system.ts");
  assert.equal(record("disabled-rule",original,db),true);
  assert.ok(find.get(feeRuleKey(revised)));
});
