"use client";

import { useEffect, useId, useRef } from "react";
import styles from "./PmhAdmin.module.css";

export function pmhCsv(text: string) {
  return "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + text);
}

type UploadFile = { name: string; data: string };
export type PmhFileSelection =
  | { status: "reading"; name: string }
  | { status: "error"; name: string; message: string }
  | { status: "ready"; name: string; upload: UploadFile };

export function selectedPmhUpload(file: PmhFileSelection | undefined) {
  return file?.status === "ready" ? file.upload : undefined;
}

async function readPmhFileForUpload(file: File): Promise<UploadFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let start = 0; start < bytes.length; start += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(start, start + 8192)));
  }
  return { name: file.name, data: btoa(chunks.join("")) };
}

export default function PmhAdminFile({label, file, onChange, disabled, required}: {
  label: string;
  file?: PmhFileSelection;
  onChange: (file?: PmhFileSelection) => void;
  disabled?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const selection = useRef(0);
  useEffect(() => () => { selection.current++; }, []);

  async function selectFile(input: HTMLInputElement) {
    const picked = input.files?.[0];
    if (!picked) return;
    // Allow another attempt with the same filename after Excel saves the file again.
    input.value = "";
    const current = ++selection.current;
    const invalid = !/\.(xlsx|csv|tsv)$/i.test(picked.name) ? "Xin chọn tập tin XLSX, CSV hoặc TSV."
      : !picked.size ? "Tập tin trống. Xin chọn bản có dữ liệu."
      : picked.size > 4 * 1024 * 1024 ? "Tập tin vượt 4 MB. Xin chọn tập tin nhỏ hơn." : "";
    if (invalid) {
      onChange({ status: "error", name: picked.name, message: invalid });
      return;
    }
    onChange({ status: "reading", name: picked.name });
    try {
      const upload = await readPmhFileForUpload(picked);
      if (current === selection.current) onChange({ status: "ready", name: picked.name, upload });
    } catch {
      if (current === selection.current) onChange({
        status: "error",
        name: picked.name,
        message: "Trình duyệt chưa đọc được tập tin này. Xin lưu và đóng tập tin trong Excel, rồi chọn lại.",
      });
    }
  }

  return <div className={styles.fileField}>
    <label htmlFor={id}>{label}</label>
    <div className={styles.filePicker}>
      <input id={id} type="file" accept=".xlsx,.csv,.tsv" disabled={disabled} aria-required={required}
        aria-invalid={file?.status === "error"} aria-describedby={file ? id + "-status" : undefined}
        onChange={event => void selectFile(event.currentTarget)}/>
      <span className={styles.fileButton} aria-hidden="true">Chọn tập tin</span>
      <span className={styles.fileName} title={file?.name}>{file?.name ?? "Chưa chọn tập tin"}</span>
    </div>
    {file && <div className={styles.fileFeedback}>
      <small id={id + "-status"} role={file.status === "error" ? "alert" : "status"} data-status={file.status}>
        {file.status === "error" ? file.message : file.status === "reading" ? "Đang đọc tập tin…" : "Đã đọc tập tin."}
      </small>
      <button type="button" disabled={disabled} onClick={() => { selection.current++; onChange(); }}>Bỏ chọn</button>
    </div>}
  </div>;
}
