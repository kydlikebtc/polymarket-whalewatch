import { gateContract } from "../../../../lib/contractAccess";
import type { OrderResponse } from "../../../../lib/contractResponses";
import {
  toOrderFill,
  toOrderQuote,
  toOrderView,
  VIEW_NOTICE,
} from "../../../../lib/contractViews";
import { openDb } from "../../../../lib/db";
import { readOrderDetail } from "../../../../lib/orders/api";
import {
  ORDER_DETAIL_MAX_FILLS,
  ORDER_RATE,
  parseOrderId,
} from "../../../../lib/orders/apiRules";
import { ORDER_FILLS_KEEP_DAYS } from "../../../../lib/orders/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 一张合单(拆单聚合 S21,docs/api-access.md §25):它现在的样子,外加成交明细(只留 90 天,过了是
// null)、它所在那条链的全部事件(合单对象,和 bus[]、webhook、实时流里的同一个事件逐字段相同)和
// 它的盘口读数。零上游(lib/orders/api.ts)。
//
// 门和 /api/orders 一样:realtime 专属、要 large 范围、按 key 限流(ORDER_RATE)。id 不是正整数回
// 400;过了门再查,没有这张合单回 404(没带 key 的请求问不出哪些编号存在)。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: raw } = await params;
  const id = parseOrderId(String(raw ?? ""));
  if (id == null) {
    return Response.json({ error: "invalid order id" }, { status: 400 });
  }

  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, {
      what: "the order lookup",
      scope: "large",
      rateLimit: { route: "orders-detail", limits: ORDER_RATE },
    });
    if (!gate.ok) return gate.response;

    const nowSec = Math.floor(Date.now() / 1000);
    const found = readOrderDetail(db, id, nowSec);
    if (!found) {
      return Response.json({ error: "order not found" }, { status: 404 });
    }
    return Response.json({
      updatedAt: nowSec,
      order: toOrderView(found.row),
      fills: found.fills ? found.fills.map(toOrderFill) : null,
      fillsTruncated: found.fillsTruncated,
      events: found.events,
      quotes: found.quotes.map(toOrderQuote),
      rules: {
        fillsKeepDays: ORDER_FILLS_KEEP_DAYS,
        maxFills: ORDER_DETAIL_MAX_FILLS,
      },
      notice: VIEW_NOTICE,
    } satisfies OrderResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/orders/{id}] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
