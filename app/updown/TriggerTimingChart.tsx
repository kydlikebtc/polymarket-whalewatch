"use client";

import type { TimingBucket } from "../../lib/updown/stats";
import { useLang } from "../i18n";
import { fmtClock, fmtPct, fmtSignedUsd } from "./format";
import { timingAxisLabels } from "./strategyRows";

type SegmentKey = "loserStopped" | "winnerStopped" | "bothStopped";

/**
 * 止损时点分布:每桶一根堆叠柱(纯 SVG,尺寸 / 字号沿用 CurveChart 的约定)。三段配色与详情弹窗
 * 「结局分布」同一套 —— 打在输方绿(赚钱的一边)、打在赢方红(反转)、两边都触发浅红 —— 同一个弹窗里
 * 同一种结局只有一种颜色。柱顶写「轮数 · 反转率」,悬停整格看三段计数与净盈亏。
 */
export function TriggerTimingChart({
  buckets,
}: {
  buckets: TimingBucket[] | null;
}) {
  const { t } = useLang();
  const total = (buckets ?? []).reduce((a, b) => a + b.n, 0);
  if (buckets == null || total === 0)
    return <div className="ds-empty">{t("暂无已触发的轮")}</div>;
  const segments: { key: SegmentKey; label: string; color: string }[] = [
    { key: "loserStopped", label: t("止损打在输方"), color: "var(--ww-up)" },
    { key: "winnerStopped", label: t("打在赢方"), color: "var(--ww-down)" },
    {
      key: "bothStopped",
      label: t("两边都触发"),
      color: "var(--ww-down-border)",
    },
  ];
  const W = 720;
  const H = 220;
  const padT = 22; // 最高那根柱顶上的「n · 反转率」要留出一行
  const padB = 28;
  const padR = 12;
  const FONT = 11;
  const maxN = Math.max(...buckets.map((b) => b.n));
  // 纵轴只写 0 与最大轮数,左边距按数字位数估(11px 字一位约 7px)。
  const padL = String(maxN).length * 7 + 12;
  const plotH = H - padT - padB;
  const slot = (W - padL - padR) / buckets.length;
  const barW = Math.min(44, slot * 0.68);
  const sy = (n: number) => padT + plotH - (n / maxN) * plotH;
  const labels = timingAxisLabels(buckets);
  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={t("止损时点分布（按窗口内秒数）")}
        style={{ display: "block" }}
      >
        <line
          x1={padL}
          x2={W - padR}
          y1={sy(0)}
          y2={sy(0)}
          stroke="var(--ww-gridline, #e5e7eb)"
        />
        <line
          x1={padL}
          x2={W - padR}
          y1={sy(maxN)}
          y2={sy(maxN)}
          stroke="var(--ww-gridline, #e5e7eb)"
          strokeDasharray="2 3"
        />
        {[0, maxN].map((v) => (
          <text
            key={v}
            x={padL - 4}
            y={sy(v) + 4}
            textAnchor="end"
            fontSize={FONT}
            fill="currentColor"
            className="muted"
          >
            {v}
          </text>
        ))}
        {buckets.map((b, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          const values = segments.map((s) => b[s.key]);
          // 自下而上堆:每段的底 = 前面各段之和。
          const starts = values.map((_, k) =>
            values.slice(0, k).reduce((a, v) => a + v, 0),
          );
          const tip = t(
            "{range} · {n} 轮：打在输方 {loser} · 打在赢方 {winner} · 两边都触发 {both} · 反转率 {rate} · 净盈亏 {pnl}",
            {
              range: `${fmtClock(b.from)}–${fmtClock(b.to)}`,
              n: b.n,
              loser: b.loserStopped,
              winner: b.winnerStopped,
              both: b.bothStopped,
              rate: fmtPct(b.reversalRate),
              pnl: fmtSignedUsd(b.pnlNet),
            },
          );
          return (
            <g key={b.from}>
              <title>{tip}</title>
              {/* 整格透明热区:矮柱上方的空白处悬停也出说明。 */}
              <rect
                x={padL + i * slot}
                y={padT}
                width={slot}
                height={plotH}
                fill="transparent"
              />
              {segments.map((s, k) =>
                values[k] > 0 ? (
                  <rect
                    key={s.key}
                    x={x}
                    y={sy(starts[k] + values[k])}
                    width={barW}
                    height={sy(starts[k]) - sy(starts[k] + values[k])}
                    fill={s.color}
                  />
                ) : null,
              )}
              {b.n > 0 ? (
                <text
                  x={x + barW / 2}
                  y={sy(b.n) - 5}
                  textAnchor="middle"
                  fontSize={FONT}
                  fill="currentColor"
                  className="muted"
                >
                  {`${b.n} · ${fmtPct(b.reversalRate)}`}
                </text>
              ) : null}
            </g>
          );
        })}
        {labels.map((label, i) => (
          <text
            key={label}
            x={padL + i * slot}
            y={H - 8}
            textAnchor={
              i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"
            }
            fontSize={FONT}
            fill="currentColor"
            className="muted"
          >
            {label}
          </text>
        ))}
      </svg>
      <div className="filter-row" style={{ marginTop: "var(--s-2)" }}>
        {segments.map((s) => (
          <span
            key={s.key}
            className="ds-hint"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <span
              aria-hidden
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: s.color,
              }}
            />
            {s.label}
          </span>
        ))}
      </div>
      <p className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
        {t(
          "横轴为首个止损触发在窗口内的时刻（分:秒）；柱顶为轮数 · 反转率；共 {n} 轮。",
          { n: total },
        )}
      </p>
    </div>
  );
}
