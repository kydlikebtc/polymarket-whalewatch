import type { DB } from "../db";

// 合单对象（拆单聚合 S21，设计文档「接口与事件契约 · 合单对象」）：一个合单事件对外只有这一种形状，
// 四条路径都从这里拿：信号总线 bus[] 的 `order` 行（载荷就是它，Webhook 的 bus 事件体嵌的是同一行）、
// 实时流的 `order` 事件、`GET /api/orders/{id}` 的 events[]。同一条事件行给出逐字段相同的对象。
//
// 读法：
// - 事件那一刻的样子（chain、order）读事件载荷里记下的两份快照（lib/orders/store.ts 的
//   eventChainSnapshot、eventOrderSnapshot，P19 起每个事件都记）。之前写下的事件没有这两份：载荷里
//   有的照用（开链事件的链就是那张根合单；加码、撤退、收单事件记过链的合计），缺的写 null，不按现在
//   的库现算——现在的样子是 /api/orders 回答的事。
// - 不会变的身份（钱包、方向、市场、规则版本）读 orders 表：根合单的钱包、方向和市场，事件记在的那张
//   合单的规则版本。
// - knownBefore、tier 只有加码事件有值，flipOf 只有反手事件有值；取不到的一律 null，不用 0 代替。
//   tier 是这次到达那一档的门槛金额（美元），读载荷里的 tierUsd。事件行的 tier 列是档位编号，档位
//   能在管理页改，事后换不回金额，所以之前写下的加码事件没有 tierUsd 就是 null。
// - at 是事件入库的时刻（order_events.created_at）。正式模式下一条还没推出去的加码被原地换成更新的
//   累计时（lib/orders/follow.ts），它的 at 和快照跟着换，幂等键（rootId、event、seq）不变。

export interface OrderMarket {
  conditionId: string | null;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  outcome: string | null;
  outcomeIndex: number | null;
  asset: string | null;
}

/** 这条跟进链在事件那一刻的合计。usd、shares、vwap、orders、fills 只算同向的成交。 */
export interface OrderChainFigures {
  usd: number | null;
  shares: number | null;
  vwap: number | null;
  orders: number | null;
  fills: number | null;
  /** 买入链上卖出的金额和份额。 */
  exitUsd: number | null;
  exitShares: number | null;
  /** 同向合单里最早、最晚一笔的成交时刻。 */
  firstTs: number | null;
  lastTs: number | null;
}

/** 引起这次事件的那张合单在事件那一刻的样子。 */
export interface OrderFigures {
  usd: number | null;
  shares: number | null;
  vwap: number | null;
  fills: number | null;
  firstTs: number | null;
  lastTs: number | null;
  /** 这张合单在链上的身份：`root`（开链那张）、`add`（同向跟进）、`exit`（买入链上的卖出）。 */
  role: string | null;
  /** `open` 或 `closed`。 */
  state: string | null;
  /** 没有一笔单独过门槛、合计过门槛触发的（全小单）。 */
  smallOnly: boolean | null;
}

export interface OrderObject {
  rootId: number;
  orderId: number;
  /** `open`、`add`、`exit`、`flip`、`final` 之一；开放集，认不得的值请跳过。 */
  event: string;
  seq: number;
  /** 事件入库的时刻（unix 秒）。 */
  at: number;
  /** `shadow` = 只记录、没有推送；`live` = 推送开着。 */
  mode: string;
  ruleVersion: number | null;
  wallet: string | null;
  /** 这条链的方向（买入链上的卖出事件也写 BUY）。 */
  side: string | null;
  market: OrderMarket;
  chain: OrderChainFigures;
  order: OrderFigures;
  /** 加码事件：读者此前已知的链累计。 */
  knownBefore: number | null;
  /** 加码事件：这次到达那一档的门槛金额（美元）。 */
  tier: number | null;
  /** 反手事件：原来那条链的 rootId。 */
  flipOf: number | null;
}

/** order_events 的一行（读对象要的那几列）。 */
export interface OrderEventRow {
  id: number;
  root_id: number;
  order_id: number;
  kind: string;
  seq: number;
  usd: number;
  known_before: number | null;
  payload: string;
  mode: string;
  created_at: number;
}

/** 读事件行时 SELECT 的列（四条路径共用，免得哪一处少读一列）。 */
export const ORDER_EVENT_COLUMNS =
  "id, root_id, order_id, kind, seq, usd, known_before, payload, mode, created_at";

interface IdentityRow {
  id: number;
  role: string;
  wallet: string;
  side: string;
  asset: string;
  condition_id: string;
  outcome: string | null;
  outcome_index: number | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  rule_version: number;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

function parse(payload: string): Record<string, unknown> {
  try {
    return rec(JSON.parse(payload)) ?? {};
  } catch {
    return {};
  }
}

const NULL_CHAIN: OrderChainFigures = {
  usd: null,
  shares: null,
  vwap: null,
  orders: null,
  fills: null,
  exitUsd: null,
  exitShares: null,
  firstTs: null,
  lastTs: null,
};

const NULL_ORDER: OrderFigures = {
  usd: null,
  shares: null,
  vwap: null,
  fills: null,
  firstTs: null,
  lastTs: null,
  role: null,
  state: null,
  smallOnly: null,
};

function chainOf(
  e: OrderEventRow,
  p: Record<string, unknown>,
): OrderChainFigures {
  const snap = rec(p.chain);
  // 事件写下时记的链快照（P19 起每个事件都有）；收单事件以前记过一份只有五项的。
  if (snap && "exitUsd" in snap) {
    return {
      usd: num(snap.usd),
      shares: num(snap.shares),
      vwap: num(snap.vwap),
      orders: num(snap.orders),
      fills: num(snap.fills),
      exitUsd: num(snap.exitUsd),
      exitShares: num(snap.exitShares),
      firstTs: num(snap.firstTs),
      lastTs: num(snap.lastTs),
    };
  }
  // 之前写下的事件：载荷里有的照用。事件行的 usd 列一直是事件那一刻链的同向累计。
  const out: OrderChainFigures = { ...NULL_CHAIN, usd: e.usd };
  if (e.kind === "open" || e.kind === "flip") {
    // 开链这一刻，链就是这张根合单。
    if (num(p.orderId) === e.order_id) {
      out.usd = num(p.usd) ?? e.usd;
      out.shares = num(p.shares);
      out.vwap = num(p.vwap);
      out.orders = 1;
      out.fills = num(p.fills);
      out.exitUsd = 0;
      out.exitShares = 0;
      out.firstTs = num(p.firstTs);
      out.lastTs = num(p.lastTs);
    }
  } else if (e.kind === "add") {
    out.shares = num(p.shares);
    out.vwap = num(p.vwap);
    out.orders = num(p.orders);
    out.fills = num(p.fills);
    out.exitShares = num(p.exitShares);
  } else if (e.kind === "exit") {
    out.shares = num(p.shares);
    out.vwap = num(p.vwap);
    out.exitUsd = num(p.exitUsd);
    out.exitShares = num(p.exitShares);
  } else if (e.kind === "final" && snap) {
    out.shares = num(snap.shares);
    out.vwap = num(snap.vwap);
    out.orders = num(snap.orders);
    out.fills = num(snap.fills);
  }
  return out;
}

function orderOf(
  e: OrderEventRow,
  p: Record<string, unknown>,
  own: IdentityRow | undefined,
): OrderFigures {
  // 身份（root、add、exit）不会变，读 orders 表；其余是事件那一刻的样子。
  const role = own?.role ?? null;
  const snap = rec(p.order);
  if (snap) {
    return {
      usd: num(snap.usd),
      shares: num(snap.shares),
      vwap: num(snap.vwap),
      fills: num(snap.fills),
      firstTs: num(snap.firstTs),
      lastTs: num(snap.lastTs),
      role,
      state: str(snap.state),
      smallOnly: bool(snap.smallOnly),
    };
  }
  // 之前写下的开链、反手、收单事件，载荷顶层就是那张合单的快照。
  const mine = num(p.orderId) === e.order_id;
  if (mine && (e.kind === "open" || e.kind === "flip" || e.kind === "final")) {
    return {
      usd: num(p.usd),
      shares: num(p.shares),
      vwap: num(p.vwap),
      fills: num(p.fills),
      firstTs: num(p.firstTs),
      lastTs: num(p.lastTs),
      role,
      // 开链事件写在合单落库那一刻，收单事件写在收单那一刻。
      state: e.kind === "final" ? "closed" : "open",
      smallOnly: e.kind === "final" ? null : bool(p.smallOnly),
    };
  }
  return { ...NULL_ORDER, role };
}

function marketOf(root: IdentityRow | undefined): OrderMarket {
  return {
    conditionId: root?.condition_id ?? null,
    title: root?.title ?? null,
    slug: root?.slug ?? null,
    eventSlug: root?.event_slug ?? null,
    outcome: root?.outcome ?? null,
    outcomeIndex: root?.outcome_index ?? null,
    asset: root?.asset ?? null,
  };
}

/**
 * 一批事件行的合单对象（顺序不变）。身份按合单编号读一次，同一条链的几个事件不重复查。
 */
export function orderObjects(
  db: DB,
  events: readonly OrderEventRow[],
): OrderObject[] {
  if (events.length === 0) return [];
  const ids = [...new Set(events.flatMap((e) => [e.root_id, e.order_id]))];
  const rows = new Map<number, IdentityRow>();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    for (const r of db
      .prepare(
        `SELECT id, role, wallet, side, asset, condition_id, outcome, outcome_index, title, slug,
                event_slug, rule_version
           FROM orders WHERE id IN (${chunk.map(() => "?").join(",")})`,
      )
      .all(...chunk) as IdentityRow[]) {
      rows.set(r.id, r);
    }
  }
  return events.map((e) => {
    const p = parse(e.payload);
    const root = rows.get(e.root_id);
    const own = rows.get(e.order_id);
    return {
      rootId: e.root_id,
      orderId: e.order_id,
      event: e.kind,
      seq: e.seq,
      at: e.created_at,
      mode: e.mode,
      ruleVersion: own?.rule_version ?? root?.rule_version ?? null,
      wallet: root?.wallet ?? null,
      side: root?.side ?? null,
      market: marketOf(root),
      chain: chainOf(e, p),
      order: orderOf(e, p, own),
      knownBefore: e.kind === "add" ? num(e.known_before) : null,
      tier: e.kind === "add" ? num(p.tierUsd) : null,
      flipOf: e.kind === "flip" ? num(p.flipOf) : null,
    };
  });
}

/** 一条事件行的合单对象。 */
export function orderObject(db: DB, event: OrderEventRow): OrderObject {
  return orderObjects(db, [event])[0];
}

/** 合单事件在信号总线里的去重键，也是对外的幂等键（rootId、event、seq）。 */
export const orderEventKey = (o: {
  rootId: number;
  event: string;
  seq: number;
}): string => `order:${o.rootId}:${o.event}:${o.seq}`;
