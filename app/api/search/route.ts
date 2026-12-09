import { NextResponse, type NextRequest } from "next/server";
import { getHomeCmsItems } from "@/lib/home-cms-store";
import { searchDocs, type SearchableDoc } from "@/lib/portal-doc-search";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Chỉ lấy trang đã xuất bản, ngay tại máy chủ. Giữ 60 giây để không đọc lại kho nội dung mỗi lần gõ.
let cache: { at: number; docs: SearchableDoc[] } | undefined;
async function publishedDocs() {
  if (cache && Date.now() - cache.at < 60_000) return cache.docs;
  const items = await getHomeCmsItems();
  const docs = Object.values(items).filter(item => item.published && item.slug !== "demo")
    .map(item => ({ slug: item.slug, title: item.title, summary: item.summary, body: item.body, published: true }));
  cache = { at: Date.now(), docs };
  return docs;
}

export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 80);
  try {
    return NextResponse.json({ success: true, results: searchDocs(await publishedDocs(), query) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ success: false, results: [] }, { status: 503 });
  }
}
