import type { DB } from "./db";
import { FOLLOW_VERDICT_VERSION } from "./followVerdict";
import {
  FOLLOW_MIN_SAMPLE,
  sideReading,
  type FollowEntry,
  type FollowSide,
} from "./orders/followReport";

// 逐笔提醒按「提醒发出时能买到的价」记的战绩（R9，2026-12-24）。
//
// 现在的战绩拿鲸鱼自己的成交价当买入价，读者拿不到那个价：看到提醒时盘口已经动过了。跟单结论
// （lib/followVerdict.ts）给每条大额、聪明钱买入提醒入库后马上读一次卖一价，存在 follow_verdicts；
// 这里把同一批提醒按卖一价和按鲸鱼成交价各算一遍，在 /record 上并排放，差就是跟单成本。
//
// - 样本：近 30 天读到卖一价的买入提醒，一条提醒一行，和「三层并排」的逐笔那一层同一个单位；命中率的
//   区间按市场数算。
// - 不到 30 条分出输赢的不给数。不算手续费和滑点，卖一价只是盘口第一档。
// - 覆盖率的分母是同一段时间里的全部买入提醒（从第一条有读数的算起，之前没有这项记录）。
// - 只读，零上游。原来的战绩一个数都不改。

export const ALERT_FOLLOW_DAYS = 30;

export type AlertFollowKind = "smart" | "large";

export interface AlertFollowGroup {
  kind: AlertFollowKind;
  /** 这段时间里的全部买入提醒。 */
  alerts: number;
  /** 读到了卖一价的。 */
  read: number;
  /** 入库到读到盘口的中位秒数；一条都没有是 null。 */
  lagSec: number | null;
  /** 已结算那些的平均卖一价：买在这个价，至少要赢这么多才不亏。 */
  implied: number | null;
  atAsk: FollowSide;
  atWhale: FollowSide;
  /** 按卖一价的回报减按鲸鱼价的回报；任一边没有读数是 null。 */
  cost: number | null;
}

export interface AlertFollowReport {
  days: number;
  minSample: number;
  /** 第一条有读数的提醒的时刻（在 30 天窗口里）；一条都没有是 null。 */
  since: number | null;
  groups: AlertFollowGroup[];
}

export interface AlertFollowRow {
  kind: AlertFollowKind;
  conditionId: string;
  ask: number;
  whale: number;
  lag: number;
  resolution: number | null;
}

const price = (v: number | null): v is number =>
  v != null && Number.isFinite(v) && v > 0 && v < 1;

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function buildAlertFollow(
  rows: readonly AlertFollowRow[],
  alerts: Readonly<Record<AlertFollowKind, number>>,
  since: number | null,
): AlertFollowReport {
  return {
    days: ALERT_FOLLOW_DAYS,
    minSample: FOLLOW_MIN_SAMPLE,
    since,
    groups: (["smart", "large"] as const).map((kind) => {
      const mine = rows.filter((r) => r.kind === kind);
      const entries: FollowEntry[] = mine.map((r) => ({
        conditionId: r.conditionId,
        entry: r.ask,
        whale: r.whale,
        resolution: r.resolution,
      }));
      const settled = entries.filter((e) => e.resolution != null);
      const atAsk = sideReading(entries, (e) => e.entry, FOLLOW_MIN_SAMPLE);
      const atWhale = sideReading(entries, (e) => e.whale, FOLLOW_MIN_SAMPLE);
      return {
        kind,
        alerts: Math.max(alerts[kind], mine.length),
        read: mine.length,
        lagSec: median(mine.map((r) => Math.max(0, r.lag))),
        implied:
          atAsk.hit.rate != null
            ? settled.reduce((s, e) => s + e.entry, 0) / settled.length
            : null,
        atAsk,
        atWhale,
        cost:
          atAsk.ret.mean != null && atWhale.ret.mean != null
            ? atAsk.ret.mean - atWhale.ret.mean
            : null,
      };
    }),
  };
}

export function loadAlertFollow(db: DB, nowSec: number): AlertFollowReport {
  const from = nowSec - ALERT_FOLLOW_DAYS * 86_400;
  const raw = db
    .prepare(
      `SELECT v.kind, v.condition_id AS conditionId, v.ask, v.vwap AS whale,
              v.created_at - a.created_at AS lag, a.created_at AS at,
              CASE WHEN o.resolved = 1 THEN o.resolution_price END AS resolution
         FROM follow_verdicts v
         JOIN alerts a ON a.id = v.alert_id
         LEFT JOIN alert_outcomes o ON o.alert_id = v.alert_id
        WHERE v.created_at >= ? AND v.version = ? AND v.kind IN ('smart', 'large')`,
    )
    .all(from, FOLLOW_VERDICT_VERSION) as (Omit<
    AlertFollowRow,
    "ask" | "whale"
  > & { ask: number | null; whale: number | null; at: number })[];
  const since = raw.reduce<number | null>(
    (m, r) => (m == null || r.at < m ? r.at : m),
    null,
  );
  const alerts = { smart: 0, large: 0 };
  if (since != null) {
    for (const r of db
      .prepare(
        `SELECT type, COUNT(*) AS n FROM alerts
          WHERE created_at >= ? AND +type IN ('smart', 'large')
            AND json_valid(payload) AND json_extract(payload, '$.side') = 'BUY'
          GROUP BY type`,
      )
      .all(since) as { type: AlertFollowKind; n: number }[])
      alerts[r.type] = r.n;
  }
  const rows: AlertFollowRow[] = [];
  for (const r of raw) {
    if (!price(r.ask) || !price(r.whale)) continue;
    rows.push({
      kind: r.kind,
      conditionId: r.conditionId,
      ask: r.ask,
      whale: r.whale,
      lag: r.lag,
      resolution: r.resolution,
    });
  }
  return buildAlertFollow(rows, alerts, since);
}
