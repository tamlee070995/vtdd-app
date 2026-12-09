"use client";
import type { CheckinAdminView } from "@/lib/admin-navigation";
import AuthLayout, { AuthArrow } from "./AuthLayout";
import authStyles from "./Auth.module.css";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { clientErrorMessage, RequestJsonError, requestJson } from "@/lib/client-request";
import type { CheckinActor, CheckinGuest } from "@/lib/checkin-desk";
import PasswordInput from "./PasswordInput";
import styles from "./CheckinDesk.module.css";

type Roster = { success: boolean; actor: CheckinActor; results: CheckinGuest[];
  stats: { total:number; arrived:number; waiting:number } };
type Manage = { success:boolean;
  audit:{id:number;actor:string;action:string;ticket:number|null;detail:string;guest:string|null;happenedAt:string}[] };
type ImportReport = { success:boolean; inserted:number; issues:{row:number;message:string}[] };
const endpoint="/api/tools/checkin";
const date=new Intl.DateTimeFormat("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
const formatted=(value:string)=>date.format(Date.parse(value));
const ended=(error:unknown)=>error instanceof RequestJsonError&&["CHECKIN_SESSION_ENDED","CHECKIN_STAFF_RESTRICTED"].includes(error.code??"");

export default function CheckinDesk({admin=false,adminView,onAdminViewChange}:{
  admin?:boolean;adminView?:CheckinAdminView;onAdminViewChange?:(view:CheckinAdminView)=>void;
}) {
  const [roster,setRoster]=useState<Roster|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [query,setQuery]=useState("");
  const [localTab,setTab]=useState<CheckinAdminView>("desk");
  const tab=adminView??localTab;
  const [manage,setManage]=useState<Manage|null>(null);
  const [importReport,setImportReport]=useState<ImportReport|null>(null);
  const [ticket,setTicket]=useState<CheckinGuest|null>(null);
  const [confirm,setConfirm]=useState<CheckinGuest|null>(null);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [syncError,setSyncError]=useState(false);
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const working=useRef(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const actorId=roster?.actor.id;
  const authQuery=admin?"admin=1&":"";
  const post=<T extends {success:boolean}>(body:object)=>requestJson<T>(endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...body,admin}),
  });

  useEffect(()=>{
    if(confirm&&dialog.current&&!dialog.current.open)dialog.current.showModal();
  },[confirm]);

  useEffect(()=>{
    const controller=new AbortController();
    requestJson<Roster>(endpoint+"?"+authQuery+"op=home",{signal:controller.signal})
      .then(setRoster).catch(cause=>{
        if(!controller.signal.aborted&&(admin||!(cause instanceof RequestJsonError)||cause.code!=="CHECKIN_SESSION_ENDED"))setError(clientErrorMessage(cause));
      }).finally(()=>{if(!controller.signal.aborted)setLoaded(true);});
    return ()=>controller.abort();
  },[admin,authQuery]);

  useEffect(()=>{
    if(!actorId)return;
    const controller=new AbortController();
    let inFlight=false;
    async function sync() {
      if(controller.signal.aborted||inFlight||working.current||document.hidden)return;
      inFlight=true;
      try{
        if(tab==="desk"){
          const result=await requestJson<Roster>(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({op:"search",query,admin}),signal:controller.signal});
          if(!controller.signal.aborted&&!working.current){
            setRoster(result);
            setTicket(current=>{
              const latest=current&&result.results.find(row=>row.id===current.id);
              return latest&&latest.number!==current?.number?null:current;
            });
          }
        }else{
          const result=await requestJson<Manage>(endpoint+"?admin=1&op=manage",{signal:controller.signal});
          if(!controller.signal.aborted&&!working.current)setManage(result);
        }
        if(!controller.signal.aborted)setSyncError(false);
      }catch(cause){
        if(controller.signal.aborted)return;
        if(ended(cause)){setRoster(null);setTicket(null);setManage(null);setConfirm(null);setError(clientErrorMessage(cause));}
        else setSyncError(true);
      }finally{inFlight=false;}
    }
    const start=window.setTimeout(()=>void sync(),query?250:0);
    const timer=window.setInterval(()=>void sync(),3_000);
    const resume=()=>void sync();
    document.addEventListener("visibilitychange",resume);
    return ()=>{controller.abort();window.clearTimeout(start);window.clearInterval(timer);document.removeEventListener("visibilitychange",resume);};
  },[actorId,admin,query,revision,tab]);

  async function act(run:()=>Promise<void>,needsSession=true) {
    if(working.current)return;
    working.current=true;setBusy(true);setError("");setMessage("");
    try{ await run(); setRevision(value=>value+1); }
    catch(cause){
      if(needsSession&&ended(cause)){setRoster(null);setTicket(null);setManage(null);setConfirm(null);}
      setError(clientErrorMessage(cause));
    }finally{working.current=false;setBusy(false);}
  }

  function login(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    void act(async()=>{
      await requestJson("/api/auth/staff-login",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},
        body:JSON.stringify({maNV:data.get("username"),password:data.get("password"),next:"/cong-cu-ho-tro/check-in"})});
      window.location.reload();
    },false);
  }

  function applyGuest(guest:CheckinGuest) {
    setRoster(current=>current&&({...current,results:current.results.map(row=>row.id===guest.id?guest:row)}));
    if(guest.number!==null)setTicket(guest);
    else setTicket(current=>current?.id===guest.id?null:current);
  }

  function changeGuest(guest:CheckinGuest,cancel=false) {
    void act(async()=>{
      const response=await post<{success:boolean;guest:CheckinGuest}>({op:cancel?"cancel":"checkin",id:guest.id,number:guest.number});
      setConfirm(null);applyGuest(response.guest);
      setMessage(cancel?`Đã hủy số ${guest.number}.`:`Đã cấp số ${response.guest.number}.`);
    });
  }

  function addGuest(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget,values=Object.fromEntries(new FormData(form));
    const button=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
    void act(async()=>{
      const response=await post<{success:boolean;guest:CheckinGuest}>({op:button?.value==="checkin"?"add-checkin":"add",...values});
      applyGuest(response.guest);setQuery(response.guest.phone);form.reset();
      setMessage(response.guest.number?`Đã thêm khách và cấp số ${response.guest.number}.`:"Đã thêm khách vào danh sách.");
    });
  }

  function importCsv(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget,file=new FormData(form).get("file");
    if(!(file instanceof File)||!file.size){setError("Xin chọn tập tin CSV.");return;}
    if(file.size>3*1024*1024){setError("Tập tin CSV tối đa 3 MB.");return;}
    void act(async()=>{
      const report=await requestJson<ImportReport>(endpoint,{method:"POST",headers:{"Content-Type":"text/csv; charset=utf-8"},body:file});
      setImportReport(report);form.reset();
    });
  }

  if (!admin && !roster) return <AuthLayout theme="checkin" headingId="checkin-login-title" title="Đăng nhập Check-in"
    heroTitle={["Check-in", "khách"]} description="Dùng tài khoản nhân viên đã được cấp quyền tại quầy.">
    {error && <p className={authStyles.error} role="alert">{error}</p>}
    {!loaded ? <p className={authStyles.hint} role="status">Đang mở Check-in…</p> : (
      <form method="post" onSubmit={login}>
        <div className={authStyles.field}>
          <label htmlFor="checkin-login-user">Mã nhân viên</label>
          <input id="checkin-login-user" name="username" placeholder=" " autoComplete="username" inputMode="numeric" spellCheck={false} maxLength={40} required/>
        </div>
        <div className={authStyles.field}>
          <label htmlFor="checkin-password">Mật khẩu</label>
          <PasswordInput id="checkin-password" name="password" placeholder=" " autoComplete="current-password" maxLength={128} required/>
        </div>
        <button className={authStyles.submit} type="submit" disabled={busy} aria-busy={busy}>
          {busy ? "Đang xác thực…" : "Đăng nhập"} {busy ? <span className={authStyles.spinner} aria-hidden="true" /> : <AuthArrow />}
        </button>
      </form>
    )}
    <div className={authStyles.links}><Link href="/cong-cu-ho-tro"><span aria-hidden="true">←</span> Công cụ hỗ trợ</Link></div>
  </AuthLayout>;

  const desk = <section className={`${styles.shell} ${admin?styles.embedded:""}`}>
    <header className={adminView?styles.adminHeader:styles.header}>
      {!adminView&&<div>{!admin&&<Link href="/cong-cu-ho-tro" className={styles.back}>‹ Công cụ hỗ trợ</Link>}
        <h1>{admin?"Quản trị Check-in":"Check-in khách"}</h1>
        {roster&&<p>{roster.actor.name}{admin?" · Quản trị":" · Nhân viên check-in"}</p>}
      </div>}
      {roster&&!admin&&<button type="button" className={styles.light} disabled={busy} onClick={()=>void act(async()=>{
        await post({op:"logout"});setRoster(null);setTicket(null);setConfirm(null);setQuery("");
      })}>Đăng xuất</button>}
      {admin&&<Link className={adminView?styles.secondary:styles.light} href="/cong-cu-ho-tro/check-in">Mở trang Check-in</Link>}
    </header>
    {!loaded&&<p className={styles.notice} role="status">Đang mở Check-in…</p>}
    {error&&<p className={styles.error} role="alert">{error}</p>}
    {message&&<p className={styles.notice} role="status">{message}</p>}
    {syncError&&roster&&<p className={styles.error} role="status">Chưa cập nhật được dữ liệu từ các quầy. Web sẽ tự thử lại.</p>}
    {roster&&<>
      {admin&&<nav className={styles.nav} aria-label="Quản trị Check-in">
        {([["desk","Quầy Check-in"],["data","Dữ liệu và nhật ký"]] as const).map(([value,label])=>
          <button key={value} type="button" aria-pressed={tab===value} className={tab===value?styles.primary:styles.secondary} onClick={()=>{
            if(onAdminViewChange)onAdminViewChange(value);else setTab(value);
            setError("");setMessage("");
          }}>{label}</button>)}
        <Link className={styles.secondary} href="/admin?module=people">Cấp quyền Check-in</Link>
      </nav>}
      {tab==="desk"&&<>
        <div className={styles.stats}>
          {([["total","Trong danh sách"],["arrived","Đã check-in"],["waiting","Chưa check-in"]] as const).map(([key,label])=>
            <div key={key}><span>{label}</span><strong>{roster.stats[key].toLocaleString("vi-VN")}</strong></div>)}
        </div>
        {ticket&&<div className={styles.ticket} role="status" aria-live="polite">
          <div><span>Số thứ tự vừa cấp</span><strong>{ticket.number}</strong><b>{ticket.name}</b></div>
          <button type="button" className={styles.secondary} onClick={()=>setTicket(null)}>Đóng</button>
        </div>}
        <div className={styles.grid}>
          <section className={styles.panel}>
            <h2>Tra khách</h2>
            <label className={styles.search}>SĐT, 4 số cuối, tên hoặc mã SO
              <input type="search" value={query} autoComplete="off" onChange={event=>setQuery(event.target.value)} maxLength={120} placeholder="Nhập để tìm khách"/></label>
            <p className={styles.hint}>{query.trim()?"Kết quả tìm kiếm":"Khách vừa check-in"}</p>
            <ul className={styles.list}>
              {roster.results.map(guest=><li key={guest.id}>
                <div><strong>{guest.name}</strong><span>{guest.phone}{guest.orderCode? ` · SO ${guest.orderCode}`:""}</span>
                  {guest.checkedAt&&<small>{formatted(guest.checkedAt)} · {guest.checkedBy}</small>}</div>
                {guest.number===null
                  ?<button type="button" className={styles.primary} disabled={busy} onClick={()=>changeGuest(guest)}>Check-in</button>
                  :<div className={styles.arrived}><b>STT {guest.number}</b>
                    <button type="button" className={styles.secondary} disabled={busy} onClick={()=>setConfirm(guest)}>Hủy</button></div>}
              </li>)}
            </ul>
            {!roster.results.length&&<p className={styles.hint}>{query.trim()?"Chưa tìm thấy khách phù hợp.":"Chưa có khách check-in."}</p>}
          </section>
          <section className={styles.panel}>
            <h2>Thêm khách tại chỗ</h2>
            <form className={styles.form} onSubmit={addGuest}>
              <label>Tên khách<input name="name" autoComplete="off" maxLength={120} required/></label>
              <label>Số điện thoại<input name="phone" type="tel" autoComplete="off" maxLength={25} required/></label>
              <label>Mã SO <small>(tùy chọn)</small><input name="orderCode" maxLength={80}/></label>
              <div className={styles.actions}>
                <button className={styles.primary} value="checkin" disabled={busy}>Thêm và check-in</button>
                <button className={styles.secondary} value="add" disabled={busy}>Chỉ thêm khách</button>
              </div>
            </form>
          </section>
        </div>
        {confirm&&<dialog ref={dialog} aria-labelledby="checkin-cancel" className={styles.dialog}
          onCancel={event=>{event.preventDefault();if(!busy)setConfirm(null);}}>
            <h2 id="checkin-cancel">Hủy số {confirm.number}?</h2>
            <p>Số cũ của {confirm.name} sẽ ghi “Hủy”. Khi check-in lại, khách sẽ nhận số mới.</p>
            {error&&<p className={styles.error} role="alert">{error}</p>}
            <div className={styles.actions}><button type="button" className={styles.secondary} autoFocus onClick={()=>setConfirm(null)} disabled={busy}>Trở lại</button>
              <button type="button" className={styles.danger} onClick={()=>changeGuest(confirm,true)} disabled={busy}>Xác nhận hủy</button></div>
        </dialog>}
      </>}
      {admin&&tab==="data"&&<div className={styles.data}>
        <section className={styles.panel}>
          <h2>Nhập và xuất danh sách</h2>
          <ul className={styles.guide}><li><b>Tên KH</b> — Họ tên khách.</li><li><b>SĐT</b> — Số bắt đầu bằng 0 hoặc +84. Đặt kiểu văn bản trong Excel để giữ số 0 đầu.</li>
            <li><b>Mã SO</b> — Mã đơn hàng, có thể để trống.</li></ul>
          <form className={styles.form} onSubmit={importCsv}>
            <label>Tập tin CSV<input name="file" type="file" accept=".csv,text/csv" required/></label>
            <div className={styles.actions}><button className={styles.primary} disabled={busy}>Nhập CSV</button>
              <a className={styles.secondary} href={endpoint+"?admin=1&op=template"}>Tải mẫu CSV</a>
              <a className={styles.secondary} href={endpoint+"?admin=1&op=export"}>Xuất kết quả CSV</a></div>
          </form>
          {importReport&&<div className={styles.notice} role="status"><strong>Đã thêm {importReport.inserted} khách, bỏ qua {importReport.issues.length} dòng.</strong>
            {importReport.issues.length>0&&<ul className={styles.issues}>{importReport.issues.map(issue=><li key={issue.row}>Dòng {issue.row} · {issue.message}</li>)}</ul>}</div>}
        </section>
        <section className={styles.panel}><h2>Nhật ký gần đây</h2>
          <div className={styles.tableWrap}><table><thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Thao tác</th><th>STT</th><th>Chi tiết</th></tr></thead>
            <tbody>{manage?.audit.map(item=><tr key={item.id}><td>{formatted(item.happenedAt)}</td><td>{item.actor}</td>
              <td>{item.action}</td><td>{item.ticket??"—"}</td><td>{[item.guest,item.detail].filter(Boolean).join(" · ")||"—"}</td></tr>)}</tbody>
          </table></div>
          {manage&&!manage.audit.length&&<p className={styles.hint}>Chưa có thao tác nào.</p>}
        </section>
      </div>}
    </>}
  </section>;
  return admin ? desk : <main className={styles.publicPage}>{desk}</main>;
}
