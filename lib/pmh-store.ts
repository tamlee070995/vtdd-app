import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { PmhError, assertDistinctPmhImeis, pmhFlow, pmhRequestId, validatePmhImei, type PmhActor } from "@/lib/pmh-contract";
import { pmhDatabase, pmhTransaction } from "@/lib/pmh-database";
import { pmhSourceSuffix } from "@/lib/pmh-source-audit";
import { PMH_PATH } from "@/lib/pmh-path";
import { assertPmhCycleOpen, currentCycleKey, cycleKey, pmhCycleStatus, readPmhCycle, validatePmhCycle, type PmhCycleDates } from "@/lib/pmh-cycle";

export type PmhFile = { url: string; type: string; name: string; digest?: string };
export type PmhForm = { imei: string; imeiMoi: string; modelCu: string; modelMoi: string; loaiYeuCau: "NgoaiDS" | "ChienGia"; doiThu: string; loaiThuVao: string; soTienDoiThu: number; images: PmhFile[]; imeiMoiImage: PmhFile; ecoswapSampleViewed?: boolean; mwgPosSampleViewed?: boolean };
export type PmhRecord = { id: string; actor: string; store: string; imei: string; new_imei: string; flow: "NgoaiDS" | "ChienGia"; is_event: number; created_at: string; status: string; body: PmhForm; pin: string; denomination: string; reason: string; reject_slots: number[]; deadline: number; claimed_by: string; claim_until: number; completed: number; notes: string[]; cycle: string; deliveryPending?:boolean; employeeViewedAt?:string|null };
const now = () => Date.now();
const iso = () => new Date().toISOString();
export function pmhEvent(db: DatabaseSync, id: string, actor: string, event: string, detail: unknown, extra?: { settingsRows?: { key: string; value: string }[]; purgedCycle?: string; importedPins?: Set<string> }) {
  // SAVEPOINT also works inside the issuance transaction, keeping the state,
  // audit row and offsite outbox in the same commit.
  db.exec("SAVEPOINT pmh_audit_event");
  try {
    const createdAt=iso(),row=db.prepare("INSERT INTO pmh_events(request_id,actor,event,created_at,detail) VALUES(?,?,?,?,?)").run(id, actor, event, createdAt, JSON.stringify(detail));
    const seq=Number(row.lastInsertRowid),request=db.prepare("SELECT * FROM pmh_requests WHERE id=?").get(id)||null;
    const codes:Record<string,unknown>[]=[];
    if(request?.pin){const code=db.prepare("SELECT * FROM pmh_codes WHERE pin=?").get(String(request.pin));if(code)codes.push(code);}
    if(id==="INVENTORY"&&detail&&typeof detail==="object"&&"codes" in detail&&Array.isArray(detail.codes))for(const pin of new Set(detail.codes.map((r:{pin:string})=>r.pin.trim()))){const code=db.prepare("SELECT * FROM pmh_codes WHERE pin=?").get(pin);if(code)codes.push(code);}
    if(extra?.importedPins) for(const pin of extra.importedPins) {
      const code=db.prepare("SELECT * FROM pmh_codes WHERE pin=?").get(pin);
      if(code)codes.push(code);
    }
    const payload={schema:1,databaseId:db.prepare("SELECT value FROM pmh_settings WHERE key='database_id'").get()?.value,seq,event:{seq,request_id:id,actor,event,created_at:createdAt,detail:JSON.stringify(detail)},request,codes,...(id==="BLOCKS"||id.startsWith("STORE:")?{blocks:db.prepare("SELECT * FROM pmh_blocks ORDER BY kind,identifier").all()}:{}),...(id==="SETTINGS"?{configuration:db.prepare("SELECT value FROM pmh_settings WHERE key='configuration'").get()?.value||"{}"}:{})};
    db.prepare("INSERT INTO pmh_replication(seq,payload) VALUES(?,?)").run(seq,JSON.stringify({...payload,settingsRows:extra?.settingsRows,purgedCycle:extra?.purgedCycle}));
    db.exec("RELEASE pmh_audit_event");
  }catch(error){db.exec("ROLLBACK TO pmh_audit_event; RELEASE pmh_audit_event");throw error;}
}
const requestWithView = `SELECT pmh_requests.*,(SELECT created_at FROM pmh_events WHERE request_id=pmh_requests.id AND event='PIN_VIEWED' ORDER BY seq LIMIT 1) AS employeeViewedAt FROM pmh_requests`;
function parsePmhRecord(row:Record<string,unknown>):PmhRecord {
  return { ...row, body: JSON.parse(String(row.body)), reject_slots: JSON.parse(String(row.reject_slots)), notes: JSON.parse(String(row.notes)) } as PmhRecord;
}
export function readPmhRecord(db: DatabaseSync, id: string): PmhRecord {
  const row = db.prepare(requestWithView+" WHERE id=?").get(id);
  if (!row) throw new PmhError("Không tìm thấy hồ sơ.", 404);
  return parsePmhRecord(row);
}
export function publicPmhRecord(record:PmhRecord,db=pmhDatabase()) {
  if(!record.pin)return record;
  const pending=db.prepare("SELECT e.seq FROM pmh_events e JOIN pmh_replication r ON r.seq=e.seq WHERE e.request_id=? AND e.event IN('APPROVED','COMPLETED') AND r.synced=0 LIMIT 1").get(record.id);
  return pending?{...record,pin:"",deliveryPending:true}:record;
}
function expire(db: DatabaseSync) {
  for (const row of db.prepare("SELECT id FROM pmh_requests WHERE status='Rejected_Soft' AND deadline>0 AND deadline<=?").all(now())) {
    db.prepare("UPDATE pmh_requests SET status='Rejected_Hard',deadline=0 WHERE id=?").run(String(row.id));
    pmhEvent(db, String(row.id), "SYSTEM", "SOFT_REJECT_EXPIRED", {});
  }
}
function purgeExpiredCycle(db: DatabaseSync, at: number) {
  const cycle = readPmhCycle(db);
  if (!cycle || cycle.purgedAt || pmhCycleStatus(cycle, at) !== "ended") return;
  const purgedCount = Number(db.prepare("DELETE FROM pmh_codes WHERE cycle=?").run(cycle.month).changes);
  db.prepare("DELETE FROM pmh_jobs WHERE request_id IN (SELECT id FROM pmh_requests WHERE cycle=?)").run(cycle.month);
  cycle.purgedAt = new Date(at).toISOString();
  cycle.purgedCount = purgedCount;
  const row = { key: cycleKey(cycle.month), value: JSON.stringify(cycle) };
  db.prepare("UPDATE pmh_settings SET value=? WHERE key=?").run(row.value, row.key);
  pmhEvent(db, "MONTHLY", "SYSTEM", "MONTHLY_STOCK_CLEARED", { month: cycle.month, count: purgedCount }, { settingsRows: [row], purgedCycle: cycle.month });
}

export function expirePmhRequests(db=pmhDatabase(), at = Date.now()) {
  return pmhTransaction(db, () => { expire(db); purgeExpiredCycle(db, at); });
}

export function savePmhCycle(input: PmhCycleDates, stores: unknown, employees: unknown, expected: unknown, actor: PmhActor, db = pmhDatabase()) {
  if (!actor.manage) throw new PmhError("Bạn chưa được cấp quyền thiết lập đợt PMH.", 403);
  const at = Date.now(), cycle = validatePmhCycle(input, stores, employees, at);
  return pmhTransaction(db, () => {
    const current = readPmhCycle(db);
    if ((current?.month ?? "") !== expected) throw new PmhError("Đợt PMH đã thay đổi. Xin tải lại cài đặt.", 409);
    if (current && current.month !== cycle.month && pmhCycleStatus(current, at) !== "ended") {
      throw new PmhError("Đợt hiện tại chưa kết thúc. Kho đợt mới được mở sau khi đợt này đóng.", 409);
    }
    if (current && current.month >= cycle.month && (current.month !== cycle.month || pmhCycleStatus(current, at) === "ended")) {
      throw new PmhError("Đợt đã kết thúc. Xin chọn tháng mới hơn.", 409);
    }
    purgeExpiredCycle(db, at);
    const rows = [
      { key: cycleKey(cycle.month), value: JSON.stringify(cycle) },
      { key: currentCycleKey, value: cycle.month },
    ];
    const save = db.prepare("INSERT OR REPLACE INTO pmh_settings(key,value) VALUES(?,?)");
    for (const row of rows) save.run(row.key, row.value);
    pmhEvent(db, "MONTHLY", actor.id, "MONTHLY_SETUP_SAVED", { month: cycle.month, start: cycle.start, end: cycle.end, stores: cycle.stores.length, employees: cycle.employees.length }, { settingsRows: rows });
  });
}
function active(db: DatabaseSync) { if (db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value !== "true") throw new PmhError("Công cụ PMH mới chưa mở cấp mã.", 503, "PMH_NOT_ACTIVE"); }
function own(record: PmhRecord, actor: PmhActor) { if (record.actor !== actor.id) throw new PmhError("Bạn chưa được phép mở hồ sơ này.", 403); }
function review(actor: PmhActor) { if (!actor.review && !actor.manage) throw new PmhError("Bạn chưa được cấp quyền duyệt PMH.", 403); }
function claimed(record: PmhRecord, actor: PmhActor) { review(actor); if (record.claimed_by !== actor.id || record.claim_until <= now()) throw new PmhError("Lượt duyệt đã hết hạn. Xin mở lại hồ sơ.", 409); }
function operation<T>(db: DatabaseSync, actor: PmhActor, operationId: string, data: unknown, callback: () => T): T {
  pmhRequestId(operationId);
  const digest = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return pmhTransaction(db, () => {
    const old = db.prepare("SELECT digest,result FROM pmh_operations WHERE actor=? AND id=?").get(actor.id, operationId);
    if (old) { if (old.digest !== digest) throw new PmhError("Lượt gởi đã dùng cho nội dung khác.", 409); return JSON.parse(String(old.result)) as T; }
    active(db); expire(db);
    const result = callback();
    db.prepare("INSERT INTO pmh_operations(actor,id,digest,result) VALUES(?,?,?,?)").run(actor.id, operationId, digest, JSON.stringify(result));
    return result;
  });
}
function submissionData(form:PmhForm) {
  const fingerprint=(file:PmhFile)=>({...file,url:file.digest||file.url});
  return {kind:"submit",form:{...form,images:form.images.map(fingerprint),imeiMoiImage:fingerprint(form.imeiMoiImage)}};
}
export function recoverPmhSubmission(form:PmhForm,actor:PmhActor,operationId:string,db=pmhDatabase()) {
  const previous=db.prepare("SELECT digest,result FROM pmh_operations WHERE actor=? AND id=?").get(actor.id,operationId);
  if(!previous)return null;
  const digest=createHash("sha256").update(JSON.stringify(submissionData(form))).digest("hex");
  if(digest!==previous.digest)throw new PmhError("Lượt gởi đã dùng cho nội dung khác.",409);
  const result=JSON.parse(String(previous.result));return readPmhRecord(db,result.id);
}
export function assertPmhSubmitAllowed(actor:PmhActor,imei:string,db=pmhDatabase()) {
  if(!actor.store||!/^\d{1,15}$/.test(actor.store))throw new PmhError("Chưa xác minh được siêu thị của nhân viên.",403);
  if(db.prepare("SELECT kind FROM pmh_blocks WHERE (kind='user' AND identifier=?) OR (kind='store' AND identifier=?)").get(actor.id,actor.store))throw new PmhError("Tài khoản hoặc siêu thị đang được giữ lại để xét. Xin liên lạc quản lý.",403,"PMH_BLOCKED");
  const cutoff=new Date(now()-1800000).toISOString();
  const latest=db.prepare("SELECT id,status,created_at FROM pmh_requests WHERE actor=? AND status!='Cancelled' ORDER BY created_at DESC,id DESC LIMIT 1").get(actor.id);
  if(latest&&latest.status!=="Rejected_Hard"){
    const approvedAt=latest.status==="Approved"?db.prepare("SELECT created_at FROM pmh_events WHERE request_id=? AND event='APPROVED' ORDER BY seq DESC LIMIT 1").get(String(latest.id))?.created_at:undefined;
    if(String(approvedAt||latest.created_at)>=cutoff)throw new PmhError("Nhân viên đã có hồ sơ trong vòng 30 phút. Xin tra lại hồ sơ hoặc liên lạc quản lý.",429,"PMH_RECENT_CASE");
  }
  if(Number(db.prepare("SELECT count(*) AS n FROM pmh_requests WHERE store=? AND status NOT IN('Rejected_Hard','Cancelled') AND created_at>=?").get(actor.store,cutoff)?.n||0)>=2)throw new PmhError("Siêu thị đã có đủ hồ sơ trong cửa sổ kiểm tra; cần quản lý xét trước khi nhận thêm.",403,"PMH_STORE_SPAM");
  const cycle=String(db.prepare("SELECT value FROM pmh_settings WHERE key=?").get(currentCycleKey)?.value??"");
  if(db.prepare(`SELECT id FROM pmh_requests WHERE imei=? AND (
    status='Approved' OR (cycle=? AND (status='Pending' OR (status='Rejected_Soft' AND (deadline=0 OR deadline>?)))))
    LIMIT 1`).get(imei,cycle,now()))throw new PmhError("IMEI này đã có hồ sơ. Xin tra lại hồ sơ trước.",409,"PMH_DUPLICATE_IMEI");
}
function persistPmhSpamHold(actor:PmhActor,db:DatabaseSync) {
  const added=db.prepare("INSERT OR IGNORE INTO pmh_blocks(kind,identifier,note,by_actor,created_at) VALUES('store',?,?,?,?)").run(actor.store,"Tự động: có hai hồ sơ trong 30 phút","SYSTEM_SPAM_GUARD",iso());
  if(added.changes){pmhEvent(db,"STORE:"+actor.store,"SYSTEM_SPAM_GUARD","STORE_HELD",{store:actor.store,actor:actor.id});db.prepare("INSERT INTO pmh_outbox(id,request_id,content,next_at) VALUES(?,?,?,?)").run(randomUUID(),"STORE:"+actor.store,`PMH · Siêu thị ${actor.store} được giữ lại do có nhiều hồ sơ trong cửa sổ 30 phút. Quản lý cần xét trước khi mở nhận thêm.`,now());}
}
export function preflightPmhSubmission(actor:PmhActor,imei:string,db=pmhDatabase()) {
  try{assertPmhSubmitAllowed(actor,imei,db);}catch(error){if(error instanceof PmhError&&error.code==="PMH_STORE_SPAM")persistPmhSpamHold(actor,db);throw error;}
}
export function createPmh(form: PmhForm, actor: PmhActor, operationId: string, isEvent: boolean, db = pmhDatabase(), cycle = "") {
  try { return operation(db, actor, operationId, submissionData(form), () => {
    const imei = validatePmhImei(form.imei), newImei = validatePmhImei(form.imeiMoi), flow = pmhFlow(form.loaiYeuCau);
    assertDistinctPmhImeis(imei,newImei);
    assertPmhCycleOpen(db, cycle, true);
    if (cycle) {
      const current = readPmhCycle(db, cycle)!;
      const store = current.stores.find(row => row[0] === actor.store);
      if (!store || !current.employees.some(row => row[0] === actor.id && row[2] === actor.store)) throw new PmhError("Mã nhân viên và siêu thị đã đổi trong danh sách tháng này. Xin kiểm tra lại.", 403);
      isEvent = store[2].toLowerCase() === "event";
    }
    assertPmhSubmitAllowed(actor,imei,db);
    if (!form.modelCu.trim() || !form.modelMoi.trim()) throw new PmhError("Xin nhập đủ tên máy cũ và máy mới.");
    const validCount = flow === "ChienGia" ? form.images.length === 5 : [2,6].includes(form.images.length);
    const required=flow==="NgoaiDS"?[0,1]:[0,1,2];
    const proofMissing=flow==="ChienGia"&&(form.doiThu==="ECOSWAP"?!form.images[3]?.url:Boolean(form.images[3]?.url)===Boolean(form.images[4]?.url));
    if (!validCount || required.some(index=>!form.images[index]?.url) || proofMissing || !form.imeiMoiImage?.url) throw new PmhError("Xin đính kèm đủ hồ sơ và ảnh IMEI máy mới.");
    if (flow === "ChienGia" && !["ECOSWAP", "CPS", "FPT", "VIETTEL", "KHAC"].includes(form.doiThu)) throw new PmhError("Xin chọn đối thủ hợp lệ.");
    if (flow === "ChienGia" && form.doiThu === "ECOSWAP" && (!/^(?:Loại )?[1-5]\+?$/.test(form.loaiThuVao) || !Number.isFinite(form.soTienDoiThu) || form.soTienDoiThu <= 0 || !form.ecoswapSampleViewed || !form.mwgPosSampleViewed)) throw new PmhError("ECOSWAP cần đủ loại thu vào, tiền báo giá và xác nhận đã xem mẫu chứng từ.");
    const id = randomUUID();
    db.prepare("INSERT INTO pmh_requests(id,actor,store,imei,new_imei,flow,is_event,created_at,status,body,cycle) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id, actor.id, actor.store, imei, newImei, flow, Number(isEvent), iso(), "Pending", JSON.stringify({ ...form, imei, imeiMoi: newImei }), cycle);
    pmhEvent(db, id, actor.id, "SUBMITTED", {});
    db.prepare("INSERT INTO pmh_jobs(request_id,next_at) VALUES(?,?)").run(id, now());
    return readPmhRecord(db, id);
  }); } catch(error) {
    // The source rule persists the store hold even though the new request is rejected.
    if(error instanceof PmhError&&error.code==="PMH_STORE_SPAM")persistPmhSpamHold(actor,db);
    throw error;
  }
}
export function listPmh(actor: PmhActor, filters: { q?: string; flow?: string; status?: string; page?: number; limit?:number; issuedForStore?: string; exactOldImei?: string; ownOnly?: boolean; audit?: boolean } = {}, db = pmhDatabase()) {
  return pmhTransaction(db, () => {expire(db);
  const clauses: string[] = [], params: (string | number)[] = [];
  if (filters.issuedForStore !== undefined) {
    clauses.push("actor=? AND store=? AND status='Approved' AND pin<>''");
    params.push(actor.id, filters.issuedForStore);
  } else if (filters.ownOnly || (!actor.review && !actor.manage)) { clauses.push("actor=?"); params.push(actor.id); }
  if (filters.audit) clauses.push("status<>'Pending'");
  if (filters.exactOldImei) { clauses.push("imei=?"); params.push(filters.exactOldImei); }
  if (filters.flow) { clauses.push("flow=?"); params.push(pmhFlow(filters.flow)); }
  if (filters.status) { clauses.push("status=?"); params.push(filters.status); }
  if (filters.q) { clauses.push("(imei LIKE ? OR new_imei LIKE ? OR actor LIKE ? OR store LIKE ? OR pin LIKE ?)"); for (let i=0;i<5;i++) params.push(`%${filters.q.slice(0,100)}%`); }
  const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "", page = Math.max(1, Math.min(100000, Math.floor(filters.page || 1)));
  const limit=Math.max(1,Math.min(50001,Math.floor(filters.limit||20)));
  const count = Number(db.prepare("SELECT count(*) AS n FROM pmh_requests" + where).get(...params)?.n || 0);
  const rows = db.prepare(requestWithView + where + " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?").all(...params, limit,(page-1)*limit);
  return { items: rows.map(parsePmhRecord), total: count, page, pages: Math.max(1, Math.ceil(count/limit)) };
  });
}
export function getPmh(id: string, actor: PmhActor, db = pmhDatabase()) { const r = readPmhRecord(db, id); if (!actor.review && !actor.manage) own(r, actor); return r; }
export function revealPmhPin(id:string,actor:PmhActor,view:"employee"|"audit",db=pmhDatabase()) {
  return pmhTransaction(db,()=>{
    active(db);
    const record=readPmhRecord(db,id);
    if(view==="audit")review(actor);
    else own(record,actor);
    if(record.status!=="Approved"||!publicPmhRecord(record,db).pin)throw new PmhError("Mã PMH chưa sẵn sàng. Xin kiểm tra lại hồ sơ.",409);
    const event=view==="audit"?"PIN_AUDIT_VIEWED":"PIN_VIEWED";
    const first=db.prepare("SELECT created_at FROM pmh_events WHERE request_id=? AND event=? AND actor=? ORDER BY seq LIMIT 1").get(id,event,actor.id);
    if(!first)pmhEvent(db,id,actor.id,event,{});
    return {pin:record.pin,employeeViewedAt:view==="employee"&&!first?readPmhRecord(db,id).employeeViewedAt:record.employeeViewedAt};
  });
}
export function claimPmh(id: string, actor: PmhActor, db = pmhDatabase()) {
  review(actor);
  return pmhTransaction(db, () => { active(db); const r = readPmhRecord(db, id); if (r.status !== "Pending") throw new PmhError("Hồ sơ không còn chờ duyệt.",409); if(r.claimed_by && r.claimed_by!==actor.id && r.claim_until>now()) throw new PmhError("Đã có người khác đang duyệt hồ sơ này.",409); db.prepare("UPDATE pmh_requests SET claimed_by=?,claim_until=? WHERE id=?").run(actor.id,now()+120000,id); return readPmhRecord(db,id); });
}
export function inventoryPmh(id: string, actor: PmhActor, db = pmhDatabase()) {
  review(actor); const r = readPmhRecord(db,id), suffix=(r.flow==="ChienGia"?"CGIA":"MNDS")+(r.is_event?"-event":"");
  try { assertPmhCycleOpen(db, r.cycle); } catch (error) { if (error instanceof PmhError && error.status === 409) return []; throw error; }
  return db.prepare("SELECT denomination,count(*) AS count FROM pmh_codes WHERE cycle=? AND suffix=? AND state='available' GROUP BY denomination ORDER BY denomination").all(r.cycle,suffix) as {denomination:string;count:number}[];
}
export function decidePmh(id: string, actor: PmhActor, operationId: string, input: { kind: "approve" | "soft" | "reject"; reason?: string; slots?: number[]; denomination?: string; eligibilityVerified?: boolean; manualReview?: boolean }, db = pmhDatabase()) {
  review(actor);
  const {manualReview,...decision}=input;
  const result = operation(db,actor,operationId,{id,decision},()=>{
    const r=readPmhRecord(db,id); claimed(r,actor);
    if(r.status!=="Pending")throw new PmhError("Hồ sơ đã được xử lý. Xin tải lại.",409);
    if(decision.kind==="approve") {
      assertPmhCycleOpen(db,r.cycle);
      if(!decision.eligibilityVerified)throw new PmhError("Chưa xét xong điều kiện cấp PMH.",409);
      const suffix=(r.flow==="ChienGia"?"CGIA":"MNDS")+(r.is_event?"-event":"");
      if(!decision.denomination || pmhSourceSuffix(decision.denomination)!==suffix)throw new PmhError("Mệnh giá chưa đúng luồng hoặc đợt áp dụng.");
      const code=db.prepare("SELECT pin FROM pmh_codes WHERE cycle=? AND suffix=? AND denomination=? AND state='available' ORDER BY source_row,pin LIMIT 1").get(r.cycle,suffix,decision.denomination);
      if(!code)throw new PmhError("Đã hết PMH thuộc mệnh giá này.",409);
      db.prepare("UPDATE pmh_codes SET state='used',request_id=? WHERE pin=? AND state='available'").run(id,String(code.pin));
      db.prepare("UPDATE pmh_requests SET status='Approved',pin=?,denomination=?,reason='',claimed_by='',claim_until=0 WHERE id=?").run(String(code.pin),decision.denomination,id);
      pmhEvent(db,id,actor.id,"APPROVED",{pin:code.pin,denomination:decision.denomination,...(manualReview?{manualReview:true}:{})});
    } else {
      if (decision.kind==="soft") assertPmhCycleOpen(db,r.cycle);
      const reason=String(decision.reason||"").trim(); if(!reason || reason.length>2000)throw new PmhError("Xin ghi lý do, tối đa 2.000 chữ.");
      const slots=decision.slots||[];
      if(decision.kind==="soft" && (!slots.length||slots.some(n=>!Number.isInteger(n)||n<1||(n!==7&&!r.body.images[n-1]?.url))))throw new PmhError("Xin chọn đúng mục hồ sơ cần gởi lại.");
      db.prepare("UPDATE pmh_requests SET status=?,reason=?,reject_slots=?,deadline=?,claimed_by='',claim_until=0 WHERE id=?").run(decision.kind==="soft"?"Rejected_Soft":"Rejected_Hard",reason,JSON.stringify(slots),decision.kind==="soft"?now()+900000:0,id);
      pmhEvent(db,id,actor.id,decision.kind==="soft"?"SOFT_REJECTED":"REJECTED",{reason,slots});
    }
    return readPmhRecord(db,id);
  });
  notifyPmhDecision(result);
  return result;
}
/** Báo kết quả hồ sơ lên điện thoại của người lập hồ sơ. Lỗi gởi không ảnh hưởng việc duyệt. */
function notifyPmhDecision(record: PmhRecord) {
  void import("@/lib/push-notify").then(push => {
    const message = push.pmhDecisionMessage(record.status, PMH_PATH);
    return message ? push.notifyPmhOwner(record.actor, message) : 0;
  }).catch(() => {});
}
function resubmissionData(id:string,files:Record<string,PmhFile>){return{id,files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)).map(([slot,file])=>[slot,{...file,url:file.digest||file.url}]))};}
export function recoverPmhResubmission(id:string,files:Record<string,PmhFile>,actor:PmhActor,operationId:string,db=pmhDatabase()){
  const previous=db.prepare("SELECT digest,result FROM pmh_operations WHERE actor=? AND id=?").get(actor.id,operationId);if(!previous)return null;
  const digest=createHash("sha256").update(JSON.stringify(resubmissionData(id,files))).digest("hex");if(digest!==previous.digest)throw new PmhError("Lượt gởi đã dùng cho nội dung khác.",409);return readPmhRecord(db,JSON.parse(String(previous.result)).id);
}
export function resubmitPmh(id:string, actor:PmhActor, operationId:string, files:Record<string,PmhFile>, db=pmhDatabase()) {
  return operation(db,actor,operationId,resubmissionData(id,files),()=>{const r=readPmhRecord(db,id);own(r,actor);assertPmhCycleOpen(db,r.cycle);if(r.status!=="Rejected_Soft"||r.deadline<=now())throw new PmhError("Hồ sơ đã hết hạn gởi lại.",409);const keys=Object.keys(files);if(!keys.length||keys.some(k=>!r.reject_slots.includes(Number(k))||!files[k]?.url)||r.reject_slots.some(n=>!files[String(n)]?.url))throw new PmhError("Xin gởi đủ và đúng những mục được yêu cầu.");const body={...r.body,images:[...r.body.images]};for(const key of keys){if(key==="7")body.imeiMoiImage=files[key];else body.images[Number(key)-1]=files[key];}db.prepare("UPDATE pmh_requests SET body=?,status='Pending',reason='',reject_slots='[]',deadline=0 WHERE id=?").run(JSON.stringify(body),id);pmhEvent(db,id,actor.id,"RESUBMITTED",{slots:keys});db.prepare("INSERT INTO pmh_jobs(request_id,next_at) VALUES(?,?) ON CONFLICT(request_id) DO UPDATE SET attempt=0,next_at=excluded.next_at,lease_until=0").run(id,now());return readPmhRecord(db,id);});
}
export function finishPmh(id:string,actor:PmhActor,operationId:string,cancel:boolean,reason:string,db=pmhDatabase()) {
  return operation(db,actor,operationId,{id,cancel,reason},()=>{
    const r=readPmhRecord(db,id);own(r,actor);
    if(r.status!=="Approved"||r.completed)throw new PmhError("Hồ sơ không còn ở tình trạng có thể làm thao tác này.",409);
    if(cancel){
      if(!reason.trim())throw new PmhError("Xin ghi lý do hủy.");
      purgeExpiredCycle(db,now());
      const pin=db.prepare("SELECT state,request_id FROM pmh_codes WHERE pin=?").get(r.pin);
      if(!pin && r.cycle && readPmhCycle(db,r.cycle)?.purgedAt) {
        // The assigned code remains in the case history after its warehouse closes.
      } else if(pin?.state==="used"&&pin.request_id===id) {
        db.prepare("UPDATE pmh_codes SET state='available',request_id=NULL WHERE pin=?").run(r.pin);
      } else throw new PmhError("Mã cần được quản lý kiểm tra trước khi hủy.",409);
      db.prepare("UPDATE pmh_requests SET status='Cancelled',reason=? WHERE id=?").run(reason.slice(0,2000),id);
      pmhEvent(db,id,actor.id,"CANCELLED",{reason,pin:r.pin});
    }else{
      db.prepare("UPDATE pmh_requests SET completed=1 WHERE id=?").run(id);pmhEvent(db,id,actor.id,"COMPLETED",{});
    }
    return readPmhRecord(db,id);
  });
}
export function importPmhCodes(codes:{pin:string;denomination:string}[],actor:PmhActor,operationId:string,db=pmhDatabase(),month="",moveFromLegacy=false) {
  if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền nhập kho PMH.",403);
  if(!Array.isArray(codes)||!codes.length||codes.length>10000||codes.some(c=>!c||typeof c.pin!=="string"||typeof c.denomination!=="string"||!c.pin.trim()||c.pin.length>200||c.denomination.length>100||!pmhSourceSuffix(c.denomination)))throw new PmhError("Danh sách PMH chưa đúng. Mỗi lượt nhận tối đa 10.000 mã, có mệnh giá và hậu tố luồng.");
  return operation(db,actor,operationId,{kind:"import",codes,...(month?{month}:{}),...(moveFromLegacy?{moveFromLegacy}:{})},()=>{
    const cycle = readPmhCycle(db);
    if ((cycle?.month ?? "") !== month || (cycle && pmhCycleStatus(cycle) === "ended")) throw new PmhError("Kho đã đổi đợt hoặc đã hết hạn. Xin tải lại và chọn đúng đợt.",409);
    if (moveFromLegacy && !cycle) throw new PmhError("Xin tạo đợt theo tháng trước khi chuyển mã từ kho cũ.",409);
    const insert=db.prepare("INSERT OR IGNORE INTO pmh_codes(pin,denomination,suffix,state,cycle) SELECT ?,?,?,'available',? WHERE NOT EXISTS(SELECT 1 FROM pmh_requests WHERE pin=? AND pin<>'')");
    const move=moveFromLegacy ? db.prepare(`UPDATE pmh_codes SET cycle=?
      WHERE pin=? AND cycle='' AND state='available' AND request_id IS NULL AND historical=0
        AND denomination=? AND suffix=? AND NOT EXISTS(SELECT 1 FROM pmh_requests WHERE pin=? AND pin<>'')`) : null;
    const importedPins=new Set<string>();
    const skippedRows:number[]=[];
    let added=0,moved=0;
    for(const [index,c] of codes.entries()) {
      const pin=c.pin.trim();
      const denomination=c.denomination.trim(),suffix=pmhSourceSuffix(denomination);
      if(insert.run(pin,denomination,suffix,month,pin).changes) added++;
      else if(move?.run(month,pin,denomination,suffix,pin).changes) moved++;
      else { skippedRows.push(index + 1); continue; }
      importedPins.add(pin);
    }
    const count={added,skipped:skippedRows.length,...(moveFromLegacy?{moved}:{})};
    pmhEvent(db,"INVENTORY",actor.id,"IMPORTED",{...count,month},{importedPins});
    return {...count,...(skippedRows.length?{skippedRows}:{})};
  });
}
