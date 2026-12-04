import type { ReplayMarker } from "../../../lib/marketReplay";
import type { MarkerMode } from "../../../lib/markerModeRules";
import type { TFn } from "../../markets/marketColumns";
import { feedViewOptions, orderDurLabel } from "../../orderRowView";
import { MARKER_RADIUS, MARKER_RADIUS_FALLBACK } from "./replayMarks";

// 市场卡 01 复盘的标记按合单画（拆单聚合 S19，P17），价格曲线和 K 线共用的几样：开关的两项、悬停
// 多出来的那一句、标记画多大、先画哪个。文案逐个写成 t("…") 字面量：翻译覆盖率测试只认得字面量。

/**
 * 标记画法开关的两项：和成交页、鲸鱼动态的「按成交、按订单」同一对词、同一个顺序（值也一样，
 * 都是 fill 和 order）。
 */
export function markerModeOptions(
  t: TFn,
): { label: string; value: MarkerMode }[] {
  return feedViewOptions(t);
}

/** 0–1 的价格 → 「57¢」「56.8¢」（一位小数，整数不带小数点）。 */
const cents = (p: number): string => `${+(p * 100).toFixed(1)}¢`;

/**
 * 多笔合单悬停时多出来的那一句：「4 笔 · 均价 57¢ · 42 秒」。均价是这张合单自己那一边的价（标记的
 * 坐标换到了第一个结果那一侧，这里换回来）。单笔的合单、逐笔画法和不是合单的标记给 null：悬停和
 * 改动之前一样。
 */
export function orderMarkLine(m: ReplayMarker, t: TFn): string | null {
  if (m.fills == null || m.fills <= 1) return null;
  const own = m.mappedFromOtherSide ? 1 - m.price : m.price;
  return t("{n} 笔 · 均价 {p} · {dur}", {
    n: m.fills,
    p: cents(own),
    dur: orderDurLabel(m.durationSec ?? 0, t),
  });
}

/**
 * 合计是不是下限：引擎没收单、在提醒行上现切的多笔组只看得到过门槛的成交（金额前加「≥」）。单笔
 * 的照旧不加：悬停和改动之前一样。
 */
export function orderMarkLower(m: ReplayMarker): boolean {
  return m.fills != null && m.fills > 1 && m.orderId == null;
}

/**
 * 说明条里按合单画的那一段（K 线和价格曲线共用）。lower：图上有现切的多笔组，多一句「≥」的来由。
 * 提醒行和合单表是同一轮写的（lib/orders/alertRound.ts：逐笔规则跑完，引擎紧接着用同一批成交跑），
 * 所以现切的只有引擎上线之前、关着或出错的时段，和成交页、鲸鱼动态的说法一致。
 */
export function orderMarksNote(t: TFn, lower: boolean): string {
  const head = t(
    "大单和聪明钱按合单画：一张合单一个点，画在首笔成交的时刻，价格是均价，点的大小按合计金额；多笔的悬停时多一句笔数、均价和时长。",
  );
  if (!lower) return head;
  return `${head} ${t(
    "引擎没记过的成交（引擎上线之前、关着或出错的时段）按本站告警现切，只看得到过门槛的成交，合计前带「≥」。",
  )}`;
}

/** 按合单画时，大额和聪明钱标记的半径：$10K 及以下 4，金额每翻十倍大 2（$100K 是 6，$1M 是 8），最大 9。 */
export function orderMarkRadius(usd: number): number {
  if (!(usd > 10_000)) return 4;
  return Math.min(9, 4 + 2 * Math.log10(usd / 10_000));
}

/**
 * 一个标记画多大：按合单画时的大额和聪明钱（带着笔数的那些，单笔的也算）按合计金额；别的照类型，
 * 和改动之前一样。
 */
export function markRadius(m: ReplayMarker): number {
  if (m.fills != null) return orderMarkRadius(m.usd);
  return MARKER_RADIUS[m.type] ?? MARKER_RADIUS_FALLBACK;
}

/**
 * 画的先后：按合单画时大的先画、小的压在上面，挨得近的小点不被大点盖住；同样大的照时刻。逐笔画法
 * 原样返回（和改动之前一样）。
 */
export function markDrawOrder<M extends ReplayMarker>(
  marks: readonly M[],
): readonly M[] {
  if (!marks.some((m) => m.fills != null)) return marks;
  return [...marks].sort((a, b) => markRadius(b) - markRadius(a));
}
