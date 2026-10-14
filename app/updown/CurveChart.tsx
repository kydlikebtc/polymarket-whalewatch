"use client";

import {
  computeTimeTicks,
  estimateAxisLabelWidth,
  formatAxisUsd,
  smoothCurvePath,
  strokeFor,
} from "../../lib/followCardView";
import { useLang } from "../i18n";

/**
 * 按日累计净值,多条曲线共用坐标系;绘图数学复用策略中心的纯函数,不改那页。
 * 只有一条曲线时(详情弹窗只画本策略)不出图例:弹窗标题已写明是哪一条。
 */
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
  const tLo = Math.min(...all.map((p) => p.ts));
  const tHi = Math.max(...all.map((p) => p.ts));
  // 只有一个日点(上线首个 UTC 日必然如此)时时间域左右各扩一天:孤点落在图中间,
  // 刻度也不会挤在 y 轴标签上。扩过之后 tMax > tMin 恒成立,sx 不再需要退化分支。
  const tMin = tHi === tLo ? tLo - 86_400 : tLo;
  const tMax = tHi === tLo ? tHi + 86_400 : tHi;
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
    padL + ((ts - tMin) / (tMax - tMin)) * (W - padL - padR);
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
        {/* 每个日点一个小圆点:smoothCurvePath 单点只返回 M,光画路径时单日序列完全看不见。 */}
        {series.flatMap((s) =>
          s.pts.map((p) => (
            <circle
              key={`${s.k}-${p.ts}`}
              cx={sx(p.ts)}
              cy={sy(p.cum)}
              r={2.5}
              fill={s.stroke.color}
            />
          )),
        )}
      </svg>
      {series.length > 1 && (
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
      )}
    </div>
  );
}
