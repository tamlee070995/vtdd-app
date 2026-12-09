import "server-only";
import webpush, { type PushSubscription } from "web-push";
import { portalStatsDatabase } from "./portal-stats-db";

// Thông báo trên điện thoại (Web Push). Khóa VAPID tự tạo một lần và lưu trên máy chủ.
// Nội dung luôn chung chung: không có IMEI, mã PMH hay thông tin khách.
export type PushTopic = "price" | "pmh";
export type PushMessage = { title: string; body: string; url: string; tag: string };

let configured: string | undefined;
export function vapidPublicKey() {
  const db = portalStatsDatabase();
  const read = (key: string) => (db.prepare("SELECT value FROM push_settings WHERE key=?").get(key) as { value: string } | undefined)?.value;
  let publicKey = read("vapid_public"), privateKey = read("vapid_private");
  if (!publicKey || !privateKey) {
    const keys = webpush.generateVAPIDKeys();
    db.prepare("INSERT OR IGNORE INTO push_settings(key,value) VALUES('vapid_public',?),('vapid_private',?)").run(keys.publicKey, keys.privateKey);
    publicKey = read("vapid_public")!; privateKey = read("vapid_private")!;
  }
  if (configured !== publicKey) {
    webpush.setVapidDetails(process.env.VTDD_PUSH_SUBJECT || "https://vienthongdidong.com", publicKey, privateKey);
    configured = publicKey;
  }
  return publicKey;
}

export function isValidSubscription(value: unknown): value is PushSubscription {
  const item = value as PushSubscription | null;
  if (!item || typeof item.endpoint !== "string" || item.endpoint.length > 1000 || !/^https:\/\//.test(item.endpoint)) return false;
  return typeof item.keys?.p256dh === "string" && typeof item.keys?.auth === "string" && item.keys.p256dh.length < 200 && item.keys.auth.length < 100;
}

export function savePushSubscription(subscription: PushSubscription, topics: PushTopic[], pmhActor: string | null) {
  const now = new Date().toISOString();
  portalStatsDatabase().prepare(`INSERT INTO push_subscriptions(endpoint,subscription,topics,pmh_actor,pmh_store,created,updated) VALUES(?,?,?,?,NULL,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription, topics=excluded.topics, pmh_actor=excluded.pmh_actor, updated=excluded.updated`)
    .run(subscription.endpoint, JSON.stringify(subscription), topics.join(","), pmhActor, now, now);
}

export function readPushSubscription(endpoint: string) {
  const row = portalStatsDatabase().prepare("SELECT topics, pmh_actor FROM push_subscriptions WHERE endpoint=?").get(endpoint) as { topics: string; pmh_actor: string | null } | undefined;
  return row ? { topics: row.topics.split(",").filter(Boolean) as PushTopic[], pmh: Boolean(row.pmh_actor) } : null;
}

/** Mã NV đã gắn với thiết bị (để đổi chủ đề khác mà không cần vào lại PMH). */
export function pushSubscriptionActor(endpoint: string) {
  const row = portalStatsDatabase().prepare("SELECT pmh_actor FROM push_subscriptions WHERE endpoint=?").get(endpoint) as { pmh_actor: string | null } | undefined;
  return row?.pmh_actor ?? null;
}

export function deletePushSubscription(endpoint: string) {
  portalStatsDatabase().prepare("DELETE FROM push_subscriptions WHERE endpoint=?").run(endpoint);
}

async function deliver(rows: { endpoint: string; subscription: string }[], message: PushMessage) {
  if (!rows.length) return 0;
  vapidPublicKey();
  let sent = 0;
  for (let index = 0; index < rows.length; index += 20) {
    await Promise.all(rows.slice(index, index + 20).map(async row => {
      try {
        await webpush.sendNotification(JSON.parse(row.subscription) as PushSubscription, JSON.stringify(message), { TTL: 6 * 3600, urgency: "normal" });
        sent++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) deletePushSubscription(row.endpoint);
      }
    }));
  }
  return sent;
}

export function notifyTopic(topic: PushTopic, message: PushMessage) {
  const rows = portalStatsDatabase().prepare("SELECT endpoint, subscription FROM push_subscriptions WHERE ','||topics||',' LIKE ?").all(`%,${topic},%`) as { endpoint: string; subscription: string }[];
  return deliver(rows, message);
}

/** Chỉ gởi cho người lập hồ sơ (đúng Mã NV đã đăng ký trên thiết bị đó). */
export function notifyPmhOwner(actor: string, message: PushMessage) {
  const rows = portalStatsDatabase().prepare("SELECT endpoint, subscription FROM push_subscriptions WHERE pmh_actor=? AND ','||topics||',' LIKE '%,pmh,%'").all(actor) as { endpoint: string; subscription: string }[];
  return deliver(rows, message);
}

const PMH_MESSAGES: Record<string, Omit<PushMessage, "url" | "tag">> = {
  Approved: { title: "Hồ sơ PMH đã được duyệt", body: "Mở công cụ Hỗ trợ PMH để xem mã phiếu mua hàng." },
  Rejected_Soft: { title: "Hồ sơ PMH cần bổ túc", body: "Xin gởi lại các mục được yêu cầu trong 15 phút." },
  Rejected_Hard: { title: "Hồ sơ PMH không được duyệt", body: "Mở công cụ Hỗ trợ PMH để xem lý do." },
};
export function pmhDecisionMessage(status: string, url: string): PushMessage | null {
  const message = PMH_MESSAGES[status];
  return message ? { ...message, url, tag: "vtdd-pmh" } : null;
}
