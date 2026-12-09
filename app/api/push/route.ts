import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/request-origin";
import { currentPmhActor } from "@/lib/pmh-auth";
import { pushSubscriptionActor, deletePushSubscription, isValidSubscription, readPushSubscription, savePushSubscription, vapidPublicKey, type PushTopic } from "@/lib/push-notify";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fail = (message: string, status: number) => NextResponse.json({ success: false, message }, { status });

export async function GET() {
  try { return NextResponse.json({ success: true, publicKey: vapidPublicKey() }); }
  catch { return fail("Chưa bật được thông báo trên máy chủ.", 503); }
}

/**
 * action "subscribe": lưu đăng ký với các chủ đề (price, pmh). Chủ đề pmh gắn với Mã NV của phiên PMH hiện tại,
 * lấy tại máy chủ, để chỉ người lập hồ sơ nhận kết quả hồ sơ của mình.
 * action "status": cho biết thiết bị đang nhận những chủ đề nào. action "unsubscribe": bỏ đăng ký.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return fail("Yêu cầu không hợp lệ.", 403);
  const body = await request.json().catch(() => null) as { action?: string; subscription?: unknown; endpoint?: unknown; topics?: unknown } | null;
  try {
    if (body?.action === "status" || body?.action === "unsubscribe") {
      const endpoint = typeof body.endpoint === "string" ? body.endpoint.slice(0, 1000) : "";
      if (!endpoint) return fail("Thiếu thông tin thiết bị.", 400);
      if (body.action === "unsubscribe") { deletePushSubscription(endpoint); return NextResponse.json({ success: true }); }
      return NextResponse.json({ success: true, state: readPushSubscription(endpoint) });
    }
    if (body?.action !== "subscribe" || !isValidSubscription(body.subscription)) return fail("Thông tin đăng ký không hợp lệ.", 400);
    const requested = Array.isArray(body.topics) ? body.topics : [];
    const topics = (["price", "pmh"] as PushTopic[]).filter(topic => requested.includes(topic));
    if (!topics.length) return fail("Xin chọn loại thông báo.", 400);
    let actor: string | null = null;
    if (topics.includes("pmh")) {
      try { actor = (await currentPmhActor(request)).id; }
      catch {
        // Thiết bị đã bật thông báo hồ sơ trước đó: giữ nguyên Mã NV cũ khi chỉ đổi chủ đề khác.
        actor = pushSubscriptionActor(body.subscription.endpoint);
        if (!actor) return fail("Xin vào công cụ Hỗ trợ PMH trước khi bật thông báo hồ sơ.", 401);
      }
    }
    savePushSubscription(body.subscription, topics, actor);
    return NextResponse.json({ success: true, state: { topics, pmh: Boolean(actor) } });
  } catch {
    return fail("Chưa lưu được đăng ký thông báo. Xin thử lại.", 503);
  }
}
