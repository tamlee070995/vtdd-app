"use client";

import { useCallback, useEffect, useState } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import { pmhModelColumns, type PmhModelList } from "@/lib/pmh-model-columns";
import PmhAdminFile, { pmhCsv, selectedPmhUpload, type PmhFileSelection } from "./PmhAdminFile";
import admin from "./PmhAdmin.module.css";
import styles from "./PmhWorkspace.module.css";

type ListSummary = Record<PmhModelList, { count: number; updatedAt: string } | null>;
const fields = [
  { kind: "model_cu", label: "Danh sách model máy cũ", hint: "Cột tensanphamthuvao ghi tên model. Cột bonho ghi bộ nhớ, thí dụ 8GB/128GB.", sample: "mau-model-may-cu-pmh.csv" },
  { kind: "model_moi", label: "Danh sách model máy mới", hint: "Cột tensanphamdoilen là tên máy đổi lên, hang là tên hãng.", sample: "mau-model-may-moi-pmh.csv" },
] as const;

export default function PmhModelSettings({ disabled, mutate }: {
  disabled: boolean;
  mutate: (data: Record<string, unknown>) => Promise<false | object>;
}) {
  const [lists, setLists] = useState<ListSummary>();
  const [files, setFiles] = useState<Partial<Record<PmhModelList, PmhFileSelection>>>({});
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const result = await requestJson<{success: boolean; models: ListSummary}>("/api/pmh?op=models");
      setLists(result.models);
      setError("");
    } catch (cause) { setError(clientErrorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const oldFile = selectedPmhUpload(files.model_cu);
  const newFile = selectedPmhUpload(files.model_moi);
  const canSave = !disabled && lists && (oldFile || newFile) && (!files.model_cu || oldFile) && (!files.model_moi || newFile);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    setError("");
    if (await mutate({ action:"models", oldFile, newFile })) {
      setFiles({});
      await load();
    }
  }

  return <section className={styles.panel}>
    <header className={admin.sectionHead}><div>
      <h2>Danh sách model PMH</h2>
      <p className={admin.hint}>Tải XLSX, CSV hoặc TSV, tối đa 4 MB mỗi tập tin. Khi lưu, tập tin thay trọn danh sách tương ứng.</p>
    </div></header>
    {error && <div className={styles.warning} role="alert">{error} <button type="button" className={styles.secondary} onClick={() => void load()}>Tải lại</button></div>}
    <form className={admin.setupForm} onSubmit={submit}>
      <div className={admin.pair}>{fields.map(field => {
        const list = lists?.[field.kind];
        return <div key={field.kind} className={admin.uploadCard}>
          <PmhAdminFile label={field.label} file={files[field.kind]} disabled={disabled || !lists}
            onChange={file => setFiles(previous => ({ ...previous, [field.kind]: file }))}/>
          <div className={admin.stack}>
            <p className={admin.hint}>{field.hint}</p>
            <p className={admin.hint}>{list ? `Đang áp dụng ${list.count.toLocaleString("vi-VN")} dòng · Cập nhật ${new Date(list.updatedAt).toLocaleDateString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})}`
              : lists ? "Đang dùng danh sách nguồn." : "Đang đọc tình trạng danh sách…"}</p>
          </div>
          <a className={admin.linkButton} href={pmhCsv(pmhModelColumns[field.kind].join(",") + "\r\n")} download={field.sample}>
            {field.kind === "model_cu" ? "Tải mẫu máy cũ" : "Tải mẫu máy mới"}
          </a>
        </div>;
      })}</div>
      <div className={admin.actions}><button className={styles.primary} disabled={!canSave}>Lưu danh sách model</button></div>
    </form>
  </section>;
}
