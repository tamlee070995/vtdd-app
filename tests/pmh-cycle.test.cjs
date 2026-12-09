const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const load = require("../scripts/pmh-runtime-loader.cjs");
const { openPmhDatabase } = load("lib/pmh-database.ts");
const { pmhCycleDate, pmhCycleStatus, readPmhCycle } = load("lib/pmh-cycle.ts");
const { createPmh, claimPmh, decidePmh, inventoryPmh, importPmhCodes, savePmhCycle, expirePmhRequests, getPmh, finishPmh } = load("lib/pmh-store.ts");
const { restorePmhSnapshot, snapshotPmh, replayPmhEvent } = load("lib/pmh-recovery.ts");
const { cleanPmhImeiInput, validatePmhImei } = load("lib/pmh-contract.ts");
const { matchPmhPair } = load("lib/pmh-pair.ts");

const actor = { id:"123", store:"001", name:"NV thử", review:false, manage:false };
const reviewer = {...actor,id:"900",review:true};
const admin = {...reviewer,manage:true};
const stores = [["001","Siêu thị Event","Event"],["002","Siêu thị thường",""]];
const employees = [["123","NV A","001"],["124","NV B","002"]];
const photo = { url:"https://example.invalid/photo.jpg",type:"image/jpeg",name:"photo.jpg" };
const form = { imei:"490154203237518",imeiMoi:"356938035643809",modelCu:"Máy thử",modelMoi:"Máy mới thử",loaiYeuCau:"NgoaiDS",doiThu:"",loaiThuVao:"",soTienDoiThu:0,images:Array(6).fill(photo),imeiMoiImage:photo };
const december = { month:"2026-12",start:"2026-12-01T00:00",end:"2026-12-31T22:30",dailyStart:"07:30",dailyEnd:"22:30" };
const january = { month:"2027-01",start:"2027-01-01T00:00",end:"2027-01-31T22:30",dailyStart:"",dailyEnd:"" };

test("IMEI fields keep only 15 digits while the server still rejects invalid values", () => {
  assert.equal(cleanPmhImeiInput("490 154 203 237 518"), "490154203237518");
  assert.equal(cleanPmhImeiInput("A49-0154 203 237 518999"), "490154203237518");
  assert.equal(validatePmhImei("490 154 203 237 518"), "490154203237518");
  for (const raw of ["4901542032375181","A490154203237518","490-154203237518","490154203237519","４９０１５４２０３２３７５１８","000000001234560"]) {
    assert.throws(() => validatePmhImei(raw), raw);
  }
});

test("monthly clock uses Vietnam time, respects the exact close and rejects invalid dates", () => {
  assert.equal(pmhCycleStatus(december,pmhCycleDate("2026-12-03T07:29")), "daily-closed");
  assert.equal(pmhCycleStatus(december,pmhCycleDate("2026-12-03T07:30")), "open");
  assert.equal(pmhCycleStatus(december,pmhCycleDate(december.end)), "ended");
  assert.equal(pmhCycleStatus(january,pmhCycleDate(december.end)), "upcoming");
  assert.ok(Number.isNaN(pmhCycleDate("2026-02-30T00:00")));
});

test("monthly stock is private, expires once, keeps issued cases and stays cleared after offsite replay", t => {
  t.mock.timers.enable({apis:["Date"],now:new Date("2026-12-05T03:00:00Z")});
  const db = openPmhDatabase(":memory:"), restored = openPmhDatabase(":memory:");
  try {
    db.exec("INSERT INTO pmh_settings VALUES('active','true'); INSERT INTO pmh_codes(pin,denomination,suffix,state) VALUES('OLD','300K MNDS','MNDS','available');");
    const baseline = snapshotPmh(db);
    for(const record of baseline.tables.pmh_codes) delete record.cycle; // Restore a pre-cycle snapshot.
    restorePmhSnapshot(restored,baseline);
    expirePmhRequests(db);
    assert.equal(db.prepare("SELECT count(*) n FROM pmh_codes").get().n,1);
    assert.throws(()=>savePmhCycle(december,stores,employees,"",reviewer,db),e=>e.status===403);
    assert.throws(()=>savePmhCycle(december,stores,[["123","NV","999"]],"",admin,db),/mã siêu thị/);
    savePmhCycle(december,stores,employees,"",admin,db);
    assert.throws(()=>savePmhCycle(january,stores,employees,december.month,admin,db),/chưa kết thúc/);
    assert.throws(()=>createPmh(form,actor,randomUUID(),true,db),e=>e.code==="PMH_CYCLE_CHANGED");
    assert.throws(()=>createPmh(form,{...actor,store:"002"},randomUUID(),true,db,december.month),e=>e.status===403);
    const sets = [
      {pin:"EVENT-AVAILABLE",denomination:"500K CGIA-event"},
      {pin:"EVENT-ISSUED",denomination:"500K MNDS-event"},
      {pin:"REGULAR-AVAILABLE",denomination:"300K MNDS"},
    ];
    const req = createPmh(form,actor,randomUUID(),false,db,december.month);
    assert.equal(req.is_event, 1);
    assert.throws(()=>importPmhCodes(sets,admin,randomUUID(),db),/đổi đợt/);
    assert.deepEqual(importPmhCodes(sets,admin,randomUUID(),db,december.month),{added:3,skipped:0});
    assert.deepEqual(inventoryPmh(req.id,reviewer,db).map(row=>({...row})),[{denomination:"500K MNDS-event",count:1}]);
    assert.throws(()=>db.prepare("UPDATE pmh_codes SET state='used',request_id=? WHERE pin='OLD'").run(req.id),/PMH_CYCLE_MISMATCH/);
    claimPmh(req.id,reviewer,db);
    assert.equal(decidePmh(req.id,reviewer,randomUUID(),{kind:"approve",denomination:"500K MNDS-event",eligibilityVerified:true},db).pin,"EVENT-ISSUED");
    const pending = createPmh({...form,imei:form.imeiMoi,imeiMoi:form.imei},{...actor,id:"124",store:"002"},randomUUID(),false,db,december.month);
    t.mock.timers.setTime(pmhCycleDate(december.end));
    assert.deepEqual(inventoryPmh(pending.id,reviewer,db),[]);
    claimPmh(pending.id,reviewer,db);
    assert.throws(()=>decidePmh(pending.id,reviewer,randomUUID(),{kind:"approve",denomination:"300K MNDS",eligibilityVerified:true},db),e=>e.code==="PMH_WINDOW_CLOSED");
    expirePmhRequests(db);
    expirePmhRequests(db);
    assert.equal(readPmhCycle(db).purgedCount,3);
    assert.equal(db.prepare("SELECT count(*) n FROM pmh_events WHERE event='MONTHLY_STOCK_CLEARED'").get().n,1);
    assert.equal(db.prepare("SELECT count(*) n FROM pmh_codes").get().n,1);
    assert.equal(getPmh(req.id,actor,db).pin,"EVENT-ISSUED");
    assert.equal(finishPmh(req.id,actor,randomUUID(),true,"Khách đổi ý",db).status,"Cancelled");
    savePmhCycle(january,stores,[["123","NV A","002"]],december.month,admin,db);
    const current = readPmhCycle(db);
    const tables = { Data_RSM:[[],...current.stores],Data_NV:[[],...current.employees] };
    assert.throws(()=>matchPmhPair(tables,"123","001"),e=>e.code==="PMH_PAIR_MISMATCH");
    assert.equal(matchPmhPair(tables,"123","002").store,"002");
    assert.deepEqual(importPmhCodes([sets[1],{pin:"JANUARY-NEW",denomination:"500K CGIA"}],admin,randomUUID(),db,january.month),{added:1,skipped:1,skippedRows:[1]});
    for (const row of db.prepare("SELECT payload FROM pmh_replication ORDER BY seq").all()) replayPmhEvent(restored,row.payload,"test-ciphertext");
    assert.equal(readPmhCycle(restored,december.month).purgedCount,3);
    assert.deepEqual(restored.prepare("SELECT pin FROM pmh_codes ORDER BY pin").all().map(row=>row.pin),["JANUARY-NEW","OLD"]);
    assert.equal(getPmh(req.id,actor,restored).pin,"EVENT-ISSUED");
    assert.equal(restored.prepare("SELECT count(*) n FROM pmh_jobs").get().n,0);
  } finally { db.close(); restored.close(); }
});

test("the active PMH catalog uses imported old and new lists with the existing local monthly directory", async t => {
  t.mock.timers.enable({apis:["Date"],now:new Date("2026-12-05T03:00:00Z")});
  const prior = process.env.PMH_DATABASE_PATH;
  process.env.PMH_DATABASE_PATH = ":memory:";
  const db = load("lib/pmh-database.ts").pmhDatabase();
  t.after(() => { db.close(); if (prior === undefined) delete process.env.PMH_DATABASE_PATH; else process.env.PMH_DATABASE_PATH = prior; });
  const { savePmhModelLists } = load("lib/pmh-model-lists.ts");
  const { getPmhMaster, getPmhDirectory } = load("lib/pmh-master.ts");
  const csv = (name, text) => ({ name, data: Buffer.from(text).toString("base64") });
  savePmhCycle(december, stores, employees, "", admin, db);
  await savePmhModelLists(admin, {
    model_cu:csv("cu.csv","tensanphamthuvao,bonho\nMáy cũ thử,64GB"),
    model_moi:csv("moi.csv","tensanphamdoilen,hang\nMáy mới thử,Hãng thử"),
  },db);
  const catalog = await getPmhMaster();
  assert.deepEqual(catalog.tables.model_cu[1],["Máy cũ thử","64GB"]);
  assert.deepEqual(catalog.tables.model_moi[1],["Máy mới thử","Hãng thử"]);
  assert.equal(matchPmhPair(await getPmhDirectory(),actor.id,actor.store).store,actor.store);
});

test("an opted-in upload moves only eligible listed codes from legacy stock and replays the move", t => {
  t.mock.timers.enable({apis:["Date"],now:new Date("2026-12-05T03:00:00Z")});
  const db=openPmhDatabase(":memory:"), restored=openPmhDatabase(":memory:");
  const entries=["MOVE","USED","HELD","OTHER","WRONG","NEW","HISTORY"].map(pin=>({pin,denomination:"300K CGIA"}));
  try {
    db.exec(`INSERT INTO pmh_settings VALUES('active','true');
      INSERT INTO pmh_codes(pin,denomination,suffix,state,cycle) VALUES
        ('MOVE','300K CGIA','CGIA','available',''),('USED','300K CGIA','CGIA','used',''),
        ('HELD','300K CGIA','CGIA','held',''),('OTHER','300K CGIA','CGIA','available','2026-11'),
        ('WRONG','500K CGIA','CGIA','available',''),('HISTORY','300K CGIA','CGIA','available','');
      INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,created_at,status,body,pin)
        VALUES('previous','123','001','old','new','ChienGia','2026-11-10T00:00:00Z','Cancelled','{}','HISTORY');`);
    restorePmhSnapshot(restored,snapshotPmh(db));
    savePmhCycle(december,stores,employees,"",admin,db);
    const moveOnly=[entries[0]];
    assert.equal(importPmhCodes(moveOnly,admin,randomUUID(),db,december.month).skipped,1);
    const op=randomUUID();
    const result=importPmhCodes(entries,admin,op,db,december.month,true);
    assert.deepEqual(result,{added:1,moved:1,skipped:5,skippedRows:[2,3,4,5,7]});
    assert.deepEqual(importPmhCodes(entries,admin,op,db,december.month,true),result);
    for (const row of db.prepare("SELECT payload FROM pmh_replication ORDER BY seq").all()) replayPmhEvent(restored,row.payload,"test-ciphertext");
    for (const book of [db,restored]) assert.deepEqual(book.prepare("SELECT pin FROM pmh_codes WHERE cycle=? ORDER BY pin").all(december.month).map(row=>row.pin),["MOVE","NEW"]);
    assert.equal(db.prepare("SELECT state FROM pmh_codes WHERE pin='USED'").get().state,"used");
    assert.equal(db.prepare("SELECT state FROM pmh_codes WHERE pin='HELD'").get().state,"held");
  } finally { db.close();restored.close(); }
});
