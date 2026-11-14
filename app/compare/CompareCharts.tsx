"use client";

import { useMemo } from "react";
import { bothTwoSided, type CompareRow } from "../../lib/compareRules";
import { Dumbbell, type DumbbellListRow } from "../charts/Bars";
import { ChartLegend } from "../charts/ChartLegend";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { centsChange, count, priceCents } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import {
  DUMBBELL_ROWS,
  gapHistogram,
  HIST_EDGE_CENTS,
  widestPairs,
  type GapBin,
} from "./compareCharts";
import { sideLabel } from "./compareView";

// /compare 顶上的两张图(图表化 V16,2026-11-14),在指标卡和表之间,跟着下面那张表的筛选走
// (价差档、两边都有挂单、品类、自选)。左边哑铃图:价差最大的 15 对,Polymarket 和 Kalshi
// 各一个点(身份色 1、2),轴固定 0–100¢;右边价差分布:每 1¢ 一格数结果对,灰柱。
// 读数在 ./compareCharts.ts(有测试)。只是展示。

const cents = (v: number) => `${Math.round(v * 100)}¢`;

export function CompareCharts({ rows }: { rows: readonly CompareRow[] }) {
  const { t } = useLang();
  const wide = useMemo(() => widestPairs(rows), [rows]);
  const hist = useMemo(() => gapHistogram(rows), [rows]);
  if (hist.priced === 0) return null;

  const dbRows: DumbbellListRow[] = wide.map((r) => {
    const ref = !bothTwoSided(r);
    return {
      key: `${r.conditionId}|${r.side}`,
      label: `${r.eventTitle} · ${sideLabel(r)}`,
      a: r.pmPrice,
      b: r.kalshiPrice,
      text: (
        <span className={ref ? "muted" : undefined}>
          {centsChange(r.gap)}
          {ref ? "*" : ""}
        </span>
      ),
      title: t("Polymarket {pm} · Kalshi {k} · 价差 {g}{ref}", {
        pm: priceCents(r.pmPrice),
        k: priceCents(r.kalshiPrice),
        g: centsChange(r.gap),
        ref: ref ? t("（有一边是参考价）") : "",
      }),
      href: `/market/${r.conditionId}`,
    };
  });
  const anyRef = wide.some((r) => !bothTwoSided(r));

  const E = HIST_EDGE_CENTS;
  const binText = (b: GapBin): string =>
    b.lo === -Infinity
      ? t("Kalshi 低 {c}¢ 以上", { c: E })
      : b.hi === Infinity
        ? t("Kalshi 高 {c}¢ 以上", { c: E })
        : b.lo === 0
          ? t("持平，或 Kalshi 高不到 1¢")
          : b.hi === 0
            ? t("Kalshi 低不到 1¢")
            : b.lo > 0
              ? t("Kalshi 高 {a}–{b}¢", { a: b.lo, b: b.hi })
              : t("Kalshi 低 {a}–{b}¢", { a: -b.hi, b: -b.lo });
  const tickText = (b: GapBin): string =>
    b.lo === -Infinity
      ? `<−${E}¢`
      : b.hi === Infinity
        ? `≥+${E}¢`
        : b.lo === 0
          ? "0"
          : b.lo > 0
            ? `+${b.lo}¢`
            : `−${-b.lo}¢`;
  const slots = hist.bins.map((_, i) => ({ t0: i, t1: i + 1 }));
  const panes: TimePane[] = [
    {
      kind: "bars",
      h: 280,
      hNarrow: 180,
      values: hist.bins.map((b) => b.n),
      // 数的是对数:对数少的时候刻度会走 2.5 一格,半对不写字。
      axis: (v) => (Number.isInteger(v) ? count(v) : ""),
    },
  ];
  // 两头、±5¢、0 写字。
  const histTicks = [0, E - 4, E + 1, E + 6, 2 * E + 1];

  return (
    <div className="cmp-charts">
      <Panel
        actions
        title={t("价差最大的 {n} 对", { n: DUMBBELL_ROWS })}
        className="cmp-charts__db"
        caveat={
          <>
            <p>
              {t(
                "下面那张表筛完以后两边都有价的结果对里，价差（绝对值）最大的 {n} 对，一样大的按事件成交排。一行一对：蓝点是 Polymarket 这一边的中间价，橙点是 Kalshi 的，连线越长差得越多；右边是 Kalshi − Polymarket。",
                { n: DUMBBELL_ROWS },
              )}
            </p>
            <p>
              {t(
                "差得最大的多半不是机会，而是两边说的不是同一件事（截止时间、结算口径、「至少」还是「恰好」），先去两边核对规则。带 * 的有一边没有买一或卖一，用的是参考价。点事件名打开 Polymarket 的市场卡。",
              )}
            </p>
          </>
        }
        note={
          anyRef ? (
            <div>
              {t("* 有一边是参考价（没有买一或卖一），差出来的不一定能成交。")}
            </div>
          ) : undefined
        }
      >
        <ChartLegend
          items={[
            { label: "Polymarket", color: "var(--ww-series-1)", shape: "dot" },
            { label: "Kalshi", color: "var(--ww-series-2)", shape: "dot" },
          ]}
          note={t("右边是 Kalshi − Polymarket")}
        />
        {dbRows.length > 0 ? (
          <Dumbbell
            rows={dbRows}
            ariaLabel={t(
              "价差最大的结果对：每行两个点，Polymarket 和 Kalshi 的中间价",
            )}
            fmt={cents}
            min={0}
            max={1}
          />
        ) : (
          <PanelEmpty>{t("没有两边都有价的结果对。")}</PanelEmpty>
        )}
      </Panel>
      <Panel
        actions
        title={t("价差分布")}
        className="cmp-charts__hist"
        caveat={
          <p>
            {t(
              "同一批两边都有价的结果对，按 Kalshi − Polymarket 每 1¢ 一格数有几对，差超过 {e}¢ 的两头各并成一格。柱子挤在 0 附近说明两边大体一致；偏向一边说明那一边整体更贵。价差走势要另存一张表，这一版没有。",
              { e: E },
            )}
          </p>
        }
        note={<div>{t("{n} 对两边都有价", { n: count(hist.priced) })}</div>}
      >
        <TimePanes
          from={0}
          to={hist.bins.length}
          slots={slots}
          panes={panes}
          padL={36}
          tipInside
          ticks={histTicks}
          tickLabel={(i) => tickText(hist.bins[i])}
          ariaLabel={t(
            "价差分布：按 Kalshi − Polymarket 每 1¢ 一格数结果对。用左右方向键逐格查看。",
          )}
          tip={(i) => {
            const b = hist.bins[i];
            return (
              <>
                <div className="lag-tip__value">{binText(b)}</div>
                <div className="tp-tip__row">
                  {t("结果对")}
                  <b>
                    {count(b.n)} · {`${Math.round((b.n / hist.priced) * 100)}%`}
                  </b>
                </div>
              </>
            );
          }}
        />
      </Panel>
    </div>
  );
}
