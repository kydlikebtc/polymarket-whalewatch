"use client";

import { useMemo } from "react";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { ScatterChart, type ScatterAxis } from "../charts/ScatterChart";
import type { ScatterPoint } from "../charts/scatterGeometry";
import { count, usdShort } from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";
import type { SmartInfoLite } from "../ui";
import { orderDurLabel } from "../orderRowView";
import { useElementWidth } from "../useElementWidth";
import {
  amountAxis,
  BUBBLE_CAP,
  BUBBLE_CAP_NARROW,
  BUBBLE_NARROW_PX,
  BUBBLE_SIZE_REF_USD,
  bubbleWindow,
  pickBubbles,
} from "./tradeBubblesView";

// 大单流(/trades)表格上方的大单气泡带(图表化 V21,2026-11-13;Coinglass「大额成交气泡」
// 的对应物):一笔成交一个泡泡,横轴是成交时间,纵轴是单笔金额(对数),面积和金额成正比,
// 绿色买入、红色卖出。画的是下面那张表里的同一批成交(取数、截断、两根轴在
// ./tradeBubblesView.ts),所以跟着表的全部筛选走,不另外请求。
//
// 悬停、点按、方向键看一笔:时间、方向、结果、价格、金额、市场、钱包(已经知道是聪明钱的
// 写上)。点一下泡泡(手机上第二下)在新标签页打开它的市场卡,和表里的 🎯 一样不离开这一页
// (正在盯盘的人丢了这张表的状态,比多一个标签页亏)。
//
// 按订单时(拆单聚合 S18)一个泡泡是一张合单:横轴是它最后一笔的时间,纵轴和面积是合计,
// 价格是均价,提示里多一行笔数和时长。取数和截断照旧(按合计挑最大的)。

export interface BubbleRow {
  title: string;
  outcome: string;
  side: "BUY" | "SELL";
  usd: number;
  price: number;
  wallet: string;
  conditionId: string;
  ts: number;
  /** 按订单时:这张合单的笔数和首末时刻。 */
  order?: { fills: number; firstTs: number; lastTs: number };
}

/** 泡泡的最大半径(窄屏上 ScatterChart 再缩到四分之三)。 */
const R_MAX = 22;

function shortWallet(w: string): string {
  if (!w) return "";
  return w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;
}

export function TradeBubbles({
  trades,
  hours,
  minUsd,
  side,
  sinceSec,
  coveredFrom,
  truncated,
  smart,
  byOrder = false,
}: {
  /** 表里这一批(全部筛选之后)。 */
  trades: readonly BubbleRow[];
  /** 这一批自己的服务端筛选(不是筛选条上正在换的那一组)。 */
  hours: number;
  minUsd: number;
  side: "BUY" | "SELL" | "ALL";
  sinceSec?: number;
  coveredFrom?: number;
  truncated: boolean;
  /** 已经查到的聪明钱(钱包小写 → 信息);查不到、还没查的不在里面。 */
  smart: Record<string, SmartInfoLite | null>;
  /** 这一批是按订单的:一个泡泡一张合单。 */
  byOrder?: boolean;
}) {
  const { t, lang, localPath } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [box, boxWidth] = useElementWidth();
  const cap =
    boxWidth != null && boxWidth < BUBBLE_NARROW_PX
      ? BUBBLE_CAP_NARROW
      : BUBBLE_CAP;
  const pick = useMemo(() => pickBubbles(trades, cap), [trades, cap]);
  const win = useMemo(
    () => bubbleWindow(hours, trades, sinceSec, coveredFrom, truncated),
    [hours, trades, sinceSec, coveredFrom, truncated],
  );
  const drawn = pick.drawn;
  const maxUsd = drawn.length > 0 ? drawn[0].usd : minUsd;
  const yAxis = amountAxis(minUsd, pick.cutoff, maxUsd);

  const points = useMemo<ScatterPoint[]>(() => {
    if (!win) return [];
    const span = Math.max(1, win.max - win.min);
    return drawn.map((r, k): ScatterPoint => {
      const p: ScatterPoint = {
        x: r.ts,
        y: r.usd,
        size: r.usd,
        color: r.side === "BUY" ? "var(--ww-up)" : "var(--ww-down)",
      };
      // 只给最大的那一笔直接标金额;靠右的标在左边,不出图。
      if (k === 0) {
        p.label = usdShort(r.usd);
        p.labelSide = (r.ts - win.min) / span > 0.6 ? "l" : "r";
      }
      return p;
    });
  }, [drawn, win]);

  if (!win || drawn.length === 0) return null;

  const hhmm = (sec: number) =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const clock = (sec: number) =>
    new Date(sec * 1000).toLocaleTimeString(locale, { hour12: false });

  const x: ScatterAxis = {
    kind: "time",
    min: win.min,
    max: win.max,
    fmt: hhmm,
  };
  const y: ScatterAxis = {
    kind: "log",
    min: yAxis.min,
    max: yAxis.max,
    ticks: yAxis.ticks,
    fmt: usdShort,
    title: byOrder ? t("合单合计（对数）") : t("单笔金额（对数）"),
  };

  const legend: LegendItem[] = [];
  if (side !== "SELL") {
    legend.push({ label: t("买入"), color: "var(--ww-up)", shape: "dot" });
  }
  if (side !== "BUY") {
    legend.push({ label: t("卖出"), color: "var(--ww-down)", shape: "dot" });
  }

  const notes: string[] = [];
  if (pick.hidden > 0 && pick.cutoff != null) {
    const v = {
      n: count(drawn.length),
      usd: usdShort(pick.cutoff),
      m: count(pick.hidden),
    };
    notes.push(
      byOrder
        ? t(
            "泡泡太密：只画了合计最大的 {n} 张合单（≥ {usd}），其余 {m} 张只在下面的表里。",
            v,
          )
        : t(
            "泡泡太密：只画了金额最大的 {n} 笔（≥ {usd}），其余 {m} 笔只在下面的表里。",
            v,
          ),
    );
  }
  if (win.coveredFrom != null) {
    notes.push(
      t("回看深度用满：{time} 以前没读全，灰色那一段的泡泡比实际少。", {
        time: hhmm(win.coveredFrom),
      }),
    );
  }

  const caveat = (
    <>
      <p>
        {t(
          "画的是下面那张表里的同一批成交：顶上的金额、方向、时间窗，和「更多筛选」里的价格、类型、地址年龄，都一起作用在这张图上，不另外请求。",
        )}
      </p>
      <p>
        {t(
          "横轴是成交时间（这台设备的时区），从时间窗的起点画到这一批读到的那一刻；纵轴是单笔金额，按对数画，$10K 到 $100K 和 $100K 到 $1M 一样高。绿色是买入，红色是卖出。",
        )}
      </p>
      <p>
        {t(
          "泡泡面积和金额成正比，刻度固定：{ref} 一笔画最大，更大的也画这么大，换时间窗、换筛选都不重新伸缩。最大的那一笔旁边写着金额。",
          { ref: usdShort(BUBBLE_SIZE_REF_USD) },
        )}
      </p>
      <p>
        {t(
          "太密时只画金额最大的 {n} 笔（窄屏上 {m} 笔），其余的只在表里，纵轴的底跟着画出来的最小一笔走。",
          { n: count(BUBBLE_CAP), m: count(BUBBLE_CAP_NARROW) },
        )}
      </p>
      <p>
        {t(
          "悬停、点按或用方向键看一笔的时间、结果、价格、金额和钱包；点一下泡泡（手机上点两下）在新标签页打开它的市场卡。",
        )}
      </p>
      <p>
        {t(
          "按订单时一个泡泡是一张合单：横轴是它最后一笔成交的时间，纵轴和面积是合计，价格是均价，提示里多一行笔数和时长。",
        )}
      </p>
    </>
  );

  return (
    <Panel
      actions
      title={t("大单气泡带")}
      className="scan-bubbles"
      caveat={caveat}
      tools={
        <span className="scan-bubbles__scope">
          {byOrder
            ? t("近 {h} 小时 · 合计 ≥ {usd}", {
                h: hours,
                usd: usdShort(minUsd),
              })
            : t("近 {h} 小时 · 单笔 ≥ {usd}", {
                h: hours,
                usd: usdShort(minUsd),
              })}
        </span>
      }
      note={
        notes.length > 0 ? (
          <>
            {notes.map((n) => (
              <div key={n}>{n}</div>
            ))}
          </>
        ) : undefined
      }
    >
      <div ref={box}>
        <ChartLegend
          items={legend}
          note={
            byOrder
              ? t("一个泡泡一张合单 · 面积和合计成正比 · 点泡泡打开市场卡")
              : t("面积和金额成正比 · 点泡泡打开市场卡")
          }
        />
        <ScatterChart
          points={points}
          x={x}
          y={y}
          height={240}
          heightNarrow={190}
          rMax={R_MAX}
          sizeRef={BUBBLE_SIZE_REF_USD}
          xBand={
            win.coveredFrom != null
              ? { x0: win.from, x1: win.coveredFrom, label: t("没读全") }
              : undefined
          }
          ariaLabel={
            byOrder
              ? t(
                  "大单气泡带：近 {h} 小时 {n} 张合单，横轴是最后一笔的成交时间，纵轴是合计（对数），面积和合计成正比。用左右方向键逐张查看，回车在新标签页打开市场卡。",
                  { h: hours, n: count(drawn.length) },
                )
              : t(
                  "大单气泡带：近 {h} 小时 {n} 笔，横轴是成交时间，纵轴是单笔金额（对数），面积和金额成正比。用左右方向键逐笔查看，回车在新标签页打开市场卡。",
                  { h: hours, n: count(drawn.length) },
                )
          }
          tip={(i) => {
            const r = drawn[i];
            if (!r) return null;
            const s = smart[r.wallet?.toLowerCase()];
            return (
              <>
                <div className="lag-tip__value">
                  {clock(r.ts)} ·{" "}
                  <span className={r.side === "BUY" ? "up" : "down"}>
                    {r.side === "BUY" ? t("买入") : t("卖出")}
                  </span>
                  {r.outcome ? ` ${r.outcome}` : ""} @ {r.price.toFixed(3)}
                </div>
                <div className="scan-bubbles__market">{r.title}</div>
                <div className="tp-tip__row">
                  {r.order ? t("合计") : t("金额")}
                  <b>${Math.round(r.usd).toLocaleString("en-US")}</b>
                </div>
                {r.order ? (
                  <div className="tp-tip__row">
                    {t("笔数")}
                    <b>
                      {r.order.fills > 1 ? (
                        <>
                          {t("{n} 笔", { n: r.order.fills })} ·{" "}
                          {orderDurLabel(r.order.lastTs - r.order.firstTs, t)}
                        </>
                      ) : (
                        t("1 笔")
                      )}
                    </b>
                  </div>
                ) : null}
                <div className="tp-tip__row">
                  {t("钱包")}
                  <b>
                    {shortWallet(r.wallet)}
                    {s ? ` · ${t("聪明钱")}` : ""}
                  </b>
                </div>
              </>
            );
          }}
          onOpen={(i) => {
            const cid = drawn[i]?.conditionId;
            if (cid) {
              window.open(
                localPath(`/market/${cid}`),
                "_blank",
                "noopener,noreferrer",
              );
            }
          }}
        />
      </div>
    </Panel>
  );
}
