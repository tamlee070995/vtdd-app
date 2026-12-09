"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { PortalAdminAccount, usePortalGroup } from "./PortalShell";
import { useAppNavigation } from "./AppNavigationFeedback";
import UiFeedbackDialog from "./UiFeedbackDialog";
import { feeDesktopNotice, isFeeMobileBrowser } from "@/lib/tradein-fee-device";
import { TRADEIN_GROUP_ID } from "@/lib/portal-navigation";
import { portalText as copy, quickGuides } from "@/lib/portal-strings.vi";
import { parsePinnedLookups, parseRecentLookups, pinnedLookupsSnapshot, reconcilePinnedLookups, recentLookupsSnapshot, subscribeToRecentLookups, togglePinnedLookup, tradeinLookupHref } from "@/lib/portal-recent-lookups";
import type { TradeinData } from "@/lib/tradein-pricing";
import { suggestTradeinProducts } from "@/lib/tradein-search";
import styles from "@/app/page.module.css";

type IconName = "tradein" | "phone" | "used" | "demo" | "tools" | "search" | "printer" | "document" | "checkin";
export type HomeTool = { title: string; desc: string; descShort?: string; audience?: string; isPopular?: boolean; href?: string; status?: string; icon: IconName; external?: boolean; highlighted?: boolean; isNew?: boolean; desktopOnly?: boolean };
export type HomeGroup = { id: string; label: string; shortLabel: string; desc: string; icon: IconName; items: HomeTool[] };

function Icon({ name }: { name: IconName }) {
  const paths = {
    tradein: <use href="/icons/home-navigation-v1.svg#icon-thu-cu-doi-moi" />,
    phone: <use href="/icons/home-navigation-v1.svg#icon-may-moi" />,
    used: <use href="/icons/home-navigation-v1.svg#icon-may-cu" />,
    demo: <use href="/icons/home-navigation-v1.svg#icon-demo" />,
    tools: <use href="/icons/home-navigation-v1.svg#icon-cong-cu" />,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    printer: <><path d="M7 8V3h10v5M7 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-3" /><path d="M7 14h10v7H7zM17 11h1" /></>,
    document: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z" /><path d="M14 2v6h6M8 12h8M8 16h6" /></>,
    checkin: <><path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z" /><path d="m9.5 10 1.7 1.7 3.3-3.4" /></>,
  };
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[-_\s]+/g, " ");
}

type ModelEntry = Pick<TradeinData["oldProducts"][number], "id" | "brand" | "model" | "storage">;
type PriceIndex = { syncedAt: string; models: ModelEntry[]; locked?: boolean };
const priceDateFormat = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" });
const priceDateKey = "ict_price_updated_at";
const priceStaleAfter = 7 * 24 * 60 * 60 * 1000;
const emptySnapshot = () => "";
const subscribeNothing = () => () => {};
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);

type DocHit = { title: string; href: string; snippet: string };
/** Tìm trong nội dung tài liệu đã xuất bản (máy chủ lọc), chờ người dùng ngừng gõ một chút. */
function useDocSearch(query: string) {
  const [result, setResult] = useState<{ query: string; hits: DocHit[] }>({ query: "", hits: [] });
  const trimmed = query.trim();
  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal, cache: "no-store" });
        const payload: { results?: DocHit[] } = await response.json();
        setResult({ query: trimmed, hits: Array.isArray(payload.results) ? payload.results : [] });
      } catch { /* Lỗi mạng: chỉ bỏ qua phần tài liệu. */ }
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [trimmed]);
  return result.query === trimmed ? result.hits : [];
}

function usePriceIndex(enabled: boolean) {
  const [price, setPrice] = useState<PriceIndex>({ syncedAt: "", models: [] });
  const [loading, setLoading] = useState(enabled);
  useEffect(() => {
    if (!enabled) return;
    let request: AbortController | undefined;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setLoading(true);
      try {
        try {
          const savedDate = localStorage.getItem(priceDateKey);
          if (savedDate) setPrice(previous => ({ ...previous, syncedAt: previous.syncedAt || savedDate }));
        } catch { /* Optional browser storage. */ }
        const response = await fetch("/api/tradein", { signal: controller.signal, cache: "no-store" });
        const payload: { success?: boolean; data?: TradeinData; code?: string } = await response.json();
        if (controller.signal.aborted) return;
        if (payload.code === "TRADEIN_LOCKED") {
          setPrice({ syncedAt: "", models: [], locked: true });
        } else if (response.ok && payload.success && payload.data) {
          const { syncedAt, oldProducts } = payload.data;
          setPrice({ syncedAt, models: oldProducts.map(({ id, brand, model, storage }) => ({ id, brand, model, storage })) });
          if (Number.isFinite(Date.parse(syncedAt))) {
            try { localStorage.setItem(priceDateKey, syncedAt); } catch { /* Optional browser storage. */ }
          }
        }
      } catch { /* Search still works for tools. */ }
      finally { if (!controller.signal.aborted) setLoading(false); }
    };
    void load();
    window.addEventListener("online", load);
    return () => { request?.abort(); window.removeEventListener("online", load); };
  }, [enabled]);
  return { price, loading };
}

export default function HomePortal({ groups, adminName }: { groups: HomeGroup[]; adminName?: string }) {
  const { activeId } = usePortalGroup();
  const active = groups.find(group => group.id === activeId) || groups[0];
  const isTradein = active.id === TRADEIN_GROUP_ID;
  const guide = quickGuides[active.id];
  const { cancelPending } = useAppNavigation();
  const [desktopNotice, setDesktopNotice] = useState(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeOption, setActiveOption] = useState(-1);
  const [isMac, setIsMac] = useState(false);
  const [now] = useState(Date.now);
  const search = useRef<HTMLInputElement>(null);
  const searchForm = useRef<HTMLFormElement>(null);
  const listId = useId();
  const { price, loading } = usePriceIndex(groups.some(group => group.id === TRADEIN_GROUP_ID));
  const priceTimestamp = Date.parse(price.syncedAt);
  const recent = parseRecentLookups(useSyncExternalStore(subscribeToRecentLookups, recentLookupsSnapshot, emptySnapshot));
  const pinned = parsePinnedLookups(useSyncExternalStore(subscribeToRecentLookups, pinnedLookupsSnapshot, emptySnapshot));
  useEffect(() => { reconcilePinnedLookups(models); }, [models]);
  const standalone = useSyncExternalStore(subscribeNothing, isStandalone, () => true);
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const searching = terms.length > 0 && searchOpen;
  const matches = (label: string) => {
    const normalized = normalize(label);
    return terms.every(term => normalized.includes(term));
  };
  const toolMatches = terms.length ? groups.flatMap(group => group.items.flatMap(item => item.href &&
    matches(`${item.title} ${item.desc} ${item.audience ?? ""} ${group.label}`) ?
    [{ title: item.title, detail: group.label, href: item.href, external: item.external, desktopOnly: item.desktopOnly }] : [])).slice(0, 5) : [];
  const modelMatches = suggestTradeinProducts(price.models, query, 6).products.map(item =>
    ({ title: item.model, detail: item.storage ? `${item.brand} · ${item.storage}` : item.brand, href: tradeinLookupHref(item), external: false, desktopOnly: false }));
  const docHits = useDocSearch(searchOpen ? query : "");
  const docMatches = docHits.filter(hit => !toolMatches.some(tool => tool.href === hit.href))
    .map(hit => ({ title: hit.title, detail: `${copy.docResult} · ${hit.snippet}`, href: hit.href, external: false, desktopOnly: false }));
  const options = [...toolMatches, ...modelMatches, ...docMatches];
  const selectedIndex = activeOption >= 0 && options.length ? Math.min(activeOption, options.length - 1) : -1;

  function checkDevice(event: MouseEvent) {
    if (!isFeeMobileBrowser()) return;
    event.preventDefault();
    cancelPending();
    setDesktopNotice(true);
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsMac(/Mac/i.test(navigator.platform)));
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "k" || event.defaultPrevented) return;
      event.preventDefault();
      search.current?.focus();
      setSearchOpen(true);
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !searchForm.current?.contains(event.target)) setSearchOpen(false);
    };
    document.addEventListener("keydown", shortcuts);
    document.addEventListener("pointerdown", outside);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", shortcuts);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  useEffect(() => {
    if (searching && selectedIndex >= 0) document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, searching, selectedIndex]);

  return <main className={styles.main}>
    {adminName && <PortalAdminAccount name={adminName} />}
    <div className={styles.content} id="home-tools-panel">
      <header className={styles.contentHeader}>
        <div className={styles.heading}>
          <p className={styles.eyebrow}>{copy.brand}</p>
          <div className={styles.titleRow}>
            <h1>{active.label}</h1>
            {isTradein && <span className={styles.count} data-stale={now - priceTimestamp > priceStaleAfter || undefined} role="status">
              {price.locked ? copy.priceLocked : Number.isFinite(priceTimestamp) ? `${copy.priceDate} ${priceDateFormat.format(priceTimestamp)}` :
                loading ? <><span className={styles.priceSkeleton} aria-hidden="true" />{copy.priceLoading}</> : copy.priceUnavailable}
            </span>}
          </div>
          <p className={styles.groupDescription}>{active.desc}</p>
        </div>
        <form className={styles.search} ref={searchForm} role="search" onSubmit={event => {
          event.preventDefault();
          if (searching && options.length) document.getElementById(`${listId}-${Math.max(selectedIndex, 0)}`)?.click();
        }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}>
          <Icon name="search" />
          <input ref={search} type="search" role="combobox" aria-autocomplete="list" aria-expanded={searching}
            aria-controls={searching ? listId : undefined} aria-activedescendant={searching && selectedIndex >= 0 ? `${listId}-${selectedIndex}` : undefined}
            aria-keyshortcuts="Control+K Meta+K" aria-label={copy.searchLabel} placeholder={copy.search} autoComplete="off"
            value={query} onFocus={() => setSearchOpen(true)} onChange={event => { setQuery(event.target.value); setSearchOpen(true); setActiveOption(-1); }}
            onKeyDown={event => {
              if (event.key === "Escape") { event.preventDefault(); setSearchOpen(false); setActiveOption(-1); }
              if ((event.key === "ArrowDown" || event.key === "ArrowUp") && terms.length) {
                event.preventDefault();
                setSearchOpen(true);
                if (!options.length) return;
                const direction = event.key === "ArrowDown" ? 1 : -1;
                const start = selectedIndex < 0 ? direction === 1 ? -1 : 0 : selectedIndex;
                setActiveOption((start + direction + options.length) % options.length);
              }
            }} />
          {query && <button type="button" aria-label={copy.clearSearch} onClick={() => { setQuery(""); setActiveOption(-1); search.current?.focus(); }}>×</button>}
          <kbd className={styles.shortcut} aria-hidden="true">{isMac ? "⌘K" : "Ctrl K"}</kbd>
          {searching && <div className={styles.searchResults}>
            <ul id={listId} role="listbox" aria-label={copy.searchResults} className={styles.searchList}>
              {options.map((item, index) => {
                const props = { id: `${listId}-${index}`, role: "option", "aria-selected": selectedIndex === index, tabIndex: -1,
                  onMouseDown: (event: MouseEvent) => event.preventDefault(),
                  onClick: (event: MouseEvent) => { if (item.desktopOnly) checkDevice(event); setSearchOpen(false); },
                };
                const detail = <><b>{item.title}</b><small>{item.detail}</small></>;
                return <li key={`${item.href}-${item.title}`} role="presentation">{item.external ?
                  <a {...props} href={item.href} target="_blank" rel="noopener noreferrer">{detail}</a> :
                  <Link {...props} href={item.href} prefetch={false}>{detail}</Link>}</li>;
              })}
            </ul>
            {(!options.length || (loading && !modelMatches.length)) && <p role="status">{loading ? copy.searchLoading : copy.searchNoResults}</p>}
          </div>}
        </form>
      </header>
      <section className={styles.toolGrid} data-single={active.items.length === 1 || undefined}
        data-balanced={active.items.length === 4 || undefined} data-tradein={isTradein || undefined} aria-label={copy.toolsLabel(active.label)}>
        {active.items.map(item => {
          const body = <>
            <span className={styles.toolVisual}><span className={styles.toolIcon}><Icon name={item.icon} /></span>{item.isPopular && <span className={styles.featuredBadge}>{copy.popular}</span>}{item.isNew && <span className={styles.newBadge}>{copy.newBadge}</span>}</span>
            <span className={styles.toolText}>
              <b>{item.title}{item.isNew && <span className={`${styles.newBadge} ${styles.newBadgeMobile}`}>{copy.newBadge}</span>}</b>
              {item.audience && <span className={styles.toolAudience}>{item.audience}</span>}
              {item.href && !item.external && <span className={styles.openingLabel}><i aria-hidden="true" />{copy.opening}</span>}
              {item.descShort ? <><small className={styles.desktopDescription}>{item.desc}</small><small className={styles.mobileDescription}>{item.descShort}</small></> : item.desc && <small>{item.desc}</small>}
              {!item.href && <em>{item.status || copy.updating}</em>}
            </span>
            {item.href && (item.external ?
              <span className={`${styles.openAction} ${styles.externalAction}`} aria-hidden="true"><span className={styles.externalCta}><span className={styles.actionLabel}>{copy.openTool}</span><span>↗</span></span><span className={styles.externalHint}>{copy.openNewTab}</span></span> :
              <span className={styles.openAction} aria-hidden="true">{!isTradein && <span className={styles.actionLabel}>{copy.viewTool}</span>}<i className={styles.arrow}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h15m-6-6 6 6-6 6" /></svg></i></span>)}
          </>;
          const key = item.href ?? item.title;
          if (!item.href) return <div className={styles.toolItemDisabled} key={key}>{body}</div>;
          const onClick = item.desktopOnly ? checkDevice : undefined;
          return item.external ?
            <a className={styles.toolItem} data-highlighted={item.highlighted || undefined} href={item.href} target="_blank" rel="noopener noreferrer" aria-label={`${item.title}${item.audience ? `. ${item.audience}` : ""}. ${copy.openNewTab}`} key={key} onClick={onClick}>{body}</a> :
            <Link className={styles.toolItem} data-featured={item.isPopular || undefined} href={item.href} key={key} onClick={onClick} prefetch={item.desktopOnly ? false : undefined}>{body}</Link>;
        })}
      </section>
      {isTradein && pinned.length > 0 && <section className={styles.pinned} aria-labelledby="pinned-lookups">
        <h2 id="pinned-lookups">{copy.pinned}</h2>
        <ul>{pinned.map(item => <li key={item.id}>
          <Link href={tradeinLookupHref(item)}><span><b>{item.model}</b>{item.storage && <small>{item.storage}</small>}</span></Link>
          <button type="button" aria-label={copy.unpin(item.model)} onClick={() => togglePinnedLookup(item)}>×</button>
        </li>)}</ul>
      </section>}
      {isTradein && recent.length > 0 && <section className={styles.recent} aria-labelledby="recent-lookups">
        <h2 id="recent-lookups">{copy.recent}</h2>
        <ul>{recent.map(item => <li key={item.id}><Link href={tradeinLookupHref(item)}><span><b>{item.model}</b>{item.storage && <small>{item.storage}</small>}</span><span aria-hidden="true">→</span></Link></li>)}</ul>
      </section>}
      {isTradein && !standalone && <Link className={styles.installCard} href="/install-app">
        <span aria-hidden="true"><Icon name="phone" /></span><span><b>{copy.installTitle}</b><small>{copy.installDetail}</small></span><span aria-hidden="true">→</span>
      </Link>}
      {guide && <section className={styles.quickGuide} data-show-mobile={isTradein && !recent.length || undefined} aria-label={copy.guide}>
        <div className={styles.guideHeading}><span><Icon name="document" /></span><div><p>{copy.guide}</p><h2>{guide.title}</h2></div></div>
        <ol className={styles.guideSteps}>{guide.steps.map((step, index) => <li key={step.title}><span className={styles.guideNumber}>{index + 1}</span><div><h3>{step.title}</h3><p>{step.desc}</p></div></li>)}</ol>
      </section>}
    </div>
    {desktopNotice && <UiFeedbackDialog title={copy.desktopNotice} tone="error" onDismiss={() => setDesktopNotice(false)}>{feeDesktopNotice}</UiFeedbackDialog>}
  </main>;
}
