// 「买入朝上、卖出朝下」的对开柱(资金流向页的全站大单买卖)的几何(纯函数,有测试)。组件
// FlowBars.tsx 只负责画。
//
// 一条零线,每一段(一小时、一天)一根柱:买入从零线往上,卖出从零线往下,上下用同一个
// 刻度(两边里最大的那个数),所以同样高就是同样多的钱。没读数的段不画柱(断开),读到了
// 但是 0 的那一边也不画。只读到一部分的段(一天里有几个小时没读全)照画,标成 partial,
// 组件把它画浅一点:柱子是下限。
//
// oneSided:只有朝上的一种(结算清零页的清零成本)。零线落在最底下,柱子用满整格的高度,
// sell 不看;buy 是 null 的段照样断开。

import { xScale } from "./levelGeometry";

export interface FlowBarPeriod {
  t0: number;
  t1: number;
  /** 这一段的买入、卖出(美元);没读数是 null。 */
  buy: number | null;
  sell: number | null;
  /** 这一段只读到了一部分:数是下限。 */
  partial?: boolean;
}

export interface FlowBarsLayout {
  width: number;
  /** 柱子那一格的高度(上下各一半;oneSided 时整格朝上)。 */
  plotH: number;
  padL: number;
  padR: number;
  padT: number;
  /** 底下写日子那一行的高度。 */
  axisH: number;
  /** 只有朝上的一种:零线在最底下,sell 不看。 */
  oneSided?: boolean;
}

export interface FlowBar {
  i: number;
  x: number;
  w: number;
  /** 买入那一截:从 y 往下 h 像素(到零线);没有是 0。 */
  buyY: number;
  buyH: number;
  /** 卖出那一截:从零线往下 h 像素;没有是 0。 */
  sellH: number;
  partial: boolean;
}

export interface FlowBarsGeometry {
  width: number;
  height: number;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  mid: number;
  /** 上下两头的刻度(美元)。 */
  max: number;
  bars: FlowBar[];
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

export function flowBarsGeometry(
  from: number,
  to: number,
  periods: readonly FlowBarPeriod[],
  L: FlowBarsLayout,
): FlowBarsGeometry {
  const x0 = L.padL;
  const x1 = Math.max(x0 + 1, L.width - L.padR);
  const x = xScale(from, to, x0, x1);
  const top = L.padT;
  const bottom = L.padT + L.plotH;
  const one = L.oneSided === true;
  const mid = one ? bottom : (top + bottom) / 2;
  const half = one ? L.plotH : L.plotH / 2;

  let max = 0;
  for (const p of periods) {
    if (p.buy != null) max = Math.max(max, p.buy);
    if (p.sell != null && !one) max = Math.max(max, p.sell);
  }
  if (!(max > 0)) max = 1;

  const bars: FlowBar[] = [];
  periods.forEach((p, i) => {
    if (p.buy == null || (p.sell == null && !one)) return;
    const left = x(Math.max(p.t0, from));
    const right = x(Math.min(p.t1, to));
    if (!(right > left)) return;
    const w = Math.max(1.5, Math.min(14, (right - left) * 0.7));
    const cx = (left + right) / 2;
    // 读到的钱再少也给一像素半,看得出这一段不是空的。
    const h = (v: number) => (v > 0 ? Math.max(1.5, (v / max) * half) : 0);
    const buyH = h(p.buy);
    const sellH = one || p.sell == null ? 0 : h(p.sell);
    bars.push({
      i,
      x: r1(cx - w / 2),
      w: r1(w),
      buyY: r1(mid - buyH),
      buyH: r1(buyH),
      sellH: r1(sellH),
      partial: p.partial === true,
    });
  });

  return {
    width: L.width,
    height: bottom + L.axisH,
    x0,
    x1,
    top,
    bottom,
    mid,
    max,
    bars,
  };
}

/**
 * 横轴上写字的那几段:调用方给出想写的段(比如每天 0 点所在的那一小时),从最后一个往前
 * 挑,两个字之间至少隔 minGap 像素,挤的就跳过。perPx 是一段多宽(像素)。
 */
export function thinTicks(
  wanted: readonly number[],
  perPx: number,
  minGap: number,
): number[] {
  const out: number[] = [];
  let last: number | null = null;
  for (let k = wanted.length - 1; k >= 0; k--) {
    const i = wanted[k];
    if (last != null && (last - i) * perPx < minGap) continue;
    out.push(i);
    last = i;
  }
  return out.reverse();
}
