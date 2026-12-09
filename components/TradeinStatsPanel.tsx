"use client";
import { useCallback, useEffect, useState } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import styles from "./Tradein.module.css";

type Stats = { days: number; total: number; today: number; daily: { day: string; count: number }[]; top: { model: string; count: number }[] };
const number = new Intl.NumberFormat("vi-VN");
const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/** Số liệu lượt tra giá (ẩn danh) cho admin trang tra giá. */
export default function TradeinStatsPanel() {
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setStats((await requestJson<{ success: boolean; stats: Stats }>(`/api/admin/tradein/stats?days=${days}`)).stats); }
    catch (cause) { setError(clientErrorMessage(cause)); }
    finally { setLoading(false); }
  }, [days]);
  useEffect(() => { void load(); }, [load]);
  const peak = Math.max(1, ...(stats?.daily.map(item => item.count) ?? [1]));
  const average = stats ? Math.round(stats.total / stats.days) : 0;
  return <section className={styles.admin} aria-labelledby="tradein-stats-title" aria-busy={loading}>
    <div className={styles.adminTop}>
      <div><h3 id="tradein-stats-title">Lượt tra giá</h3><p>Đếm số lần chọn máy cũ trên trang tra giá, theo ngày và theo máy. Không lưu thông tin người tra.</p></div>
      <div className={styles.statsRange} role="group" aria-label="Khoảng thời gian">
        {[7, 30, 90].map(value => <button type="button" key={value} aria-pressed={days === value} onClick={() => setDays(value)}>{value} ngày</button>)}
      </div>
    </div>
    {error ? <p className={styles.adminNote} role="alert">{error} <button type="button" className={styles.statsRetry} onClick={() => void load()}>Thử lại</button></p> : null}
    {stats ? <>
      <div className={styles.statsTiles}>
        <div><small>Hôm nay</small><strong>{number.format(stats.today)}</strong></div>
        <div><small>{stats.days} ngày qua</small><strong>{number.format(stats.total)}</strong></div>
        <div><small>Trung bình mỗi ngày</small><strong>{number.format(average)}</strong></div>
      </div>
      <figure className={styles.statsChart}>
        <figcaption>Lượt tra mỗi ngày</figcaption>
        <ol aria-label={`Lượt tra mỗi ngày trong ${stats.days} ngày qua`}>
          {stats.daily.map(item => <li key={item.day} title={`${dayLabel(item.day)}: ${number.format(item.count)} lượt`}>
            <span style={{ height: `${Math.round(item.count / peak * 100)}%` }} /><span className={styles.srOnly}>{dayLabel(item.day)}: {item.count} lượt</span>
          </li>)}
        </ol>
        <div className={styles.statsAxis} aria-hidden="true"><span>{dayLabel(stats.daily[0].day)}</span><span>{dayLabel(stats.daily[stats.daily.length - 1].day)}</span></div>
      </figure>
      <h4 className={styles.statsHeading}>Máy được tra nhiều nhất</h4>
      {stats.top.length ? <ol className={styles.statsTop}>{stats.top.map((item, index) => <li key={item.model}>
        <span>{index + 1}</span><b>{item.model}</b><em>{number.format(item.count)} lượt</em>
      </li>)}</ol> : <p className={styles.adminNote}>Chưa có lượt tra nào trong khoảng này.</p>}
    </> : null}
  </section>;
}
