"use client";

import { useMemo, useState } from "react";
import { useLang } from "../../i18n";
import { useElementWidth } from "../../useElementWidth";
import {
  bucketAtX,
  bucketRange,
  cents,
  compactNum,
  costChartGeometry,
  costDistribution,
  whatIfAt,
  type CostDistribution,
  type WhatIf,
} from "./costDistribution";

// 市场卡 03 段的持有人成本分布(Coinglass 方向第三期 G8)。读 03 段已经拉回来的那份名单,
// 不多打一次上游。每边一张:横轴是这一边自己的价格,柱子是份额(建仓均价落在哪一格),现价线
// 右边红的是水下(均价高于现价),左边绿的是水上。悬停、点一下或用方向键选一格:提示框写这一格
// 里有谁,以及价格到这一格时水下有多少、比现在多(少)多少。算法和几何在 ./costDistribution.ts
// (有测试);图按容器实测宽度画,手机上不会撑出横向滚动。

const PLOT_H = 128;
const PAD = { l: 46, r: 12, t: 22 };
const FONT = 11;
/** 横轴上两个价格之间至少隔这么宽。 */
const TICK_GAP = 44;

export interface CostSide {
  tokenId: string;
  /** 结果名(按 03 段的写法解析好)。 */
  label: string;
  price: number | null;
  holders: readonly { shares: number; avgPrice: number | null }[];
}

const pct = (v: number | null): string =>
  v == null ? "—" : v > 0 && v < 0.01 ? "<1%" : `${Math.round(v * 100)}%`;

export function CostDistributionBlock({
  sides,
  limitPerSide,
}: {
  sides: readonly CostSide[];
  limitPerSide: number;
}) {
  const { t } = useLang();
  return (
    <div className="mc-cost">
      <div className="mc-cost__head">
        <span className="mc-cost__title">{t("持有人成本分布")}</span>
        <span className="mc-cost__hint">
          {t(
            "每边前 {n} 名里有成本价的份额，按建仓均价分格；现价线右边是水下",
            { n: limitPerSide },
          )}
        </span>
      </div>
      <div className="mc-cost__grid">
        {sides.map((s) => (
          <CostSidePanel key={s.tokenId} side={s} />
        ))}
      </div>
    </div>
  );
}

function CostSidePanel({ side }: { side: CostSide }) {
  const { t } = useLang();
  const d = useMemo(
    () => costDistribution(side.holders, side.price),
    [side.holders, side.price],
  );
  return (
    <div className="mc-cost__side">
      <div className="mc-cost__sum">
        <span className="mc-cost__name">{side.label}</span>
        <span>
          {d.price != null
            ? t("现价 {p}", { p: cents(d.price) })
            : t("现价没读到")}
        </span>
        {d.now != null && d.now.share != null && (
          <span className="mc-cost__key">
            {t("水下 {p} 的份额 · {n} 人", {
              p: pct(d.now.share),
              n: d.now.holders,
            })}
          </span>
        )}
        {d.now != null && d.now.loss > 0 && (
          <span>{t("浮亏 ${v}", { v: compactNum(d.now.loss) })}</span>
        )}
      </div>
      {d.buckets.length === 0 ? (
        <div className="mc-cost__note">
          {t("名单里没有人有成本价，画不出分布")}
        </div>
      ) : (
        <CostChart d={d} label={side.label} />
      )}
      {d.unknown.holders > 0 && (
        <div className="mc-cost__note">
          {t("另有 {n} 人没有成本价（{s} 股），不在图里", {
            n: d.unknown.holders,
            s: compactNum(d.unknown.shares),
          })}
        </div>
      )}
    </div>
  );
}

function WhatIfLines({ w }: { w: WhatIf }) {
  const { t } = useLang();
  const at = { p: cents(w.price), pct: pct(w.under.share) };
  const head =
    w.kind === "fall"
      ? t("跌到 {p}：水下 {pct} 的份额", at)
      : w.kind === "rise"
        ? t("涨到 {p}：水下 {pct} 的份额", at)
        : t("现价 {p}：水下 {pct} 的份额", at);
  const delta =
    w.kind === "now" || (w.deltaHolders === 0 && w.deltaShares === 0)
      ? null
      : w.deltaShares > 0
        ? t("比现在多 {n} 人 · {s} 股", {
            n: w.deltaHolders,
            s: compactNum(w.deltaShares),
          })
        : t("比现在少 {n} 人 · {s} 股", {
            n: -w.deltaHolders,
            s: compactNum(-w.deltaShares),
          });
  return (
    <>
      <div className="lag-tip__value">{head}</div>
      <div>
        {t("{n} 人 · {s} 股 · 浮亏 ${v}", {
          n: w.under.holders,
          s: compactNum(w.under.shares),
          v: compactNum(w.under.loss),
        })}
      </div>
      {delta != null ? <div>{delta}</div> : null}
    </>
  );
}

function CostChart({ d, label }: { d: CostDistribution; label: string }) {
  const { t } = useLang();
  const [box, boxWidth] = useElementWidth();
  const [cursor, setCursor] = useState<number | null>(null);
  const W = Math.max(240, Math.round(boxWidth ?? 420));
  const g = costChartGeometry(
    d,
    {
      width: W,
      plotH: PLOT_H,
      padL: PAD.l,
      padR: PAD.r,
      padT: PAD.t,
      axisH: FONT + 10,
    },
    TICK_GAP,
  );
  const n = d.buckets.length;
  const span = Math.max(1e-9, d.hi - d.lo);
  const xOf = (p: number) => g.x0 + ((p - d.lo) / span) * (g.x1 - g.x0);
  const priceIdx =
    d.price != null
      ? Math.max(
          0,
          d.buckets.findIndex(
            (b, i) => d.price! < b.hi || (i === n - 1 && d.price! <= b.hi),
          ),
        )
      : n - 1;

  const pick = (clientX: number, el: HTMLElement): number | null => {
    const r = el.getBoundingClientRect();
    const px = ((clientX - r.left) / Math.max(1, r.width)) * W;
    return bucketAtX(g, px, n);
  };

  const cur = cursor != null && cursor < n ? cursor : null;
  const b = cur != null ? d.buckets[cur] : null;
  const bar = cur != null ? g.bars[cur] : null;
  const w = cur != null ? whatIfAt(d, cur) : null;
  const half = Math.min(122, (g.x1 - g.x0) / 2);
  const tipLeft = bar
    ? Math.min(Math.max((bar.left + bar.right) / 2, g.x0 + half), g.x1 - half)
    : 0;
  const priceLabelAnchor =
    g.priceX == null
      ? "middle"
      : g.priceX < g.x0 + 36
        ? "start"
        : g.priceX > g.x1 - 36
          ? "end"
          : "middle";

  return (
    <div className="lag-chart mc-cost__chart">
      <div
        ref={box}
        className="lag-chart__plot"
        role="group"
        tabIndex={0}
        aria-label={t("{o} 持有人按建仓均价的份额分布", { o: label })}
        onPointerMove={(e) => setCursor(pick(e.clientX, e.currentTarget))}
        onPointerDown={(e) => setCursor(pick(e.clientX, e.currentTarget))}
        // 手指抬起也会触发 pointerleave:点一下的读数留着,点别处(失焦)才收。
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setCursor(null);
        }}
        // 手指按下去是要滚页面(浏览器接手了这一下):别留一个没人要的读数。
        onPointerCancel={() => setCursor(null)}
        onFocus={() => setCursor((c) => c ?? priceIdx)}
        onBlur={() => setCursor(null)}
        onKeyDown={(e) => {
          if (n === 0) return;
          const base = cursor ?? priceIdx;
          const next =
            e.key === "ArrowLeft"
              ? base - 1
              : e.key === "ArrowRight"
                ? base + 1
                : e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? n - 1
                    : null;
          if (next == null) return;
          e.preventDefault();
          setCursor(Math.min(n - 1, Math.max(0, next)));
        }}
      >
        <svg
          width={W}
          height={g.height}
          viewBox={`0 0 ${W} ${g.height}`}
          aria-hidden
        >
          {bar ? (
            <rect
              x={bar.left}
              y={g.top}
              width={Math.max(1, bar.right - bar.left)}
              height={g.bottom - g.top}
              fill="var(--ww-text)"
              opacity={0.06}
            />
          ) : null}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.top}
            y2={g.top}
            stroke="var(--ww-gridline)"
          />
          <text
            x={g.x0 - 6}
            y={g.top + 4}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {compactNum(g.max)}
          </text>
          <text
            x={g.x0 - 6}
            y={g.bottom}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            0
          </text>
          {g.bars.map((r) => (
            <g key={r.i}>
              {r.upH > 0 ? (
                <rect
                  x={r.x}
                  y={r.upY}
                  width={r.w}
                  height={r.upH}
                  rx={Math.min(2, r.w / 2, r.upH / 2)}
                  fill="var(--ww-up)"
                />
              ) : null}
              {r.downH > 0 ? (
                <rect
                  x={r.x}
                  y={r.downY}
                  width={r.w}
                  height={r.downH}
                  rx={Math.min(2, r.w / 2, r.downH / 2)}
                  fill="var(--ww-down)"
                />
              ) : null}
            </g>
          ))}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.bottom}
            y2={g.bottom}
            stroke="var(--ww-border)"
          />
          {w != null && w.kind !== "now" ? (
            <line
              x1={xOf(w.price)}
              x2={xOf(w.price)}
              y1={g.top}
              y2={g.bottom}
              stroke="var(--ww-text-muted)"
              strokeDasharray="3 3"
            />
          ) : null}
          {g.priceX != null && d.price != null ? (
            <>
              <line
                x1={g.priceX}
                x2={g.priceX}
                y1={g.top - 4}
                y2={g.bottom}
                stroke="var(--ww-text)"
                strokeWidth={1.5}
              />
              <text
                x={g.priceX}
                y={g.top - 8}
                textAnchor={priceLabelAnchor}
                fontSize={FONT}
                fill="var(--ww-text)"
              >
                {t("现价 {p}", { p: cents(d.price) })}
              </text>
            </>
          ) : null}
          {g.ticks.map((p) => {
            const px = xOf(p);
            return (
              <text
                key={p}
                x={px}
                y={g.height - 2}
                textAnchor={px > g.x1 - 14 ? "end" : "middle"}
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {cents(p)}
              </text>
            );
          })}
        </svg>
        {b && cur != null ? (
          <div
            className="lag-tip lag-tip--wide"
            role="status"
            style={{ left: tipLeft }}
          >
            <div>
              {t("建仓均价 {r}", { r: bucketRange(b) })}
              {" · "}
              {b.holders > 0
                ? t("{n} 人 · {s} 股", {
                    n: b.holders,
                    s: compactNum(b.shares),
                  })
                : t("没有人")}
            </div>
            {w != null ? <WhatIfLines w={w} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
