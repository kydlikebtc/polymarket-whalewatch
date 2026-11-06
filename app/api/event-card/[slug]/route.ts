import { gateContract } from "../../../../lib/contractAccess";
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
import type { EventCardResponse } from "../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外的事件卡(第二轮 N3,2026-11-05,docs/api-access.md §22)。站内事件页背后的
// 同一份数据:一个事件的子市场并排、负风险事件的价格加总、24 小时 ≥$10k 的流向
// (每个子市场 + 跨子市场的钱包合计)、池内持仓、未平仓量、本站近 30 天告警。
//
// 点名一个事件、会现打上游(gamma 事件行,与站内共用 60 秒的进程缓存;大额窗口与
// 扫描器共用),所以归按需查询(§19 那一类):范围 `market`、realtime 专属、每把 key
// 计预算,全站上限与站内 /api/event 共用一个桶(路由名 event)。
//
// **只展示**:不是信号,没有事件 id,不推送,不进策略和战绩。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug: raw } = await params;
  const slug = normalizeEventSlug(raw);
  if (!slug) {
    return Response.json({ error: "invalid event slug" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, {
      what: "the event card",
      scope: "market",
      rateLimit: { route: "event", limits: EVENT_LIMITS },
    });
    if (!gate.ok) return gate.response;
    let view;
    try {
      view = await buildEventView(db, slug);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("[/api/event-card] upstream failed:", message);
      return Response.json(
        { error: "upstream event lookup failed — retry shortly" },
        { status: 502 },
      );
    }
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
    } satisfies EventCardResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/event-card] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
