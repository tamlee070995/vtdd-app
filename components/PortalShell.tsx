"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PORTAL_GROUPS, SUPPORT_TOOLS_GROUP, SUPPORT_TOOLS_PATH, portalGroupForPath } from "@/lib/portal-navigation";
import { useAppNavigation } from "./AppNavigationFeedback";
import PageSkeleton from "./PageSkeleton";
import styles from "@/app/page.module.css";
import AdminProfileButton from "./AdminProfileButton";
import { portalText as copy } from "@/lib/portal-strings.vi";

const PortalContext = createContext<{ activeId: string; accountSlot: HTMLElement | null }>({ activeId: PORTAL_GROUPS[0].id, accountSlot: null });
export const usePortalGroup = () => useContext(PortalContext);

export function PortalAdminAccount({ name }: { name: string }) {
  const { accountSlot } = usePortalGroup();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  return accountSlot && createPortal(<div ref={container} className={styles.account}>
    <button type="button" ref={trigger} className={styles.mobileAdmin} aria-label={copy.adminAccount} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" /></svg>
    </button>
    <div id={id} className={styles.accountPanel} hidden={!open}>
      <strong>{name}</strong>
      <Link href="/admin">{copy.admin}</Link>
      <AdminProfileButton passwordAction={{ label: copy.changePassword, onOpen: () => { trigger.current?.focus(); setOpen(false); } }} />
      <a href="/api/auth/admin-logout">{copy.logout}</a>
    </div>
  </div>, accountSlot);
}

function NavIcon({ name }: { name: string }) {
  const symbols: Record<string, string> = { tradein: "thu-cu-doi-moi", phone: "may-moi", used: "may-cu", demo: "demo", tools: "cong-cu" };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><use href={`/icons/home-navigation-v1.svg#icon-${symbols[name]}`} /></svg>;
}

export default function PortalShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [homeGroup, setHomeGroup] = useState<string>(PORTAL_GROUPS[0].id);
  const [accountSlot, setAccountSlot] = useState<HTMLDivElement | null>(null);
  const { loading } = useAppNavigation();
  const publicPage = pathname === "/" || Boolean(portalGroupForPath(pathname));
  const activeId = pathname === "/" ? homeGroup : portalGroupForPath(pathname) || homeGroup;
  useEffect(() => {
    const restore = () => {
      const id = location.hash.slice(1);
      if (pathname === "/" && id === SUPPORT_TOOLS_GROUP.id) {
        router.replace(SUPPORT_TOOLS_PATH);
        return;
      }
      setHomeGroup(PORTAL_GROUPS.some(group => group.id === id) ? id : PORTAL_GROUPS[0].id);
    };
    restore();
    window.addEventListener("hashchange", restore);
    window.addEventListener("popstate", restore);
    return () => { window.removeEventListener("hashchange", restore); window.removeEventListener("popstate", restore); };
  }, [pathname, router]);

  if (!publicPage) return children;
  return <PortalContext.Provider value={{ activeId, accountSlot }}><div className={styles.page} data-portal-shell>
    <a className={styles.skipLink} href="#noi-dung" data-portal-chrome>{copy.skip}</a>
    <aside className={styles.sidebar} data-portal-chrome>
      <header className={styles.brandRow} data-ui-header>
        <Link className={styles.brand} href="/" aria-label={copy.homeLabel}><Image src="/brand/vtdd-logo-header-v3.webp" width={52} height={52} alt="" unoptimized priority /><span><strong><span>Viễn Thông</span> <span>Di Động</span></strong></span></Link>
        <div className={styles.accountSlot} ref={setAccountSlot} />
        <Link className={styles.mobileAdminLink} href="/admin" aria-label={copy.adminAccount} title={copy.admin}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" /></svg></Link>
      </header>
      <nav className={styles.navigation} data-ui-bottom-nav aria-label={copy.navigation}>
        <div className={styles.navHeading}>{copy.navigation}</div>
        <div className={styles.tabs}>{PORTAL_GROUPS.map(group => <Link key={group.id} className={styles.tab} href={group.id === SUPPORT_TOOLS_GROUP.id ? SUPPORT_TOOLS_PATH : `/#${group.id}`} aria-current={activeId === group.id ? "page" : undefined} onClick={event => {
          if (group.id === SUPPORT_TOOLS_GROUP.id || pathname !== "/" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          setHomeGroup(group.id);
          history.replaceState(history.state, "", `#${group.id}`);
          window.scrollTo({ top: 0, behavior: "instant" });
        }}><span className={styles.navIcon}><NavIcon name={group.icon} /></span><span className={styles.desktopLabel}>{group.label}</span><span className={styles.mobileLabel}>{group.shortLabel}</span></Link>)}</div>
      </nav>
      <div className={styles.sidebarFooter}><p>{copy.policyLabel}</p><Link className={styles.adminButton} href="/admin" target="_blank" rel="noopener" aria-label={copy.adminLogin} title={copy.admin}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" /></svg></Link></div>
    </aside>
    <div className={styles.portalBody} id="noi-dung" tabIndex={-1} aria-busy={loading}>
      <div className={styles.routeContent} style={loading ? { visibility: "hidden" } : undefined} inert={loading || undefined}>{children}</div>
      {loading && <div className={styles.routeSkeleton}><PageSkeleton /></div>}
    </div>
  </div></PortalContext.Provider>;
}
