// 市场卡 03 持仓透视的「两边对比和集中度」(图表化 V10,2026-11-14)。纯函数,有测试;画在
// ./HolderConcentration.tsx。读 03 段已经拉回来的那份名单(每边按份额前 100 名),不多打上游。
//
// 两边对比:两个结果各自前 N 名的市值和份额,各一根对比条。市值按现价算(份额 × 这一边的价),
// 便宜的一边同样多的份额市值更少;两边的总份额一样多(Yes 和 No 是成对铸出来的),所以前 N 名
// 份额谁多,说的是谁那边的大户更集中。只有两个结果都在名单里才比。
//
// 集中度:每边按名次从大到小累加份额,第 k 名处的读数是「前 k 名占这一边名单份额的多少」;
// 前 10 名那一点单独写出来。分母是名单里的份额,不是整个市场的(名单只有每边前 N 名)。

export const TOP_K = 10;

export interface ConcHolder {
  rank: number;
  shares: number;
  valueUsd: number | null;
}

export interface ConcSideIn {
  label: string;
  holders: readonly ConcHolder[];
}

export interface ConcCurve {
  label: string;
  /** 在给进来的 sides 里是第几边(颜色按它,和对比条的左右一致)。 */
  side: number;
  /** 名单里份额大于 0 的人数。 */
  n: number;
  totalShares: number;
  /** cum[i] = 前 i + 1 名占这一边名单份额的比例(0–1)。 */
  cum: number[];
  /** 前 TOP_K 名的占比;名单不到 TOP_K + 1 人(前 10 名就是全部)是 null。 */
  topK: number | null;
}

export interface ConcCompareSide {
  label: string;
  /** 有市值的那些人的市值之和。 */
  valueUsd: number;
  /** 没读到市值(没有现价)的人数。 */
  valueMissing: number;
  shares: number;
}

export interface Concentration {
  /** 两个结果的对比;不是正好两边、或者有一边名单是空的,是 null。 */
  compare: [ConcCompareSide, ConcCompareSide] | null;
  curves: ConcCurve[];
  /** 横轴画到第几名(各边人数里最多的那个)。 */
  ranks: number;
}

function cleanHolders(hs: readonly ConcHolder[]): ConcHolder[] {
  return hs
    .filter((h) => Number.isFinite(h.shares) && h.shares > 0)
    .sort((a, b) => a.rank - b.rank || b.shares - a.shares);
}

export function holderConcentration(
  sides: readonly ConcSideIn[],
): Concentration {
  const clean = sides.map((s) => ({
    label: s.label,
    holders: cleanHolders(s.holders),
  }));
  const curves: ConcCurve[] = clean
    .map((s, side) => ({ ...s, side }))
    .filter((s) => s.holders.length > 0)
    .map((s) => {
      const total = s.holders.reduce((a, h) => a + h.shares, 0);
      const cum: number[] = [];
      let run = 0;
      for (const h of s.holders) {
        run += h.shares;
        cum.push(Math.min(1, run / total));
      }
      return {
        label: s.label,
        side: s.side,
        n: s.holders.length,
        totalShares: total,
        cum,
        topK: s.holders.length > TOP_K ? cum[TOP_K - 1] : null,
      };
    });

  let compare: Concentration["compare"] = null;
  if (clean.length === 2 && clean.every((s) => s.holders.length > 0)) {
    const sideOf = (s: (typeof clean)[number]): ConcCompareSide => {
      let value = 0;
      let missing = 0;
      let shares = 0;
      for (const h of s.holders) {
        shares += h.shares;
        if (h.valueUsd != null && Number.isFinite(h.valueUsd)) {
          value += Math.max(0, h.valueUsd);
        } else missing++;
      }
      return { label: s.label, valueUsd: value, valueMissing: missing, shares };
    };
    compare = [sideOf(clean[0]), sideOf(clean[1])];
  }

  return {
    compare,
    curves,
    ranks: curves.reduce((m, c) => Math.max(m, c.n), 0),
  };
}

/** 横轴写字的名次(下标从 0):第 1、10、25、50、100 名,画不到的不写。 */
export function rankTicks(ranks: number): number[] {
  return [1, 10, 25, 50, 100].filter((r) => r <= ranks).map((r) => r - 1);
}
