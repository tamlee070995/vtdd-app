import { createHash, randomBytes, scrypt as derive, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { auditCheckin, checkinDesk, checkinTransaction, CheckinError, type CheckinActor } from "./checkin-desk";
import { CHECKIN_SESSION_COOKIE } from "./tool-session-cookies";

const scrypt=promisify(derive);
export const checkinCookie=CHECKIN_SESSION_COOKIE;
export const checkinSessionSeconds=8*60*60;
const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
const clean=(value:unknown)=>typeof value==="string"?value.trim():"";

function limit(buckets: { key:string; count:number; minutes:number }[]) {
  const db=checkinDesk(), now=Date.now();
  checkinTransaction(db,()=>{
    db.prepare("DELETE FROM desk_limits WHERE expires<=?").run(now);
    const read=db.prepare("SELECT attempts FROM desk_limits WHERE id=?");
    const add=db.prepare("INSERT INTO desk_limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=attempts+1");
    for(const item of buckets){
      if(Number(read.get(item.key)?.attempts ?? 0)>=item.count)throw new CheckinError("Đã thử nhiều lần. Xin đợi rồi thử lại.",429);
      add.run(item.key,now+item.minutes*60_000);
    }
  });
}

export async function registerCheckinOperator(input:Record<string,unknown>,ip:string) {
  const id=clean(input.username).toLowerCase(),name=clean(input.name),password=input.password;
  if(!/^[a-z0-9._-]{3,40}$/.test(id)||!name||name.length>80||/[\r\n\u0000]/.test(name)||
    typeof password!=="string"||password.length<8||password.length>128) {
    throw new CheckinError("Tên đăng nhập cần 3–40 ký tự, gồm chữ không dấu, số, dấu chấm hoặc dấu gạch. Mật khẩu cần ít nhứt 8 ký tự.");
  }
  limit([{key:"register:"+digest(ip),count:150,minutes:60}]);
  const db=checkinDesk(), salt=randomBytes(24).toString("hex");
  const hash=(await scrypt(password,salt,32) as Buffer).toString("hex");
  checkinTransaction(db,()=>{
    const inserted=db.prepare("INSERT INTO desk_operators(id,name,salt,password_hash,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
      .run(id,name,salt,hash,new Date().toISOString()).changes;
    if(!inserted)throw new CheckinError("Tên đăng nhập này đã được sử dụng.",409);
    auditCheckin(db,{id,name,admin:false},"Ghi danh");
  });
}

export async function loginCheckinOperator(input:Record<string,unknown>,ip:string) {
  const id=clean(input.username).toLowerCase(),password=input.password;
  if(!/^[a-z0-9._-]{3,40}$/.test(id)||typeof password!=="string"||!password||password.length>128){
    throw new CheckinError("Tên đăng nhập hoặc mật khẩu chưa đúng.",401);
  }
  const accountKey="login:"+digest(id),ipKey="network:"+digest(ip),db=checkinDesk();
  limit([{key:accountKey,count:8,minutes:10},{key:ipKey,count:240,minutes:10}]);
  const found=db.prepare("SELECT name,salt,password_hash FROM desk_operators WHERE id=?").get(id);
  const candidate=await scrypt(password,String(found?.salt||"checkin-login-validation"),32) as Buffer;
  const expected=Buffer.from(String(found?.password_hash||"0".repeat(64)),"hex");
  if(!timingSafeEqual(candidate,expected)||!found)throw new CheckinError("Tên đăng nhập hoặc mật khẩu chưa đúng.",401);
  const token=randomBytes(32).toString("base64url"),now=Date.now();
  const actor=checkinTransaction(db,()=>{
    db.prepare("DELETE FROM desk_limits WHERE id=?").run(accountKey);
    db.prepare("UPDATE desk_limits SET attempts=max(attempts-1,0) WHERE id=?").run(ipKey);
    const active=db.prepare("SELECT enabled FROM desk_operators WHERE id=?").get(id);
    if(!active?.enabled)return null;
    db.prepare("DELETE FROM desk_sessions WHERE expires<=?").run(now);
    db.prepare("INSERT INTO desk_sessions VALUES(?,?,?)").run(digest(token),id,now+checkinSessionSeconds*1000);
    const actor={id,name:String(found.name),admin:false};
    auditCheckin(db,actor,"Đăng nhập");
    return actor;
  });
  if(!actor)throw new CheckinError("Tài khoản chưa được Quản trị duyệt hoặc đã bị thu hồi quyền.",403);
  return {actor,token};
}

export function checkinOperator(token: string | undefined) {
  if(!token||!/^[\w-]{43}$/.test(token))return null;
  const row=checkinDesk().prepare(`SELECT o.id,o.name FROM desk_sessions s JOIN desk_operators o ON o.id=s.operator
    WHERE s.token_hash=? AND s.expires>? AND o.enabled=1`).get(digest(token),Date.now());
  return row?{id:String(row.id),name:String(row.name),admin:false}:null;
}

export function logoutCheckinOperator(token: string | undefined) {
  if(!token||!/^[\w-]{43}$/.test(token))return;
  const actor=checkinOperator(token),db=checkinDesk();
  checkinTransaction(db,()=>{
    db.prepare("DELETE FROM desk_sessions WHERE token_hash=?").run(digest(token));
    if(actor)auditCheckin(db,actor,"Đăng xuất");
  });
}

export function approveCheckinOperator(admin:CheckinActor,id:string,enabled:boolean) {
  if(!admin.admin)throw new CheckinError("Chỉ Quản trị được duyệt tài khoản.",403);
  const db=checkinDesk();
  checkinTransaction(db,()=>{
    const account=db.prepare("SELECT enabled,name FROM desk_operators WHERE id=?").get(id);
    if(!account)throw new CheckinError("Không tìm thấy tài khoản.",404);
    if(Boolean(account.enabled)===enabled)return;
    db.prepare("UPDATE desk_operators SET enabled=? WHERE id=?").run(Number(enabled),id);
    if(!enabled)db.prepare("DELETE FROM desk_sessions WHERE operator=?").run(id);
    auditCheckin(db,admin,enabled?"Duyệt tài khoản":"Thu hồi quyền Check-in",undefined,undefined,`${account.name} · ${id}`);
  });
}
