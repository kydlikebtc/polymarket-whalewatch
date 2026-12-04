"use client";

import { useMemo, useState } from "react";
import type { FlowBasis } from "../../lib/flowBasisRules";
import type { FlowBoard } from "../../lib/flowBoard";
import { FLOW_LAYER_FLOOR_USD } from "../../lib/flowRules";
import { lastPointIn } from "../charts/timePanesGeometry";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { count, signedUsdShort, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { usdPlain } from "../markets/marketColumns";
import { browserDays } from "../oi/oiView";
import { flowBasisLabel } from "../orderRowView";
import { Segmented } from "../ui";
import {
  cumulativeNet,
  dayStartTicks,
  defaultFlowRange,
  FLOW_LAYERS,
  flowChartModel,
  flowChartRanges,
  flowChartSummary,
  isPartial,
  shareOf,
  sharePct,
  type FlowChartPeriod,
  type FlowChartRange,
  type FlowLayer,
} from "./flowView";

// 资金流向页的全站买卖走势(G14,Coinglass「主动买卖量」的对应物):买入朝上、卖出朝下的
// 对开柱,一根是一小时或一天。两个切换是这一块自己的状态,不进地址栏:看哪一层(大单 /
// 聪明钱 / 新钱包)、看多久(近 24 小时 / 近 7 天 / 近 30 天,记录满 30 天以后多一档「全部」)。
// 都只画读全了的整点小时,最右边一根到最近一个读全的整点小时为止;按天的柱按这台设备的
// 时区分日子(「全部」按 UTC 日),图下写着是哪个时区。
//
// 柱下面一格是这一段的累计净买入(图表化 V18,2026-11-13;Coinglass「主动买卖」下面那条累计
// 线):从区间的第一根起一路加买入减卖出,对着 0 的虚线,看的是这一段钱整体往哪边走、在哪儿
// 拐的头。两格共用一条竖条(TimePanes 的 updown 格加一条线)。
//
// 页面切到按合单(拆单聚合 S24,P22)时,大单那一层画按合单的读数(board.order 的走势,格子
// 和按单笔的对齐):合计不小于最小金额的合单,整张记在首笔所在的小时;本站开始按合单分以前的
// 格子算「还没开始记」。聪明钱、新钱包两层不分口径。

type T = (zh: string, params?: Record<string, string | number>) => string;

function rangeLabel(r: FlowChartRange, t: T): string {
  if (r === "1d") return t("近 24 小时");
  if (r === "7d") return t("近 7 天");
  if (r === "30d") return t("近 30 天");
  return t("全部");
}

function layerLabel(l: FlowLayer, t: T): string {
  if (l === "smart") return t("聪明钱");
  if (l === "fresh") return t("新钱包");
  return t("大单");
}

/** 买卖差在一句话里怎么说:不写成「净买入 −$3K」。 */
function balanceText(buy: number, sell: number, t: T): string {
  const d = Math.round(buy - sell);
  if (d > 0) return t("买入比卖出多 {v}", { v: usdShort(d) });
  if (d < 0) return t("卖出比买入多 {v}", { v: usdShort(-d) });
  return t("买卖持平");
}

export function FlowChart({
  board,
  basis = "fill",
  locale,
}: {
  board: FlowBoard;
  /** 大单那一层按单笔还是按合单(页面的切换)。 */
  basis?: FlowBasis;
  locale: string;
}) {
  const { t } = useLang();
  const [layer, setLayer] = useState<FlowLayer>("whale");
  const ranges = flowChartRanges(board.since, board.end);
  // 没点过就跟着默认走(记录满 3 天以后从近 24 小时换成近 7 天);点过就是点的那一档。
  const [picked, setPicked] = useState<FlowChartRange | null>(null);
  const fallback = defaultFlowRange(board.since, board.end);
  const range = picked != null && ranges.includes(picked) ? picked : fallback;
  // 按合单只换大单那一层;带 basis 的那一份还没回来时先空着,不拿按单笔的数冒充。
  const byOrder = basis === "order" && layer === "whale";
  const order = board.order ?? null;
  const orderPending = byOrder && order == null;
  const model = useMemo(() => {
    if (!byOrder) return flowChartModel(board, layer, range, browserDays);
    if (!order) return null;
    const src = {
      end: board.end,
      since: order.since,
      hourly:
        board.hourly && order.hourly
          ? { ...board.hourly, ...order.hourly }
          : null,
      daily:
        board.daily && order.daily ? { ...board.daily, ...order.daily } : null,
    };
    return flowChartModel(src, layer, range, browserDays);
  }, [board, byOrder, order, layer, range]);
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);

  const thisYear = new Date(board.nowSec * 1000).getFullYear();
  const dateText = (sec: number, utc = false): string => {
    const d = new Date(sec * 1000);
    const year = utc ? d.getUTCFullYear() : d.getFullYear();
    return d.toLocaleDateString(locale, {
      ...(year !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      weekday: "short",
      ...(utc ? { timeZone: "UTC" } : {}),
    });
  };
  const shortDate = (sec: number, utc = false): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      ...(utc ? { timeZone: "UTC" } : {}),
    });
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const floor = usdPlain(
    layer === "whale" ? board.minUsd : FLOW_LAYER_FLOOR_USD,
  );
  const title =
    layer === "smart"
      ? t("聪明钱的主动买卖（单笔 ≥ {usd}）", { usd: floor })
      : layer === "fresh"
        ? t("新钱包的主动买卖（单笔 ≥ {usd}）", { usd: floor })
        : byOrder
          ? t("大单合单的主动买卖（合单合计 ≥ {usd}）", { usd: floor })
          : t("大单的主动买卖（单笔 ≥ {usd}）", { usd: floor });
  const countText = (n: number | null): string =>
    byOrder ? t("{n} 张合单", { n: count(n) }) : t("{n} 笔", { n: count(n) });

  const caveat = (
    <>
      <p>
        {t(
          "全站所有市场（连不在快照字典里的小市场和短周期涨跌盘）的大单成交，本站每 5 分钟读一次、按小时存下来。买入、卖出是吃单一方做了什么：主动买入是有人吃掉卖单开仓或加仓，主动卖出是在平仓或减仓。",
        )}
      </p>
      <p>
        {t(
          "大单那一层跟着顶上筛选条的最小金额走；聪明钱、新钱包两层一直按单笔 ≥ {usd} 算。三层是叠着的：聪明钱、新钱包的成交也在大单里，不能相加。",
          { usd: usdPlain(FLOW_LAYER_FLOOR_USD) },
        )}
      </p>
      <p>
        {t(
          "指标条上面可以换成按合单：大单那一层换成同一钱包、同一结果、同一方向的几笔并成的合单，合计不小于最小金额的才算，整张记在第一笔所在的小时，柱下的数是张数。本站开始按合单分以前的小时这一层空着；聪明钱、新钱包两层不分口径。",
        )}
      </p>
      <p>
        {t(
          "下面一格是这一段的累计净买入：从左边第一根起，每根的买入减卖出一路加上去，在 0 上面是这一段买得比卖得多。没读全的小时不在柱里，也不算进累计，线在那儿断开。",
        )}
      </p>
      <p>
        {t(
          "只画读全了的整点小时，最右边一根到上一个读全的整点为止。「近 24 小时」「近 7 天」一小时一根，「近 30 天」一天一根，按这台设备的时区分日子；「全部」按 UTC 日。没读全的小时不画；有几个小时没读全的那一天，和还没过完的最后一天，画浅一点（数是下限）。",
        )}
      </p>
    </>
  );

  const tools = (
    <div className="fl-chart__tools">
      <Segmented<FlowLayer>
        ariaLabel={t("看哪一层")}
        options={FLOW_LAYERS.map((l) => ({
          label: layerLabel(l, t),
          value: l,
        }))}
        value={layer}
        onChange={setLayer}
      />
      <Segmented<FlowChartRange>
        ariaLabel={t("看多久")}
        options={ranges.map((r) => ({ label: rangeLabel(r, t), value: r }))}
        value={range}
        onChange={setPicked}
      />
    </div>
  );

  if (!model) {
    return (
      <section className="fl-chart" aria-label={t("全站买卖走势")}>
        <div className="fl-chart__bar">
          <h2 className="fl-chart__title">{t("全站买卖走势")}</h2>
          {tools}
        </div>
        <Panel title={title} caveat={caveat}>
          <PanelEmpty>
            {orderPending
              ? t("加载中…")
              : t(
                  "还没有读全的整点小时。引擎每 5 分钟读一次大单成交，整点过后的下一轮读全上一小时，这里就有柱了。",
                )}
          </PanelEmpty>
        </Panel>
      </section>
    );
  }

  const s = flowChartSummary(model);
  const unit = model.unit;
  const hasBars = model.periods.some((p) => p.buy != null);
  const anyPartial = model.periods.some(isPartial);
  const since = byOrder ? (order?.since ?? null) : board.since;
  const sinceNote =
    since != null && since > model.from
      ? byOrder
        ? t(
            "本站从 {date} 起按合单分，更早的小时这一层空着（按单笔的读数还在）。",
            { date: `${shortDate(since)} ${hourText(since)}` },
          )
        : t("本站从 {date} 起记录，更早的成交没有存。", {
            date: `${shortDate(since)} ${hourText(since)}`,
          })
      : null;
  const tzNote =
    unit === "day" && tz ? t("按这台设备的时区（{tz}）分日子。", { tz }) : null;
  const legend = anyPartial
    ? t(
        "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全，或者还没过完。",
      )
    : t("绿柱往上是主动买入，红柱往下是主动卖出。");

  const head = (p: FlowChartPeriod): string => {
    const h =
      unit === "hour"
        ? `${shortDate(p.t0)} ${hourText(p.t0)}–${hourText(p.t1)}`
        : dateText(p.t0, unit === "utcDay") + (unit === "utcDay" ? " UTC" : "");
    return p.open && board.end != null
      ? t("{head}（到 {time}）", { head: h, time: hourText(board.end) })
      : h;
  };

  const ticks = range === "7d" ? dayStartTicks(model, browserDays) : undefined;
  const slots = model.periods.map((p) => ({
    t0: p.t0,
    t1: p.t1,
    partial: isPartial(p),
    // 本站开始记录以前的段不垫灰底:那时候还没有这张表,不是没读到。
    missing: p.buy == null && !(p.span === 0 && p.before > 0),
  }));
  const cumPts = cumulativeNet(model.periods);
  const panes: TimePane[] = [
    {
      kind: "updown",
      h: 168,
      hNarrow: 130,
      label: t("主动买入（往上）· 主动卖出（往下）"),
      axis: (v) => usdShort(Math.abs(v)),
      up: model.periods.map((p) => p.buy),
      down: model.periods.map((p) => p.sell),
    },
    {
      kind: "line",
      h: 84,
      hNarrow: 64,
      label: t("这一段累计净买入"),
      axis: (v) => signedUsdShort(v),
      ref: 0,
      series: [{ points: cumPts, color: "var(--ww-text)" }],
    },
  ];

  return (
    <section className="fl-chart" aria-label={t("全站买卖走势")}>
      <div className="fl-chart__bar">
        <h2 className="fl-chart__title">{t("全站买卖走势")}</h2>
        {tools}
      </div>
      <Panel
        actions
        title={title}
        caveat={caveat}
        note={
          hasBars ? (
            <>
              <div>{legend}</div>
              {byOrder && order ? (
                <div>{flowBasisLabel(order.rule.gapSec, t)}</div>
              ) : null}
              {sinceNote ? <div>{sinceNote}</div> : null}
              {tzNote ? <div>{tzNote}</div> : null}
            </>
          ) : undefined
        }
      >
        {!hasBars ? (
          <PanelEmpty>{t("这一段本站没有读全的小时。")}</PanelEmpty>
        ) : (
          <>
            <div className="lag-summary">
              <span>
                {t("这一段")}{" "}
                <b>
                  {t("买入 {b}，卖出 {s}", {
                    b: usdShort(s.buy),
                    s: usdShort(s.sell),
                  })}
                </b>{" "}
                {byOrder
                  ? t("（买入占 {p}，{n} 张）", {
                      p: sharePct(shareOf(s.buy, s.sell)),
                      n: count(s.fills),
                    })
                  : t("（买入占 {p}，{n} 笔）", {
                      p: sharePct(shareOf(s.buy, s.sell)),
                      n: count(s.fills),
                    })}
              </span>
              <span>{balanceText(s.buy, s.sell, t)}</span>
              {s.up + s.down > 0 ? (
                <span>
                  {unit === "hour"
                    ? t("买多于卖 {up} 小时、卖多于买 {down} 小时", {
                        up: s.up,
                        down: s.down,
                      })
                    : t("买多于卖 {up} 天、卖多于买 {down} 天", {
                        up: s.up,
                        down: s.down,
                      })}
                </span>
              ) : null}
              {s.read < s.span ? (
                <span>
                  {t("有 {m} 个小时没读全，数是下限", { m: s.span - s.read })}
                </span>
              ) : null}
            </div>
            <TimePanes
              from={model.from}
              to={model.to}
              slots={slots}
              panes={panes}
              padL={58}
              tipInside
              ariaLabel={t(
                "{title}，{range}：买入 {b}，卖出 {s}。下面一格是这一段的累计净买入。用左右方向键逐段查看。",
                {
                  title,
                  range: rangeLabel(model.range, t),
                  b: usdShort(s.buy),
                  s: usdShort(s.sell),
                },
              )}
              tickSteps={
                unit === "hour" ? [1, 2, 3, 6, 12] : [1, 2, 3, 5, 7, 14, 30]
              }
              ticks={ticks}
              tickLabel={(i) => {
                const p = model.periods[i];
                if (unit !== "hour") return shortDate(p.t0, unit === "utcDay");
                // 近 7 天:写的是 0 点所在那一小时,标它是哪一天。
                return range === "7d"
                  ? shortDate(browserDays.start(p.t1 - 1))
                  : hourText(p.t0);
              }}
              tip={(i) => {
                const p = model.periods[i];
                const cum = lastPointIn(cumPts, p.t0, p.t1);
                return (
                  <>
                    <div className="lag-tip__value">{head(p)}</div>
                    {p.buy == null || p.sell == null ? (
                      <div className="ds-hint">
                        {p.span === 0 && p.before > 0
                          ? byOrder
                            ? t("本站这时候还没按合单分")
                            : t("本站这时候还没开始记录")
                          : unit === "hour"
                            ? t("这一小时没读全，不知道")
                            : t("这一天的小时都没读全，不知道")}
                      </div>
                    ) : (
                      <>
                        <div className="lag-tip__value">
                          {t("买入 {b} · 卖出 {s}", {
                            b: usdShort(p.buy),
                            s: usdShort(p.sell),
                          })}
                        </div>
                        <div className="ds-hint">
                          {balanceText(p.buy, p.sell, t)}
                        </div>
                        <div className="ds-hint">
                          {t("买入占 {p}", {
                            p: sharePct(shareOf(p.buy, p.sell)),
                          })}
                          {" · "}
                          {countText(p.fills)}
                        </div>
                        {cum ? (
                          <div className="ds-hint">
                            {t("这一段累计 {v}", {
                              v: signedUsdShort(cum.v),
                            })}
                          </div>
                        ) : null}
                        {p.read < p.span ? (
                          <div className="ds-hint">
                            {t("读全了 {r} / {n} 个小时，数是下限", {
                              r: p.read,
                              n: p.span,
                            })}
                          </div>
                        ) : null}
                        {p.before > 0 && since != null ? (
                          <div className="ds-hint">
                            {byOrder
                              ? t("本站 {time} 才开始按合单分", {
                                  time: `${shortDate(since)} ${hourText(since)}`,
                                })
                              : t("本站 {time} 才开始记录", {
                                  time: `${shortDate(since)} ${hourText(since)}`,
                                })}
                          </div>
                        ) : null}
                      </>
                    )}
                  </>
                );
              }}
            />
          </>
        )}
      </Panel>
    </section>
  );
}
