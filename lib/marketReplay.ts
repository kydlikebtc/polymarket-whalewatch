import type { DB } from "./db";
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
//   - 全程:CLOB 的 10 分钟曲线,从首条告警前 4h 起(replayRange),只标本站告警。
// 两种都只用于展示;告警成绩始终按 CLOB 价格算。

export interface ReplayMarker {
  ts: number;
  type: string;
  side: "BUY" | "SELL";
  /** 已映射到 index 0 坐标的价格。 */
  price: number;
  usd: number;
  outcome: string | null;
  mappedFromOtherSide: boolean;
}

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
