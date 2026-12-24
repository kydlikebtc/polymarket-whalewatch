"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  NewBoardHours,
  NewMarketRow,
  NewMarketsBoard,
} from "../../lib/newMarketsBoard";
import { Sparkline } from "../charts/Sparkline";
import { count, DASH, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { MoreRows } from "../table/MoreRows";
import { useRowPager } from "../table/rowPager";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { agoText, firstTradeText, pathSummary } from "./newView";

// 新盘雷达（Y13，T36，2026-12-18）：最近 24 小时（或 6 小时）Polymarket 新上线的市场，各自的首批大单、进场的新钱包、
// 第一小时的价格路径。新盘来自市场 WebSocket 的 new_market 推送（lib/newMarkets.ts），大单来自本站告警。
// 数全部来自本地：/api/new-markets（lib/newMarketsBoard.ts）。每 60 秒拉一次。推送「新盘首批大单」默认关。

const REFRESH_MS = 60_000;

export default function NewMarketsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState<NewMarketsBoard | null>(null);
  const pager = useRowPager(view?.rows.length ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [hours, setHours] = useState<NewBoardHours>(24);
  const [bigOnly, setBigOnly] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const seq = useRef(0);

  const query = useMemo(() => {
    const pairs: [string, string][] = [];
    if (hours !== 24) pairs.push(["hours", String(hours)]);
    if (bigOnly) pairs.push(["big", "1"]);
    return buildQueryString(pairs);
  }, [hours, bigOnly]);

  const load = useCallback(async () => {
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/new-markets${query}`);
      const j = (await res.json()) as NewMarketsBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setView(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [query, locale, hydrated]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("hours") === "6") setHours(6);
    if (q.get("big") === "1") setBigOnly(true);
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (hydrated) replaceUrlQuery(query);
  }, [query, hydrated]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const row = (r: NewMarketRow) => {
    const now = view?.readAt ?? r.firstSeen;
    const ps = pathSummary(r.path);
    return (
      <tr key={r.conditionId}>
        <td>
          <div className="cell-stack cell-stack--start">
            <Link href={`/market/${r.conditionId}`}>{r.title}</Link>
            <span className="muted">
              {r.eventSlug ? (
                <Link href={`/event/${encodeURIComponent(r.eventSlug)}`}>
                  {r.eventTitle ?? r.eventSlug}
                </Link>
              ) : null}
              {r.category ? ` · ${r.category}` : ""}
            </span>
          </div>
        </td>
        <td className="num" title={when(r.firstSeen)} data-label={t("上线")}>
          {agoText(now - r.firstSeen, t)}
          {r.resolvedAt != null ? (
            <div>
              <Tag variant="default">
                {t("已结算")}
                {r.winningOutcome ? ` · ${r.winningOutcome}` : ""}
              </Tag>
            </div>
          ) : null}
        </td>
        <td
          className={
            r.firstTrades.length === 0 ? "col-desktop" : "pc-full pc-last"
          }
          data-label={t("首批大单")}
        >
          {r.firstTrades.length === 0 ? (
            <span className="faint">{DASH}</span>
          ) : (
            <div className="cell-stack cell-stack--start">
              {r.firstTrades.map((x) => (
                <span key={`${x.ts}|${x.wallet}|${x.usd}`}>
                  {firstTradeText(x, r.firstSeen, t)}
                  {x.smart ? (
                    <>
                      {" "}
                      <Tag variant="brand">{t("聪明钱")}</Tag>
                    </>
                  ) : null}
                  {x.fresh ? (
                    <>
                      {" "}
                      <Tag variant="default">{t("新钱包")}</Tag>
                    </>
                  ) : null}
                </span>
              ))}
              {r.bigCount > r.firstTrades.length ? (
                <span className="muted">
                  {t("24 小时内共 {n} 笔 · {usd}", {
                    n: count(r.bigCount),
                    usd: usdShort(r.bigUsd),
                  })}
                </span>
              ) : null}
            </div>
          )}
        </td>
        <td
          className={`is-right num${r.wallets === 0 ? " col-desktop" : ""}`}
          data-label={t("新钱包 / 钱包")}
        >
          {r.wallets === 0 ? (
            <span className="faint">{DASH}</span>
          ) : (
            `${count(r.freshWallets)} / ${count(r.wallets)}`
          )}
        </td>
        <td
          className={ps == null ? "col-desktop" : "pc-wide"}
          data-label={t("第一小时")}
        >
          <div className="cell-stack cell-stack--start">
            <Sparkline
              points={r.path}
              total={61}
              minRange={0.05}
              flatWithin={0.005}
              label={t("上线第一小时的价格走势")}
            />
            {ps ? (
              <span className="muted num">
                {ps.from} → {ps.to}
                {r.pathOpen ? ` · ${t("还在记")}` : ""}
                {r.pathSource === "snapshot" ? ` · ${t("5 分钟线")}` : ""}
              </span>
            ) : null}
          </div>
        </td>
        <td className="is-right num" data-label={t("现价")}>
          {r.price != null ? `${Math.round(r.price * 1000) / 10}¢` : DASH}
        </td>
        <td className="is-right num" data-label={t("24 小时成交")}>
          {r.vol24 != null ? usdShort(r.vol24) : DASH}
        </td>
      </tr>
    );
  };

  const feed = view?.feed ?? null;
  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("新盘雷达")}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "新盘是本站从 Polymarket 市场实时推送（new_market）里看到的上线时刻；本站没连着的那段时间上线的市场不在这里。5 分钟、15 分钟、整点、4 小时这类短周期涨跌盘一天上千个，不列。",
                )}
              </li>
              <li>
                {t(
                  "首批大单是本站告警门槛以上的成交（和首页大单流同一份），不是全部成交；进场的新钱包只数打出这些大单的钱包：第一笔活动离这一笔不到 7 天，或到现在一共只做过不超过 5 个市场。没读过年龄的钱包不算，所以是下限。",
                )}
              </li>
              <li>
                {t(
                  "第一小时的价格是首个结果（一般是 Yes）每分钟的买一卖一中间价（价差超过 10¢ 时用成交价），价不变就没有新读数，往后补齐；本站没跟上的，用行情快照的 5 分钟线补（只有进过全站前 1,000 的市场才有）。",
                )}
              </li>
              <li>{t("只陈述读数，不推断意图。不进战绩，不是交易建议。")}</li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "Polymarket 新上线的市场，谁先进场：上线后的首批大单、进场的新钱包、第一小时的价格怎么走。",
        )}
        actions={
          <RefreshControl
            updatedAt={updatedAt}
            loading={loading}
            failed={error != null}
            auto={auto}
            onAutoChange={setAuto}
            intervalLabel={t("每 60 秒自动刷新")}
            onRefresh={() => void load()}
          />
        }
      />

      {error ? (
        <LoadError
          error={error}
          staleAt={view ? updatedAt : null}
          autoRetry={auto}
          onRetry={() => void load()}
        />
      ) : null}
      {!view && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

      {view ? (
        <>
          <section
            className="kpi kpi--four"
            style={{ marginBottom: "var(--s-5)" }}
          >
            <StatCard label={t("新盘")}>
              <div className="kpi-value">{count(view.total)}</div>
              <div className="kpi-sub">
                {hours === 6 ? t("最近 6 小时") : t("最近 24 小时")}
              </div>
            </StatCard>
            <StatCard label={t("有首批大单的")}>
              <div className="kpi-value">{count(view.withBig)}</div>
              <div className="kpi-sub">{t("上线 24 小时内")}</div>
            </StatCard>
            <StatCard label={t("实时推送")}>
              <div className="kpi-value">
                {feed == null
                  ? t("没开")
                  : feed.stale
                    ? t("状态过旧")
                    : feed.connected
                      ? t("连着")
                      : t("重连中")}
              </div>
              <div className="kpi-sub">
                {feed?.startedAt != null
                  ? t("这次从 {time} 开始听", { time: when(feed.startedAt) })
                  : t("没有连接状态")}
              </div>
            </StatCard>
            <StatCard label={t("新盘首批大单推送")}>
              <div className="kpi-value">
                {view.alertsOpen ? t("开着") : t("关着")}
              </div>
              <div className="kpi-sub">
                <Link href="/me?tab=monitoring#new-market-alerts">
                  {t("在个人页设提醒")}
                </Link>
              </div>
            </StatCard>
          </section>

          <Panel
            title={t("新上线的市场")}
            note={t(
              "按上线时刻倒序，最多 200 个。「新钱包 / 钱包」数的是打出首批大单的钱包。点市场名看市场卡。",
            )}
          >
            <div className="pw-filters">
              <Segmented<NewBoardHours>
                ariaLabel={t("时间窗")}
                options={[
                  { value: 24, label: t("24 小时") },
                  { value: 6, label: t("6 小时") },
                ]}
                value={hours}
                onChange={setHours}
              />
              <Segmented<"all" | "big">
                ariaLabel={t("范围")}
                options={[
                  { value: "all", label: t("全部新盘") },
                  { value: "big", label: t("只看有大单的") },
                ]}
                value={bigOnly ? "big" : "all"}
                onChange={(v) => setBigOnly(v === "big")}
              />
            </div>
            {view.rows.length === 0 ? (
              <PanelEmpty>
                {feed == null
                  ? t(
                      "这段时间没有记到新盘：引擎还没开这条实时推送，或刚开不久。",
                    )
                  : t("这段时间没有符合筛选的新盘。")}
              </PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table nm-table phone-cards">
                  <thead>
                    <tr>
                      <th scope="col">{t("市场")}</th>
                      <th scope="col">{t("上线")}</th>
                      <th scope="col">{t("首批大单")}</th>
                      <th scope="col" className="is-right">
                        {t("新钱包 / 钱包")}
                      </th>
                      <th scope="col">{t("第一小时")}</th>
                      <th scope="col" className="is-right">
                        {t("现价")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("24 小时成交")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>{view.rows.slice(0, pager.limit).map(row)}</tbody>
                </table>
              </div>
            )}
            <MoreRows pager={pager} />
          </Panel>

          <div className="note-strip">
            <div>
              {t("「—」是没有读数，不是 0。")}{" "}
              <Link href="/trades">{t("大单流")} →</Link>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}
