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
//   累计时（lib/orders/follow.ts），它的 at、orderId（记到链上最新那张合单，规则版本跟着它读）、
//   chain、order 和 tier 跟着换，knownBefore（known_before 列）不动，幂等键（rootId、event、seq）不变。
//   ./paths.test.ts 末尾那组看住这几项。

// 下面四个类型是对外契约（docs/api-access.md §25，lib/contractResponses.ts 按 OrderEvent 等名字导出），
// 字段上的 JSDoc 原样进 /api-docs/openapi.json 的 description，是写给订阅方的。

/** 合单事件的种类：open 开链、add 加码、exit 撤退（买入链上的卖出）、flip 反手、final 定稿（那张合单收单）。 */
export type OrderEventKind = "open" | "add" | "exit" | "flip" | "final";

/** 这条链的根合单在哪个市场的哪一边。一条链只在一个市场的一边上。 */
export interface OrderMarket {
  /** 市场的 conditionId。 */
  conditionId: string | null;
  /** 市场标题。 */
  title: string | null;
  /** 市场的 slug。 */
  slug: string | null;
  /** 所属事件的 slug。 */
  eventSlug: string | null;
  /** 买卖的那一边（结果名）。 */
  outcome: string | null;
  /** 那一边在市场里的序号。 */
  outcomeIndex: number | null;
  /** 那一边的代币 id（position id）。 */
  asset: string | null;
}

/** 这条跟进链在事件那一刻的合计。usd、shares、vwap、orders、fills 只算同向的成交。 */
export interface OrderChainFigures {
  /** 同向成交的累计金额（美元）。 */
  usd: number | null;
  /** 同向成交的累计份额。 */
  shares: number | null;
  /** 同向成交的均价（按份额加权）。 */
  vwap: number | null;
  /** 同向合单的张数（根合单算一张）。 */
  orders: number | null;
  /** 同向成交的笔数。 */
  fills: number | null;
  /** 买入链上卖出的累计金额（美元）。 */
  exitUsd: number | null;
  /** 买入链上卖出的累计份额。 */
  exitShares: number | null;
  /** 同向合单里最早一笔成交的时刻（unix 秒）。 */
  firstTs: number | null;
  /** 同向合单里最晚一笔成交的时刻（unix 秒）。 */
  lastTs: number | null;
}

/** 引起这次事件的那张合单在事件那一刻的样子。 */
export interface OrderFigures {
  /** 这张合单的成交金额（美元）。 */
  usd: number | null;
  /** 这张合单的成交份额。 */
  shares: number | null;
  /** 这张合单的均价（按份额加权）。 */
  vwap: number | null;
  /** 这张合单合了几笔成交。 */
  fills: number | null;
  /** 这张合单最早一笔成交的时刻（unix 秒）。 */
  firstTs: number | null;
  /** 这张合单最晚一笔成交的时刻（unix 秒）。 */
  lastTs: number | null;
  /** 这张合单在链上的身份：root 开链那张、add 同向跟进、exit 买入链上的卖出。 */
  role: "root" | "add" | "exit" | null;
  /** open 还在合（窗口没关）；closed 已收单。 */
  state: "open" | "closed" | null;
  /** 没有一笔单独过门槛、合计过门槛触发的（全小单）。 */
  smallOnly: boolean | null;
}

/**
 * 合单事件（拆单聚合，§25）。四条路径是同一个形状，同一个事件逐字段相同：
 * 信号总线 bus[] 里 order 行的 payload、webhook 的 bus.payload、实时流 order 事件的 data、
 * /api/orders/{id} 的 events[]。幂等键 `order:{rootId}:{event}:{seq}`。取不到的字段写 null，
 * 不用 0 代替。
 */
export interface OrderObject {
  /** 这条链的根合单编号（开链那张）；也是 /api/orders/{id} 能查的编号。 */
  rootId: number;
  /** 引起这次事件的那张合单的编号。 */
  orderId: number;
  /** 事件的种类。开放集，认不得的值请跳过。 */
  event: OrderEventKind;
  /** 同一条链上同一种事件的序号（从 0 数起）。 */
  seq: number;
  /** 事件写下的时刻（unix 秒）。 */
  at: number;
  /** 事件写下时合单推送的模式：shadow 只记录、没有推送；live 推送开着。 */
  mode: "shadow" | "live";
  /** 合出这张合单的规则版本（管理页改合单规则时加一）。 */
  ruleVersion: number | null;
  /** 钱包地址（小写）。 */
  wallet: string | null;
  /** 这条链的方向。买入链上的卖出（exit）也写 BUY。 */
  side: "BUY" | "SELL" | null;
  market: OrderMarket;
  chain: OrderChainFigures;
  order: OrderFigures;
  /** 加码事件：读者此前已知的链累计（美元）；别的事件是 null。 */
  knownBefore: number | null;
  /** 加码事件：这次到达那一档的门槛金额（美元）；别的事件是 null。 */
  tier: number | null;
  /** 反手事件：原来那条链的 rootId；别的事件是 null。 */
  flipOf: number | null;
}

/** order_events 的一行（读对象要的那几列）。kind、mode 只写下这几个值（lib/orders/store.ts、follow.ts）。 */
export interface OrderEventRow {
  id: number;
  root_id: number;
  order_id: number;
  kind: OrderEventKind;
  seq: number;
  usd: number;
  known_before: number | null;
  payload: string;
  mode: "shadow" | "live";
  created_at: number;
}

/** 读事件行时 SELECT 的列（四条路径共用，免得哪一处少读一列）。 */
export const ORDER_EVENT_COLUMNS =
  "id, root_id, order_id, kind, seq, usd, known_before, payload, mode, created_at";

interface IdentityRow {
  id: number;
  role: "root" | "add" | "exit";
  wallet: string;
  side: "BUY" | "SELL";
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
      state:
        snap.state === "open" || snap.state === "closed" ? snap.state : null,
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
