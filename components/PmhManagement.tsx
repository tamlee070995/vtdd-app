"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import type { PmhSettings } from "@/lib/pmh-settings";
import UiFeedbackDialog from "@/components/UiFeedbackDialog";
import PmhProgram from "./PmhProgram";
import PmhModelSettings from "./PmhModelSettings";
import admin from "./PmhAdmin.module.css";
import styles from "./PmhWorkspace.module.css";

type Block = { kind: "user" | "store"; identifier: string; note: string };
type Feedback = { tone: "loading" | "success" | "error"; text: string };
type Mutation = { success: boolean; message?: string; added?: number; moved?: number; skipped?: number; skippedRows?: number[]; used?: number; limit?: number | null };

export default function PmhManagement({ active }: { active: boolean }) {
  const [settings, setSettings] = useState<PmhSettings | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [kind, setKind] = useState("user");
  const [identifier, setIdentifier] = useState("");
  const [note, setNote] = useState("");
  const [token, setToken] = useState("");
  const [recipient, setRecipient] = useState("");
  const [testingLine, setTestingLine] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const load = useCallback(async () => {
    setError("");
    try {
      const [config, list] = await Promise.all([
        requestJson<{success: boolean; settings: PmhSettings}>("/api/pmh?op=settings"),
        requestJson<{success: boolean; items: Block[]}>("/api/pmh?op=blocks"),
      ]);
      setSettings(config.settings);
      setBlocks(list.items);
    } catch (cause) { setError(clientErrorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function mutate(data: Record<string, unknown>) {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setFeedback({tone:"loading",text:"Đang thực hiện. Xin chờ trong giây lát."});
    try {
      const result = await requestJson<Mutation>("/api/pmh", {
        method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({...data, operationId: crypto.randomUUID()}),
      }, 90000);
      let message = result.message || "Đã ghi nhận thay đổi.";
      if (typeof result.added === "number") {
        message = `Đã nạp ${result.added.toLocaleString("vi-VN")} mã mới.`;
        if (typeof result.moved === "number") message += ` Đã chuyển ${result.moved.toLocaleString("vi-VN")} mã còn cấp được từ kho cũ.`;
        if (result.skipped) message += ` Bỏ qua ${result.skipped.toLocaleString("vi-VN")} mã có sẵn hoặc chưa đủ điều kiện chuyển.`;
      }
      if (typeof result.used === "number") message = `LINE đã gởi ${result.used.toLocaleString("vi-VN")} tin trong tháng. ${typeof result.limit === "number" ? `Hạn mức ${result.limit.toLocaleString("vi-VN")} tin.` : "Tài khoản chưa có hạn mức cố định."}`;
      setFeedback({tone:"success",text:message});
      if (["settings","block","unblock"].includes(String(data.action)) || data.mode === "save") await load();
      return result;
    } catch (cause) {
      setFeedback({tone:"error",text:clientErrorMessage(cause)});
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function update<K extends keyof PmhSettings>(key: K, value: PmhSettings[K]) {
    setSettings(previous => previous ? {...previous, [key]: value} : previous);
  }
  const blocked = busy || !active;
  return <>
    {error && <div className={styles.warning} role="alert">{error} <button type="button" className={styles.secondary} onClick={()=>void load()}>Tải lại</button></div>}
    <PmhProgram active={active} mutate={mutate} busy={busy}/>
    <PmhModelSettings disabled={blocked} mutate={mutate}/>
    <details className={`${admin.disclosure} ${admin.settingsFold}`}>
      <summary>Xét ảnh tự động</summary>
      <div className={admin.foldBody}>
      {settings ? <>
        <p className={styles.hint}>Gemini {settings.geminiConnected ? "đã có cấu hình" : "chưa có cấu hình"}.</p>
        {([["ngoaiDsEnabled","Máy ngoài danh sách"],["chienGiaOtherEnabled","Chiến giá · CPS, FPT, Viettel, Khác"],["chienGiaEcoswapEnabled","Chiến giá · ECOSWAP"]] as const).map(([key,label]) =>
          <label className={styles.check} key={key}><input type="checkbox" checked={settings[key]} onChange={e=>update(key,e.target.checked)}/>{label}</label>)}
        {([["promptNgoaiDS","Hướng dẫn xét ảnh · Ngoài danh sách"],["promptChienGia","Hướng dẫn xét ảnh · Chiến giá thường"],["promptChienGiaEcoswap","Hướng dẫn xét ảnh · ECOSWAP"]] as const).map(([key,label]) =>
          <details className={admin.disclosure} key={key}><summary>{label}</summary><div className={admin.foldBody}><label className={styles.field}>Nội dung<textarea rows={8} value={settings[key]} onChange={e=>update(key,e.target.value)} maxLength={120000}/></label></div></details>)}
        <div className={styles.actions}><button type="button" className={styles.primary} disabled={blocked} onClick={()=>void mutate({action:"settings",settings})}>Lưu cách xét ảnh</button></div>
      </> : <p className={styles.hint}>Đang đọc cấu hình xét ảnh…</p>}
      </div>
    </details>
    <details className={`${admin.disclosure} ${admin.settingsFold}`}>
      <summary>Thông báo LINE</summary>
      <div className={admin.foldBody}>
      <p className={styles.hint}>{settings?.lineConnected ? "Đã có thông tin kết nối. Để trống ô nào bạn muốn giữ nguyên." : "Nhập Token và mã nhóm nhận thông báo."}</p>
      <div className={styles.grid}>
        <label className={styles.field}>LINE Channel Access Token<input type="password" autoComplete="off" value={token} maxLength={512} onChange={e=>setToken(e.target.value)}/></label>
        <label className={styles.field}>Mã nhóm LINE<input type="password" autoComplete="off" value={recipient} maxLength={33} onChange={e=>setRecipient(e.target.value)}/></label>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={blocked||!settings?.lineConnected} onClick={()=>void mutate({action:"line",mode:"check"})}>Kiểm tra kết nối</button>
        <button type="button" className={styles.secondary} disabled={blocked||!settings?.lineConnected} onClick={()=>void mutate({action:"line",mode:"quota"})}>Coi hạn mức</button>
        <button type="button" className={styles.secondary} disabled={blocked||!settings?.lineConnected} onClick={()=>setTestingLine(true)}>Gởi tin thử</button>
        <button type="button" className={styles.primary} disabled={blocked||(!token.trim()&&!recipient.trim())} onClick={()=>void mutate({action:"line",mode:"save",credentials:{token,recipient}}).then(done=>{if(done){setToken("");setRecipient("");}})}>Lưu cấu hình LINE</button>
      </div>
      {testingLine && <div className={styles.warning}>
        <p>Tin thử sẽ được gởi đến nhóm LINE đang cài đặt.</p>
        <div className={styles.actions}><button type="button" className={styles.secondary} onClick={()=>setTestingLine(false)}>Trở lại</button>
          <button type="button" className={styles.primary} disabled={blocked} onClick={()=>{setTestingLine(false);void mutate({action:"line",mode:"test"});}}>Xác nhận gởi tin thử</button></div>
      </div>}
      </div>
    </details>
    <details className={`${admin.disclosure} ${admin.settingsFold}`}>
      <summary>Chặn mã nhân viên hoặc siêu thị</summary>
      <div className={admin.foldBody}>
      <p className={styles.hint}>Áp dụng cho cả Máy ngoài danh sách và Chiến giá. Ghi lý do khi chặn hoặc mở lại.</p>
      <div className={styles.grid}>
        <label className={styles.field}>Đối tượng<select value={kind} onChange={e=>setKind(e.target.value)}><option value="user">Nhân viên</option><option value="store">Siêu thị</option></select></label>
        <label className={styles.field}>Mã<input inputMode="numeric" value={identifier} onChange={e=>setIdentifier(e.target.value)} maxLength={15}/></label>
      </div>
      <label className={styles.field}>Lý do<input value={note} onChange={e=>setNote(e.target.value)} maxLength={1000}/></label>
      <div className={styles.actions}><button type="button" className={styles.primary} disabled={blocked||!identifier.trim()||!note.trim()} onClick={()=>void mutate({action:"block",kind,identifier:identifier.trim(),note})}>Chặn nhận hồ sơ</button></div>
      <div className={styles.list}>{blocks.map(block=><div className={styles.record} key={block.kind+block.identifier}>
        <div><strong>{block.kind==="user"?"NV":"ST"} {block.identifier}</strong><small>{block.note}</small></div>
        <button type="button" className={styles.secondary} disabled={blocked||!note.trim()} onClick={()=>void mutate({action:"unblock",kind:block.kind,identifier:block.identifier,note})}>Mở lại</button>
      </div>)}</div>
      {!blocks.length && <p className={styles.hint}>Chưa có mã đang bị chặn.</p>}
      </div>
    </details>
    {feedback && <UiFeedbackDialog tone={feedback.tone} onDismiss={()=>setFeedback(null)}>{feedback.text}</UiFeedbackDialog>}
  </>;
}
