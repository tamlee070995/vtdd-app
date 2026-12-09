"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./UiFeedbackDialog.module.css";

export default function UiFeedbackDialog({ tone, title, children, onDismiss, onRetry, retryLabel = "Thử lại", returnFocusTo }: {
  tone: "loading" | "success" | "error";
  title?: string;
  children: ReactNode;
  onDismiss: () => void;
  onRetry?: () => void;
  retryLabel?: string;
  returnFocusTo?: HTMLElement;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node?.showModal();
    const viewport=window.visualViewport;
    const center=()=>{if(!node||!viewport)return;node.style.setProperty("--ui-dialog-top",`${viewport.offsetTop+viewport.height/2}px`);node.style.setProperty("--ui-dialog-left",`${viewport.offsetLeft+viewport.width/2}px`);node.style.setProperty("--ui-visual-height",`${viewport.height}px`);};
    center();viewport?.addEventListener("resize",center);viewport?.addEventListener("scroll",center);
    return () => {
      viewport?.removeEventListener("resize",center);viewport?.removeEventListener("scroll",center);
      node?.close();
      if (returnFocusTo?.isConnected) returnFocusTo.focus();
      else if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [returnFocusTo]);
  useEffect(() => {
    if (tone !== "loading") primary.current?.focus({ preventScroll: true });
  }, [tone]);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onCancel={event => { event.preventDefault(); if (tone !== "loading") onDismiss(); }}>
    <div className={styles.body}>
      <span className={`${styles.icon} ${styles[tone]}`} aria-hidden="true">{tone === "loading" ? <span className="ui-spinner" /> : tone === "success" ? "✓" : "!"}</span>
      <h2 id={`${id}-title`}>{title ?? (tone === "loading" ? "Đang xử lý" : tone === "success" ? "Đã xong" : "Chưa làm xong")}</h2>
      <div id={`${id}-body`} className={styles.message} role={tone === "error" ? "alert" : "status"}>{children}</div>
      {tone !== "loading" && <div className={styles.actions}>
        {tone === "error" && onRetry && <button type="button" className={styles.secondary} onClick={onDismiss}>Đóng</button>}
        <button ref={primary} type="button" onClick={tone === "error" && onRetry ? onRetry : onDismiss}>{tone === "error" && onRetry ? retryLabel : "Đã hiểu"}</button>
      </div>}
    </div>
  </dialog>;
}
