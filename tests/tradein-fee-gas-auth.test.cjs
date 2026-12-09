const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");

const password = "MatKhauGoc7";
const testKey = "khoa-gia-lap-cho-bai-kiem-tra";
const salt = "gas-salt-fixture";
const hash = text => createHash("sha256").update(text).digest("hex");

test("GAS accounts verify the original password, then use a local hash and respect a pending password change", async t => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(),"fee-auth-"));
  t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
  const target = path.join(work,"accounts.json");
  process.env.VTDD_TRADEIN_FEE_ACCOUNTS = target;
  process.env.VTDD_TRADEIN_FEE_DB = ":memory:";
  delete process.env.VTDD_FEE_GAS_AUTH_PEPPER;
  fs.writeFileSync(target, JSON.stringify([
    { id:"original", name:"Nhân viên gốc", role:"pbh", active:true, authScheme:"gas-sha256", salt,
      passwordHash:hash(`${testKey}|${salt}|${password}`),mustChangePassword:true },
    { id:"legacy", name:"Tài khoản cũ", role:"partner", partner:"56542", active:true, authScheme:"gas-sha256", salt,
      passwordHash:hash(`${salt}|${password}`) },
    { id:"locked", name:"Tài khoản khóa", role:"pbh", active:false, authScheme:"gas-sha256", salt,
      passwordHash:hash(`${testKey}|${salt}|${password}`) },
  ]));
  const { loginTradeinFee, changeFeePassword, tradeinFeeActor, sharedFeeActor } = load("lib/tradein-fee-auth.ts");
  await assert.rejects(loginTradeinFee("original",password), {status:503});
  assert.equal((await loginTradeinFee("legacy",password)).actor.partner,"56542");
  process.env.VTDD_FEE_GAS_AUTH_PEPPER = testKey;
  const invalid = {status:401,message:"Tên đăng nhập hoặc mật khẩu chưa đúng."};
  await assert.rejects(loginTradeinFee("locked","KhacGoC7"),invalid);
  await assert.rejects(loginTradeinFee("chua-co",password),invalid);
  await assert.rejects(loginTradeinFee("locked",password), {
    status:403,message:"Tài khoản đã bị khóa. Xin liên lạc Quản trị để được mở lại.",
  });
  const db = load("lib/tradein-fee-db.ts").tradeinFeeDatabase();
  assert.equal(db.prepare("SELECT count(*) AS n FROM fee_sessions WHERE account=?").get("locked").n,0);
  const legacyBucket=hash("legacy"), lockExpires=Date.now()+45_000;
  db.prepare("INSERT INTO fee_login_attempts VALUES(?,?,?)").run(legacyBucket,8,lockExpires);
  await assert.rejects(loginTradeinFee("legacy",password), error=>{
    assert.equal(error.status,429);
    assert.equal(error.code,"FEE_LOGIN_RATE_LIMIT");
    assert.ok(error.retryAfterSeconds>0&&error.retryAfterSeconds<=45);
    assert.match(error.message,/giây/);
    return true;
  });
  assert.equal(db.prepare("SELECT expires FROM fee_login_attempts WHERE bucket=?").get(legacyBucket).expires,lockExpires);
  db.prepare("UPDATE fee_login_attempts SET expires=? WHERE bucket=?").run(Date.now()-1,legacyBucket);
  assert.equal((await loginTradeinFee("legacy",password)).actor.partner,"56542");
  await assert.rejects(loginTradeinFee("original","KhacGoC7"), {status:401});
  const session = await loginTradeinFee("original",password);
  assert.deepEqual(session.actor.permissions, ["ACCOUNT.PASSWORD"]);
  delete process.env.VTDD_FEE_GAS_AUTH_PEPPER;
  await changeFeePassword(session.actor,{currentPassword:password,password:"MatKhauMoi9"});
  assert.equal(tradeinFeeActor(session.token),null);
  const refreshed = await loginTradeinFee("original","MatKhauMoi9");
  assert.ok(refreshed.actor.permissions.includes("CASE.CREATE"));
  assert.equal(refreshed.actor.mustChangePassword,undefined);
  const bucket=hash(refreshed.token);
  const staleActivity=Date.now()-120_000;
  db.prepare("UPDATE fee_session_activity SET seen=? WHERE token_hash=?").run(staleActivity,bucket);
  assert.ok(tradeinFeeActor(refreshed.token));
  assert.equal(db.prepare("SELECT seen FROM fee_session_activity WHERE token_hash=?").get(bucket).seen,staleActivity);
  assert.ok(tradeinFeeActor(refreshed.token,true));
  assert.ok(db.prepare("SELECT seen FROM fee_session_activity WHERE token_hash=?").get(bucket).seen>staleActivity);
  db.prepare("UPDATE fee_session_activity SET seen=? WHERE token_hash=?").run(Date.now()-4*60*60_000,bucket);
  assert.equal(tradeinFeeActor(refreshed.token,true),null);
  db.prepare("INSERT INTO fee_login_attempts VALUES(?,?,?)").run("preview",80,Date.now()+60_000);
  assert.ok((await loginTradeinFee("original","MatKhauMoi9")).actor);
  assert.equal(db.prepare("SELECT count FROM fee_login_attempts WHERE bucket=?").get("preview").count,80);

  const { putRecord } = load("lib/tradein-fee-system.ts");
  const identity={code:"00100",token:"signed-staff-fixture",issued:Date.now(),expires:Date.now()+60_000};
  assert.equal(sharedFeeActor(identity),null);
  putRecord("staff-link","legacy",identity.code,db);
  assert.equal(sharedFeeActor(identity),null);
  putRecord("staff-link","legacy","00200",db);
  putRecord("staff-link","original",identity.code,db);
  putRecord("user-permissions","original",{"CASE.CREATE":false},db);
  const linked=sharedFeeActor(identity);
  assert.equal(linked.id,"original");
  assert.equal(linked.role,"pbh");
  assert.equal(linked.staffCode,"00100");
  assert.equal(linked.permissions.includes("CASE.CREATE"),false);
  assert.equal(linked.permissions.includes("ACCOUNT.PASSWORD"),false);
  await assert.rejects(loginTradeinFee("original","MatKhauMoi9"),{status:403});
  const staffBucket=hash("staff:"+identity.token);
  db.prepare("UPDATE fee_session_activity SET seen=? WHERE token_hash=?").run(Date.now()-4*60*60_000,staffBucket);
  assert.equal(sharedFeeActor(identity),null);
  assert.equal(sharedFeeActor(identity,true),null);
  assert.ok(sharedFeeActor({...identity,token:"new-signed-staff-fixture"}));
  putRecord("staff-session-revoked","original",identity.issued,db);
  assert.equal(sharedFeeActor({...identity,token:"new-signed-staff-fixture"}),null);
});
