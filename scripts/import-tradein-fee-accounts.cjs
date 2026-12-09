const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const load = require("./pmh-runtime-loader.cjs");

const folder = path.resolve(process.argv[2] || ".codex-run/fee-preview");
const database = path.join(folder, process.argv[3] || "workbench-gas-local.sqlite");
const current = path.join(folder, "accounts-gas.json");
const originals = path.join(folder, "accounts-gas-original.json");
const matrix = path.join(folder, "accounts-gas-access.json");
const original = JSON.parse(fs.readFileSync(originals, "utf8"));
const { rolePerms, userPerms } = JSON.parse(fs.readFileSync(matrix, "utf8"));
if (!original.length || !original.some(account => account.role === "admin" && account.active) ||
    !original.every(account => typeof account.id === "string" && /^[a-z0-9_.-]{1,40}$/.test(account.id) &&
      account.authScheme === "gas-sha256" && /^[0-9a-f]{64}$/.test(account.passwordHash) && account.salt &&
      (account.role !== "partner" || /^\d{2,15}$/.test(account.partner)))) {
  throw new Error("Danh sách USERS chưa đúng định dạng hoặc thiếu tài khoản quản trị đang dùng.");
}
if (!fs.existsSync(database)) throw new Error("Không tìm thấy kho hồ sơ thử.");
if (process.platform === "win32" && !fs.existsSync(path.join(folder, "gas-auth.dpapi")) && !process.env.VTDD_FEE_GAS_AUTH_PEPPER) {
  throw new Error("Chưa có khóa xác nhận mật khẩu, giữ phiên đăng nhập hiện có.");
}

process.env.VTDD_TRADEIN_FEE_DB = database;
const { feeTransaction, tradeinFeeDatabase } = load("lib/tradein-fee-db.ts");
const { record, putRecord, feeAudit } = load("lib/tradein-fee-system.ts");
const db = tradeinFeeDatabase();
const fixtures = JSON.parse(fs.readFileSync(current, "utf8"));
const retired = fixtures.filter(account => account.authScheme !== "gas-sha256" && !original.some(real => real.id === account.id));
const fixtureCopy = path.join(folder, "accounts-gas-fixture.backup.json");
if (retired.length && !fs.existsSync(fixtureCopy)) fs.copyFileSync(current, fixtureCopy, fs.constants.COPYFILE_EXCL);
const staged = current + "." + randomUUID() + ".new";
fs.writeFileSync(staged, JSON.stringify(original));
try {
  const summary = feeTransaction(db, () => {
    const previewRoleGrants = {
      category: { "SOURCES.VIEW": true, "SOURCES.UPLOAD": true, "SOURCES.PUBLISH": true, "SOURCES.ROLLBACK": true },
      partner: { "EXPORT.VIEW": true, "EXPORT.DOWNLOAD": true },
    };
    for (const [role, source] of Object.entries(rolePerms)) {
      const local = record("role-permissions", role, db);
      putRecord("role-permissions", role, { ...source, ...previewRoleGrants[role], ...local }, db);
    }
    for (const [id, source] of Object.entries(userPerms)) {
      if (original.some(account => account.id === id)) {
        putRecord("user-permissions", id, { ...source, ...record("user-permissions", id, db) }, db);
      }
    }
    const bindOwner = db.prepare("UPDATE fee_cases SET owner=? WHERE lower(owner)=?");
    let transferred = 0;
    for (const account of original) transferred += Number(bindOwner.run(account.id, "gas:" + account.id).changes);
    const warranty = original.filter(account => account.role === "pbh");
    if (warranty.length === 1) transferred += Number(bindOwner.run(warranty[0].id, "pbh-thu").changes);
    for (const account of retired) {
      db.prepare("DELETE FROM fee_sessions WHERE account=?").run(account.id);
      const local = record("account", account.id, db);
      if (local) putRecord("account", account.id, { ...local, active: false }, db);
    }
    feeAudit("local", "Nạp tài khoản GAS", "USERS", String(original.length), db);
    fs.renameSync(staged, current);
    return { accounts: original.length, active: original.filter(account => account.active).length, transferred, retired: retired.length };
  });
  console.log(JSON.stringify(summary));
} catch (error) {
  if (retired.length) fs.copyFileSync(fixtureCopy, current);
  throw error;
} finally {
  if (fs.existsSync(staged)) fs.unlinkSync(staged);
  db.close();
}
