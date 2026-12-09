import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { promisify } from "node:util";
import { feeTransaction, tradeinFeeDatabase } from "./tradein-fee-db";
import { FeeWorkflowError, type FeeActor } from "./tradein-fee-workflow";
import { feeEffectivePermissions, feePermissionAvailable, feePermissions, feeRoles, isFeeCategory, type FeePermission } from "./tradein-fee-permissions";
import { cleanFeeText, dropRecord, feeAudit, feeSettings, putRecord, record, records, requireFee } from "./tradein-fee-system";
import { gasFeeCredential } from "./tradein-fee-gas-credentials";

type Account = FeeActor & { salt: string; passwordHash: string; active?: boolean; authScheme?: "gas-sha256" | "scrypt" };
type Registration = { id:string; name:string; salt:string; passwordHash:string; status:"waiting"|"approved"|"denied" };
const derive = promisify(scrypt);
const sessionSeconds = 8 * 60 * 60;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const placeholder = { salt: "8f7464b9d572398e967a40e536318f0d", passwordHash: "0".repeat(64) };
let accountsCache: { path: string; mtime: number; accounts: Account[] } | undefined;
export { FEE_SESSION_COOKIE, FEE_SESSION_PATH } from "./tool-session-cookies";
const STAFF_LINK = "staff-link";

function configuredAccounts() {
  const path = process.env.VTDD_TRADEIN_FEE_ACCOUNTS;
  if (!path) throw new Error("Thiếu cấu hình tài khoản.");
  const mtime = statSync(path).mtimeMs;
  if (accountsCache?.path === path && accountsCache.mtime === mtime) return accountsCache.accounts;
  const accounts: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(accounts) || !accounts.every(account => account
    && typeof account.id === "string" && typeof account.name === "string"
    && (account.role==="category" || feeRoles.some(role=>role===account.role))
    && (account.role !== "partner" || typeof account.partner === "string" && account.partner.trim())
    && (account.authScheme === "gas-sha256" ? typeof account.salt === "string" && account.salt.length > 0 && account.salt.length <= 200
      : (account.authScheme === undefined || account.authScheme === "scrypt") && /^[0-9a-f]{32}$/.test(account.salt))
    && /^[0-9a-f]{64}$/.test(account.passwordHash))
    || new Set(accounts.map(account => account.id)).size !== accounts.length) {
    throw new Error("Tập tin tài khoản chưa đúng định dạng.");
  }
  accountsCache = { path, mtime, accounts };
  return accountsCache.accounts;
}

function publicActor(account: Account): FeeActor {
  const role = record<Record<string,boolean>>("role-permissions",account.role);
  const legacy = isFeeCategory(account.role) && account.role!=="category" ? record<Record<string,boolean>>("role-permissions","category") : undefined;
  const user = record<Record<string,boolean>>("user-permissions",account.id);
  return { id: account.id, name: account.name, role: account.role,
    permissions: account.mustChangePassword ? ["ACCOUNT.PASSWORD"] : feeEffectivePermissions(account.role,{...legacy,...role,...user}),
    ...(account.role === "partner" ? { partner: account.partner, partnerName: account.partnerName } : {}),
    ...(account.mustChangePassword ? { mustChangePassword: true } : {}) };
}

function getAccount(id:string) {
  return record<Account>("account",id) ?? configuredAccounts().find(entry=>entry.id===id);
}
function publicAccount(account: Account) {
  return { ...publicActor(account), active: account.active!==false,
    linkedStaffCode:record<string>(STAFF_LINK,account.id),
    overrides:record<Record<string,boolean>>("user-permissions",account.id)??{} };
}

export function feeActorForStaff(staffCode: string): FeeActor | null {
  const link = records<string>(STAFF_LINK).filter(item=>item.value===staffCode);
  if(link.length!==1) return null;
  const account = getAccount(link[0].id);
  if(!account||account.active===false||account.role==="partner")return null;
  const actor=publicActor({...account,mustChangePassword:false});
  return {...actor,staffCode,permissions:actor.permissions?.filter(key=>key!=="ACCOUNT.PASSWORD")};
}

export function feeLoginSources(id: string, staffCode: string) {
  const direct = getAccount(id);
  return { staff: /^\d{1,20}$/.test(staffCode) && !!feeActorForStaff(staffCode),
    separate: !!direct && !record<string>(STAFF_LINK,id) };
}
export function feeAccounts(actor:FeeActor) {
  requireFee(actor,"USERS.VIEW");
  const accounts = new Map(configuredAccounts().map(entry=>[entry.id,entry]));
  for(const item of records<Account>("account")) accounts.set(item.id,item.value);
  return { accounts:[...accounts.values()].map(publicAccount).sort((a,b)=>a.id.localeCompare(b.id)),
    registrations:records<Registration>("registration").map(({value,at})=>({id:value.id,name:value.name,status:value.status,at})),
    rolePermissions:records<Record<string,boolean>>("role-permissions").map(({id,value})=>({id,value})) };
}

function accountId(value:unknown, existing = false) {
  const id=cleanFeeText(value,80).toLowerCase();
  if(!(existing?/^[a-z0-9_.-]{1,40}$/:/^[a-z0-9-]{3,40}$/).test(id)) {
    throw new FeeWorkflowError(existing ? "Tên đăng nhập chưa hợp lệ." : "Tên đăng nhập cần 3 tới 40 chữ cái không dấu, chữ số hoặc dấu gạch ngang.");
  }
  return id;
}
async function newScrypt(password:string) {
  const salt=randomBytes(16);
  return {authScheme:"scrypt" as const, salt:salt.toString("hex"), passwordHash:(await derive(password,salt,32) as Buffer).toString("hex")};
}
async function credentials(value:unknown) {
  if(typeof value!=="string"||value.length<8||value.length>128||value!==value.trim()||!/[A-Z]/.test(value)||!/\d/.test(value)) {
    throw new FeeWorkflowError("Mật khẩu cần ít nhất 8 ký tự, có chữ hoa và chữ số.");
  }
  return newScrypt(value);
}

async function matchesAccount(account:Account|undefined,password:string) {
  if(account?.authScheme==="gas-sha256") {
    const result=gasFeeCredential(account.salt,account.passwordHash,password);
    if(result==="unavailable") throw new FeeWorkflowError("Chưa xác nhận được mật khẩu của tài khoản cũ. Xin liên lạc Quản trị.",503);
    return result==="match";
  }
  const stored=account??placeholder;
  return timingSafeEqual(await derive(password,Buffer.from(stored.salt,"hex"),32) as Buffer,Buffer.from(stored.passwordHash,"hex"))&&Boolean(account);
}
export async function registerFeeAccount(data:Record<string,unknown>) {
  const id=accountId(data.username), name=cleanFeeText(data.name);
  if(!name) throw new FeeWorkflowError("Xin nhập họ tên.");
  const auth=await credentials(data.password);
  const db=tradeinFeeDatabase();
  feeTransaction(db,()=>{
    if(getAccount(id)||record("registration",id)) throw new FeeWorkflowError("Tên đăng nhập đã có hoặc đã gởi ghi danh.",409);
    putRecord("registration",id,{id,name,...auth,status:"waiting"},db);
    feeAudit(id,"Gởi ghi danh",id,"",db);
  });
}
export async function verifyFeePassword(actor:FeeActor,password:unknown) {
  const account=getAccount(actor.id);
  if(actor.staffCode){
    const {getCurrentStaffFromCookies}=await import("./staff-auth");
    const {verifyPassword}=await import("./staff-security");
    const staff=await getCurrentStaffFromCookies();
    if(account&&account.active!==false&&account.role!=="partner"&&staff&&!staff.forceSetup&&!staff.mustChangePassword&&
      staff.maNV===actor.staffCode&&record<string>(STAFF_LINK,actor.id)===staff.maNV&&
      typeof password==="string"&&password.length<=128&&verifyPassword(password,staff.staff.password))return account;
    throw new FeeWorkflowError("Mật khẩu nhân viên hiện tại chưa đúng hoặc quyền đã đổi.",403);
  }
  if(!account||account.active===false||typeof password!=="string"||password.length>128||!await matchesAccount(account,password)) {
    throw new FeeWorkflowError("Mật khẩu hiện tại chưa đúng.",403);
  }
  return account;
}
function revoke(id:string) { tradeinFeeDatabase().prepare("DELETE FROM fee_sessions WHERE account=?").run(id); }
export async function changeFeePassword(actor:FeeActor,data:Record<string,unknown>) {
  requireFee(actor,"ACCOUNT.PASSWORD");
  const current=await verifyFeePassword(actor,data.currentPassword);
  if(data.currentPassword===data.password) throw new FeeWorkflowError("Xin chọn mật khẩu mới.");
  const auth=await credentials(data.password);
  const db=tradeinFeeDatabase();
  feeTransaction(db,()=>{ putRecord("account",actor.id,{...current,...auth,mustChangePassword:false},db); revoke(actor.id); feeAudit(actor.id,"Đổi mật khẩu",actor.id,"",db); });
}
function identity(data:Record<string,unknown>, current?:Account) {
  const role=feeRoles.find(role=>role===data.role);
  const partner=cleanFeeText(data.partner,30);
  if(!role || (role==="partner"&&!/^\d{2,15}$/.test(partner))) throw new FeeWorkflowError("Xin chọn vai trò và nhập đúng mã đối tác.");
  const partnerName=role==="partner"
    ? (typeof data.partnerName==="string"?cleanFeeText(data.partnerName,180):current?.partner===partner?current.partnerName:undefined)
    : undefined;
  return {role,partner:role==="partner"?partner:undefined,partnerName};
}
export async function manageFeeAccount(actor:FeeActor,data:Record<string,unknown>,confirmPassword:()=>Promise<unknown>=()=>verifyFeePassword(actor,data.currentPassword)) {
  const action=data.change;
  const tab = { create:"USERS.CREATE", approve:"USERS.APPROVE", deny:"USERS.APPROVE", edit:"USERS.EDIT_ACCOUNT", access:"USERS.PERMISSIONS",
    "role-access":"USERS.PERMISSIONS", status:"USERS.STATUS", reset:"USERS.RESET_PASSWORD", revoke:"SECURITY.SESSIONS", "staff-link":"USERS.EDIT_ACCOUNT" } as const;
  if(typeof action!=="string"||!Object.hasOwn(tab,action)) throw new FeeWorkflowError("Xin chọn thao tác quản trị.");
  requireFee(actor,tab[action as keyof typeof tab]);
  await confirmPassword();
  const id=accountId(data.id,action!=="create");
  const auth=action==="create"||action==="reset"?await credentials(data.password):null;
  const staffCode=cleanFeeText(data.staffCode,25);
  if(action==="staff-link"&&typeof data.staffCode!=="string")throw new FeeWorkflowError("Xin xác nhận mã nhân viên cần liên kết.");
  if(action==="staff-link"&&staffCode){
    if(!/^\d{1,20}$/.test(staffCode))throw new FeeWorkflowError("Xin nhập mã nhân viên hợp lệ.");
    const {findStaffByMaNV}=await import("./staff-store");
    const staff=await findStaffByMaNV(staffCode);
    if(!staff||staff.maNV!==staffCode||staff.status.trim().toLowerCase()!=="active")throw new FeeWorkflowError("Mã nhân viên chưa có tài khoản nội bộ đang hoạt động.");
  }
  const permission=cleanFeeText(data.permission);
  const db=tradeinFeeDatabase();
  feeTransaction(db,()=>{
    const entry=getAccount(id);
    if(action==="approve"||action==="deny") {
      const pending=record<Registration>("registration",id,db);
      if(!pending||pending.status!=="waiting"||entry) throw new FeeWorkflowError("Ghi danh này vừa thay đổi.",409);
      const {status,...rest}=pending;
      void status;
      if(action==="approve") putRecord("account",id,{...rest,...identity(data),active:true},db);
      putRecord("registration",id,{id,name:pending.name,status:action==="approve"?"approved":"denied"},db);
    } else if(action==="create") {
      if(entry||record("registration",id,db)) throw new FeeWorkflowError("Tên đăng nhập đã có.",409);
      const name=cleanFeeText(data.name);
      if(!name) throw new FeeWorkflowError("Xin nhập họ tên.");
      putRecord("account",id,{id,name,...identity(data),...auth,active:true},db);
    } else if(action==="access"||action==="role-access") {
      if(!Object.hasOwn(feePermissions,permission)||permission==="ACCOUNT.PASSWORD"||/^(USERS|SECURITY|CONFIG|HEALTH|LINE|HOTBONUS)\./.test(permission)) {
        throw new FeeWorkflowError("Quyền này chỉ cấp theo vai trò quản trị.");
      }
      const kind=action==="access"?"user-permissions":"role-permissions";
      const targetRole = action === "role-access" ? feeRoles.find(role => role === id) : entry?.role;
      if (!targetRole || targetRole === "admin") throw new FeeWorkflowError("Không tìm thấy tài khoản hoặc vai trò được phân quyền.");
      if (data.effect === "allow" && !feePermissionAvailable(targetRole, permission as FeePermission)) {
        throw new FeeWorkflowError("Quyền này không áp dụng cho vai trò đã chọn.",403);
      }
      const updates=record<Record<string,boolean>>(kind,id,db)??{};
      if(data.effect==="inherit") delete updates[permission];
      else if(data.effect==="allow"||data.effect==="deny") updates[permission]=data.effect==="allow";
      else throw new FeeWorkflowError("Xin chọn cách cấp quyền.");
      putRecord(kind,id,updates,db);
    } else {
      if(!entry) throw new FeeWorkflowError("Chưa tìm thấy tài khoản.",404);
      const linked=record<string>(STAFF_LINK,id,db);
      if(action==="staff-link"){
        if(entry.role==="partner")throw new FeeWorkflowError("Tài khoản đối tác đăng nhập riêng theo công ty.",403);
        if(staffCode&&records<string>(STAFF_LINK,db).some(item=>item.id!==id&&item.value===staffCode))
          throw new FeeWorkflowError("Mã nhân viên đã liên kết với tài khoản Tính lệch phí khác.",409);
        if(staffCode)putRecord(STAFF_LINK,id,staffCode,db);else dropRecord(STAFF_LINK,id,db);
        revoke(id);
      }
      if(action==="revoke") {
        if(linked)putRecord("staff-session-revoked",id,Date.now(),db);
        revoke(id);
      }
      if(action==="reset") {
        if(linked)throw new FeeWorkflowError("Xin đặt lại mật khẩu này ở mục Nhân viên & phân quyền.");
        if(id===actor.id) throw new FeeWorkflowError("Bạn có thể dùng mục Đổi mật khẩu của mình.");
        putRecord("account",id,{...entry,...auth,mustChangePassword:true},db); revoke(id);
      }
      if(action==="edit"||action==="status") {
        const patch=action==="edit"?identity(data,entry):{active:data.active===true};
        if(linked&&"role" in patch&&patch.role==="partner")throw new FeeWorkflowError("Xin gỡ liên kết nhân viên trước khi chuyển sang đối tác.");
        if(id===actor.id&&(("role" in patch&&patch.role!=="admin")||("active" in patch&&!patch.active))) throw new FeeWorkflowError("Xin giữ quyền cho tài khoản quản trị đang dùng.");
        if(action==="edit"&&"role" in patch&&patch.role!==entry.role) dropRecord("user-permissions",id,db);
        putRecord("account",id,{...entry,...patch,name:cleanFeeText(data.name)||entry.name},db);
        if(id!==actor.id) {
          if(linked)putRecord("staff-session-revoked",id,Date.now(),db);
          revoke(id);
        }
      }
    }
    feeAudit(actor.id,"Tài khoản · "+action,id,action==="staff-link"?staffCode:permission,db);
  });
}

export class FeeLoginRateLimitError extends FeeWorkflowError {
  constructor(readonly retryAfterSeconds: number) {
    const wait = retryAfterSeconds <= 60
      ? `${retryAfterSeconds} giây`
      : `khoảng ${Math.ceil(retryAfterSeconds / 60)} phút`;
    super(`Tài khoản đang tạm chặn đăng nhập vì quá số lần thử. Xin đợi ${wait} rồi thử lại.`, 429, "FEE_LOGIN_RATE_LIMIT");
  }
}

export async function loginTradeinFee(id: string, password: string) {
  const db = tradeinFeeDatabase();
  const now = Date.now();
  const limits=feeSettings(db);
  const account = getAccount(id);
  const bucket=digest(id);
  feeTransaction(db, () => {
    db.prepare("DELETE FROM fee_login_attempts WHERE expires <= ?").run(now);
    const previous = db.prepare("SELECT count, expires FROM fee_login_attempts WHERE bucket=?").get(bucket);
    if (previous && Number(previous.count) >= limits.loginFailLimit) {
      throw new FeeLoginRateLimitError(Math.max(1, Math.ceil((Number(previous.expires) - now) / 1000)));
    }
    db.prepare("INSERT INTO fee_login_attempts VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1").run(bucket, now + limits.loginLockMinutes * 60_000);
  });
  let matched: boolean;
  try {
    matched=await matchesAccount(account,password);
  } catch(error) {
    db.prepare("UPDATE fee_login_attempts SET count=max(count-1,0) WHERE bucket=?").run(bucket);
    throw error;
  }
  if (!matched || !account) {
    throw new FeeWorkflowError("Tên đăng nhập hoặc mật khẩu chưa đúng.", 401);
  }
  const upgrade=account.active!==false&&account.authScheme==="gas-sha256"?await newScrypt(password):null;
  const token = randomBytes(32).toString("base64url");
  const actor=feeTransaction(db, () => {
    const current=getAccount(id);
    if(!current||current.passwordHash!==account.passwordHash||current.salt!==account.salt) {
      throw new FeeWorkflowError("Tài khoản vừa thay đổi. Xin đăng nhập lại.",409);
    }
    db.prepare("DELETE FROM fee_login_attempts WHERE bucket=?").run(bucket);
    if(record<string>(STAFF_LINK,id,db))throw new FeeWorkflowError("Tài khoản đã dùng chung mã nhân viên. Xin đăng nhập bằng tài khoản nhân viên.",403);
    if(current.active===false)return null;
    if(upgrade)putRecord("account",id,{...current,...upgrade},db);
    db.prepare("DELETE FROM fee_sessions WHERE expires <= ?").run(now);
    db.prepare("INSERT INTO fee_sessions VALUES(?,?,?)").run(digest(token), account.id, now + sessionSeconds * 1000);
    db.prepare("INSERT INTO fee_session_activity VALUES(?,?)").run(digest(token),now);
    feeAudit(id,"Đăng nhập",id,"",db);
    return publicActor(current);
  });
  if(!actor)throw new FeeWorkflowError("Tài khoản đã bị khóa. Xin liên lạc Quản trị để được mở lại.",403);
  return { actor, token, sessionSeconds };
}

export function tradeinFeeActor(token: string | undefined, touch=false): FeeActor | null {
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const db=tradeinFeeDatabase(), hash=digest(token), now=Date.now();
  const row=db.prepare("SELECT s.account,a.seen FROM fee_sessions s LEFT JOIN fee_session_activity a USING(token_hash) WHERE s.token_hash=? AND s.expires>?").get(hash,now);
  if(!row) return null;
  if(row.seen && now-Number(row.seen)>feeSettings(db).idleTimeoutMinutes*60_000) {
    db.prepare("DELETE FROM fee_sessions WHERE token_hash=?").run(hash); return null;
  }
  const account=getAccount(String(row.account));
  if(!account||account.active===false||record<string>(STAFF_LINK,account.id,db)) return null;
  if(touch&&now-Number(row.seen??0)>30_000) db.prepare("INSERT INTO fee_session_activity VALUES(?,?) ON CONFLICT(token_hash) DO UPDATE SET seen=excluded.seen").run(hash,now);
  return publicActor(account);
}

export function logoutTradeinFee(token: string | undefined) {
  if (token && /^[\w-]{43}$/.test(token)) tradeinFeeDatabase().prepare("DELETE FROM fee_sessions WHERE token_hash=?").run(digest(token));
}

export function sharedFeeActor(identity: { code: string; token: string; issued: number; expires: number }, touch=false) {
  const actor=feeActorForStaff(identity.code);
  if(!actor)return null;
  const db=tradeinFeeDatabase(), now=Date.now(), hash=digest("staff:"+identity.token);
  const expires=Math.min(identity.expires,identity.issued+sessionSeconds*1000);
  if(expires<=now||identity.issued<=(record<number>("staff-session-revoked",actor.id,db)??0))return null;
  const seen=db.prepare("SELECT seen FROM fee_session_activity WHERE token_hash=?").get(hash)?.seen;
  if(seen===undefined){
    feeTransaction(db,()=>{
      db.prepare("DELETE FROM fee_sessions WHERE expires<=?").run(now);
      db.prepare("INSERT OR IGNORE INTO fee_sessions VALUES(?,?,?)").run(hash,actor.id,expires);
      db.prepare("INSERT OR IGNORE INTO fee_session_activity VALUES(?,?)").run(hash,now);
    });
  }else if(now-Number(seen)>feeSettings(db).idleTimeoutMinutes*60_000) return null;
  else if(touch&&now-Number(seen)>30_000)db.prepare("UPDATE fee_session_activity SET seen=? WHERE token_hash=?").run(now,hash);
  return actor;
}
