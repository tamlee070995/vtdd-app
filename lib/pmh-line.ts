import "server-only";
import { PmhError, type PmhActor } from "@/lib/pmh-contract";
import { decryptPmhPayload, encryptPmhPayload } from "@/lib/pmh-crypto";
import { pmhDatabase, pmhTransaction } from "@/lib/pmh-database";
import { pmhEvent } from "@/lib/pmh-store";

const key = "line_credentials";
type PmhLine = { token: string; recipient: string };

export function pmhLineCredentials(base: Record<string,string>, db = pmhDatabase()): PmhLine {
  const row = db.prepare("SELECT value FROM pmh_settings WHERE key=?").get(key);
  return row ? JSON.parse(decryptPmhPayload(String(row.value))) : { token: base.LINE_TOKEN || "", recipient: base.LINE_ADM_ID || "" };
}

export function savePmhLine(actor: PmhActor, base: Record<string,string>, input: { token?: unknown; recipient?: unknown }, db = pmhDatabase()) {
  if (!actor.manage) throw new PmhError("Bạn chưa được cấp quyền cài đặt LINE cho PMH.", 403);
  const token = typeof input?.token === "string" ? input.token.trim() : "";
  const recipient = typeof input?.recipient === "string" ? input.recipient.trim() : "";
  if ((!token && !recipient) || (token && !/^[\x21-\x7e]{16,512}$/.test(token)) || (recipient && !/^[CUR][a-f0-9]{32}$/i.test(recipient))) {
    throw new PmhError("Xin nhập Token hoặc mã nhóm LINE đúng định dạng.");
  }
  pmhTransaction(db, () => {
    const before = pmhLineCredentials(base, db);
    const credentials = { token: token || before.token, recipient: recipient || before.recipient };
    if (!credentials.token || !credentials.recipient) throw new PmhError("Cần có đủ Token và mã nhóm LINE.");
    const value = encryptPmhPayload(JSON.stringify(credentials));
    db.prepare("INSERT OR REPLACE INTO pmh_settings(key,value) VALUES(?,?)").run(key,value);
    pmhEvent(db, "LINE", actor.id, "LINE_SETTINGS_UPDATED", {}, { settingsRows: [{ key, value }] });
  });
}

export async function inspectPmhLine(actor: PmhActor, credentials: PmhLine, action: "check" | "quota" | "test") {
  if (!actor.manage) throw new PmhError("Bạn chưa được cấp quyền quản lý LINE.", 403);
  if (!credentials.token || !credentials.recipient) throw new PmhError("Chưa cài đặt đủ Token và nơi nhận LINE.");
  if (action === "test") {
    await lineRequest("/v2/bot/message/push", credentials.token, {
      to: credentials.recipient, messages: [{type:"text",text:"PMH · Tin thử kết nối từ trang quản trị."}],
    });
    return { message: "Đã gởi tin thử đến nơi nhận LINE." };
  }
  if (action === "quota") {
    const [limit, usage] = await Promise.all([
      lineRequest("/v2/bot/message/quota",credentials.token),
      lineRequest("/v2/bot/message/quota/consumption",credentials.token),
    ]);
    return { used: Number(usage.totalUsage), limit: limit.type==="limited" ? Number(limit.value) : null };
  }
  await lineRequest("/v2/bot/info",credentials.token);
  return { message: "Đã xác nhận kết nối với LINE." };
}

async function lineRequest(path: string, token: string, payload?: object) {
  try {
    const response = await fetch("https://api.line.me" + path, {
      method: payload ? "POST" : "GET", redirect:"error",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new PmhError(`LINE trả về mã ${response.status}. Xin kiểm tra Token và nơi nhận.`, 502);
    return await response.json();
  } catch (error) {
    if (error instanceof PmhError) throw error;
    throw new PmhError("Chưa kết nối được LINE. Xin thử lại.", 502);
  }
}
