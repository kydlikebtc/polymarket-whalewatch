// 迷你走势的几何(纯函数,有测试)。组件 Sparkline.tsx 只负责把它画成 SVG。
// (文件名不叫 sparkline.ts:不分大小写的文件系统上它会和 Sparkline.tsx 抢同一个导入路径。)
//
// 规矩(方案「图表」一节):没有数据的时段画成断开,不画成 0;本站开始记录之前的时段
// 不画。所以横轴是整个窗口(total 格),点从第 from 格开始:记录只有一天的市场,线只占
// 右边一小段。

export interface SparkPoint {
  x: number;
  y: number;
}

export interface SparkGeometry {
  /** 每一段连续的点一条折线(SVG path 的 d);缺口把线断开。 */
  paths: string[];
  /** 前后都是缺口的落单点:连不成线,画成小圆点。 */
  dots: SparkPoint[];
  /** 最后一个有值的点(线头)。 */
  last: SparkPoint | null;
  /** 第一个、最后一个有值的读数。 */
  firstValue: number | null;
  lastValue: number | null;
}

export interface SparkOptions {
  width: number;
  height: number;
  /** 横轴一共多少格;缺省就是 from + points.length。 */
  total?: number;
  /** points[0] 落在第几格。 */
  from?: number;
  /** 四周留白(像素)。 */
  pad?: number;
  /**
   * 纵轴至少撑开这么大的范围(与读数同单位)。一条只在 0.2¢ 里抖的线,不该被放大成
   * 满格的锯齿。
   */
  minRange?: number;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

export function sparkGeometry(
  points: readonly (number | null)[],
  opts: SparkOptions,
): SparkGeometry {
  const empty: SparkGeometry = {
    paths: [],
    dots: [],
    last: null,
    firstValue: null,
    lastValue: null,
  };
  const known = points.filter((v): v is number => v != null);
  if (known.length === 0) return empty;

  const pad = opts.pad ?? 2;
  const from = opts.from ?? 0;
  const total = Math.max(opts.total ?? from + points.length, 2);
  const innerW = Math.max(opts.width - 2 * pad, 1);
  const innerH = Math.max(opts.height - 2 * pad, 1);

  let lo = Math.min(...known);
  let hi = Math.max(...known);
  const minRange = opts.minRange ?? 0;
  if (hi - lo < minRange) {
    const mid = (hi + lo) / 2;
    lo = mid - minRange / 2;
    hi = mid + minRange / 2;
  }
  const span = hi - lo;
  const xOf = (i: number): number =>
    r1(pad + ((from + i) / (total - 1)) * innerW);
  // 所有读数都一样、又没有给 minRange:画在正中。
  const yOf = (v: number): number =>
    r1(span === 0 ? pad + innerH / 2 : pad + (1 - (v - lo) / span) * innerH);

  const paths: string[] = [];
  const dots: SparkPoint[] = [];
  let run: SparkPoint[] = [];
  const flush = (): void => {
    if (run.length === 1) dots.push(run[0]);
    else if (run.length > 1) {
      paths.push(
        run.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(""),
      );
    }
    run = [];
  };
  let last: SparkPoint | null = null;
  points.forEach((v, i) => {
    if (v == null) {
      flush();
      return;
    }
    last = { x: xOf(i), y: yOf(v) };
    run.push(last);
  });
  flush();

  return {
    paths,
    dots,
    last,
    firstValue: known[0],
    lastValue: known[known.length - 1],
  };
}
