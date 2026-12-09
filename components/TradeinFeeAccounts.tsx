"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { clientErrorMessage } from "@/lib/client-request";
import { feeAllows, feeRoles, type FeeRole } from "@/lib/tradein-fee-permissions";
import { feeRoleLabels, type FeeActor } from "@/lib/tradein-fee-workflow";
import PasswordInput from "./PasswordInput";
import styles from "./TradeinFeePreview.module.css";

export type FeeAdminAccount = FeeActor & { active: boolean; overrides: Record<string,boolean>; linkedStaffCode?: string };
type Action =
  | { kind: "create" }
  | { kind: "edit" | "reset" | "status" | "staff-link"; account: FeeAdminAccount };
type AccountSave = (payload: Record<string,unknown>) => Promise<void>;
const searchKey = (value: string) => value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replaceAll("đ","d");

export default function TradeinFeeAccounts({ actor, accounts, onSave }: {
  actor: FeeActor; accounts: FeeAdminAccount[]; onSave: AccountSave;
}) {
  const [query,setQuery] = useState("");
  const [role,setRole] = useState("");
  const [status,setStatus] = useState("");
  const [action,setAction] = useState<Action|null>(null);
  const terms = searchKey(query.trim()).split(/\s+/).filter(Boolean);
  const shown = accounts.filter(account => {
    const key = searchKey([account.name,account.id,account.partner,account.partnerName].filter(Boolean).join(" "));
    return (!role || role===account.role) && (!status || account.active===(status==="active")) && terms.every(term=>key.includes(term));
  });
  const partners = [...new Map(accounts.filter(row=>row.partner && row.partnerName).map(row=>[row.partner!,row.partnerName!]))];
  return <section className={styles.accountSection} aria-labelledby="fee-accounts">
    <div className={styles.accountHeading}>
      <div><h3 id="fee-accounts">Tài khoản & đối tác</h3><p>{accounts.length} tài khoản · {accounts.filter(row=>row.role==="partner").length} tài khoản đối tác</p></div>
      {feeAllows(actor,"USERS.CREATE")&&<button type="button" className={styles.primary} onClick={()=>setAction({kind:"create"})}>Thêm tài khoản</button>}
    </div>

      <div className={`${styles.fields} ${styles.accountFilters}`}>
        <label>Tìm tài khoản<input type="search" placeholder="Tên, mã đăng nhập hoặc đối tác" value={query} onChange={event=>setQuery(event.target.value)}/></label>
        <label><span id="fee-account-role-filter">Vai trò</span><select aria-labelledby="fee-account-role-filter" value={role} onChange={event=>setRole(event.target.value)}><option value="">Tất cả vai trò</option>
          {accounts.some(account=>account.role==="category")&&<option value="category">{feeRoleLabels.category}</option>}
          {feeRoles.map(item=><option key={item} value={item}>{feeRoleLabels[item]}</option>)}</select></label>
        <label><span id="fee-account-status-filter">Tình trạng</span><select aria-labelledby="fee-account-status-filter" value={status} onChange={event=>setStatus(event.target.value)}><option value="">Mọi tình trạng</option>
          <option value="active">Đang dùng</option><option value="locked">Đã khóa</option></select></label>
      </div>
      <table role="table" className={styles.accountTable}>
        <thead><tr><th scope="col">Tài khoản</th><th scope="col">Vai trò</th><th scope="col">Đối tác</th><th scope="col">Tình trạng</th><th scope="col">Thao tác</th></tr></thead>
        <tbody>{shown.map(account=><tr key={account.id}>
          <td className={styles.accountIdentity}><strong>{account.name}</strong><small>{account.id}</small>{account.linkedStaffCode&&<small>Đăng nhập bằng NV {account.linkedStaffCode}</small>}</td>
          <td>{feeRoleLabels[account.role]}</td>
          <td className={styles.accountPartner} data-empty={!account.partner}>
            {account.partner?<><strong>{account.partnerName||account.partner}</strong>{account.partnerName&&<small>Mã {account.partner}</small>}</>:"—"}
          </td>
          <td><span className={styles.accountState} data-active={account.active}>{account.active?"Đang dùng":"Đã khóa"}</span></td>
          <td><div className={styles.accountActions}>
            {feeAllows(actor,"USERS.EDIT_ACCOUNT")&&<button type="button" className={styles.caseLink} onClick={()=>setAction({kind:"edit",account})}>Sửa</button>}
            {account.role!=="partner"&&feeAllows(actor,"USERS.EDIT_ACCOUNT")&&<button type="button" className={styles.caseLink} onClick={()=>setAction({kind:"staff-link",account})}>Liên kết nhân viên</button>}
            {!account.linkedStaffCode&&account.id!==actor.id&&feeAllows(actor,"USERS.RESET_PASSWORD")&&
              <button type="button" className={styles.caseLink} onClick={()=>setAction({kind:"reset",account})}>Đặt lại mật khẩu</button>}
            {account.id!==actor.id&&feeAllows(actor,"USERS.STATUS")&&
              <button type="button" className={`${styles.caseLink} ${account.active?styles.accountDanger:""}`} onClick={()=>setAction({kind:"status",account})}>
                {account.active?"Khóa":"Mở khóa"}
              </button>}
          </div></td>
        </tr>)}</tbody>
      </table>
      {!shown.length&&<p className={styles.accountEmpty}>Chưa tìm thấy tài khoản phù hợp.</p>}
    {action&&<AccountDialog action={action} actor={actor} partners={partners} onSave={onSave} onClose={()=>setAction(null)}/>}
  </section>;
}

function AccountDialog({ action, actor, partners, onSave, onClose }: {
  action: Action; actor: FeeActor; partners:[string,string][]; onSave: AccountSave; onClose:()=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const account = "account" in action ? action.account : undefined;
  const [role,setRole] = useState<FeeRole>(account?.role||"pbh");
  const [partner,setPartner] = useState(account?.partner||"");
  const [partnerName,setPartnerName] = useState(account?.partnerName||"");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();},[]);
  const title = { create:"Thêm tài khoản", edit:"Sửa tài khoản", reset:"Đặt lại mật khẩu", status:account?.active?"Khóa tài khoản":"Mở khóa tài khoản",
    "staff-link":"Liên kết tài khoản nhân viên" }[action.kind];
  const close = () => dialog.current?.close();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(saving.current)return;
    const input = Object.fromEntries(new FormData(event.currentTarget));
    saving.current = true; setBusy(true); setError("");
    try {
      await onSave({...input,action:"admin-account",change:action.kind,id:account?.id??input.id,
        ...(action.kind==="status"?{active:!account?.active}:{})});
      close();
    } catch(cause) {setError(clientErrorMessage(cause));}
    finally {saving.current=false;setBusy(false);}
  }
  const assignRole=action.kind==="create"||action.kind==="edit";
  return <dialog ref={dialog} className={styles.accountDialog} aria-labelledby="fee-account-dialog-title" onClose={onClose}
    onCancel={event=>{if(saving.current)event.preventDefault();}}>
    <form onSubmit={submit}>
      <header className={styles.accountDialogHead}>
        <div><h3 id="fee-account-dialog-title">{title}</h3>
          {account&&<p>{account.name} · {account.id}</p>}
        </div>
        <button type="button" aria-label="Đóng" className={styles.accountClose} disabled={busy} onClick={close}>×</button>
      </header>
      {action.kind==="status"&&<p className={styles.accountDialogNote}>{account?.active
        ?"Tài khoản này sẽ bị đăng xuất khỏi công cụ." : "Tài khoản này sẽ được phép đăng nhập lại."}</p>}
      {action.kind==="staff-link"&&<p className={styles.accountDialogNote}>Đối chiếu đúng người trước khi nhập mã nhân viên. Vai trò và lịch sử hồ sơ vẫn theo tài khoản Tính lệch phí này. Để trống mã rồi lưu nếu cần gỡ liên kết và quay lại đăng nhập riêng.</p>}
      <div className={styles.fields}>
        {action.kind==="staff-link"&&<label>Mã nhân viên<input name="staffCode" defaultValue={account?.linkedStaffCode} inputMode="numeric" pattern="[0-9]{1,20}" maxLength={20} autoComplete="off" required={!account?.linkedStaffCode}/></label>}
        {action.kind==="create"&&<label>Tên đăng nhập<input name="id" minLength={3} maxLength={40} autoComplete="off" required/></label>}
        {(action.kind==="create"||action.kind==="edit")&&<label>Họ tên<input name="name" defaultValue={account?.name} maxLength={180} required/></label>}
        {assignRole&&<>
          <label><span id="fee-account-role-entry">Vai trò</span><select aria-labelledby="fee-account-role-entry" name="role" value={role==="category"?"":role} required onChange={event=>setRole(event.target.value as FeeRole)}>
            {account?.role==="category"&&<option value="" disabled>Chọn Ngành hàng Android hoặc Apple</option>}
            {(account?.id===actor.id?["admin" as const]:feeRoles).map(item=><option key={item} value={item}>{feeRoleLabels[item]}</option>)}
          </select></label>
          {role==="partner"&&<>
            <label>Mã đối tác<input name="partner" value={partner} list="fee-partner-codes" inputMode="numeric" pattern="[0-9]{2,15}" required
              onChange={event=>{const code=event.target.value;setPartner(code);setPartnerName(partners.find(([id])=>id===code)?.[1]||"");}}/></label>
            <datalist id="fee-partner-codes">{partners.map(([code,name])=><option key={code} value={code}>{name}</option>)}</datalist>
            <label className={styles.fullField}>Tên đối tác<input name="partnerName" value={partnerName} maxLength={180}
              onChange={event=>setPartnerName(event.target.value)}/></label>
          </>}
        </>}
        {(action.kind==="create"||action.kind==="reset")&&<div className={`${styles.fullField} ${styles.passwordField}`}>
          <label htmlFor="fee-account-new-password">{action.kind==="reset"?"Mật khẩu mới":"Mật khẩu"}</label>
          <PasswordInput id="fee-account-new-password" name="password" autoComplete="new-password" minLength={8} maxLength={128} required/>
        </div>}
        <div className={`${styles.fullField} ${styles.passwordField}`}>
          <label htmlFor="fee-account-confirm-password">Mật khẩu quản trị</label>
          <PasswordInput id="fee-account-confirm-password" name="currentPassword" autoComplete="current-password" maxLength={128} required/>
        </div>
      </div>
      {error&&<p className={styles.error} role="alert">{error}</p>}
      <footer className={styles.accountDialogActions}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={close}>Trở lại</button>
        <button type="submit" className={styles.primary} disabled={busy}>{busy?"Đang lưu…":action.kind==="edit"?"Lưu thay đổi":title}</button>
      </footer>
    </form>
  </dialog>;
}
