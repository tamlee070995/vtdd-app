const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { randomUUID } = require("node:crypto");
const load = require("../scripts/pmh-runtime-loader.cjs");
const database = load("lib/pmh-database.ts");
const store = load("lib/pmh-store.ts");
const engine = load("lib/pmh-engine.ts");
const pmhLine = load("lib/pmh-line.ts");
const actor = { id:"123",name:"NV thử",store:"001",review:false,manage:false };
const reviewer = {...actor,id:"456",review:true,manage:true};
const master = { tables:{model_cu:[["tensanphamthuvao","bonho"],["iPhone 13","128GB"]]},fetchedAt:0 };
const oldImei = "490154203237518", newImei = "356938035643809", model = "iPhone 15 128GB";
const result = { status:"Approved",visibleIds:[oldImei],newVisibleIds:[newImei],newMatchedValue:newImei,newExactMatch:true,modelMoiImeiImage:model };
const file = {url:"test-photo",type:"image/jpeg",name:"test.jpg"};
const empty = {url:"",type:"",name:""};

test("actual background queue refuses false AI approvals for both branches and protects the final code", async t => {
  const prior = process.env.PMH_DATABASE_PATH;
  process.env.PMH_DATABASE_PATH = ":memory:";
  t.after(() => { if(prior===undefined)delete process.env.PMH_DATABASE_PATH;else process.env.PMH_DATABASE_PATH=prior; });
  const source = ts.transpileModule(fs.readFileSync("lib/pmh-jobs.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  let db, decision, reviewCall, aiEnabled, turnOffDuringReview;
  const stubs = {
    "server-only":{},
    "@/lib/pmh-database":{...database,pmhDatabase:()=>db},
    "@/lib/pmh-master":{getPmhMaster:async()=>master,pmhConfiguration:()=>({})},
    "@/lib/pmh-engine":{...engine,nativePmhEngine:(...args)=>({
      ...engine.nativePmhEngine(...args),
      isAiEnabledForRequest_:()=>aiEnabled,
      evaluateWithGemini:async (...params)=>{reviewCall=params;if(turnOffDuringReview)aiEnabled=false;return decision;},
    }),pmhAiEnabledFor:()=>aiEnabled},
    "@/lib/pmh-files":{readPmhFile:async()=>({type:"image/jpeg",bytes:Buffer.from("photo")})},
    "@/lib/pmh-store":store,
    "@/lib/pmh-replication":{},
    "@/lib/pmh-cycle":load("lib/pmh-cycle.ts"),
    "@/lib/pmh-line":{pmhLineCredentials:()=>({})},
  };
  const target={exports:{}};
  new Function("require","module","exports",source)(name=>name in stubs?stubs[name]:require(name),target,target.exports);
  const cases = [
    { flow:"NgoaiDS", decision:{...result,visibleIds:[]}, status:"Pending" },
    { flow:"NgoaiDS", decision:{...result,newVisibleIds:[oldImei]}, status:"Rejected_Hard" },
    { flow:"NgoaiDS", decision:{...result,modelMoiImeiImage:""}, status:"Rejected_Soft", slots:[7] },
    { flow:"NgoaiDS", decision:result, status:"Approved" },
    { flow:"ChienGia", competitor:"CPS", decision:{...result,newVisibleIds:[oldImei]}, status:"Rejected_Hard" },
    { flow:"ChienGia", competitor:"ECOSWAP", decision:{...result,_promptRoute:"ChienGiaOther",_schemaProfile:"ChienGiaOther"}, status:"Pending" },
    { flow:"NgoaiDS", disabled:true, decision:result, status:"Pending" },
    { flow:"ChienGia", competitor:"CPS", disabled:true, decision:result, status:"Pending" },
    { flow:"NgoaiDS", turnOffDuring:true, decision:result, status:"Pending" },
  ];
  for (const row of cases) {
    db=database.openPmhDatabase(":memory:");
    decision=row.decision;reviewCall=undefined;aiEnabled=!row.disabled;turnOffDuringReview=row.turnOffDuring;
    try {
      db.prepare("INSERT INTO pmh_settings VALUES('active','true')").run();
      const denomination=row.flow==="NgoaiDS"?"500K MNDS":"500K CGIA";
      store.importPmhCodes([{pin:"PIN-TEST",denomination}],reviewer,randomUUID(),db);
      const record=store.createPmh({imei:oldImei,imeiMoi:newImei,modelCu:"Nokia C31 128GB",modelMoi:model,
        loaiYeuCau:row.flow,doiThu:row.competitor||"",loaiThuVao:"Loại 3",soTienDoiThu:2_000_000,ecoswapSampleViewed:true,mwgPosSampleViewed:true,
        images:row.flow==="NgoaiDS"?[file,file]:[file,file,file,file,empty],imeiMoiImage:file},actor,randomUUID(),false,db);
      await target.exports.drainPmhJobs();
      const saved=store.getPmh(record.id,actor,db);
      assert.equal(reviewCall?.[3],row.disabled?undefined:row.flow);
      assert.equal(saved.status,row.status,saved.reason);
      assert.deepEqual(saved.reject_slots,row.slots??[]);
      assert.equal(saved.pin,row.status==="Approved"?"PIN-TEST":"");
      assert.equal(db.prepare("SELECT state FROM pmh_codes").get().state,row.status==="Approved"?"used":"available");
      if(row.disabled||row.turnOffDuring){
        assert.equal(saved.reason,"Hồ sơ chờ ngành hàng duyệt.");
        assert.match(db.prepare('SELECT content FROM pmh_outbox').get().content,/\nhttps:\/\/vienthongdidong\.com\/admin$/);
      }
    } finally { db.close(); }
  }
});

test("LINE settings are encrypted, restricted and verified with simulated replies", async t => {
  const db=database.openPmhDatabase(":memory:"), prior=process.env.FIELD_ENCRYPTION_KEY;
  process.env.FIELD_ENCRYPTION_KEY="qa-fixture-encryption-only";
  t.after(()=>{db.close();if(prior===undefined)delete process.env.FIELD_ENCRYPTION_KEY;else process.env.FIELD_ENCRYPTION_KEY=prior;});
  const token="qa-fixture-token-no-real-value", recipient="C"+"a".repeat(32);
  assert.throws(()=>pmhLine.savePmhLine(actor,{}, {token,recipient},db),e=>e.status===403);
  pmhLine.savePmhLine(reviewer,{}, {token,recipient},db);
  assert.match(db.prepare("SELECT value FROM pmh_settings WHERE key='line_credentials'").get().value,/^enc:v1:/);
  assert.doesNotMatch(db.prepare("SELECT payload FROM pmh_replication").get().payload,/qa-fixture-token/);
  const credentials=pmhLine.pmhLineCredentials({},db);
  assert.deepEqual(credentials,{token,recipient});
  const urls=[];
  t.mock.method(globalThis,"fetch",async (url, options)=>{
    urls.push(url);
    assert.equal(options.headers.Authorization,"Bearer "+token);
    if(url.endsWith("/push")) assert.equal(JSON.parse(options.body).to,recipient);
    return Response.json(url.endsWith("/quota")?{type:"limited",value:1000}:url.endsWith("/consumption")?{totalUsage:32}:{});
  });
  await assert.rejects(pmhLine.inspectPmhLine(actor,credentials,"test"),e=>e.status===403);
  await pmhLine.inspectPmhLine(reviewer,credentials,"check");
  assert.deepEqual(await pmhLine.inspectPmhLine(reviewer,credentials,"quota"),{used:32,limit:1000});
  await pmhLine.inspectPmhLine(reviewer,credentials,"test");
  assert.equal(urls.length,4);
});
