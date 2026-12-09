import { LEGACY_PMH_PATH, PMH_PATH } from "./pmh-path";

export class RequestJsonError extends Error {
  constructor(message: string, public readonly code?: string) {
    super(message);
    this.name = "RequestJsonError";
  }
}

export function clientErrorMessage(error: unknown, fallback = "Không thực hiện được thao tác.") {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "Mất kết nối mạng. Kiểm tra WiFi hoặc dữ liệu di động rồi thử lại.";
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return "Kết nối mất quá lâu. Xin kiểm tra trạng thái rồi thử lại.";
    if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return "Không kết nối được máy chủ. Xin kiểm tra mạng rồi thử lại.";
    return error.message || fallback;
  }
  return fallback;
}

export async function requestJson<T extends { success?: boolean; message?: string }>(url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) controller.abort();
  init.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await fetch(url, { cache: "no-store", ...init, signal: controller.signal });
    const data = await response.json().catch(() => null);
    if (data?.code === "STAFF_SETUP_REQUIRED" && typeof window !== "undefined") {
      window.location.assign([PMH_PATH, LEGACY_PMH_PATH].includes(data.redirectTo) ? PMH_PATH : "/admin/setup");
      throw new Error(data.message || "Xin cập nhật thông tin bảo mật.");
    }
    if (!data && response.status === 504) throw new Error("Máy chủ xử lý quá lâu. Xin kiểm tra trạng thái rồi thử lại.");
    if (!data && response.status === 413) throw new Error("Dữ liệu trả về quá lớn. Xin tải lại trang để dùng bản mới.");
    if (!response.ok || !data?.success) {
      const message = data?.message || (response.status === 401 ? "Phiên đăng nhập đã hết hạn. Xin đăng nhập lại." : "Máy chủ chưa trả về kết quả. Xin thử lại.");
      throw new RequestJsonError(message, typeof data?.code === "string" ? data.code : undefined);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", abort);
  }
}
