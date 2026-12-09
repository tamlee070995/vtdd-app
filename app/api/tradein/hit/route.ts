import { NextResponse, type NextRequest } from "next/server";
import { getTradeinSnapshot } from "@/lib/tradein-store";
import { getClientIpFromHeaders } from "@/lib/firewall";
import { isSameOriginRequest } from "@/lib/request-origin";
import { acceptTradeinHit, recordTradeinHit } from "@/lib/tradein-stats";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Danh sách máy hợp lệ, giữ 5 phút để không tải lại bảng giá mỗi lượt tra.
let cache: { at: number; models: Map<string, { key: string; label: string }> } | undefined;
async function models() {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.models;
  const snapshot = await getTradeinSnapshot();
  const map = new Map((snapshot?.oldProducts ?? []).map(product => {
    const label = product.storage ? `${product.model} · ${product.storage}` : product.model;
    // Mã máy đổi theo thứ tự dòng mỗi lần đồng bộ, nên đếm theo tên + dung lượng.
    return [product.id, { key: `${product.brand}|${product.model}|${product.storage}`.toLowerCase(), label }];
  }));
  cache = { at: Date.now(), models: map };
  return map;
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ success: false }, { status: 403 });
  try {
    const body = await request.json().catch(() => null) as { id?: unknown } | null;
    const id = typeof body?.id === "string" ? body.id.slice(0, 40) : "";
    const model = id ? (await models()).get(id) : undefined;
    if (!model) return NextResponse.json({ success: false }, { status: 400 });
    if (acceptTradeinHit(getClientIpFromHeaders(request.headers) || "unknown", model.key)) recordTradeinHit(model.key, model.label);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false }, { status: 503 });
  }
}
