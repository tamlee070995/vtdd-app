const assert=require("node:assert/strict");
const {test}=require("node:test");
const load=require("../scripts/pmh-runtime-loader.cjs");
process.env.VTDD_CHECKIN_DB=":memory:";
const {checkinDesk,addCheckinGuest,markCheckinGuest,checkinRoster,checkinAdminSnapshot,checkinExportRows,importCheckinGuests}=load("lib/checkin-desk.ts");
const {registerCheckinOperator,loginCheckinOperator,approveCheckinOperator,checkinOperator}=load("lib/checkin-desk-auth.ts");
const {parseCheckinDeskCsv,checkinResultsCsv}=load("lib/checkin-desk-csv.ts");

test("registrations can only become check-in operators, and revoking them ends all their sessions",async()=>{
  const admin={id:"admin/100",name:"Quản trị thử",admin:true};
  const credentials={username:"quay-thu",name:"Quầy thử",password:"FixtureOnly789"};
  await registerCheckinOperator(credentials,"local");
  await assert.rejects(loginCheckinOperator(credentials,"local"),{status:403});
  assert.throws(()=>approveCheckinOperator({...admin,admin:false},credentials.username,true),{status:403});
  approveCheckinOperator(admin,credentials.username,true);
  const first=await loginCheckinOperator(credentials,"local"),second=await loginCheckinOperator(credentials,"local");
  assert.equal(first.actor.admin,false);
  assert.equal(checkinOperator(first.token).id,credentials.username);
  assert.throws(()=>checkinAdminSnapshot(first.actor),{status:403});
  assert.throws(()=>checkinExportRows(first.actor),{status:403});
  approveCheckinOperator(admin,credentials.username,false);
  assert.equal(checkinOperator(first.token),null);
  assert.equal(checkinOperator(second.token),null);
});

test("phone normalization, searching and cancellation preserve ticket history and never reuse a number",()=>{
  const admin={id:"admin/100",name:"Quản trị thử",admin:true};
  const actor={id:"desk-1",name:"Quầy 1",admin:false};
  const row={name:"Đỗ Hạnh",phone:"+84 (91) 012 3456",orderCode:"SO-0900"};
  const arrived=addCheckinGuest(actor,row,true);
  assert.equal(arrived.phone,"0910123456");
  assert.ok(arrived.number>0);
  assert.throws(()=>addCheckinGuest(actor,{...row,phone:"0910 123 456"},true),{status:409});
  assert.throws(()=>markCheckinGuest(actor,arrived.id),{status:409});
  for(const query of ["do hanh","3456","+84910123456","SO-0900"]){
    assert.equal(checkinRoster(actor,query).results[0]?.id,arrived.id);
  }
  const canceled=markCheckinGuest(actor,arrived.id,arrived.number);
  assert.equal(canceled.number,null);
  const renewed=markCheckinGuest(actor,arrived.id);
  assert.ok(renewed.number>arrived.number);
  assert.throws(()=>markCheckinGuest(actor,arrived.id,arrived.number),{status:409});
  const exported=checkinExportRows(admin);
  assert.ok(exported.find(row=>row.number===arrived.number).cancelledAt);
  assert.match(checkinResultsCsv(exported),/"Hủy"/);
  assert.ok(checkinAdminSnapshot(admin).audit.find(entry=>entry.action==="Hủy check-in"&&entry.ticket===arrived.number));
  assert.equal(checkinDesk().prepare("PRAGMA quick_check").get().quick_check,"ok");
});

test("CSV preserves quoted fields, reports invalid and duplicate lines, and escapes Excel formulas",()=>{
  const admin={id:"admin/100",name:"Quản trị thử",admin:true};
  const parsed=parseCheckinDeskCsv('\uFEFFTên KH;SĐT;Mã SO\r\n"Khách, ""A""";0908200300;SO5\r\nKhách B;+84908200300;\r\nKhách C;bad;');
  assert.equal(parsed[0].name,'Khách, "A"');
  const imported=importCheckinGuests(admin,parsed);
  assert.equal(imported.inserted,1);
  assert.deepEqual(imported.issues.map(issue=>issue.row),[3,4]);
  assert.match(checkinResultsCsv([{name:"=1+2"}]),/"'=1\+2"/);
  assert.throws(()=>parseCheckinDeskCsv("Tên KH\nKhách"),/SĐT/);
  assert.throws(()=>parseCheckinDeskCsv('Tên KH,SĐT\n"Khách'),/ngoặc kép/);
});
