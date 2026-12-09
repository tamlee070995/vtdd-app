"use client";
import {useRef,useState} from "react";
import UiFeedbackDialog from "./UiFeedbackDialog";
import {requestJson,clientErrorMessage,RequestJsonError} from "@/lib/client-request";
import { PMH_PATH } from "@/lib/pmh-path";
import type { PmhEntryView } from "@/lib/pmh-contract";
import { PmhMenu,PmhPublicHeading,pmhViewTitle } from "./PmhFormFields";
import styles from "./PmhWorkspace.module.css";
import { PmhWindowNotice, usePmhWindow } from "./PmhWindow";
import AuthLayout, { AuthArrow } from "./AuthLayout";
import authStyles from "./Auth.module.css";

type EntryError = { title: string; message: string; field?: "employee" | "store" };
const errorHeadings: Record<string, Omit<EntryError, "message">> = {
  PMH_EMPLOYEE_INVALID: { title: "Mã nhân viên chưa đúng", field: "employee" },
  PMH_EMPLOYEE_NOT_FOUND: { title: "Không tìm thấy mã nhân viên", field: "employee" },
  PMH_STORE_INVALID: { title: "Mã siêu thị chưa đúng", field: "store" },
  PMH_STORE_NOT_FOUND: { title: "Không tìm thấy mã siêu thị", field: "store" },
  PMH_PAIR_MISMATCH: { title: "Nhân viên không thuộc siêu thị này", field: "store" },
  PMH_PAIR_AMBIGUOUS: { title: "Cặp mã bị trùng trong danh sách" },
};

export default function PmhEntry({initialView}:{initialView?:PmhEntryView}){
  const [view,setView]=useState(initialView);
  const { windowInfo,reload }=usePmhWindow(true);
  const blockedView=windowInfo&&windowInfo.status!=="open"&&(view==="chien-gia"||view==="ngoai-danh-sach");
  const menuVisible=!view||blockedView;
  const [employee, setEmployee] = useState("");
  const [store, setStore] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<EntryError | null>(null);
  const pending = useRef(false);
  const employeeInput = useRef<HTMLInputElement>(null);
  const storeInput = useRef<HTMLInputElement>(null);

  async function enter(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await requestJson<{ success: boolean }>("/api/pmh/entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employee: employee.trim(), store: store.trim() }),
      }, 90_000);
      window.location.assign(`${PMH_PATH}?view=${view ?? "history"}`);
    } catch (cause) {
      const heading = cause instanceof RequestJsonError && cause.code ? errorHeadings[cause.code] : undefined;
      setError({ ...(heading ?? { title: "Chưa vào được công cụ PMH" }), message: clientErrorMessage(cause) });
      setBusy(false);
    } finally {
      pending.current = false;
    }
  }

  function dismissError() {
    const field = error?.field;
    setError(null);
    if (field) {
      requestAnimationFrame(() => {
        const input = field === "employee" ? employeeInput.current : storeInput.current;
        input?.focus();
        input?.select();
      });
    }
  }

  const feedback = error && <UiFeedbackDialog tone="error" title={error.title} onDismiss={dismissError}>{error.message}</UiFeedbackDialog>;

  if (menuVisible) return (
    <main className={styles.page}>
      <PmhPublicHeading description="Chọn nghiệp vụ thu cũ đổi mới hoặc xem lại phiếu mua hàng.">
        <div className={styles.sessionActions}><button type="button" className={styles.historyButton} onClick={()=>setView("history")}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
          Hồ sơ của tôi</button></div>
      </PmhPublicHeading>
      {windowInfo&&<PmhWindowNotice info={windowInfo} onReload={()=>void reload()}/>}
      <PmhMenu onChoose={setView}/>
      {feedback}
    </main>
  );

  return <AuthLayout theme="tool" headingId="pmh-entry-title" title={pmhViewTitle(view ?? "history")}
    heroTitle={["Hỗ trợ", "thu cũ đổi mới"]} description="Nhập mã nhân viên và mã siêu thị nơi bạn đang làm việc.">
    {windowInfo&&<PmhWindowNotice info={windowInfo} onReload={()=>void reload()}/>}
    <form onSubmit={enter}>
      <div className={authStyles.field}>
        <label htmlFor="pmh-entry-employee">Mã nhân viên</label>
        <input id="pmh-entry-employee" ref={employeeInput} name="employee" placeholder=" " inputMode="numeric" pattern="[0-9]{1,15}" maxLength={15}
          autoComplete="off" value={employee} onChange={event => setEmployee(event.target.value)} required />
      </div>
      <div className={authStyles.field}>
        <label htmlFor="pmh-entry-store">Mã siêu thị</label>
        <input id="pmh-entry-store" ref={storeInput} name="store" placeholder=" " inputMode="numeric" pattern="[0-9]{1,15}" maxLength={15}
          autoComplete="off" value={store} onChange={event => setStore(event.target.value)} required />
      </div>
      <button className={authStyles.submit} type="submit" disabled={busy || !employee.trim() || !store.trim()} aria-busy={busy}>
        {busy ? "Đang đối chiếu…" : "Tiếp tục"} {busy ? <span className={authStyles.spinner} aria-hidden="true" /> : <AuthArrow />}
      </button>
    </form>
    <div className={authStyles.links}><button type="button" disabled={busy} onClick={()=>setView(undefined)}><span aria-hidden="true">←</span> Chọn nghiệp vụ khác</button></div>
    {feedback}
  </AuthLayout>;
}
