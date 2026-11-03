"use client";

// 档案页「盈亏拆解」段 —— **点击加载**(与自测判决块、市场卡持仓透视同一条
// 纪律):档案每次浏览不为它多花上游请求,点了才取 /api/wallet/<addr>/pnl
// (全历史日线 + 钱包概况,两个上游请求,服务端按钱包缓存 10 分钟)。
// 只展示,不进评分。口径见 lib/walletPnl.ts 顶部。
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useLang } from "../../i18n";
import { StatCard, fmtSignedUsdCompact } from "../../ui";
import type { WalletPnlView } from "../../../lib/walletPnl";

type PnlResponse = WalletPnlView & { fetchedAt: number };
type T = (zh: string, params?: Record<string, string | number>) => string;

const day = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);

/** 整数美元、千分位、带符号:拆解表要精确到元,不用 k/m 缩写。 */
function fmtSigned(n: number): string {
  const sign = n < 0 ? "−" : n > 0 ? "+" : "";
  return `${sign}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

/** 轴标签用紧凑美元($12.2m、−$850k):百万级的全位数会把 y 轴挤得很宽。 */
function axisUsd(v: number): string {
  if (v === 0) return "$0";
  const s = fmtSignedUsdCompact(v);
  return s.startsWith("+") ? s.slice(1) : s;
}

/** 占比写成整数百分比;不到 1% 写「<1」,不写成误导的 0%。 */
function sharePct(share: number): string {
  return share < 0.01 ? "<1" : String(Math.round(share * 100));
}

function Amount({ v, bold }: { v: number | null; bold?: boolean }) {
  if (v == null) return <span className="muted">—</span>;
  return (
    <span
      className={v > 0 ? "up" : v < 0 ? "down" : undefined}
      style={{
        fontVariantNumeric: "tabular-nums",
        fontWeight: bold ? 600 : undefined,
      }}
    >
      {fmtSigned(v)}
    </span>
  );
}

// ---------------------------------------------------------------- 曲线

/**
 * 量容器宽度,让 SVG 的 viewBox 跟实际宽度一致:固定 720 宽的 viewBox 在手机上
 * 会被等比缩到一半,11px 的轴标签缩成 5px 看不清。用回调 ref,挂上就量、
 * 卸下就断开观察。
 */
function useElementWidth() {
  const [width, setWidth] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.current.observe(el);
  }, []);
  return [ref, width] as const;
}

function PnlChart({ d, t }: { d: PnlResponse; t: T }) {
  const [box, boxWidth] = useElementWidth();
  const W = Math.max(280, Math.round(boxWidth ?? 720));
  const H = Math.round(Math.min(300, Math.max(200, W * 0.3)));
  const FONT = 11;
  const GAP = 6;
  const { t: ts, economic, trade } = d.series;
  const values = [...economic, ...trade].filter((v): v is number => v != null);
  if (ts.length < 2 || values.length === 0) return null;
  const vMin = Math.min(0, ...values);
  const vMax = Math.max(0, ...values);
  // 等宽字体单字符约 0.6 个字号宽,按最长的轴标签留白。
  const padL =
    Math.max(axisUsd(vMax).length, axisUsd(vMin).length) * FONT * 0.6 + GAP + 4;
  const x0 = padL;
  const x1 = W - 12;
  const y0 = 14;
  const y1 = H - 26;
  const span = vMax - vMin || 1;
  const yLo = vMin - span * 0.06;
  const yHi = vMax + span * 0.06;
  const tMin = ts[0];
  const tMax = ts[ts.length - 1];
  const sx = (v: number) => x0 + ((v - tMin) / (tMax - tMin)) * (x1 - x0);
  const sy = (v: number) => y1 - ((v - yLo) / (yHi - yLo)) * (y1 - y0);
  // null 处断开,不连线跨过去:上游说没覆盖,就不画。
  const path = (ys: (number | null)[]) => {
    let out = "";
    let pen = false;
    ys.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      out += `${pen ? "L" : "M"}${sx(ts[i]).toFixed(1)} ${sy(v).toFixed(1)}`;
      pen = true;
    });
    return out;
  };
  // 日线点落在 UTC 零点,刻度也按 UTC 标,免得西半球把日期标早一天。
  // 跨度超过 4 个月标「年-月」(钱包历史可能跨年),否则标「月/日」;
  // 很短的跨度几个刻度会标成同一串,去重。
  const long = tMax - tMin > 120 * 86_400;
  const tick = (v: number) => {
    const iso = day(v);
    return long
      ? iso.slice(0, 7)
      : `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  };
  const anchors = ["start", "middle", "middle", "end"] as const;
  const ticks = [0, 1 / 3, 2 / 3, 1]
    .map((f, i) => ({ ts: tMin + f * (tMax - tMin), anchor: anchors[i] }))
    .filter((k, i, all) => i === 0 || tick(k.ts) !== tick(all[i - 1].ts));
  const dd = d.drawdown;
  const yLabels = [vMax, 0, vMin].filter(
    (v, i, all) => all.findIndex((w) => Math.abs(sy(w) - sy(v)) < 14) === i,
  );
  return (
    <div ref={box}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        style={{ height: "auto", display: "block" }}
        role="img"
        aria-label={t("累计盈亏曲线：全口径与主页口径，标出最大回撤")}
      >
        {dd ? (
          <rect
            x={sx(dd.peakTs)}
            y={y0}
            width={Math.max(1, sx(dd.troughTs) - sx(dd.peakTs))}
            height={y1 - y0}
            fill="var(--ww-down-bg)"
          />
        ) : null}
        <line
          x1={x0}
          x2={x1}
          y1={sy(0)}
          y2={sy(0)}
          stroke="var(--ww-border-dashed)"
          strokeDasharray="3 3"
        />
        {yLabels.map((v) => (
          <text
            key={v}
            x={x0 - GAP}
            y={sy(v)}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
            className="mono"
          >
            {axisUsd(v)}
          </text>
        ))}
        {ticks.map((k) => (
          <text
            key={k.ts}
            x={sx(k.ts)}
            y={H - 8}
            textAnchor={k.anchor}
            fontSize={FONT}
            fill="var(--ww-text-muted)"
            className="mono"
          >
            {tick(k.ts)}
          </text>
        ))}
        <path
          d={path(trade)}
          fill="none"
          stroke="var(--ww-text-faint)"
          strokeWidth={1.25}
          strokeDasharray="5 4"
        />
        <path
          d={path(economic)}
          fill="none"
          stroke="var(--ww-link)"
          strokeWidth={1.75}
          strokeLinejoin="round"
        />
        {dd ? (
          <>
            <circle
              cx={sx(dd.peakTs)}
              cy={sy(dd.peakValue)}
              r={3.5}
              fill="var(--ww-link)"
            />
            <circle
              cx={sx(dd.troughTs)}
              cy={sy(dd.troughValue)}
              r={3.5}
              fill="var(--ww-down)"
            />
          </>
        ) : null}
      </svg>
      <div
        className="ds-hint"
        style={{
          display: "flex",
          gap: "var(--s-4)",
          flexWrap: "wrap",
          marginTop: "var(--s-2)",
        }}
      >
        <span>
          <span style={{ color: "var(--ww-link)", fontWeight: 600 }}>━</span>{" "}
          {t("全口径：扣了手续费，算上返佣和奖励")}
        </span>
        <span>
          <span style={{ color: "var(--ww-text-faint)" }}>╍</span>{" "}
          {t("主页口径：不扣手续费，不含返佣和奖励")}
        </span>
        {dd ? (
          <span>
            <span
              style={{
                display: "inline-block",
                width: 10,
                height: 10,
                background: "var(--ww-down-bg)",
                verticalAlign: "middle",
              }}
            />{" "}
            {t("最大回撤区间")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 拆解表

function Row({
  label,
  v,
  total,
  hint,
}: {
  label: ReactNode;
  v: number | null;
  total?: boolean;
  hint?: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: "var(--s-3)",
        padding: "6px 0",
        borderTop: total ? "1px solid var(--ww-border)" : undefined,
        fontWeight: total ? 600 : undefined,
      }}
      title={hint}
    >
      <span style={{ minWidth: 0 }}>{label}</span>
      <Amount v={v} bold={total} />
    </div>
  );
}

function Breakdown({ d, t }: { d: PnlResponse; t: T }) {
  const l = d.latest;
  if (!l) return null;
  return (
    <div style={{ display: "grid", gap: "var(--s-2)" }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
          gap: "var(--s-2) var(--s-6)",
        }}
      >
        <div>
          <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
            {t("买卖与持仓（已扣手续费）")}
          </div>
          <Row label={t("单个市场已实现")} v={l.realizedMarket} />
          <Row label={t("组合单已实现")} v={l.realizedCombo} />
          {l.realizedLp != null && l.realizedLp !== 0 ? (
            <Row label={t("AMM 做市已实现")} v={l.realizedLp} />
          ) : null}
          <Row label={t("持仓浮动")} v={l.unrealized} />
          <Row label={t("小计")} v={l.positionPnl} total />
        </div>
        <div>
          <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
            {t("返佣与奖励")}
          </div>
          <Row label={t("挂单返佣")} v={l.makerRebate} />
          <Row label={t("吃单返佣")} v={l.takerRebate} />
          <Row label={t("流动性奖励")} v={l.rewardIncome} />
          <Row label={t("持仓收益")} v={l.yieldIncome} />
          <Row label={t("推荐收入")} v={l.referralIncome} />
          <Row label={t("小计")} v={l.walletIncome} total />
        </div>
      </div>
      <div>
        <Row label={t("全口径盈亏 = 两项小计相加")} v={l.economicPnl} total />
        <div
          className="ds-hint"
          style={{
            display: "grid",
            gap: "var(--s-1)",
            marginTop: "var(--s-1)",
          }}
        >
          <span>
            {l.feesNet != null
              ? t(
                  "手续费净支出 ${fees}，已经算在上面的买卖与持仓里{refund}。",
                  {
                    fees: Math.round(l.feesNet).toLocaleString("en-US"),
                    refund:
                      l.feesRefunded != null && l.feesRefunded > 0
                        ? t("（另有 ${r} 被退还）", {
                            r: Math.round(l.feesRefunded).toLocaleString(
                              "en-US",
                            ),
                          })
                        : "",
                  },
                )
              : t("手续费：上游没给。")}
          </span>
          <span>
            {l.tradePnl != null
              ? t(
                  "主页口径 {v}：买卖与持仓加回手续费，不算 AMM 做市和返佣奖励；档案上方的「净盈亏」就是它。",
                  { v: fmtSigned(l.tradePnl) },
                )
              : null}
          </span>
        </div>
      </div>
    </div>
  );
}

function readingText(d: PnlResponse, t: T): string | null {
  const l = d.latest;
  const pct = d.incentiveShare != null ? sharePct(d.incentiveShare) : null;
  switch (d.reading) {
    case "trading_led":
      return pct != null
        ? t("盈利主要来自买卖本身，返佣和奖励只占 {pct}%。", { pct })
        : t("盈利来自买卖本身，没有返佣和奖励。");
    case "incentive_led":
      return t("一半以上的盈利来自返佣和奖励（{pct}%），不是买卖本身。", {
        pct: pct ?? "—",
      });
    case "incentive_rescued":
      return t("买卖本身是亏的（{pos}），靠返佣和奖励（{inc}）才转正。", {
        pos: fmtSigned(l?.positionPnl ?? 0),
        inc: fmtSigned(l?.walletIncome ?? 0),
      });
    case "losing":
      return t("全口径是亏损的。");
    default:
      return null;
  }
}

// ---------------------------------------------------------------- 主体

export default function PnlBreakdownBlock({ address }: { address: string }) {
  const { t } = useLang();
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">(
    "idle",
  );
  const [data, setData] = useState<PnlResponse | null>(null);
  const [error, setError] = useState("");

  const load = async () => {
    setState("loading");
    try {
      const res = await fetch(`/api/wallet/${address}/pnl`, {
        cache: "no-store",
      });
      const json = (await res.json()) as PnlResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      setData(json);
      setState("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  };

  const d = state === "done" ? data : null;
  const l = d?.latest ?? null;
  const reading = d ? readingText(d, t) : null;
  const p = d?.profile ?? null;

  return (
    <section id="wallet-pnl" style={{ marginBottom: "var(--s-5)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <div className="card-bar">
          {t("盈亏拆解 · 资金曲线、最大回撤、盈亏来源")}
        </div>
        {!d ? (
          <div
            style={{
              padding: "14px var(--s-4)",
              display: "flex",
              gap: "var(--s-3)",
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <span className="ds-hint" style={{ flex: "1 1 320px" }}>
              {t(
                "把净盈亏拆开：多少来自买卖本身，多少来自返佣和奖励，手续费花了多少，曲线上最多回撤过多少。",
              )}
            </span>
            {state === "error" ? (
              <span className="down" style={{ fontSize: "var(--t-base)" }}>
                {t("加载失败")}: {error}
              </span>
            ) : null}
            <button
              className="ds-btn ds-btn--sm"
              style={{ marginLeft: "auto" }}
              disabled={state === "loading"}
              onClick={() => void load()}
            >
              {state === "loading"
                ? t("加载中…")
                : state === "error"
                  ? t("立即重试")
                  : t("加载盈亏拆解")}
            </button>
          </div>
        ) : d.pointCount === 0 || !l ? (
          <div style={{ padding: "var(--s-4)" }}>
            <div className="ds-empty">
              {t("官方盈亏曲线里没有这个钱包的数据。")}
            </div>
          </div>
        ) : (
          <>
            {d.stale && d.asOf != null ? (
              <div className="note-strip note-strip--warn">
                {t("官方曲线只更新到 {date}，之后的还没有。", {
                  date: day(d.asOf),
                })}
              </div>
            ) : null}
            <div
              className="kpi"
              style={{
                border: 0,
                borderRadius: 0,
                boxShadow: "none",
                borderBottom: "1px solid var(--ww-border)",
                gridTemplateColumns:
                  "repeat(auto-fit, minmax(min(100%, 170px), 1fr))",
              }}
            >
              <StatCard label={t("全口径盈亏")}>
                <div
                  className={
                    l.economicPnl == null
                      ? "kpi-value"
                      : `kpi-value ${l.economicPnl < 0 ? "down" : "up"}`
                  }
                >
                  {l.economicPnl != null
                    ? fmtSignedUsdCompact(l.economicPnl)
                    : "—"}
                </div>
                <div className="kpi-sub">
                  {l.tradePnl != null
                    ? t("主页口径 {v}", { v: fmtSignedUsdCompact(l.tradePnl) })
                    : t("主页口径 —")}
                </div>
              </StatCard>
              <StatCard label={t("最大回撤")}>
                <div className={d.drawdown ? "kpi-value down" : "kpi-value"}>
                  {d.drawdown ? fmtSignedUsdCompact(-d.drawdown.amount) : "—"}
                </div>
                <div className="kpi-sub">
                  {d.drawdown
                    ? d.drawdown.recoveredTs != null
                      ? t("{a} → {b}，{c} 收复", {
                          a: day(d.drawdown.peakTs),
                          b: day(d.drawdown.troughTs),
                          c: day(d.drawdown.recoveredTs),
                        })
                      : t("{a} → {b}，还没收复", {
                          a: day(d.drawdown.peakTs),
                          b: day(d.drawdown.troughTs),
                        })
                    : t("曲线上没有回落")}
                </div>
                {d.peak ? (
                  <div className="kpi-sub">
                    {d.peak.below > 0.5
                      ? t("现在离最高点 {v}", {
                          v: fmtSignedUsdCompact(-d.peak.below),
                        })
                      : t("现在就在最高点")}
                  </div>
                ) : null}
              </StatCard>
              <StatCard label={t("返佣与奖励")}>
                <div className="kpi-value">
                  {l.walletIncome != null
                    ? fmtSignedUsdCompact(l.walletIncome)
                    : "—"}
                </div>
                <div className="kpi-sub">
                  {d.incentiveShare != null
                    ? t("占全口径盈利 {pct}%", {
                        pct: sharePct(d.incentiveShare),
                      })
                    : t("挂单、吃单返佣与各类奖励")}
                </div>
              </StatCard>
              <StatCard label={t("手续费净支出")}>
                <div className="kpi-value">
                  {l.feesNet != null
                    ? `$${Math.round(l.feesNet).toLocaleString("en-US")}`
                    : "—"}
                </div>
                <div className="kpi-sub">
                  {l.feesNet != null ? t("主页口径没扣这笔") : t("上游没给")}
                </div>
              </StatCard>
            </div>
            <div
              style={{
                padding: "var(--s-4)",
                display: "grid",
                gap: "var(--s-4)",
              }}
            >
              {reading ? (
                <div>
                  {reading}{" "}
                  <span className="ds-hint">
                    {t(
                      "做市商赚的点差算在买卖里，这里分得出来的只有官方单列的返佣和奖励。",
                    )}
                  </span>
                </div>
              ) : null}
              <PnlChart d={d} t={t} />
              <Breakdown d={d} t={t} />
            </div>
            <div className="note-strip">
              <div>
                {[
                  p?.joinDate != null
                    ? t("注册于 {date}", { date: day(p.joinDate) })
                    : null,
                  p?.biggestWin != null && p.biggestWin > 0
                    ? t("最大单笔盈利 ${v}", {
                        v: Math.round(p.biggestWin).toLocaleString("en-US"),
                      })
                    : null,
                  p?.views != null
                    ? t("主页浏览 {n} 次", { n: p.views.toLocaleString() })
                    : null,
                  p?.marketsTraded != null
                    ? t("交易过 {n} 个市场", {
                        n: p.marketsTraded.toLocaleString(),
                      })
                    : null,
                  l.deposits != null && l.withdrawals != null
                    ? t("累计入金 ${d}，出金 ${w}", {
                        d: Math.round(l.deposits).toLocaleString("en-US"),
                        w: Math.round(l.withdrawals).toLocaleString("en-US"),
                      })
                    : t("出入金：官方接口暂时没给数据"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              <div>
                {t(
                  "曲线 {a} 至 {b}，官方按天记录，最后一个点是取数那一刻。只展示，不进评分。",
                  {
                    a: day(d.firstTs ?? d.asOf ?? 0),
                    b: day(d.asOf ?? 0),
                  },
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
