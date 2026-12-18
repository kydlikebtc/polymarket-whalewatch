"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PERPS_CATEGORY_LABEL } from "../../../lib/perps/categories";
import {
  PERPS_LEVERAGE_FLOORS,
  type PerpsEventRow,
  type PerpsWhaleRow,
  type PerpsWhalesView,
} from "../../../lib/perps/whales";
import {
  count,
  pctChange,
  signedUsdShort,
  toneOf,
  TONE_COLOR,
  usdShort,
} from "../../format";
import { Panel, PanelEmpty } from "../../home/Panel";
import { useLang } from "../../i18n";
import { agoText, Dash, num } from "../../markets/marketColumns";
import { DataTable, type DataColumn } from "../../table/DataTable";
import type { SortState } from "../../table/tableModel";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../../ui";
import { buildQueryString, replaceUrlQuery } from "../../urlQuery";
import { LiqCaveats } from "../LiqCaveats";
import { perpsPriceText } from "../perpsView";
import {
  contractsText,
  eventSizeText,
  leverageText,
  PERPS_EVENT_LABEL,
  pnlShare,
  shortAddr,
} from "../whalesView";

// 永续大户仓位（Y8，T29，2026-12-17）：全站各品种最近一轮的大户仓位，按名义价值排，可按品种、方向、
// 杠杆过滤；下面是最近 24 小时从相邻两轮里认出来的开仓、加仓、减仓、平仓、反手。
// 数全部来自本地：/api/perps/whales（lib/perps/whales.ts；事件在 lib/perps/events.ts）。每 60 秒拉一次。
// 只展示：不推送（推送是 T30，默认关）、不进战绩、不进数据接口和 CSV。

const REFRESH_MS = 60_000;
const DEFAULT_SORT: SortState = { key: "notional", dir: "desc" };
type SideFilter = "all" | "long" | "short";
type LevFilter = 0 | (typeof PERPS_LEVERAGE_FLOORS)[number];

function SideBadge({ side }: { side: "long" | "short" }) {
  const { t } = useLang();
  return (
    <Tag variant={side === "long" ? "up" : "down"}>
      {side === "long" ? t("多头") : t("空头")}
    </Tag>
  );
}

export default function PerpsWhalesPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState<PerpsWhalesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [inst, setInst] = useState<string>("");
  const [side, setSide] = useState<SideFilter>("all");
  const [lev, setLev] = useState<LevFilter>(0);
  const [hydrated, setHydrated] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const seq = useRef(0);

  const query = useMemo(() => {
    const pairs: [string, string][] = [];
    if (inst) pairs.push(["instrument", inst]);
    if (side !== "all") pairs.push(["side", side]);
    if (lev) pairs.push(["lev", String(lev)]);
    return buildQueryString(pairs);
  }, [inst, side, lev]);

  const load = useCallback(async () => {
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/perps/whales${query}`);
      const j = (await res.json()) as PerpsWhalesView & { error?: string };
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
    const i = q.get("instrument");
    if (i && /^[a-z0-9._-]{1,40}$/.test(i)) setInst(i);
    const s = q.get("side");
    if (s === "long" || s === "short") setSide(s);
    const l = Number(q.get("lev"));
    if ((PERPS_LEVERAGE_FLOORS as readonly number[]).includes(l))
      setLev(l as LevFilter);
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

  const columns = useMemo<DataColumn<PerpsWhaleRow>[]>(
    () => [
      {
        key: "account",
        label: t("地址"),
        locked: true,
        card: "head",
        firstDir: "asc",
        sortValue: (r) => r.account,
        render: (r) => (
          <span className="cell-stack cell-stack--start" title={r.account}>
            <span className="mono">{shortAddr(r.account)}</span>
            {r.rank != null ? (
              <span className="cell-sub">
                {t("上游榜第 {n}", { n: r.rank })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "inst",
        label: t("品种"),
        firstDir: "asc",
        sortValue: (r) => r.display,
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
              {r.display}
            </Link>
            <span className="cell-sub">
              {t(PERPS_CATEGORY_LABEL[r.category])}
            </span>
          </span>
        ),
      },
      {
        key: "side",
        label: t("方向"),
        firstDir: "asc",
        sortValue: (r) => r.side,
        render: (r) => <SideBadge side={r.side} />,
      },
      {
        key: "lev",
        label: t("杠杆"),
        tip: t("上游仓位榜给的杠杆；没给是「—」，按杠杆过滤时不算进去。"),
        align: "right",
        sortValue: (r) => r.leverage,
        render: (r) => num(leverageText(r.leverage)),
      },
      {
        key: "entry",
        label: t("开仓价"),
        tip: t("这个仓位的平均开仓价。下面一行是品种现在的标记价。"),
        align: "right",
        sortValue: (r) => r.entryPrice,
        render: (r) => (
          <span className="cell-stack">
            <span>{num(perpsPriceText(r.entryPrice))}</span>
            <span className="cell-sub">
              {t("标记 {v}", { v: perpsPriceText(r.markPrice) })}
            </span>
          </span>
        ),
      },
      {
        key: "liq",
        label: t("估算清算价"),
        tip: t(
          "按开仓价、杠杆和这个品种的最高杠杆估算，不是上游给的数；下面一行是离标记价多远。这是估算。只包含每个品种的前 1,000 仓。全仓账户的实际清算价取决于账户的全部权益，会和估算不同。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) => r.liqPrice,
        render: (r) => {
          if (r.liqPrice == null) return <Dash />;
          const d =
            r.markPrice != null && r.markPrice > 0
              ? (r.liqPrice - r.markPrice) / r.markPrice
              : null;
          return (
            <span className="cell-stack">
              <span>{num(perpsPriceText(r.liqPrice))}</span>
              {d != null ? (
                <span className="cell-sub">
                  {t("距标记 {v}", { v: pctChange(d) })}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "notional",
        label: t("名义价值"),
        tip: t("仓位合约数 × 标记价，美元。下面一行是合约数。"),
        align: "right",
        sortValue: (r) => r.notional,
        bar: { kind: "amount", value: (r) => r.notional },
        render: (r) => (
          <span className="cell-stack">
            <span>{num(usdShort(r.notional))}</span>
            <span className="cell-sub">{contractsText(r.size)}</span>
          </span>
        ),
      },
      {
        key: "pnl",
        label: t("浮盈"),
        tip: t(
          "上游给的未实现盈亏，美元。下面一行是占名义价值的比例（不是占保证金的收益率）。",
        ),
        align: "right",
        sortValue: (r) => r.unrealizedPnl,
        render: (r) => {
          if (r.unrealizedPnl == null) return <Dash />;
          const share = pnlShare(r.unrealizedPnl, r.notional);
          return (
            <span className="cell-stack">
              <span style={{ color: TONE_COLOR[toneOf(r.unrealizedPnl)] }}>
                {signedUsdShort(r.unrealizedPnl)}
              </span>
              {share != null ? (
                <span className="cell-sub">{pctChange(share)}</span>
              ) : null}
            </span>
          );
        },
      },
    ],
    [t],
  );

  const eventRow = (e: PerpsEventRow) => (
    <tr key={`${e.ts}|${e.slug}|${e.account}`}>
      <td className="num">{when(e.ts)}</td>
      <td>
        <Link href={`/perps/${encodeURIComponent(e.slug)}`}>{e.display}</Link>
      </td>
      <td className="mono" title={e.account}>
        {shortAddr(e.account)}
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

  const nowSec = view?.updatedAt ?? Math.floor(Date.now() / 1000);
  const partial =
    view?.readsOk != null &&
    view.readsTotal != null &&
    view.readsOk < view.readsTotal;
  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("永续大户仓位")}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "仓位来自 Polymarket 永续公开的大户仓位榜：本站每 5 分钟把每个品种读一轮，每个品种上游只给前 1,000 仓。这里是最近一轮，全站各品种按名义价值排。",
                )}
              </li>
              <li>
                {t(
                  "开平仓是拿相邻两轮比出来的：之前没有现在有是开仓，同一方向多了或少了 10% 以上是加仓或减仓，之前有现在没有是平仓，方向变了是反手。",
                )}
              </li>
              <li>
                {t(
                  "防误报：某个品种在这一轮或上一轮没读全，这个品种这一轮不出任何事件；上游的仓位多于 1,000 时，一个仓位挤进或掉出前 1,000 会看起来像开仓或平仓，所以那时开仓、平仓只认名义价值 ≥ $50,000 且 ≥ 第 1,000 名两倍的仓位。",
                )}
              </li>
              <li>
                {t(
                  "只陈述动作，不推断意图。这一页不发告警、不进战绩，永续数据也不进数据接口和 CSV 导出。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "全站永续合约最大的仓位：谁、在哪个品种、多还是空、多少杠杆、浮盈多少，和最近 24 小时的开仓、加仓、减仓、平仓、反手。",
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

      {view && view.round == null ? (
        <div className="ds-empty">
          {t(
            "还没有大户仓位。引擎的永续采集循环每 5 分钟读一轮，第一轮读完以后这里就有。",
          )}
        </div>
      ) : null}

      {view && view.round != null ? (
        <>
          {view.stale ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t(
                "大户仓位停在 {ago}，表里是那一轮的数。采集恢复之后这里会自己接上。",
                { ago: agoText(view.round, nowSec, t) },
              )}
            </div>
          ) : null}
          {partial ? (
            <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
              {t(
                "最近一轮 {total} 个品种里有 {n} 个没读全：表里没有它们的仓位，这一轮也不出它们的开平仓事件。",
                {
                  total: view.readsTotal!,
                  n: view.readsTotal! - view.readsOk!,
                },
              )}
            </div>
          ) : null}

          <section
            className="kpi kpi--four"
            style={{ marginBottom: "var(--s-5)" }}
          >
            <StatCard label={t("仓位数")}>
              <div className="kpi-value">{count(view.matched)}</div>
              <div className="kpi-sub">
                {view.matched > view.rows.length
                  ? t("表里列名义价值最大的 {n} 个", {
                      n: count(view.rows.length),
                    })
                  : t("符合筛选的全部")}
              </div>
            </StatCard>
            <StatCard label={t("多头名义合计")}>
              <div className="kpi-value" style={{ color: TONE_COLOR.up }}>
                {usdShort(view.longUsd)}
              </div>
              <div className="kpi-sub">{t("符合筛选的多头仓位")}</div>
            </StatCard>
            <StatCard label={t("空头名义合计")}>
              <div className="kpi-value" style={{ color: TONE_COLOR.down }}>
                {usdShort(view.shortUsd)}
              </div>
              <div className="kpi-sub">{t("符合筛选的空头仓位")}</div>
            </StatCard>
            <StatCard label={t("最近一轮")}>
              <div className="kpi-value">{agoText(view.round, nowSec, t)}</div>
              <div className="kpi-sub">
                {view.readsTotal != null
                  ? t("{ok} / {n} 个品种读全", {
                      ok: view.readsOk!,
                      n: view.readsTotal,
                    })
                  : t("每 5 分钟一轮")}
              </div>
            </StatCard>
          </section>

          <DataTable<PerpsWhaleRow>
            id="perps-whales"
            ariaLabel={t("永续大户仓位")}
            columns={columns}
            rows={view.rows}
            rowKey={(r) => `${r.slug}|${r.account}|${r.side}`}
            sort={sort}
            onSort={setSort}
            cap={300}
            capNarrow={40}
            exportable={false}
            empty={<div className="ds-empty">{t("没有符合筛选的仓位。")}</div>}
            toolbar={
              <div className="pw-filters">
                <label className="pw-filters__inst">
                  <span className="muted">{t("品种")}</span>{" "}
                  <select
                    className="ds-input"
                    value={inst}
                    onChange={(e) => setInst(e.target.value)}
                  >
                    <option value="">{t("全部")}</option>
                    {view.instruments.map((i) => (
                      <option key={i.slug} value={i.slug}>
                        {i.display}
                      </option>
                    ))}
                  </select>
                </label>
                <Segmented<SideFilter>
                  ariaLabel={t("方向")}
                  options={[
                    { value: "all", label: t("全部") },
                    { value: "long", label: t("多头") },
                    { value: "short", label: t("空头") },
                  ]}
                  value={side}
                  onChange={setSide}
                />
                <Segmented<LevFilter>
                  ariaLabel={t("杠杆")}
                  options={[
                    { value: 0, label: t("任意杠杆") },
                    ...PERPS_LEVERAGE_FLOORS.map((n) => ({
                      value: n,
                      label: `≥${n}×`,
                    })),
                  ]}
                  value={lev}
                  onChange={setLev}
                />
              </div>
            }
          />

          <Panel
            title={t("最近 24 小时开平仓")}
            className="pw-events"
            note={
              <>
                <div>
                  {t(
                    "数量是净合约数，多头记正、空头记负；价格是认出事件那一轮的标记价。跟着上面的品种和方向筛选，不跟杠杆。",
                  )}
                </div>
                <div>
                  {view.eventsSince != null
                    ? t("本站从 {time} 开始认开平仓。", {
                        time: when(view.eventsSince),
                      })
                    : t("要读满两轮大户仓位才有第一批事件。")}
                </div>
              </>
            }
          >
            {view.events.length === 0 ? (
              <PanelEmpty>{t("最近 24 小时没有符合筛选的开平仓。")}</PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("时间")}</th>
                      <th scope="col">{t("品种")}</th>
                      <th scope="col">{t("地址")}</th>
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

          <div className="note-strip">
            <div>
              {t("「—」是没有读数，不是 0。大户仓位读于 {ago}。", {
                ago: agoText(view.round, nowSec, t),
              })}
            </div>
            <div>{t("关于「估算清算价」：")}</div>
            <LiqCaveats />
          </div>
        </>
      ) : null}
    </main>
  );
}
