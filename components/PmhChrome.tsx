"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { PmhRecord } from "@/lib/pmh-store";
import styles from "./PmhWorkspace.module.css";

export const pmhStatusNames: Record<string, string> = {
  Pending: "Chờ duyệt", Approved: "Đã cấp PMH", Rejected_Soft: "Cần bổ túc", Rejected_Hard: "Từ chối", Cancelled: "Đã hủy",
};

function initials(name: string, fallback: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(-2).map(word => word[0]).join("");
  return (letters || fallback.slice(-2) || "NV").toUpperCase();
}

export function PmhUserMenu({ name, id, store, storeName, pairAccess, onHistory }: {
  name: string; id: string; store: string; storeName?: string; pairAccess: boolean; onHistory?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const displayName = name || `Nhân viên ${id}`;
  return <div className={styles.userMenu} ref={wrap} onKeyDown={event => {
    if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); button.current?.focus(); }
  }}>
    <button type="button" ref={button} className={styles.userChip} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId}
      aria-label={`${displayName}, mã nhân viên ${id}. Mở tùy chọn tài khoản`} onClick={() => setOpen(value => !value)}>
      <span className={styles.avatar} aria-hidden="true">{initials(name, id)}</span>
      <span className={styles.userText} aria-hidden="true">
        <strong>{displayName}</strong>
        <small>NV {id}{store ? ` · ST ${store}` : ""}</small>
      </span>
      <svg className={styles.chevron} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <div className={styles.userDropdown} id={menuId} role="menu" hidden={!open}>
      <div className={styles.userSummary}>
        <small>Đang khai báo với tư cách</small>
        <strong>{displayName}</strong>
        <span>NV {id}{store ? ` · Siêu thị ${store}` : ""}</span>
        {storeName && <span>{storeName}</span>}
      </div>
      {onHistory && <button type="button" role="menuitem" onClick={() => { setOpen(false); onHistory(); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
        Hồ sơ của tôi</button>}
      {pairAccess
        ? <a role="menuitem" href="/api/pmh/logout?pair=1">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M16 3h5v5M21 3l-7 7M8 21H3v-5M3 21l7-7"/></svg>
          Đổi nhân viên khác</a>
        : <a role="menuitem" href="/api/pmh/logout">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg>
          Đăng xuất</a>}
    </div>
  </div>;
}

export function PmhLoading({ label = "Đang đọc hồ sơ PMH" }: { label?: string }) {
  return <div className={styles.loadingCard} role="status" aria-live="polite">
    <div className={styles.loadingHead}>
      <span className={styles.spinner} aria-hidden="true"/>
      <span><strong>{label}</strong><small>Xin đợi trong giây lát…</small></span>
    </div>
    <div className={styles.skeletonCards} aria-hidden="true">
      {[0, 1, 2].map(index => <div key={index} style={{ animationDelay: `${index * .2}s` }}><i/><b/><b/></div>)}
    </div>
    <div className={styles.skeletonRows} aria-hidden="true"><b/><b/></div>
  </div>;
}

export function PmhRecentCases({ items, total, ready, error, onOpen, onAll }: {
  items: PmhRecord[]; total: number; ready: boolean; error: string; onOpen: (record: PmhRecord) => void; onAll: () => void;
}) {
  return <section className={styles.recent} aria-labelledby="pmh-recent-title">
    <div className={styles.recentHead}>
      <h2 id="pmh-recent-title">Hồ sơ gần đây</h2>
      <button type="button" className={styles.textButton} onClick={onAll}>Xem tất cả{ready && total ? ` (${total.toLocaleString("vi-VN")})` : ""}</button>
    </div>
    {!ready && !error && <div className={styles.skeletonRows} aria-hidden="true"><b/><b/><b/></div>}
    {error && <p className={styles.recentEmpty} role="alert">{error}</p>}
    {ready && !items.length && <p className={styles.recentEmpty}>Bạn chưa gởi hồ sơ nào. Chọn một nghiệp vụ ở trên để bắt đầu.</p>}
    {ready && items.length > 0 && <ul className={styles.recentList}>
      {items.map(record => <li key={record.id}>
        <button type="button" onClick={() => onOpen(record)}>
          <span className={styles.recentModel}>
            <strong>{record.body.modelCu || record.imei}</strong>
            <small>{record.flow === "ChienGia" ? "Chiến giá" : "Ngoài danh sách"} · IMEI {record.imei}</small>
          </span>
          <time className={styles.recentDate} dateTime={record.created_at}>
            {new Date(record.created_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
          </time>
          <span className={styles.badge} data-status={record.status}>{pmhStatusNames[record.status] || record.status}</span>
          <svg className={styles.recentArrow} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </button>
      </li>)}
    </ul>}
  </section>;
}
