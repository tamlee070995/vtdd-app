export type RecentLookup = { id: string; model: string; storage?: string; newId?: string };

const storageKey = "ict_recent_lookups";
export const tradeinLookupPath = "/tra-gia-thu-cu";

export function tradeinLookupHref({ id, newId }: Pick<RecentLookup, "id" | "newId">) {
  const params = new URLSearchParams({ model: id });
  if (newId) params.set("doi-len", newId);
  return `${tradeinLookupPath}?${params}`;
}

export function recentLookupsSnapshot() {
  try {
    return window.localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

export function parseRecentLookups(value: string, limit = 5): RecentLookup[] {
  try {
    const items: unknown = JSON.parse(value);
    return Array.isArray(items) ? items.filter((item): item is RecentLookup =>
      typeof item?.id === "string" && typeof item.model === "string" &&
      (item.storage === undefined || typeof item.storage === "string") &&
      (item.newId === undefined || typeof item.newId === "string"),
    ).slice(0, limit) : [];
  } catch {
    return [];
  }
}

const changeEvent = "vtdd-lookups-changed";
function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event(changeEvent));
  } catch {
    // The lookup still works when browser storage is unavailable.
  }
}

export function rememberTradeinLookup({ id, model, storage }: RecentLookup, newId?: string) {
  const recent = parseRecentLookups(recentLookupsSnapshot()).filter(item => item.id !== id);
  const next = [{ id, model, storage, newId }, ...recent].slice(0, 5);
  if (JSON.stringify(next) !== JSON.stringify(parseRecentLookups(recentLookupsSnapshot()))) write(storageKey, next);
}

// Máy ghim: lưu trên từng trình duyệt, tối đa 8 máy, không gởi về máy chủ.
export const PINNED_LOOKUP_LIMIT = 8;
const pinnedKey = "vtdd_pinned_lookups";
export function pinnedLookupsSnapshot() {
  try {
    return window.localStorage.getItem(pinnedKey) ?? "";
  } catch {
    return "";
  }
}
export function parsePinnedLookups(value: string): RecentLookup[] {
  return parseRecentLookups(value, PINNED_LOOKUP_LIMIT).map(({ id, model, storage }) => ({ id, model, storage }));
}
const readPinned = () => parsePinnedLookups(pinnedLookupsSnapshot());
/** Ghim hoặc bỏ ghim; trả về true nếu máy đang được ghim sau khi bấm. */
export function togglePinnedLookup({ id, model, storage }: RecentLookup) {
  const pinned = readPinned();
  if (pinned.some(item => item.id === id)) { write(pinnedKey, pinned.filter(item => item.id !== id)); return false; }
  write(pinnedKey, [{ id, model, storage }, ...pinned].slice(0, PINNED_LOOKUP_LIMIT));
  return true;
}
/** Bỏ các máy ghim không còn trong bảng giá. */
export function prunePinnedLookups(validIds: Iterable<string>) {
  const valid = new Set(validIds), pinned = readPinned(), kept = pinned.filter(item => valid.has(item.id));
  if (kept.length !== pinned.length) write(pinnedKey, kept);
}

export function subscribeToRecentLookups(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("pageshow", onChange);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("pageshow", onChange);
    window.removeEventListener(changeEvent, onChange);
  };
}
