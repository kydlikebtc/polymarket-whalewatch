// 钱包对比页(下一轮脑暴 W16)每一格写什么。纯函数,有测试。读数在 lib/walletCompare.ts。

import type { TFn } from "../../markets/marketColumns";
import type {
  CompareSide,
  LeadPair,
  OverlapRelation,
  PairOverlap,
} from "../../../lib/walletCompare";
import { priceCents, usdShort } from "../../format";

/** 0x1234…abcd。 */
export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

/** 钱包在页上的叫法:榜上有名字用名字,没有用短地址。 */
export function walletLabel(w: {
  address: string;
  name: string | null;
}): string {
  return w.name ?? shortAddr(w.address);
}

/** 两笔之间隔了多久:「45 秒」「12 分钟」「3.5 小时」「2 天」。 */
export function durationText(sec: number, t: TFn): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return t("{n} 秒", { n: s });
  if (s < 3600) return t("{n} 分钟", { n: Math.round(s / 60) });
  if (s < 86_400) {
    const h = s / 3600;
    return t("{n} 小时", {
      n: h < 10 ? Math.round(h * 10) / 10 : Math.round(h),
    });
  }
  const d = s / 86_400;
  return t("{n} 天", { n: d < 10 ? Math.round(d * 10) / 10 : Math.round(d) });
}

export function relationLabel(
  r: OverlapRelation,
  t: TFn,
): { text: string; variant: "up" | "down" | "warn" } {
  switch (r) {
    case "same":
      return { text: t("同边"), variant: "up" };
    case "opposite":
      return { text: t("反向"), variant: "down" };
    case "hedged":
      return { text: t("对冲"), variant: "warn" };
  }
}

/** 一个钱包在一个市场的一边:「Yes · $12K · 均价 45.0¢」。 */
export function sideText(s: CompareSide, t: TFn): string {
  return t("{outcome} · {value} · 均价 {avg}", {
    outcome: s.outcome,
    value: usdShort(s.currentValue),
    avg: priceCents(s.avgPrice),
  });
}

/** 两个钱包持仓重叠的一句话。 */
export function pairOverlapText(
  p: PairOverlap,
  names: string[],
  t: TFn,
): string {
  if (p.shared === 0)
    return t("{a} 和 {b} 现在没有共同持仓的市场", {
      a: names[p.a],
      b: names[p.b],
    });
  return t(
    "{a} 和 {b}：共同持有 {n} 个市场，同边 {same}、反向 {opp}、对冲 {hedged}",
    {
      a: names[p.a],
      b: names[p.b],
      n: p.shared,
      same: p.same,
      opp: p.opposite,
      hedged: p.hedged,
    },
  );
}

/** 两个钱包谁先进场的一句话。 */
export function pairLeadText(p: LeadPair, names: string[], t: TFn): string {
  if (p.shared === 0)
    return t("{a} 和 {b} 近期没有都大额买过的市场", {
      a: names[p.a],
      b: names[p.b],
    });
  const side = (who: string, n: number, med: number | null) =>
    n === 0
      ? t("{who} 先 0 次", { who })
      : t("{who} 先 {n} 次（中位领先 {d}）", {
          who,
          n,
          d: durationText(med ?? 0, t),
        });
  const parts = [
    t("{a} 和 {b}：都买过 {n} 个市场", {
      a: names[p.a],
      b: names[p.b],
      n: p.shared,
    }),
    side(names[p.a], p.aFirst, p.aMedianLeadSec),
    side(names[p.b], p.bFirst, p.bMedianLeadSec),
  ];
  if (p.together > 0) parts.push(t("同一秒买进 {n} 次", { n: p.together }));
  return parts.join(" · ");
}
