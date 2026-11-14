"use client";

import { useState } from "react";
import { ChartLegend } from "../../charts/ChartLegend";
import { DepthChart } from "../../charts/DepthChart";
import { depthWindow, type DepthRange } from "../../charts/depthGeometry";
import { count, DASH, priceCents, usdShort } from "../../format";
import { useLang } from "../../i18n";
import { InlineLoadError, Segmented } from "../../ui";
import { compactNum } from "./costDistribution";
import { SectionBar } from "./SectionBar";

// 市场卡第 10 段「盘口深度」(图表化 V11,2026-11-14)。和 01 复盘、03 持仓透视同一条纪律:
// 点「读一次盘口」才打上游(/api/market/[conditionId]/book → CLOB /book 1 次),市场卡自身
// 仍是零上游;换一个结果再点一次读那个结果的盘口。盘口只在点的那一刻读一次,不存,所以没有
// 挂单墙的历史。已结算的市场不画这一段。

interface BookView {
  outcomeIndex: number;
  outcome: string | null;
  outcomes: string[];
  closed: boolean;
  bids: { price: number; size: number }[];
  asks: { price: number; size: number }[];
  tickSize: number | null;
  lastTradePrice: number | null;
  fetchedAt: number;
}

type Slot = { loading: boolean; data: BookView | null; error: string | null };

/** 「58¢」「58.5¢」:刻度写整的,不拖 .0。 */
const centsTick = (p: number): string => `${+(p * 100).toFixed(1)}¢`;

export function BookSection({
  conditionId,
  outcomes,
  closed,
}: {
  conditionId: string;
  outcomes: readonly string[];
  closed: boolean;
}) {
  const { t, lang } = useLang();
  const [idx, setIdx] = useState(0);
  const [range, setRange] = useState<DepthRange>(5);
  const [slots, setSlots] = useState<Record<number, Slot>>({});
  if (closed) return null;

  const load = async (i: number) => {
    setSlots((s) => ({
      ...s,
      [i]: { loading: true, data: s[i]?.data ?? null, error: null },
    }));
    try {
      const res = await fetch(`/api/market/${conditionId}/book?outcome=${i}`);
      const json = (await res.json()) as BookView & { error?: string };
      if (!res.ok || json.error) {
        throw new Error(json.error ?? `HTTP ${res.status}`);
      }
      setSlots((s) => ({
        ...s,
        [i]: { loading: false, data: json, error: null },
      }));
    } catch (e) {
      setSlots((s) => ({
        ...s,
        [i]: {
          loading: false,
          data: s[i]?.data ?? null,
          error: e instanceof Error ? e.message : String(e),
        },
      }));
    }
  };

  const cur = slots[idx];
  const d = cur?.data ?? null;
  const anyLoaded = Object.values(slots).some((s) => s.data != null);
  const names = d?.outcomes.length ? d.outcomes : outcomes;
  const sideName = (i: number) => names[i] ?? `#${i}`;
  const bestBid = d?.bids[0]?.price ?? null;
  const bestAsk = d?.asks[0]?.price ?? null;
  const spread = bestBid != null && bestAsk != null ? bestAsk - bestBid : null;
  const win = d ? depthWindow(d, range) : null;
  const hidden = win
    ? {
        bids: d!.bids.filter((l) => l.price < win.lo - 1e-9).length,
        asks: d!.asks.filter((l) => l.price > win.hi + 1e-9).length,
      }
    : { bids: 0, asks: 0 };
  const timeText = (sec: number) =>
    new Date(sec * 1000).toLocaleTimeString(lang === "en" ? "en-US" : "zh-CN", {
      hour12: false,
    });

  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="10"
          title={t("盘口深度")}
          note={t("CLOB 盘口 · 点一下读一次 · 只展示")}
        />
        {!anyLoaded && (
          <div className="mk-book__cta">
            <button
              type="button"
              className="ds-btn"
              disabled={cur?.loading}
              onClick={() => void load(idx)}
            >
              {cur?.loading ? t("加载中…") : t("读一次盘口")}
            </button>
            <span className="ds-hint">
              {t("点一下才读盘口 —— 这页对上游仍是零请求")}
            </span>
            <span className="ds-label" style={{ textTransform: "none" }}>
              {t("最优买卖价 · 价差 · 两边从最优价往外累计的挂单金额")}
            </span>
            {cur?.error && <InlineLoadError error={cur.error} center />}
          </div>
        )}
        {anyLoaded && (
          <>
            <div className="mk-book__tools">
              {names.length > 1 ? (
                <Segmented
                  options={names.map((name, i) => ({ value: i, label: name }))}
                  value={idx}
                  onChange={(i) => {
                    setIdx(i);
                    if (!slots[i]?.data && !slots[i]?.loading) void load(i);
                  }}
                  ariaLabel={t("看哪个结果的盘口")}
                />
              ) : null}
              <Segmented<DepthRange>
                options={[
                  { value: 5, label: t("±5¢") },
                  { value: 10, label: t("±10¢") },
                  { value: "all", label: t("全部") },
                ]}
                value={range}
                onChange={setRange}
                ariaLabel={t("看中间价左右多宽")}
              />
              <button
                type="button"
                className="ds-btn ds-btn--sm"
                disabled={cur?.loading}
                onClick={() => void load(idx)}
              >
                {cur?.loading ? t("加载中…") : t("再读一次")}
              </button>
              {d ? (
                <span className="mk-book__at muted">
                  {t("{o} · {time} 读的", {
                    o: sideName(d.outcomeIndex),
                    time: timeText(d.fetchedAt),
                  })}
                </span>
              ) : null}
            </div>
            {cur?.error && (
              <div style={{ padding: "0 var(--s-4)" }}>
                <InlineLoadError error={cur.error} />
              </div>
            )}
            {!d && cur?.loading && (
              <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
                {t("加载中…")}
              </div>
            )}
            {d && (
              <>
                <div className="mk-book__sum">
                  <span>
                    {t("最优买价")} <b className="up">{priceCents(bestBid)}</b>
                  </span>
                  <span>
                    {t("最优卖价")}{" "}
                    <b className="down">{priceCents(bestAsk)}</b>
                  </span>
                  <span>
                    {t("价差")}{" "}
                    <b>{spread != null ? priceCents(spread) : DASH}</b>
                  </span>
                  <span>
                    {t("最近成交")} <b>{priceCents(d.lastTradePrice)}</b>
                  </span>
                </div>
                {d.bids.length === 0 && d.asks.length === 0 ? (
                  <div
                    className="ds-empty"
                    style={{ border: 0, borderRadius: 0 }}
                  >
                    {t("这一刻两边都没有挂单。")}
                  </div>
                ) : (
                  <>
                    <ChartLegend
                      items={[
                        {
                          label: t("买单：价不低于这里的累计"),
                          color: "var(--ww-up)",
                          shape: "line",
                        },
                        {
                          label: t("卖单：价不高于这里的累计"),
                          color: "var(--ww-down)",
                          shape: "line",
                        },
                      ]}
                      note={t("纵轴是挂单金额（价 × 份额）")}
                    />
                    <DepthChart
                      book={d}
                      range={range}
                      height={240}
                      heightNarrow={200}
                      usdTick={usdShort}
                      priceTick={centsTick}
                      spreadLabel={
                        spread != null
                          ? t("价差 {c}", { c: priceCents(spread) })
                          : undefined
                      }
                      ariaLabel={t(
                        "{o} 的盘口深度：买单往左、卖单往右，纵轴是从最优价往外累计的挂单金额。用左右方向键逐档查看。",
                        { o: sideName(d.outcomeIndex) },
                      )}
                      tip={(p, g) => (
                        <>
                          <div className="lag-tip__value">
                            {p.side === "bid" ? t("买单") : t("卖单")}{" "}
                            {priceCents(p.price)}
                          </div>
                          <div className="tp-tip__row">
                            {t("这一档")}
                            <b>
                              {usdShort(p.usd)} ·{" "}
                              {t("{n} 份", { n: compactNum(p.size) })}
                            </b>
                          </div>
                          <div className="tp-tip__row">
                            {p.side === "bid"
                              ? t("从最优买价累计到这里")
                              : t("从最优卖价累计到这里")}
                            <b>{usdShort(p.cumUsd)}</b>
                          </div>
                          <div className="tp-tip__row">
                            {t("档数")}
                            <b>{count(p.level + 1)}</b>
                          </div>
                          {g.mid != null ? (
                            <div className="tp-tip__row">
                              {t("离中间价")}
                              <b>{centsTick(Math.abs(p.price - g.mid))}</b>
                            </div>
                          ) : null}
                        </>
                      )}
                    />
                  </>
                )}
                <div className="note-strip" style={{ marginTop: "var(--s-3)" }}>
                  {hidden.bids + hidden.asks > 0 ? (
                    <div>
                      {t(
                        "窗口外还有买单 {b} 档、卖单 {a} 档没画，切到「全部」看。",
                        { b: count(hidden.bids), a: count(hidden.asks) },
                      )}
                    </div>
                  ) : null}
                  <div>
                    {t(
                      "盘口只在点的那一刻读一次，不存，也不进告警和战绩；挂单随时会撤，图上的墙不一定真的吃得到。金额按每一档自己的价算，没算手续费。",
                    )}
                  </div>
                  <div>
                    {t(
                      "买卖两边各自从最优价往外加：横轴上某个价，买单那条的高度是出价不低于它的买单一共多少钱，卖单那条是要价不高于它的卖单一共多少钱。",
                    )}
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
