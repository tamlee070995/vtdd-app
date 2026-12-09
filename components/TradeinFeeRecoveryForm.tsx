"use client";

import { useState, type FormEvent } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import styles from "./TradeinFeePreview.module.css";

type Person = {code:string;name:string;department:string};
const staffCode = (line:string) => line.split(/\s*[-–—]\s*/,1)[0].trim();

export default function TradeinFeeRecoveryForm({initial,busy,onSave,onCancel}:{
  initial:{code:string;name:string}[];busy:boolean;onSave:(people:{code:string;name:string}[])=>void;onCancel:()=>void;
}) {
  const [recovery,setRecovery]=useState(initial.map(row=>[row.code,row.name].filter(Boolean).join(" - ")).join("\n"));
  const [query,setQuery]=useState("");
  const [staff,setStaff]=useState<Person[]>([]);
  const [message,setMessage]=useState("");
  const [searching,setSearching]=useState(false);

  async function search() {
    setSearching(true);setStaff([]);setMessage("");
    try {
      const result=await requestJson<{success:boolean;staff:Person[]}>("/api/tradein-fee/preview?op=recovery-staff&q="+encodeURIComponent(query));
      setStaff(result.staff);
      if(!result.staff.length)setMessage("Chưa tìm thấy nhân viên.");
    } catch(cause) {setMessage(clientErrorMessage(cause));}
    finally {setSearching(false);}
  }
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(recovery.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>{
      const code=staffCode(line);
      return {code,name:line.slice(code.length).replace(/^\s*[-–—]\s*/,"")};
    }));
  }
  function select(person:Person) {
    if(!recovery.split(/\r?\n/).some(line=>staffCode(line)===person.code)) {
      setRecovery([recovery.trim(),person.code+" - "+person.name].filter(Boolean).join("\n"));
    }
    setStaff([]);setQuery("");
  }

  return <form className={styles.priceEdit} onSubmit={save}>
    <h3>Sửa mã NV truy thu</h3>
    <div className={styles.fields}>
      <label className={styles.fullField}>Mã nhân viên chịu phí<textarea rows={3} value={recovery} disabled={busy} onChange={event=>setRecovery(event.target.value)}
        placeholder="Mỗi dòng một mã. Có thể ghi thêm tên sau dấu gạch ngang."/></label>
      <label>Tra mã hoặc tên nhân viên<input value={query} disabled={busy} onChange={event=>setQuery(event.target.value)}/></label>
      <div><button type="button" className={styles.secondary} disabled={busy||searching||query.trim().length<3} onClick={()=>void search()}>
        {searching?"Đang tra…":"Tra nhân viên"}
      </button></div>
    </div>
    {message&&<p role="status">{message}</p>}
    {staff.length>0&&<div className={styles.priceTools}>{staff.map(person=>
      <button type="button" className={styles.secondary} key={person.code} title={person.department} onClick={()=>select(person)}>{person.code} · {person.name}</button>)}</div>}
    <div className={styles.priceTools}>
      <button className={styles.primary} disabled={busy}>Lưu phân bổ truy thu</button>
      <button type="button" className={styles.secondary} disabled={busy} onClick={onCancel}>Trở lại</button>
    </div>
  </form>;
}

