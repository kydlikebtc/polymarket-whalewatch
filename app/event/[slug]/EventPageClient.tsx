"use client";

import Link from "../../Link";
import { useParams } from "next/navigation";
import { EventPerpsStrip } from "../../perps/PerpsPairStrip";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type {
  EventCardAlert,
  EventCardBody,
  EventCardMarket,
  EventCardWallet,
  WalletReading,
} from "../../../lib/contractViews";
import { catLabel, subLabel } from "../../../lib/categoryLabel";
import { useLang } from "../../i18n";
import { SectionBar } from "../../market/[conditionId]/SectionBar";
import { EventLadderSection } from "./EventLadder";
import { EventTrendSection } from "./EventTrend";
import {
  CaveatChip,
  fmtSignedUsdCompact,
  Icon,
  LoadError,
  PageHead,
  RefreshControl,
  SideTag,
  StatCard,
  StateBlock,
  Tag,
  WalletLink,
} from "../../ui";
import { marketUrl } from "../../../lib/polymarketLinks";

// 事件页(第二轮 N3,2026-11-05)。一个事件下的子市场并排:负风险事件的价格加起来
// 是不是接近 100%、24 小时大额往哪边走(含一个钱包跨几个子市场的合计)、聪明钱池
// 拿着什么、未平仓量、本站发过的告警。数据从 /api/event/[slug] 来,与对外
// /api/event-card/{slug} 是同一个投影(lib/contractViews 的 toEventCard)。
//
// 版式沿用市场卡:页头 → 异常(只在出事时)→ KPI 分格 → 编号的表卡(01–04)。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

type Payload = EventCardBody & {
  updatedAt: number;
  rules: {
    flowHours: number;
    flowMinUsd: number;
    flowWallets: number;
    walletLegs: number;
    holdersPerSide: number;
    alertDays: number;
    alertLimit: number;
    maxMarkets: number;
  };
  notice: string;
};

// 无符号的紧凑金额($407k):fmtSignedUsdCompact 去掉符号位(与持仓榜同一个写法)。
const usd = (n: number): string => fmtSignedUsdCompact(Math.abs(n)).slice(1);
const cents = (p: number): string => `${+(p * 100).toFixed(1)}¢`;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

// 信号类型的符号与名称(与告警页同一张表;emoji 只进灰底名称标签)。
const TYPE_ICON: Record<string, string> = {
  large: "💰",
  smart: "🏆",
  consensus: "🔥",
  cohort: "🐣",
};
const TYPE_NAME: Record<string, string> = {
  large: "大额成交",
  smart: "聪明钱",
  consensus: "聪明钱共识",
  cohort: "同批新钱包",
};

const Faint = ({ children = "—" }: { children?: ReactNode }) => (
  <span className="faint">{children}</span>
);

/** 带符号、按正负上色的紧凑金额;0 不上色。 */
function Signed({ n, muted = false }: { n: number; muted?: boolean }) {
  const cls = muted || n === 0 ? "muted" : n > 0 ? "up" : "down";
  return <span className={cls}>{fmtSignedUsdCompact(n)}</span>;
}

/** 本站对这个钱包的读数,只给名称标签(白名单 / 池内 / 候选 / 做市)。 */
function ReadingTags({ r }: { r: WalletReading }) {
  const { t } = useLang();
  const status =
    r.poolStatus === "whitelist"
      ? t("白名单")
      : r.poolStatus === "pool"
        ? t("池内")
        : r.poolStatus === "candidate"
          ? t("候选")
          : null;
  if (!status && !r.isMarketMaker) return null;
  return (
    <>
      {status && <span className="ds-tag ds-tag--sm">{status}</span>}
      {r.isMarketMaker && (
        <span
          className="ds-tag ds-tag--sm"
          title={t("交易过 ≥1000 个市场的做市机器人")}
        >
          {t("做市")}
        </span>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 01 子市场

function MarketsSection({ data }: { data: Payload }) {
  const { t } = useLang();
  const [showClosed, setShowClosed] = useState(false);
  const open = data.markets.filter((m) => !m.closed);
  const closed = data.markets.filter((m) => m.closed);
  const rows = showClosed || open.length === 0 ? data.markets : open;
  const negRisk = data.event.negRisk;
  const legend = [
    t(
      "价格是第一个结果（Yes）那本盘口的中间价，下面一行是 24 小时变动；买一 / 卖一是同一本盘口。",
    ),
    t(
      "大额净流 = 近 24 小时单笔 ≥$10k 的买入 − 卖出，写的是净额最大的那个结果。",
    ),
    negRisk
      ? t(
          "负风险事件：至多一个结果是 Yes，价格加总见上方。未平仓量跟着价格动，增减只作参考。",
        )
      : t("不是负风险事件：子市场之间不互斥，价格不加总。"),
    t(
      "— = 取不到：没有报价、这次没取到成交窗口，或本地没有这个市场的未平仓量读数。",
    ),
    data.event.placeholderCount > 0
      ? t("另有 {n} 个占位结果还没开盘，没有列出。", {
          n: data.event.placeholderCount,
        })
      : null,
    data.event.overflowCount > 0
      ? t("另有 {n} 个子市场超出单页上限，没有列出。", {
          n: data.event.overflowCount,
        })
      : null,
  ].filter((s): s is string => s != null);
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="01"
          title={t("子市场并排")}
          note={t("{n} 个进行中 · {m} 个已结束", {
            n: open.length,
            m: closed.length,
          })}
        />
        {data.markets.length === 0 ? (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("这个事件还没有开盘的子市场")}
          </div>
        ) : (
          <div
            className="ds-table-wrap"
            style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("子市场")}</th>
                  <th className="is-right">{t("价格")}</th>
                  <th className="is-right">{t("买一 / 卖一")}</th>
                  <th className="is-right">{t("24h 成交额")}</th>
                  <th className="is-right">{t("大额净流")}</th>
                  <th>{t("聪明钱")}</th>
                  <th className="is-right">{t("未平仓量")}</th>
                  <th className="is-right">{t("告警 30 天")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <MarketRow key={m.conditionId} m={m} negRisk={negRisk} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {closed.length > 0 && open.length > 0 && (
          <div
            style={{
              padding: "var(--s-2) var(--s-4)",
              borderTop: "1px solid var(--ww-border)",
            }}
          >
            <button
              type="button"
              className="ds-linkbtn"
              onClick={() => setShowClosed((v) => !v)}
            >
              {showClosed
                ? t("收起已结束的子市场")
                : t("显示已结束的 {n} 个子市场", { n: closed.length })}
            </button>
          </div>
        )}
        <div className="note-strip">{legend.join(" ")}</div>
      </div>
    </section>
  );
}

function MarketRow({ m, negRisk }: { m: EventCardMarket; negRisk: boolean }) {
  const { t } = useLang();
  const p0 = m.prices[0] ?? null;
  const top = m.flow?.outcomes[0] ?? null;
  const oi = m.openInterest;
  return (
    <tr>
      {/* 子市场名永不截断 —— 换行;窄屏下这一格是卡头。 */}
      <td className="cell-wrap" style={{ maxWidth: 360 }}>
        <Link href={`/market/${m.conditionId}`}>{m.label}</Link>
        {m.label !== m.question && m.question && (
          <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
            {m.question}
          </div>
        )}
        {m.closed && (
          <div style={{ marginTop: "var(--s-1)" }}>
            <Tag>{t("已结束")}</Tag>
          </div>
        )}
      </td>
      <td className="is-right" data-label={t("价格")}>
        {p0 != null ? (
          <div>
            <span className="num">
              {m.outcomes[0] ? `${m.outcomes[0]} ` : ""}
              {cents(p0)}
            </span>
            {m.dayChange != null && m.dayChange !== 0 && !m.closed && (
              <div
                className={m.dayChange > 0 ? "up" : "down"}
                style={{ fontSize: "var(--t-sm)" }}
              >
                {m.dayChange > 0 ? "+" : "−"}
                {+(Math.abs(m.dayChange) * 100).toFixed(1)}¢
              </div>
            )}
          </div>
        ) : (
          <Faint />
        )}
      </td>
      <td className="is-right num" data-label={t("买一 / 卖一")}>
        {m.closed ? (
          <Faint />
        ) : (
          <>
            {m.bestBid != null ? cents(m.bestBid) : "—"}
            {" / "}
            {m.bestAsk != null ? cents(m.bestAsk) : "—"}
          </>
        )}
      </td>
      <td className="is-right num" data-label={t("24h 成交额")}>
        {m.volume24hUsd != null ? usd(m.volume24hUsd) : <Faint />}
      </td>
      <td className="is-right" data-label={t("大额净流")}>
        {m.flow == null ? (
          <Faint />
        ) : top == null ? (
          <span className="muted">{t("无")}</span>
        ) : (
          <div>
            <Signed n={top.netUsd} /> <span>{top.outcome}</span>
            <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
              {t("{n} 笔", { n: m.flow.fills })}
            </div>
          </div>
        )}
      </td>
      <td data-label={t("聪明钱")}>
        {m.holdings == null ? (
          <span className="muted">{t("无")}</span>
        ) : (
          <div>
            {m.holdings.sides.map((s) => (
              <div key={s.outcomeIndex} style={{ whiteSpace: "nowrap" }}>
                {t("{n} 个 · {o}", { n: s.walletCount, o: s.outcome })}{" "}
                <span className="muted">{usd(s.valueUsd)}</span>
              </div>
            ))}
          </div>
        )}
      </td>
      <td className="is-right" data-label={t("未平仓量")}>
        {oi == null ? (
          <Faint />
        ) : (
          <div title={t("{d}（UTC）快照", { d: oi.snapDay })}>
            <span className="num">{usd(oi.valueUsd)}</span>
            {oi.changeUsd != null && (
              <div style={{ fontSize: "var(--t-sm)" }}>
                <Signed n={oi.changeUsd} muted={negRisk} />
              </div>
            )}
          </div>
        )}
      </td>
      <td className="is-right num" data-label={t("告警 30 天")}>
        {m.alerts30d > 0 ? m.alerts30d : <span className="muted">0</span>}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- 02 大额流向

function FlowSection({
  data,
  labels,
  onRetry,
}: {
  data: Payload;
  labels: Map<string, string>;
  onRetry: () => void;
}) {
  const { t } = useLang();
  const flow = data.flow;
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="02"
          title={t("24 小时大额流向")}
          note={t("单笔 ≥{v} · 与大单流同一个窗口", {
            v: usd(data.rules.flowMinUsd),
          })}
        />
        {flow == null ? (
          <StateBlock
            title={t("这次没取到 24 小时大额成交")}
            actions={
              <button type="button" className="ds-btn" onClick={onRetry}>
                {t("重试")}
              </button>
            }
          >
            {t("上游没答上来，其余几块不受影响。")}
          </StateBlock>
        ) : flow.fills === 0 ? (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("近 24 小时这个事件没有单笔 ≥$10k 的成交")}
          </div>
        ) : (
          <>
            {flow.truncated && (
              <div
                className="ds-callout ds-callout--warn"
                style={{ margin: "var(--s-3) var(--s-4) 0" }}
              >
                {t(
                  "窗口在分页上限处截断：只覆盖 {time} 之后，下面的合计是下界。",
                  {
                    time: new Date(flow.coveredFrom * 1000).toLocaleString(
                      undefined,
                      { hour12: false },
                    ),
                  },
                )}
              </div>
            )}
            <div className="scan-summary">
              <span className="scan-summary__item">
                <span className="scan-summary__k">{t("笔数")}</span>
                <span className="scan-summary__v">{flow.fills}</span>
              </span>
              <span className="scan-summary__item">
                <span className="scan-summary__k">{t("钱包数")}</span>
                <span className="scan-summary__v">{flow.walletCount}</span>
              </span>
              <span className="scan-summary__item">
                <span className="scan-summary__k">{t("买 / 卖")}</span>
                <span className="scan-summary__v up">{usd(flow.buyUsd)}</span>
                <span className="muted">/</span>
                <span className="scan-summary__v down">
                  {usd(flow.sellUsd)}
                </span>
              </span>
            </div>
            <div
              className="ds-table-wrap"
              style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
            >
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t("钱包")}</th>
                    <th className="is-right">{t("子市场数")}</th>
                    <th className="is-right">{t("买入")}</th>
                    <th className="is-right">{t("卖出")}</th>
                    <th className="is-right">{t("净额")}</th>
                    <th>{t("主要的腿")}</th>
                    <th>{t("最近一笔")}</th>
                  </tr>
                </thead>
                <tbody>
                  {flow.wallets.map((w) => (
                    <WalletRow key={w.wallet} w={w} labels={labels} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="note-strip">
          {t(
            "一行是一个钱包在整个事件里的合计：碰了几个子市场、买卖各多少。净额 = 买入 − 卖出（现金流口径），买哪个结果都算买入，不按 Yes / No 互相对冲。一条腿是一个子市场的一个结果，各自的净额见「主要的腿」。只列买卖合计最大的 {n} 个钱包；单笔 $10k 以下的拆单不在这个窗口里，按市场看拆单累计页。",
            { n: data.rules.flowWallets },
          )}
        </div>
      </div>
    </section>
  );
}

function WalletRow({
  w,
  labels,
}: {
  w: EventCardWallet;
  labels: Map<string, string>;
}) {
  const { t } = useLang();
  return (
    <tr>
      <td>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "var(--s-1)",
          }}
        >
          <WalletLink address={w.wallet}>{shortWallet(w.wallet)}</WalletLink>
          <ReadingTags r={w.reading} />
        </div>
      </td>
      <td className="is-right num" data-label={t("子市场数")}>
        {w.markets}
      </td>
      <td className="is-right num up" data-label={t("买入")}>
        {w.buyUsd > 0 ? usd(w.buyUsd) : <Faint>0</Faint>}
      </td>
      <td className="is-right num down" data-label={t("卖出")}>
        {w.sellUsd > 0 ? usd(w.sellUsd) : <Faint>0</Faint>}
      </td>
      <td className="is-right num" data-label={t("净额")}>
        <Signed n={w.netUsd} />
      </td>
      <td
        className="cell-wrap"
        data-label={t("主要的腿")}
        style={{ maxWidth: 360 }}
      >
        <div>
          {w.legs.map((l) => (
            <div key={`${l.conditionId}:${l.outcomeIndex}`}>
              <span>
                {labels.get(l.conditionId) ?? shortWallet(l.conditionId)}
              </span>
              <span className="muted"> · {l.outcome} </span>
              <Signed n={l.netUsd} />
            </div>
          ))}
          {w.legCount > w.legs.length && (
            <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
              {t("还有 {n} 条", { n: w.legCount - w.legs.length })}
            </div>
          )}
        </div>
      </td>
      <td data-label={t("最近一笔")}>
        <span className="muted">{ago(w.lastTs, t)}</span>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- 03 持仓

function HoldingsSection({ data }: { data: Payload }) {
  const { t } = useLang();
  const h = data.holdings;
  const rows = data.markets.flatMap((m) =>
    (m.holdings?.sides ?? []).map((s) => ({ m, s })),
  );
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="03"
          title={t("聪明钱持仓")}
          note={
            h.snapshotAt != null
              ? t("池内钱包 · 快照 {ago}", { ago: ago(h.snapshotAt, t) })
              : t("池内钱包 · 每小时快照")
          }
        />
        {h.stale && h.snapshotAt != null && (
          <div
            className="ds-callout ds-callout--warn"
            style={{ margin: "var(--s-3) var(--s-4) 0" }}
          >
            {t("持仓快照已经 {ago} 没更新，下面是那时的仓位。", {
              ago: ago(h.snapshotAt, t),
            })}
          </div>
        )}
        {h.snapshotAt == null ? (
          <StateBlock title={t("还没有持仓快照")}>
            {t("引擎每小时给聪明钱池拍一次持仓，第一张拍好以后这里就有。")}
          </StateBlock>
        ) : rows.length === 0 ? (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("池内钱包在这个事件里没有算得上的仓位")}
          </div>
        ) : (
          <div
            className="ds-table-wrap"
            style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("子市场")}</th>
                  <th>{t("一边")}</th>
                  <th className="is-right">{t("钱包数")}</th>
                  <th className="is-right">{t("现值")}</th>
                  <th className="is-right">{t("均价 → 现价")}</th>
                  <th className="is-right">{t("浮动盈亏")}</th>
                  <th>{t("市值最大的几个")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ m, s }) => (
                  <tr key={`${m.conditionId}:${s.outcomeIndex}`}>
                    <td className="cell-wrap" style={{ maxWidth: 320 }}>
                      <Link href={`/market/${m.conditionId}`}>{m.label}</Link>
                    </td>
                    <td data-label={t("一边")}>
                      <span className="ds-tag">{s.outcome}</span>
                    </td>
                    <td className="is-right num" data-label={t("钱包数")}>
                      {s.walletCount}
                    </td>
                    <td className="is-right num" data-label={t("现值")}>
                      {usd(s.valueUsd)}
                    </td>
                    <td className="is-right num" data-label={t("均价 → 现价")}>
                      {s.avgPrice != null ? cents(s.avgPrice) : "—"}
                      {" → "}
                      {s.curPrice != null ? cents(s.curPrice) : "—"}
                    </td>
                    <td className="is-right num" data-label={t("浮动盈亏")}>
                      <Signed n={s.unrealizedUsd} />
                    </td>
                    <td data-label={t("市值最大的几个")}>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "2px var(--s-2)",
                        }}
                      >
                        {s.wallets.map((w) => (
                          <span key={w.wallet} style={{ whiteSpace: "nowrap" }}>
                            <WalletLink address={w.wallet}>
                              {w.name && w.name.length <= 16
                                ? w.name
                                : shortWallet(w.wallet)}
                            </WalletLink>{" "}
                            <span className="muted">{usd(w.valueUsd)}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="note-strip">
          {t(
            "与持仓榜同一张快照，只覆盖本站的聪明钱池。一个钱包在一个市场只算一边；两边仓位差不多大的算对冲，不计入。浮动盈亏按快照时的现价，不含手续费。",
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- 04 告警

function AlertsSection({
  data,
  labels,
}: {
  data: Payload;
  labels: Map<string, string>;
}) {
  const { t } = useLang();
  const a = data.alerts;
  // 按类型的条数跟在标题后面(全量,不止下面列出的这几条)。
  const typeBits = Object.entries(a.byType)
    .sort((x, y) => y[1] - x[1])
    .map(([k, n]) => `${t(TYPE_NAME[k] ?? k)} ${n}`);
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="04"
          title={t("本站告警")}
          note={[
            t("近 {d} 天 · {n} 条", { d: a.days, n: a.total }),
            ...typeBits,
          ].join(" · ")}
        />
        {a.total === 0 ? (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("近 30 天本站没有在这个事件上发过告警")}
          </div>
        ) : (
          <div
            className="ds-table-wrap"
            style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("子市场")}</th>
                  <th>{t("结果")}</th>
                  <th>{t("方向")}</th>
                  <th className="is-right">{t("金额")}</th>
                  <th className="is-right">{t("价格")}</th>
                  <th>{t("钱包")}</th>
                  <th>{t("时间")}</th>
                </tr>
              </thead>
              <tbody>
                {a.recent.map((r) => (
                  <AlertRow key={r.id} r={r} labels={labels} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {a.total > a.recent.length && (
          <div className="note-strip">
            {t("只列最近 {n} 条；每个子市场的条数见 01 段。", {
              n: a.recent.length,
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function AlertRow({
  r,
  labels,
}: {
  r: EventCardAlert;
  labels: Map<string, string>;
}) {
  const { t } = useLang();
  const whale = r.type === "large" && r.usd >= 50_000;
  return (
    <tr>
      <td className="cell-wrap" style={{ maxWidth: 320 }}>
        <Link href={`/market/${r.conditionId}`}>
          {labels.get(r.conditionId) ?? r.title}
        </Link>
        <div style={{ marginTop: "var(--s-1)" }}>
          <span className="ds-tag ds-tag--sm">
            <Icon s={whale ? "🐳" : (TYPE_ICON[r.type] ?? "💰")} />
            {t(whale ? "巨鲸单" : (TYPE_NAME[r.type] ?? "大额成交"))}
          </span>
        </div>
      </td>
      <td data-label={t("结果")}>
        {r.outcome ? <span className="ds-tag">{r.outcome}</span> : <Faint />}
      </td>
      <td data-label={t("方向")}>
        {r.side ? <SideTag side={r.side} /> : <Faint />}
      </td>
      <td className="is-right num" data-label={t("金额")}>
        {usd(r.usd)}
      </td>
      <td className="is-right num" data-label={t("价格")}>
        {r.price != null ? cents(r.price) : <Faint />}
      </td>
      <td data-label={t("钱包")}>
        {r.wallet ? (
          <WalletLink address={r.wallet}>{shortWallet(r.wallet)}</WalletLink>
        ) : r.walletCount != null ? (
          t("{n} 个钱包", { n: r.walletCount })
        ) : (
          <Faint />
        )}
      </td>
      <td data-label={t("时间")}>
        <span
          className="muted"
          title={new Date(r.createdAt * 1000).toLocaleString(undefined, {
            hour12: false,
          })}
        >
          {ago(r.createdAt, t)}
        </span>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- KPI

function Kpis({ data }: { data: Payload }) {
  const { t } = useLang();
  const ps = data.priceSum;
  const ev = data.event;
  const flow = data.flow;
  // 有占位结果时，列出的子市场加起来本来就可能不到 100%（钱押在还没开盘的结果上），
  // 按卖一买齐不到 100% 不算对不齐；卖齐超过 100% 照算。
  const crossed =
    (ps.ask != null && ps.ask < 1 && ev.placeholderCount === 0) ||
    (ps.bid != null && ps.bid > 1);
  return (
    <section
      className="kpi kpi--fill-odd"
      style={{ marginBottom: "var(--s-4)" }}
    >
      {ps.applicable && (
        <StatCard label={t("价格加总")}>
          <div className="kpi-value">{ps.mid != null ? pct(ps.mid) : "—"}</div>
          <div className="kpi-sub">
            {ps.ask != null && ps.bid != null
              ? t("按卖一价买齐 {a} · 按买一价卖齐 {b}", {
                  a: pct(ps.ask),
                  b: pct(ps.bid),
                })
              : t("{n} 个子市场盘口缺一边，不算可成交的加总", {
                  n: ps.missingQuotes,
                })}
          </div>
          {ev.placeholderCount > 0 && (
            <div className="kpi-sub">
              {t(
                "{n} 个占位结果还没开盘、没有价格，加起来本来就可能不到 100%",
                {
                  n: ev.placeholderCount,
                },
              )}
            </div>
          )}
          {crossed && (
            <div
              style={{ marginTop: "var(--s-1)" }}
              title={t(
                "按盘口买齐每个结果不到 100%，或卖齐超过 100%。手续费与深度没算，只说明盘口此刻对不齐。",
              )}
            >
              <Tag variant="warn">{t("盘口加总跨过 100%")}</Tag>
            </div>
          )}
        </StatCard>
      )}
      <StatCard label={t("24h 成交额")}>
        <div className="kpi-value">
          {ev.volume24hUsd != null ? usd(ev.volume24hUsd) : <Faint />}
        </div>
        {ev.volumeUsd != null && (
          <div className="kpi-sub">
            {t("开盘以来 {v}", { v: usd(ev.volumeUsd) })}
          </div>
        )}
      </StatCard>
      <StatCard label={t("未平仓量")}>
        <div className="kpi-value">
          {ev.openInterestUsd != null ? usd(ev.openInterestUsd) : <Faint />}
        </div>
        <div className="kpi-sub">{t("gamma 事件级读数 · 此刻")}</div>
      </StatCard>
      <StatCard label={t("24h 大额净流")}>
        <div className="kpi-value">
          {flow == null ? <Faint /> : <Signed n={flow.buyUsd - flow.sellUsd} />}
        </div>
        <div className="kpi-sub">
          {flow == null
            ? t("这次没取到")
            : t("{n} 笔 ≥$10k · {w} 个钱包", {
                n: flow.fills,
                w: flow.walletCount,
              })}
        </div>
      </StatCard>
      <StatCard label={t("聪明钱持仓")}>
        <div className="kpi-value">
          {t("{n} 个钱包", { n: data.holdings.walletCount })}
        </div>
        <div className="kpi-sub">
          {data.holdings.walletCount > 0
            ? t("现值 {v}", { v: usd(data.holdings.valueUsd) })
            : t("池内没有算得上的仓位")}
        </div>
      </StatCard>
    </section>
  );
}

// ---------------------------------------------------------------- 页面

export default function EventPageClient({
  initialTitle,
}: {
  /** 服务端从本地库读到的事件名:实时内容到之前先写在页头上。 */
  initialTitle: string | null;
}) {
  const { slug } = useParams<{ slug: string }>();
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<"not_found" | "invalid" | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/event/${encodeURIComponent(slug)}`);
      const j = (await res.json()) as Payload & { error?: string };
      if (res.status === 404 || res.status === 400) {
        setMissing(res.status === 404 ? "not_found" : "invalid");
        setError(null);
        return;
      }
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      setData(j);
      setMissing(null);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      // 留着上一份数据(keep-stale-on-error),只把错误挂出来。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [slug, locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const labels = new Map(
    (data?.markets ?? []).map((m) => [m.conditionId, m.label]),
  );
  const ev = data?.event ?? null;
  const primary = ev?.category ? t(catLabel(ev.category)) : null;
  const sub = ev?.subcategory ? t(subLabel(ev.subcategory)) : null;

  return (
    <main className="ds-main">
      <PageHead
        crumb={<Link href="/market">← {t("市场卡")}</Link>}
        title={ev?.title ?? initialTitle ?? slug}
        aside={
          <CaveatChip label={t("只展示 · 不是信号")} heading={t("数据从哪来")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "价格、成交额、事件级未平仓量：Polymarket gamma 的事件资料，最多晚 1 分钟。",
                )}
              </li>
              <li>
                {t(
                  "大额流向：大单流的 24 小时单笔 ≥$10k 窗口，最多晚 20 秒；单笔 $10k 以下的看不到。",
                )}
              </li>
              <li>{t("聪明钱持仓：本站每小时的持仓快照，只覆盖聪明钱池。")}</li>
              <li>
                {t(
                  "子市场的未平仓量：引擎每天 UTC 0 点后拍的快照，和前一天比。",
                )}
              </li>
              <li>{t("本站告警：近 30 天本站发过的告警。")}</li>
              <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
            </ul>
          </CaveatChip>
        }
        actions={
          <>
            <RefreshControl
              updatedAt={updatedAt}
              loading={loading}
              failed={error != null}
              onRefresh={() => void load()}
            />
            <a
              className="ds-btn"
              href={marketUrl(data?.slug ?? slug)}
              target="_blank"
              rel="noreferrer"
              title={t("在 Polymarket 打开这个事件")}
              style={{ textDecoration: "none", flex: "0 0 auto" }}
            >
              Polymarket ↗
            </a>
          </>
        }
      >
        {ev && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "var(--s-2)",
              marginTop: "var(--s-2)",
              fontSize: "var(--t-sm)",
              color: "var(--ww-text-muted)",
            }}
          >
            {primary && <Tag variant="brand">{primary}</Tag>}
            {sub && sub !== primary && <Tag>{sub}</Tag>}
            {ev.negRisk && (
              <span
                title={t("负风险事件：结果互斥，至多一个是 Yes")}
                style={{ display: "inline-flex" }}
              >
                <Tag>{t("负风险事件")}</Tag>
              </span>
            )}
            {ev.closed && <Tag>{t("已结束")}</Tag>}
            <span>{t("{n} 个子市场", { n: ev.marketCount })}</span>
            <span style={{ overflowWrap: "anywhere" }}>{data?.slug}</span>
          </div>
        )}
      </PageHead>

      {error && (
        <LoadError
          error={error}
          staleAt={data ? updatedAt : null}
          onRetry={() => void load()}
        />
      )}

      {missing && (
        <StateBlock
          title={
            missing === "not_found"
              ? t("没找到这个事件")
              : t("这不是一个有效的事件短名")
          }
          actions={
            <Link className="ds-btn" href="/market">
              {t("去市场卡搜索")}
            </Link>
          }
        >
          {t(
            "事件短名是 polymarket.com/event/ 后面那一段。也可以在市场卡粘贴链接，事件下有几个市场时会给出事件页的入口。",
          )}
        </StateBlock>
      )}

      {!data && !error && !missing && (
        <div className="ds-empty">{t("加载中…")}</div>
      )}

      {data && !missing && (
        <>
          <Kpis data={data} />
          {/* 同一标的的永续（Y11 / T33）：没有配对就不画。 */}
          <EventPerpsStrip eventSlug={data.slug} />
          {/* 结果走势(图表化 V9):事件在了再读,gamma 事件行这时是热的。 */}
          <EventTrendSection slug={data.slug} locale={locale} />
          {/* 阶梯盘的隐含分布（Y12 / T35）：不是阶梯盘就不画。 */}
          <EventLadderSection slug={data.slug} />
          <MarketsSection data={data} />
          <FlowSection
            data={data}
            labels={labels}
            onRetry={() => void load()}
          />
          <HoldingsSection data={data} />
          <AlertsSection data={data} labels={labels} />
        </>
      )}
    </main>
  );
}
