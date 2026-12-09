"use client";

import { useEffect, useState } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import admin from "./PmhAdmin.module.css";
import styles from "./PmhWorkspace.module.css";

type MonthRow = { month: string; flow: "NgoaiDS" | "ChienGia"; is_event: number; status: string; count: number };
const statusNames: Record<string, string> = { Pending: "Chờ duyệt", Approved: "Đã cấp PMH", Rejected_Soft: "Cần bổ túc", Rejected_Hard: "Từ chối", Cancelled: "Đã hủy" };
const flowNames = { NgoaiDS: "Máy ngoài danh sách", ChienGia: "Chiến giá" };

export default function PmhDashboard() {
  const [items, setItems] = useState<MonthRow[]>();
  const [month, setMonth] = useState("");
  const [error, setError] = useState("");
  async function load() {
    try {
      setError("");
      const data = await requestJson<{success: boolean; items: MonthRow[]}>("/api/pmh?op=dashboard");
      setItems(data.items);
      setMonth(previous => data.items.some(row => row.month === previous) ? previous : data.items[0]?.month ?? "");
    } catch (cause) { setError(clientErrorMessage(cause)); }
  }
  useEffect(() => { void load(); }, []);
  const records = items?.filter(row => row.month === month) ?? [];
  const months = [...new Set(items?.map(row => row.month))];
  return <section className={styles.panel}>
    <header className={admin.sectionHead}><h2>Tổng quan hồ sơ PMH theo tháng</h2>
      <div className={`${styles.filters} ${admin.reportFilters}`}>
        <select aria-label="Tháng hồ sơ" value={month} disabled={!months.length} onChange={e => setMonth(e.target.value)}>
          {months.map(value => <option key={value} value={value}>{value.slice(5)}/{value.slice(0, 4)}</option>)}
        </select>
        <button type="button" className={styles.secondary} onClick={() => void load()}>Tải lại</button>
      </div>
    </header>
    {error && <p className={styles.warning} role="alert">{error}</p>}
    {!items && !error && <p className={styles.hint}>Đang đọc số hồ sơ…</p>}
    {items && !records.length && <p className={styles.hint}>Chưa có hồ sơ trong tháng.</p>}
    {records.length > 0 && <dl className={admin.reportStats}>{Object.entries(statusNames).map(([status,label]) =>
      <div key={status} className={admin.metric}><dt>{label}</dt><dd>{records.filter(row => row.status === status).reduce((sum,row) => sum + row.count,0).toLocaleString("vi-VN")}</dd></div>)}</dl>}
    {records.length > 0 && <div className={styles.grid}>{Object.entries(flowNames).map(([flow,label]) => {
      const rows = records.filter(row => row.flow === flow);
      return <div className={styles.verified} key={flow}><small>{label}</small><strong>{rows.reduce((sum,row) => sum + row.count,0).toLocaleString("vi-VN")} hồ sơ</strong>
        <span>{rows.filter(row => row.is_event).reduce((sum,row) => sum + row.count,0).toLocaleString("vi-VN")} hồ sơ Event</span></div>;
    })}</div>}
  </section>;
}
