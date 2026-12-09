import { gzipSync } from "node:zlib";
import { NextResponse, type NextRequest } from "next/server";
import { getTradeinSnapshot, publicTradeinData } from "@/lib/tradein-store";
import { getTradeinAccess } from "@/lib/tradein-control-store";
import { getTradeinGradeGuide } from "@/lib/tradein-grade-guide-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Bảng giá khá lớn (khoảng 400 KB); nén gzip để máy nhân viên tải nhanh hơn trên mạng di động.
function compressedJson(request: NextRequest, body: unknown) {
  const json = JSON.stringify(body);
  if (!/gzip/i.test(request.headers.get("accept-encoding") || "") || json.length < 2048) return NextResponse.json(body);
  return new NextResponse(gzipSync(json), { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Encoding": "gzip", Vary: "Accept-Encoding" } });
}

export async function GET(request: NextRequest) {
  try {
    const access = await getTradeinAccess();
    if (access.locked) return NextResponse.json({ success: false, code: "TRADEIN_LOCKED", status: { locked: true, message: access.message, priceUpdatedAt: "" } }, { status: 503 });
    const [snapshot, gradeGuide] = await Promise.all([getTradeinSnapshot(), getTradeinGradeGuide()]);
    if (!snapshot) return NextResponse.json({ success: false, message: "Bảng giá đang được cập nhật. Xin quay lại sau." }, { status: 503 });
    return compressedJson(request, { success: true, data: publicTradeinData(snapshot), gradeGuide: gradeGuide.descriptions });
  } catch {
    return NextResponse.json({ success: false, message: "Chưa tải được bảng giá. Xin thử lại sau." }, { status: 503 });
  }
}
