import { catLabel } from "../../../lib/categoryLabel";
import type { TreemapItem } from "../../charts/Treemap";
import { signedUsdShort, usdShort } from "../../format";
import { mapTone, pctText, tileLabel } from "../../holdings/holdingsMapView";

// 钱包档案的两张小图(图表化 V30)的纯函数:当前持仓的方块树图、专攻类别的分段条。数都是档案
// 已经拿到的(/api/wallet/<addr> 的 holdings、categories),不多一个请求。

/** 方块树图最多画几个仓(市值大的在前);其余的太小,只在表里。 */
export const HOLDING_TILES = 40;

export interface HoldingLike {
  title: string;
  conditionId: string;
  outcome: string;
  currentValue: number;
  cashPnl: number;
  /** 百分数(12.5 = +12.5%)。 */
  percentPnl: number;
}

/**
 * 当前持仓 → 方块:面积是市值,颜色是浮盈亏 %(和持仓榜的仓位地图同一把尺,±50% 封顶)。
 * 只画市值是正数的,最多 cap 个;hidden 是没画的仓数。
 */
export function holdingTiles(
  holdings: readonly HoldingLike[],
  text: { value: string; pnl: string },
  cap = HOLDING_TILES,
): { items: TreemapItem[]; hidden: number } {
  const live = holdings
    .map((h, i) => ({ h, i }))
    .filter(({ h }) => h.currentValue > 0)
    .sort((a, b) => b.h.currentValue - a.h.currentValue || a.i - b.i);
  const items = live.slice(0, cap).map(({ h, i }): TreemapItem => {
    const pct = Number.isFinite(h.percentPnl) ? h.percentPnl / 100 : null;
    const { tone, pct: ink } = mapTone(pct);
    return {
      key: `${h.conditionId}-${h.outcome}-${i}`,
      value: h.currentValue,
      tone,
      pct: ink,
      href: h.conditionId ? `/market/${h.conditionId}` : "#",
      title: `${h.title} · ${h.outcome}\n${text.value} ${usdShort(h.currentValue)} · ${text.pnl} ${signedUsdShort(h.cashPnl)} (${pctText(pct)})`,
      label: tileLabel(h.title, h.outcome),
      sub: `${usdShort(h.currentValue)} · ${pctText(pct)}`,
    };
  });
  return { items, hidden: live.length - items.length };
}

/** 专攻类别分段条最多几段有颜色(系列色 4 个),其余并成灰的「其他」。 */
export const CATEGORY_SEGMENTS = 4;

export interface CategoryPart {
  /** 品类的原名;null 是并起来的「其他」。 */
  category: string | null;
  share: number;
  /** 系列色的序号 1–4;null 是灰。 */
  color: number | null;
  /** 显示名(没过 t())。 */
  name: string;
}

/** 专攻类别(按头部市场成交额的占比,大的在前)→ 分段:前几个各一段,其余并一段。 */
export function categoryParts(
  categories: readonly { category: string; share: number }[],
  n = CATEGORY_SEGMENTS,
): CategoryPart[] {
  const sorted = categories
    .filter((c) => c.share > 0)
    .slice()
    .sort((a, b) => b.share - a.share);
  const out: CategoryPart[] = sorted.slice(0, n).map((c, i) => ({
    category: c.category,
    share: c.share,
    color: i + 1,
    name: catLabel(c.category),
  }));
  const rest = sorted.slice(n).reduce((a, c) => a + c.share, 0);
  if (rest > 0)
    out.push({ category: null, share: rest, color: null, name: "其他" });
  return out;
}

export const partColor = (p: CategoryPart): string =>
  p.color == null ? "var(--ww-series-other)" : `var(--ww-series-${p.color})`;
