import type { ReactNode } from "react";

// 图例(图表化 V1):两个系列起总有图例,颜色不单独承担身份(DESIGN.md「Charts」)。每一项是
// 一个色块加一段灰字:方块是面积和柱子,短线是线,圆点是散点;grey 是金额柱那种灰。字不穿
// 系列色。最后可以跟一段说明(「浅色 = 只读到一部分」),靠右。

export interface LegendItem {
  label: ReactNode;
  /** 色块的颜色(令牌,比如 var(--ww-series-1));grey 时不看。 */
  color?: string;
  shape?: "box" | "line" | "dot";
  /** 金额柱那种灰。 */
  grey?: boolean;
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
              it.shape === "dot" ? "chart-legend__sw--dot" : null,
              it.grey ? "chart-legend__sw--grey" : null,
            ]
              .filter(Boolean)
              .join(" ")}
            style={it.grey ? undefined : { background: it.color }}
            aria-hidden
          />
          {it.label}
        </span>
      ))}
      {note ? <span style={{ marginLeft: "auto" }}>{note}</span> : null}
    </div>
  );
}
