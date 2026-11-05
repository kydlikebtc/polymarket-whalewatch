import { guardExpensive } from "../../../../lib/apiGuard";
import { toEventCard, VIEW_NOTICE } from "../../../../lib/contractViews";
import { openDb } from "../../../../lib/db";
import {
  buildEventView,
  EVENT_FLOW_WALLETS,
  EVENT_LIMITS,
  EVENT_WALLET_LEGS,
  eventRules,
  normalizeEventSlug,
} from "../../../../lib/eventView";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 站内事件页(/event/[slug],第二轮 N3)。拼装在 lib/eventView,响应形状与对外的
// /api/event-card/{slug} 是同一个投影(lib/contractViews 的 toEventCard):同一个
// 事件,网页和订阅方读到的是同一份东西。
//
// 一次冷读 = 1 次 gamma 事件查询(进程内 60 秒)+ 扫描器的 24 小时大额窗口(与
// /api/scan 共用缓存,扫描器默认档暖着时零新增)。slug 是访客给的文本,所以按 IP
// 限流(与 /api/scan、/api/market/resolve 同一档),全站上限与对外端点共用一个桶。
// 只读本地表的三块(持仓、未平仓量、告警)不打上游。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug: raw } = await params;
  const slug = normalizeEventSlug(raw);
  if (!slug) {
    return Response.json({ error: "invalid event slug" }, { status: 400 });
  }
  const limited = guardExpensive(req, "event", EVENT_LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const view = await buildEventView(db, slug);
    if (!view) {
      return Response.json({ error: "event not found" }, { status: 404 });
    }
    return Response.json({
      updatedAt: Math.floor(Date.now() / 1000),
      ...toEventCard(view, {
        flowWallets: EVENT_FLOW_WALLETS,
        walletLegs: EVENT_WALLET_LEGS,
      }),
      rules: eventRules(),
      notice: VIEW_NOTICE,
    });
  } catch (e) {
    // 走到这里多半是 gamma 没答上来(本地三块不抛):502,页面留着旧数据重试。
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/event] failed:", message);
    return Response.json({ error: message }, { status: 502 });
  } finally {
    db?.close();
  }
}
