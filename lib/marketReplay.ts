import type { DB } from "./db";
import { MARKER_READ_FACTOR } from "./markerModeRules";
import { orderRuleOf, type OrderRule } from "./orders/feedOrders";
import { sessionize, type SessionFill } from "./orders/sessionize";
import { dedupKey, notionalUsd } from "./trades";
import type { Trade } from "./types";

// 时光机 · 市场复盘(第二梯队八件套,2026-08-28,设计
// docs/plans/2026-08-28-tier2-octet-design.md §六):重建「价格曲线 ×
// 本站告警标记 × 结算」时间线。本模块只管可测的纯逻辑(标记提取/区间规则);
// 曲线抓取(fetchPriceSeries,本批唯一按需上游)在路由层,**点击才拉**。
//
// 坐标统一到 outcomeIndex 0:二元市场 index 1 按 1−p 精确等价映射
// (标记 mappedFromOtherSide 供 UI 提示);多结果市场没有该等价,只保留
// index 0 并由页面声明局限 —— 不硬造坐标。
//
// 两种视图(2026-11-03):
//   - 近 7 天(默认):Data API 的 1 分钟曲线(lib/priceHistoryV2),叠上本站告警
//     和这段时间该市场的全部大额成交(空心圈)。1 分钟数据上游只保留 7 天左右,
//     所以收盘早于 7 天前的市场没有这个视图(fineRange 返回 null)。
//   - 全程:10 分钟到 3 小时一个点的曲线(越早越粗),从首条告警前 4h 起(replayRange),
//     只标本站告警。2026-12-11 之前取自 CLOB /prices-history,之后取自 Data API 的
//     /v2/prices-history(lib/priceHistory.ts 的 fetchPriceSeries)。
// 两种都只用于展示;告警成绩按 lib/priceHistory.ts 取的历史价算。
//
// 标记的两种画法(拆单聚合 S19,P17,规则在 lib/markerModeRules.ts):逐笔(默认,和改动之前
// 一样)每行告警一个标记;按合单(markers=order)大额和聪明钱的告警一张合单一个标记
// (mergeOrderMarkers):归到合单的用合单表的合计、均价、笔数和首末时刻,归不到的用 sessionize()
// 现切;画在首笔成交的时刻,价格是均价,金额是合计。共识、同批新钱包和拆单累计照旧。

export interface ReplayMarker {
  ts: number;
  type: string;
  side: "BUY" | "SELL";
  /** 已映射到 index 0 坐标的价格。 */
  price: number;
  usd: number;
  outcome: string | null;
  mappedFromOtherSide: boolean;
  /**
   * 按合单画时才有(markers=order):这张合单的笔数、首末两笔相隔几秒、合单引擎里的编号(现切的
   * 组是 null)。共识、同批新钱包、拆单累计不是一张合单,三项都是 null。逐笔画法里没有这三项。
   */
  fills?: number | null;
  durationSec?: number | null;
  orderId?: number | null;
}

/** 按合单画时,不是一张合单的标记(共识、同批新钱包、拆单累计)多出来的三项。 */
export const NOT_AN_ORDER = {
  fills: null,
  durationSec: null,
  orderId: null,
} as const;

const WINDOW_DAYS = 90;
export const MARKER_CAP = 200;
const PAD_BEFORE_SEC = 4 * 3600;
const EMPTY_LOOKBACK_SEC = 48 * 3600;
const AFTER_CLOSE_SEC = 2 * 3600;
/** 近 7 天视图的跨度:1 分钟粒度上游至少保留 7 天。 */
export const FINE_SPAN_SEC = 7 * 86_400;
const FINE_MIN_SPAN_SEC = 3600;

/**
 * 该市场 90 天内的本站告警 → 复盘标记(升序)。LIKE + created_at 下界,
 * 走 created_at 索引(alertHits 同款理由)。超过 MARKER_CAP 条时默认留最早的
 * (全程视图从首条告警画起);newest 留最新的(近 7 天视图要的是最近这段)。
 */
export function collectReplayMarkers(
  db: DB,
  conditionId: string,
  opts: { nowSec?: number; outcomeCount?: number; newest?: boolean } = {},
): ReplayMarker[] {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const outcomeCount = opts.outcomeCount ?? 2;
  const order = opts.newest ? "DESC" : "ASC";
  const rows = db
    .prepare(
      `SELECT type, payload, created_at FROM alerts
        WHERE created_at >= ? AND payload LIKE ?
        ORDER BY created_at ${order} LIMIT ?`,
    )
    .all(nowSec - WINDOW_DAYS * 86_400, `%${conditionId}%`, MARKER_CAP) as {
    type: string | null;
    payload: string | null;
    created_at: number | null;
  }[];
  const out: ReplayMarker[] = [];
  for (const r of rows) {
    const m = alertToMarker(r, conditionId, outcomeCount);
    if (m) out.push(m);
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

/**
 * 一行告警 → 复盘标记;不是这个市场的、价格不在 (0, 1) 里的、多结果市场其它边的给 null。
 * 坐标统一到 outcomeIndex 0(二元市场的另一边按 1 − p 映射)。市场卡 K 线(lib/marketKline)
 * 按索引读告警以后也用它。
 */
export function alertToMarker(
  r: { type: string | null; payload: string | null; created_at: number | null },
  conditionId: string,
  outcomeCount = 2,
): ReplayMarker | null {
  if (!r.payload) return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(r.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (p.conditionId !== conditionId) return null; // LIKE 是粗筛,这里精配
  const idx = typeof p.outcomeIndex === "number" ? p.outcomeIndex : 0;
  const grouped = r.type === "consensus" || r.type === "cohort";
  const rawPrice = grouped
    ? typeof p.avgBuyPrice === "number"
      ? p.avgBuyPrice
      : null
    : typeof p.price === "number"
      ? p.price
      : null;
  if (rawPrice == null || !(rawPrice > 0 && rawPrice < 1)) return null;
  let price = rawPrice;
  let mapped = false;
  if (idx !== 0) {
    if (outcomeCount === 2 && idx === 1) {
      price = 1 - rawPrice;
      mapped = true;
    } else {
      return null; // 多结果市场的其它边:无等价映射,不硬造
    }
  }
  const ts = grouped
    ? typeof p.lastTs === "number"
      ? p.lastTs
      : (r.created_at ?? 0)
    : typeof p.timestamp === "number"
      ? p.timestamp
      : (r.created_at ?? 0);
  const usd = grouped
    ? typeof p.totalNetUsd === "number"
      ? p.totalNetUsd
      : 0
    : typeof p.size === "number" && typeof p.price === "number"
      ? p.size * p.price
      : 0;
  return {
    ts,
    type: r.type ?? "large",
    side: p.side === "SELL" ? "SELL" : "BUY",
    price,
    usd,
    outcome: typeof p.outcome === "string" ? p.outcome : null,
    mappedFromOtherSide: mapped,
  };
}

// ---------------------------------------------------------------- 按合单画(S19)

/** 读告警时多带去重键:按合单画要拿它对上 order_fills。 */
export interface MarkerAlertRow {
  type: string | null;
  payload: string | null;
  created_at: number | null;
  dedup_key: string | null;
}

/** 一行大额、聪明钱告警里归并要用的那几样(价格是这一边自己的,还没换到第一个结果那一侧)。 */
interface MarkerFill extends SessionFill {
  dedupKey: string | null;
  smart: boolean;
  price: number;
  size: number;
  usd: number;
  idx: number;
  outcome: string | null;
}

const isFillAlert = (type: string | null): boolean =>
  type === "large" || type === "smart";

function markerFill(
  r: MarkerAlertRow,
  conditionId: string,
  n: number,
): MarkerFill | null {
  if (!r.payload) return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(r.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (p == null || typeof p !== "object") return null;
  if (p.conditionId !== conditionId) return null; // LIKE 是粗筛,这里精配
  const price = typeof p.price === "number" ? p.price : null;
  if (price == null || !(price > 0 && price < 1)) return null;
  const size = typeof p.size === "number" ? p.size : null;
  const idx = typeof p.outcomeIndex === "number" ? p.outcomeIndex : 0;
  const self = `row:${r.dedup_key ?? n}`;
  return {
    // 缺了钱包或代币说不出是哪张合单:自成一张。代币缺了用结果的编号(同一个市场里一一对应)。
    wallet:
      typeof p.proxyWallet === "string" ? p.proxyWallet.toLowerCase() : self,
    asset: typeof p.asset === "string" ? p.asset : `outcome:${idx}`,
    side: p.side === "SELL" ? "SELL" : "BUY",
    ts: typeof p.timestamp === "number" ? p.timestamp : (r.created_at ?? 0),
    dedupKey: r.dedup_key,
    smart: r.type === "smart",
    price,
    size: size ?? 0,
    usd: size != null ? size * price : 0,
    idx,
    outcome: typeof p.outcome === "string" ? p.outcome : null,
  };
}

/** 这一边的价格换到第一个结果那一侧;多结果市场的其它边没有等价映射,给 null(不画)。 */
function toCurve(
  price: number,
  idx: number,
  outcomeCount: number,
): { price: number; mapped: boolean } | null {
  if (!(price > 0 && price < 1)) return null;
  if (idx === 0) return { price, mapped: false };
  if (outcomeCount === 2 && idx === 1)
    return { price: 1 - price, mapped: true };
  return null;
}

interface MarkerOrderRow {
  id: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  first_ts: number;
  last_ts: number;
  smart: number;
}

/** dedup_key → 合单编号;键很多时分块,免得超过 SQLite 的参数上限。 */
function orderIdsOf(db: DB, keys: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < keys.length; i += 500) {
    const chunk = keys.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT dedup_key, order_id FROM order_fills
          WHERE dedup_key IN (${chunk.map(() => "?").join(", ")})`,
      )
      .all(...chunk) as { dedup_key: string; order_id: number }[];
    for (const r of rows) out.set(r.dedup_key, r.order_id);
  }
  return out;
}

function ordersOf(db: DB, ids: readonly number[]): Map<number, MarkerOrderRow> {
  const out = new Map<number, MarkerOrderRow>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT id, fills, usd, shares, vwap, first_ts, last_ts, smart FROM orders
          WHERE id IN (${chunk.map(() => "?").join(", ")})`,
      )
      .all(...chunk) as MarkerOrderRow[];
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

/**
 * 一组成交摆成一个标记:时刻是首笔,价格是均价(只有一笔时就是那一笔的价,和逐笔画法一样),
 * 换到第一个结果那一侧;多结果市场的其它边给 null。
 */
function orderMarker(
  fills: readonly MarkerFill[],
  o: {
    firstTs: number;
    lastTs: number;
    usd: number;
    vwap: number | null;
    count: number;
    smart: boolean;
    orderId: number | null;
  },
  outcomeCount: number,
): ReplayMarker | null {
  const head = fills[0];
  const single = o.count === 1 && fills.length === 1;
  const raw = single ? head.price : (o.vwap ?? head.price);
  const curve = toCurve(raw, head.idx, outcomeCount);
  if (!curve) return null;
  return {
    ts: single ? head.ts : o.firstTs,
    type: o.smart || fills.some((f) => f.smart) ? "smart" : "large",
    side: head.side as "BUY" | "SELL",
    price: curve.price,
    usd: single ? head.usd : o.usd,
    outcome: head.outcome,
    mappedFromOtherSide: curve.mapped,
    fills: o.count,
    durationSec: single ? 0 : Math.max(0, o.lastTs - o.firstTs),
    orderId: o.orderId,
  };
}

/**
 * 按合单画(markers=order):大额和聪明钱的告警并成一张合单一个标记,别的告警照旧一行一个(多出的
 * 三项是 null)。一行告警落在哪张合单里,用 order_fills.dedup_key 对上;归到合单的用合单表的合计、
 * 均价、笔数和首末时刻(抓取下限以下的、点名补读补上的算,挂单成交不算,和推送一致);归不到的
 * (引擎上线之前、关着或出错的时段)用 sessionize() 现切,间隔和最长时长按 rule。结果按时刻升序,
 * 同一秒的金额大的在前。
 */
export function mergeOrderMarkers(
  db: DB,
  rows: readonly MarkerAlertRow[],
  conditionId: string,
  outcomeCount: number,
  rule: OrderRule,
): ReplayMarker[] {
  const out: ReplayMarker[] = [];
  const fills: MarkerFill[] = [];
  const byKey = new Map<string, MarkerFill>();
  rows.forEach((r, n) => {
    if (!isFillAlert(r.type)) {
      const m = alertToMarker(r, conditionId, outcomeCount);
      if (m) out.push({ ...m, ...NOT_AN_ORDER });
      return;
    }
    const f = markerFill(r, conditionId, n);
    if (!f) return;
    // 同一笔成交记了两行(大额和聪明钱):只算一次,有一行是聪明钱就标。
    if (f.dedupKey != null) {
      const seen = byKey.get(f.dedupKey);
      if (seen) {
        if (f.smart) seen.smart = true;
        return;
      }
      byKey.set(f.dedupKey, f);
    }
    fills.push(f);
  });

  const ids = orderIdsOf(db, [...byKey.keys()]);
  const byOrder = new Map<number, MarkerFill[]>();
  let loose: MarkerFill[] = [];
  for (const f of fills) {
    const id = f.dedupKey != null ? ids.get(f.dedupKey) : undefined;
    if (id == null) {
      loose.push(f);
      continue;
    }
    const list = byOrder.get(id);
    if (list) list.push(f);
    else byOrder.set(id, [f]);
  }
  const orders = ordersOf(db, [...byOrder.keys()]);
  for (const [id, list] of byOrder) {
    const o = orders.get(id);
    if (!o) {
      // 合单行不在了(不该发生):这几行当没归到合单的现切。
      loose = loose.concat(list);
      continue;
    }
    list.sort((a, b) => a.ts - b.ts);
    const m = orderMarker(
      list,
      {
        firstTs: o.first_ts,
        lastTs: o.last_ts,
        usd: o.usd,
        vwap: o.vwap ?? (o.shares > 0 ? o.usd / o.shares : null),
        count: o.fills,
        smart: o.smart === 1,
        orderId: id,
      },
      outcomeCount,
    );
    if (m) out.push(m);
  }
  for (const s of sessionize(loose, rule)) {
    let usd = 0;
    let shares = 0;
    for (const f of s.fills) {
      usd += f.usd;
      shares += f.size;
    }
    const m = orderMarker(
      s.fills,
      {
        firstTs: s.firstTs,
        lastTs: s.lastTs,
        usd,
        vwap: shares > 0 ? usd / shares : null,
        count: s.fills.length,
        smart: false,
        orderId: null,
      },
      outcomeCount,
    );
    if (m) out.push(m);
  }
  return out.sort((a, b) => a.ts - b.ts || b.usd - a.usd);
}

/**
 * 按合单画时的复盘标记:读 MARKER_CAP × MARKER_READ_FACTOR 行告警,先归并再截断到 MARKER_CAP 个
 * (默认留最早的,newest 留最新的)。capped:告警读满了,或者归并之后还超过上限。
 */
export function collectOrderMarkers(
  db: DB,
  conditionId: string,
  opts: { nowSec?: number; outcomeCount?: number; newest?: boolean } = {},
): { markers: ReplayMarker[]; capped: boolean; rule: OrderRule } {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const readCap = MARKER_CAP * MARKER_READ_FACTOR;
  const rows = db
    .prepare(
      `SELECT type, payload, created_at, dedup_key FROM alerts
        WHERE created_at >= ? AND payload LIKE ?
        ORDER BY created_at ${opts.newest ? "DESC" : "ASC"} LIMIT ?`,
    )
    .all(
      nowSec - WINDOW_DAYS * 86_400,
      `%${conditionId}%`,
      readCap,
    ) as MarkerAlertRow[];
  const rule = orderRuleOf(db);
  const merged = mergeOrderMarkers(
    db,
    rows,
    conditionId,
    opts.outcomeCount ?? 2,
    rule,
  );
  return {
    markers: opts.newest
      ? merged.slice(-MARKER_CAP)
      : merged.slice(0, MARKER_CAP),
    capped: rows.length >= readCap || merged.length > MARKER_CAP,
    rule,
  };
}

/** 曲线区间:有告警从首告警前推 4h,无告警回看 48h;收盘截到结算后 2h。 */
export function replayRange(
  markers: { ts: number }[],
  nowSec: number,
  meta: { closed: boolean; endDateSec: number | null },
): { startTs: number; endTs: number } {
  const startTs =
    markers.length > 0
      ? Math.min(...markers.map((m) => m.ts)) - PAD_BEFORE_SEC
      : nowSec - EMPTY_LOOKBACK_SEC;
  const endTs =
    meta.closed && meta.endDateSec != null
      ? Math.min(nowSec, meta.endDateSec + AFTER_CLOSE_SEC)
      : nowSec;
  return { startTs, endTs: Math.max(endTs, startTs + 3600) };
}

/**
 * 近 7 天视图的区间:[现在 − 7 天, 现在],已收盘的截到结算后 2h(同
 * replayRange)。收盘早于 7 天前、剩不到 1 小时可画 → null:1 分钟数据已经
 * 不在上游了,这个市场只有全程视图。
 */
export function fineRange(
  nowSec: number,
  meta: { closed: boolean; endDateSec: number | null },
): { startTs: number; endTs: number } | null {
  const startTs = nowSec - FINE_SPAN_SEC;
  const endTs =
    meta.closed && meta.endDateSec != null
      ? Math.min(nowSec, meta.endDateSec + AFTER_CLOSE_SEC)
      : nowSec;
  return endTs - startTs >= FINE_MIN_SPAN_SEC ? { startTs, endTs } : null;
}

/** 复盘图上的一笔大额成交(空心圈)。 */
export interface ReplayTrade {
  ts: number;
  side: "BUY" | "SELL";
  /** 已映射到 index 0 坐标的价格。 */
  price: number;
  /** 成交额 = 份额 × 成交价(映射前的价)。 */
  usd: number;
  outcome: string;
  mappedFromOtherSide: boolean;
}

/**
 * 市场成交 → 复盘图上的空心圈(升序),只留 [startTs, endTs] 内的。坐标规则
 * 与告警标记相同:二元市场 index 1 按 1−p 映射,多结果市场的其它边不画。
 * 同一笔(dedupKey 相同)只画一次。
 */
export function toReplayTrades(
  trades: Trade[],
  opts: { outcomeCount: number; startTs: number; endTs: number },
): ReplayTrade[] {
  const seen = new Set<string>();
  const out: ReplayTrade[] = [];
  for (const t of trades) {
    if (t.timestamp < opts.startTs || t.timestamp > opts.endTs) continue;
    if (!(t.price > 0 && t.price < 1) || !(t.size > 0)) continue;
    let price = t.price;
    let mapped = false;
    if (t.outcomeIndex !== 0) {
      if (opts.outcomeCount === 2 && t.outcomeIndex === 1) {
        price = 1 - t.price;
        mapped = true;
      } else {
        continue;
      }
    }
    const k = dedupKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      ts: t.timestamp,
      side: t.side,
      price,
      usd: notionalUsd(t),
      outcome: t.outcome,
      mappedFromOtherSide: mapped,
    });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}
