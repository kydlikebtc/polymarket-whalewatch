import type { ReactNode } from "react";

// 图例(图表化 V1):两个系列起总有图例,颜色不单独承担身份(DESIGN.md「Charts」)。每一项是
// 一个色块加一段灰字:方块是面积和柱子,短线是线(dashed 是虚线),圆点是散点(size 给直径,
// 和图上的点一样大),圆圈是散点外面那道描边(琥珀圈),竖虚线是图上从上到下的那种标记线;grey 是
// 金额柱那种灰。字不穿系列色。
// 最后可以跟一段说明(「浅色 = 只读到一部分」),靠右。

export interface LegendItem {
  label: ReactNode;
  /** 色块的颜色(令牌,比如 var(--ww-series-1));grey 时不看。 */
  color?: string;
  shape?: "box" | "line" | "dashed" | "dot" | "ring" | "vline";
  /** 圆点的直径(像素);缺省 10。 */
  size?: number;
  /** 金额柱那种灰。 */
  grey?: boolean;
}

function swatchStyle(it: LegendItem) {
  if (it.grey) return undefined;
  // 虚线画在边框上:颜色给边框,不给底色。
  if (it.shape === "dashed" || it.shape === "vline" || it.shape === "ring")
    return { borderColor: it.color };
  if (it.shape === "dot" && it.size != null)
    return { background: it.color, width: it.size, height: it.size };
  return { background: it.color };
}

export function ChartLegend({
  items,
  note,
}: {
  items: readonly LegendItem[];
  /** 靠右的一句读法。 */
  note?: ReactNode;
}) {
  return (
    <div className="chart-legend">
      {items.map((it, k) => (
        <span key={k}>
          <span
            className={[
              "chart-legend__sw",
              it.shape === "line" ? "chart-legend__sw--line" : null,
              it.shape === "dashed" ? "chart-legend__sw--dashed" : null,
              it.shape === "vline" ? "chart-legend__sw--vline" : null,
              it.shape === "dot" ? "chart-legend__sw--dot" : null,
              it.shape === "ring" ? "chart-legend__sw--ring" : null,
              it.grey ? "chart-legend__sw--grey" : null,
            ]
              .filter(Boolean)
              .join(" ")}
            style={swatchStyle(it)}
            aria-hidden
          />
          {it.label}
        </span>
      ))}
      {note ? <span style={{ marginLeft: "auto" }}>{note}</span> : null}
    </div>
  );
}
