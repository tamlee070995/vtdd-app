import { NextResponse, type NextRequest } from "next/server";
import { adminCanAccessModule, requireAdminApi } from "@/lib/admin-auth";
import { readTradeinStats } from "@/lib/tradein-stats";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const { admin, response } = await requireAdminApi(request);
  if (response) return response;
  if (!adminCanAccessModule(admin, "tcdm")) return NextResponse.json({ success: false, message: "Không có quyền truy cập." }, { status: 403 });
  try {
    return NextResponse.json({ success: true, stats: readTradeinStats(Number(request.nextUrl.searchParams.get("days")) || 30) });
  } catch {
    return NextResponse.json({ success: false, message: "Chưa đọc được số liệu lượt tra giá." }, { status: 503 });
  }
}
