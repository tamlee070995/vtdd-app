import { headerKey } from "./tradein-fee-price-file";
import type { TradeinFeePreviewTransaction } from "./tradein-fee-preview";

function modelParts(name: string) {
  const text = headerKey(name).replace(/_/g, " ");
  const capacity = [...text.matchAll(/\b(?:(16|32|64|128|256|512|1024|2048)\s*(?:GB|G)|([12])\s*TB)\b/g)].at(-1);
  const storage = capacity && (capacity[1] ? Number(capacity[1]) : Number(capacity[2]) * 1024);
  const network = text.match(/\b([45])G\b/)?.[1];
  const family = text.replace(/^(?:DIEN THOAI|MAY TINH BANG)\s+/, "")
    .replace(/^(?:SAMSUNG\s+(?=GALAXY)|APPLE\s+(?=IPHONE|IPAD))/, "")
    .replace(/\b\d{1,2}\s*(?:GB)?\s*\+\s*(?=\d)/g, " ")
    .replace(/\b(?:(?:16|32|64|128|256|512|1024|2048)\s*(?:GB|G)|[12]\s*TB|[45]G)\b/g, " ")
    .replace(/\b(?:DONG|DEN|TRANG|XAM|BAC|XANH|TIM|DO|VANG|HONG|BLACK|WHITE|GRAY|GREY|SILVER|BRONZE|BLUE|GREEN|PURPLE|GOLD)\b/g, " ")
    .replace(/\b(?:SM[- ]?)?[A-Z]\d{3}[A-Z0-9]*\b/g, " ")
    .replace(/([A-Z])(?=\d)|([0-9])(?=[A-Z])/g, "$1$2 ")
    .replace(/[^A-Z0-9]+/g, " ").trim();
  return { family, storage, network };
}

export function feeModelSuggestions(tx: TradeinFeePreviewTransaction, grade: string, cache = new Map<string,ReturnType<typeof modelParts>>()) {
  function parts(name:string) {
    const cached = cache.get(name);
    if(cached)return cached;
    const parsed = modelParts(name);
    cache.set(name,parsed);
    return parsed;
  }
  const source = parts(tx.oldModel);
  if (!/\b\d+\b/.test(source.family)) return [];
  return tx.availableModels.filter(model => {
    if (!model.grades.some(value => value === grade)) return false;
    const candidate = parts(model.name);
    return candidate.family === source.family && (!source.storage || candidate.storage === source.storage)
      && (!source.network || candidate.network === source.network);
  }).map(model => model.name).sort((a,b)=>a.localeCompare(b,"vi",{numeric:true}));
}
