import type { CardTrade, MarketScores } from "../../../lib/liveEdge";
import type { ScoreRow } from "../../../lib/sportsScores";

// 比分时间轴（T39）：比分变化和大单按时间排成一列。纯函数，有测试。

export type TimelineEntry =
  | ({ kind: "score"; key: string; at: number } & ScoreRow)
  | ({ kind: "trade"; key: string } & CardTrade);

/** 同一秒里比分排在大单前面（标签说的就是「比分之后」）。 */
export function timelineEntries(s: MarketScores): TimelineEntry[] {
  const out: TimelineEntry[] = [
    ...s.timeline.rows.map(
      (r, i): TimelineEntry => ({
        ...r,
        kind: "score",
        key: `s${i}`,
        at: r.srcTs ?? r.ts,
      }),
    ),
    ...s.trades.map(
      (t): TimelineEntry => ({ ...t, kind: "trade", key: `t${t.alertId}` }),
    ),
  ];
  return out.sort(
    (a, b) =>
      a.at - b.at ||
      (a.kind === b.kind ? 0 : a.kind === "score" ? -1 : 1) ||
      a.key.localeCompare(b.key),
  );
}
