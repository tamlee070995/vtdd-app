"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { feeDesktopNotice, isFeeMobileBrowser } from "@/lib/tradein-fee-device";
import styles from "./TradeinFeePreview.module.css";

const subscribe = () => () => {};
const desktop = () => false;

export function FeeDesktopNotice() {
  return <main className={styles.page}>
    <section className={`${styles.panel} ${styles.loginPanel}`}>
      <h1>Tính lệch phí thu cũ đổi mới</h1>
      <p role="status">{feeDesktopNotice}</p>
      <Link href="/cong-cu-ho-tro">‹ Công cụ hỗ trợ</Link>
    </section>
  </main>;
}

export default function TradeinFeeDesktopGate({ children }: {children: ReactNode}) {
  const blocked = useSyncExternalStore(subscribe, isFeeMobileBrowser, desktop);
  return blocked ? <FeeDesktopNotice/> : children;
}
