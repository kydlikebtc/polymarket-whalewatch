import Link from "next/link";
import type { ReactNode } from "react";
import { amountPct, dumbbellLayout, maxAbsOf, signedBar } from "./barGeometry";

// 横条一族(图表化 V1,2026-11-13)。几何在 ./barGeometry.ts(有测试);都是 HTML 的块按百分比
// 摆,放进表格单元格和窄卡片也跟着变,不用量宽度。样式在 globals.css 的「横条一族」。
//
//   - AmountBar:表格里的金额条(灰:金额没有方向)。旁边的数照写,条只是帮眼睛比长短。
//   - SignedBar:以中线为 0 的正负条(涨绿跌红),异动榜的 ¢ 变化、净买入。0 是一道灰竖线。
//   - BarList:横条榜。一行一个名字、一根条、一个数;amount 是灰条,signed 是正负条。
//   - Dumbbell:每行两个点(两个来源的同一个读数)连一段,线越长差得越多。两个点是身份
//     (--ww-series-1、-2),不是涨跌。
//
// 条都是 aria-hidden:数就写在旁边,读屏读数,不读条。

export function AmountBar({
  value,
  max,
}: {
  value: number | null | undefined;
  max: number;
}) {
  const pct = amountPct(value, max);
  if (pct == null) return null;
  return (
    <span className="cell-bar" aria-hidden>
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

export function SignedBar({
  value,
  maxAbs,
}: {
  value: number | null | undefined;
  maxAbs: number;
}) {
  const b = signedBar(value, maxAbs);
  if (!b) return null;
  return (
    <span className="cell-dbar" aria-hidden>
      {b.sign === 0 ? (
        <span className="cell-dbar__zero" />
      ) : (
        <span
          className="cell-dbar__fill"
          data-sign={b.sign > 0 ? "up" : "down"}
          style={{ left: `${b.left}%`, width: `${b.width}%` }}
        />
      )}
    </span>
  );
}

export interface BarListRow {
  key: string;
  label: ReactNode;
  /** 条的长度按它;null 不画条。 */
  value: number | null;
  /** 右边写的数(已经格式化)。 */
  text: ReactNode;
  /** 名字下面一行小字。 */
  sub?: ReactNode;
  /** 名字链到哪;站内地址用 Link,站外的新开一页。 */
  href?: string;
}

export function BarList({
  rows,
  mode = "amount",
  max,
  ariaLabel,
}: {
  rows: readonly BarListRow[];
  mode?: "amount" | "signed";
  /** 刻度;缺省是这一列里最大的(signed 时是绝对值最大的)。 */
  max?: number;
  ariaLabel: string;
}) {
  const scale =
    max ??
    (mode === "signed"
      ? maxAbsOf(rows.map((r) => r.value))
      : Math.max(0, ...rows.map((r) => r.value ?? 0)));
  return (
    <ol className="bar-list" aria-label={ariaLabel}>
      {rows.map((r) => (
        <li key={r.key} className="bar-list__row">
          <div className="bar-list__name">
            {r.href ? (
              r.href.startsWith("/") ? (
                <Link href={r.href}>{r.label}</Link>
              ) : (
                <a href={r.href} target="_blank" rel="noreferrer">
                  {r.label}
                </a>
              )
            ) : (
              r.label
            )}
            {r.sub ? <div className="bar-list__sub">{r.sub}</div> : null}
          </div>
          <div className="bar-list__bar">
            {mode === "signed" ? (
              <SignedBar value={r.value} maxAbs={scale} />
            ) : (
              <AmountBar value={r.value} max={scale} />
            )}
          </div>
          <div className="bar-list__value">{r.text}</div>
        </li>
      ))}
    </ol>
  );
}

export interface DumbbellListRow {
  key: string;
  label: ReactNode;
  a: number | null;
  b: number | null;
  /** 右边写的数(差多少,已经格式化)。 */
  text: ReactNode;
  /** 悬停说明:两个读数各是多少。 */
  title?: string;
  href?: string;
}

export function Dumbbell({
  rows,
  ariaLabel,
  fmt,
  min,
  max,
}: {
  rows: readonly DumbbellListRow[];
  ariaLabel: string;
  /** 轴上的刻度怎么写。 */
  fmt: (v: number) => string;
  /** 给死轴的范围(0–100¢);不给按读数撑开取整。 */
  min?: number;
  max?: number;
}) {
  const L = dumbbellLayout(rows, { min, max });
  return (
    <div className="db-list" role="list" aria-label={ariaLabel}>
      <div className="db-row db-row--axis" aria-hidden>
        <div />
        <div className="db-track db-track--axis">
          {L.ticks.map((tk) => (
            <span key={tk.v} className="db-tick" style={{ left: `${tk.pct}%` }}>
              {fmt(tk.v)}
            </span>
          ))}
        </div>
        <div />
      </div>
      {rows.map((r, k) => {
        const p = L.rows[k];
        return (
          <div key={r.key} className="db-row" role="listitem" title={r.title}>
            <div className="db-label">
              {r.href ? (
                r.href.startsWith("/") ? (
                  <Link href={r.href}>{r.label}</Link>
                ) : (
                  <a href={r.href} target="_blank" rel="noreferrer">
                    {r.label}
                  </a>
                )
              ) : (
                r.label
              )}
            </div>
            <div className="db-track" aria-hidden>
              {p.segLeft != null && p.segWidth != null ? (
                <span
                  className="db-seg"
                  style={{ left: `${p.segLeft}%`, width: `${p.segWidth}%` }}
                />
              ) : null}
              {p.a != null ? (
                <span
                  className="db-dot db-dot--a"
                  style={{ left: `${p.a}%` }}
                />
              ) : null}
              {p.b != null ? (
                <span
                  className="db-dot db-dot--b"
                  style={{ left: `${p.b}%` }}
                />
              ) : null}
            </div>
            <div className="db-value">{r.text}</div>
          </div>
        );
      })}
    </div>
  );
}
