const SW_VERSION = "vtdd-pwa-v3";
const STATIC_CACHE = "vtdd-static-v3";
const PRICE_CACHE = "vtdd-price-v1";
const KEEP = [STATIC_CACHE, PRICE_CACHE];
// Chỉ lưu những gì công khai: tài nguyên tĩnh, trang tra giá và bảng giá. Không lưu trang hay API cần đăng nhập.
const PRICE_PAGES = ["/tra-gia-thu-cu"];
const PRICE_API = "/api/tradein";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("vtdd-") && !KEEP.includes(name)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    // Giữ kho tĩnh gọn: bỏ bớt tệp cũ của các lần phát hành trước.
    const keys = await cache.keys();
    if (keys.length > 400) await Promise.all(keys.slice(0, keys.length - 400).map((key) => cache.delete(key)));
  }
  return response;
}

// Mất mạng khi mở một trang chưa lưu: chuyển sang trang tra giá đã lưu (nếu có).
async function offlineNavigation(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(PRICE_CACHE);
    if (await cache.match(PRICE_PAGES[0])) return Response.redirect(PRICE_PAGES[0], 302);
    throw error;
  }
}

// Ưu tiên mạng. Chỉ khi mất mạng (fetch lỗi) mới trả bản đã lưu, kèm thời điểm lưu.
// Trả lỗi HTTP (như trang tra giá đang khóa) đúng như máy chủ, không thay bằng bản đã lưu.
async function networkFirst(request, key) {
  const cache = await caches.open(PRICE_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      const headers = new Headers(response.headers);
      headers.set("x-vtdd-saved-at", new Date().toISOString());
      headers.delete("content-encoding");
      const body = await response.clone().arrayBuffer();
      await cache.put(key, new Response(body, { status: 200, headers }));
    } else if (key === PRICE_API) {
      // Chỉ khi trang tra giá bị khóa mới bỏ cả bảng giá lẫn trang đã lưu, để lúc mất mạng không xem được giá cũ.
      // Lỗi máy chủ tạm thời thì giữ bản đã lưu.
      const payload = await response.clone().json().catch(() => null);
      if (payload && payload.code === "TRADEIN_LOCKED") await Promise.all([PRICE_API, ...PRICE_PAGES].map((item) => cache.delete(item)));
    }
    return response;
  } catch (error) {
    const saved = await cache.match(key);
    if (!saved) throw error;
    const headers = new Headers(saved.headers);
    headers.set("x-vtdd-offline", headers.get("x-vtdd-saved-at") || "");
    return new Response(await saved.arrayBuffer(), { status: 200, headers });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/fonts/") || url.pathname.startsWith("/brand/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (url.pathname === PRICE_API) {
    event.respondWith(networkFirst(request, PRICE_API));
    return;
  }
  if (request.mode === "navigate" && PRICE_PAGES.includes(url.pathname)) {
    event.respondWith(networkFirst(request, url.pathname));
    return;
  }
  if (request.mode === "navigate" && !url.pathname.startsWith("/api/")) {
    event.respondWith(offlineNavigation(request));
  }
});

self.addEventListener("message", (event) => {
  if (event.data === "VTDD_SW_VERSION") {
    event.source?.postMessage({ version: SW_VERSION });
  }
});

// Thông báo trên điện thoại. Nội dung do máy chủ gởi, luôn chung chung (không có IMEI hay mã PMH).
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/";
  event.waitUntil(self.registration.showNotification(data.title || "Viễn Thông Di Động", {
    body: data.body || "",
    tag: data.tag || "vtdd",
    icon: "/brand/vtdd-logo-v2.png",
    badge: "/brand/vtdd-logo-v2.png",
    data: { url },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const same = windows.find((client) => client.url === url);
    if (same) return same.focus();
    return self.clients.openWindow(url);
  })());
});
