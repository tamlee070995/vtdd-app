"use client";

import { useEffect, useState, type FormEvent } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import { feePermissionAvailable, feePermissions, feeRoles, type FeePermission } from "@/lib/tradein-fee-permissions";
import { feeRoleLabels, type FeeActor } from "@/lib/tradein-fee-workflow";
import TradeinFeeAccounts, { type FeeAdminAccount } from "./TradeinFeeAccounts";
import { feePost, FeeToolTable } from "./TradeinFeeOperations";
import PasswordInput from "./PasswordInput";
import type { FeePeriod } from "@/lib/tradein-fee-system";
import styles from "./TradeinFeePreview.module.css";

const endpoint="/api/tradein-fee/preview";
const clock=new Intl.DateTimeFormat("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
export const feeAdminTabs={accounts:"Tài khoản & đối tác",access:"Phân quyền",period:"Kỳ xử lý",settings:"Cấu hình hệ thống",
  security:"Bảo mật & phiên",line:"LINE & thông báo",health:"Kiểm tra kho hồ sơ"} as const;
export type FeeAdminTab=keyof typeof feeAdminTabs;
type AdminData={
  accounts:FeeAdminAccount[];
  rolePermissions:{id:string;value:Record<string,boolean>}[];
  periods:FeePeriod[];settings:Record<string,number>;
  settingFields:Record<string,[string,number,number,number]>;
  sessions:{account:string;expires:number;seen:number|null}[];audit:{actor:string;action:string;target:string;detail:string;at:string}[];
  outbox:{id:string;at:string;value:{message:string;state:string}}[];
  jobs:{id:string;at:string;value:{period:string;message:string}}[];
  maintenance:boolean;message:string;notifications:boolean;
  health:{cases:number;history:number;attachments:number;sources:number;snapshot?:{capturedAt:string};
    last?:{at:string;report:Record<string,string>[];foreignKeys:number}};
};

export default function TradeinFeeAdmin({actor,onOpen,tab,central=false,onConfigSaved}:{actor:FeeActor;onOpen?:(id:string)=>void;tab:FeeAdminTab;central?:boolean;onConfigSaved?:(data:AdminData)=>void}) {
  const adminEndpoint=central?"/api/admin/staff-fee":endpoint;
  const loadUrl=central?adminEndpoint:adminEndpoint+"?op=admin";
  const save=(fields:object)=>central?requestJson<AdminData&{success:boolean}>(adminEndpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(fields)}):feePost<AdminData>(fields);
  const [data,setData]=useState<AdminData|null>(null);
  const [error,setError]=useState("");
  const [feedback,setFeedback]=useState("");
  const [password,setPassword]=useState("");
  const [busy,setBusy]=useState(false);
  const [accessType,setAccessType]=useState<"user"|"role">("user");
  const [accessId,setAccessId]=useState("");
  const [accessKey,setAccessKey]=useState("");
  const [month,setMonth]=useState("");
  const [jobMonth,setJobMonth]=useState("");
  useEffect(()=>{
    let live=true;
    void requestJson<AdminData&{success:boolean}>(loadUrl).then(result=>{if(live)setData(result);},cause=>{if(live)setError(clientErrorMessage(cause));});
    return ()=>{live=false;};
  },[loadUrl]);
  async function send(fields:object) {
    if(busy)return;
    setError("");setFeedback("");
    if(!password){setError("Xin nhập mật khẩu quản trị trước khi lưu.");return;}
    setBusy(true);
    try {const result=await save({...fields,currentPassword:password});setData(result);onConfigSaved?.(result);setFeedback("Đã lưu thay đổi.");}
    catch(cause){setError(clientErrorMessage(cause));}finally{setBusy(false);}
  }
  function form(make:(form:FormData)=>object) {return (event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();void send(make(new FormData(event.currentTarget)));
  };}
  async function saveAccount(fields:Record<string,unknown>) {
    setFeedback("");
    const result=await save(fields);
    setData(result);
    setFeedback("Đã lưu tài khoản.");
  }
  const selectedPeriod=data?.periods?.find(row=>row.month===month);
  const targetRole = accessType === "role" ? feeRoles.find(role => role === accessId)
    : data?.accounts.find(row => row.id === accessId)?.role;
  const targetValues=accessType==="role"
    ? data?.rolePermissions.find(row=>row.id===accessId)?.value
    : data?.accounts.find(row=>row.id===accessId)?.overrides;
  const currentEffect=targetValues?.[accessKey];
  const heading=feeAdminTabs[tab];
  const inlineConfig=tab==="settings"||tab==="period";
  const passwordField=<div className={styles.fields}><div className={styles.passwordField}>
    <label htmlFor="fee-admin-password">Mật khẩu quản trị</label>
    <PasswordInput id="fee-admin-password" value={password} onChange={event=>setPassword(event.target.value)}
      autoComplete="current-password" placeholder="Dùng khi lưu thay đổi"/>
  </div></div>;
  const feedbackFields=<>{error&&<p className={styles.error} role="alert">{error}</p>}
    {feedback&&<p className={styles.mapping} role="status">{feedback}</p>}</>;
  if(!data)return <section className={styles.panel}><h2>{heading}</h2>{error?<p role="alert">{error}</p>:<p role="status">Đang tải…</p>}</section>;
  return <section className={styles.panel}>
    <h2>{heading}</h2>
    {tab!=="accounts"&&!inlineConfig&&passwordField}
    {!inlineConfig&&feedbackFields}
    {tab==="accounts"&&<TradeinFeeAccounts actor={actor} accounts={data.accounts} onSave={saveAccount}/>}
    {tab==="access"&&<form className={styles.priceEdit} onSubmit={form(fields=>({action:"admin-account",change:accessType==="user"?"access":"role-access",
      id:accessId,permission:accessKey,effect:fields.get("effect")}))}>
      <h3>Phân quyền</h3>
      <div className={styles.fields}>
        <label>Cấp quyền theo<select value={accessType} onChange={event=>{setAccessType(event.target.value==="role"?"role":"user");setAccessId("");setAccessKey("");}}>
          <option value="user">Từng tài khoản</option><option value="role">Vai trò</option></select></label>
        <label>{accessType==="user"?"Tài khoản":"Vai trò"}<select value={accessId} onChange={event=>{setAccessId(event.target.value);setAccessKey("");}} required><option value="">Chọn</option>
          {accessType==="user"?data.accounts.filter(row=>row.role!=="admin").map(row=><option key={row.id} value={row.id}>{row.id} · {row.name}</option>)
            :feeRoles.filter(role=>role!=="admin").map(role=><option key={role} value={role}>{feeRoleLabels[role]}</option>)}</select></label>
        <label>Quyền<select value={accessKey} onChange={event=>setAccessKey(event.target.value)} required><option value="">Chọn</option>
          {Object.entries(feePermissions).filter(([key])=>! /^(USERS|SECURITY|CONFIG|HEALTH|LINE|HOTBONUS|ACCOUNT)\./.test(key)
            && (!targetRole || feePermissionAvailable(targetRole, key as FeePermission))).map(([key,label])=>
            <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Cách cấp<select key={accessId+accessKey+String(currentEffect)} name="effect" defaultValue={currentEffect===undefined?"inherit":currentEffect?"allow":"deny"}>
          <option value="inherit">Theo mặc định</option><option value="allow">Cho phép</option><option value="deny">Chặn</option></select></label>
      </div>
      <button className={styles.primary} disabled={busy}>Lưu phân quyền</button>
    </form>}
    {tab==="period"&&<>
      <form className={styles.priceEdit} onSubmit={form(fields=>({action:"admin-period",month,from:fields.get("from"),to:fields.get("to"),open:fields.has("open"),default:fields.has("default")}))}>
        <h3>Mở, đóng và chọn kỳ mặc định</h3>
        <div className={styles.fields}><label>Tháng xử lý<input type="month" value={month} onChange={event=>setMonth(event.target.value)} required/></label>
          <div className={styles.periodOptions} key={month+JSON.stringify(selectedPeriod)}>
            <label className={styles.checkField}><input type="checkbox" name="open" defaultChecked={selectedPeriod?.open??true}/>Mở kỳ</label>
            <label className={styles.checkField}><input type="checkbox" name="default" defaultChecked={selectedPeriod?.default}/>Kỳ mặc định</label>
          </div></div>
        <div className={styles.fields} key={month+JSON.stringify(selectedPeriod)}>
          <label>Ngày xuất áp dụng từ<input name="from" type="date" defaultValue={selectedPeriod?.from}/></label>
          <label>Đến ngày<input name="to" type="date" defaultValue={selectedPeriod?.to}/></label>
        </div>
        <p className={styles.intro}>Để trống cả hai ngày nếu kỳ theo tháng xuất bán.</p>
        {passwordField}{feedbackFields}
        <button className={styles.primary} disabled={busy}>Lưu kỳ xử lý</button>
      </form>
      <FeeToolTable head={["Kỳ","Ngày xuất áp dụng","Tình trạng","Thao tác"]}>{data.periods.map(row=><tr key={row.month}>
        <td>{row.month}</td><td>{row.from&&row.to?`${row.from.split("-").reverse().join("/")} – ${row.to.split("-").reverse().join("/")}`:"Theo tháng xuất bán"}</td><td>{row.open?"Đang mở":"Đã đóng"}{row.default?" · Mặc định":""}</td><td>
          <button className={styles.caseLink} onClick={()=>setMonth(row.month)}>Sửa kỳ này</button></td></tr>)}</FeeToolTable>
    </>}
    {tab==="settings"&&<form className={styles.priceEdit} key={JSON.stringify(data.settings)} onSubmit={form(fields=>({action:"admin-settings",
      ...Object.fromEntries([...fields].map(([key,value])=>[key,Number(value)]))}))}>
      <h3>Cấu hình vận hành</h3>
      <div className={`${styles.fields} ${styles.filters}`}>{Object.entries(data.settingFields).map(([key,[label,,min,max]])=><label key={key}>{label}
        <input type="number" step="any" name={key} min={min} max={max} defaultValue={data.settings[key]} required/></label>)}</div>
      {passwordField}{feedbackFields}
      <button className={styles.primary} disabled={busy}>Lưu cấu hình</button>
    </form>}
    {tab==="security"&&<>
      <form className={styles.priceEdit} key={String(data.maintenance)+data.message} onSubmit={form(fields=>({action:"admin-maintenance",
        enabled:fields.has("enabled"),message:fields.get("message")}))}>
        <h3>Bảo trì công cụ</h3>
        <label className={styles.checkField}><input type="checkbox" name="enabled" defaultChecked={data.maintenance}/>Bật bảo trì</label>
        <div className={styles.fields}><label>Lời nhắn<input name="message" defaultValue={data.message} maxLength={450}/></label></div>
        <button className={styles.primary} disabled={busy}>Lưu bảo trì</button>
      </form>
      <h3>Phiên đăng nhập</h3>
      <FeeToolTable head={["Tài khoản","Thao tác gần nhất","Hết hạn","Thao tác"]}>{data.sessions.map((row,i)=><tr key={i}>
        <td>{row.account}</td><td>{row.seen?clock.format(new Date(row.seen)):"—"}</td><td>{clock.format(new Date(row.expires))}</td><td>
        {row.account===actor.id?"Phiên quản trị":<button className={styles.caseLink} onClick={()=>void send({action:"admin-account",change:"revoke",id:row.account})}>Thu hồi các phiên</button>}</td></tr>)}</FeeToolTable>
      <h3>Nhật ký bảo mật</h3>
      <FeeToolTable head={["Thời giờ","Người làm","Thao tác","Đối tượng"]}>{data.audit.map((row,i)=><tr key={i}><td>{clock.format(new Date(row.at))}</td>
        <td>{row.actor}</td><td>{row.action}</td><td>{row.action==="Xóa hồ sơ"||row.action==="Xóa bản nháp"
          ?<button className={styles.caseLink} onClick={()=>onOpen?.(row.target)}>{row.target}</button>:row.target}<small>{row.detail}</small></td></tr>)}</FeeToolTable>
    </>}
    {tab==="line"&&<>
      <p>Thông báo thử được ghi vào hàng đợi để quản trị kiểm tra.</p>
      <form className={styles.priceEdit} key={String(data.notifications)} onSubmit={form(fields=>({action:"admin-line-config",enabled:fields.has("enabled")}))}>
        <label className={styles.checkField}><input type="checkbox" name="enabled" defaultChecked={data.notifications}/>Hiện thông báo trong công cụ</label>
        <button className={styles.secondary} disabled={busy}>Lưu thông báo</button>
      </form>
      <form className={styles.priceEdit} onSubmit={form(fields=>({action:"admin-line-test",message:fields.get("message")}))}>
        <div className={styles.fields}><label>Lời nhắn thử<input name="message" maxLength={450} required/></label></div>
        <button className={styles.primary} disabled={busy}>Gởi thử vào hàng đợi</button>
      </form>
      <FeeToolTable head={["Lời nhắn","Thời giờ","Tình trạng"]}>{data.outbox.map(row=><tr key={row.id}><td>{row.value.message}</td>
        <td>{clock.format(new Date(row.at))}</td><td>{row.value.state}</td></tr>)}</FeeToolTable>
    </>}
    {tab==="health"&&<>
      <div className={styles.queues}>
        {([["Hồ sơ",data.health.cases],["Lịch sử",data.health.history],["Tập tin",data.health.attachments],["Bảng giá gốc",data.health.sources]] as const).map(([label,total])=>
          <div className={styles.queue} key={label}><span>{label}</span><strong>{total}</strong></div>)}
      </div>
      {data.health.last&&<p className={styles.mapping}>Lần kiểm gần nhất {clock.format(new Date(data.health.last.at))} · {data.health.last.foreignKeys} lỗi liên kết</p>}
      <div className={styles.priceTools}><button className={styles.primary} disabled={busy} onClick={()=>void send({action:"admin-health"})}>Kiểm tra và làm lại chỉ mục</button>
        <a className={`${styles.secondary} ${styles.download}`} href={endpoint+"?op=backup"} download>Tải bản sao lưu</a></div>
      <form className={styles.priceEdit} onSubmit={form(()=>({action:"admin-jobs",period:jobMonth}))}>
        <h3>Chạy thử đối soát định kỳ</h3>
        <div className={styles.fields}><label>Tháng đối soát thử<input type="month" value={jobMonth} onChange={event=>setJobMonth(event.target.value)} required/></label></div>
        <button className={styles.secondary} disabled={busy}>Chạy thử</button>
      </form>
      {data.jobs.length>0&&<FeeToolTable head={["Thời giờ","Kết quả","Tập tin"]}>{data.jobs.map(job=><tr key={job.id}><td>{clock.format(new Date(job.at))}</td>
        <td>{job.value.message}</td><td><a href={endpoint+"?op=export&period="+job.value.period} download>Tải Excel</a></td></tr>)}</FeeToolTable>}
    </>}
  </section>;
}
