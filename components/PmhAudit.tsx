"use client";
import {useState} from "react";
import {requestJson,clientErrorMessage} from "@/lib/client-request";
import styles from "./PmhWorkspace.module.css";
type Event={actor:string;event:string;created_at:string;detail:string};
const names:Record<string,string>={IMPORTED:"Chuyển sổ cũ",SUBMITTED:"Nhận hồ sơ",RESUBMITTED:"Nhận hồ sơ bổ túc",APPROVED:"Duyệt cấp PMH",REJECTED:"Từ chối",SOFT_REJECTED:"Yêu cầu bổ túc",SOFT_REJECT_EXPIRED:"Hết hạn bổ túc",CANCELLED:"Hủy hồ sơ",COMPLETED:"Ghi nhận hoàn tất",PIN_VIEWED:"Nhân viên đã xem mã PMH",PIN_AUDIT_VIEWED:"Đã xem mã PMH để hậu kiểm",AI_REVIEWED:"Xét ảnh tự động",MANUAL_REVIEW_REQUIRED:"Chuyển quản lý xét"};
export default function PmhAudit({id}:{id:string}){
  const [items,setItems]=useState<Event[]|null>(null),[error,setError]=useState("");
  async function load(){setError("");try{const response=await requestJson<{success:boolean;items:Event[]}>("/api/pmh?op=events&id="+encodeURIComponent(id));setItems(response.items);}catch(e){setError(clientErrorMessage(e));}}
  return <details onToggle={e=>{if(e.currentTarget.open)void load();}}><summary>Lịch sử xét hồ sơ</summary>{error?<div className={styles.warning}>{error}<button className={styles.secondary} onClick={()=>void load()}>Thử lại</button></div>:items?items.map((item,index)=>{let detail:{reason?:string;sourceReviewer?:string}={};try{detail=JSON.parse(item.detail);}catch{}return <div className={styles.events} key={index}><strong>{names[item.event]||item.event}</strong> · {item.actor}<br/>{new Date(item.created_at).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})}{detail.sourceReviewer&&<> · Người duyệt cũ: {detail.sourceReviewer}</>}{detail.reason&&<p>{detail.reason}</p>}</div>;}):<p className={styles.hint}>Đang đọc lịch sử…</p>}</details>;
}
