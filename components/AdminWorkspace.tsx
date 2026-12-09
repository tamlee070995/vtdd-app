"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import AdminSectionIcon from "./AdminSectionIcon";
import {
  ADMIN_SCREEN_INFO, ADMIN_SECTIONS, adminHref, matchesAdminSearch,
  type AdminIcon, type AdminLocation, type AdminScreen, type AdminSection,
} from "@/lib/admin-navigation";
import styles from "./AdminWorkspace.module.css";

type Destination = {
  label: string;
  detail: string;
  icon: AdminIcon;
  href: string;
  screen?: AdminScreen | "overview";
  keywords?: string;
};

const overview: Destination = { label: "Tổng quan", icon: "overview", href: adminHref("overview"), screen: "overview", detail: "" };
const fee: Destination = {
  label: "Hồ sơ lệch phí", detail: "Tính phí lệch và theo dõi xử lý hồ sơ thu cũ.",
  icon: "prices", href: "/cong-cu-ho-tro/tinh-lech-phi-thu-cu", keywords: "tính phí truy thu đối tác",
};

function shortcuts(section: AdminSection, items: Destination[], pmhSettings: boolean) {
  if (section !== "operations") return items;
  return items.flatMap(item => {
    if (item.screen === "pmh") return [
      { ...item, label: "Duyệt hồ sơ PMH", detail: "Mở danh sách chờ duyệt.", keywords: "chiến giá máy ngoài danh sách" },
      { ...item, label: "Tra phiếu đã xử lý", detail: "Tìm hồ sơ PMH và hậu kiểm.", href: adminHref("pmh", "audit"), keywords: "tra hồ sơ hậu kiểm" },
      { ...item, label: "Tổng quan PMH", detail: "Coi số hồ sơ và tình hình cấp phiếu.", href: adminHref("pmh", "dashboard"), keywords: "báo cáo thống kê" },
      ...(pmhSettings ? [{
        ...item, label: "Kho & cài đặt PMH", detail: "Cập nhật kho mã, đợt chạy, danh sách và cấu hình.", href: adminHref("pmh", "settings"),
        keywords: "kho phiếu pincode thời gian model danh sách AI LINE chặn mã",
      }] : []),
    ];
    if (item.screen === "checkin") return [
      { ...item, label: "Quầy Check-in", detail: "Tra khách và cấp số thứ tự.", href: adminHref("checkin", "desk"), keywords: "số thứ tự quầy" },
      { ...item, label: "Dữ liệu Check-in", detail: "Nhập danh sách, xuất kết quả và coi nhật ký.", href: adminHref("checkin", "data"), keywords: "csv excel nhật ký nhập xuất" },
    ];
    return [item];
  });
}

export default function AdminWorkspace({ location, screens, pmhSettings, feeOnWeb, navigate, children }: {
  location: AdminLocation;
  screens: AdminScreen[];
  pmhSettings: boolean;
  feeOnWeb: boolean;
  navigate: (href: string) => void;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const workspace = useRef<HTMLElement>(null);
  const sections = ADMIN_SECTIONS.map(group => {
    const items: Destination[] = group.screens.filter(screen => screens.includes(screen))
      .map(screen => ({ ...ADMIN_SCREEN_INFO[screen], screen, href: adminHref(screen) }));
    if (group.key === "operations" && feeOnWeb) items.push(fee);
    return { ...group, items, shortcuts: shortcuts(group.key, items, pmhSettings) };
  }).filter(group => group.items.length);
  const activeGroup = sections.find(group => group.items.some(item => item.screen === location.screen));
  const results = query.trim()
    ? [overview, ...sections.flatMap(group => group.shortcuts.map(item => ({ ...item, group: group.label })))]
      .filter(item => matchesAdminSearch(query, [item.label, item.detail, item.keywords, "group" in item ? item.group : ""].join(" ")))
    : null;

  function open(event: MouseEvent<HTMLAnchorElement>, item: Destination) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!item.screen) return;
    event.preventDefault();
    navigate(item.href);
    setMenuOpen(false);
    setQuery("");
    window.scrollTo({ top: 0, behavior: "instant" });
    window.requestAnimationFrame(() => workspace.current?.focus({ preventScroll: true }));
  }

  function menuLink(item: Destination, searchResult = false) {
    const selected = item.screen === location.screen;
    return <a key={item.href} href={item.href} onClick={event => open(event, item)}
      aria-current={!searchResult && selected ? "page" : undefined} className={styles.menuLink}>
      <i><AdminSectionIcon section={item.icon} /></i>
      <span>{item.label}</span>
      {!item.screen && <span className={styles.outbound} aria-hidden="true">↗</span>}
    </a>;
  }

  return <div className={styles.layout}>
    <aside className={styles.rail}>
      <button type="button" className={styles.mobileToggle} aria-expanded={menuOpen} aria-controls="admin-menu"
        onClick={() => setMenuOpen(open => !open)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
        Danh mục quản trị
        <span aria-hidden="true">{menuOpen ? "⌃" : "⌄"}</span>
      </button>
      <nav className={styles.menu} id="admin-menu" aria-label="Danh mục quản trị" data-open={menuOpen}>
        <div className={styles.search}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 4 4" /></svg>
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Tìm chức năng" placeholder="Tìm chức năng…" />
        </div>
        {results ? <div className={styles.results}>
          <p role="status">{results.length ? `${results.length} chức năng tìm thấy` : "Chưa tìm thấy chức năng."}</p>
          {results.map(item => menuLink(item, true))}
        </div> : <>
          {menuLink(overview)}
          {sections.map(group => <section key={group.key} className={styles.menuGroup} aria-labelledby={`admin-menu-${group.key}`}>
            <h2 id={`admin-menu-${group.key}`}>{group.label}</h2>
            {group.items.map(item => menuLink(item))}
          </section>)}
        </>}
      </nav>
    </aside>

    <section ref={workspace} id="admin-workspace" tabIndex={-1} className={styles.workspace} aria-labelledby="admin-workspace-title">
      <header className={styles.workspaceHeader}>
        {activeGroup && <p><a href={overview.href} onClick={event => open(event, overview)}>Tổng quan</a><span aria-hidden="true"> / </span>{activeGroup.label}</p>}
        <h1 id="admin-workspace-title">{location.screen === "overview" ? "Tổng quan quản trị" : ADMIN_SCREEN_INFO[location.screen].label}</h1>
      </header>
      {location.screen === "overview" ? (
        sections.length ? <div className={styles.cards}>
          {sections.map(group => <section key={group.key} data-section={group.key} className={styles.card} aria-labelledby={`admin-card-${group.key}`}>
            <h2 id={`admin-card-${group.key}`}><i><AdminSectionIcon section={group.key} /></i>{group.label}</h2>
            <ul>{group.shortcuts.map(item => <li key={item.href}>
              <a href={item.href} onClick={event => open(event, item)}>
                <span><b>{item.label}</b><small>{item.detail}</small></span><span aria-hidden="true">{item.screen ? "›" : "↗"}</span>
              </a>
            </li>)}</ul>
          </section>)}
        </div> : <p className={styles.empty}>Tài khoản này chưa được cấp chức năng quản trị.</p>
      ) : <div className={styles.module}>{children}</div>}
    </section>
  </div>;
}
