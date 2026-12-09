import type { DatabaseSync } from "node:sqlite";
import { PmhError, type PmhActor } from "@/lib/pmh-contract";
import { readPmhAdminFile } from "@/lib/pmh-admin-files";
import { pmhDatabase, pmhTransaction } from "@/lib/pmh-database";
import { pmhModelColumns, type PmhModelList } from "@/lib/pmh-model-columns";
import { pmhEvent } from "@/lib/pmh-store";

type ModelTable = (string | number)[][];
type SavedList = { rows: ModelTable; updatedAt: string };
type Catalogs = Partial<Record<PmhModelList, SavedList>>;
const keyPrefix = "models:";

export function readPmhModelLists(db: DatabaseSync = pmhDatabase()): Catalogs {
  const results = db.prepare("SELECT key,value FROM pmh_settings WHERE key IN ('models:model_cu','models:model_moi')").all();
  return Object.fromEntries(results.map(result => [String(result.key).slice(keyPrefix.length), JSON.parse(String(result.value))]));
}

export function pmhModelListSummary(db: DatabaseSync = pmhDatabase()) {
  const catalogs = readPmhModelLists(db);
  return Object.fromEntries(Object.keys(pmhModelColumns).map(key => {
    const list = catalogs[key as PmhModelList];
    return [key, list ? { count: list.rows.length - 1, updatedAt: list.updatedAt } : null];
  }));
}

async function readModelList(kind: PmhModelList, input: Parameters<typeof readPmhAdminFile>[0]): Promise<ModelTable> {
  const columns = [...pmhModelColumns[kind]];
  const old = kind === "model_cu";
  const raw = await readPmhAdminFile(input, columns, columns, 25000);
  const kept = new Map<string, ModelTable[number]>();
  for (const [index, cells] of raw.entries()) {
    if (!cells.some(Boolean)) continue;
    const [name, extra] = cells;
    if (!name || name.length > 250 || extra.length > 120 || (!old && !extra)) {
      throw new PmhError(`Dòng ${index + 2} ${old ? "thiếu tên model hoặc ghi bộ nhớ quá dài" : "thiếu tên model hoặc thông tin hãng chưa đúng"}.`);
    }
    const identity = JSON.stringify([name.replace(/\s+/g, " ").toLowerCase(), old ? extra.replace(/\s+/g, "").toLowerCase() : ""]);
    const previous = kept.get(identity);
    if (previous) {
      if (!old && String(previous[1]).toLowerCase() !== extra.toLowerCase()) throw new PmhError(`Dòng ${index + 2} có model trùng nhưng khác hãng.`);
      continue;
    }
    kept.set(identity, [name, extra]);
  }
  if (!kept.size) throw new PmhError("Tập tin chưa có model để áp dụng.");
  return [columns, ...kept.values()];
}

export async function savePmhModelLists(actor:PmhActor, files: Partial<Record<PmhModelList, Parameters<typeof readPmhAdminFile>[0]>>, db: DatabaseSync = pmhDatabase()) {
  if (!actor.manage) throw new PmhError("Bạn chưa được cấp quyền thay danh sách model PMH.", 403);
  const kinds = (Object.keys(pmhModelColumns) as PmhModelList[]).filter(kind => files[kind]);
  if (!kinds.length) throw new PmhError("Xin chọn ít nhất một tập tin model.");
  const updatedAt = new Date().toISOString();
  const updates = await Promise.all(kinds.map(async kind => {
    const rows = await readModelList(kind, files[kind]!);
    return { key: keyPrefix + kind, value: JSON.stringify({ rows, updatedAt }), kind, count: rows.length - 1 };
  }));
  pmhTransaction(db, () => {
    const write = db.prepare("INSERT OR REPLACE INTO pmh_settings(key,value) VALUES(?,?)");
    for (const { key, value } of updates) write.run(key, value);
    pmhEvent(db, "MODELS", actor.id, "MODEL_LIST_REPLACED", { lists: updates.map(({ kind, count }) => ({ kind, count })) },
      { settingsRows: updates.map(({ key, value }) => ({ key, value })) });
  });
}
