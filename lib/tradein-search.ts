import { normalizeTradeinText, tradeinMatches } from "./tradein-pricing";

const collator = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });

export function suggestTradeinProducts<T extends { brand: string; model: string; storage?: string }>(products: T[], query: string, limit = 12) {
  const needle = normalizeTradeinText(query);
  if (!needle) return { products: [] as T[], total: 0 };
  const found = products.filter(product => tradeinMatches(product, needle));
  const ranked = found.map(product => {
    const model = normalizeTradeinText(product.model);
    // Tên máy không kèm dung lượng, để "IPHONE 13_128G" đứng trước "IPHONE 13 MINI_128G".
    const base = normalizeTradeinText(String(product.model).replace(/_[^_]*$/, ""));
    const score = model === needle ? 0 : model.startsWith(needle) ? 1 : model.includes(needle) ? 2 : 3;
    return { product, score, extra: base.startsWith(needle) ? base.length - needle.length : base.length };
  });
  ranked.sort((a, b) => a.score - b.score || a.extra - b.extra || collator.compare(a.product.model, b.product.model));
  return { products: ranked.slice(0, limit).map(item => item.product), total: found.length };
}
