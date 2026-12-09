"use client";

import { useCallback, useEffect, useState } from "react";
import { requestJson } from "@/lib/client-request";
import type { PmhCycleDates } from "@/lib/pmh-cycle";
import styles from "./PmhWorkspace.module.css";

export type PmhWindowInfo = PmhCycleDates & { status: "open" | "upcoming" | "ended" | "daily-closed" };

export function usePmhWindow(enabled: boolean) {
  const [windowInfo, setWindowInfo] = useState<PmhWindowInfo | null>(null);
  const reload = useCallback(async () => {
    try { setWindowInfo((await requestJson<{success: boolean; window: PmhWindowInfo | null}>("/api/pmh?op=window")).window); }
    catch { /* The submission endpoint always checks the time. */ }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 15000);
    return () => window.clearInterval(timer);
  }, [enabled, reload]);
  return { windowInfo, reload };
}

export function PmhWindowNotice({info, onReload}: {info: PmhWindowInfo; onReload: () => void}) {
  if (info.status === "open") return null;
  const [year, month, day, hour] = info.start.split(/[-T]/);
  const title = info.status === "ended" ? "Đợt PMH đã kết thúc" : info.status === "upcoming" ? "Đợt PMH chưa bắt đầu" : "Đã ngoài giờ nhận hồ sơ";
  const text = info.status === "ended" ? "Bạn vẫn có thể tra hồ sơ và phiếu mua hàng đã cấp." : info.status === "upcoming"
    ? `Đợt này mở lúc ${hour} ngày ${day}/${month}/${year}, giờ Việt Nam.` : `Giờ nhận hồ sơ từ ${info.dailyStart} đến ${info.dailyEnd}, giờ Việt Nam.`;
  return <section className={styles.panel} role="status">
    <h2>{title}</h2><p className={styles.hint}>{text}</p>
    <button type="button" className={styles.secondary} onClick={onReload}>Kiểm tra lại</button>
  </section>;
}
