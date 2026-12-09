import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { notifyTopic } from "@/lib/push-notify";
import { adminCanAccessModule, adminHasAction, requireAdminApi } from "@/lib/admin-auth";
import { isSameOriginRequest } from "@/lib/request-origin";
import { TradeinDataError } from "@/lib/tradein-pricing";
import { getTradeinSnapshot, syncTradeinSource, tradeinSummary } from "@/lib/tradein-store";
import { getTradeinAccess, writeTradeinAccess } from "@/lib/tradein-control-store";
import { getTradeinGradeGuide, writeTradeinGradeGuide } from "@/lib/tradein-grade-guide-store";

export const dynamic = "force-dynamic";
// Chỉ báo khi giá thật sự đổi, không báo khi đồng bộ lại cùng một bảng giá.
function priceFingerprint(snapshot: Awaited<ReturnType<typeof getTradeinSnapshot>>) {
  return snapshot ? createHash("sha256").update(JSON.stringify([snapshot.oldProducts, snapshot.newProducts])).digest("hex") : "";
}
export const runtime = "nodejs";
export const maxDuration = 60;

function failure(error: unknown) {
  return NextResponse.json({ success: false, message: error instanceof TradeinDataError ? error.message : "Không kết nối được nguồn giá. Bản giá đã đồng bộ được giữ nguyên; xin thử lại." },
    { status: error instanceof TradeinDataError ? error.status : 503 });
}
export async function GET(req: NextRequest) {
  const { admin, response } = await requireAdminApi(req);
  if (response) return response;
  if (!adminCanAccessModule(admin, "tcdm") && !adminHasAction(admin, "reload-data", "tcdm") && !adminHasAction(admin, "settings-write", "tcdm")) return NextResponse.json({ success: false, message: "Không có quyền truy cập." }, { status: 403 });
  try {
    const [snapshot, access, gradeGuide] = await Promise.all([getTradeinSnapshot(), getTradeinAccess(), getTradeinGradeGuide()]);
    return NextResponse.json({ success: true, summary: tradeinSummary(snapshot), access, gradeGuide });
  }
  catch (error) { return failure(error); }
}
export async function POST(req: NextRequest) {
  const { admin, response } = await requireAdminApi(req);
  if (response) return response;
  if (!isSameOriginRequest(req)) return NextResponse.json({ success: false, message: "Yêu cầu không hợp lệ." }, { status: 403 });
  if (Number(req.headers.get("content-length") || 0) > 16384) return NextResponse.json({ success: false, message: "Yêu cầu quá lớn." }, { status: 413 });
  let payload: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 16384) return NextResponse.json({ success: false, message: "Yêu cầu quá lớn." }, { status: 413 });
    payload = JSON.parse(raw);
  }
  catch { return NextResponse.json({ success: false, message: "Yêu cầu không hợp lệ." }, { status: 400 }); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return NextResponse.json({ success: false, message: "Yêu cầu không hợp lệ." }, { status: 400 });
  const input = payload as Record<string, unknown>;
  if (input.action === "SET_GRADE_GUIDE") {
    if (!adminHasAction(admin, "settings-write", "tcdm")) return NextResponse.json({ success: false, message: "Không có quyền sửa định nghĩa phân loại máy." }, { status: 403 });
    try {
      const gradeGuide = await writeTradeinGradeGuide(input, admin!.name || admin!.maNV);
      return NextResponse.json({ success: true, gradeGuide, message: "Đã lưu định nghĩa Loại 1–5. Người dùng sẽ thấy khi mở lại trang tra giá." });
    } catch (error) { return failure(error); }
  }
  if (input.action === "SET_ACCESS" || input.action === "SET_SCHEDULE") {
    if (!adminHasAction(admin, "settings-write", "tcdm")) return NextResponse.json({ success: false, message: "Không có quyền đóng/mở trang tra giá." }, { status: 403 });
    try {
      const access = await writeTradeinAccess(input, admin!.name || admin!.maNV);
      return NextResponse.json({ success: true, access, message: input.action === "SET_SCHEDULE" ? access.schedule ? "Đã lưu lịch khóa / mở trang theo giờ Việt Nam." : "Đã hủy lịch hẹn. Trạng thái hiện tại được giữ nguyên." : input.keepSchedule === true ? "Đã lưu thông báo." : access.locked ? "Đã tạm khóa trang tra giá. Lịch hẹn cũ đã được hủy." : "Đã mở lại trang tra giá. Lịch hẹn cũ đã được hủy." });
    } catch (error) { return failure(error); }
  }
  if (!adminHasAction(admin, "reload-data", "tcdm")) return NextResponse.json({ success: false, message: "Không có quyền đồng bộ giá." }, { status: 403 });
  if ((input.action && input.action !== "SYNC") || typeof input.version !== "string" || input.version.length > 80) {
    return NextResponse.json({ success: false, message: "Xin tải lại trạng thái bảng giá." }, { status: 400 });
  }
  try {
    const previous = await getTradeinSnapshot();
    const snapshot = await syncTradeinSource(input.version, admin!.name || admin!.maNV);
    if (priceFingerprint(previous) !== priceFingerprint(snapshot)) {
      void notifyTopic("price", { title: "Bảng giá thu cũ đổi mới vừa cập nhật", body: "Mở trang tra giá để xem giá mới.", url: "/tra-gia-thu-cu", tag: "vtdd-price" }).catch(() => {});
    }
    return NextResponse.json({ success: true, summary: tradeinSummary(snapshot), message: "Đã đồng bộ và cập nhật bảng giá công khai." });
  } catch (error) { return failure(error); }
}
