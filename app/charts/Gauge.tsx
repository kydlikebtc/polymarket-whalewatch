import { gaugeGeometry } from "./gaugeGeometry";

// 半圆仪表(图表化 V1,2026-11-13):0–100 的读数(市场脉搏页的确信指数)。几何在
// ./gaugeGeometry.ts(有测试)。只画一个读数,没有悬停:读数和它的口径由页面写在旁边。
//
// 灰槽、灰的填充(金额柱那种灰,.tp-bar)、压在弧上的一根正文色短指针,读数的大字在圆心。
// 读数没有好坏,所以不上涨跌色、不分红黄绿三段(装饰性的仪表是脑暴里定了不做的)。两头的
// 读法(「一边倒」「激辩」)写在两端下面,读屏读 label。

const FONT = 11;

export function Gauge({
  value,
  width = 260,
  label,
  left,
  right,
  valueText,
  lo = 0,
  hi = 100,
}: {
  /** 读数;null 是没有读数(只画槽)。 */
  value: number | null;
  width?: number;
  /** 给读屏的一句话(已经过 t())。 */
  label: string;
  /** 左端、右端下面写的读法。 */
  left?: string;
  right?: string;
  /** 圆心上面写的大字(读数本身);不给就不写。没有读数时写一道灰的「—」。 */
  valueText?: string;
  lo?: number;
  hi?: number;
}) {
  const arcH = Math.round(width / 2);
  const g = gaugeGeometry(value, width, arcH, { lo, hi });
  const H = Math.round(g.cy + FONT + 10);
  const big = value == null ? "—" : valueText;
  return (
    <svg
      className="gauge"
      width={width}
      height={H}
      viewBox={`0 0 ${width} ${H}`}
      role="img"
      aria-label={label}
    >
      <path d={g.track} fill="var(--ww-surface-sunken)" />
      {g.fill ? <path className="tp-bar" d={g.fill} /> : null}
      {g.ticks.map((tk) => (
        <line
          key={tk.v}
          x1={tk.x1}
          y1={tk.y1}
          x2={tk.x2}
          y2={tk.y2}
          stroke="var(--ww-border-dashed)"
          strokeWidth={1.5}
        />
      ))}
      {g.needle ? (
        <line
          x1={g.needle.x1}
          y1={g.needle.y1}
          x2={g.needle.x2}
          y2={g.needle.y2}
          stroke="var(--ww-text)"
          strokeWidth={3}
          strokeLinecap="round"
        />
      ) : null}
      {big ? (
        <text
          x={g.cx}
          y={g.cy - 2}
          textAnchor="middle"
          fontSize={Math.max(18, Math.round(g.rInner * 0.42))}
          fontWeight={600}
          fill={value == null ? "var(--ww-text-muted)" : "var(--ww-text)"}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {big}
        </text>
      ) : null}
      {left ? (
        <text
          x={g.cx - g.rOuter}
          y={g.cy + FONT + 6}
          textAnchor="start"
          fontSize={FONT}
          fill="var(--ww-text-muted)"
        >
          {left}
        </text>
      ) : null}
      {right ? (
        <text
          x={g.cx + g.rOuter}
          y={g.cy + FONT + 6}
          textAnchor="end"
          fontSize={FONT}
          fill="var(--ww-text-muted)"
        >
          {right}
        </text>
      ) : null}
    </svg>
  );
}
