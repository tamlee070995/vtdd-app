import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export class CheckinError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: string) { super(message); }
}

export type CheckinActor = { id: string; name: string; admin: boolean };
export type CheckinGuest = {
  id: number; name: string; phone: string; orderCode: string;
  number: number | null; checkedAt: string | null; checkedBy: string | null;
};

export function openCheckinDesk(filename: string) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS desk_operators (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS desk_sessions (
      token_hash TEXT PRIMARY KEY, operator TEXT NOT NULL REFERENCES desk_operators(id), expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS desk_operator_sessions ON desk_sessions(operator);
    CREATE TABLE IF NOT EXISTS desk_limits (id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS desk_guests (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
      order_code TEXT NOT NULL, order_key TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS desk_order ON desk_guests(order_key);
    CREATE TABLE IF NOT EXISTS desk_tickets (
      number INTEGER PRIMARY KEY AUTOINCREMENT, guest_id INTEGER NOT NULL REFERENCES desk_guests(id),
      checked_at TEXT NOT NULL, checked_by TEXT NOT NULL, cancelled_at TEXT, cancelled_by TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS desk_one_active ON desk_tickets(guest_id) WHERE cancelled_at IS NULL;
    CREATE TABLE IF NOT EXISTS desk_audit (
      id INTEGER PRIMARY KEY, happened_at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
      guest_id INTEGER, ticket INTEGER, detail TEXT NOT NULL DEFAULT ''
    );
    CREATE TRIGGER IF NOT EXISTS desk_audit_no_update BEFORE UPDATE ON desk_audit BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
    CREATE TRIGGER IF NOT EXISTS desk_audit_no_delete BEFORE DELETE ON desk_audit BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
  `);
  return db;
}

let database: DatabaseSync | undefined;
export function checkinDesk() {
  if (database) return database;
  const filename = process.env.VTDD_CHECKIN_DB;
  if (!filename && process.env.NODE_ENV === "production") throw new CheckinError("Kho Check-in chưa được thiết lập.",503);
  database = openCheckinDesk(filename || resolve(".codex-run/checkin/checkin.sqlite"));
  return database;
}

export function checkinTransaction<T>(db: DatabaseSync, action: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const searchKey = (value: string) => value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/đ/g,"d");

export function checkinPhone(value: unknown) {
  const raw = text(value).replace(/[().\s-]/g,"");
  const phone = raw.startsWith("+84") ? "0" + raw.slice(3) : raw.startsWith("84") && raw.length === 11 ? "0" + raw.slice(2) : raw;
  if (!/^0\d{9,10}$/.test(phone)) throw new CheckinError("Xin nhập số điện thoại hợp lệ, gồm mã đầu 0 hoặc +84.");
  return phone;
}

export function auditCheckin(db: DatabaseSync, actor: CheckinActor, action: string, guest?: number, ticket?: number, detail = "") {
  db.prepare("INSERT INTO desk_audit(happened_at,actor,action,guest_id,ticket,detail) VALUES(?,?,?,?,?,?)")
    .run(new Date().toISOString(), `${actor.name} · ${actor.id}`, action, guest ?? null, ticket ?? null, detail);
}

const guestQuery = `SELECT g.id,g.name,g.phone,g.order_code AS orderCode,t.number,
  t.checked_at AS checkedAt,t.checked_by AS checkedBy FROM desk_guests g
  LEFT JOIN desk_tickets t ON t.guest_id=g.id AND t.cancelled_at IS NULL`;

function getGuest(db: DatabaseSync, id: number) {
  const guest = db.prepare(guestQuery+" WHERE g.id=?").get(id) as CheckinGuest | undefined;
  if (!guest) throw new CheckinError("Không tìm thấy khách.",404);
  return guest;
}

function createGuest(db: DatabaseSync, input: Record<string, unknown>) {
  const name=text(input.name), phone=checkinPhone(input.phone), orderCode=text(input.orderCode);
  if (!name || name.length > 120 || orderCode.length > 80 || /[\r\n\u0000]/.test(name+orderCode)) {
    throw new CheckinError("Xin nhập tên khách và mã SO hợp lệ.");
  }
  if (db.prepare("SELECT 1 FROM desk_guests WHERE phone=?").get(phone)) throw new CheckinError("Số điện thoại này đã có trong danh sách.",409);
  return Number(db.prepare("INSERT INTO desk_guests(name,name_key,phone,order_code,order_key) VALUES(?,?,?,?,?)")
    .run(name,searchKey(name),phone,orderCode,searchKey(orderCode)).lastInsertRowid);
}

export function checkinRoster(actor: CheckinActor, query = "", db = checkinDesk()) {
  const normalized = searchKey(query.trim().slice(0,120));
  const phoneSearch = normalized.replace(/^(?:\+84|84)(?=[\d .()-]{9,}$)/,"0").replace(/[().\s-]/g,"");
  const like = "%" + normalized.replace(/[\\%_]/g,"\\$&") + "%";
  const results = normalized
    ? db.prepare(guestQuery+` WHERE g.name_key LIKE ? ESCAPE '\\' OR g.order_key LIKE ? ESCAPE '\\'
        OR (?!='' AND g.phone LIKE ?) ORDER BY (g.phone=?) DESC,(g.order_key=?) DESC,g.name_key,g.id LIMIT 40`)
      .all(like,like,/^\d{4,11}$/.test(phoneSearch)?phoneSearch:"","%"+phoneSearch,phoneSearch,normalized)
    : db.prepare(guestQuery+" WHERE t.number IS NOT NULL ORDER BY t.number DESC LIMIT 12").all();
  const total = Number(db.prepare("SELECT count(*) n FROM desk_guests").get()?.n);
  const arrived = Number(db.prepare("SELECT count(*) n FROM desk_tickets WHERE cancelled_at IS NULL").get()?.n);
  return {actor,results:results as CheckinGuest[],stats:{total,arrived,waiting:total-arrived}};
}

function issueNumber(db: DatabaseSync, actor: CheckinActor, guest: CheckinGuest) {
  if (guest.number !== null) throw new CheckinError("Khách này đã check-in.",409);
  const number = Number(db.prepare("INSERT INTO desk_tickets(guest_id,checked_at,checked_by) VALUES(?,?,?)")
    .run(guest.id,new Date().toISOString(),`${actor.name} · ${actor.id}`).lastInsertRowid);
  auditCheckin(db,actor,"Check-in",guest.id,number);
  return getGuest(db,guest.id);
}

export function addCheckinGuest(actor: CheckinActor, input: Record<string,unknown>, arrive: boolean, db = checkinDesk()) {
  return checkinTransaction(db,()=>{
    const guest=getGuest(db,createGuest(db,input));
    auditCheckin(db,actor,"Thêm khách",guest.id);
    return arrive ? issueNumber(db,actor,guest) : guest;
  });
}

export function markCheckinGuest(actor: CheckinActor, id: number, cancelNumber?: number, db = checkinDesk()) {
  return checkinTransaction(db,()=>{
    const guest=getGuest(db,id);
    if (cancelNumber === undefined) return issueNumber(db,actor,guest);
    if (guest.number !== cancelNumber) throw new CheckinError("Số thứ tự đã đổi. Xin coi lại hồ sơ khách.",409);
    db.prepare("UPDATE desk_tickets SET cancelled_at=?,cancelled_by=? WHERE number=?")
      .run(new Date().toISOString(),`${actor.name} · ${actor.id}`,cancelNumber);
    auditCheckin(db,actor,"Hủy check-in",guest.id,cancelNumber);
    return getGuest(db,id);
  });
}

function requireDeskAdmin(actor:CheckinActor) {
  if (!actor.admin) throw new CheckinError("Chỉ Quản trị được dùng mục này.",403);
}

export function importCheckinGuests(actor: CheckinActor, input: Record<string,unknown>[], db = checkinDesk()) {
  requireDeskAdmin(actor);
  return checkinTransaction(db,()=>{
    const issues: { row: number; message: string }[]=[];
    let inserted=0;
    for (const [index,row] of input.entries()) {
      try { createGuest(db,row); inserted++; }
      catch (error) {
        if (!(error instanceof CheckinError)) throw error;
        issues.push({row:Number(row.line)||index+2,message:error.message});
      }
    }
    auditCheckin(db,actor,"Nhập danh sách CSV",undefined,undefined,`${inserted} thêm · ${issues.length} bỏ qua`);
    return {inserted,issues};
  });
}

export function checkinAdminSnapshot(actor: CheckinActor, db = checkinDesk()) {
  requireDeskAdmin(actor);
  return {
    accounts: db.prepare("SELECT id,name,enabled,created_at AS createdAt FROM desk_operators ORDER BY enabled,created_at DESC LIMIT 300").all(),
    audit: db.prepare(`SELECT a.id,a.actor,a.action,a.ticket,a.detail,a.happened_at AS happenedAt,g.name AS guest
      FROM desk_audit a LEFT JOIN desk_guests g ON a.guest_id=g.id ORDER BY a.id DESC LIMIT 60`).all(),
  };
}

export function checkinExportRows(actor:CheckinActor,db=checkinDesk()) {
  requireDeskAdmin(actor);
  return db.prepare(`SELECT t.number,g.name,g.phone,g.order_code AS orderCode,t.checked_at AS checkedAt,
    t.checked_by AS checkedBy,t.cancelled_at AS cancelledAt,t.cancelled_by AS cancelledBy
    FROM desk_guests g LEFT JOIN desk_tickets t ON g.id=t.guest_id ORDER BY t.number IS NULL,t.number,g.id`).all();
}
