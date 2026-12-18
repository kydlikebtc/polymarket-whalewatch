import type { DB } from "../db";
import { perpsSlug } from "./board";
import { PERPS_EVENT_TYPES, type PerpsEventType } from "./events";
import {
  toWhaleEvent,
  WHALE_EVENT_SELECT,
  getPerpsWhaleAlerts,
  type WhaleEvent,
  type WhaleEventRow,
} from "./whaleChannel";

// 永续大户开平仓流（Y8，T30）：/perps/flow 页面和它的接口只读这里。全部本地，零上游。
//
// 事件是 T29 的 perps_events（两轮仓位比出来的开仓、加仓、减仓、平仓、反手）。可按品种、方向、动作、最低名义
// 价值、地址过滤，窗口 24 小时或 7 天，新的在前，每页 100 条。上面的汇总按同样的过滤、但不按动作：五种动作
// 各多少条、多头空头各多少名义价值，加仓侧（开仓 + 加仓）和减仓侧（减仓 + 平仓）的名义价值。
// 推送开没开（站点开关 perps_whale_alerts）只是告诉页面写哪句话；页面本身不推任何东西。

export const PERPS_FLOW_WINDOWS = [24, 168] as const;
export type PerpsFlowWindow = (typeof PERPS_FLOW_WINDOWS)[number];
/** 最低名义价值的几档；0 = 不另设（事件本身榜没读全时已是 ≥ $50,000）。 */
export const PERPS_FLOW_MIN_USD = [0, 250_000, 1_000_000] as const;
export const PERPS_FLOW_PAGE = 100;
/** 最多翻到第几页（0 起算）。 */
export const PERPS_FLOW_MAX_PAGE = 49;

export interface PerpsFlowFilter {
  instrument: string | null;
  side: "long" | "short" | null;
  type: PerpsEventType | null;
  minUsd: number;
  /** 小写地址。 */
  account: string | null;
  hours: PerpsFlowWindow;
  page: number;
}

export function parsePerpsFlowFilter(q: URLSearchParams): PerpsFlowFilter {
  const inst = q.get("instrument")?.toLowerCase() ?? "";
  const side = q.get("side");
  const type = q.get("type");
  const min = Number(q.get("min"));
  const account = q.get("account")?.toLowerCase() ?? "";
  const hours = Number(q.get("window"));
  const page = Number(q.get("page"));
  return {
    instrument: /^[a-z0-9._-]{1,40}$/.test(inst) ? inst : null,
    side: side === "long" || side === "short" ? side : null,
    type: (PERPS_EVENT_TYPES as readonly string[]).includes(type ?? "")
      ? (type as PerpsEventType)
      : null,
    minUsd: (PERPS_FLOW_MIN_USD as readonly number[]).includes(min) ? min : 0,
    account: /^0x[0-9a-f]{1,40}$/.test(account) ? account : null,
    hours: hours === 168 ? 168 : 24,
    page:
      Number.isInteger(page) && page > 0
        ? Math.min(page, PERPS_FLOW_MAX_PAGE)
        : 0,
  };
}

export function perpsFlowKey(f: PerpsFlowFilter): string {
  return [
    f.instrument ?? "",
    f.side ?? "",
    f.type ?? "",
    f.minUsd,
    f.account ?? "",
    f.hours,
    f.page,
  ].join("|");
}

export interface PerpsFlowTypeRow {
  type: PerpsEventType;
  count: number;
  longUsd: number;
  shortUsd: number;
}

export interface PerpsFlowView {
  updatedAt: number;
  filter: PerpsFlowFilter;
  /** 按动作的汇总（不跟动作过滤），五种都有。 */
  byType: PerpsFlowTypeRow[];
  /** 开仓 + 加仓的名义价值。 */
  upUsd: number;
  /** 减仓 + 平仓的名义价值。 */
  downUsd: number;
  /** 跟全部过滤（含动作）的条数。 */
  matched: number;
  events: WhaleEvent[];
  instruments: { slug: string; display: string }[];
  /** 本站最早的事件。 */
  eventsSince: number | null;
  /** 推送开关现在开没开。 */
  pushOpen: boolean;
}

export function readPerpsFlow(
  db: DB,
  nowSec: number,
  filter: PerpsFlowFilter,
): PerpsFlowView {
  const insts = db
    .prepare(
      "SELECT instrument_id, symbol, display_symbol, settled FROM perps_instruments",
    )
    .all() as {
    instrument_id: number;
    symbol: string;
    display_symbol: string | null;
    settled: number | null;
  }[];
  const pick = filter.instrument
    ? insts.find((r) => perpsSlug(r.symbol) === filter.instrument)
    : null;

  const where: string[] = ["e.ts >= ?", "e.ts <= ?"];
  const args: (number | string)[] = [nowSec - filter.hours * 3600, nowSec];
  if (filter.instrument) {
    where.push("e.instrument_id = ?");
    args.push(pick ? pick.instrument_id : -1);
  }
  if (filter.side) {
    where.push("e.side = ?");
    args.push(filter.side);
  }
  if (filter.minUsd > 0) {
    where.push("e.notional >= ?");
    args.push(filter.minUsd);
  }
  if (filter.account) {
    where.push("e.account = ?");
    args.push(filter.account);
  }
  const base = where.join(" AND ");

  const sums = new Map<string, PerpsFlowTypeRow>();
  for (const r of db
    .prepare(
      `SELECT e.type, COUNT(*) AS n,
         SUM(CASE WHEN e.side = 'long' THEN COALESCE(e.notional, 0) ELSE 0 END) AS l,
         SUM(CASE WHEN e.side = 'short' THEN COALESCE(e.notional, 0) ELSE 0 END) AS s
       FROM perps_events e WHERE ${base} GROUP BY e.type`,
    )
    .all(...args) as { type: string; n: number; l: number; s: number }[])
    sums.set(r.type, {
      type: r.type as PerpsEventType,
      count: r.n,
      longUsd: r.l,
      shortUsd: r.s,
    });
  const byType = PERPS_EVENT_TYPES.map(
    (t) => sums.get(t) ?? { type: t, count: 0, longUsd: 0, shortUsd: 0 },
  );
  const total = (t: PerpsEventType) => {
    const r = byType.find((x) => x.type === t)!;
    return r.longUsd + r.shortUsd;
  };

  const rowsWhere = filter.type ? `${base} AND e.type = ?` : base;
  const rowsArgs = filter.type ? [...args, filter.type] : args;
  const matched = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM perps_events e WHERE ${rowsWhere}`)
      .get(...rowsArgs) as { n: number }
  ).n;
  const events = (
    db
      .prepare(
        `${WHALE_EVENT_SELECT} WHERE ${rowsWhere}
         ORDER BY e.ts DESC, e.notional DESC NULLS LAST, e.symbol, e.account LIMIT ? OFFSET ?`,
      )
      .all(
        ...rowsArgs,
        PERPS_FLOW_PAGE,
        filter.page * PERPS_FLOW_PAGE,
      ) as WhaleEventRow[]
  ).map(toWhaleEvent);
  const since = db.prepare("SELECT MIN(ts) AS t FROM perps_events").get() as {
    t: number | null;
  };

  return {
    updatedAt: nowSec,
    filter,
    byType,
    upUsd: total("open") + total("add"),
    downUsd: total("reduce") + total("close"),
    matched,
    events,
    instruments: insts
      .filter((r) => r.settled !== 1)
      .map((r) => ({
        slug: perpsSlug(r.symbol),
        display: r.display_symbol ?? r.symbol,
      }))
      .sort((a, b) => a.display.localeCompare(b.display)),
    eventsSince: since.t ?? null,
    pushOpen: getPerpsWhaleAlerts(db),
  };
}
