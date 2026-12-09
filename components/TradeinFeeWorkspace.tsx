"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import PasswordInput from "./PasswordInput";
import { clientErrorMessage, requestJson, RequestJsonError } from "@/lib/client-request";
import { roundTradeinFee } from "@/lib/tradein-fee-calculator";
import {
  feeCaseListTime, feeCasePeriod, feeCasePeriodOptions, feeCaseSaleMonth, feeDecisionLabels, feeRoleLabels, feeSourceStatusLabels, feeStatusLabels,
  type FeeAction, type FeeActor, type FeeCase, type FeeCaseView, type FeeDecision, type FeeStatus,
} from "@/lib/tradein-fee-workflow";
import type { TradeinFeePreviewTransaction } from "@/lib/tradein-fee-preview";
import type { FeePeriod } from "@/lib/tradein-fee-system";
import TradeinFeePreview, { type FeeDraft, type FeeSample } from "./TradeinFeePreview";
import TradeinFeeNote from "./TradeinFeeNote";
import TradeinFeeCaseMoney from "./TradeinFeeCaseMoney";
import TradeinFeeRecoveryForm from "./TradeinFeeRecoveryForm";
import TradeinFeePrices from "./TradeinFeePrices";
import TradeinFeeAdmin, { feeAdminTabs, type FeeAdminTab } from "./TradeinFeeAdmin";
import TradeinFeeOperations from "./TradeinFeeOperations";
import TradeinFeeQuality from "./TradeinFeeQuality";
import { feeAllows, isFeeCategory, isFeeCategoryRole, type FeePermission } from "@/lib/tradein-fee-permissions";
import type { AdminIcon } from "@/lib/admin-navigation";
import AdminSectionIcon from "./AdminSectionIcon";
import AuthLayout, { AuthArrow } from "./AuthLayout";
import authStyles from "./Auth.module.css";
import styles from "./TradeinFeePreview.module.css";

const endpoint = "/api/tradein-fee/preview";
const post = <T extends { success: boolean }>(body: object, tab?:string, keepalive=false) => requestJson<T>(endpoint, {
  method: "POST", headers: { "Content-Type": "application/json", ...(tab?{"X-Fee-Case-Tab":tab}:{}) },
  body: JSON.stringify(body),keepalive,
});
const reloadExpiredSession=(error:unknown)=>{
  if(error instanceof RequestJsonError&&error.code==="FEE_SESSION_ENDED")window.location.reload();
};
const clock = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
const groupedDong = new Intl.NumberFormat("vi-VN", { useGrouping: "always", maximumFractionDigits: 0 });
const percentLabel = (value: number) => value.toLocaleString("vi-VN") + "%";
const date = (value: string) => value.split("-").reverse().join("/");
const confirmTitles = {return:"Xác nhận xuất trả",shortage:"Xác nhận xuất thiếu hụt",risk:"Xác nhận chuyển rủi ro",delete:"Xác nhận xóa"} as const;
const caseStatus = (item: FeeCase) => item.status==="data"?feeStatusLabels.data:item.status==="category"&&item.categoryRoute
  ? item.categoryRoute==="unassigned"?"Chờ phân nhóm Ngành hàng":`Chờ ${feeRoleLabels[item.categoryRoute]}`
  : item.gas?.revision === item.revision
  ? feeSourceStatusLabels[item.gas.status] || feeStatusLabels[item.status] : feeStatusLabels[item.status];
const gradeLabel = (value:string) => value.trim().replace(/^loại\s*/i,"");
const partnerName = (item: FeeCase) => item.gas?.partnerName || item.partner || "Chưa có đối tác";
const PAGE_SIZE = 25;
type Snapshot = { capturedAt: string; periods: string[] } | null;
const workTitles = { ...feeRoleLabels, partner:"Việc của Đối tác" };
type WorkspaceTab="overview"|"new"|"cases"|"drafts"|"export"|"quality"|"prices"|"price-rules"|"bulk"|"presupport"|"activity"|"unmapped"|"batch"|"sources"|"bonus"|"password"|FeeAdminTab;
type MenuItem = [tab: WorkspaceTab, label: string, permission: FeePermission];
type MenuGroup = { id: string; label: string; icon: AdminIcon; items: MenuItem[] };
const menuGroups: MenuGroup[] = [
  {id:"work",label:"Vận hành",icon:"pmh",items:[
    ["overview","Tổng quan","DASHBOARD.VIEW"],["new","Lập hồ sơ","CASE.CREATE"],
    ["cases","Hồ sơ","DASHBOARD.VIEW"],["drafts","Hồ sơ nháp","CASE.DRAFTS"],
    ["bulk","Nhập hồ sơ hàng loạt","CASE.CREATE.BULK"],["presupport","Hỗ trợ trước","CASE.PRESUPPORT"],
    ["batch","Xử lý hàng loạt","CASE.PARTNER.DECIDE"],["activity","Việc cần làm & thông báo","ACTIVITY.VIEW"],
    ["bonus","Thưởng nóng","HOTBONUS.VIEW"],
  ]},
  {id:"reports",label:"Báo cáo",icon:"content",items:[["export","Đối soát","EXPORT.VIEW"],["quality","Lệch loại theo siêu thị và nhân viên","QUALITY.VIEW"]]},
  {id:"prices",label:"Dữ liệu & giá",icon:"prices",items:[
    ["prices","Bảng giá & phiên bản","SOURCES.VIEW"],["sources","Nguồn giao dịch","SOURCES.VIEW"],
    ["price-rules","Mã CT & ghép model","RULES.VIEW"],["unmapped","Model chưa ghép","UNMAPPED.VIEW"],
  ]},
  {id:"admin",label:"Quản trị hệ thống",icon:"system",items:[
    ["security",feeAdminTabs.security,"SECURITY.VIEW"],["line",feeAdminTabs.line,"LINE.VIEW"],
    ["settings",feeAdminTabs.settings,"CONFIG.VIEW"],["period",feeAdminTabs.period,"CONFIG.VIEW"],
    ["health",feeAdminTabs.health,"HEALTH.VIEW"],
  ]},
  {id:"account",label:"Tài khoản",icon:"accounts",items:[["password","Đổi mật khẩu","ACCOUNT.PASSWORD"]]},
];
const menuReloads=new Set<WorkspaceTab>(["overview","cases","drafts","batch","export"]);
const isAdminTab = (value: WorkspaceTab): value is FeeAdminTab => Object.hasOwn(feeAdminTabs,value);

export default function TradeinFeeWorkspace({ actor, initialCases, initialUnread, initialNow, initialPeriods, initialResponseHours, samples, snapshot, live }: {
  actor: FeeActor | null; initialCases: FeeCase[]; initialUnread:number; initialNow:number; initialPeriods:FeePeriod[]; initialResponseHours:number; samples: FeeSample[]; snapshot: Snapshot; live: boolean;
}) {
  if (!actor) return <FeeLogin live={live} />;
  return <main className={styles.page}>
    <FeeWorkbench actor={actor} live={live} initialCases={initialCases} initialUnread={initialUnread} initialNow={initialNow} initialPeriods={initialPeriods} initialResponseHours={initialResponseHours} samples={samples} snapshot={snapshot}/>
  </main>;
}

function FeeLogin({ live }: { live: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const form = new FormData(event.currentTarget);
    locked.current = true;
    setBusy(true); setError("");
    try {
      await post({ action: "login", username: form.get("username"), password: form.get("password") });
      window.location.reload();
    } catch (cause) {
      setError(clientErrorMessage(cause));
      locked.current = false; setBusy(false);
    }
  }
  return <AuthLayout theme="tool" headingId="fee-login-title" title="Đăng nhập công cụ"
    heroTitle={["Tính lệch phí", "thu cũ đổi mới"]} description="Quyền và phạm vi hồ sơ được cấp theo tài khoản.">
    {!live && <p className={authStyles.warning}>Bản thử</p>}
    <form method="post" onSubmit={login}>
      <div className={authStyles.field}>
        <label htmlFor="fee-login-user">Mã nhân viên hoặc tên đăng nhập</label>
        <input id="fee-login-user" name="username" placeholder=" " autoComplete="username" autoCapitalize="none" maxLength={80} required disabled={busy}/>
      </div>
      <div className={authStyles.field}>
        <label htmlFor="fee-login-password">Mật khẩu</label>
        <PasswordInput id="fee-login-password" name="password" placeholder=" " autoComplete="current-password" maxLength={128} required disabled={busy}/>
      </div>
      {error && <p className={authStyles.error} role="alert">{error}</p>}
      <button className={authStyles.submit} type="submit" disabled={busy} aria-busy={busy}>
        {busy ? "Đang xác thực…" : "Đăng nhập"} {busy ? <span className={authStyles.spinner} aria-hidden="true" /> : <AuthArrow />}
      </button>
    </form>
    <div className={authStyles.links}><Link href="/cong-cu-ho-tro"><span aria-hidden="true">←</span> Công cụ hỗ trợ</Link></div>
  </AuthLayout>;
}

function FeeWorkbench({ actor, live, initialCases, initialUnread, initialNow, initialPeriods, initialResponseHours, samples, snapshot }: {
  actor: FeeActor; live: boolean; initialCases: FeeCase[]; initialUnread:number; initialNow:number; initialPeriods:FeePeriod[]; initialResponseHours:number; samples: FeeSample[]; snapshot: Snapshot;
}) {
  const visibleMenu=menuGroups.map(group=>({...group,items:group.items.filter(([value,,permission])=>
    feeAllows(actor,permission)&&(!(value==="presupport"||value==="batch")||actor.role==="partner")&&
    (group.id!=="admin"||feeAllows(actor,"CONFIG.VIEW")))})).filter(group=>group.items.length);
  const [tab, setTab] = useState<WorkspaceTab>(()=>{
    const first=actor.mustChangePassword?"password":snapshot?"overview":actor.role==="pbh"?"new":"cases";
    return visibleMenu.some(group=>group.items.some(([value])=>value===first))?first:visibleMenu[0]?.items[0][0]??"password";
  });
  const [menuOpen,setMenuOpen]=useState<Record<string,boolean>>(()=>Object.fromEntries(
    visibleMenu.map(group=>[group.id,group.items.some(([value])=>value===tab)])));
  const [cases, setCases] = useState(initialCases);
  const [selected, setSelected] = useState<FeeCaseView | null>(null);
  const [ruleSeed,setRuleSeed]=useState<string>();
  const [draft, setDraft] = useState<FeeDraft | null>(null);
  const [editLock,setEditLock]=useState<{by?:string}|null>(null);
  const [status, setStatus] = useState<FeeStatus | "">("");
  const [query, setQuery] = useState("");
  const [casePeriod, setCasePeriod] = useState("");
  const [partnerCode, setPartnerCode] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [period, setPeriod] = useState("");
  const [exportYear,setExportYear]=useState("");
  const [exportStatus,setExportStatus]=useState("done");
  const [exportPartner,setExportPartner]=useState("");
  const [maintenance,setMaintenance]=useState("");
  const [unread,setUnread]=useState(initialUnread);
  const [now,setNow]=useState(initialNow);
  const [availablePeriods,setAvailablePeriods]=useState(initialPeriods);
  const [responseHours,setResponseHours]=useState(initialResponseHours);
  const filterPeriods=feeCasePeriodOptions(availablePeriods);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const requestLock = useRef(false);
  const [caseTab,setCaseTab]=useState(()=>crypto.randomUUID());
  const caseId=selected?.id??draft?.item.id;
  const selectedRef=useRef(selected);
  useEffect(()=>{selectedRef.current=selected;},[selected]);
  const eventKey = useRef({ signature: "", key: "" });
  const canCreate = feeAllows(actor,"CASE.CREATE");
  const allowed=(permission:Parameters<typeof feeAllows>[1])=>feeAllows(actor,permission);
  const canSeeNotices=feeAllows(actor,"ACTIVITY.VIEW");
  useEffect(()=>{
    const timer=window.setInterval(()=>{
      if(document.hidden)return;
      setNow(Date.now());
      if(canSeeNotices)void requestJson<{success:boolean;unread:number}>(endpoint+"?op=notice-count")
        .then(data=>setUnread(data.unread)).catch(reloadExpiredSession);
    },60_000);
    return ()=>window.clearInterval(timer);
  },[canSeeNotices]);
  useEffect(()=>{
    let last=0;
    const activity=(event:Event)=>{
      if(!event.isTrusted||document.hidden||Date.now()-last<30_000)return;
      last=Date.now();
      void post({action:"session-activity"}).catch(reloadExpiredSession);
    };
    const events=["pointerdown","keydown","wheel"];
    for(const event of events)window.addEventListener(event,activity,{passive:true});
    return ()=>{for(const event of events)window.removeEventListener(event,activity);};
  },[]);
  useEffect(()=>{
    if(!caseId)return;
    let stopped=false,closing=false;
    let pending:Promise<void>|undefined;
    const release=()=>{void post({action:"case-lease",id:caseId,release:true},caseTab,true).catch(()=>undefined);};
    const check=()=>{
      if(stopped||closing||pending||requestLock.current)return;
      pending=(async()=>{
        try{
          const {lease}=await post<{success:boolean;lease:{held:boolean;lockedBy?:string;revision:number}}>({action:"case-lease",id:caseId},caseTab);
          if(stopped||closing||requestLock.current)return;
          const item=selectedRef.current;
          if(item?.id===caseId&&(lease.held!==item.leaseHeld||lease.lockedBy!==item.lockedBy||lease.revision!==item.revision)){
            const data=await requestJson<{success:boolean;case:FeeCaseView}>(`${endpoint}?op=case&id=${encodeURIComponent(caseId)}`,{headers:{"X-Fee-Case-Tab":caseTab}});
            if(!stopped&&!closing&&!requestLock.current)setSelected(current=>current?.id===caseId&&current.revision<=data.case.revision?data.case:current);
          }else if(!item)setEditLock(lease.held?null:{by:lease.lockedBy});
        }catch(error){reloadExpiredSession(error);}
        finally{pending=undefined;if(stopped||closing)release();}
      })();
    };
    const pageHide=()=>{closing=true;release();};
    const pageShow=()=>{closing=false;check();};
    const timer=window.setInterval(check,8_000);
    window.addEventListener("pagehide",pageHide);
    window.addEventListener("pageshow",pageShow);
    return ()=>{
      stopped=true;
      window.clearInterval(timer);
      window.removeEventListener("pagehide",pageHide);
      window.removeEventListener("pageshow",pageShow);
      release();
    };
  },[caseId,caseTab]);

  async function refreshStatus() {
    const settings=await requestJson<{success:boolean;periods:FeePeriod[];responseHours:number;config:{maintenance:boolean;message:string};notices:{read:boolean}[]}>(endpoint+"?op=operations");
    setAvailablePeriods(settings.periods);
    setResponseHours(settings.responseHours);
    setCasePeriod(current=>settings.periods.some(period=>period.month===current&&period.open)?current:"");
    setMaintenance(settings.config.maintenance?(settings.config.message||"Công cụ đang bảo trì."):"");
    setUnread(settings.notices.filter(item=>!item.read).length);
  }

  function selectTab(value: WorkspaceTab) {
    setTab(value);
    const group=visibleMenu.find(group=>group.items.some(([item])=>item===value));
    if(group)setMenuOpen(previous=>previous[group.id]?previous:{...previous,[group.id]:true});
  }

  function changeTab(value: WorkspaceTab) {
    selectTab(value); setSelected(null); setDraft(null); setError(""); setMessage(""); setPageIndex(0);setRuleSeed(undefined);
  }

  async function operate(run: () => Promise<void>) {
    if (requestLock.current) return;
    requestLock.current = true;
    setBusy(true); setError(""); setMessage("");
    try { await run(); }
    catch(cause) { setError(clientErrorMessage(cause)); }
    finally { requestLock.current = false; setBusy(false); }
  }

  async function refresh() {
    const data = await requestJson<{ success: boolean; cases: FeeCase[] }>(endpoint+"?op=list");
    setCases(data.cases);
    await refreshStatus();
  }

  function show(item: FeeCaseView) {
    setSelected(item); setDraft(null); selectTab("cases");
    setCases(previous => item.status==="deleted"?previous.filter(row=>row.id!==item.id):
      previous.some(row=>row.id===item.id)?previous.map(row=>row.id===item.id?item:row):[item,...previous]);
  }

  function open(id: string) {
    void operate(async () => {
      const tab=caseId===id?caseTab:crypto.randomUUID();
      const data = await post<{success:boolean;case:FeeCaseView}>({action:"case-lease",id,view:true},tab);
      setCaseTab(tab);
      show(data.case);
    });
  }

  async function edit(item: FeeCaseView) {
    const data = await post<{success: boolean; transaction: TradeinFeePreviewTransaction}>({ action: "lookup", imei: item.imei,caseId:item.id,allowPending:true },caseTab);
    setEditLock(null);setDraft({ item, transaction: data.transaction }); selectTab("new"); setSelected(null);
  }

  function transition(event: FeeAction, note: string, decision?: FeeDecision, supportMode?: "amount" | "percent", value?: number,currentPassword?:string) {
    if (!selected) return;
    const change = { action: "transition", event, id: selected.id, revision: selected.revision, note, decision, supportMode, value };
    const signature = JSON.stringify(change);
    if (eventKey.current.signature !== signature) eventKey.current = { signature, key: crypto.randomUUID() };
    void operate(async () => {
      const data = await post<{success: boolean; case: FeeCaseView}>({ ...change, operation: eventKey.current.key,currentPassword },caseTab);
      show(data.case);
      if(event!=="recalculate"||data.case.calculation)setMessage("Đã ghi nhận thao tác.");
    });
  }

  const needle = query.trim().toLocaleLowerCase("vi");
  const filtered = cases.filter(item => (!status || item.status === status) &&
    (tab==="drafts"?item.status==="draft":item.status!=="deleted") &&
    (!casePeriod || feeCasePeriod(item) === casePeriod) &&
    (!partnerCode || item.partner === partnerCode) &&
    (!needle || `${item.title} ${item.gas?item.id:`LT-${item.number}`} ${item.oldImei??""} ${item.imei} ${item.oldModel} ${item.partner} ${partnerName(item)} ${item.note}`.toLocaleLowerCase("vi").includes(needle)));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const index = Math.min(pageIndex, pages - 1);
  const currentPage = filtered.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE);
  const nextQueue=selected&&new Set(cases.filter(row=>row.id!==selected.id&&
    (!casePeriod||feeCasePeriod(row)===casePeriod)&&(!partnerCode||row.partner===partnerCode)&&
    (!feeCasePeriod(row)||!availablePeriods.some(period=>period.month===feeCasePeriod(row)&&!period.open))&&(
    actor.role==="partner"?row.status==="partner":
    isFeeCategory(actor.role)?row.status==="category":
    !["draft","done","deleted"].includes(row.status)
  )).map(row=>row.id));
  const selectedIndex=selected?cases.findIndex(row=>row.id===selected.id):-1;
  const nextCase=nextQueue&&[...cases.slice(selectedIndex+1),...cases.slice(0,Math.max(0,selectedIndex))].find(row=>nextQueue.has(row.id));
  // Ưu tiên tên đối tác đã có ở bất kỳ hồ sơ nào, để hồ sơ thiếu tên không chỉ hiện mã số.
  const partnerLabels = new Map<string,string>();
  for (const row of cases) if (row.partner && (!partnerLabels.has(row.partner) || row.gas?.partnerName)) partnerLabels.set(row.partner, partnerName(row));
  const partners = [...partnerLabels];
  const queueNames: FeeStatus[] = actor.role === "partner" ? ["partner", "done"] : ["data","category", "supplement", "partner", "pbh", "done"];
  function openQueue(value: FeeStatus) {
    setStatus(value); setQuery(""); setCasePeriod(""); setPartnerCode(""); changeTab("cases"); void operate(refresh);
  }
  function openMenuItem(value: WorkspaceTab) {
    const reload=menuReloads.has(value);
    if(value==="cases"||value==="drafts"){setStatus("");setCasePeriod("");setQuery("");}
    if(tab!==value||selected||reload)changeTab(value);
    if(reload)void operate(refresh);
  }
  return <>
    <header className={`${styles.header} ${styles.workHeader}`}>
      <div className={styles.workTitle}>
        <Link href="/cong-cu-ho-tro">‹ Công cụ hỗ trợ</Link>
        <h1>Tính lệch phí thu cũ đổi mới</h1>
        {!live && <p className={styles.notice}><strong>Bản thử</strong>{snapshot ? ` · Bản sao dữ liệu ngày ${clock.format(new Date(snapshot.capturedAt))}` : ""}</p>}
      </div>
      <section className={styles.workbar} aria-label="Tài khoản">
      <div><strong>{actor.name}</strong><small>{feeRoleLabels[actor.role]}{actor.partner ? ` · ${actor.partnerName||actor.partner}` : ""}</small></div>
      <button className={styles.secondary} disabled={busy} onClick={()=>void operate(async()=>{
        if(caseId)await post({action:"case-lease",id:caseId,release:true},caseTab).catch(()=>undefined);
        await post({action:"logout"});window.location.reload();
      })}>Đăng xuất</button>
      </section>
    </header>
    <div className={styles.workbench}>
    <nav className={styles.tabs} aria-label="Chức năng tính lệch phí">
      {visibleMenu.map(group=><div key={group.id} className={styles.menuGroup} data-current={group.items.some(([value])=>value===tab)}>
        <button type="button" className={styles.menuHeading} aria-expanded={Boolean(menuOpen[group.id])} aria-controls={`fee-menu-${group.id}`}
          onClick={()=>setMenuOpen(previous=>({...previous,[group.id]:!previous[group.id]}))}>
          <span className={styles.menuIcon}><AdminSectionIcon section={group.icon}/></span>
          <span className={styles.menuLabel}>{group.label}</span>
          <span className={styles.menuCount}>{group.items.length} mục</span>
          <span className={styles.menuChevron} aria-hidden="true"/>
        </button>
        <ul id={`fee-menu-${group.id}`} className={styles.menuItems} hidden={!menuOpen[group.id]}>
          {group.items.map(([value,label])=><li key={value}>
            <button type="button" className={styles.menuItem} disabled={busy} aria-current={tab===value?"page":undefined}
              onClick={()=>openMenuItem(value)}>{label}
              {value==="activity"&&unread>0&&<span className={styles.menuUnread} aria-label={`${unread} thông báo chưa đọc`}>{unread>99?"99+":unread}</span>}
            </button>
          </li>)}
        </ul>
      </div>)}
    </nav>
    <div className={styles.workBody}>
    {error && <div className={styles.error} role="alert">{error}</div>}
    {actor.mustChangePassword&&<p className={styles.mapping}>Xin đổi mật khẩu trước khi dùng công cụ.</p>}
    {maintenance&&<p className={styles.maintenanceNotice} role="status"><span aria-hidden="true">!</span>{maintenance}</p>}
    {message && <p className={styles.mapping} role="status">{message}</p>}
    {(tab==="prices"&&allowed("SOURCES.VIEW")||tab==="price-rules"&&allowed("RULES.VIEW"))&&
      <TradeinFeePrices key={tab} mode={tab==="prices"?"books":"rules"} actor={actor} seedCaseId={ruleSeed}
        onModelQueue={allowed("UNMAPPED.VIEW")?()=>changeTab("unmapped"):undefined}/>}
    {isAdminTab(tab)&&visibleMenu.some(group=>group.id==="admin"&&group.items.some(([value])=>value===tab))&&
      <TradeinFeeAdmin key={tab} actor={actor} onOpen={open} tab={tab} onConfigSaved={data=>{
        setAvailablePeriods(data.periods);setResponseHours(data.settings.partnerSlaHours);
      }}/>}
    {(tab==="bulk"||tab==="presupport"||tab==="batch"||tab==="activity"||tab==="unmapped"||tab==="bonus"||tab==="sources"||tab==="password")&&
      <TradeinFeeOperations key={tab} mode={tab} actor={actor} cases={cases} onOpen={open} onRefresh={()=>void operate(refresh)} onUnread={setUnread}/>}
    {tab==="overview" && allowed("DASHBOARD.VIEW") && <section className={styles.panel}>
      <div className={styles.sectionHead}><div><h2>{workTitles[actor.role]}</h2><p>{cases.length} hồ sơ trong phạm vi của bạn</p></div>
        {canCreate && <button className={styles.primary} onClick={()=>changeTab("new")}>Tra IMEI / Sê ri</button>}
      </div>
      <div className={styles.queues} style={{"--queue-count":queueNames.length} as CSSProperties}>
        {queueNames.map(value=>{
          const count=cases.filter(item=>item.status===value).length;
          return <button className={styles.queue} type="button" key={value} onClick={()=>openQueue(value)}
            data-done={value==="done"||undefined} data-empty={count===0||undefined}>
            <span>{feeStatusLabels[value]}</span><strong>{count}</strong>
          </button>;
        })}
      </div>
    </section>}
    {tab==="new" && (canCreate||draft) && <>
      {draft&&editLock&&<CaseReadOnlyNotice by={editLock.by}/>}
      <fieldset className={styles.caseEditFields} disabled={Boolean(draft&&editLock)}><TradeinFeePreview key={draft?.item.id ?? "new"} draft={draft} samples={samples} caseTab={caseTab} onSaved={item=>{
      show(item); setMessage(item.status==="supplement"?"Đã lưu nội dung bổ túc.":item.status==="draft"?"Đã lưu hồ sơ nháp.":"Đã cập nhật hồ sơ.");
    }}/></fieldset></>}
    {(tab==="cases"||tab==="drafts") && !selected && <section className={styles.panel}>
      <div className={styles.sectionHead}><div><h2>{tab==="drafts"?"Hồ sơ nháp":"Danh sách hồ sơ"}</h2><p>{filtered.length} hồ sơ</p></div></div>
      <div className={`${styles.fields} ${styles.filters}`}>
        <label>Tìm hồ sơ<input type="search" placeholder="Mã hồ sơ, IMEI, tên máy…" value={query} onChange={event=>{setQuery(event.target.value);setPageIndex(0);}}/></label>
        <label>Tình trạng<select value={status} onChange={event=>{setStatus(event.target.value as typeof status);setPageIndex(0);}}>
          <option value="">Mọi tình trạng</option>
          {Object.entries(feeStatusLabels).filter(([value])=>value!=="deleted"&&(actor.role==="pbh" || (actor.role==="partner" ? ["partner","done"].includes(value) : value!=="draft")))
            .map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        {(snapshot||availablePeriods.length>0) && <label>Kỳ xử lý<select value={casePeriod} onChange={event=>{setCasePeriod(event.target.value);setPageIndex(0);}}>
          {filterPeriods.map(value=><option key={value} value={value}>{date(value)}</option>)}
          <option value="">Mọi kỳ</option>
        </select></label>}
        {snapshot && actor.role!=="partner" && <label>Đối tác<select value={partnerCode} onChange={event=>{setPartnerCode(event.target.value);setPageIndex(0);}}>
          <option value="">Mọi đối tác</option>
          {partners.map(([code, name])=><option key={code} value={code}>{name}</option>)}
        </select></label>}
      </div>
      {currentPage.length>0 ? <div className={styles.tableWrap}><table className={styles.caseTable}>
        <thead><tr><th scope="col">Thời gian</th><th scope="col">Tên hồ sơ / IMEI</th><th scope="col">Lệch loại</th>
          <th scope="col">Ghi chú PBH</th><th scope="col">Phí lệch</th><th scope="col">Tình trạng</th></tr></thead>
        <tbody>{currentPage.map(item=>{
          const timing=feeCaseListTime(item,now,responseHours);
          const oldGrade=gradeLabel(item.oldGrade), actualGrade=gradeLabel(item.grade);
          return <tr key={item.id} data-partner={item.partner} data-late={timing?.late??false}>
            <td className={styles.caseTime}>{timing?<>
              <time dateTime={timing.startedAt}>{clock.format(Date.parse(timing.startedAt))}</time><small>{timing.hours} giờ</small>
            </>:"—"}</td>
            <td className={styles.caseName}><button type="button" className={styles.caseLink} disabled={busy} onClick={()=>open(item.id)}>{item.title}</button><small>{item.oldImei||item.imei}</small></td>
            <td className={styles.caseGrade}>{oldGrade&&actualGrade?<span>Loại {oldGrade} → {actualGrade}</span>:"—"}</td>
            <td className={styles.noteCell}><TradeinFeeNote note={item.note||"—"}/></td>
            <td className={styles.caseFee}>{item.calculation ? money.format(item.calculation.amount) : "Chờ dữ liệu"}</td>
            <td><span className={styles.state} data-state={item.status}>{caseStatus(item)}</span>
              {item.status==="data"&&<small>{item.calculationIssue||"Xin coi lại giao dịch và mã đối tác."}</small>}</td>
          </tr>;
        })}</tbody>
      </table></div> : <p>Chưa có hồ sơ phù hợp.</p>}
      {pages>1 && <div className={styles.pagination}>
        <button type="button" className={styles.secondary} disabled={index===0} onClick={()=>setPageIndex(index-1)}>‹ Trang trước</button>
        <span>Trang {index+1}/{pages}</span>
        <button type="button" className={styles.secondary} disabled={index===pages-1} onClick={()=>setPageIndex(index+1)}>Trang sau ›</button>
      </div>}
    </section>}
    {tab==="cases" && selected && <FeeCaseDetail key={selected.id+":"+selected.revision+":"+selected.leaseHeld} item={selected} busy={busy} actor={actor}
      partnerLabel={selected.partner?partnerLabels.get(selected.partner):undefined}
      periods={selected.status==="done"?availablePeriods.map(item=>item.month):filterPeriods}
      onBack={()=>{changeTab("cases");void operate(refresh);}}
      onEdit={()=>void operate(()=>edit(selected))}
      onReload={()=>open(selected.id)} onNext={nextCase?()=>open(nextCase.id):undefined} onTransition={transition}
      onMissingRule={selected.leaseHeld&&allowed("RULES.VIEW")&&allowed("RULES.PROGRAM")?()=>{changeTab("price-rules");setRuleSeed(selected.id);}:undefined}
      onDetail={values=>void operate(async()=>{const result=await post<{success:boolean;case:FeeCaseView}>({id:selected.id,revision:selected.revision,...values},caseTab);
        show(result.case);setMessage("Đã cập nhật hồ sơ.");})}/>}
    {tab==="quality"&&allowed("QUALITY.VIEW")&&<TradeinFeeQuality/>}
    {tab==="export" && <section className={styles.panel}>
      <h2>Xuất đối soát</h2>
      {isFeeCategoryRole(actor.role)
        ? <p>Phạm vi đối soát cố định <strong>{feeRoleLabels[actor.role]}</strong>. Tập tin chỉ gồm hồ sơ được giao cho ngành hàng này.</p>
        : <p>Xuất hồ sơ trong phạm vi tài khoản, theo kỳ xử lý và tình trạng đã chọn.</p>}
      <div className={styles.fields}><label>Kỳ đối soát<input type="month" value={period} onChange={event=>{setPeriod(event.target.value);setExportYear("");}}/></label>
        {actor.role==="admin"&&<label>Năm đối soát<input type="number" min="2000" max="2099" value={exportYear} onChange={event=>{setExportYear(event.target.value);setPeriod("");}}/></label>}
        <label>Tình trạng<select value={exportStatus} onChange={event=>setExportStatus(event.target.value)}><option value="">Mọi tình trạng</option>
          {Object.entries(feeStatusLabels).filter(([key])=>!["draft","deleted"].includes(key)).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        {actor.role!=="partner"&&<label>Đối tác<select value={exportPartner} onChange={event=>setExportPartner(event.target.value)}><option value="">Mọi đối tác</option>
          {partners.map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>}
      </div>
      {allowed("EXPORT.DOWNLOAD")&&(actor.role!=="admin"||period||/^20\d\d$/.test(exportYear))&&
        <a className={`${styles.primary} ${styles.download}`} href={endpoint+"?"+new URLSearchParams({op:"export",period,year:exportYear,status:exportStatus,partner:exportPartner,all:"1"})} download>Tải Excel đối soát</a>}
      {allowed("EXPORT.DOWNLOAD")&&actor.role==="admin"&&!period&&!/^20dd$/.test(exportYear)&&
        <p className={styles.hint}>Chọn kỳ đối soát hoặc nhập năm đối soát để tải tập tin Excel.</p>}
    </section>}
    </div>
    </div>
  </>;
}

const supportDescriptions: Record<FeeDecision,string> = {
  full:"Hỗ trợ toàn bộ phí lệch.",
  partial:"Chọn tỉ lệ hoặc nhập số tiền hỗ trợ.",
  risk:"Kết thúc hồ sơ với phí cuối bằng 0 đồng.",
  none:"Ghi lý do để xác nhận.",
};
const supportReasons=["Không đủ chứng từ","Không đồng ý phân loại","Sai model","Ngoài phạm vi"];

function CaseReadOnlyNotice({by}:{by?:string}) {
  return <aside className={styles.caseReadOnly} role="alert"><span aria-hidden="true">!</span><div>
    <strong>Hồ sơ đang ở chế độ chỉ coi</strong>
    <p>{by?`${by} đang giữ quyền xử lý. Bạn có thể thao tác khi người đó rời hồ sơ.`:"Cửa sổ này đã mất quyền xử lý. Xin chờ hệ thống kiểm tra lại."}</p>
  </div></aside>;
}

function FeeCaseDetail({ item, busy, actor, partnerLabel, periods, onBack, onEdit, onReload, onNext, onTransition, onDetail, onMissingRule }: {
  item: FeeCaseView; busy: boolean; onBack: () => void; onEdit: () => void; onReload: () => void;
  actor:FeeActor;partnerLabel?:string;periods:string[];onDetail:(values:Record<string,unknown>)=>void;
  onMissingRule?:()=>void;
  onNext?:()=>void;
  onTransition: (event: FeeAction, note: string, decision?: FeeDecision, mode?: "amount" | "percent", value?: number,password?:string) => void;
}) {
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState<FeeDecision | "">(item.actions.includes("decide") ? "full" : "");
  const [value, setValue] = useState("");
  const [supportMode, setSupportMode] = useState<"amount"|"percent">("percent");
  const [finalAction,setFinalAction]=useState<keyof typeof confirmTitles|"">("");
  const [password,setPassword]=useState("");
  const [editingRecovery,setEditingRecovery]=useState(false);
  const [editingPeriod,setEditingPeriod]=useState(false);
  const savedPeriod=feeCasePeriod(item);
  const [casePeriod,setCasePeriod]=useState(savedPeriod);
  const mayChangePeriod=item.status!=="deleted"&&item.leaseHeld&&feeAllows(actor,"CONFIG.PERIODS");
  const action = (value: FeeAction) => item.actions.includes(value);
  const pendingSupplement = item.status === "supplement";
  const canDecide = action("decide");
  const isPartner = actor.role === "partner";
  const completionNeedsDecision = action("complete") && (actor.role === "admin" || isFeeCategory(actor.role));
  const canComplete = action("complete") && (!completionNeedsDecision || decision === "none");
  const canRecordSupport = canDecide && !(completionNeedsDecision && decision === "none");
  const percentages = item.partialSupport?.percentages ?? [];
  const maxAmount = item.partialSupport?.maxAmount ?? 0;
  const percentIndex = Math.max(0, percentages.indexOf(Number(value)));
  const supportValue = supportMode === "percent" ? percentages[percentIndex] : Number(value);
  const partialValid = supportValue !== undefined && (supportMode === "percent"
    ? percentages.includes(supportValue)
    : supportValue > 0 && supportValue <= maxAmount && supportValue % 1000 === 0);
  const otherActionsDisabled=busy||Boolean(finalAction);
  const riskUnavailable=(action("return")||action("shortage"))&&!action("risk")&&item.partner==="25264";
  const supportPanel=canDecide||completionNeedsDecision;
  const decisionOptions:FeeDecision[]=canDecide
    ? isPartner&&item.status==="partner"&&item.riskAllowed?["full","partial","risk","none"]:["full","partial","none"]
    : ["none"];
  const fee=item.calculation?.amount??0;
  const estimate=partialValid?(supportMode==="percent"?roundTradeinFee(fee*(supportValue??0)/100):Number(supportValue)):0;
  return <>
    {item.lockedBy&&<CaseReadOnlyNotice by={item.lockedBy}/>}
    <section className={`${styles.panel} ${styles.caseDetail}`} data-partner={item.partner}>
      <header className={styles.caseDetailHeader}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onBack}>‹ Danh sách hồ sơ</button>
        <h2>Hồ sơ {item.title}</h2>
        <div className={styles.detailStatus}><span className={styles.state} data-state={item.status}>{caseStatus(item)}</span>
          <button type="button" className={styles.secondary} disabled={busy} onClick={onReload}>Tải lại hồ sơ</button></div>
      </header>
      <div className={styles.transaction}>
        <dl className={styles.facts}>
          <div><dt>IMEI / Sê ri</dt><dd>{item.oldImei||item.imei}</dd></div>
          <div><dt>Máy thu · loại ghi nhận</dt><dd>{item.oldModel} · Loại {item.oldGrade}</dd></div>
          <div><dt>Ngày xuất</dt><dd>{date(item.date)}</dd></div>
          <div><dt>Người lập</dt><dd>{item.ownerName}</dd></div>
          <div><dt>Đối tác</dt><dd>{item.gas?.partnerName || partnerLabel || partnerName(item)}</dd></div>
          {(savedPeriod||mayChangePeriod) && <div><dt>Kỳ xử lý</dt><dd className={styles.periodFact}>
            <span>{savedPeriod?date(savedPeriod):"Chưa xếp kỳ"}{savedPeriod&&<small>{item.periodOverride?"Đã đổi kỳ":feeCaseSaleMonth(item.date)?"Theo ngày xuất bán":"Kỳ tạm"}</small>}</span>
            {mayChangePeriod&&<button type="button" className={styles.secondary} aria-expanded={editingPeriod} disabled={busy}
              onClick={()=>setEditingPeriod(value=>!value)}>Đổi kỳ xử lý</button>}
          </dd></div>}
          {item.pricePeriod.from && <div><dt>Kỳ giá</dt><dd>{date(item.pricePeriod.from)} – {date(item.pricePeriod.to)}</dd></div>}
          {item.newModel && <div><dt>Máy mới đổi lên</dt><dd>{item.newModel}</dd></div>}
          {item.gas?.warehouse && <div><dt>Kho nhập đổi</dt><dd>{item.gas.warehouse}</dd></div>}
          {item.gas?.inspection && <div><dt>Phiếu kiểm định</dt><dd>{item.gas.inspection}</dd></div>}
          {item.mode==="difference"&&<div><dt>Model · loại thực tế</dt><dd>{item.model} · Loại {item.grade}</dd></div>}
        </dl>
      </div>
      {editingPeriod&&mayChangePeriod&&<form className={styles.priceEdit} onSubmit={event=>{
        event.preventDefault();onDetail({action:"case-period",period:casePeriod});
      }}>
        <div className={styles.fields}><label>Kỳ xử lý mới<select value={casePeriod} disabled={busy} onChange={event=>setCasePeriod(event.target.value)} required>
          <option value="">Chọn kỳ</option>{periods.map(period=><option value={period} key={period}>{date(period)}</option>)}
        </select></label></div>
        <div className={styles.priceTools}>
          <button className={styles.primary} disabled={busy||!casePeriod||casePeriod===savedPeriod}>Lưu kỳ xử lý</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={()=>{setEditingPeriod(false);setCasePeriod(savedPeriod);}}>Trở lại</button>
        </div>
      </form>}
      {item.note&&<div className={styles.note}><strong>Ghi chú Phòng bảo hành</strong><p><TradeinFeeNote note={item.note}/></p></div>}
      {item.gas?.partnerReason&&<div className={styles.note}><strong>Ghi chú Đối tác</strong><p>{item.gas.partnerReason}</p></div>}
      {item.gas?.categoryReason&&<div className={styles.note}><strong>Ghi chú Ngành hàng</strong><p>{item.gas.categoryReason}</p></div>}
      {item.attachments.length>0&&<div className={styles.note}><strong>Hình và chứng từ</strong><ul>
        {item.attachments.map(file=><li key={file.id}>
          <a href={`${endpoint}?op=evidence&id=${encodeURIComponent(item.id)}&file=${encodeURIComponent(file.id)}`} download>{file.name}</a>
          <small> · {Math.max(1, Math.round(file.size / 1024))} KB</small>
        </li>)}
      </ul></div>}
    </section>
    <TradeinFeeCaseMoney item={item} actor={actor} busy={busy}
      editingRecovery={editingRecovery} onEditRecovery={()=>setEditingRecovery(value=>!value)}>
      {onMissingRule&&!item.calculation&&/chưa khai báo trợ giá|chưa có quy tắc trợ giá/i.test(item.calculationIssue)&&
        <div className={styles.priceTools}><button type="button" className={styles.secondary} disabled={busy} onClick={onMissingRule}>Khai báo trợ giá cho hồ sơ</button></div>}
      {editingRecovery&&item.canEditRecovery&&<TradeinFeeRecoveryForm initial={item.recovery??[]} busy={busy}
        onSave={recovery=>onDetail({action:"case-recovery",recovery})} onCancel={()=>setEditingRecovery(false)}/>}
    </TradeinFeeCaseMoney>
    {(item.actions.length>0 || item.editable || onNext) && <section className={styles.panel} aria-label="Xử lý hồ sơ">
      <h2>{canDecide?(isPartner?"Đối tác xác nhận hỗ trợ":"Ngành hàng xác nhận hỗ trợ"):"Xử lý hồ sơ"}</h2>
      {supportPanel&&!finalAction&&<div className={styles.supportPanel}>
        <p className={styles.supportFee}>Phí lệch <strong>{money.format(fee)}</strong></p>
        {(item.supportHistory?.store||item.supportHistory?.staff)&&<div className={styles.supportHistory}>
          {isPartner&&<small>Số lần hỗ trợ trong hồ sơ của đối tác bạn</small>}
          {item.supportHistory.store&&<p>Siêu thị <strong>{item.supportHistory.store.name}</strong> đã được hỗ trợ <strong>{item.supportHistory.store.count} lần</strong>.</p>}
          {item.supportHistory.staff&&<p>Nhân viên <strong>{item.supportHistory.staff.name===item.supportHistory.staff.code?item.supportHistory.staff.code:
            `${item.supportHistory.staff.code} · ${item.supportHistory.staff.name}`}</strong> đã được hỗ trợ <strong>{item.supportHistory.staff.count} lần</strong>.</p>}
        </div>}
        <div className={styles.supportOptions} role="group" aria-label="Cách hỗ trợ">
          {decisionOptions.map(option=><button key={option} type="button" data-decision={option} aria-pressed={decision===option}
            disabled={busy} onClick={()=>setDecision(option)}>
            <strong>{feeDecisionLabels[option]}</strong><small>{supportDescriptions[option]}</small>
          </button>)}
        </div>
        {canDecide&&decision==="partial"&&<section className={styles.supportPartial}>
          <h3>Hình thức hỗ trợ một phần</h3>
          <div className={styles.supportOptions} role="group" aria-label="Hình thức hỗ trợ một phần">
            {(["percent","amount"] as const).map(mode=><button key={mode} type="button" aria-pressed={supportMode===mode}
              disabled={busy} onClick={()=>{setSupportMode(mode);setValue("");}}><strong>{mode==="percent"?"Theo tỉ lệ":"Theo giá trị"}</strong></button>)}
          </div>
          <div className={styles.fields}>
            {supportMode==="percent"?<label className={styles.fullField}>
              <span className={styles.supportRangeCaption}>Tỉ lệ hỗ trợ <output htmlFor="fee-support-percent">{percentages.length?percentLabel(percentages[percentIndex]):"—"}</output></span>
              <input id="fee-support-percent" className={styles.supportRange} type="range" aria-label="Tỉ lệ hỗ trợ"
                aria-valuetext={percentages.length?percentLabel(percentages[percentIndex]):"Chưa có mức hỗ trợ"}
                disabled={busy||percentages.length<2} min={0} max={Math.max(1,percentages.length-1)} value={percentIndex}
                onChange={event=>setValue(String(percentages[Number(event.target.value)]))}/>
              <span className={styles.supportHint}>{percentages.length?`${percentLabel(percentages[0])} đến ${percentLabel(percentages.at(-1)!)} · Làm tròn lên 1 ngàn đồng`:"Phí lệch chưa đủ để hỗ trợ một phần theo tỉ lệ."}</span>
            </label>:<label className={styles.fullField}>Số tiền hỗ trợ
              <input type="text" inputMode="numeric" disabled={busy||!maxAmount} aria-describedby="fee-support-amount-limit"
                value={value?groupedDong.format(Number(value)):""} onChange={event=>{
                  const entry=event.target.value;
                  if(!/^[\d.,\s]*$/.test(entry))return;
                  const digits=entry.replace(/\D/g,"");
                  setValue(digits?String(Math.min(maxAmount,Number(digits))):"");
                }}/>
              <span id="fee-support-amount-limit" className={styles.supportHint}>
                {maxAmount?`Tối đa ${money.format(maxAmount)} · Nhập theo đơn vị 1 ngàn đồng`:"Phí lệch chưa đủ để hỗ trợ một phần bằng tiền."}
              </span>
            </label>}
          </div>
          {partialValid&&<p className={styles.supportEstimate} aria-live="polite">Dự kiến hỗ trợ <strong>{money.format(estimate)}</strong> · Còn lại <strong>{money.format(fee-estimate)}</strong></p>}
        </section>}
      </div>}
      {!finalAction&&(action("request-info")||supportPanel||canComplete)&&<div className={styles.fields}>
        <label className={styles.fullField}>Lý do hoặc ghi chú xử lý{canDecide&&decision&&decision!=="full"?" *":""}
          <textarea rows={3} maxLength={2000} value={note} disabled={busy} required={canDecide&&Boolean(decision)&&decision!=="full"} onChange={event=>setNote(event.target.value)}/>
        </label>
        {canDecide&&decision&&decision!=="full"&&<div className={`${styles.fullField} ${styles.supportReasons}`}>
          {supportReasons.map(reason=><button key={reason} type="button" className={styles.secondary} disabled={busy}
            onClick={()=>setNote(previous=>[previous.trim(),reason].filter(Boolean).join(" · ").slice(0,2000))}>{reason}</button>)}
        </div>}
      </div>}
      {supportPanel&&!finalAction&&<button type="button" className={`${styles.primary} ${styles.supportConfirm}`}
        disabled={busy||!decision||(!canRecordSupport&&!canComplete)||(canDecide&&decision!=="full"&&!note.trim())||(decision==="partial"&&!partialValid)}
        onClick={()=>{
          if(canRecordSupport&&decision)onTransition("decide",note,decision,decision==="partial"?supportMode:undefined,decision==="partial"?supportValue:undefined);
          else if(canComplete)onTransition("complete",note,"none");
        }}>{canRecordSupport||canDecide?"Xác nhận":"Hoàn tất hồ sơ"}</button>}
      <div className={styles.workActions}>
        {item.editable&&<button type="button" className={styles.secondary} disabled={otherActionsDisabled} onClick={onEdit}>{pendingSupplement?"Bổ túc hồ sơ":item.status==="draft"?"Sửa bản nháp":"Sửa hồ sơ"}</button>}
        {action("submit")&&<button type="button" className={styles.primary} disabled={otherActionsDisabled} onClick={()=>onTransition("submit","")}>{pendingSupplement?"Gởi lại hồ sơ":"Gởi hồ sơ"}</button>}
        {action("request-info")&&<button type="button" className={styles.secondary} disabled={otherActionsDisabled||!note.trim()} onClick={()=>onTransition("request-info",note)}>Yêu cầu bổ túc</button>}
        {action("recalculate")&&<button type="button" className={styles.primary} disabled={otherActionsDisabled} onClick={()=>onTransition("recalculate","")}>Tính lại theo bảng giá</button>}
        {action("forward")&&<button type="button" className={styles.primary} disabled={otherActionsDisabled} onClick={()=>onTransition("forward",note)}>Xác nhận hồ sơ</button>}
        {!supportPanel&&canComplete&&<button type="button" className={styles.primary} disabled={otherActionsDisabled}
          onClick={()=>onTransition("complete",note)}>Hoàn tất hồ sơ</button>}
        {(["return","shortage","risk","delete"] as const).filter(action).map(key=><button type="button" className={styles.secondary} key={key} disabled={busy}
          aria-expanded={finalAction===key} onClick={()=>{setFinalAction(key);setPassword("");}}>{({return:"Xuất trả",shortage:"Xuất thiếu hụt",risk:"Chuyển rủi ro",delete:item.status==="draft"?"Xóa bản nháp":"Xóa hồ sơ"})[key]}</button>)}
        {riskUnavailable&&<button type="button" className={styles.secondary} disabled aria-describedby="fee-risk-unavailable">Chuyển rủi ro</button>}
        {onNext&&<button type="button" className={styles.secondary} disabled={otherActionsDisabled} onClick={onNext}>Hồ sơ kế tiếp →</button>}
      </div>
      {riskUnavailable&&<p id="fee-risk-unavailable" className={styles.mapping}>Điện máy Xanh (25264) chưa áp dụng chuyển rủi ro.</p>}
      {finalAction&&<form className={styles.priceEdit} onSubmit={event=>{
        event.preventDefault();onTransition(finalAction,note,undefined,undefined,undefined,password);
      }}>
        <h3>{confirmTitles[finalAction]}</h3>
        <div className={styles.fields}>
          {!(finalAction==="delete"&&item.status==="draft")&&<label className={styles.fullField}>Lý do hoặc ghi chú xử lý<textarea value={note} rows={3} required maxLength={2000} disabled={busy} onChange={event=>setNote(event.target.value)}/></label>}
          <div className={styles.passwordField}>
            <label htmlFor="fee-transition-password">Mật khẩu hiện tại</label>
            <PasswordInput id="fee-transition-password" value={password} disabled={busy} required onChange={event=>setPassword(event.target.value)} autoComplete="current-password"/>
          </div>
        </div>
        <div className={styles.priceTools}><button className={styles.primary} disabled={busy}>Xác nhận</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={()=>{setFinalAction("");setPassword("");}}>Trở lại</button></div>
      </form>}
    </section>}
    <section className={styles.panel}>
      <h2>Lịch sử xử lý</h2>
      <ol className={styles.history}>{item.history.map(event=><li key={event.seq}>
        <div><strong>{event.label}</strong> · {(event.sourceStatus && feeSourceStatusLabels[event.sourceStatus]) || feeStatusLabels[event.to]}</div>
        <small>{event.at ? clock.format(new Date(event.at)) : ""} · {event.actor}</small>
        {event.note&&<p>{event.note}</p>}
      </li>)}</ol>
    </section>
  </>;
}
