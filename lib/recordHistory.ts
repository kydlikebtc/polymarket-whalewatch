import type { DB } from "./db";
import { PUSHED_EXISTS } from "./recordFeed";
import { gradeRows } from "./signalRecord";
import { sourceOf } from "./strategyFeed";

// /record 顶上的战绩曲线(图表化 V28,2026-11-13)的数据:已公开发布(PUSHED_EXISTS,和 /record
// 同一条准入判据)且已结算的信号,按档位、按结算那天(UTC)累计等额纸面盈亏,再按结算那个月
// (UTC)算命中率和市场预期(gradeRows,和战绩卡同一个实现)。零上游,全部来自本地台账。
//
// 等额:每条信号按 $100 算,盈亏 = realized_pnl ÷ size_usd × 100。各档开仓金额不一样,直接
// 加 realized_pnl 的话大仓一条就能把线拉走;按比例换成 $100 一条,线的形状只看信号本身。
// realized_pnl 或 size_usd 没有的行进不了曲线,数在 skipped 里。平局(盈亏 0)照算,贡献 0。
//
// 各档分开:同一市场常被多档重叠开仓,战绩不可跨档相加(/record 的口径三声明),所以月度
// 命中率也按档给,没有「全部档合计」。

/** 每条信号按多少美元算。 */
export const HISTORY_STAKE_USD = 100;
/** 月度命中率最多给最近几个月。 */
export const HISTORY_MONTHS = 12;

const DAY = 86_400;

export interface RecordHistoryDay {
  /** 那天 UTC 0 点(秒)。 */
  t: number;
  /** 那天结算、进了曲线的条数。 */
  n: number;
  /** 那天的等额盈亏合计(美元)。 */
  pnl: number;
}

export interface RecordHistoryMonth {
  /** yyyy-mm(UTC)。 */
  month: string;
  /** 那个月 1 号 UTC 0 点、下个月 1 号 UTC 0 点(秒)。 */
  from: number;
  to: number;
  /** gradeRows 的口径:有结果(不是平局)、有入场价的条数。 */
  settled: number;
  wins: number;
  /** 按入场价算出来市场预期该中几条。 */
  implied: number;
  sd: number;
}

export interface RecordHistoryLine {
  id: number;
  name: string;
  source: string;
  /** 进了曲线的条数(全部时间)。 */
  signals: number;
  /** 全部时间的等额盈亏合计。 */
  pnl: number;
  /** 有结算的日子,早的在前;没有结算的日子不出现。 */
  days: RecordHistoryDay[];
  /** 最近 HISTORY_MONTHS 个有结算的月份,早的在前。 */
  months: RecordHistoryMonth[];
}

export interface RecordHistory {
  updatedAt: number;
  stakeUsd: number;
  /** 进了曲线的条数多的档在前(颜色按这个顺序给,换时间范围不变色)。 */
  lines: RecordHistoryLine[];
  /** 已结算、已发布,但缺 realized_pnl、size_usd 或结算时刻,没进曲线的条数。 */
  skipped: number;
}

interface Row {
  strategy_id: number;
  name: string;
  params_json: string | null;
  settled_ts: number | null;
  size_usd: number | null;
  realized_pnl: number | null;
  entry_price: number | null;
  won: number | null;
}

const monthKey = (sec: number): string => {
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

const monthBounds = (key: string): { from: number; to: number } => {
  const [y, m] = key.split("-").map(Number);
  return {
    from: Date.UTC(y, m - 1, 1) / 1000,
    to: Date.UTC(y, m, 1) / 1000,
  };
};

/** 一条信号的等额盈亏;判不了是 null。 */
export function equalStakePnl(
  realizedPnl: number | null,
  sizeUsd: number | null,
): number | null {
  if (realizedPnl == null || !Number.isFinite(realizedPnl)) return null;
  if (sizeUsd == null || !Number.isFinite(sizeUsd) || sizeUsd <= 0) {
    return null;
  }
  return (realizedPnl / sizeUsd) * HISTORY_STAKE_USD;
}

export function buildRecordHistory(rows: readonly Row[], nowSec: number) {
  const byId = new Map<
    number,
    {
      line: RecordHistoryLine;
      days: Map<number, RecordHistoryDay>;
      months: Map<string, { won: number; price: number | null }[]>;
    }
  >();
  let skipped = 0;
  for (const r of rows) {
    let g = byId.get(r.strategy_id);
    if (!g) {
      g = {
        line: {
          id: r.strategy_id,
          name: r.name,
          source: sourceOf(r.params_json),
          signals: 0,
          pnl: 0,
          days: [],
          months: [],
        },
        days: new Map(),
        months: new Map(),
      };
      byId.set(r.strategy_id, g);
    }
    if (r.settled_ts == null || r.settled_ts <= 0) {
      skipped += 1;
      continue;
    }
    // 月度命中率和战绩卡同一个口径(gradeRows 自己丢掉没有入场价的行),和曲线进不进无关。
    if (r.won === 0 || r.won === 1) {
      const key = monthKey(r.settled_ts);
      const list = g.months.get(key) ?? [];
      list.push({ won: r.won, price: r.entry_price });
      g.months.set(key, list);
    }
    const pnl = equalStakePnl(r.realized_pnl, r.size_usd);
    if (pnl == null) {
      skipped += 1;
      continue;
    }
    const t = Math.floor(r.settled_ts / DAY) * DAY;
    const day = g.days.get(t) ?? { t, n: 0, pnl: 0 };
    day.n += 1;
    day.pnl += pnl;
    g.days.set(t, day);
    g.line.signals += 1;
    g.line.pnl += pnl;
  }
  const lines = [...byId.values()].map(({ line, days, months }) => ({
    ...line,
    days: [...days.values()].sort((a, b) => a.t - b.t),
    months: [...months.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(-HISTORY_MONTHS)
      .map(([month, list]) => {
        const rec = gradeRows(
          list.map((x) => ({ won: x.won, price: x.price, side: "BUY" })),
        );
        return {
          month,
          ...monthBounds(month),
          settled: rec.settled,
          wins: rec.wins,
          implied: rec.implied,
          sd: rec.sd,
        };
      }),
  }));
  lines.sort((a, b) => b.signals - a.signals || a.id - b.id);
  return {
    updatedAt: nowSec,
    stakeUsd: HISTORY_STAKE_USD,
    lines: lines.filter((l) => l.signals > 0 || l.months.length > 0),
    skipped,
  } satisfies RecordHistory;
}

export function readRecordHistory(
  db: DB,
  opts: { nowSec?: number } = {},
): RecordHistory {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const rows = db
    .prepare(
      `SELECT s.strategy_id, st.name, st.params_json, s.settled_ts, s.size_usd,
              s.realized_pnl, s.entry_price, s.won
       FROM strategy_signals s
       JOIN follow_strategies st ON st.id = s.strategy_id
       WHERE s.settled = 1 AND ${PUSHED_EXISTS}
       ORDER BY s.settled_ts ASC, s.id ASC`,
    )
    .all() as Row[];
  return buildRecordHistory(rows, nowSec);
}
