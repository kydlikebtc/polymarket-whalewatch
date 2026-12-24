"use client";

import Link from "../../../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  PerpsWalletPosition,
  PerpsWalletView,
} from "../../../../lib/perps/wallet";
import type { PerpsEventRow } from "../../../../lib/perps/whales";
import { Sparkline } from "../../../charts/Sparkline";
import {
  count,
  DASH,
  pctChange,
  signedUsdShort,
  toneOf,
  TONE_COLOR,
  usdShort,
} from "../../../format";
import { Panel, PanelEmpty } from "../../../home/Panel";
import { useLang } from "../../../i18n";
import { agoText, Dash, num } from "../../../markets/marketColumns";
import { DataTable, type DataColumn } from "../../../table/DataTable";
import type { SortState } from "../../../table/tableModel";
import { CaveatChip, LoadError, PageHead, StatCard, Tag } from "../../../ui";
import { LiqCaveats } from "../../LiqCaveats";
import { perpsPriceText } from "../../perpsView";
import {
  contractsText,
  eventSizeText,
  PERPS_EVENT_LABEL,
  shortAddr,
} from "../../whalesView";

// 永续钱包页（Y10，T32）：一个地址的当前永续仓位和权益（按需读上游，5 分钟缓存，全站每分钟 30 次），本站记下的
// 这个地址最近 90 天的开平仓，和它在周盈亏榜上的名次。上游读不到时照样显示本站已有的，并写清楚为什么。
// 数从 /api/perps/wallet/<地址> 来（lib/perps/wallet.ts）；预算用完时那里回 429，正文照样能用。

const RANK_DAYS = 60;
const DEFAULT_SORT: SortState = { key: "notional", dir: "desc" };

export function PerpsWalletPage({ address }: { address: string }) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState<PerpsWalletView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/perps/wallet/${encodeURIComponent(address)}`,
      );
      const j = (await res.json()) as PerpsWalletView & { error?: string };
      // 429 的正文也是完整的（只是没有持仓）。
      if (!res.ok && res.status !== 429)
        throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setView(j);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    void load();
  }, [load]);

  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const dayText = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });

  const columns = useMemo<DataColumn<PerpsWalletPosition>[]>(
    () => [
      {
        key: "inst",
        label: t("品种"),
        locked: true,
        card: "head",
        firstDir: "asc",
        sortValue: (p) => p.display,
        render: (p) =>
          p.slug ? (
            <Link href={`/perps/${encodeURIComponent(p.slug)}`}>
              {p.display}
            </Link>
          ) : (
            <span>{p.display}</span>
          ),
      },
      {
        key: "side",
        label: t("方向"),
        tip: t("看上游给的数量的正负：正的是多头，负的是空头。"),
        firstDir: "asc",
        sortValue: (p) => p.side,
        render: (p) =>
          p.side == null ? (
            <Dash />
          ) : (
            <Tag variant={p.side === "long" ? "up" : "down"}>
              {p.side === "long" ? t("多头") : t("空头")}
            </Tag>
          ),
      },
      {
        key: "size",
        label: t("数量"),
        align: "right",
        sortValue: (p) => p.size,
        render: (p) => num(contractsText(p.size)),
      },
      {
        key: "entry",
        label: t("开仓价"),
        tip: t("上游给的平均开仓价。下面一行是本站最新的标记价。"),
        align: "right",
        sortValue: (p) => p.entryPrice,
        render: (p) => (
          <span className="cell-stack">
            <span>{num(perpsPriceText(p.entryPrice))}</span>
            {p.markPrice != null ? (
              <span className="cell-sub">
                {t("标记 {v}", { v: perpsPriceText(p.markPrice) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "notional",
        label: t("名义价值（本站算）"),
        tip: t(
          "数量 × 本站最新的标记价，美元，是本站算的，不是上游给的。本站不认识这个品种时是「—」。",
        ),
        align: "right",
        sortValue: (p) => p.notional,
        bar: { kind: "amount", value: (p) => p.notional },
        render: (p) => num(usdShort(p.notional)),
      },
      {
        key: "lev",
        label: t("杠杆"),
        tip: t("上游给的这个仓位的杠杆。"),
        align: "right",
        sortValue: (p) => p.leverage,
        render: (p) => (p.leverage == null ? <Dash /> : num(`${p.leverage}×`)),
      },
      {
        key: "liq",
        label: t("估算清算价"),
        tip: t(
          "按开仓价、仓位杠杆和这个品种的最高杠杆估算，不是上游给的数。这是估算。全仓账户的实际清算价取决于账户的全部权益，会和估算不同。",
        ),
        align: "right",
        sortValue: (p) => p.liqPrice,
        render: (p) =>
          p.liqPrice == null ? <Dash /> : num(perpsPriceText(p.liqPrice)),
      },
      {
        key: "pnl",
        label: t("浮盈"),
        tip: t("上游给的未实现盈亏，美元。"),
        align: "right",
        sortValue: (p) => p.unrealizedPnl,
        render: (p) =>
          p.unrealizedPnl == null ? (
            <Dash />
          ) : (
            <span style={{ color: TONE_COLOR[toneOf(p.unrealizedPnl)] }}>
              {signedUsdShort(p.unrealizedPnl)}
            </span>
          ),
      },
      {
        key: "roe",
        label: t("权益回报"),
        tip: t("上游给的这个仓位的权益回报率（return on equity）。"),
        align: "right",
        sortValue: (p) => p.returnOnEquity,
        render: (p) =>
          p.returnOnEquity == null ? (
            <Dash />
          ) : (
            <span style={{ color: TONE_COLOR[toneOf(p.returnOnEquity)] }}>
              {pctChange(p.returnOnEquity)}
            </span>
          ),
      },
    ],
    [t],
  );

  const nowSec = view?.updatedAt ?? Math.floor(Date.now() / 1000);
  const totalNotional = view?.positions
    ? view.positions.reduce((s, p) => s + (p.notional ?? 0), 0)
    : null;

  // 名次走势：最近 60 天，每天一格；没上榜的日子断开。画成负的名次，这样往上是名次变好。
  const rankPoints = useMemo(() => {
    if (!view || view.rankHistory.length === 0) return null;
    const end =
      Date.parse(`${view.boardDay ?? view.rankHistory.at(-1)!.day}T00:00:00Z`) /
      1000;
    const pts: (number | null)[] = Array(RANK_DAYS).fill(null);
    for (const r of view.rankHistory) {
      const i =
        RANK_DAYS -
        1 -
        Math.round((end - Date.parse(`${r.day}T00:00:00Z`) / 1000) / 86_400);
      if (i >= 0 && i < RANK_DAYS) pts[i] = -r.rank;
    }
    return pts;
  }, [view]);

  const eventRow = (e: PerpsEventRow) => (
    <tr key={`${e.ts}|${e.slug}`}>
      <td className="num">{when(e.ts)}</td>
      <td>
        <Link href={`/perps/${encodeURIComponent(e.slug)}`}>{e.display}</Link>
      </td>
      <td>
        <Tag
          variant={
            e.type === "close" || e.type === "reduce"
              ? "default"
              : e.side === "long"
                ? "up"
                : "down"
          }
        >
          {t(PERPS_EVENT_LABEL[e.type])}
        </Tag>{" "}
        <span className="muted">
          {e.side === "long" ? t("多头") : t("空头")}
        </span>
      </td>
      <td className="is-right num">
        {eventSizeText(e.sizeBefore, e.sizeAfter)}
      </td>
      <td className="is-right num">{usdShort(e.notional)}</td>
      <td className="is-right num">{perpsPriceText(e.price)}</td>
    </tr>
  );

  return (
    <main className="ds-main">
      <PageHead
        crumb={<Link href="/perps/leaderboard">{t("永续排行榜")}</Link>}
        title={t("永续钱包 {addr}", { addr: shortAddr(address) })}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "当前仓位和权益是打开这一页时向 Polymarket 永续读的公开持仓，本站缓存 5 分钟；全站每分钟最多读 30 次，用完了要等下一分钟。",
                )}
              </li>
              <li>
                {t(
                  "杠杆是上游给的；上游没有清算价，「估算清算价」是本站按开仓价、杠杆和品种的最高杠杆算的。名义价值是本站用最新的标记价乘数量算的。",
                )}
              </li>
              <li>
                {t(
                  "开平仓是本站从大户仓位榜相邻两轮里比出来的，只有这个地址进过某个品种的前 1,000 仓才会有；名次来自本站每天存的周盈亏榜前 500 名。这一页不发告警、不进战绩。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={
          <>
            <span className="mono" style={{ wordBreak: "break-all" }}>
              {address}
            </span>
            {view?.inPrediction ? (
              <>
                {" · "}
                <Link href={`/wallet/${address}`}>
                  {t("这个地址在预测盘的钱包页")}
                </Link>
              </>
            ) : null}
          </>
        }
      />

      {error ? <LoadError error={error} onRetry={() => void load()} /> : null}
      {!view && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

      {view ? (
        <>
          {view.unavailable ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              <div>
                {view.unavailable === "budget"
                  ? t(
                      "全站这一分钟读上游持仓的次数用完了（每分钟 30 次），{n} 秒后再试。下面是本站已有的记录。",
                      { n: view.retryAfterSec ?? 60 },
                    )
                  : view.unavailable === "backoff"
                    ? t(
                        "上游正在限流，本站先停一会儿，{n} 秒后再试。下面是本站已有的记录。",
                        { n: view.retryAfterSec ?? 60 },
                      )
                    : t("这次没读到上游的持仓。下面是本站已有的记录。")}
              </div>
              {view.error ? <div className="ds-hint">{view.error}</div> : null}
              <button
                type="button"
                className="ds-btn"
                style={{ marginTop: "var(--s-2)" }}
                disabled={loading}
                onClick={() => void load()}
              >
                {t("再试一次")}
              </button>
            </div>
          ) : null}

          <section
            className="kpi kpi--four"
            style={{ marginBottom: "var(--s-5)" }}
          >
            <StatCard label={t("权益")}>
              <div className="kpi-value">
                {view.positions ? usdShort(view.equity) : DASH}
              </div>
              <div className="kpi-sub">
                {view.readAt != null
                  ? t("读于 {ago}", { ago: agoText(view.readAt, nowSec, t) })
                  : t("没读到")}
              </div>
            </StatCard>
            <StatCard label={t("当前仓位")}>
              <div className="kpi-value">
                {view.positions ? count(view.positions.length) : DASH}
              </div>
              <div className="kpi-sub">
                {t("名义价值 {v}", {
                  v: totalNotional == null ? DASH : usdShort(totalNotional),
                })}
              </div>
            </StatCard>
            <StatCard label={t("周盈亏榜名次")}>
              <div className="kpi-value">
                {view.board ? `#${view.board.rank}` : DASH}
              </div>
              <div className="kpi-sub">
                {view.board
                  ? t("周盈亏 {v}", { v: signedUsdShort(view.board.pnl) })
                  : view.boardDay
                    ? t("{day} 不在前 500 名", { day: dayText(view.boardDay) })
                    : t("本站还没存过周盈亏榜")}
              </div>
            </StatCard>
            <StatCard label={t("近 60 天名次")}>
              <div className="kpi-value">
                {rankPoints ? (
                  <Sparkline
                    points={rankPoints}
                    width={140}
                    height={30}
                    label={t(
                      "这个地址近 60 天在周盈亏榜上的名次，往上是名次变好",
                    )}
                  />
                ) : (
                  DASH
                )}
              </div>
              <div className="kpi-sub">
                {view.rankHistory.length
                  ? t("{n} 天上榜，最好 #{best}", {
                      n: view.rankHistory.length,
                      best: Math.min(...view.rankHistory.map((r) => r.rank)),
                    })
                  : t("近 60 天没进过前 500 名")}
              </div>
            </StatCard>
          </section>

          <h2 className="perps-h2">{t("当前仓位")}</h2>
          {view.coverageGap ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-3)" }}
            >
              {view.coverageGap.metadata
                ? t("上游说这次没拿到品种信息，下面的持仓可能不全。")
                : t(
                    "上游说这次没读到 {list} 的持仓：下面没列出，不等于没有仓位。",
                    {
                      list: view.coverageGap.instruments.join(
                        lang === "en" ? ", " : "、",
                      ),
                    },
                  )}
            </div>
          ) : null}
          <DataTable<PerpsWalletPosition>
            id="perps-wallet-positions"
            ariaLabel={t("当前仓位")}
            columns={columns}
            rows={view.positions ?? []}
            rowKey={(p) => `${p.instrumentId ?? p.display}|${p.side}`}
            sort={sort}
            onSort={setSort}
            exportable={false}
            empty={
              <div className="ds-empty">
                {view.positions == null
                  ? t("这次没读到上游的持仓。")
                  : t("这个地址现在没有永续仓位。")}
              </div>
            }
            footer={
              view.readAt != null ? (
                <div className="note-strip">
                  {view.cached
                    ? t("持仓读于 {ago}（本站缓存 5 分钟）。", {
                        ago: agoText(view.readAt, nowSec, t),
                      })
                    : t("持仓刚刚读的。")}
                  {lang === "en" ? " " : ""}
                  {t("杠杆是上游给的，估算清算价是本站算的。")}
                  <LiqCaveats perAccount />
                </div>
              ) : undefined
            }
          />

          <Panel
            title={t("本站记下的开平仓（近 90 天）")}
            className="pw-events pwl-events"
            note={t(
              "数量是净合约数，多头记正、空头记负；价格是认出事件那一轮的标记价。最多列最近 100 条。",
            )}
          >
            {view.events.length === 0 ? (
              <PanelEmpty>
                {t(
                  "近 90 天本站没认出这个地址的开平仓：只有进过某个品种前 1,000 仓的地址才有。",
                )}
              </PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("时间")}</th>
                      <th scope="col">{t("品种")}</th>
                      <th scope="col">{t("动作")}</th>
                      <th scope="col" className="is-right">
                        {t("数量变化")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("名义价值")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("标记价")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>{view.events.map(eventRow)}</tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      ) : null}
    </main>
  );
}
