import type { DB } from "../db";
import { notionalUsd } from "../trades";
import type { Trade } from "../types";
import { getOrderEngineConfig } from "./config";
import type { RelativeSize } from "./relativeSize";
import { sessionize, type SessionFill } from "./sessionize";

// 「按订单」视图的读法（拆单聚合 S18，P16）。成交页和鲸鱼动态在按订单时一行是一张合单；默认的按成交
// 视图不走这里，响应和改动之前逐字节相同（规则在 lib/feedViewRules.ts）。
//
// 鲸鱼动态（readFeedOrders）：
//   - 先取时间窗里全部的大额行（alerts 的 large、smart，最多 ORDER_VIEW_SCAN_CAP 行，新的在前），
//     包括低于最小金额的；归并之后再按合计比最小金额。
//   - 一行账本落在哪张合单里，用 order_fills.dedup_key = alerts.dedup_key 一查就对上。归到合单的
//     行用合单自己的合计、均价、笔数和首末时刻：抓取下限以下的吃单和点名补读补上的成交都算在里面，
//     挂单成交（counted = 0）不算，和推送一致。影子期和正式的合单都算。
//   - 归不到合单的行（引擎上线之前、引擎关着或出错的时段；提醒行和 order_fills 同一轮写，中间只差一瞬）
//     用 sessionize() 现切，间隔和最长时长读合单引擎的配置。现切只看得到过门槛的成交，合计是下限
//     （atLeast）。提醒行的 created_at 就是成交时间（lib/alertEngine.ts 按 t.timestamp 写），所以现切、
//     排序和引擎合单的首末时刻用的是同一把尺。
//   - 一行的时刻是它最后一笔成交的时刻，还在长的合单会往上浮。
//   - 聪明钱：合单里有一笔来自聪明钱（告警类型 smart，或合单开出来时钱包在聪明钱名单里），整行就标。
//
// 成交页（groupTrades）：上游窗口里的成交在服务端现切，不落库，规则见 app/api/scan/route.ts。
//
// 只是展示：这里只读，不写任何表。

/** 展开一行时最多带几笔，多出来的只给个数。 */
export const ORDER_ROW_FILLS = 30;

/** 按订单时一次最多往回翻几行大额行（新的在前）；翻满了 more 为真。 */
export const ORDER_VIEW_SCAN_CAP = 20_000;

/** 页面现切合单用的两个数，和合单引擎的归并一致。 */
export interface OrderRule {
  /** 相邻两笔最多相差多少秒。 */
  gapSec: number;
  /** 一张合单从首笔起最长多少秒。 */
  maxSpanSec: number;
}

/** 读合单引擎的配置；运营者改了间隔，页面跟着变。 */
export function orderRuleOf(db: DB): OrderRule {
  const c = getOrderEngineConfig(db);
  return { gapSec: c.gapSec, maxSpanSec: c.maxSpanSec };
}

/** 展开后的一笔。 */
export interface FeedOrderFill {
  ts: number;
  usd: number;
  price: number;
}

/** 鲸鱼动态里一行合单多出来的那一块（按成交的视图里没有它）。 */
export interface FeedOrderPart {
  /** 合单引擎里的编号；现切的是 null。 */
  id: number | null;
  /** 影子期还是正式（页面上不区分）；现切的是 null。 */
  mode: "shadow" | "live" | null;
  /** 笔数。 */
  fills: number;
  firstTs: number;
  lastTs: number;
  /** 合计是下限：现切只看得到过门槛的成交，页面在金额前加「≥」。 */
  atLeast: boolean;
  /** 每一笔，按成交时间排；最多 ORDER_ROW_FILLS 笔。 */
  items: FeedOrderFill[];
  /** 没列出来的笔数。 */
  more: number;
  /** 带 relative=1 时才有（拆单聚合 S29）：相对钱包、相对市场两个倍数。 */
  relative?: RelativeSize;
  /** 带 merge=1 时才有（拆单聚合 S30）：能合的几张共用的组键；自己一组的没有。只是页面上缩进。 */
  group?: string;
}

/** 鲸鱼动态里的一行合单：lib/whaleFeed.ts 把它摆成一条 trade。 */
export interface FeedOrderRow {
  /** 整条流里唯一：引擎合单是 order:编号，现切的是 order:s:最早入库那一行的去重键。 */
  key: string;
  /** 最后一笔成交的时刻。 */
  ts: number;
  /** 合计。 */
  usd: number;
  /** 金额加权的均价。 */
  vwap: number | null;
  smart: boolean;
  wallet: string | null;
  title: string;
  outcome: string | null;
  conditionId: string | null;
  eventSlug: string | null;
  side: "BUY" | "SELL" | null;
  order: FeedOrderPart;
}

export interface FeedOrdersOptions {
  since: number;
  minUsd: number;
  /** 最多给几行（调用方要 limit + 1 条来判断后面还有没有）。 */
  take: number;
  /**
   * 「只看这个品类」加在 WHERE 后面的一段（lib/whaleFeed.ts 给），没有就是空串。提醒行和合单表连着查，
   * 这一段里的列要写明是提醒行的（`a.payload`）。
   */
  cat: { sql: string; args: readonly string[] };
  rule: OrderRule;
}

interface LedgerDbRow {
  id: number;
  type: string;
  dedup_key: string | null;
  ts: number | null;
  j: string | null;
  order_id: number | null;
}

interface LedgerFill extends SessionFill {
  id: number;
  smart: boolean;
  dedupKey: string | null;
  orderId: number | null;
  usd: number;
  size: number;
  price: number;
  side: "BUY" | "SELL";
  title: string;
  outcome: string | null;
  conditionId: string | null;
  eventSlug: string | null;
}

interface OrderDbRow {
  id: number;
  mode: string;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  first_ts: number;
  last_ts: number;
  smart: number;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * 大额行的查询。`+a.type` 让 SQLite 走 created_at 的索引，只碰窗口里的行（写成 a.type 时，没有统计
 * 信息的查询规划会挑 (type, dedup_key) 那个索引把全部历史扫一遍）。一次 json_extract 取齐要用的
 * 字段，每行只解析一次载荷；不是合法 JSON 的行 j 是 NULL，跳过。
 */
const LEDGER_SQL = (
  catSql: string,
) => `SELECT a.id, a.type, a.dedup_key, a.created_at AS ts,
       CASE WHEN json_valid(a.payload)
            THEN json_extract(a.payload, '$.proxyWallet', '$.asset', '$.side', '$.size',
                              '$.price', '$.title', '$.outcome', '$.conditionId',
                              '$.eventSlug', '$.slug')
       END AS j,
       f.order_id
  FROM alerts a LEFT JOIN order_fills f ON f.dedup_key = a.dedup_key
 WHERE a.created_at >= ? AND +a.type IN ('large', 'smart')${catSql}
 ORDER BY a.created_at DESC, a.id DESC LIMIT ?`;

function parseLedgerRow(r: LedgerDbRow): LedgerFill | null {
  if (r.j == null || r.ts == null) return null;
  let v: unknown;
  try {
    v = JSON.parse(r.j);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  const [
    wallet,
    asset,
    side,
    size,
    price,
    title,
    outcome,
    cid,
    eventSlug,
    slug,
  ] = v as unknown[];
  const sz = num(size);
  const px = num(price);
  if (sz == null || px == null) return null;
  if (side !== "BUY" && side !== "SELL") return null;
  const w = text(wallet)?.toLowerCase() ?? null;
  const a = text(asset);
  return {
    id: r.id,
    smart: r.type === "smart",
    dedupKey: r.dedup_key,
    orderId: r.order_id,
    // 缺了钱包或代币说不出是哪张合单：自成一张。
    wallet: w ?? `row:${r.id}`,
    asset: a ?? `row:${r.id}`,
    side,
    ts: r.ts,
    usd: sz * px,
    size: sz,
    price: px,
    title: text(title) ?? "",
    outcome: text(outcome),
    conditionId: text(cid)?.toLowerCase() ?? null,
    eventSlug: text(eventSlug) ?? text(slug),
  };
}

const realWallet = (w: string): string | null =>
  w.startsWith("row:") ? null : w;

function byFeedOrder(a: FeedOrderRow, b: FeedOrderRow): number {
  return b.ts - a.ts || b.usd - a.usd || (a.key < b.key ? -1 : 1);
}

/** 读一批合单（id 很多时分块，免得超过 SQLite 的参数上限）。 */
function loadOrders(db: DB, ids: readonly number[]): Map<number, OrderDbRow> {
  const out = new Map<number, OrderDbRow>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT id, mode, fills, usd, shares, vwap, first_ts, last_ts, smart FROM orders
          WHERE id IN (${chunk.map(() => "?").join(", ")})`,
      )
      .all(...chunk) as OrderDbRow[];
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

/**
 * 鲸鱼动态按订单时的大单：最多 take 行，新的在前（按最后一笔的时刻，同一秒的金额大的在前）。
 * capped：大额行翻满了 ORDER_VIEW_SCAN_CAP 行，更早的没读。
 */
export function readFeedOrders(
  db: DB,
  opts: FeedOrdersOptions,
): { rows: FeedOrderRow[]; capped: boolean } {
  const raw = db
    .prepare(LEDGER_SQL(opts.cat.sql))
    .all(
      opts.since,
      ...opts.cat.args,
      ORDER_VIEW_SCAN_CAP + 1,
    ) as LedgerDbRow[];
  const capped = raw.length > ORDER_VIEW_SCAN_CAP;
  if (capped) raw.length = ORDER_VIEW_SCAN_CAP;

  // 新的在前读进来：每张合单第一次碰到的那一行就是它最新的一行（标题、结果这些取它的）。
  const seen = new Set<string>();
  const byOrder = new Map<number, LedgerFill[]>();
  let loose: LedgerFill[] = [];
  for (const r of raw) {
    const f = parseLedgerRow(r);
    if (!f) continue;
    if (f.dedupKey != null) {
      if (seen.has(f.dedupKey)) continue;
      seen.add(f.dedupKey);
    }
    if (f.orderId == null) {
      loose.push(f);
      continue;
    }
    const list = byOrder.get(f.orderId);
    if (list) list.push(f);
    else byOrder.set(f.orderId, [f]);
  }

  const orders = loadOrders(db, [...byOrder.keys()]);
  const rows: FeedOrderRow[] = [];
  for (const [id, fills] of byOrder) {
    const o = orders.get(id);
    if (!o) {
      // 合单行不在了（不该发生）：这几行当没归到合单的现切。
      loose = loose.concat(fills);
      continue;
    }
    const head = fills[0];
    rows.push({
      key: `order:${id}`,
      ts: o.last_ts,
      usd: o.usd,
      vwap: o.vwap ?? (o.shares > 0 ? o.usd / o.shares : null),
      smart: o.smart === 1 || fills.some((f) => f.smart),
      wallet: realWallet(head.wallet),
      title: head.title,
      outcome: head.outcome,
      conditionId: head.conditionId,
      eventSlug: head.eventSlug,
      side: head.side,
      order: {
        id,
        mode: o.mode === "live" ? "live" : "shadow",
        fills: o.fills,
        firstTs: o.first_ts,
        lastTs: o.last_ts,
        atLeast: false,
        items: [],
        more: o.fills,
      },
    });
  }

  for (const s of sessionize(loose, opts.rule)) {
    let usd = 0;
    let shares = 0;
    let smart = false;
    let first = s.fills[0];
    for (const f of s.fills) {
      usd += f.usd;
      shares += f.size;
      if (f.smart) smart = true;
      if (f.id < first.id) first = f;
    }
    const head = s.fills[s.fills.length - 1];
    const items = s.fills
      .slice(0, ORDER_ROW_FILLS)
      .map((f) => ({ ts: f.ts, usd: f.usd, price: f.price }));
    rows.push({
      key: `order:s:${first.dedupKey ?? first.id}`,
      ts: s.lastTs,
      usd,
      vwap: shares > 0 ? usd / shares : null,
      smart,
      wallet: realWallet(head.wallet),
      title: head.title,
      outcome: head.outcome,
      conditionId: head.conditionId,
      eventSlug: head.eventSlug,
      side: head.side,
      order: {
        id: null,
        mode: null,
        fills: s.fills.length,
        firstTs: s.firstTs,
        lastTs: s.lastTs,
        atLeast: true,
        items,
        more: s.fills.length - items.length,
      },
    });
  }

  const kept = rows.filter((r) => r.usd >= opts.minUsd).sort(byFeedOrder);
  const top = kept.slice(0, opts.take);

  // 引擎合单的每一笔：计入合计的那些（挂单成交不算），按成交时间，最多 ORDER_ROW_FILLS 笔。
  const fillsOf = db.prepare(
    `SELECT ts, usd, price FROM order_fills
      WHERE order_id = ? AND counted = 1 ORDER BY ts, dedup_key LIMIT ?`,
  );
  for (const r of top) {
    if (r.order.id == null) continue;
    const items = fillsOf.all(r.order.id, ORDER_ROW_FILLS) as FeedOrderFill[];
    r.order.items = items;
    r.order.more = Math.max(0, r.order.fills - items.length);
  }
  return { rows: top, capped };
}

/** 成交页现切出来的一张合单。 */
export interface TradeOrder {
  /** 钱包、代币、方向和首笔时刻：这张合单在这一批里的标识，长大了也不变。 */
  key: string;
  /** 这张合单的成交，按成交时间排。 */
  fills: Trade[];
  firstTs: number;
  lastTs: number;
  /** 合计（股数 × 价格之和）。 */
  usd: number;
  shares: number;
}

/** 成交页按订单时的现切：同一钱包、同一结果代币、同一方向，规则和合单引擎一致。 */
export function groupTrades(
  trades: readonly Trade[],
  rule: OrderRule,
): TradeOrder[] {
  const sessions = sessionize(
    trades.map((t) => ({
      wallet: t.proxyWallet,
      asset: t.asset,
      side: t.side,
      ts: t.timestamp,
      t,
    })),
    rule,
  );
  return sessions.map((s) => {
    let usd = 0;
    let shares = 0;
    for (const f of s.fills) {
      usd += notionalUsd(f.t);
      shares += f.t.size;
    }
    return {
      key: `${s.key}:${s.firstTs}`,
      fills: s.fills.map((f) => f.t),
      firstTs: s.firstTs,
      lastTs: s.lastTs,
      usd,
      shares,
    };
  });
}
