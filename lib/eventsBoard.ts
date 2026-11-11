import type { DB } from "./db";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { SNAPSHOT_STALE_AFTER_SEC } from "./seriesStatus";
import { readSumRows } from "./yieldBoard";
import type { SumQuotes, SumRow } from "./yieldRules";
import { readYieldRun, YIELD_STALE_AFTER_SEC } from "./yieldSweep";

// 事件总表(/events,Coinglass 方向第三期 ⑤ G24,2026-11-11)的读取层:一行一个事件。
//
// 零上游,两样本地的数拼起来:
//   - 行情快照(lib/marketSnapshot.ts 的 market_latest):24h 成交前 1,000 的市场,每个市场
//     都带着所属事件的 24h 成交、未平仓量和流动性(gamma 给的,整个事件的数)。这一轮快照
//     里至少有一个市场的事件才进表;短周期盘(几分钟一轮的涨跌盘)不进。
//   - 本站每 10 分钟读一次的负风险加总(lib/negRiskSums.ts 的 neg_risk_sum,成交最大的
//     150 个负风险事件,只用 30 分钟以内的读数):整组结果有几个、谁领先,卖一、买一加总
//     和手续费。加总偏离由页面按 lib/yieldRules.ts 的 sumEdges 算,和 /yield 同一条。
//
// 各列的口径:
//   - 24h 成交、流动性:事件的数;上游没给时退回表里这几个市场的合计。未平仓量只用事件的
//     数(一个负风险市场自己的未平仓量会跟着价格动,不能加起来顶替)。
//   - 市场数:有整组加总的负风险事件是那一组开着的结果数,其余只数表里的市场(事件里
//     成交排在 1,000 名以外的市场不在表里)。
//   - 领先:负风险事件(结果互斥)是展示价最高的那个结果,有整组加总就按整组挑,没有就只
//     在表里的市场里挑(partial);别的事件是表里 24h 成交最大的那个市场价格高的一边。
//   - 截止:表里这几个市场里最早的截止(和 /markets 按事件看的那一列一样)。
//
// 页面按品类、自选、搜索词在浏览器里筛,这里给全部(一轮快照一般是几百个事件)。只是
// 展示:不写 alerts,不进战绩、评分、信号总线和推送。

/** 领先的是哪一种:见 EventLead。 */
export type EventLeadKind = "outcome" | "side" | "top";

export interface EventLead {
  /**
   * outcome:负风险事件里展示价最高的那个结果(它的 Yes 价);side:只有一个市场的事件,
   * 那个市场价格高的一边;top:几个市场的事件,表里 24h 成交最大的那个市场价格高的一边。
   */
  kind: EventLeadKind;
  /** 结果名(负风险的是那个结果,别的是那一边);上游没给是 null。 */
  label: string | null;
  /** 展示价,0–1。 */
  price: number;
  /** 领先的那个市场(表里的);按整组加总挑出来的结果不知道是哪个市场,是 null。 */
  conditionId: string | null;
  /** 那个市场的标题(top 时页面写在结果名下面)。 */
  market: string | null;
  /** 负风险事件没有整组加总的读数,只在表里的市场里挑的。 */
  partial: boolean;
}

/** 那个事件的负风险加总(一组互斥结果;一个事件有几组时取结果最多的那组)。 */
export interface EventSum extends SumQuotes {
  /** 加进来的结果(没结束、开着的)几个,其中买一卖一都有的几个,还没开放的几个。 */
  markets: number;
  quoted: number;
  inactive: number;
  /** 事件允许以后再加选项:一整套不一定值 $1。 */
  augmented: boolean;
  readAt: number;
}

export interface EventRow {
  slug: string;
  title: string;
  category: string | null;
  subcategory: string | null;
  negRisk: boolean;
  /** 这一轮行情快照里这个事件有几个市场。 */
  listed: number;
  /** 市场数:有整组加总时取那一组开着的结果数(和 listed 取大的),其余就是 listed。 */
  markets: number;
  /** 表里这几个市场的 conditionId,24h 成交从大到小:页面拿它按自选筛。 */
  cids: string[];
  /** 搜索用的字:事件名、slug、表里市场的标题和领先的结果名,小写。 */
  hay: string;
  vol24: number | null;
  oi: number | null;
  liq: number | null;
  endTs: number | null;
  lead: EventLead | null;
  sum: EventSum | null;
}

export interface EventsBoard {
  nowSec: number;
  /** 行情快照最新一轮的时刻;一行都没有是 null。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  /** 负风险加总那条循环上一次跑成的时刻;还没跑过是 null。 */
  passAt: number | null;
  passStale: boolean;
  /** 按事件的 24h 成交从大到小。 */
  events: EventRow[];
}

/** 读取层要的 market_latest 列(测试里直接拿它造行)。 */
export interface EventMarketRow {
  condition_id: string;
  rank: number;
  seen_at: number;
  title: string | null;
  event_slug: string;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  price1: number | null;
  vol24: number | null;
  liq: number | null;
  event_oi: number | null;
  event_vol24: number | null;
  event_liq: number | null;
  end_ts: number | null;
  neg_risk: number;
}

const EVENT_MARKETS_SQL = `
  SELECT condition_id, rank, seen_at, title, event_slug, event_title, category, subcategory,
         outcome0, outcome1, price, price1, vol24, liq, event_oi, event_vol24, event_liq,
         end_ts, neg_risk
    FROM market_latest
   WHERE seen_at >= ? AND short_window = 0 AND event_slug IS NOT NULL AND event_slug != ''
   ORDER BY seen_at DESC, rank ASC`;

const round = (v: number | null): number | null =>
  v == null ? null : Math.round(v);
const round4 = (v: number): number => Math.round(v * 1e4) / 1e4;

/** 几个读数加起来;一个读数都没有是 null(不是 0)。 */
function sumOf(vs: readonly (number | null)[]): number | null {
  let s: number | null = null;
  for (const v of vs) if (v != null) s = (s ?? 0) + v;
  return s;
}

const byVolDesc = (a: EventMarketRow, b: EventMarketRow): number =>
  (b.vol24 ?? -1) - (a.vol24 ?? -1) || a.rank - b.rank;

/** 一个二元市场价格高的那一边:第一个结果不低于 50¢ 就是它,否则是第二个。 */
function leadingSide(
  m: EventMarketRow & { price: number },
): Pick<EventLead, "label" | "price"> {
  if (m.price >= 0.5) return { label: m.outcome0, price: round4(m.price) };
  return { label: m.outcome1, price: round4(m.price1 ?? 1 - m.price) };
}

const priced = (m: EventMarketRow): m is EventMarketRow & { price: number } =>
  m.price != null;

/** 领先的结果或那一边(规则在文件头)。markets 是这个事件表里的市场,24h 成交从大到小。 */
export function eventLead(
  markets: readonly EventMarketRow[],
  negRisk: boolean,
  sum: SumRow | null,
): EventLead | null {
  if (negRisk) {
    if (sum?.lead) {
      return {
        kind: "outcome",
        label: sum.lead.label,
        price: round4(sum.lead.price),
        conditionId: null,
        market: null,
        partial: false,
      };
    }
    let best: (EventMarketRow & { price: number }) | null = null;
    for (const m of markets) {
      if (priced(m) && (best == null || m.price > best.price)) best = m;
    }
    if (!best) return null;
    return {
      kind: "outcome",
      label: best.title,
      price: round4(best.price),
      conditionId: best.condition_id,
      market: best.title,
      partial: true,
    };
  }
  const top = markets.find(priced);
  if (!top) return null;
  return {
    kind: markets.length === 1 ? "side" : "top",
    ...leadingSide(top),
    conditionId: top.condition_id,
    market: top.title,
    partial: false,
  };
}

/** 一个事件有几组加总时(少见)取结果最多的那组,一样多取 grp 小的。 */
function pickSums(sums: readonly SumRow[]): Map<string, SumRow> {
  const by = new Map<string, SumRow>();
  for (const s of sums) {
    const cur = by.get(s.eventSlug);
    if (
      !cur ||
      s.markets > cur.markets ||
      (s.markets === cur.markets && s.grp < cur.grp)
    ) {
      by.set(s.eventSlug, s);
    }
  }
  return by;
}

/**
 * 把表里的市场按事件归成行。rows 要按 seen_at 从新到旧、同一轮里按名次排(EVENT_MARKETS_SQL
 * 的顺序):事件的那几个数取最新那一轮、名次最前的那一行。
 */
export function eventRowsOf(
  rows: readonly EventMarketRow[],
  sums: readonly SumRow[],
): EventRow[] {
  const groups = new Map<string, EventMarketRow[]>();
  for (const r of rows) {
    const g = groups.get(r.event_slug);
    if (g) g.push(r);
    else groups.set(r.event_slug, [r]);
  }
  const sumBy = pickSums(sums);
  const out: EventRow[] = [];
  for (const [slug, ms] of groups) {
    const head = ms[0];
    const byVol = [...ms].sort(byVolDesc);
    const negRisk = ms.some((m) => m.neg_risk === 1);
    const s = negRisk ? (sumBy.get(slug) ?? null) : null;
    const lead = eventLead(byVol, negRisk, s);
    const catRow = ms.find((m) => m.category);
    const title =
      ms.find((m) => m.event_title)?.event_title ||
      s?.title ||
      byVol[0].title ||
      slug;
    let endTs: number | null = null;
    for (const m of ms) {
      if (m.end_ts != null && (endTs == null || m.end_ts < endTs)) {
        endTs = m.end_ts;
      }
    }
    const hay = [
      title,
      slug,
      ...byVol.map((m) => m.title),
      lead?.kind === "outcome" ? lead.label : null,
    ]
      .filter((v): v is string => !!v)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join("\n")
      .toLowerCase();
    out.push({
      slug,
      title,
      category: catRow?.category ?? null,
      subcategory: catRow?.category ? (catRow.subcategory ?? null) : null,
      negRisk,
      listed: ms.length,
      markets: s ? Math.max(s.markets, ms.length) : ms.length,
      cids: byVol.map((m) => m.condition_id),
      hay,
      vol24: round(head.event_vol24 ?? sumOf(ms.map((m) => m.vol24))),
      oi: round(head.event_oi),
      liq: round(head.event_liq ?? sumOf(ms.map((m) => m.liq))),
      endTs: endTs ?? s?.endTs ?? null,
      lead,
      sum: s
        ? {
            markets: s.markets,
            quoted: s.quoted,
            inactive: s.inactive,
            augmented: s.augmented,
            ask: s.ask,
            bid: s.bid,
            feeAsk: s.feeAsk,
            feeBid: s.feeBid,
            readAt: s.readAt,
          }
        : null,
    });
  }
  out.sort(
    (a, b) =>
      (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
      (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  return out;
}

/** 从库里读一份。几毫秒:总表一两千行按事件归并,加上一两百行负风险加总。 */
export function readEventsBoard(db: DB, nowSec: number): EventsBoard {
  const run = readYieldRun(db);
  const passAt = run?.lastOkAt ?? null;
  const asOf =
    (
      db.prepare("SELECT MAX(seen_at) AS at FROM market_latest").get() as {
        at: number | null;
      }
    ).at ?? null;
  const board: EventsBoard = {
    nowSec,
    asOf,
    stale: false,
    partial: false,
    passAt,
    passStale: passAt != null && nowSec - passAt > YIELD_STALE_AFTER_SEC,
    events: [],
  };
  if (asOf == null) return board;

  const lastSweep = db
    .prepare("SELECT complete FROM series_sweep ORDER BY ts DESC LIMIT 1")
    .get() as { complete: number } | undefined;
  board.stale = nowSec - asOf > SNAPSHOT_STALE_AFTER_SEC;
  board.partial = lastSweep != null && lastSweep.complete !== 1;
  const rows = db
    .prepare(EVENT_MARKETS_SQL)
    .all(asOf - LATEST_FRESH_SEC) as EventMarketRow[];
  board.events = eventRowsOf(rows, readSumRows(db, nowSec));
  return board;
}
