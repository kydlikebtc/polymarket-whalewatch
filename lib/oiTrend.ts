import { oiDirection, type OiDirection } from "./oiRules";

// 未平仓量多日走势的汇总(第二轮 U5,2026-11-04)。纯函数、零 DB:市场卡的曲线
// (lib/oiHistory.ts)和脉搏榜每行的「近 7 天」(lib/oiSnapshot.ts)用同一份汇总,
// 「涨了几天」「连涨几天」「最大一天占多少」在两处是同一个口径。
//
// 要回答的是「钱是持续进来,还是只有一天」:
//   - 连涨 / 连跌:截至区间最后一天,连续几天同一个方向;
//   - 涨、跌、平各几天(一天的增减不到门槛记平,见 oiRules 的 OI_FLAT_PCT);
//   - 最大的一天占净增减那个方向合计的比例:净增 $1M、其中一天就是 $900k,
//     说明钱是那一天进来的。
// 首尾两次读数之差照实算(未平仓量是存量,中间缺一天的读数不影响首尾);
// 逐日的增减只算相邻两天都有读数的。

/** 相邻两天的读数之差:`day` 那天 UTC 0 点后读一次,次日 0 点后再读一次。 */
export interface OiDayChange {
  /** 增减覆盖的 UTC 日(起点快照的日子)。 */
  day: string;
  oiStart: number;
  oiEnd: number;
  change: number;
}

/** 一次快照里这个市场的读数。 */
export interface OiSnapPoint {
  /** 快照的 UTC 日。 */
  day: string;
  value: number;
}

export interface OiTrendSummary {
  /** 区间的第一个、最后一个交易日(UTC)。 */
  fromDay: string;
  toDay: string;
  /** 区间里第一次、最后一次读数的快照日;一次都没有为 null。 */
  firstSnapDay: string | null;
  lastSnapDay: string | null;
  oiFirst: number | null;
  oiLast: number | null;
  /** 首尾两次读数之差;不到两次读数为 null。 */
  change: number | null;
  /** change ÷ 第一次读数;第一次读数是 0 时为 null。 */
  changePct: number | null;
  /** 区间里相邻两天都有读数、算得出增减的天数。 */
  measuredDays: number;
  upDays: number;
  downDays: number;
  flatDays: number;
  /** 截至 toDay 连续同向的天数;toDay 那天没有增减或记平时为 0。 */
  streak: number;
  streakDir: "up" | "down" | null;
  /**
   * 净增减那个方向上最大的一天,和它占那个方向合计的比例。不到两天有增减、
   * 首尾持平,或那个方向上一天都没有(缺读数的日子里动的)时为 null。
   */
  topDay: { day: string; change: number; share: number } | null;
}

const DAY_MS = 86_400_000;
const shift = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** 按日子升序的读数 → 相邻两天都有读数的逐日增减。 */
export function dailyChanges(points: OiSnapPoint[]): OiDayChange[] {
  const out: OiDayChange[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (shift(a.day, 1) !== b.day) continue;
    out.push({
      day: a.day,
      oiStart: a.value,
      oiEnd: b.value,
      change: b.value - a.value,
    });
  }
  return out;
}

/**
 * 区间 [fromDay, toDay](交易日,UTC)的走势。`points` 与 `days` 可以比区间宽,
 * 这里只取区间里的:读数取快照日在 [fromDay, toDay + 1] 的(toDay 那天的终点
 * 是次日的快照),增减取 day 在 [fromDay, toDay] 的。
 */
export function summarizeOiTrend(
  points: OiSnapPoint[],
  days: OiDayChange[],
  fromDay: string,
  toDay: string,
): OiTrendSummary {
  const snapTo = shift(toDay, 1);
  const pts = points
    .filter((p) => p.day >= fromDay && p.day <= snapTo)
    .sort((a, b) => a.day.localeCompare(b.day));
  const inWin = days
    .filter((d) => d.day >= fromDay && d.day <= toDay)
    .sort((a, b) => a.day.localeCompare(b.day));

  const dirOf = new Map<string, OiDirection>();
  let upDays = 0;
  let downDays = 0;
  let flatDays = 0;
  for (const d of inWin) {
    const dir = oiDirection(d.change, d.oiStart);
    dirOf.set(d.day, dir);
    if (dir === "up") upDays++;
    else if (dir === "down") downDays++;
    else flatDays++;
  }

  let streak = 0;
  let streakDir: "up" | "down" | null = null;
  const lastDir = dirOf.get(toDay);
  if (lastDir === "up" || lastDir === "down") {
    streakDir = lastDir;
    for (let d = toDay; d >= fromDay && dirOf.get(d) === lastDir; ) {
      streak++;
      d = shift(d, -1);
    }
  }

  const first = pts[0] ?? null;
  const last = pts.length > 0 ? pts[pts.length - 1] : null;
  const change =
    first != null && last != null && pts.length >= 2
      ? last.value - first.value
      : null;

  let topDay: OiTrendSummary["topDay"] = null;
  if (inWin.length >= 2 && change != null && change !== 0) {
    const same = inWin.filter((d) =>
      change > 0 ? d.change > 0 : d.change < 0,
    );
    const gross = same.reduce((s, d) => s + d.change, 0);
    if (same.length > 0 && gross !== 0) {
      // 并列取更早的那天。
      const top = same.reduce((a, b) =>
        Math.abs(b.change) > Math.abs(a.change) ? b : a,
      );
      topDay = { day: top.day, change: top.change, share: top.change / gross };
    }
  }

  return {
    fromDay,
    toDay,
    firstSnapDay: first?.day ?? null,
    lastSnapDay: last?.day ?? null,
    oiFirst: first?.value ?? null,
    oiLast: last?.value ?? null,
    change,
    changePct:
      change != null && first != null && first.value > 0
        ? change / first.value
        : null,
    measuredDays: inWin.length,
    upDays,
    downDays,
    flatDays,
    streak,
    streakDir,
    topDay,
  };
}
