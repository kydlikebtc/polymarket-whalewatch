"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EventTrend } from "../../../lib/eventTrend";
import { ShareBar } from "../../charts/Bars";
import { lastPointIn } from "../../charts/timePanesGeometry";
import { TimePanes, type TimePane } from "../../charts/TimePanes";
import { centsChange, DASH, priceCents } from "../../format";
import { useLang } from "../../i18n";
import { Toned } from "../../markets/marketColumns";
import { InlineLoadError } from "../../ui";
import { trendModel, trendTicks } from "./eventTrendView";

// 事件页顶部的结果走势(图表化 V9,2026-11-13)。数据在 /api/event/[slug]/trend
// (lib/eventTrend.ts):近 7 天每个结果一条线(子市场第一个结果的价格,一小时一个读数),先读本站的
// 行情快照,快照里没有的结果最多按需读 8 次上游。左边(窄屏在上面)是现价的横条和 24 小时变动,
// 也是图例:点一行把那条线挑出来,别的压淡。前 4 条用系列色,其余灰。负风险事件下面多一格全部
// 结果的价格加总,对着 100% 的虚线。图模型在 ./eventTrendView.ts(有测试)。只是展示。

const REFRESH_MS = 5 * 60_000;
/** 价格差不到 0.5¢ 算持平(全站同一个死区)。 */
const FLAT = 0.005;

export function EventTrendSection({
  slug,
  locale,
}: {
  slug: string;
  locale: string;
}) {
  const { t } = useLang();
  const [tr, setTr] = useState<EventTrend | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await fetch(`/api/event/${encodeURIComponent(slug)}/trend`);
      const j = (await res.json()) as EventTrend & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setTr(j);
      setError(null);
    } catch (e) {
      // 留着上一份,只把错误挂出来。
      if (mine === seq.current)
        setError(e instanceof Error ? e.message : String(e));
    }
  }, [slug]);

  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const m = useMemo(
    () => (tr ? trendModel(tr, Math.floor(Date.now() / 1000)) : null),
    [tr],
  );

  // 已经结束的事件、没有一个没结束的子市场:不画这一块。
  if (tr && tr.lines.length === 0) return null;

  const bar = (
    <div className="card-bar section-bar" style={{ gap: "var(--s-2)" }}>
      <span style={{ fontWeight: 600 }}>{t("结果走势")}</span>
      <span className="muted section-bar__note">
        <span className="section-bar__dot">· </span>
        {t("近 7 天，一小时一个读数")}
      </span>
    </div>
  );

  if (!m || !tr) {
    return (
      <section style={{ marginBottom: "var(--s-4)" }}>
        <div className="ds-card" style={{ overflow: "hidden" }}>
          {bar}
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {error ? (
              <InlineLoadError
                error={error}
                center
                onRetry={() => void load()}
              />
            ) : (
              t("加载中…")
            )}
          </div>
        </div>
      </section>
    );
  }

  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const dateText = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
    });
  const tickIdx = trendTicks(m);
  const focused = focus != null && m.lines.some((l) => l.conditionId === focus);
  const sumInfo = tr.sum;

  const panes: TimePane[] = [
    {
      kind: "line",
      h: 220,
      hNarrow: 170,
      label: t("各结果 Yes 的价格"),
      axis: (v) => `${+v.toFixed(1)}¢`,
      // 灰的先画,挑出来的最后画(在最上面)。
      series: [...m.lines]
        .map((l, i) => ({ l, i }))
        .sort(
          (a, b) =>
            Number(a.l.colored) - Number(b.l.colored) ||
            Number(a.l.conditionId === focus) -
              Number(b.l.conditionId === focus) ||
            b.i - a.i,
        )
        .map(({ l }) => ({
          points: l.points,
          color: l.color,
          width: focused && l.conditionId === focus ? 2.5 : l.colored ? 2 : 1.5,
          opacity: focused
            ? l.conditionId === focus
              ? 1
              : 0.25
            : l.colored
              ? 1
              : 0.8,
        })),
    },
    ...(m.sum
      ? [
          {
            kind: "line" as const,
            h: 72,
            hNarrow: 56,
            label: t("价格加总（{n} 个结果）", { n: sumInfo?.covered ?? 0 }),
            axis: (v: number) => `${+v.toFixed(1)}%`,
            series: [{ points: m.sum, color: "var(--ww-text)" }],
            ref: 100,
          },
        ]
      : []),
  ];

  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        {bar}
        <div className="ev-trend">
          <ol className="ev-trend__list" aria-label={t("各结果的现价")}>
            {m.lines.map((l) => {
              const on = focus === l.conditionId;
              return (
                <li key={l.conditionId}>
                  <button
                    type="button"
                    className="ev-trend__row"
                    aria-pressed={on}
                    data-dim={focused && !on ? "1" : undefined}
                    onClick={() => setFocus(on ? null : l.conditionId)}
                    title={
                      l.source === "none"
                        ? t("这个结果近 7 天没有走势读数")
                        : t("点一下把这条线挑出来，再点一下还原")
                    }
                  >
                    <span
                      className="ev-trend__sw"
                      style={{ background: l.color }}
                      aria-hidden
                    />
                    <span className="ev-trend__name">{l.label}</span>
                    <span className="ev-trend__bar">
                      <ShareBar value={l.price} />
                    </span>
                    <span className="ev-trend__price">
                      {priceCents(l.price)}
                    </span>
                    <span className="ev-trend__chg">
                      {l.dayChange == null ? (
                        DASH
                      ) : (
                        <Toned
                          value={l.dayChange}
                          dead={FLAT}
                          text={centsChange(l.dayChange)}
                        />
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="ev-trend__chart lag-chart">
            {m.any ? (
              <TimePanes
                from={tr.from}
                to={tr.to}
                slots={m.slots}
                panes={panes}
                padL={52}
                tipInside
                ariaLabel={t(
                  "近 7 天各结果 Yes 的价格，一小时一个读数{sum}。用左右方向键逐小时查看。",
                  { sum: m.sum ? t("，下面一格是价格加总") : "" },
                )}
                ticks={tickIdx ?? undefined}
                tickSteps={[6, 12, 24]}
                tickLabel={(i) => dateText(m.slots[i].t0)}
                tip={(i) => {
                  const s = m.slots[i];
                  const sumPt = m.sum ? lastPointIn(m.sum, s.t0, s.t1) : null;
                  return (
                    <>
                      <div className="lag-tip__value">
                        {`${dateText(s.t0)} ${hourText(s.t0)}–${hourText(s.t1)}`}
                        {s.partial ? ` ${t("（还没走完）")}` : ""}
                      </div>
                      {m.lines.map((l) => {
                        const p = lastPointIn(l.points, s.t0, s.t1);
                        return (
                          <div className="tp-tip__row" key={l.conditionId}>
                            <span className="ev-trend__tipname">
                              <span
                                className="ev-trend__sw"
                                style={{ background: l.color }}
                                aria-hidden
                              />
                              {l.label}
                            </span>
                            <b>{p ? `${+p.v.toFixed(1)}¢` : DASH}</b>
                          </div>
                        );
                      })}
                      {m.sum ? (
                        <div className="tp-tip__row">
                          {t("价格加总")}
                          <b>{sumPt ? `${+sumPt.v.toFixed(1)}%` : DASH}</b>
                        </div>
                      ) : null}
                    </>
                  );
                }}
              />
            ) : (
              <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
                {t("这些结果近 7 天没有走势读数。")}
              </div>
            )}
          </div>
        </div>
        <div className="note-strip">
          <div>
            {t(
              "每条线是一个结果 Yes 的价格，一小时一个读数（那一小时的收盘）：进过本站行情快照（成交最大的 1,000 个市场）的读本站的快照，其余的按现价从高到低最多读 {n} 个上游，一个市场读一次。",
              { n: tr.rules.upstream },
            )}
            {tr.folded > 0
              ? ` ${t("另有 {n} 个结果没有画线。", { n: tr.folded })}`
              : ""}
          </div>
          {sumInfo ? (
            <div>
              {sumInfo.dropped
                ? t(
                    "价格加总没画：有 {n} 个结果没有读数，它们现在的价格合计 {p}，差得太多。",
                    {
                      n: sumInfo.legs - sumInfo.covered,
                      p: `${+(sumInfo.uncoveredPrice * 100).toFixed(1)}%`,
                    },
                  )
                : t(
                    "价格加总是全部结果 Yes 价格之和，负风险事件至多一个结果是 Yes，所以应该在 100% 附近；偏得多就去尾盘年化页看加总偏离。哪个小时少了一个结果的读数就断开。",
                  )}
              {!sumInfo.dropped && sumInfo.covered < sumInfo.legs
                ? ` ${t("有 {n} 个结果没有读数（现价合计 {p}），没算进去。", {
                    n: sumInfo.legs - sumInfo.covered,
                    p: `${+(sumInfo.uncoveredPrice * 100).toFixed(1)}%`,
                  })}`
                : ""}
            </div>
          ) : null}
          {tr.upstream.failed > 0 ? (
            <div style={{ color: "var(--ww-warn)" }}>
              {t("有 {n} 个结果的上游价格这次没取到，过几分钟再试。", {
                n: tr.upstream.failed,
              })}
            </div>
          ) : null}
          <div>{t("只是展示，不进信号与战绩。")}</div>
        </div>
      </div>
    </section>
  );
}
