"use client";

// 市场卡 01 复盘图下面的三条叠层窄带(第二轮 U10,2026-11-06)。数据随复盘一起来
// (/api/market/[cid]/replay 的 overlay,lib/replayOverlay),全是引擎自己攒的本地表,
// 零上游:
//   - 分歧轨迹:两边都有聪明钱净买 ≥ $5k 的时段,每 5 分钟一行,画成「聪明钱押在曲线
//     那一边的占比」,50% 一条虚线;不在分歧里的时段没有行,线断开。
//   - 聪明钱持仓:按天存档,曲线那一边实线、另一边虚线,阶梯线(一天一个读数,缺一天
//     就断开);那天不到 2 个池内钱包的一边不画。
//   - 未平仓量:每天 UTC 0 点后读一次,阶梯线。
// 三条带和价格图共用一条时间轴(同一份 viewBox 宽度和左右留白,见 ./replayLanes),
// 各自一根纵轴,不画双纵轴。悬停、点按或方向键挪动的是同一条竖线,价格图上也画。
// 下面的逐日表是同一份数据的文字版。只是展示,不进告警、信号和战绩。

import { useId, useState } from "react";
import type {
  HoldingPoint,
  HoldingSide,
  ReplayOverlay,
  TiltPoint,
} from "../../../lib/replayOverlay";
import { useLang } from "../../i18n";
import {
  pct,
  paddedDomain,
  plotX,
  readingAt,
  REPLAY_PAD_L,
  REPLAY_PAD_R,
  REPLAY_W,
  replayTicks,
  splitByGap,
  stepPath,
  stepRuns,
  timeLabel,
  usdShort,
  dayRows,
  cursorFromPointer,
  leaveCursor,
} from "./replayLanes";

type T = ReturnType<typeof useLang>["t"];

const LANE_H = 64;
const PAD_T = 8;
const PAD_B = 8;
const PLOT_H = LANE_H - PAD_T - PAD_B;
const FONT = 11;
/** 持仓存档、未平仓量都是一天一个读数:隔了一天多就是缺了一天,线断开。 */
const DAILY_HOLD_SEC = 26 * 3600;
/** 方向键一次挪可见区间的这么多分之一。 */
const KEY_STEPS = 96;
const DAY = 86_400;

const cents = (p: number) => `${+(p * 100).toFixed(1)}¢`;

interface Props {
  overlay: ReplayOverlay;
  view: "7d" | "full";
  from: number;
  to: number;
  series: { t: number; p: number }[];
  cursor: number | null;
  onCursor: (ts: number | null) => void;
}

function priceAt(series: { t: number; p: number }[], ts: number) {
  let lo = 0;
  let hi = series.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t <= ts) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans >= 0 ? series[ans].p : null;
}

export function ReplayLanes({
  overlay: o,
  view,
  from,
  to,
  series,
  cursor,
  onCursor,
}: Props) {
  const { t } = useLang();
  const clip = `replay-tilt-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [showTable, setShowTable] = useState(false);
  // 方向键挪的时候才往读屏器播一句(指针划过不播,免得一路念)。
  const [byKey, setByKey] = useState(false);
  const t0 = from;
  const t1 = Math.max(to, from + 1);
  const at = cursor ?? t1;
  const R = o.rules;
  const curveName = o.curveOutcome ?? "index 0";
  const otherName = o.otherOutcome ?? "index 1";
  const nowSec = Math.floor(Date.now() / 1000);
  const older = (days: number) => view === "full" && t0 < nowSec - days * DAY;

  const x = (ts: number) => plotX(ts, t0, t1);
  const ticks = replayTicks(t0, t1);
  const yIn = (frac: number) => PAD_T + (1 - frac) * PLOT_H;

  // ---- 分歧轨迹
  const tiltVisible = o.tilt.filter(
    (p) => p.ts >= t0 - R.tiltGapSec && p.ts <= t1 + R.tiltGapSec,
  );
  const tiltSegs = splitByGap(tiltVisible, R.tiltGapSec);
  const tiltInWin = tiltVisible.some((p) => p.ts >= t0 && p.ts <= t1);
  const tiltNow = readingAt(o.tilt, at, R.tiltGapSec);

  // ---- 聪明钱持仓
  const runsOf = (pick: (h: HoldingPoint) => HoldingSide | null) =>
    stepRuns(
      o.holdings.map((h) => ({ ts: h.ts, v: pick(h)?.valueUsd ?? null })),
      t0,
      t1,
      DAILY_HOLD_SEC,
    );
  const curveRuns = runsOf((h) => h.curve);
  const otherRuns = runsOf((h) => h.other);
  const holdMax = Math.max(
    1,
    ...curveRuns.map((r) => r.v),
    ...otherRuns.map((r) => r.v),
  );
  const holdTop = holdMax * 1.08;
  const yHold = (v: number) => yIn(v / holdTop);
  const holdNow = readingAt(o.holdings, at, DAILY_HOLD_SEC);
  const hasHoldings = curveRuns.length > 0 || otherRuns.length > 0;

  // ---- 未平仓量
  const oiRuns = stepRuns(
    o.oi.map((p) => ({ ts: p.ts, v: p.valueUsd })),
    t0,
    t1,
    DAILY_HOLD_SEC,
  );
  const [oiLo, oiHi] = paddedDomain(oiRuns.map((r) => r.v));
  const yOi = (v: number) => yIn((v - oiLo) / Math.max(1e-9, oiHi - oiLo));
  const oiNow = readingAt(o.oi, at, DAILY_HOLD_SEC);

  const price = series.length > 0 ? priceAt(series, at) : null;

  const move = (e: React.PointerEvent<SVGSVGElement>) =>
    onCursor(cursorFromPointer(e, t0, t1));

  const frame = (children: React.ReactNode, label: string, clipId?: string) => (
    <svg
      width="100%"
      viewBox={`0 0 ${REPLAY_W} ${LANE_H}`}
      role="img"
      aria-label={label}
      style={{ display: "block", touchAction: "pan-y" }}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={(e) => leaveCursor(e, onCursor)}
    >
      {clipId && (
        <defs>
          <clipPath id={clipId}>
            <rect
              x={REPLAY_PAD_L}
              y={0}
              width={REPLAY_W - REPLAY_PAD_L - REPLAY_PAD_R}
              height={LANE_H}
            />
          </clipPath>
        </defs>
      )}
      {ticks.map((ts, i) => (
        <line
          key={i}
          x1={x(ts)}
          x2={x(ts)}
          y1={PAD_T}
          y2={LANE_H - PAD_B}
          stroke="var(--ww-gridline)"
        />
      ))}
      {children}
      {cursor != null && (
        <line
          x1={x(cursor)}
          x2={x(cursor)}
          y1={0}
          y2={LANE_H}
          stroke="var(--ww-text-muted)"
          strokeWidth={1}
          opacity={0.6}
        />
      )}
    </svg>
  );

  const axis = (label: string, y: number) => (
    <text
      x={REPLAY_PAD_L - 6}
      y={y}
      textAnchor="end"
      fontSize={FONT}
      fill="var(--ww-text-muted)"
    >
      {label}
    </text>
  );

  const sideText = (name: string, s: HoldingSide | null) =>
    s
      ? t("{o} 市值 {v}（成本 {c}）· {n} 个钱包", {
          o: name,
          v: usdShort(s.valueUsd),
          c: usdShort(s.costUsd),
          n: s.wallets,
        })
      : t("{o} 不到 {n} 个池内钱包", { o: name, n: R.holdingsMinWallets });

  const step = (dir: -1 | 1) => {
    const base = cursor ?? t1;
    onCursor(Math.min(t1, Math.max(t0, base + (dir * (t1 - t0)) / KEY_STEPS)));
  };

  const spoken =
    byKey && cursor != null
      ? t("{time}：价格 {p}，分歧 {tilt}，持仓 {hold}，未平仓量 {oi}", {
          time: timeLabel(cursor),
          p: price != null ? cents(price) : "—",
          tilt: tiltNow ? pct(tiltNow.share) : t("不在分歧里"),
          hold: holdNow
            ? `${sideText(curveName, holdNow.curve)}；${sideText(otherName, holdNow.other)}`
            : "—",
          oi: oiNow ? usdShort(oiNow.valueUsd) : "—",
        })
      : "";

  return (
    <div className="replay-lanes">
      <div
        className="replay-lanes__now"
        role="group"
        tabIndex={0}
        aria-label={t(
          "叠层读数：分歧轨迹、聪明钱持仓、未平仓量。用左右方向键逐点查看。",
        )}
        onFocus={() => onCursor(cursor ?? t1)}
        onBlur={() => {
          setByKey(false);
          onCursor(null);
        }}
        onKeyDown={(e) => {
          setByKey(true);
          if (e.key === "ArrowLeft") step(-1);
          else if (e.key === "ArrowRight") step(1);
          else if (e.key === "Home") onCursor(t0);
          else if (e.key === "End") onCursor(t1);
          else if (e.key === "Escape") onCursor(null);
          else return;
          e.preventDefault();
        }}
      >
        <span className="mono">
          {cursor != null ? timeLabel(cursor) : t("最新")}
        </span>
        {price != null && (
          <span className="mono">{`${curveName} ${cents(price)}`}</span>
        )}
        <span className="ds-hint" aria-hidden>
          {t("悬停、点按或用 ← → 逐点看")}
        </span>
        <span className="replay-lanes__live" aria-live="polite">
          {spoken}
        </span>
      </div>

      {/* 分歧轨迹 */}
      <div className="replay-lane">
        <div className="replay-lane__head">
          <span className="replay-lane__name">{t("分歧轨迹")}</span>
          <span className="muted">
            {t("聪明钱押 {o} 的占比", { o: curveName })}
          </span>
          {o.tiltUnsupported == null && tiltInWin && (
            <span className="replay-lane__value mono">
              {tiltNow ? pct(tiltNow.share) : t("不在分歧里")}
            </span>
          )}
          {tiltNow && (
            <span className="muted">
              {t("领先 {lead} · 少数边净买 {usd}", {
                lead: tiltNow.lead,
                usd: usdShort(tiltNow.minorNetUsd),
              })}
            </span>
          )}
        </div>
        {o.tiltUnsupported === "non_binary" ? (
          <div className="replay-lane__empty">
            {t("非二元市场，不画分歧轨迹")}
          </div>
        ) : o.tiltUnsupported === "no_outcome" ? (
          <div className="replay-lane__empty">
            {t("不知道曲线那一边的结果名，不画分歧轨迹")}
          </div>
        ) : !tiltInWin ? (
          <div className="replay-lane__empty">
            {t("这段时间不在分歧里：两边都有聪明钱净买 ≥ {usd} 才记一行", {
              usd: usdShort(R.tiltMinPerSideUsd),
            })}
            {older(R.tiltKeepDays)
              ? ` · ${t("分歧轨迹只留 {d} 天", { d: R.tiltKeepDays })}`
              : ""}
          </div>
        ) : (
          <>
            {frame(
              <>
                <line
                  x1={REPLAY_PAD_L}
                  x2={REPLAY_W - REPLAY_PAD_R}
                  y1={yIn(0.5)}
                  y2={yIn(0.5)}
                  stroke="var(--ww-border-dashed)"
                  strokeDasharray="3 3"
                />
                {axis("100%", yIn(1) + 4)}
                {axis("50%", yIn(0.5) + 4)}
                {axis("0%", yIn(0))}
                <g clipPath={`url(#${clip})`}>
                  {tiltSegs.map((seg, i) =>
                    seg.length === 1 ? (
                      <circle
                        key={i}
                        cx={x(seg[0].ts)}
                        cy={yIn(seg[0].share)}
                        r={2.5}
                        fill="var(--ww-link)"
                      />
                    ) : (
                      <polyline
                        key={i}
                        points={seg
                          .map(
                            (p: TiltPoint) =>
                              `${x(p.ts).toFixed(1)},${yIn(p.share).toFixed(1)}`,
                          )
                          .join(" ")}
                        fill="none"
                        stroke="var(--ww-link)"
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    ),
                  )}
                </g>
                {cursor != null && tiltNow && (
                  <circle
                    cx={x(tiltNow.ts)}
                    cy={yIn(tiltNow.share)}
                    r={3.5}
                    fill="var(--ww-link)"
                    stroke="var(--ww-surface)"
                    strokeWidth={1.5}
                  />
                )}
              </>,
              t("分歧轨迹"),
              clip,
            )}
            {(older(R.tiltKeepDays) || o.tiltSkipped > 0) && (
              <div className="replay-lane__note">
                {[
                  older(R.tiltKeepDays)
                    ? t("分歧轨迹只留 {d} 天，更早的没有", {
                        d: R.tiltKeepDays,
                      })
                    : null,
                  o.tiltSkipped > 0
                    ? t("{n} 条快照的结果名对不上曲线那一边，没画", {
                        n: o.tiltSkipped,
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </>
        )}
      </div>

      {/* 聪明钱持仓 */}
      <div className="replay-lane">
        <div className="replay-lane__head">
          <span className="replay-lane__name">{t("聪明钱持仓")}</span>
          {hasHoldings && (
            <>
              <span className="replay-lane__key">
                <svg width={18} height={8} aria-hidden>
                  <line
                    x1={0}
                    x2={18}
                    y1={4}
                    y2={4}
                    stroke="var(--ww-text)"
                    strokeWidth={2}
                    opacity={0.85}
                  />
                </svg>
                {holdNow ? sideText(curveName, holdNow.curve) : curveName}
              </span>
              <span className="replay-lane__key">
                <svg width={18} height={8} aria-hidden>
                  <line
                    x1={0}
                    x2={18}
                    y1={4}
                    y2={4}
                    stroke="var(--ww-text-muted)"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                  />
                </svg>
                {holdNow ? sideText(otherName, holdNow.other) : otherName}
              </span>
            </>
          )}
        </div>
        {!hasHoldings ? (
          <div className="replay-lane__empty">
            {t("这段时间没有哪一边有 ≥ {n} 个池内钱包持有", {
              n: R.holdingsMinWallets,
            })}
            {older(R.holdingsKeepDays)
              ? ` · ${t("持仓存档只留 {d} 天", { d: R.holdingsKeepDays })}`
              : ""}
          </div>
        ) : (
          frame(
            <>
              {axis(usdShort(holdTop), yHold(holdTop) + 4)}
              {axis("$0", yHold(0))}
              <path
                d={stepPath(otherRuns, x, yHold)}
                fill="none"
                stroke="var(--ww-text-muted)"
                strokeWidth={2}
                strokeDasharray="5 3"
              />
              <path
                d={stepPath(curveRuns, x, yHold)}
                fill="none"
                stroke="var(--ww-text)"
                strokeWidth={2}
                opacity={0.85}
              />
            </>,
            t("聪明钱持仓"),
          )
        )}
      </div>

      {/* 未平仓量 */}
      <div className="replay-lane">
        <div className="replay-lane__head">
          <span className="replay-lane__name">{t("未平仓量")}</span>
          {oiRuns.length > 0 && (
            <>
              <span className="replay-lane__value mono">
                {oiNow ? usdShort(oiNow.valueUsd) : "—"}
              </span>
              {oiNow && (
                <span className="muted">
                  {t("{d} UTC 的读数", { d: oiNow.day })}
                </span>
              )}
            </>
          )}
        </div>
        {oiRuns.length === 0 ? (
          <div className="replay-lane__empty">
            {t(
              "这段时间没有未平仓量读数：引擎每天只给近期有大额成交的市场读一次",
            )}
            {older(R.oiKeepDays)
              ? ` · ${t("未平仓量只留 {d} 天", { d: R.oiKeepDays })}`
              : ""}
          </div>
        ) : (
          <>
            {frame(
              <>
                {axis(usdShort(oiHi), yOi(oiHi) + 4)}
                {axis(usdShort(oiLo), yOi(oiLo))}
                <path
                  d={stepPath(oiRuns, x, yOi)}
                  fill="none"
                  stroke="var(--ww-text)"
                  strokeWidth={2}
                  opacity={0.75}
                />
              </>,
              t("未平仓量"),
            )}
            {(o.oiNegRisk === true || older(R.oiKeepDays)) && (
              <div className="replay-lane__note">
                {[
                  o.oiNegRisk === true
                    ? t("负风险盘：未平仓量跟着价格动，不能直接读成钱进钱出")
                    : null,
                  older(R.oiKeepDays)
                    ? t("未平仓量只留 {d} 天", { d: R.oiKeepDays })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </>
        )}
      </div>

      <DayTable
        o={o}
        from={t0}
        to={t1}
        curveName={curveName}
        otherName={otherName}
        open={showTable}
        onToggle={() => setShowTable((v) => !v)}
        t={t}
      />
    </div>
  );
}

function DayTable({
  o,
  from,
  to,
  curveName,
  otherName,
  open,
  onToggle,
  t,
}: {
  o: ReplayOverlay;
  from: number;
  to: number;
  curveName: string;
  otherName: string;
  open: boolean;
  onToggle: () => void;
  t: T;
}) {
  const rows = dayRows(o, from, to);
  if (rows.length === 0) return null;
  const side = (s: HoldingSide | null | undefined) =>
    s ? (
      <div>
        {usdShort(s.valueUsd)}
        <div className="ds-hint">
          {t("成本 {c} · {n} 个钱包", {
            c: usdShort(s.costUsd),
            n: s.wallets,
          })}
        </div>
      </div>
    ) : (
      "—"
    );
  return (
    <>
      <div className="replay-lanes__toggle">
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          aria-expanded={open}
          onClick={onToggle}
        >
          {open
            ? t("收起逐日读数")
            : t("逐日读数（{n} 天）", { n: rows.length })}
        </button>
      </div>
      {open && (
        <div
          className="ds-table-wrap"
          style={{
            border: 0,
            borderRadius: 0,
            boxShadow: "none",
            borderTop: "1px solid var(--ww-border)",
          }}
        >
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("日期（UTC）")}</th>
                <th className="is-right">{t("{o} 持仓", { o: curveName })}</th>
                <th className="is-right">{t("{o} 持仓", { o: otherName })}</th>
                <th className="is-right">{t("未平仓量")}</th>
                <th className="is-right">
                  {t("押 {o} 的占比", { o: curveName })}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.day}>
                  <td className="mono" data-label={t("日期（UTC）")}>
                    {r.day}
                  </td>
                  <td
                    className="is-right num mono"
                    data-label={t("{o} 持仓", { o: curveName })}
                  >
                    {side(r.holding?.curve)}
                  </td>
                  <td
                    className="is-right num mono"
                    data-label={t("{o} 持仓", { o: otherName })}
                  >
                    {side(r.holding?.other)}
                  </td>
                  <td className="is-right num mono" data-label={t("未平仓量")}>
                    {r.oi ? usdShort(r.oi.valueUsd) : "—"}
                  </td>
                  <td
                    className="is-right num mono"
                    data-label={t("押 {o} 的占比", { o: curveName })}
                  >
                    {r.tiltMin != null && r.tiltMax != null ? (
                      <div>
                        {pct(r.tiltMin) === pct(r.tiltMax)
                          ? pct(r.tiltMin)
                          : `${pct(r.tiltMin)}–${pct(r.tiltMax)}`}
                        <div className="ds-hint">
                          {t("{n} 次快照", { n: r.tiltN })}
                        </div>
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
