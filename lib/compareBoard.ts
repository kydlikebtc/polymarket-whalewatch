import {
  COMPARE_QUOTE_FRESH_SEC,
  type CompareBoard,
  type CompareRow,
} from "./compareRules";
import type { DB } from "./db";
import { kalshiMid } from "./kalshi";
import { pmSideMid } from "./kalshiPairing";
import { readKalshiRun, KALSHI_STALE_AFTER_SEC } from "./kalshiSweep";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { SNAPSHOT_STALE_AFTER_SEC } from "./seriesStatus";

// 跨平台价差(/compare,Coinglass 方向第五期 G18,2026-11-12)的读取层。零上游:
//   - Kalshi 一边是那条循环(lib/kalshiSweep.ts)存进 cross_pair 的配对和报价,只用 30 分钟
//     以内读到的;
//   - Polymarket 一边的价格、成交、品类从行情快照(market_latest)现读,只用最近两轮见到的
//     市场:那个市场掉出了前 1,000、不再接单,这一对就不列。
// 价差 = Kalshi 的中间价 − Polymarket 这一边的中间价(都是 0–1)。两边的中间价都是「买一卖一
// 都有取中点,不然退到展示价 / 最新成交」,所以没挂单的一边是参考价。
//
// 页面按品类、自选、价差大小、两边都有挂单在浏览器里筛,这里给全部。只是展示和研究读数:
// 不写 alerts,不进战绩、评分、信号总线和推送,也不进数据接口和 CSV 导出。

interface DbRow {
  condition_id: string;
  side: number;
  pm_event: string;
  pm_label: string;
  kind: string;
  ticker: string;
  event_ticker: string;
  series_ticker: string | null;
  kalshi_title: string;
  kalshi_sub: string | null;
  kalshi_label: string | null;
  single: number;
  event_score: number;
  leg_score: number;
  close_ts: number | null;
  yes_bid: number | null;
  yes_ask: number | null;
  last_price: number | null;
  volume_24h: number | null;
  open_interest: number | null;
  quoted_at: number;
  slug: string | null;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  last_trade: number | null;
  bid: number | null;
  ask: number | null;
  vol24: number | null;
  end_ts: number | null;
}

const round = (v: number | null): number | null =>
  v == null ? null : Math.round(v);

export function readCompareBoard(db: DB, nowSec: number): CompareBoard {
  const run = readKalshiRun(db);
  const passAt = run?.lastOkAt ?? null;
  const asOf =
    (
      db.prepare("SELECT MAX(seen_at) AS at FROM market_latest").get() as {
        at: number | null;
      }
    ).at ?? null;
  const board: CompareBoard = {
    nowSec,
    rows: [],
    asOf,
    stale: asOf != null && nowSec - asOf > SNAPSHOT_STALE_AFTER_SEC,
    passAt,
    passStale: passAt != null && nowSec - passAt > KALSHI_STALE_AFTER_SEC,
    run: run
      ? {
          startedAt: run.startedAt,
          catalogEvents: run.catalogEvents,
          catalogAt: run.catalogAt,
          pmEvents: run.pmEvents,
          eventPairs: run.eventPairs,
          quotedEvents: run.quotedEvents,
        }
      : null,
  };
  if (asOf == null) return board;
  const latestFloor = asOf - LATEST_FRESH_SEC;

  const rows = db
    .prepare(
      `SELECT p.condition_id, p.side, p.pm_event, p.pm_label, p.kind, p.ticker,
              p.event_ticker, p.series_ticker, p.kalshi_title, p.kalshi_sub,
              p.kalshi_label, p.single, p.event_score, p.leg_score, p.close_ts,
              p.yes_bid, p.yes_ask, p.last_price, p.volume_24h, p.open_interest,
              p.quoted_at,
              l.slug, l.title, l.event_slug, l.event_title, l.category, l.subcategory,
              l.outcome0, l.outcome1, l.price, l.last_trade, l.bid, l.ask, l.vol24,
              l.end_ts
         FROM cross_pair p
         JOIN market_latest l ON l.condition_id = p.condition_id
        WHERE p.quoted_at >= ? AND l.seen_at >= ? AND l.accepting = 1`,
    )
    .all(nowSec - COMPARE_QUOTE_FRESH_SEC, latestFloor) as DbRow[];
  if (rows.length === 0) return board;

  // 事件的 24h 成交:快照里这个事件所有市场的合计(不只配上的那几个),和配对时排序用的同一个数
  const eventVol = new Map<string, number>();
  for (const r of db
    .prepare(
      `SELECT COALESCE(event_slug, 'm:' || condition_id) AS k, SUM(COALESCE(vol24, 0)) AS v
         FROM market_latest
        WHERE seen_at >= ? AND short_window = 0 AND accepting = 1
        GROUP BY k`,
    )
    .all(latestFloor) as { k: string; v: number }[]) {
    eventVol.set(r.k, r.v);
  }

  for (const r of rows) {
    const side: 0 | 1 = r.side === 1 ? 1 : 0;
    const kind = r.kind === "outcome" ? "outcome" : "question";
    const pm = pmSideMid(
      { bid: r.bid, ask: r.ask, price: r.price, lastTrade: r.last_trade },
      side,
    );
    const kalshiPrice = kalshiMid({
      yesBid: r.yes_bid,
      yesAsk: r.yes_ask,
      lastPrice: r.last_price,
    });
    const label =
      kind === "question"
        ? (r.title ?? r.pm_label)
        : ((side === 0 ? r.outcome0 : r.outcome1) ?? r.pm_label);
    const row: CompareRow = {
      conditionId: r.condition_id,
      side,
      kind,
      eventKey: r.pm_event,
      eventSlug: r.event_slug,
      eventTitle: r.event_title ?? r.title ?? r.pm_event,
      marketSlug: r.slug,
      marketTitle: r.title,
      label,
      category: r.category,
      subcategory: r.subcategory,
      pmPrice: pm.mid,
      pmTwoSided: pm.twoSided,
      pmVol24: round(r.vol24),
      eventVol24: Math.round(eventVol.get(r.pm_event) ?? r.vol24 ?? 0),
      endTs: r.end_ts,
      ticker: r.ticker,
      eventTicker: r.event_ticker,
      seriesTicker: r.series_ticker,
      kalshiTitle: r.kalshi_title,
      kalshiSub: r.kalshi_sub,
      kalshiLabel: r.kalshi_label,
      kalshiPrice,
      kalshiBid: r.yes_bid,
      kalshiAsk: r.yes_ask,
      kalshiTwoSided: r.yes_bid != null && r.yes_ask != null,
      kalshiVol24: round(r.volume_24h),
      kalshiOi: round(r.open_interest),
      closeTs: r.close_ts,
      quotedAt: r.quoted_at,
      single: r.single === 1,
      eventScore: r.event_score,
      legScore: r.leg_score,
      gap:
        pm.mid != null && kalshiPrice != null
          ? Math.round((kalshiPrice - pm.mid) * 10_000) / 10_000
          : null,
    };
    board.rows.push(row);
  }
  board.rows.sort(
    (a, b) =>
      b.eventVol24 - a.eventVol24 ||
      (a.eventKey < b.eventKey ? -1 : a.eventKey > b.eventKey ? 1 : 0) ||
      (b.pmVol24 ?? -1) - (a.pmVol24 ?? -1) ||
      (a.conditionId < b.conditionId ? -1 : 1) ||
      a.side - b.side,
  );
  return board;
}
