import { gateContract } from "../../../lib/contractAccess";
import type { OrdersResponse } from "../../../lib/contractResponses";
import { toOrderView, VIEW_NOTICE } from "../../../lib/contractViews";
import { openDb } from "../../../lib/db";
import { readOrders } from "../../../lib/orders/api";
import {
  formatOrdersCursor,
  ORDERS_DEFAULT_MIN_USD,
  ORDERS_DEFAULT_SINCE_SEC,
  ORDERS_MAX_BACK_SEC,
  ORDERS_MAX_LIMIT,
  ORDERS_RATE,
  parseOrdersParams,
} from "../../../lib/orders/apiRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 合单列表(拆单聚合 S21,docs/api-access.md §25):合单事件(bus[]、webhook、实时流)说的是刚发生了
// 什么,这里回答每张合单现在是什么样。读本地的 orders 和 order_chains,零上游(lib/orders/api.ts)。
//
// 门:realtime 专属、要 large 范围(合单和大额成交是同一类事实,和 bus[] 里的合单事件同一道边界),
// 按 key 限流(lib/orders/apiRules.ts 的 ORDERS_RATE)。
//
// 参数(认不出来答 400,不悄悄换成默认值;规则在 lib/orders/apiRules.ts):
//   since        触发时刻的下限(unix 秒),默认 24 小时前,最早 30 天(更早的截到 30 天,回显)。
//   minUsd       链此刻的同向累计不低于它(美元),默认 10,000。
//   wallet       只看这个钱包。
//   conditionId  只看这个市场。
//   state        open 还在合、closed 已收单、all(默认)。
//   limit        一页几行,默认 50,最多 200。
//   cursor       上一页的 nextCursor,原样带回来;翻页时连同第一页回显的 since 一起带,不然每一页
//                各按自己的时刻算 24 小时前,窗口往后挪。
// 按触发时刻倒序;影子期的合单也在,mode 写明。

export async function GET(req: Request) {
  const url = new URL(req.url);
  const nowSec = Math.floor(Date.now() / 1000);
  const parsed = parseOrdersParams(
    {
      since: url.searchParams.get("since"),
      minUsd: url.searchParams.get("minUsd"),
      wallet: url.searchParams.get("wallet"),
      conditionId: url.searchParams.get("conditionId"),
      state: url.searchParams.get("state"),
      limit: url.searchParams.get("limit"),
      cursor: url.searchParams.get("cursor"),
    },
    nowSec,
  );
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }
  const q = parsed.query;

  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, {
      what: "the orders list",
      scope: "large",
      rateLimit: { route: "orders-list", limits: ORDERS_RATE },
    });
    if (!gate.ok) return gate.response;

    const page = readOrders(db, q);
    return Response.json({
      updatedAt: nowSec,
      since: q.since,
      minUsd: q.minUsd,
      wallet: q.wallet,
      conditionId: q.conditionId,
      state: q.state,
      limit: q.limit,
      cursor: q.cursor ? formatOrdersCursor(q.cursor) : null,
      orders: page.rows.map(toOrderView),
      nextCursor: page.nextCursor ? formatOrdersCursor(page.nextCursor) : null,
      rules: {
        defaultSinceHours: ORDERS_DEFAULT_SINCE_SEC / 3600,
        maxBackDays: ORDERS_MAX_BACK_SEC / 86_400,
        defaultMinUsd: ORDERS_DEFAULT_MIN_USD,
        maxLimit: ORDERS_MAX_LIMIT,
      },
      notice: VIEW_NOTICE,
    } satisfies OrdersResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/orders] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
