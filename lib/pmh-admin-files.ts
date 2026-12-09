import { PmhError } from "@/lib/pmh-contract";
import { headerKey, readFeeTable } from "@/lib/tradein-fee-price-file";

type ImportFile = { name: string; data: string };

export async function readPmhAdminFile(input: ImportFile, required: string[], columns: string[], limit: number, codeColumns: string[] = []) {
  if (!input || typeof input.name !== "string" || !/\.(xlsx|csv|tsv)$/i.test(input.name)
    || typeof input.data !== "string" || input.data.length > 5_600_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.data)) {
    throw new PmhError("Xin chọn tập tin XLSX, CSV hoặc TSV, tối đa 4 MB.");
  }
  const file = new File([Uint8Array.from(Buffer.from(input.data,"base64"))], input.name);
  try {
    const rows = await readFeeTable(file, required, limit);
    return rows.map(row => columns.map(column => {
      const value = row.values[headerKey(column)];
      if (typeof value === "number" && codeColumns.includes(column) && !Number.isSafeInteger(value)) {
        throw new Error(`Dòng ${row.number}: xin để cột ${column} dạng văn bản để tránh đổi mã.`);
      }
      return String(value ?? "").trim();
    }));
  } catch (cause) {
    throw new PmhError(cause instanceof Error ? cause.message : "Chưa đọc được tập tin PMH.");
  }
}
