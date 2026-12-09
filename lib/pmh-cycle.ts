import type { DatabaseSync } from "node:sqlite";
import { PmhError } from "@/lib/pmh-contract";
import { pmhDatabase } from "@/lib/pmh-database";

export type PmhCycleDates = { month: string; start: string; end: string; dailyStart: string; dailyEnd: string };
export type PmhCycle = PmhCycleDates & {
  stores: [code: string, name: string, event: string][];
  employees: [code: string, name: string, store: string][];
  purgedAt?: string;
  purgedCount?: number;
};

const utc7 = 7 * 60 * 60 * 1000;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
export const currentCycleKey = "monthly_current";
export const cycleKey = (month: string) => "monthly:" + month;

export function pmhCycleDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const local = Date.parse(value + "Z");
  return Number.isFinite(local) && new Date(local).toISOString().slice(0, 16) === value ? local - utc7 : NaN;
}

export function readPmhCycle(db = pmhDatabase(), month?: string): PmhCycle | null {
  const find = db.prepare("SELECT value FROM pmh_settings WHERE key=?");
  const id = month ?? find.get(currentCycleKey)?.value;
  if (!id) return null;
  const row = find.get(cycleKey(String(id)));
  if (!row) throw new PmhError("Chưa đọc được đợt PMH. Xin nhờ quản trị kiểm tra.", 503);
  return JSON.parse(String(row.value));
}

export function pmhCycleStatus(cycle: PmhCycleDates, at = Date.now()) {
  if (at >= pmhCycleDate(cycle.end)) return "ended";
  if (at < pmhCycleDate(cycle.start)) return "upcoming";
  const minute = new Date(at + utc7).toISOString().slice(11, 16);
  const { dailyStart, dailyEnd } = cycle;
  if (dailyStart && !(dailyStart <= dailyEnd ? minute >= dailyStart && minute <= dailyEnd : minute >= dailyStart || minute <= dailyEnd)) return "daily-closed";
  return "open";
}

export function assertPmhCycleOpen(db: DatabaseSync, month: string, submission = false) {
  const cycle = readPmhCycle(db);
  if ((cycle?.month ?? "") !== month) throw new PmhError("Hồ sơ thuộc đợt PMH khác.", 409, "PMH_CYCLE_CHANGED");
  if (!cycle) return;
  const status = pmhCycleStatus(cycle);
  if (status === "upcoming" || status === "ended" || (submission && status === "daily-closed")) {
    throw new PmhError(status === "daily-closed" ? `Giờ nhận hồ sơ từ ${cycle.dailyStart} đến ${cycle.dailyEnd}, giờ Việt Nam.` :
      status === "ended" ? "Đợt PMH đã kết thúc." : "Đợt PMH chưa bắt đầu.", 409, "PMH_WINDOW_CLOSED");
  }
}

export function validatePmhCycle(input: PmhCycleDates, storeRows: unknown, employeeRows: unknown, now: number): PmhCycle {
  if (!input || typeof input.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw new PmhError("Xin chọn tháng chạy chương trình.");
  const { month, start, end, dailyStart, dailyEnd } = input;
  if (typeof start !== "string" || typeof end !== "string" || !start.startsWith(month + "-") || !end.startsWith(month + "-")
    || !(pmhCycleDate(start) < pmhCycleDate(end)) || !(pmhCycleDate(end) > now)) {
    throw new PmhError("Xin chọn giờ bắt đầu và kết thúc trong tháng đã chọn. Giờ kết thúc phải tới sau giờ hiện tại.");
  }
  if (typeof dailyStart !== "string" || typeof dailyEnd !== "string" || Boolean(dailyStart) !== Boolean(dailyEnd)
    || (dailyStart && (!clock.test(dailyStart) || !clock.test(dailyEnd)))) throw new PmhError("Xin nhập đủ hai mốc giờ nhận hồ sơ trong ngày, hoặc để trống cả hai.");
  if (!Array.isArray(storeRows) || !Array.isArray(employeeRows) || !storeRows.length || storeRows.length > 25000
    || !employeeRows.length || employeeRows.length > 150000) throw new PmhError("Cần đủ danh sách siêu thị và nhân viên. Tối đa 25 ngàn siêu thị và 150 ngàn nhân viên.");
  const isCode = (value: string) => /^\d{1,15}$/.test(value);
  function cells(row: unknown, line: number, label: string) {
    if (!Array.isArray(row) || row.length < 2 || row.length > 3 || row.some(cell => typeof cell !== "string" || cell.length > 250)) {
      throw new PmhError(`${label} dòng ${line} chưa đúng định dạng.`);
    }
    return [row[0].trim(), row[1].trim(), (row[2] ?? "").trim()] as [string, string, string];
  }
  const storeCodes = new Set<string>();
  const stores = storeRows.map((row, i) => {
    const line = cells(row, i + 2, "Siêu thị");
    if (!isCode(line[0]) || !line[1] || (line[2] && line[2].toLowerCase() !== "event") || storeCodes.has(line[0])) {
      throw new PmhError(`Siêu thị dòng ${i + 2} có mã trùng, thiếu tên hoặc cột Event chưa đúng.`);
    }
    storeCodes.add(line[0]);
    return line;
  });
  const pairs = new Set<string>();
  const employees = employeeRows.map((row, i) => {
    const line = cells(row, i + 2, "Nhân viên");
    const pair = line[0] + ":" + line[2];
    if (!isCode(line[0]) || !line[1] || !storeCodes.has(line[2]) || pairs.has(pair)) {
      throw new PmhError(`Nhân viên dòng ${i + 2} có mã trùng trong cùng siêu thị, thiếu tên hoặc mã siêu thị chưa có trong danh sách.`);
    }
    pairs.add(pair);
    return line;
  });
  return { month, start, end, dailyStart, dailyEnd, stores, employees };
}
