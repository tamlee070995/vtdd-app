"use client";

import { useEffect, useId, useRef } from "react";
import { createRoot } from "react-dom/client";
import styles from "./UiFeedbackDialog.module.css";

export type UiConfirmOptions = { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean };

function ConfirmDialog({ message, title = "Xin xác nhận", confirmLabel = "Đồng ý", cancelLabel = "Hủy", danger, onClose }: UiConfirmOptions & { message: string; onClose: (ok: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node?.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => {
      node?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onCancel={event => { event.preventDefault(); onClose(false); }}>
    <div className={styles.body}>
      <span className={`${styles.icon} ${danger ? styles.error : styles.loading}`} aria-hidden="true">?</span>
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-body`} className={styles.message}>{message}</div>
      <div className={styles.actions}>
        <button ref={cancel} type="button" className={styles.secondary} onClick={() => onClose(false)}>{cancelLabel}</button>
        <button type="button" className={danger ? styles.danger : undefined} onClick={() => onClose(true)}>{confirmLabel}</button>
      </div>
    </div>
  </dialog>;
}

// Hộp thoại xác nhận theo thiết kế của trang, dùng thay cho window.confirm của trình duyệt.
export function uiConfirm(message: string, options: UiConfirmOptions = {}): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  return new Promise(resolve => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let done = false;
    const close = (ok: boolean) => {
      if (done) return;
      done = true;
      root.unmount();
      host.remove();
      resolve(ok);
    };
    root.render(<ConfirmDialog message={message} {...options} onClose={close} />);
  });
}
