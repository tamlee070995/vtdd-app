"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import styles from "./PushToggle.module.css";

type Topic = "price" | "pmh";
type Support = "yes" | "ios-install" | "no";
const subscribeNothing = () => () => {};
function support(): Support {
  const standalone = window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return ios && !standalone ? "ios-install" : "yes";
  return ios && !standalone ? "ios-install" : "no";
}
function base64ToBytes(value: string) {
  const raw = atob((value + "=".repeat((4 - value.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}
async function worker() {
  const registration = await navigator.serviceWorker.getRegistration("/") ?? await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return registration.active ? registration : navigator.serviceWorker.ready;
}
async function post(body: unknown) {
  const response = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string; state?: { topics: Topic[] } | null };
  if (!response.ok || !payload.success) throw new Error(payload.message || "Chưa lưu được thông báo. Xin thử lại.");
  return payload.state ?? null;
}

const COPY: Record<Topic, { on: string; off: string; done: string }> = {
  price: { off: "Báo khi giá đổi", on: "Đang bật báo giá đổi", done: "Đã bật. Điện thoại sẽ báo khi bảng giá cập nhật." },
  pmh: { off: "Báo khi hồ sơ có kết quả", on: "Đang bật báo kết quả hồ sơ", done: "Đã bật. Điện thoại sẽ báo khi hồ sơ của bạn được duyệt hoặc cần bổ túc." },
};

/** Nút bật/tắt thông báo trên điện thoại cho một chủ đề. */
export default function PushToggle({ topic }: { topic: Topic }) {
  const supported = useSyncExternalStore(subscribeNothing, support, () => "no" as Support);
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const current = useCallback(async () => (await worker()).pushManager.getSubscription(), []);
  useEffect(() => {
    if (supported !== "yes") return;
    let stopped = false;
    void (async () => {
      try {
        const subscription = await current();
        const state = subscription && Notification.permission === "granted" ? await post({ action: "status", endpoint: subscription.endpoint }) : null;
        if (!stopped) setTopics(state?.topics ?? []);
      } catch { if (!stopped) setTopics([]); }
    })();
    return () => { stopped = true; };
  }, [supported, current]);

  if (supported === "ios-install") return <p className={styles.hint}>Muốn nhận thông báo trên iPhone, <Link href="/install-app">cài web lên màn hình chính</Link> rồi mở từ biểu tượng đó.</p>;
  if (supported !== "yes" || topics === null) return null;
  const enabled = topics.includes(topic);

  async function toggle() {
    if (busy) return;
    setBusy(true); setNote("");
    try {
      let subscription = await current();
      const next = enabled ? topics!.filter(item => item !== topic) : [...new Set([...topics!, topic])];
      if (!enabled) {
        if (await Notification.requestPermission() !== "granted") throw new Error("Điện thoại chưa cho phép thông báo. Xin bật quyền thông báo cho trang này trong cài đặt trình duyệt.");
        if (!subscription) {
          const key = await fetch("/api/push").then(response => response.json()) as { publicKey?: string };
          if (!key.publicKey) throw new Error("Chưa bật được thông báo trên máy chủ.");
          subscription = await (await worker()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes(key.publicKey) });
        }
      }
      if (!subscription) { setTopics(next); return; }
      if (next.length) setTopics((await post({ action: "subscribe", subscription: subscription.toJSON(), topics: next }))?.topics ?? next);
      else { await post({ action: "unsubscribe", endpoint: subscription.endpoint }); await subscription.unsubscribe(); setTopics([]); }
      setNote(enabled ? "Đã tắt thông báo này." : COPY[topic].done);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Chưa bật được thông báo.");
    } finally { setBusy(false); }
  }

  return <div className={styles.wrap}>
    <button type="button" className={styles.button} aria-pressed={enabled} disabled={busy} onClick={() => void toggle()}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
      {busy ? "Đang lưu…" : enabled ? COPY[topic].on : COPY[topic].off}
    </button>
    {note && <span role="status" className={styles.note}>{note}</span>}
  </div>;
}
