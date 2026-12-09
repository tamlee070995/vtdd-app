import { parseDelimitedImport } from "./staff-import";
import { readDongNumber } from "./dong-amount";
import { feePriceHeaders, feePriceKey, gradeKeys, type FeePriceCell, type FeePriceScope, type FeePriceSheet } from "./tradein-fee-price-types";
import { FeeWorkflowError } from "./tradein-fee-workflow";

export const FEE_PRICE_FILE_LIMIT = 4 * 1024 * 1024;
export const FEE_DATA_FILE_LIMIT = 20 * 1024 * 1024;
const maxRows = 25_000;
const workbookLimit = 40 * 1024 * 1024;

function checkWorkbookSize(bytes: Buffer, limit=workbookLimit) {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) { end = at; break; }
  }
  if (end < 0) throw new FeeWorkflowError("Tập tin Excel chưa đúng định dạng XLSX.");
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const directoryEnd = at + bytes.readUInt32LE(end + 12);
  if (count > 512 || directoryEnd > end) throw new FeeWorkflowError("Tập tin Excel vượt quá giới hạn đọc.");
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > directoryEnd || bytes.readUInt32LE(at) !== 0x02014b50) throw new FeeWorkflowError("Tập tin Excel chưa đúng định dạng XLSX.");
    total += bytes.readUInt32LE(at + 24);
    if (total > limit) throw new FeeWorkflowError("Tập tin Excel vượt quá giới hạn đọc.");
    at += 46 + bytes.readUInt16LE(at + 28) + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  if (at !== directoryEnd) throw new FeeWorkflowError("Tập tin Excel chưa đúng định dạng XLSX.");
}

type Sheet = { name: string; rows: { number: number; values: (string | number)[] }[] };

export function headerKey(value: string | number) {
  return feePriceKey(String(value)).normalize("NFD").replace(/\p{M}/gu, "").replace(/Đ/g, "D").replace(/\s*-\s*/g, "-");
}

async function readSheets(file: File, required: string[][], limit=workbookLimit, dateTimeColumn?: string) {
  const bytes = Buffer.from(await file.arrayBuffer());
  if (/\.xlsx$/i.test(file.name)) {
    checkWorkbookSize(bytes,limit);
    try {
      const { Workbook } = await import("exceljs");
      const book = new Workbook();
      await book.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      for (const sheet of book.worksheets) {
        let dateColumn = -1;
        const cellValue = (number: number, column: number) => {
          const cell = sheet.getCell(number, column);
          if(cell.value instanceof Date) {
            const iso = cell.value.toISOString();
            return column === dateColumn ? iso : iso.slice(0,10);
          }
          return typeof cell.value === "number" ? cell.value : cell.text.trim();
        };
        // ExcelJS scans all populated rows whenever columnCount is read.
        const columnCount = sheet.columnCount;
        if (columnCount > 100) continue;
        const rowValues = (number: number) => Array.from({ length: columnCount }, (_, i) => cellValue(number, i + 1));
        const headers=rowValues(1).map(headerKey);
        if(required.length&&!required.some(keys=>keys.every(name=>headers.includes(name))))continue;
        if (dateTimeColumn) dateColumn = headers.indexOf(headerKey(dateTimeColumn)) + 1;
        if (sheet.rowCount > maxRows+1) throw new FeeWorkflowError("Mỗi bảng chỉ nhận tối đa 25 ngàn dòng.");
        const rows: Sheet["rows"] = [];
        sheet.eachRow(row => rows.push({ number: row.number, values: rowValues(row.number) }));
        return { name: sheet.name, rows } satisfies Sheet;
      }
      return { name: "", rows: [] } satisfies Sheet;
    } catch (cause) {
      if (cause instanceof FeeWorkflowError) throw cause;
      throw new FeeWorkflowError("Chưa đọc được tập tin Excel. Xin lưu lại dưới dạng XLSX rồi thử lại.");
    }
  }
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new FeeWorkflowError("Xin chọn tập tin CSV, TSV hoặc XLSX.");
  let contents: string;
  try {
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    contents = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new FeeWorkflowError("Xin lưu CSV theo mã chữ UTF-8 hoặc dùng tập tin XLSX.");
  }
  return { name: "", rows: parseDelimitedImport(contents).map((values, i) => ({ number: i + 1, values })) } satisfies Sheet;
}

export function amount(value: string | number, line: number, column: string): number | null {
  if (/^[-–—]?$/.test(String(value).trim())) return null;
  const numeric = readDongNumber(value);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 10_000_000_000) {
    throw new FeeWorkflowError(`Dòng ${line}, cột ${column} phải là số tiền hợp lệ, từ 0 tới 10 tỷ đồng.`);
  }
  return Math.round(numeric);
}

export async function readFeeTable(file:File, required: string[], limit=25000, options:{alternative?:string[];large?:boolean;dateTimeColumn?:string}={}) {
  const max=options.large?FEE_DATA_FILE_LIMIT:FEE_PRICE_FILE_LIMIT;
  if(!file.size||file.size>max) throw new FeeWorkflowError(`Xin chọn tập tin trong giới hạn ${max/1024/1024} MB.`);
  const {rows}=await readSheets(file,[required,...(options.alternative?[options.alternative]:[])].map(fields=>fields.map(headerKey)),
    options.large?160*1024*1024:workbookLimit, options.dateTimeColumn);
  const headers=rows[0]?.values.map(headerKey)??[];
  const missing=required.filter(field=>!headers.includes(headerKey(field)));
  if(missing.length&&!options.alternative?.every(field=>headers.includes(headerKey(field)))) throw new FeeWorkflowError("Thiếu cột "+missing.join(", ")+".");
  if(rows.length<2||rows.length-1>limit) throw new FeeWorkflowError(`Tập tin cần từ 1 tới ${limit} dòng dữ liệu.`);
  return rows.slice(1).map(({number,values})=>({number, values:Object.fromEntries(headers.map((field,index)=>[field,values[index]??""]))}));
}

export async function readFeePriceFile(file: File, scope: FeePriceScope): Promise<FeePriceSheet> {
  if (!file.size || file.size > FEE_PRICE_FILE_LIMIT) throw new FeeWorkflowError("Xin chọn tập tin bảng giá trong giới hạn 4 MB.");
  const headers = feePriceHeaders(scope.kind, scope.gradeCount);
  const keys = headers.map(headerKey);
  const { rows } = await readSheets(file, [keys]);
  const index = rows[0]?.values.map(headerKey) ?? [];
  const missing = headers.filter(header => !index.includes(headerKey(header)));
  if (missing.length) throw new FeeWorkflowError(`Thiếu cột ${missing.join(", ")}. Xin coi tập tin mẫu.`);
  if (keys.some(key => index.indexOf(key) !== index.lastIndexOf(key))) throw new FeeWorkflowError("Có tiêu đề cột bắt buộc bị trùng.");
  if (rows.length > maxRows + 1) throw new FeeWorkflowError("Mỗi bảng chỉ nhận tối đa 25 ngàn dòng.");
  const columns = keys.map(key => index.indexOf(key));
  const records: FeePriceCell[] = [];
  const seen = new Set<string>();
  let emptyPrice = 0;
  let repeatedSku = 0;
  for (const row of rows.slice(1)) {
    const values = columns.map(column => row.values[column] ?? "");
    if (values.every(value => value === "")) continue;
    const key = String(values[0]).trim();
    const normalized = feePriceKey(key);
    if (!normalized || normalized.length > 180) throw new FeeWorkflowError(`Dòng ${row.number} thiếu mã hoặc tên model hợp lệ.`);
    if (seen.has(normalized)) {
      if (scope.kind === "model") throw new FeeWorkflowError(`Dòng ${row.number} bị trùng tên model ${key}.`);
      repeatedSku++;
      continue;
    }
    seen.add(normalized);
    if (scope.kind === "list") {
      const price = amount(values[2], row.number, headers[2]);
      if (!price) emptyPrice++;
      records.push({ key, name: String(values[1]).trim().slice(0, 180), amount: price ?? 0 });
      continue;
    }
    const grades = gradeKeys(scope.gradeCount);
    const prices = grades.map((_, index) => amount(values[index + 1], row.number, headers[index + 1]));
    if (prices.every(value => value === null)) throw new FeeWorkflowError(`Dòng ${row.number} chưa có giá cho loại máy nào.`);
    const mwg = grades.map((_, index) => {
      const column = index + 1 + grades.length;
      return amount(values[column], row.number, headers[column]) ?? 0;
    });
    records.push({ key, name: key, amount: 0, prices, mwg });
  }
  if (!records.length || (scope.kind === "list" && records.length === emptyPrice)) throw new FeeWorkflowError("Tập tin chưa có dòng giá dùng được.");
  const warnings = emptyPrice ? [`${emptyPrice} mã giá trống hoặc bằng 0 sẽ báo chưa có giá niêm yết.`] : [];
  if (repeatedSku) warnings.push(`${repeatedSku} dòng trùng mã sản phẩm. Mỗi mã dùng dòng xuất hiện đầu tiên.`);
  if (scope.gradeCount === 5 && index.includes(headerKey("LOẠI 5+"))) warnings.push("Cột Loại 5+ trong tập tin sẽ được bỏ qua.");
  return { cells: records, warnings };
}
