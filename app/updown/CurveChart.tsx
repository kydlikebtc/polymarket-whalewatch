"use client";

import {
  computeTimeTicks,
  estimateAxisLabelWidth,
  formatAxisUsd,
  smoothCurvePath,
  strokeFor,
} from "../../lib/followCardView";
import { useLang } from "../i18n";

/** 按日累计净值,多条曲线共用坐标系;绘图数学复用策略中心的纯函数,不改那页。 */
export function CurveChart({
  curves,
  keys,
  labels,
}: {
  curves: Record<string, { day: string; cum: number }[]>;
  keys: string[];
  labels: Record<string, string>;
}) {
  const { t } = useLang();
  const W = 720;
  const H = 220;
  const padT = 12;
  const padB = 28;
  const padR = 12;
  const FONT = 11;
  const series = keys
    .map((k, i) => ({
      k,
      stroke: strokeFor(i),
      pts: (curves[k] ?? []).map((p) => ({
        ts: Math.floor(Date.parse(`${p.day}T00:00:00Z`) / 1000),
        cum: p.cum,
      })),
    }))
    .filter((s) => s.pts.length > 0);
  if (series.length === 0)
    return <div className="ds-empty">{t("暂无已结算数据")}</div>;
  const all = series.flatMap((s) => s.pts);
  const tMin = Math.min(...all.map((p) => p.ts));
  const tMax = Math.max(...all.map((p) => p.ts));
  const vMin = Math.min(0, ...all.map((p) => p.cum));
  const vMax = Math.max(0, ...all.map((p) => p.cum));
  const padL =
    Math.ceil(
      Math.max(
        estimateAxisLabelWidth(vMin, FONT),
        estimateAxisLabelWidth(vMax, FONT),
      ),
    ) + 8;
  const sx = (ts: number) =>
    tMax === tMin
      ? padL
      : padL + ((ts - tMin) / (tMax - tMin)) * (W - padL - padR);
  const sy = (v: number) =>
    vMax === vMin
      ? H / 2
      : padT + ((vMax - v) / (vMax - vMin)) * (H - padT - padB);
  const ticks = computeTimeTicks(tMin, tMax);
  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={t("净值曲线（按日累计）")}
        style={{ display: "block" }}
      >
        <line
          x1={padL}
          x2={W - padR}
          y1={sy(0)}
          y2={sy(0)}
          stroke="var(--ww-gridline, #e5e7eb)"
        />
        <text
          x={padL - 4}
          y={sy(vMax) + 4}
          textAnchor="end"
          fontSize={FONT}
          fill="currentColor"
          className="muted"
        >
          {formatAxisUsd(vMax)}
        </text>
        <text
          x={padL - 4}
          y={sy(vMin) + 4}
          textAnchor="end"
          fontSize={FONT}
          fill="currentColor"
          className="muted"
        >
          {formatAxisUsd(vMin)}
        </text>
        {ticks.map((tk) => (
          <text
            key={tk.ts}
            x={sx(tk.ts)}
            y={H - 8}
            textAnchor={tk.anchor}
            fontSize={FONT}
            fill="currentColor"
            className="muted"
          >
            {tk.label}
          </text>
        ))}
        {series.map((s) => (
          <path
            key={s.k}
            d={smoothCurvePath(s.pts, sx, sy)}
            fill="none"
            stroke={s.stroke.color}
            strokeDasharray={s.stroke.dash}
            strokeWidth={1.6}
          />
        ))}
      </svg>
      <div className="filter-row" style={{ marginTop: "var(--s-2)" }}>
        {series.map((s) => (
          <span
            key={s.k}
            className="ds-hint"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <svg width="18" height="6" aria-hidden>
              <line
                x1="0"
                x2="18"
                y1="3"
                y2="3"
                stroke={s.stroke.color}
                strokeWidth="2"
                strokeDasharray={s.stroke.dash}
              />
            </svg>
            {labels[s.k] ?? s.k}
          </span>
        ))}
      </div>
    </div>
  );
}
