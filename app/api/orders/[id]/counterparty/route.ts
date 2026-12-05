import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { parseOrderId } from "../../../../../lib/orders/apiRules";
import { loadOrderCounterparty } from "../../../../../lib/orders/counterparty";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 一张合单的对手盘(拆单聚合 S28,P26)。站内页面接口,不进契约:钱包页出手记录和成交页按订单
// 视图里点开一张合单时才来取。读法在 lib/orders/counterparty.ts:读过的读库;没读过、已经收单、
// 成交明细还在的,按市场往回读一次成交,同一笔交易里的挂单方按钱包合计,落库,以后不再调上游。
//
// 上游每分钟全站最多 30 次请求(一页算一次),不够答 429 {error: "rate_limited"},页面写「稍后再试」;
// 上游失败答 502,什么都不写,下次点开再读。按 IP 另有一道限流(guardExpensive)。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: raw } = await params;
  const id = parseOrderId(String(raw ?? ""));
  if (id == null) {
    return Response.json({ error: "invalid order id" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "order-counterparty",
    { perIp: 30, global: 300 },
    {},
  );
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const r = await loadOrderCounterparty(db, id);
    if (r === "not_found") {
      return Response.json({ error: "order not found" }, { status: 404 });
    }
    if (r === "rate_limited") {
      return Response.json(
        { error: "rate_limited" },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    }
    return Response.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/orders/{id}/counterparty] failed:", message);
    return Response.json({ error: "upstream" }, { status: 502 });
  } finally {
    db?.close();
  }
}
