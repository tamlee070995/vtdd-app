"use client";

import { useEffect, useState } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import type { FeeQualityRank } from "@/lib/tradein-fee-quality";
import { FeeToolTable } from "./TradeinFeeOperations";
import styles from "./TradeinFeePreview.module.css";

type Report={current:string;months:string[];partners:[string,string][];shops:FeeQualityRank[];staff:FeeQualityRank[];
  total:number;coveredShops:number;coveredStaff:number;recorded:number;matched:number;down:number};
const count=new Intl.NumberFormat("vi-VN");
const percentage=new Intl.NumberFormat("vi-VN",{style:"percent",maximumFractionDigits:2});
const monthLabel=(month:string)=>month.split("-").reverse().join("/");
const ratio=(entry:FeeQualityRank)=>entry.total?entry.matched/entry.total:-1;
const pageSize=25;

export default function TradeinFeeQuality() {
  const [report,setReport]=useState<Report>();
  const [month,setMonth]=useState("");
  const [partner,setPartner]=useState("");
  const [dimension,setDimension]=useState<"shops"|"staff">("shops");
  const [sort,setSort]=useState<"ratio"|"recorded">("ratio");
  const [min,setMin]=useState(0);
  const [query,setQuery]=useState("");
  const [page,setPage]=useState(0);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();
    void requestJson<{success:boolean;report:Report}>("/api/tradein-fee/preview?"+new URLSearchParams({op:"quality",month,partner}),{
      signal:controller.signal,
    }).then(data=>{if(!controller.signal.aborted)setReport(data.report);})
      .catch(cause=>{if(!controller.signal.aborted)setError(clientErrorMessage(cause));})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[month,partner]);
  const needle=query.trim().toLocaleLowerCase("vi");
  const rows=(report?.[dimension]??[]).filter(item=>item.total>=min&&(item.recorded>0||item.matched>0||item.supported>0)&&
    `${item.key} ${item.name}`.toLocaleLowerCase("vi").includes(needle))
    .sort((a,b)=>(sort==="ratio"?ratio(b)-ratio(a)||b.matched-a.matched:b.recorded-a.recorded)||
      b.recorded-a.recorded||b.total-a.total||a.name.localeCompare(b.name,"vi"));
  const pages=Math.max(1,Math.ceil(rows.length/pageSize));
  const index=Math.min(page,pages-1);
  const visible=rows.slice(index*pageSize,(index+1)*pageSize);
  const showSupport=rows.some(row=>row.supported);
  const covered=dimension==="shops"?report?.coveredShops:report?.coveredStaff;
  return <section className={styles.panel}>
    <h2>Lệch loại theo siêu thị và nhân viên</h2>
    <p className={styles.intro}>Tính theo ngày xuất. Tỉ lệ là số máy lệch loại khớp nguồn chia cho tổng số máy thu có thông tin nhận diện trong nguồn đang áp dụng.</p>
    <div className={styles.fields}>
      <label>Tháng xuất<select value={month||report?.current||""} disabled={!report?.months.length} onChange={event=>{
        if(event.target.value===(month||report?.current))return;
        setLoading(true);setError("");setPage(0);setMonth(event.target.value);
      }}>
        {!report?.months.length&&<option value="">Chưa có tháng xuất</option>}
        {report?.months.map(value=><option key={value} value={value}>{monthLabel(value)}</option>)}
      </select></label>
      <label>Đối tác<select value={partner} onChange={event=>{setLoading(true);setError("");setPage(0);setPartner(event.target.value);}}>
        <option value="">Mọi đối tác</option>{report?.partners.map(([code,name])=><option key={code} value={code}>{name}</option>)}
      </select></label>
    </div>
    {loading&&<p role="status">Đang đọc báo cáo…</p>}
    {error&&<p className={styles.error} role="alert">{error}</p>}
    {report&&!loading&&!error&&<>
      <div className={styles.queues}>
        <div className={styles.queue}><span>Máy thu trong nguồn</span><strong>{count.format(report.total)}</strong></div>
        <div className={styles.queue}><span>Hồ sơ lệch loại</span><strong>{count.format(report.recorded)}</strong></div>
        <div className={styles.queue}><span>Lệch loại khớp nguồn</span><strong>{count.format(report.matched)}</strong></div>
        <div className={styles.queue}><span>Trong đó hạ loại</span><strong>{count.format(report.down)}</strong></div>
      </div>
      <div className={styles.priceTools} role="group" aria-label="Xếp hạng theo">
        {([["shops","Siêu thị"],["staff","Nhân viên"]] as const).map(([key,label])=><button key={key} type="button"
          className={dimension===key?styles.primary:styles.secondary} aria-pressed={dimension===key}
          onClick={()=>{setDimension(key);setQuery("");setMin(0);setPage(0);}}>{label}</button>)}
      </div>
      {report.total===0?<p className={styles.mapping}>Tháng này chưa có nguồn giao dịch đang áp dụng. Có thể coi số hồ sơ đã ghi nhận.</p>:
        covered!==report.total&&<p className={styles.mapping}>
          Nguồn có {dimension==="shops"?"tên kho nhập đổi":"mã nhân viên lập giao dịch"} cho {count.format(covered??0)}/{count.format(report.total)} máy thu.
          {covered===0?" Chưa đủ dữ liệu để tính tỉ lệ trong bảng này.":" Tỉ lệ chỉ tính trong phần giao dịch có thông tin."}
        </p>}
      <div className={styles.fields}>
        <label>Tìm {dimension==="shops"?"siêu thị":"mã hoặc tên nhân viên"}<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}}/></label>
        <label>Xếp theo<select value={sort} onChange={event=>{setSort(event.target.value as typeof sort);setPage(0);}}>
          <option value="ratio">Tỉ lệ lệch loại cao</option><option value="recorded">Nhiều hồ sơ lệch loại</option>
        </select></label>
        <label>Số máy thu tối thiểu<select value={min} onChange={event=>{setMin(Number(event.target.value));setPage(0);}}>
          {[0,5,10,20,50].map(value=><option key={value} value={value}>{value?count.format(value):"Mọi số lượng"}</option>)}
        </select></label>
      </div>
      <FeeToolTable head={[dimension==="shops"?"Siêu thị · kho nhập đổi":"Nhân viên lập giao dịch",
        "Máy thu","Lệch loại khớp nguồn","Tỉ lệ","Hồ sơ lệch đã ghi nhận",...(showSupport?["Đã hỗ trợ"]:[])]}>
        {visible.map(row=><tr key={row.key}>
          <th scope="row">{row.name}{dimension==="staff"&&row.name!==row.key&&<small>{row.key}</small>}</th>
          <td>{row.total?count.format(row.total):"—"}</td><td>{row.total?count.format(row.matched):"—"}</td>
          <td><strong>{row.total?percentage.format(ratio(row)):"—"}</strong></td><td>{count.format(row.recorded)}</td>
          {showSupport&&<td>{row.supported?`${count.format(row.supported)} lần`:""}</td>}
        </tr>)}
      </FeeToolTable>
      {!visible.length&&<p>Chưa có siêu thị hoặc nhân viên phù hợp bộ lọc này.</p>}
      {pages>1&&<div className={styles.pagination}>
        <button type="button" className={styles.secondary} disabled={index===0} onClick={()=>setPage(index-1)}>‹ Trang trước</button>
        <span>Trang {index+1}/{pages}</span>
        <button type="button" className={styles.secondary} disabled={index===pages-1} onClick={()=>setPage(index+1)}>Trang sau ›</button>
      </div>}
    </>}
  </section>;
}
