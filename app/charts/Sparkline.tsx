import { DASH, TONE_COLOR, toneOf } from "../format";
import { sparkGeometry } from "./sparkGeometry";

// 迷你走势:一条细线加一个线头的点。几何在 ./sparkGeometry(纯函数,有测试),这里只画。
//
// 颜色跟着「窗口里最后一个读数比第一个读数高还是低」走:高了绿、低了红、差得不到
// flatWithin 就是灰。它说的是这条线自己的首尾,不是哪一列的涨跌数(记录不满一个窗口的
// 市场,线的起点比窗口的起点晚)。金额这种没有方向的读数(成交)给 tone="neutral",一直是
// 灰的。没有无障碍说明的图读屏读不出来,所以 label 必给。

export function Sparkline({
  points,
  from = 0,
  total,
  width = 104,
  height = 26,
  minRange,
  flatWithin = 0,
  tone = "auto",
  label,
}: {
  /** 读数;null 是缺口(画成断开)。整个是 null 就是没有走势可画。 */
  points: readonly (number | null)[] | null;
  /** points[0] 落在横轴第几格。 */
  from?: number;
  /** 横轴一共多少格。 */
  total?: number;
  width?: number;
  height?: number;
  /** 纵轴至少撑开这么大的范围(和读数同单位)。 */
  minRange?: number;
  /** 首尾差得不到这么多算持平(灰)。 */
  flatWithin?: number;
  /** auto:涨绿跌红;neutral:一直是灰的(金额没有方向)。 */
  tone?: "auto" | "neutral";
  /** 给读屏的一句话(已经过 t())。 */
  label: string;
}) {
  const g = points
    ? sparkGeometry(points, { width, height, from, total, minRange })
    : null;
  if (!g || !g.last || g.firstValue == null || g.lastValue == null) {
    return <span className="faint">{DASH}</span>;
  }
  const color =
    tone === "neutral"
      ? TONE_COLOR.flat
      : TONE_COLOR[toneOf(g.lastValue - g.firstValue, flatWithin)];
  return (
    <svg
      className="spark"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      {g.paths.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      {g.dots.map((p) => (
        <circle key={`${p.x}-${p.y}`} cx={p.x} cy={p.y} r={1.25} fill={color} />
      ))}
      <circle cx={g.last.x} cy={g.last.y} r={2} fill={color} />
    </svg>
  );
}
