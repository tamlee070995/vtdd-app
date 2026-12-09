const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");
process.env.VTDD_TRADEIN_FEE_DB = ":memory:";
delete process.env.VTDD_TRADEIN_FEE_SNAPSHOT;
const { saveTradeinFeeCase, getTradeinFeeCase, getTradeinFeeEvidence, listTradeinFeeCases, transitionTradeinFeeCase,
  feeCaseLease, feeChangeCaseDetail, ensureFeeCaseRouting } = load("lib/tradein-fee-cases.ts");
const { feeCaseListTime, feeCasePeriod, feeCasePeriodOptions } = load("lib/tradein-fee-workflow.ts");
const pbh = { id: "pbh", name: "Phòng bảo hành", role: "pbh" };
const otherPbh = { id: "pbh2", name: "Phòng bảo hành phụ", role: "pbh" };
const category = { id: "nh", name: "Ngành hàng", role: "category" };
const partner = { id: "dt1", name: "Đối tác", role: "partner", partner: "Đối tác 01" };
const otherPartner = { ...partner, id: "dt2", partner: "Đối tác 02" };
const init = { id: "", revision: 0, imei: "000000010000008", mode: "difference", model: "Galaxy A55 128 GB", grade: "3", note: "Ghi chú", categoryFirst: true };
const move = (actor, item, action, options = {}, key = randomUUID()) => transitionTradeinFeeCase(actor, key, { id: item.id, revision: item.revision, action, note: "", ...options });

test("only waiting cases show elapsed time, using their creation time when there is no handoff", () => {
  const createdAt = "2026-11-17T11:02:28.000Z";
  const partnerAt = "2026-11-18T11:02:28.000Z";
  const now = Date.parse("2026-11-20T11:02:28.000Z");
  assert.deepEqual(feeCaseListTime({status:"category",createdAt},now),{startedAt:createdAt,hours:72,late:true});
  assert.deepEqual(feeCaseListTime({status:"partner",createdAt,partnerAt},now),{startedAt:partnerAt,hours:48,late:false});
  assert.equal(feeCaseListTime({status:"partner",createdAt,partnerAt},now+1).late,true);
  assert.equal(feeCaseListTime({status:"partner",createdAt,partnerAt},now,24).late,true);
  assert.equal(feeCaseListTime({status:"done",createdAt,partnerAt},now),null);
  assert.equal(feeCaseListTime({status:"draft",createdAt},now),null);
});

test("case filters only offer open periods with the default first", () => {
  assert.deepEqual(feeCasePeriodOptions([
    {month:"2026-09",open:false},
    {month:"2026-11",open:true},
    {month:"2026-10",open:true,default:true},
  ]),["2026-10","2026-11"]);
  assert.deepEqual(feeCasePeriodOptions([{month:"2026-10",open:false,default:true}]),[]);
  const periods=[{month:"2026-12",open:true,from:"2026-12-01",to:"2027-01-15"}];
  assert.equal(feeCasePeriod({date:"2027-01-15"},periods),"2026-12");
  assert.equal(feeCasePeriod({date:"2027-01-16"},periods),"2027-01");
  assert.equal(feeCasePeriod({date:"2027-01-15",period:"2027-01",periodOverride:true},periods),"2027-01");
});

test("draft, review, supplement, partner response and audit stay within the account scopes", () => {
  const files = [{ name: "anh.png", mime: "image/png", bytes: Buffer.from("test") }];
  const draft = saveTradeinFeeCase(pbh, randomUUID(), init, files, []);
  assert.equal(draft.status, "draft");
  assert.throws(() => saveTradeinFeeCase(otherPbh, randomUUID(), init, [], []), { status: 409, code:"FEE_DUPLICATE_IMEI" });
  assert.throws(() => getTradeinFeeCase(category, draft.id), { status: 404 });
  assert.throws(() => getTradeinFeeCase(otherPbh, draft.id), { status: 404 });
  assert.throws(() => getTradeinFeeCase(partner, draft.id), { status: 404 });
  const key = randomUUID(), submitted = move(pbh, draft, "submit", {}, key);
  assert.equal(move(pbh, draft, "submit", {}, key).history.length, submitted.history.length);
  assert.throws(() => move(pbh, draft, "submit"), { status: 409 });
  assert.equal(submitted.status, "category");
  const returned = move(category, submitted, "request-info", { note: "Bổ túc hình." });
  assert.equal(returned.status, "supplement");
  assert.throws(() => move(pbh, returned, "submit"), { status: 403 });
  const edited = saveTradeinFeeCase(pbh, randomUUID(), { ...init, id: returned.id, revision: returned.revision, note: "Đã bổ túc." }, [], []);
  const waiting = move(category, move(pbh, edited, "submit"), "forward");
  assert.equal(waiting.status, "partner");
  assert.deepEqual(listTradeinFeeCases(otherPartner), []);
  assert.throws(() => getTradeinFeeEvidence(otherPartner, waiting.id, draft.attachments[0].id), { status: 404 });
  assert.equal(Buffer.from(getTradeinFeeEvidence(partner, waiting.id, draft.attachments[0].id).bytes).toString(), "test");
  const decided = move(partner, waiting, "decide", { decision: "partial", supportMode: "percent", value: 50, note: "Hỗ trợ một phần." });
  assert.deepEqual(decided.settlement, { decision: "partial", supported: 251_000, remaining: 250_000 });
  assert.equal(decided.history.length, 2);
  assert.equal(getTradeinFeeCase(category, waiting.id).history.length, 7);
  assert.throws(() => saveTradeinFeeCase(otherPbh, randomUUID(), init, [], []), { status: 409, code:"FEE_DUPLICATE_IMEI" });
});

test("missing-data cases use the open default period and cannot move to a closed one", () => {
  const { putRecord } = load("lib/tradein-fee-system.ts");
  const { tradeinFeeDatabase } = load("lib/tradein-fee-db.ts");
  const admin = { id: "admin", name: "Quản trị", role: "admin" };
  const db=tradeinFeeDatabase();
  putRecord("period","2026-09",{month:"2026-09",open:false},db);
  putRecord("period","2026-10",{month:"2026-10",open:true,default:true},db);
  putRecord("period","2026-11",{month:"2026-11",open:true},db);
  const draft=saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"NOTFOUND123"},[],[],db);
  const submitted=move(pbh,draft,"submit");
  assert.equal(submitted.status,"data");
  assert.equal(submitted.period,"2026-10");
  assert.equal(feeCasePeriod(submitted),"2026-10");
  assert.equal(feeCasePeriod({date:"2026-11-20"}),"2026-11");
  assert.ok(listTradeinFeeCases(admin).find(item=>item.id===submitted.id&&item.status==="data"));
  assert.ok(getTradeinFeeCase(admin,submitted.id).actions.includes("recalculate"));
  assert.throws(()=>feeChangeCaseDetail(admin,{action:"case-period",id:submitted.id,revision:submitted.revision,period:"2026-09"},db),{status:409});
  assert.equal(db.prepare("SELECT status FROM fee_cases WHERE id=?").get(submitted.id).status,"category");
  const legacy=move(pbh,saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"LEGACYTYPE1"},[],[],db),"submit");
  db.prepare("UPDATE fee_cases SET payload=json_remove(json_set(payload,'$.date','2026-11-05'),'$.period') WHERE id=?").run(legacy.id);
  const imported=move(pbh,saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"LEGACYTYPE2"},[],[],db),"submit");
  db.prepare("UPDATE fee_cases SET payload=json_remove(json_set(payload,'$.gas.period','2026-11'),'$.period') WHERE id=?").run(imported.id);
  const automatic=move(pbh,saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"AUTOMONTH1"},[],[],db),"submit");
  db.prepare("UPDATE fee_cases SET payload=json_set(payload,'$.date','2026-11-07') WHERE id=?").run(automatic.id);
  const manual=move(pbh,saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"MANUALMONTH1"},[],[],db),"submit");
  db.prepare("UPDATE fee_cases SET payload=json_set(payload,'$.date','2026-11-07') WHERE id=?").run(manual.id);
  feeChangeCaseDetail(admin,{action:"case-period",id:manual.id,revision:manual.revision,period:"2026-10"},db);
  db.prepare("UPDATE fee_cases SET payload=json_remove(payload,'$.periodOverride') WHERE id=?").run(manual.id);
  const gasManual=move(pbh,saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"GASMANUAL1"},[],[],db),"submit");
  db.prepare("UPDATE fee_cases SET payload=json_remove(json_set(payload,'$.date','2026-11-07','$.gas.period','2026-10'),'$.period') WHERE id=?").run(gasManual.id);
  db.prepare("INSERT INTO fee_events(case_id,actor,at,label,to_status,note,partner_visible) VALUES(?,?,?,?,?,?,0)")
    .run(gasManual.id,"Quản trị GAS",new Date().toISOString(),"ADMIN_CHANGE_PROCESSING_PERIOD","category","Đổi kỳ xử lý 11/2026 → 10/2026");
  ensureFeeCaseRouting(db);
  assert.equal(getTradeinFeeCase(admin,legacy.id,db).period,"2026-11");
  assert.equal(getTradeinFeeCase(admin,imported.id,db).revision,imported.revision);
  const corrected=getTradeinFeeCase(admin,automatic.id,db);
  assert.equal(corrected.period,"2026-11");
  assert.equal(feeCasePeriod(corrected),"2026-11");
  assert.equal(feeCasePeriod(getTradeinFeeCase(admin,manual.id,db)),"2026-10");
  assert.equal(feeCasePeriod(getTradeinFeeCase(admin,gasManual.id,db)),"2026-10");
  const newDraft=saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"AUTOMONTH2"},[],[],db);
  db.prepare("UPDATE fee_cases SET payload=json_set(payload,'$.date','2026-11-07') WHERE id=?").run(newDraft.id);
  assert.equal(move(pbh,newDraft,"submit").period,"2026-11");
  const closedDraft=saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"CLOSEDMONTH1"},[],[],db);
  db.prepare("UPDATE fee_cases SET payload=json_set(payload,'$.date','2026-09-07') WHERE id=?").run(closedDraft.id);
  assert.throws(()=>move(pbh,closedDraft,"submit"),{status:409});
});

test("a case opened by a partner is read-only for an admin and another tab until the holder leaves", () => {
  const db=load("lib/tradein-fee-db.ts").tradeinFeeDatabase();
  const admin={id:"admin",name:"Quản trị",role:"admin"};
  const completed=listTradeinFeeCases(partner).find(item=>item.status==="done");
  const firstTab=randomUUID(), secondTab=randomUUID(), adminTab=randomUUID();
  assert.ok(feeCaseLease(partner,completed.id,false,db,firstTab).held);
  assert.equal(feeCaseLease(partner,completed.id,false,db,secondTab).held,false);
  assert.equal(feeCaseLease(admin,completed.id,false,db,adminTab).held,false);
  const readOnly=getTradeinFeeCase(admin,completed.id,db,adminTab);
  assert.equal(readOnly.lockedBy,partner.name);
  assert.deepEqual(readOnly.actions,[]);
  assert.equal(readOnly.canEditRecovery,false);
  const {recalculateOpenFeeCases}=load("lib/tradein-fee-operations.ts");
  assert.ok(!recalculateOpenFeeCases(admin).caseIds.includes(completed.id));
  const draft=saveTradeinFeeCase(pbh,randomUUID(),{...init,imei:"LOCKEDPRICE1"},[],[],db);
  assert.ok(feeCaseLease(pbh,draft.id,false,db,firstTab).held);
  assert.deepEqual(recalculateOpenFeeCases(admin,[completed.id,draft.id]).recalculation,{updated:0,pending:0,unchanged:0,locked:1,skipped:1});
  feeCaseLease(pbh,draft.id,true,db,firstTab);
  const change={action:"case-period",id:completed.id,revision:completed.revision,period:"2026-11"};
  assert.throws(()=>feeChangeCaseDetail(admin,change,db,adminTab),{status:409});
  assert.throws(()=>feeChangeCaseDetail(admin,change,db),{status:409});
  feeCaseLease(partner,completed.id,true,db,secondTab);
  assert.equal(feeCaseLease(admin,completed.id,false,db,adminTab).held,false);
  feeCaseLease(partner,completed.id,true,db,firstTab);
  assert.equal(feeCaseLease(admin,completed.id,false,db,adminTab).held,true);
  assert.equal(feeChangeCaseDetail(admin,change,db,adminTab).period,"2026-11");
  feeCaseLease(admin,completed.id,true,db,adminTab);
});

test("completion requires no support for internal reviewers and partial support follows the configured limits", () => {
  const { putRecord } = load("lib/tradein-fee-system.ts");
  const admin = { id: "admin", name: "Quản trị", role: "admin" };
  putRecord("system", "settings", { partialSupportMaxPercent: 83 });

  const review = move(pbh, saveTradeinFeeCase(pbh, randomUUID(), {
    ...init, imei: "000000030000004",
  }, [], []), "submit");
  assert.throws(() => move(admin, review, "complete"), /chọn Không hỗ trợ/);
  assert.throws(() => move(category, review, "complete", { decision: "full" }), /chọn Không hỗ trợ/);
  const completed = move(category, review, "complete", { decision: "none" });
  assert.equal(completed.status, "done");
  assert.deepEqual(completed.settlement, { decision: "none", supported: 0, remaining: review.calculation.amount });

  const applePartner = { ...otherPartner, partner: "Đối tác 02" };
  const apple = saveTradeinFeeCase(pbh, randomUUID(), {
    ...init, imei: "000000020000006", model: "iPhone 13 128 GB",
  }, [], []);
  const queued = move(category, move(pbh, apple, "submit"), "forward");
  const detail = getTradeinFeeCase(applePartner, queued.id);
  assert.deepEqual(detail.partialSupport.percentages.slice(-2), [80, 83]);
  assert.equal(detail.partialSupport.maxAmount, 614_000);
  const support = { decision: "partial", note: "Hỗ trợ một phần." };
  assert.throws(() => move(applePartner, queued, "decide", { ...support, supportMode: "amount", value: 615_000 }), /mức 83%/);
  assert.throws(() => move(applePartner, queued, "decide", { ...support, supportMode: "percent", value: 84 }), /vượt mức/);
  const accepted = move(applePartner, queued, "decide", { ...support, supportMode: "percent", value: 83 });
  assert.equal(accepted.settlement.supported, 615_000);
});
