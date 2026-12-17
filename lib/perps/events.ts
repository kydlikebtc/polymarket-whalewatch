import type { DB } from "../db";

// 永续大户的开平仓事件（Y8，T29，2026-12-17）。每轮大户仓位写完以后，拿这一轮和上一轮比，同一个品种
// 里按账户认出五种动作，写进 perps_events（留 90 天）：
//
//   开仓 open   上一轮没有、这一轮有
//   加仓 add    同一方向，数量多了 10% 以上
//   减仓 reduce 同一方向，数量少了 10% 以上
//   平仓 close  上一轮有、这一轮没有
//   反手 flip   方向变了（只出这一条，不再另出平仓和开仓）
//
// 两条防误报的规则（docs/plans/2026-12-17-y-series-phase4.md「T29」）：
//
// 1. 只比两轮都读全的品种。某个品种在这一轮或上一轮读失败（perps_position_reads.ok = 0，或者那一轮
//    根本没有它的读取记录），这个品种这一轮不出任何事件：读不到不能当成平仓。
// 2. 边界。上游每个品种只给前 1,000 仓，一个仓位掉出或挤进前 1,000 会被误认成平仓或开仓。所以当上游报的
//    总数超过本站存下的行数（榜没读全）时，开仓和平仓只认「离边界够远」的：名义价值 ≥ $50,000，并且 ≥
//    那一轮最后一名名义价值的两倍。开仓看上一轮的边界（它上一轮会不会只是藏在前 1,000 外面），平仓看这一轮的
//    边界（它这一轮会不会只是掉到前 1,000 外面）。上游没报总数时按没读全处理。总数不超过行数时全部都认。
//    加仓、减仓、反手两轮都在榜上，不受边界影响。
//
// 一个账户在一个品种里按净仓位算：多头的数量记正、空头记负，同一账户两边都有时相加；方向未知的行不算。
// 价格是这一轮写事件时品种表里的标记价。只陈述动作，不推断意图；推送是 T30 的事，默认关。

export const PERPS_EVENT_TYPES = [
  "open",
  "add",
  "reduce",
  "close",
  "flip",
] as const;
export type PerpsEventType = (typeof PERPS_EVENT_TYPES)[number];

/** 加仓、减仓的门槛：数量变化至少 10%。 */
export const PERPS_EVENT_CHANGE = 0.1;
/** 榜没读全时开仓、平仓的名义价值下限。 */
export const PERPS_EVENT_MIN_USD = 50_000;
/** 榜没读全时，开仓、平仓的名义价值至少是那一轮最后一名的几倍。 */
export const PERPS_EVENT_EDGE_MULT = 2;
const EPS = 1e-12;

export interface NetPosition {
  /** 净数量：多头正、空头负。 */
  size: number;
  notional: number;
}

export interface RoundSide {
  positions: Map<string, NetPosition>;
  /** 上游报的仓位总数；null 是没报。 */
  total: number | null;
  /** 本站存下的行数。 */
  rows: number;
  /** 这一轮存下的最后一名的名义价值（没有行是 0）。 */
  lastNotional: number;
}

export interface PerpsEventDraft {
  account: string;
  type: PerpsEventType;
  side: "long" | "short";
  sizeBefore: number;
  sizeAfter: number;
  notional: number;
}

/** 榜没读全：上游报的总数比存下的行多，或者上游没报总数。 */
export function truncated(r: Pick<RoundSide, "total" | "rows">): boolean {
  return r.total == null || r.total > r.rows;
}

/** 离边界够远：榜读全了就都算；没读全时要 ≥ $50k 且 ≥ 最后一名的两倍。 */
export function clearOfEdge(notional: number, edge: RoundSide): boolean {
  if (!truncated(edge)) return true;
  return (
    notional >= PERPS_EVENT_MIN_USD - EPS &&
    notional >= PERPS_EVENT_EDGE_MULT * edge.lastNotional - EPS
  );
}

const sideOf = (size: number): "long" | "short" =>
  size > 0 ? "long" : "short";

/** 一个品种相邻两轮比出来的事件（两轮都读全才调用它）。按账户排序，结果是确定的。 */
export function diffRounds(prev: RoundSide, cur: RoundSide): PerpsEventDraft[] {
  const out: PerpsEventDraft[] = [];
  const accounts = [
    ...new Set([...prev.positions.keys(), ...cur.positions.keys()]),
  ].sort();
  for (const account of accounts) {
    const a = prev.positions.get(account);
    const b = cur.positions.get(account);
    const was = a && Math.abs(a.size) > EPS ? a : null;
    const now = b && Math.abs(b.size) > EPS ? b : null;
    if (!was && now) {
      if (clearOfEdge(now.notional, prev))
        out.push({
          account,
          type: "open",
          side: sideOf(now.size),
          sizeBefore: 0,
          sizeAfter: now.size,
          notional: now.notional,
        });
      continue;
    }
    if (was && !now) {
      if (clearOfEdge(was.notional, cur))
        out.push({
          account,
          type: "close",
          side: sideOf(was.size),
          sizeBefore: was.size,
          sizeAfter: 0,
          notional: was.notional,
        });
      continue;
    }
    if (!was || !now) continue;
    if (Math.sign(was.size) !== Math.sign(now.size)) {
      out.push({
        account,
        type: "flip",
        side: sideOf(now.size),
        sizeBefore: was.size,
        sizeAfter: now.size,
        notional: now.notional,
      });
      continue;
    }
    const ratio = Math.abs(now.size) / Math.abs(was.size);
    if (ratio >= 1 + PERPS_EVENT_CHANGE - EPS)
      out.push({
        account,
        type: "add",
        side: sideOf(now.size),
        sizeBefore: was.size,
        sizeAfter: now.size,
        notional: now.notional,
      });
    else if (ratio <= 1 - PERPS_EVENT_CHANGE + EPS)
      out.push({
        account,
        type: "reduce",
        side: sideOf(now.size),
        sizeBefore: was.size,
        sizeAfter: now.size,
        notional: now.notional,
      });
  }
  return out;
}

interface ReadRow {
  instrument_id: number;
  ok: number;
  total: number | null;
  rows: number;
}

function loadSide(
  db: DB,
  round: number,
  instrumentId: number,
  read: ReadRow,
): RoundSide {
  const positions = new Map<string, NetPosition>();
  let lastNotional = 0;
  let first = true;
  for (const p of db
    .prepare(
      "SELECT account, side, size, notional FROM perps_positions WHERE round = ? AND instrument_id = ? ORDER BY notional ASC",
    )
    .all(round, instrumentId) as {
    account: string;
    side: string;
    size: number | null;
    notional: number | null;
  }[]) {
    if (first) {
      lastNotional = p.notional ?? 0;
      first = false;
    }
    if (p.side !== "long" && p.side !== "short") continue;
    if (p.size == null || !Number.isFinite(p.size)) continue;
    const signed = (p.side === "long" ? 1 : -1) * Math.abs(p.size);
    const cur = positions.get(p.account) ?? { size: 0, notional: 0 };
    cur.size += signed;
    cur.notional += Math.abs(p.notional ?? 0);
    positions.set(p.account, cur);
  }
  return { positions, total: read.total, rows: read.rows, lastNotional };
}

export interface PerpsEventsResult {
  round: number;
  prevRound: number | null;
  /** 两轮都读全、比过了的品种数。 */
  compared: number;
  /** 因为某一轮没读全而跳过的品种数。 */
  skipped: number;
  events: number;
}

/**
 * 这一轮写完仓位以后调用：和上一轮比，写 perps_events。同一轮重跑不会重复（主键 round + symbol + account）。
 * 没有上一轮（第一轮、或者上一轮被清掉了）时什么都不写。
 */
export function detectPerpsEvents(db: DB, round: number): PerpsEventsResult {
  const prevRow = db
    .prepare("SELECT MAX(round) AS r FROM perps_position_reads WHERE round < ?")
    .get(round) as { r: number | null };
  const prevRound = prevRow.r;
  const result: PerpsEventsResult = {
    round,
    prevRound,
    compared: 0,
    skipped: 0,
    events: 0,
  };
  if (prevRound == null) return result;
  const reads = (r: number) =>
    new Map(
      (
        db
          .prepare(
            "SELECT instrument_id, ok, total, rows FROM perps_position_reads WHERE round = ?",
          )
          .all(r) as ReadRow[]
      ).map((x) => [x.instrument_id, x]),
    );
  const cur = reads(round);
  const prev = reads(prevRound);
  const inst = new Map(
    (
      db
        .prepare(
          "SELECT instrument_id, symbol, mark_price FROM perps_instruments",
        )
        .all() as {
        instrument_id: number;
        symbol: string;
        mark_price: number | null;
      }[]
    ).map((r) => [r.instrument_id, r]),
  );
  const ins = db.prepare(
    `INSERT OR IGNORE INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    const ids = [...new Set([...cur.keys(), ...prev.keys()])].sort(
      (a, b) => a - b,
    );
    for (const id of ids) {
      const c = cur.get(id);
      const p = prev.get(id);
      if (!c || !p || c.ok !== 1 || p.ok !== 1) {
        result.skipped++;
        continue;
      }
      result.compared++;
      const meta = inst.get(id);
      const drafts = diffRounds(
        loadSide(db, prevRound, id, p),
        loadSide(db, round, id, c),
      );
      for (const e of drafts) {
        const r = ins.run(
          round,
          round,
          id,
          meta?.symbol ?? String(id),
          e.account,
          e.type,
          e.side,
          e.sizeBefore,
          e.sizeAfter,
          e.notional,
          meta?.mark_price ?? null,
        );
        result.events += r.changes;
      }
    }
  })();
  return result;
}
