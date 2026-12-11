import type {
  CohortStats,
  FreshLongshotReport,
  LongshotCohort,
} from "../../lib/freshLongshots";

// /manage「信号健康度」里「事件前异常押注回看」卡片的文字(下一轮脑暴 W21)。纯函数,有测试。

const pct = (f: number | null): string =>
  f == null ? "—" : `${Math.round(f * 100)}%`;
const range = (i: { lo: number; hi: number } | null): string =>
  i == null ? "" : `（${pct(i.lo)}–${pct(i.hi)}）`;

export const COHORT_LABEL: Record<LongshotCohort, string> = {
  fresh: "新钱包或短历史",
  seasoned: "老钱包",
  unknown: "读不到年龄和档案",
};

/** 一格两行:上面是主读数,下面一行小字。 */
export interface Stacked {
  main: string;
  sub: string;
}

export interface CohortCells {
  bets: Stacked;
  jump: Stacked;
  win: Stacked;
  entry: string;
  edge: string;
}

/** 表里一组一行。 */
export function cohortCells(s: CohortStats): CohortCells {
  return {
    bets: {
      main: `${s.bets} 笔`,
      sub: `${s.markets} 个市场 · ${s.wallets} 个钱包`,
    },
    jump:
      s.jumpRead === 0
        ? { main: "—", sub: "" }
        : {
            main: pct(s.jumpRate),
            sub: `${s.jumped} / ${s.jumpRead}${range(s.jumpInterval)}`,
          },
    win:
      s.resolved === 0
        ? { main: "—", sub: "" }
        : {
            main: pct(s.winRate),
            sub: `${s.won} / ${s.resolved}${range(s.winInterval)}`,
          },
    entry:
      s.avgEntryResolved == null
        ? "—"
        : `${(s.avgEntryResolved * 100).toFixed(1)}¢`,
    edge:
      s.edge == null
        ? "—"
        : `${s.edge >= 0 ? "+" : "−"}${Math.abs(s.edge * 100).toFixed(1)} 个百分点`,
  };
}

/** 卡顶那一句:多常见、多准。 */
export function longshotHeadline(r: FreshLongshotReport): string {
  const f = r.cohorts.fresh;
  const total = f.bets + r.cohorts.seasoned.bets + r.cohorts.unknown.bets;
  if (total === 0) {
    return `最近 ${r.days} 天没有成交价 ≤ ${Math.round(r.rules.maxPrice * 100)}¢ 的大额、聪明钱买入。`;
  }
  const common = `最近 ${r.days} 天成交价 ≤ ${Math.round(r.rules.maxPrice * 100)}¢ 的大额、聪明钱买入 ${total} 笔，其中新钱包或短历史 ${f.bets} 笔（${pct(r.freshShare)}）。`;
  if (f.bets === 0) return common;
  if (!f.enough) {
    return `${common}新钱包或短历史押过的市场还不到 ${r.rules.minMarkets} 个，跳价率和押中率先只看个数，别下结论。`;
  }
  const s = r.cohorts.seasoned;
  const jump =
    f.jumpRate != null
      ? `跳价率 ${pct(f.jumpRate)}${s.jumpRate != null ? `（老钱包 ${pct(s.jumpRate)}）` : ""}`
      : "跳价率还读不到";
  const win =
    f.winRate != null && f.edge != null
      ? `押中率 ${pct(f.winRate)}，比成交均价给的胜率${f.edge >= 0 ? "高" : "低"} ${Math.abs(f.edge * 100).toFixed(1)} 个百分点${s.edge != null ? `（老钱包 ${s.edge >= 0 ? "+" : "−"}${Math.abs(s.edge * 100).toFixed(1)}）` : ""}`
      : "还没有结算的";
  return `${common}${jump}；${win}。区间按市场聚簇，看区间再看点估计。`;
}

/** 每周几笔:「11-30 4 · 12-07 1 …」。 */
export function weeklyText(r: FreshLongshotReport): string {
  return r.weekly
    .map(
      (w) =>
        `${new Date(w.weekStart * 1000).toISOString().slice(5, 10)} ${w.bets}`,
    )
    .join(" · ");
}
