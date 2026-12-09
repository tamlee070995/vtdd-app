const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");

test("Apple and Android category accounts keep rules and model tools without source or price-book access", () => {
  const { feeAllows, feeEffectivePermissions } = load("lib/tradein-fee-permissions.ts");
  const blocked = ["SOURCES.VIEW", "SOURCES.EXPORT", "SOURCES.UPLOAD", "SOURCES.PUBLISH", "SOURCES.ROLLBACK", "RULES.SPECIAL_PRICE"];
  const overrides = Object.fromEntries(blocked.map(key => [key,true]));
  for (const role of ["category-apple", "category-android"]) {
    const permissions = feeEffectivePermissions(role, overrides);
    for (const key of blocked) {
      assert.equal(permissions.includes(key),false);
      assert.equal(feeAllows({role,permissions:blocked},key),false);
    }
    for (const key of ["RULES.VIEW", "RULES.PROGRAM", "RULES.MODEL_MAP", "UNMAPPED.VIEW", "UNMAPPED.MANAGE"]) {
      assert.equal(feeAllows({role,permissions},key),true);
    }
  }
  assert.ok(blocked.every(key => feeAllows({role:"admin"},key)));
});

test("routes fee support to the right category or partner and only recalculates pending cases on the selected book", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fee-routing-"));
  process.env.VTDD_TRADEIN_FEE_DB = ":memory:";
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT = path.join(dir, "source.json");
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const { tradeinFeeDatabase } = load("lib/tradein-fee-db.ts");
  const { ensureFeeCaseRouting, saveTradeinFeeCase, getTradeinFeeCase, getTradeinFeeEvidence, listTradeinFeeCases, transitionTradeinFeeCase } = load("lib/tradein-fee-cases.ts");
  const { feeNoticeFeed, feeNoticeChange, recalculateFeePriceCases } = load("lib/tradein-fee-operations.ts");
  const { changeFeePriceVersion, saveFeePriceDraft } = load("lib/tradein-fee-price-store.ts");
  const { feePriceSnapshotOverview } = load("lib/tradein-fee-preview.ts");
  const { dropRecord, putRecord } = load("lib/tradein-fee-system.ts");
  const actor = (role, partner) => ({ id: role + (partner || ""), name: role, role, partner });
  const pbh = actor("pbh"), android = actor("category-android"), apple = actor("category-apple");
  const admin = actor("admin"), dmx = actor("partner","25264"), eco = actor("partner","56542");
  const dates = { from:"2099-07-01", to:"2099-07-31" };
  const model = "MÁY CŨ";
  const alternate = "MODEL THỰC TẾ";
  const grades = ["1","2","3","4","5","5+"];
  const originally = [2500000,2300000,2000000,1750000,1500000,1000000];
  const transactions = [
    ["25264","1","Apple iPad Air"], ["25264","2","Samsung Galaxy S25"], ["25264","3","iPhone 16"],
    ["56542","1","iPhone 16"], ["25264","3","Google Pixel 10"], ["25264","2",""], ["25264","2","OPPO Reno"],
    ["25264","1","iPhone 16"], ["25264","3","iPhone 16"], ["25264","4","Samsung Galaxy S25"],
    ...Array.from({length:5},()=>["56542","4","Xiaomi mới"]),
  ].map(([partner,oldGrade,newModel], index) => ({
    imei:String(200000+index).padStart(15,"0"), partner,oldGrade,newModel,oldModel:model,date:"2099-07-12",program:"123",
    original:{base:index>=10?1750000:3000000,brand:0,mwg:0},sku:"sku",
  }));
  transactions[2].oldImei=transactions[2].imei;
  transactions[2].newImei="000000000888888";
  fs.writeFileSync(process.env.VTDD_TRADEIN_FEE_SNAPSHOT,JSON.stringify({
    full:true,transactions,listPrices:[],rules:[{...dates,partner:"",program:"123",rule:{percent:0,min:0,max:0}}],
    prices:["25264","56542"].map(partner=>({...dates,partner,gradeCount:6,models:{
      [model]:{platform:"ANDROID",grades:Object.fromEntries(grades.map((grade,i)=>[grade,{base:originally[i],mwg:0}]))},
      [alternate]:{platform:"ANDROID",grades:{"4":{base:1480000,mwg:0}}},
    }})),
  }));
  const move = (user,item,action,more={}) => transitionTradeinFeeCase(user,randomUUID(),{
    id:item.id,revision:item.revision,action,note:"Ghi nhận thử.",...more,
  });
  const open = (index,grade,chosenModel=model) => move(pbh,saveTradeinFeeCase(pbh,randomUUID(),{
    id:"",revision:0,imei:transactions[index].imei,mode:"difference",model:chosenModel,grade,note:"",categoryFirst:true,
  },[{name:"thu.png",mime:"image/png",bytes:Buffer.from("test")}],[]),"submit");
  const forApple=open(0,"3"), forAndroid=open(1,"3"), forDmx=open(2,"4"), forEco=open(3,"4"), done=open(4,"4");
  assert.throws(()=>saveTradeinFeeCase(pbh,randomUUID(),{
    id:"",revision:0,imei:transactions[2].newImei,mode:"difference",model,grade:"4",note:"",categoryFirst:false,
  },[],[]),{status:409,code:"FEE_DUPLICATE_IMEI"});
  const unknown=open(5,"3"), appleOrAndroid5=open(6,"5+");
  const oneToTwo=open(7,"2");
  const sameGrade=open(8,"3"), improvedGrade=open(9,"3");
  assert.equal(forApple.categoryRoute,"category-apple");
  assert.equal(forAndroid.categoryRoute,"category-android");
  assert.equal(unknown.categoryRoute,"unassigned");
  assert.equal(appleOrAndroid5.categoryRoute,"category-android");
  assert.equal(forDmx.status,"partner");
  assert.equal(forEco.status,"partner");
  assert.equal(oneToTwo.status,"category");
  assert.equal(oneToTwo.categoryRoute,"category-apple");
  assert.equal(sameGrade.status,"pbh");
  assert.equal(improvedGrade.status,"pbh");
  assert.ok(forDmx.partnerAt);
  assert.equal(forApple.partnerAt,undefined);
  assert.equal(getTradeinFeeCase(apple,forApple.id).actions.includes("decide"),true);
  assert.equal(getTradeinFeeCase(android,forAndroid.id).actions.includes("decide"),true);
  assert.throws(()=>move(android,forApple,"decide",{decision:"full"}),{status:404});
  assert.throws(()=>move(admin,forApple,"decide",{decision:"full"}),{status:403});
  assert.throws(()=>move(actor("category"),forApple,"decide",{decision:"full"}),{status:404});
  assert.throws(()=>getTradeinFeeCase(dmx,forApple.id),{status:404});
  assert.throws(()=>move(apple,forEco,"decide",{decision:"full"}),{status:404});
  assert.throws(()=>move(admin,forEco,"risk"),{status:403});
  assert.equal(getTradeinFeeCase(admin,forEco.id).editable,false);
  assert.ok(getTradeinFeeCase(eco,forEco.id).actions.includes("decide"));
  const finished=move(dmx,done,"decide",{decision:"full"});
  assert.equal(finished.partnerAt,done.partnerAt);
  assert.equal(finished.status,"done");
  assert.deepEqual(listTradeinFeeCases(apple).map(row=>row.id).sort(),[oneToTwo.id,forApple.id].sort());
  assert.deepEqual(listTradeinFeeCases(android).map(row=>row.id).sort(),[forAndroid.id,appleOrAndroid5.id].sort());
  assert.deepEqual(listTradeinFeeCases(dmx).map(row=>row.id).sort(),[forDmx.id,finished.id].sort());
  assert.throws(()=>getTradeinFeeEvidence(apple,forAndroid.id,forAndroid.attachments[0].id),{status:404});
  assert.throws(()=>getTradeinFeeCase(apple,forDmx.id),{status:404});
  assert.throws(()=>getTradeinFeeCase(apple,finished.id),{status:404});
  assert.ok(feeNoticeFeed(dmx).some(item=>!item.read));
  assert.ok(feeNoticeChange(dmx,{change:"all"}).every(item=>item.read));
  assert.ok(feeNoticeFeed(eco).some(item=>!item.read));

  const db=tradeinFeeDatabase();
  const readyToEdit=open(10,"4"), readyToReprice=open(11,"4"), stranded=open(12,"4",alternate);
  const partnerDecided=open(13,"4"), noFee=open(14,"4");
  const saveModel = (item, chosenModel) => saveTradeinFeeCase(pbh,randomUUID(),{
    id:item.id,revision:item.revision,imei:item.imei,mode:"difference",model:chosenModel,grade:"4",note:"Đã đối chiếu model.",categoryFirst:false,
  },[],[]);
  assert.equal(readyToEdit.status,"pbh");
  assert.equal(readyToEdit.calculation.amount,0);
  const fixed=saveModel(readyToEdit,alternate);
  assert.equal(fixed.status,"partner");
  assert.equal(fixed.calculation.amount,270000);
  assert.ok(getTradeinFeeCase(eco,fixed.id).actions.includes("decide"));
  assert.ok(fixed.partnerAt);
  db.prepare("UPDATE fee_cases SET payload=json_set(payload,'$.gas.status','WAITING_PBH_FINAL') WHERE id=?").run(partnerDecided.id);
  assert.equal(saveModel(partnerDecided,alternate).status,"pbh");

  const oldMove=db.prepare(`INSERT INTO fee_events(case_id,actor,at,label,from_status,to_status,note,partner_visible)
    VALUES(?,'Hệ thống','2099-07-13','Chuyển theo quyền xử lý mới','partner','pbh','',0)`);
  for(const item of [stranded,partnerDecided,noFee]) {
    db.prepare("UPDATE fee_cases SET status='pbh',partner_visible=0 WHERE id=?").run(item.id);
    oldMove.run(item.id);
  }
  putRecord("case-lock",stranded.id,{by:pbh.id,name:pbh.name,tab:randomUUID(),expires:Date.now()+90000},db);
  db.prepare("UPDATE fee_cases SET status='partner',partner_visible=1 WHERE id=?").run(forApple.id);
  db.prepare("UPDATE fee_cases SET status='partner',partner_visible=1 WHERE id=?").run(oneToTwo.id);
  db.prepare("UPDATE fee_cases SET status='category',partner_visible=0 WHERE id=?").run(forEco.id);
  ensureFeeCaseRouting(db);
  assert.equal(getTradeinFeeCase(admin,stranded.id).status,"pbh");
  dropRecord("case-lock",stranded.id,db);
  ensureFeeCaseRouting(db);
  const repaired=getTradeinFeeCase(eco,stranded.id);
  assert.equal(repaired.status,"partner");
  assert.equal(repaired.calculation.amount,270000);
  assert.equal(repaired.history.at(-1).label,"Chuyển lại cho đối tác");
  assert.equal(repaired.history.at(-1).at,repaired.partnerAt);
  ensureFeeCaseRouting(db);
  assert.equal(getTradeinFeeCase(eco,stranded.id).revision,repaired.revision);
  assert.equal(getTradeinFeeCase(admin,partnerDecided.id).status,"pbh");
  assert.equal(getTradeinFeeCase(admin,noFee.id).status,"pbh");
  assert.throws(()=>getTradeinFeeCase(dmx,forApple.id),{status:404});
  assert.equal(getTradeinFeeCase(apple,oneToTwo.id).status,"category");
  assert.equal(getTradeinFeeCase(eco,forEco.id).status,"partner");
  assert.equal(getTradeinFeeCase(admin,finished.id).revision,finished.revision);
  const before=getTradeinFeeCase(admin,forDmx.id);
  const book=saveFeePriceDraft(admin,{kind:"model",...dates,partner:"25264",program:"",gradeCount:6},"Giá thử.xlsx",{
    cells:[{name:model,key:model,amount:0,prices:originally.map(value=>value+100000)}],warnings:[],
  });
  assert.throws(()=>recalculateFeePriceCases(admin,book.id),{status:409});
  assert.throws(()=>changeFeePriceVersion(android,book.id,"apply",feePriceSnapshotOverview().base,{...dates,replace:true}),{status:403});
  changeFeePriceVersion(admin,book.id,"apply",feePriceSnapshotOverview().base,{...dates,replace:true});
  assert.throws(()=>recalculateFeePriceCases(android,book.id),{status:403});
  assert.equal(getTradeinFeeCase(admin,forDmx.id).calculation.amount,before.calculation.amount);
  assert.equal(recalculateFeePriceCases(admin,book.id).updated,8);
  assert.equal(getTradeinFeeCase(admin,forDmx.id).calculation.amount,before.calculation.amount-100000);
  assert.equal(recalculateFeePriceCases(admin,book.id).unchanged,8);
  assert.equal(getTradeinFeeCase(admin,finished.id).revision,finished.revision);
  assert.equal(getTradeinFeeCase(eco,forEco.id).calculation.amount,forEco.calculation.amount);

  const ecoBook=saveFeePriceDraft(admin,{kind:"model",...dates,partner:"56542",program:"",gradeCount:6},"Giá EcoSwap.xlsx",{
    cells:[{name:model,key:model,amount:0,prices:originally.map(value=>value-270000)}],warnings:[],
  });
  changeFeePriceVersion(admin,ecoBook.id,"apply",feePriceSnapshotOverview().base,{...dates,replace:true});
  const repriced=move(admin,readyToReprice,"recalculate",{priceVersion:ecoBook.id});
  assert.equal(repriced.status,"partner");
  assert.equal(repriced.calculation.amount,270000);
  assert.ok(getTradeinFeeCase(eco,repriced.id).actions.includes("decide"));

  const beforeClose=getTradeinFeeCase(apple,oneToTwo.id);
  const closedApple=move(apple,beforeClose,"decide",{decision:"full"});
  const beforeAndroidClose=getTradeinFeeCase(android,forAndroid.id);
  const closedAndroid=move(android,beforeAndroidClose,"decide",{decision:"full"});
  db.prepare("UPDATE fee_cases SET partner_visible=1, payload=json_set(payload,'$.mode','return') WHERE id IN (?,?)")
    .run(closedApple.id,closedAndroid.id);
  assert.equal(getTradeinFeeCase(apple,closedApple.id).status,"done");
  assert.equal(getTradeinFeeCase(android,closedAndroid.id).status,"done");
  assert.throws(()=>getTradeinFeeCase(apple,closedAndroid.id),{status:404});
  assert.throws(()=>getTradeinFeeCase(android,closedApple.id),{status:404});
  assert.equal(Buffer.from(getTradeinFeeEvidence(apple,closedApple.id,closedApple.attachments[0].id).bytes).toString(),"test");
  for(const excluded of [closedApple,closedAndroid,sameGrade,improvedGrade]) {
    assert.throws(()=>getTradeinFeeCase(dmx,excluded.id),{status:404});
  }
  const dmxIds=new Set([forDmx.id,finished.id]);
  assert.ok(feeNoticeFeed(dmx).filter(item=>item.caseId).every(item=>dmxIds.has(item.caseId)));
});
