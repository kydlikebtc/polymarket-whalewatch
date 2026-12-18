import type { DB } from "./db";
import type { LadderInversion, LadderKind } from "./ladder";
import { LADDER_FRESH_SEC } from "./ladderSweep";

// 阶梯盘读数（Y12，T35）的读取层：事件页的隐含分布图、/yield 的「阶梯倒挂」表、机会榜的那一栏、
// 倒挂提醒都从这里读 ladder_latest（T34 每 10 分钟随收益循环写一次）。零上游。
//
// 只用 LADDER_FRESH_SEC（30 分钟）以内的读数：那条循环停了，页面和提醒都不拿旧盘口说话。
// 区间盘没有倒挂这一说（整套的加总偏离在 /yield 的加总偏离表里），倒挂只来自阈值盘。

/** 一格（存的时候是短键）。 */
export interface LadderRungView {
  conditionId: string;
  label: string;
  lo: number | null;
  hi: number | null;
  price: number | null;
  price24: number | null;
  bid: number | null;
  ask: number | null;
}

export interface LadderView {
  eventSlug: string;
  kind: LadderKind;
  title: string | null;
  readAt: number;
  rungs: LadderRungView[];
  median: number | null;
  medianEdge: "below" | "above" | null;
  median24: number | null;
  sumDev: number | null;
  inversions: LadderInversion[];
  feeUnknown: number;
  dropped: number;
  vol24: number | null;
  endTs: number | null;
}

interface LadderRow {
  event_slug: string;
  kind: string;
  read_at: number;
  title: string | null;
  median: number | null;
  median_edge: string | null;
  median24: number | null;
  sum_dev: number | null;
  fee_unknown: number;
  dropped: number;
  vol24: number | null;
  end_ts: number | null;
  rungs: string;
  inversions: string;
}

const KIND_ORDER: Record<LadderKind, number> = { range: 0, up: 1, down: 2 };
const isKind = (k: string): k is LadderKind =>
  k === "range" || k === "up" || k === "down";
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function parseJson(text: string): unknown[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function rungsOf(text: string): LadderRungView[] {
  const out: LadderRungView[] = [];
  for (const x of parseJson(text)) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    if (typeof r.cid !== "string" || typeof r.label !== "string") continue;
    out.push({
      conditionId: r.cid,
      label: r.label,
      lo: num(r.lo),
      hi: num(r.hi),
      price: num(r.p),
      price24: num(r.p24),
      bid: num(r.bid),
      ask: num(r.ask),
    });
  }
  return out;
}

function inversionsOf(text: string): LadderInversion[] {
  const out: LadderInversion[] = [];
  for (const x of parseJson(text)) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const ask = num(r.ask);
    const bid = num(r.bid);
    const edge = num(r.edge);
    const fees = num(r.fees);
    if (
      typeof r.buy !== "string" ||
      typeof r.sell !== "string" ||
      ask == null ||
      bid == null ||
      edge == null ||
      fees == null
    ) {
      continue;
    }
    out.push({
      buy: r.buy,
      sell: r.sell,
      buyLabel: typeof r.buyLabel === "string" ? r.buyLabel : "",
      sellLabel: typeof r.sellLabel === "string" ? r.sellLabel : "",
      ask,
      bid,
      edge,
      fees,
    });
  }
  return out.sort((a, b) => b.edge - a.edge);
}

function toView(r: LadderRow): LadderView | null {
  if (!isKind(r.kind)) return null;
  const edge = r.median_edge;
  return {
    eventSlug: r.event_slug,
    kind: r.kind,
    title: r.title,
    readAt: r.read_at,
    rungs: rungsOf(r.rungs),
    median: r.median,
    medianEdge: edge === "below" || edge === "above" ? edge : null,
    median24: r.median24,
    sumDev: r.sum_dev,
    inversions: inversionsOf(r.inversions),
    feeUnknown: r.fee_unknown,
    dropped: r.dropped,
    vol24: r.vol24,
    endTs: r.end_ts,
  };
}

const COLS = `event_slug, kind, read_at, title, median, median_edge, median24, sum_dev,
              fee_unknown, dropped, vol24, end_ts, rungs, inversions`;

/** 一个事件的几条阶梯（区间、向上、向下的顺序）；没有新鲜读数是空数组。 */
export function readEventLadders(
  db: DB,
  eventSlug: string,
  nowSec: number,
): LadderView[] {
  const rows = db
    .prepare(
      `SELECT ${COLS} FROM ladder_latest WHERE event_slug = ? AND read_at >= ?`,
    )
    .all(eventSlug, nowSec - LADDER_FRESH_SEC) as LadderRow[];
  return rows
    .map(toView)
    .filter((v): v is LadderView => v != null && v.rungs.length > 0)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

/** /yield「阶梯倒挂」一行：一条阶梯扣费后差额最大的那一对，和这条阶梯一共几对。 */
export interface LadderInversionRow {
  eventSlug: string;
  title: string | null;
  kind: "up" | "down";
  category: string | null;
  subcategory: string | null;
  best: LadderInversion;
  /** 这条阶梯全部倒挂的对（≤ 20，按差额从大到小），第一对就是 best。 */
  inversions: LadderInversion[];
  pairs: number;
  rungs: number;
  vol24: number | null;
  endTs: number | null;
  readAt: number;
}

export interface LadderInversionBoard {
  rows: LadderInversionRow[];
  /** 30 分钟内读到的阶梯条数（区间 + 阈值），和手续费读不懂、没判断的对数。 */
  ladders: number;
  thresholdLadders: number;
  feeUnknown: number;
  /** 最新一次读到阶梯的时刻；null = 还没有。 */
  readAt: number | null;
}

/** 新鲜读数里有倒挂的阈值阶梯，按扣费后差额从大到小。 */
export function readLadderInversions(
  db: DB,
  nowSec: number,
): LadderInversionBoard {
  const rows = db
    .prepare(
      `SELECT ${COLS.replace(/(\w+)/g, "l.$1")}, ec.category AS category, ec.subcategory AS subcategory
         FROM ladder_latest l
         LEFT JOIN event_category ec ON ec.event_slug = l.event_slug
        WHERE l.read_at >= ?`,
    )
    .all(nowSec - LADDER_FRESH_SEC) as (LadderRow & {
    category: string | null;
    subcategory: string | null;
  })[];
  const out: LadderInversionBoard = {
    rows: [],
    ladders: 0,
    thresholdLadders: 0,
    feeUnknown: 0,
    readAt: null,
  };
  for (const r of rows) {
    const v = toView(r);
    if (!v) continue;
    out.ladders++;
    out.readAt = Math.max(out.readAt ?? 0, v.readAt);
    if (v.kind === "range") continue;
    out.thresholdLadders++;
    out.feeUnknown += v.feeUnknown;
    const best = v.inversions[0];
    if (!best) continue;
    out.rows.push({
      eventSlug: v.eventSlug,
      title: v.title,
      kind: v.kind,
      category: r.category,
      subcategory: r.subcategory,
      best,
      inversions: v.inversions,
      pairs: v.inversions.length,
      rungs: v.rungs.length,
      vol24: v.vol24,
      endTs: v.endTs,
      readAt: v.readAt,
    });
  }
  out.rows.sort(
    (a, b) =>
      b.best.edge - a.best.edge ||
      (b.vol24 ?? 0) - (a.vol24 ?? 0) ||
      (a.eventSlug < b.eventSlug ? -1 : 1),
  );
  return out;
}

/**
 * 机会榜那一栏：每个市场作为倒挂两腿之一时，扣费后最大的差额（每股，0–1 的价格单位）。没有的市场不在表里。
 */
export function ladderEdgeByMarket(
  board: LadderInversionBoard,
): Map<string, { edge: number; eventSlug: string }> {
  const out = new Map<string, { edge: number; eventSlug: string }>();
  for (const r of board.rows) {
    for (const inv of r.inversions) {
      for (const cid of [inv.buy, inv.sell]) {
        const prev = out.get(cid);
        if (!prev || prev.edge < inv.edge)
          out.set(cid, { edge: inv.edge, eventSlug: r.eventSlug });
      }
    }
  }
  return out;
}
