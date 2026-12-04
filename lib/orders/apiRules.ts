import type { ExpensiveLimits } from "../apiGuard";

// 合单状态查询（拆单聚合 S21，docs/api-access.md §25）的参数和常数。事件（bus[]、webhook、实时流）
// 说的是「刚发生了什么」，这两个端点回答「现在是什么样」：GET /api/orders 列合单，GET
// /api/orders/{id} 给一张合单外加成交明细、这条链的事件和盘口读数。读法在 ./api.ts，路由在
// app/api/orders/。
//
// 这个文件零依赖（只有类型）：OpenAPI 的路径表（lib/openapi/operations.ts）也引这里，文档路由不必
// 为几个常数把数据层拉进来。
//
// 参数认不出来一律回 400，不悄悄换成默认值（和数据接口、实时流同一条）：筛错了钱包或市场却给了
// 全量，比报错更难发现。带了就要对，空字符串也算带了。

/** 不带 since 时从多久以前起（秒）。 */
export const ORDERS_DEFAULT_SINCE_SEC = 24 * 3600;
/** since 最早能往回多久（秒）；更早的截到这里，实际生效的 since 在响应里回显。 */
export const ORDERS_MAX_BACK_SEC = 30 * 86_400;
/** 不带 minUsd 时的链累计下限（美元）。 */
export const ORDERS_DEFAULT_MIN_USD = 10_000;
/** minUsd 的上限，和实时流同一个数。 */
export const ORDERS_MAX_MIN_USD = 100_000_000;
export const ORDERS_DEFAULT_LIMIT = 50;
export const ORDERS_MAX_LIMIT = 200;
/** 按合单的状态筛：open 还在合，closed 已收单。 */
export const ORDER_STATE_FILTERS = ["all", "open", "closed"] as const;
export type OrderStateFilter = (typeof ORDER_STATE_FILTERS)[number];
/** /api/orders/{id} 的 fills[] 最多给几笔（按成交时刻从早到晚）；多出来的不给，fillsTruncated 为真。 */
export const ORDER_DETAIL_MAX_FILLS = 1_000;

/**
 * 每把 key 每分钟的预算（合约闸里 perIp 是每把 key，lib/contractAccess.ts），两个端点各一份。零上游、
 * 读本地表，全站不设上限：不同的 key 互不挤占。
 */
export const ORDERS_RATE: ExpensiveLimits = {
  perIp: 60,
  global: Number.POSITIVE_INFINITY,
};
export const ORDER_RATE: ExpensiveLimits = {
  perIp: 120,
  global: Number.POSITIVE_INFINITY,
};

/** 和 lib/contractAccess 的 ADDRESS_RE、CONDITION_ID_RE 同一条（用例看住）；这里零依赖，抄一份。 */
export const ORDERS_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
export const ORDERS_CONDITION_ID_RE = /^0x[0-9a-fA-F]{64}$/;

/** 翻页的位置：上一页最后一行的触发时刻和合单编号。 */
export interface OrdersCursor {
  firedAt: number;
  id: number;
}

export interface OrdersQuery {
  /** 触发时刻的下限（unix 秒），已经截到 30 天以内。 */
  since: number;
  minUsd: number;
  /** 小写；不筛是 null。 */
  wallet: string | null;
  /** 小写；不筛是 null。 */
  conditionId: string | null;
  state: OrderStateFilter;
  limit: number;
  cursor: OrdersCursor | null;
}

export type OrdersParams = Record<
  "since" | "minUsd" | "wallet" | "conditionId" | "state" | "limit" | "cursor",
  string | null
>;

const UINT_RE = /^\d{1,15}$/;
const USD_RE = /^\d{1,12}(\.\d{1,6})?$/;
const CURSOR_RE = /^(\d{1,15})\.(\d{1,15})$/;

/** 游标的写法：`<触发时刻>.<合单编号>`。订阅方原样带回来，别解析它。 */
export const formatOrdersCursor = (c: OrdersCursor): string =>
  `${c.firedAt}.${c.id}`;

export function parseOrdersCursor(raw: string): OrdersCursor | null {
  const m = CURSOR_RE.exec(raw);
  if (!m) return null;
  const firedAt = Number(m[1]);
  const id = Number(m[2]);
  return Number.isSafeInteger(firedAt) && Number.isSafeInteger(id) && id > 0
    ? { firedAt, id }
    : null;
}

/** GET /api/orders 的参数。认不出来回 400 的说明；since 早于 30 天截到 30 天（不报错）。 */
export function parseOrdersParams(
  raw: OrdersParams,
  nowSec: number,
): { ok: true; query: OrdersQuery } | { ok: false; error: string } {
  let since = nowSec - ORDERS_DEFAULT_SINCE_SEC;
  if (raw.since != null) {
    const v = UINT_RE.test(raw.since) ? Number(raw.since) : NaN;
    if (!Number.isSafeInteger(v) || v > nowSec) {
      return {
        ok: false,
        error: "bad since: unix seconds (not milliseconds), not in the future",
      };
    }
    since = v;
  }
  since = Math.max(since, nowSec - ORDERS_MAX_BACK_SEC);

  let minUsd = ORDERS_DEFAULT_MIN_USD;
  if (raw.minUsd != null) {
    const v = USD_RE.test(raw.minUsd) ? Number(raw.minUsd) : NaN;
    if (!(v >= 0 && v <= ORDERS_MAX_MIN_USD)) {
      return {
        ok: false,
        error: `bad minUsd: a number from 0 to ${ORDERS_MAX_MIN_USD}`,
      };
    }
    minUsd = v;
  }

  if (raw.wallet != null && !ORDERS_ADDRESS_RE.test(raw.wallet)) {
    return { ok: false, error: "invalid wallet" };
  }
  if (
    raw.conditionId != null &&
    !ORDERS_CONDITION_ID_RE.test(raw.conditionId)
  ) {
    return { ok: false, error: "invalid conditionId" };
  }

  let state: OrderStateFilter = "all";
  if (raw.state != null) {
    const v = ORDER_STATE_FILTERS.find((s) => s === raw.state);
    if (!v) {
      return {
        ok: false,
        error: `bad state: use ${ORDER_STATE_FILTERS.join(", ")}`,
      };
    }
    state = v;
  }

  let limit = ORDERS_DEFAULT_LIMIT;
  if (raw.limit != null) {
    const v = UINT_RE.test(raw.limit) ? Number(raw.limit) : NaN;
    if (!(v >= 1 && v <= ORDERS_MAX_LIMIT)) {
      return { ok: false, error: `bad limit: 1 to ${ORDERS_MAX_LIMIT}` };
    }
    limit = v;
  }

  let cursor: OrdersCursor | null = null;
  if (raw.cursor != null) {
    cursor = parseOrdersCursor(raw.cursor);
    if (!cursor) {
      return {
        ok: false,
        error: "bad cursor: pass nextCursor from the previous page as is",
      };
    }
  }

  return {
    ok: true,
    query: {
      since,
      minUsd,
      wallet: raw.wallet?.toLowerCase() ?? null,
      conditionId: raw.conditionId?.toLowerCase() ?? null,
      state,
      limit,
      cursor,
    },
  };
}

/** GET /api/orders/{id} 的 id：正整数，别的回 400。 */
export function parseOrderId(raw: string): number | null {
  if (!UINT_RE.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
