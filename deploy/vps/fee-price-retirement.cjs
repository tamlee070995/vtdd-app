const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { gzipSync } = require("node:zlib");

const vietnamDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short" });
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function expired(end, today) {
  if (typeof end !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
  const [year, month, day] = end.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + 3, 0)).getUTCDate();
  return today > new Date(Date.UTC(year, month + 2, Math.min(day, last))).toISOString().slice(0, 10);
}

function retire(source, apply, now = new Date(), databasePath) {
  const metadata = fs.lstatSync(source);
  if (!metadata.isFile()) throw new Error("Tập tin nguồn phải là tập tin thường.");
  const bytes = fs.readFileSync(source);
  const current = JSON.parse(bytes);
  if (!Array.isArray(current.prices) || !Array.isArray(current.listPrices) || !Array.isArray(current.rules)) {
    throw new Error("Nguồn bảng giá và trợ giá chưa đúng định dạng.");
  }
  const today = vietnamDay.format(now);
  const expiredModels = [];
  const expiredList = [];
  const expiredRules = [];
  current.prices = current.prices.map((book, index) => {
    if (!expired(book.to, today) || !Object.keys(book.models).length) return book;
    expiredModels.push({ index, book });
    return { ...book, models: {} };
  });
  current.listPrices = current.listPrices.filter(row => {
    if (!expired(row.to, today)) return true;
    expiredList.push(row);
    return false;
  });
  current.rules = current.rules.filter(rule => {
    if (!expired(rule.to, today)) return true;
    expiredRules.push(rule);
    return false;
  });
  let removedTransactions=0;
  if(databasePath&&fs.existsSync(databasePath)&&Array.isArray(current.transactions)&&current.transactions.length){
    const {DatabaseSync}=require("node:sqlite");
    const db=new DatabaseSync(databasePath,{readOnly:true});
    try{
      const row=db.prepare("SELECT payload FROM fee_records WHERE kind='tx-policy' AND id='current'").get();
      if(row&&JSON.parse(row.payload).originalArchived===true){
        removedTransactions=current.transactions.length;
        current.transactions=[];
      }
    }finally{db.close();}
  }
  const counts = { modelBooks: expiredModels.length, listRows: expiredList.length, rules: expiredRules.length };
  if(removedTransactions)counts.originalTransactions=removedTransactions;
  const keepPrices=counts.modelBooks||counts.listRows||counts.rules;
  if (!apply || (!keepPrices && !removedTransactions)) return counts;

  const before = digest(bytes);
  const after = Buffer.from(JSON.stringify(current));
  const nextDigest = digest(after);
  if(keepPrices){
    const archive = path.join(path.dirname(source), "price-retention");
    fs.mkdirSync(archive, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(archive).isDirectory()) throw new Error("Chỗ lưu bảng giá chưa hợp lệ.");
    const backup = path.join(archive, before + "-" + nextDigest + ".json.gz");
    const backupData = { before, after: nextDigest, models: expiredModels, list: expiredList };
    if (expiredRules.length) backupData.rules = expiredRules;
    const saved = gzipSync(JSON.stringify(backupData));
    try { fs.writeFileSync(backup, saved, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if (error.code !== "EEXIST" || !fs.readFileSync(backup).equals(saved)) throw error;
    }
  }
  const temp = source + ".retention." + process.pid;
  fs.writeFileSync(temp, after, { flag: "wx", mode: 0o600 });
  try {
    if (process.platform !== "win32") fs.chownSync(temp, metadata.uid, metadata.gid);
    fs.chmodSync(temp, metadata.mode & 0o777);
    if (digest(fs.readFileSync(source)) !== before) throw new Error("Nguồn giá vừa đổi. Sẽ kiểm lại vào lần sau.");
    fs.renameSync(temp, source);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return counts;
}

module.exports = { retire };
if (require.main === module) {
  const [mode, source] = process.argv.slice(2);
  if (!["--check", "--apply"].includes(mode) || !source || !path.isAbsolute(source)) throw new Error("Xin cung cấp tập tin nguồn và cách chạy.");
  console.log(retire(source, mode === "--apply",new Date(),path.join(path.dirname(source),"store","live.sqlite")));
}
