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

export function parseRecentLookups(value: string): RecentLookup[] {
  try {
    const items: unknown = JSON.parse(value);
    return Array.isArray(items) ? items.filter((item): item is RecentLookup =>
      typeof item?.id === "string" && typeof item.model === "string" &&
      (item.storage === undefined || typeof item.storage === "string") &&
      (item.newId === undefined || typeof item.newId === "string"),
    ).slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function rememberTradeinLookup({ id, model, storage }: RecentLookup, newId?: string) {
  try {
    const recent = parseRecentLookups(recentLookupsSnapshot()).filter(item => item.id !== id);
    window.localStorage.setItem(storageKey, JSON.stringify([{ id, model, storage, newId }, ...recent].slice(0, 5)));
  } catch {
    // The lookup still works when browser storage is unavailable.
  }
}

export function subscribeToRecentLookups(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("pageshow", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("pageshow", onChange);
  };
}
