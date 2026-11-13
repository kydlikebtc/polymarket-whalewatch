// 大单气泡带(图表化 V21,2026-11-13)的取数和两根轴(纯函数,有测试)。组件在 ./TradeBubbles.tsx。
//
// 画的就是下面那张表里的这一批成交:顶上的金额、方向、时间窗,和「更多筛选」里的价格、类型、
// 地址年龄都筛过以后剩下的那些,不另外请求。太密时只画金额最大的那些(宽卡 600 笔,窄卡
// 150 笔),其余只在表里;纵轴的底跟着画出来的最小一笔走,没截的时候是这一批的金额门槛。
//
// 泡泡面积是固定刻度:$1M 一笔画最大,更大的也画这么大,换时间窗、换筛选都不重新伸缩。按
// 这一批里最大的那笔撑的话,一段只有几笔 $50k 的安静时间,看上去会和满是百万单的时间一样
// 热闹。

/** 宽卡最多画这么多笔。 */
export const BUBBLE_CAP = 600;
/** 窄卡(手机)最多画这么多笔。 */
export const BUBBLE_CAP_NARROW = 150;
/** 卡片比这窄算窄卡。 */
export const BUBBLE_NARROW_PX = 480;
/** 泡泡面积的固定刻度:这么大的一笔画成最大的泡泡。 */
export const BUBBLE_SIZE_REF_USD = 1_000_000;
/** 横轴右头多留这么多(占窗口的比例),最新那一笔的泡泡不出图。 */
const RIGHT_PAD = 0.02;
/** 纵轴的底往下让这么多倍,压在门槛上的点不切掉一半。 */
const FLOOR_ROOM = 1.15;

export interface BubbleTrade {
  usd: number;
  ts: number;
}

export interface BubblePick<T> {
  /** 要画的那些(金额从大到小,一样大的新的在前)。 */
  drawn: T[];
  /** 太密没画、只在表里的笔数。 */
  hidden: number;
  /** 截了的话,画出来的最小一笔的金额;没截是 null。 */
  cutoff: number | null;
}

/** 这一批里要画的:不超过 cap 笔,超了留金额最大的。 */
export function pickBubbles<T extends BubbleTrade>(
  trades: readonly T[],
  cap: number,
): BubblePick<T> {
  const sorted = [...trades].sort((a, b) => b.usd - a.usd || b.ts - a.ts);
  if (sorted.length <= cap) return { drawn: sorted, hidden: 0, cutoff: null };
  const drawn = sorted.slice(0, Math.max(0, cap));
  return {
    drawn,
    hidden: sorted.length - drawn.length,
    cutoff: drawn.length > 0 ? drawn[drawn.length - 1].usd : null,
  };
}

export interface BubbleWindow {
  /** 窗口的起点和读窗口的那一刻(秒)。 */
  from: number;
  to: number;
  /** 横轴的两头(秒):左头是起点,右头比 to 多留一点。 */
  min: number;
  max: number;
  /** 回看深度用满时,买卖两边都读全的起点:from 到它这一段没读全。没截断是 null。 */
  coveredFrom: number | null;
}

/**
 * 这一批的时间窗:服务端给了起点(sinceSec)就用它,没给(老版本的接口)就从最新一笔往前
 * 推 hours 小时。截断了才有「没读全」那一段。一笔都没有、也没给起点的是 null。
 */
export function bubbleWindow(
  hours: number,
  trades: readonly BubbleTrade[],
  sinceSec: number | undefined,
  coveredFrom: number | undefined,
  truncated: boolean,
): BubbleWindow | null {
  let newest = -Infinity;
  for (const t of trades) if (t.ts > newest) newest = t.ts;
  const span = hours * 3600;
  const from =
    sinceSec != null && Number.isFinite(sinceSec)
      ? sinceSec
      : Number.isFinite(newest)
        ? newest - span
        : null;
  if (from == null) return null;
  const to = Math.max(
    from + span,
    Number.isFinite(newest) ? newest : -Infinity,
  );
  const gap =
    truncated && coveredFrom != null && coveredFrom > from
      ? Math.min(coveredFrom, to)
      : null;
  return {
    from,
    to,
    min: from,
    max: to + (to - from) * RIGHT_PAD,
    coveredFrom: gap,
  };
}

export interface AmountAxis {
  min: number;
  max: number;
  ticks: number[];
}

/**
 * 金额刻度(对数轴):按底到顶实际跨了几个数量级挑,图只有两百来像素高,字不能挤:
 * 跨三个以上只写 10 的幂,一个半到三个写 1 和 5,再窄才 1、2、5。
 */
export function amountTicks(lo: number, hi: number): number[] {
  if (!(lo > 0) || !(hi > lo)) return [];
  const span = Math.log10(hi / lo);
  const mults = span >= 3 ? [1] : span >= 1.5 ? [1, 5] : [1, 2, 5];
  const out: number[] = [];
  for (
    let e = Math.floor(Math.log10(lo) + 1e-9);
    e <= Math.ceil(Math.log10(hi) - 1e-9);
    e++
  ) {
    for (const m of mults) {
      const v = Number((m * 10 ** e).toPrecision(12));
      if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v);
    }
  }
  return out;
}

/**
 * 纵轴(对数):底是这一批的金额门槛,截了就是画出来的最小一笔,再往下让一点;顶是最大一笔
 * 的两倍(最大的泡泡不顶出图),至少比底高一个数量级。刻度按底到顶算(amountTicks)。
 */
export function amountAxis(
  floorUsd: number,
  cutoff: number | null,
  maxUsd: number,
): AmountAxis {
  const bottom = Math.max(1, floorUsd, cutoff ?? 0);
  const top = Math.max(bottom * 10, maxUsd * 2);
  return {
    min: bottom / FLOOR_ROOM,
    max: top,
    ticks: amountTicks(bottom, top),
  };
}
