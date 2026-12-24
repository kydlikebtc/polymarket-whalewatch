import Link, { SiteA } from "../Link";
import type { ReactNode } from "react";
import {
  amountPct,
  dumbbellLayout,
  maxAbsOf,
  sharePct,
  signedBar,
  splitParts,
  waterfallRows,
  type WaterfallStep,
} from "./barGeometry";

// 横条一族(图表化 V1,2026-11-13)。几何在 ./barGeometry.ts(有测试);都是 HTML 的块按百分比
// 摆,放进表格单元格和窄卡片也跟着变,不用量宽度。样式在 globals.css 的「横条一族」。
//
//   - AmountBar:表格里的金额条(灰:金额没有方向)。旁边的数照写,条只是帮眼睛比长短。
//   - SignedBar:以中线为 0 的正负条(涨绿跌红),异动榜的 ¢ 变化、净买入。0 是一道灰竖线。
//   - BarList:横条榜。一行一个名字、一根条、一个数;amount 是灰条,signed 是正负条。
//   - Dumbbell:每行两个点(两个来源的同一个读数)连一段,线越长差得越多。两个点是身份
//     (--ww-series-1、-2),不是涨跌。
//   - ShareBar(V4):0–1 的份额或概率(灰),刻度固定;mid 在 50% 处留一道缺口。
//   - SplitBar(V4):两边各占多少。outcome 是两个结果(身份色 1、2:第一个结果、第二个结果),
//     trade 是买和卖(绿、红,和大单买卖柱同一个意思)。mid(V26)在 50% 处加一道刻度。
//   - SegmentBar(V20):一个整体分成几段(品类),每段一个系列色,不到 1 的部分留空。
//   - Waterfall(V30):横着的瀑布图,一行一步,每一步从上一步的终点接着画(加绿减红),合计
//     (灰)从 0 画起。名字在左,数在右,0 是一道竖线。
//
// 金额条和正负条的 partial 是「只读到一部分,是下限」:画浅(PARTIAL_OPACITY),和图里一样。
// 条都是 aria-hidden:数就写在旁边,读屏读数,不读条。

/** 读到了、不是 0 的条最短几像素:表格里的条只有 70–100px 宽,1% 不到一像素看不出来。 */
const MIN_PX = 3;

export function AmountBar({
  value,
  max,
  partial,
}: {
  value: number | null | undefined;
  max: number;
  partial?: boolean;
}) {
  const pct = amountPct(value, max);
  if (pct == null) return null;
  return (
    <span
      className="cell-bar"
      data-partial={partial ? "1" : undefined}
      aria-hidden
    >
      <span style={{ width: `${pct}%`, minWidth: pct > 0 ? MIN_PX : 0 }} />
    </span>
  );
}

export function SignedBar({
  value,
  maxAbs,
  partial,
  neutral,
}: {
  value: number | null | undefined;
  maxAbs: number;
  partial?: boolean;
  /** 正负不说涨跌(加总偏离):两边都画灰的。 */
  neutral?: boolean;
}) {
  const b = signedBar(value, maxAbs);
  if (!b) return null;
  return (
    <span
      className="cell-dbar"
      data-partial={partial ? "1" : undefined}
      data-neutral={neutral ? "1" : undefined}
      aria-hidden
    >
      {b.sign === 0 ? (
        <span className="cell-dbar__zero" />
      ) : (
        <span
          className="cell-dbar__fill"
          data-sign={b.sign > 0 ? "up" : "down"}
          // 从中线往外长:正的贴着中线的左沿,负的贴着中线的右沿,最短 MIN_PX 也是往外长。
          style={
            b.sign > 0
              ? { left: "50%", width: `${b.width}%`, minWidth: MIN_PX }
              : { right: "50%", width: `${b.width}%`, minWidth: MIN_PX }
          }
        />
      )}
    </span>
  );
}

export function ShareBar({
  value,
  mid,
}: {
  /** 0–1。 */
  value: number | null | undefined;
  /** 在 50% 处留一道缺口(过半有意义的时候:概率、胜率)。 */
  mid?: boolean;
}) {
  const pct = sharePct(value);
  if (pct == null) return null;
  return (
    <span className="cell-bar" data-mid={mid ? "1" : undefined} aria-hidden>
      <span style={{ width: `${pct}%`, minWidth: pct > 0 ? MIN_PX : 0 }} />
    </span>
  );
}

export function SplitBar({
  a,
  b,
  tone = "outcome",
  mid = false,
}: {
  a: number | null | undefined;
  b: number | null | undefined;
  tone?: "outcome" | "trade";
  /** 在 50% 处画一道比条高的刻度(分歧条:离对半有多远)。 */
  mid?: boolean;
}) {
  const p = splitParts(a, b);
  if (!p) return null;
  // 两段之间留 2px 的缝(卡片底色):按比例分的是去掉缝以后的长度。
  return (
    <span
      className="cell-split"
      data-tone={tone}
      data-mid={mid ? "1" : undefined}
      aria-hidden
    >
      {p.a > 0 ? (
        <span className="cell-split__a" style={{ flexGrow: p.a }} />
      ) : null}
      {p.b > 0 ? (
        <span className="cell-split__b" style={{ flexGrow: p.b }} />
      ) : null}
    </span>
  );
}

export interface Segment {
  key: string;
  /** 占整体多少,0–1。 */
  share: number;
  /** 这一段的颜色(令牌)。 */
  color: string;
  /** 悬停说明。 */
  title?: string;
}

/**
 * 分段条(V20):几段是同一个整体的几份,每段一个颜色,段间留 2px 的缝;几段加起来不到 1 的
 * 那部分留成凹底,不撑满(比如表截断了,各品类加起来不到全站)。
 */
export function SegmentBar({ segments }: { segments: readonly Segment[] }) {
  const used = segments.reduce((a, s) => a + Math.max(0, s.share), 0);
  const rest = Math.max(0, 1 - used);
  return (
    <span className="seg-bar" aria-hidden>
      {segments.map((s) =>
        s.share > 0 ? (
          <span
            key={s.key}
            title={s.title}
            style={{ flexGrow: s.share, background: s.color }}
          />
        ) : null,
      )}
      {rest > 1e-6 ? (
        <span className="seg-bar__rest" style={{ flexGrow: rest }} />
      ) : null}
    </span>
  );
}

/** 两边对比条的色块(图例、表里每一边的前面):side 0 是条的左边那一段。 */
export function SplitSwatch({
  side,
  tone = "outcome",
}: {
  side: 0 | 1;
  tone?: "outcome" | "trade";
}) {
  return (
    <span className="split-sw" data-tone={tone} data-side={side} aria-hidden />
  );
}

/** 两边对比条的图例:一句读法,再是两边各一个色块加名字。放在表脚的说明条里。 */
export function SplitKey({
  label,
  a,
  b,
  tone = "outcome",
}: {
  label: ReactNode;
  a: ReactNode;
  b: ReactNode;
  tone?: "outcome" | "trade";
}) {
  return (
    <div className="split-key">
      <span>{label}</span>
      <span>
        <SplitSwatch side={0} tone={tone} />
        {a}
      </span>
      <span>
        <SplitSwatch side={1} tone={tone} />
        {b}
      </span>
    </div>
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
                <SiteA href={r.href} target="_blank" rel="noreferrer">
                  {r.label}
                </SiteA>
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
                  <SiteA href={r.href} target="_blank" rel="noreferrer">
                    {r.label}
                  </SiteA>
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

export interface WaterfallItem extends WaterfallStep {
  label: ReactNode;
  /** 右边写的数(已经格式化)。 */
  text: ReactNode;
}

/** 横着的瀑布图(V30):一行一步,合计那一行加粗、上面一道线。条是 aria-hidden,数写在右边。 */
export function Waterfall({ items }: { items: readonly WaterfallItem[] }) {
  const { rows, zero } = waterfallRows(items);
  return (
    <div className="wf">
      {items.map((it, i) => {
        const r = rows[i];
        return (
          <div
            key={it.key}
            className={r.total ? "wf__row wf__row--total" : "wf__row"}
          >
            <span className="wf__label">{it.label}</span>
            <span className="wf__track" aria-hidden>
              <span className="wf__zero" style={{ left: `${zero}%` }} />
              {r.missing ? null : (
                <span
                  className="wf__bar"
                  data-sign={r.sign}
                  data-total={r.total ? "1" : undefined}
                  style={{
                    left: `${r.left}%`,
                    width: `${r.width}%`,
                    minWidth: r.from !== r.to ? MIN_PX : 0,
                  }}
                />
              )}
            </span>
            <span className="wf__value">{it.text}</span>
          </div>
        );
      })}
    </div>
  );
}
