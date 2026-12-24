"use client";

import type { CSSProperties, ReactNode } from "react";
import type { HeatCover } from "../../lib/heatmapRules";
import { stripBackground, stripIndex, type StripCell } from "./heatStrip";

// 品类 × 时间的热力格(热力图页 G7):一行一个品类(或二级品类),一列一个小时或一天,
// 最右边是这一行的合计。数和字都是页面给的(./heatmapView.ts 排好、page.tsx 写好字),
// 这里只摆。
//
// 颜色是字的颜色往卡面色里掺(--ink,百分数):这里没有涨跌,只有多少,所以不用绿红
// (DESIGN.md:绿红只说方向,没有方向的占比是灰的)。深色主题里字是浅的,越多越亮,
// 一样读。没有读数的格子是斜纹;只读到一部分的格子描一圈琥珀色(数是下限)。
//
// 一格太小,不写字,也不能一格一格地用键盘走(一页几百格):数在悬停说明里,读屏读的
// 是每一行的一句总结(summary),合计那一列是正常的文字。
//
// 表头的字从它那一列往右占到下一个字为止,不裁剪:哪几列写字、离右边太近的不写,是
// ./heatmapView.ts 的 gridColLabels 定的,所以字不会伸出格子。

export interface HeatGridCell {
  /** 0–100:掺几成字的颜色。 */
  ink: number;
  cover: HeatCover;
  /** 悬停说明(已经写好)。 */
  title: string;
  /**
   * 有正负的数(永续资金费率看板,T28):正的往涨色里掺、负的往跌色里掺,深浅还是 ink。
   * 不给就是灰的(只有多少,没有方向)。
   */
  tone?: "up" | "down";
}

export interface HeatGridLine {
  key: string;
  /** 行头:品类名,或一个按钮。 */
  head: ReactNode;
  /** 读屏读的这一行的总结。 */
  summary: string;
  /** 一格一个元素;一行画成一条的(strip)不给。 */
  cells?: HeatGridCell[];
  /**
   * 一行画成一条(./heatStrip.ts):列多、行也多的表用它,一行只有一个元素。悬停说明按指针
   * 停在哪一格现写,不用先写好一万多句。
   */
  strip?: { cells: readonly StripCell[]; titleOf: (i: number) => string };
  total: string;
}

function StripRow({
  cells,
  titleOf,
}: {
  cells: readonly StripCell[];
  titleOf: (i: number) => string;
}) {
  return (
    <span
      className="hgrid__strip"
      aria-hidden
      style={{ ["--strip" as string]: stripBackground(cells) }}
      onMouseMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const i = stripIndex(e.clientX - box.left, box.width, cells.length);
        const title = i == null ? "" : titleOf(i);
        if (e.currentTarget.title !== title) e.currentTarget.title = title;
      }}
    />
  );
}

export function HeatGrid({
  cols,
  labels,
  lines,
  corner,
  totalHead,
  ariaLabel,
  className,
}: {
  cols: number;
  /** 表头每一列写的字;不写是 null。 */
  labels: (string | null)[];
  lines: HeatGridLine[];
  corner: string;
  totalHead: string;
  ariaLabel: string;
  /** 加在 .hgrid 上的修饰类(比如鲸鱼排行页的星期 × 钟点格子)。 */
  className?: string;
}) {
  const style: CSSProperties & Record<"--cols", string> = {
    "--cols": String(cols),
  };
  // 每个字占到下一个字那一列为止(最后一个占到头)。
  const ends: number[] = [];
  let next = cols;
  for (let i = labels.length - 1; i >= 0; i--) {
    ends[i] = next;
    if (labels[i] != null) next = i;
  }
  return (
    <div
      className={className ? `hgrid ${className}` : "hgrid"}
      style={style}
      role="table"
      aria-label={ariaLabel}
    >
      <div className="hgrid__row hgrid__row--head" role="row">
        <span className="hgrid__head" role="columnheader">
          {corner}
        </span>
        <span className="hgrid__axis" aria-hidden>
          {labels.map((l, i) =>
            l == null ? null : (
              <span
                key={i}
                className="hgrid__tick"
                style={{ gridColumn: `${i + 1} / ${ends[i] + 1}` }}
              >
                {l}
              </span>
            ),
          )}
        </span>
        <span className="hgrid__total" role="columnheader">
          {totalHead}
        </span>
      </div>
      {lines.map((line) => (
        <div
          key={line.key}
          className="hgrid__row"
          role="row"
          aria-label={line.summary}
        >
          <span className="hgrid__head" role="rowheader">
            {line.head}
          </span>
          {line.strip ? <StripRow {...line.strip} /> : null}
          {line.cells ? (
            <span className="hgrid__cells" aria-hidden>
              {line.cells.map((c, i) => {
                const cs: CSSProperties & Record<"--ink", string> = {
                  "--ink": `${c.ink}%`,
                };
                return (
                  <span
                    key={i}
                    className="hgrid__cell"
                    data-cover={c.cover}
                    data-tone={c.tone}
                    style={cs}
                    title={c.title}
                  />
                );
              })}
            </span>
          ) : null}
          <span className="hgrid__total num" role="cell">
            {line.total}
          </span>
        </div>
      ))}
    </div>
  );
}
