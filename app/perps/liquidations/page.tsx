"use client";

import Link from "../../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PERPS_BIG_MAX_PAGE,
  PERPS_BIG_MIN_USD,
  PERPS_BIG_PAGE,
  PERPS_LIQ_LAG_SEC,
  PERPS_LIQ_LATEST,
  type PerpsLiqView,
  type PerpsLiqWindow,
} from "../../../lib/perps/liqBoard";
import type { PerpsTradeSide } from "../../../lib/perps/trades";
import { FlowBars } from "../../charts/FlowBars";
import { count, DASH, TONE_COLOR, usdShort } from "../../format";
import { Panel, PanelEmpty } from "../../home/Panel";
import { useLang } from "../../i18n";
import { agoText } from "../../markets/marketColumns";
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
import {
  LIQ_BAR_WIDTHS,
  liqBuckets,
  liqDayTicks,
  type LiqBarWidth,
} from "../liqView";
import { perpsPriceText } from "../perpsView";

// 上游标出的永续爆仓（Z6，2026-12-18）：Z5 每 2 分钟读一轮的成交流水里，上游打了爆仓标记的成交（只有保险基金接管
// 的那部分，是下限）。上面是近 24 小时的合计和全站多空爆仓柱（1 / 4 / 24 小时一根，近 7 天），中间是各品种近 24
// 小时的排行和最新 50 笔爆仓，下面是 ≥ $50,000 的大额成交（品种、主动方、金额、时间窗、翻页写在地址里，只管这一张表）。
// 数全部来自本地：/api/perps/liquidations（lib/perps/liqBoard.ts）。每 60 秒拉一次。

const REFRESH_MS = 60_000;
type SideFilter = "all" | PerpsTradeSide;
type MinFilter = (typeof PERPS_BIG_MIN_USD)[number];

export default function PerpsLiquidationsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState<PerpsLiqView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [width, setWidth] = useState<LiqBarWidth>(4);
  const [inst, setInst] = useState("");
  const [side, setSide] = useState<SideFilter>("all");
  const [min, setMin] = useState<MinFilter>(PERPS_BIG_MIN_USD[0]);
  const [hours, setHours] = useState<PerpsLiqWindow>(24);
  const [page, setPage] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const seq = useRef(0);

  const query = useMemo(() => {
    const pairs: [string, string][] = [];
    if (inst) pairs.push(["instrument", inst]);
    if (side !== "all") pairs.push(["side", side]);
    if (min !== PERPS_BIG_MIN_USD[0]) pairs.push(["min", String(min)]);
    if (hours !== 24) pairs.push(["window", String(hours)]);
    if (page) pairs.push(["page", String(page)]);
    return buildQueryString(pairs);
  }, [inst, side, min, hours, page]);

  const load = useCallback(async () => {
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/perps/liquidations${query}`);
      const j = (await res.json()) as PerpsLiqView & { error?: string };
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
    const i = q.get("instrument")?.toLowerCase();
    if (i && /^[a-z0-9._-]{1,40}$/.test(i)) setInst(i);
    const s = q.get("side");
    if (s === "long" || s === "short") setSide(s);
    const m = Number(q.get("min"));
    if ((PERPS_BIG_MIN_USD as readonly number[]).includes(m))
      setMin(m as MinFilter);
    if (q.get("window") === "168") setHours(168);
    const p = Number(q.get("page"));
    if (Number.isInteger(p) && p > 0) setPage(Math.min(p, PERPS_BIG_MAX_PAGE));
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

  // 换过滤条件回到第一页。
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(0);
    };

  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const dayLabel = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
    });

  const buckets = useMemo(
    () => (view ? liqBuckets(view.hours, width) : []),
    [view, width],
  );
  const ticks = useMemo(() => liqDayTicks(buckets), [buckets]);
  const sideTag = (s: PerpsTradeSide) => (
    <Tag variant={s === "long" ? "up" : "down"}>
      {s === "long" ? t("多头") : t("空头")}
    </Tag>
  );

  const nowSec = view?.updatedAt ?? 0;
  const partialDay = view?.since != null && view.since > nowSec - 86_400;
  const pages = view
    ? Math.min(
        Math.ceil(view.big.matched / PERPS_BIG_PAGE),
        PERPS_BIG_MAX_PAGE + 1,
      )
    : 0;

  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("上游标出的永续爆仓")}
        aside={
          <CaveatChip label={t("下限 · 研究读数")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "上游只给保险基金接管（backstop）的成交打爆仓标记；盘口上的普通强平和自动减仓没有标记，不在这里。所以这里每个爆仓数都是下限。",
                )}
              </li>
              <li>
                {t(
                  "被强平的是哪边按成交价对标记价判断：低于标记价是多头，高于是空头。11-13 起爆仓按每块不超过 $10 万分批平，一次大爆仓会是一串小成交。",
                )}
              </li>
              <li>
                {t(
                  "成交每 2 分钟读一轮：24 小时成交额前 8 的品种每轮读，其余每 10 分钟。读得慢只会晚，不会少。",
                )}
              </li>
              <li>
                {t(
                  "只陈述上游标出的成交，不推断谁被强平。不进战绩和 CSV 导出；爆仓明细和每小时汇总在数据接口里有（接入文档 §28）。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={
          <>
            {t(
              "Polymarket 永续成交流水里上游标了爆仓的成交：全站多空爆仓、各品种近 24 小时的排行、最新爆仓，和 ≥ $50,000 的大额成交。",
            )}{" "}
            {view?.pushOpen ? (
              <Link href="/me?tab=monitoring#perps-liq">
                {t("爆仓提醒开着：在个人页设提醒")} →
              </Link>
            ) : view ? (
              t("爆仓提醒还没开放。")
            ) : null}
          </>
        }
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

      {view && view.since == null ? (
        <div className="ds-empty">
          {t(
            "还没有记录：成交与爆仓每 2 分钟读一轮，引擎开着的话几分钟后出第一批。",
          )}
        </div>
      ) : null}

      {view && view.since != null ? (
        <>
          <section
            className="kpi kpi--four"
            style={{ marginBottom: "var(--s-5)" }}
          >
            <StatCard label={t("多头爆仓 · 24 小时")}>
              <div className="kpi-value" style={{ color: TONE_COLOR.up }}>
                {usdShort(view.day.longUsd)}
              </div>
              <div className="kpi-sub">
                {t("近 7 天 {usd}", { usd: usdShort(view.week.longUsd) })}
              </div>
            </StatCard>
            <StatCard label={t("空头爆仓 · 24 小时")}>
              <div className="kpi-value" style={{ color: TONE_COLOR.down }}>
                {usdShort(view.day.shortUsd)}
              </div>
              <div className="kpi-sub">
                {t("近 7 天 {usd}", { usd: usdShort(view.week.shortUsd) })}
              </div>
            </StatCard>
            <StatCard label={t("爆仓笔数 · 24 小时")}>
              <div className="kpi-value">{count(view.day.count)}</div>
              <div className="kpi-sub">
                {view.day.largestUsd != null
                  ? t("最大一笔 {usd}", { usd: usdShort(view.day.largestUsd) })
                  : t("近 24 小时没有")}
              </div>
            </StatCard>
            <StatCard label={t("成交读到")}>
              <div className="kpi-value">
                {view.lastReadAt != null
                  ? agoText(view.lastReadAt, nowSec, t)
                  : DASH}
              </div>
              <div className="kpi-sub">
                {partialDay
                  ? t("本站从 {time} 开始读，不满 24 小时", {
                      time: when(view.since),
                    })
                  : t("每 2 分钟一轮")}
              </div>
            </StatCard>
          </section>

          <Panel
            title={t("全站多空爆仓")}
            tools={
              <Segmented<LiqBarWidth>
                ariaLabel={t("每根柱")}
                options={LIQ_BAR_WIDTHS.map((w) => ({
                  value: w,
                  label:
                    w === 1
                      ? t("1 小时")
                      : w === 4
                        ? t("4 小时")
                        : t("24 小时"),
                }))}
                value={width}
                onChange={setWidth}
              />
            }
            note={
              <>
                <div>
                  {t(
                    "绿色朝上是多头被强平的名义额，红色朝下是空头；按成交时刻归到你所在时区的小时和日子，近 7 天。浅色的一段没走完或者有没读到的小时：数是下限。",
                  )}
                </div>
                <div>
                  {t("本站从 {time} 开始读成交。", {
                    time: when(view.since),
                  })}
                </div>
              </>
            }
          >
            {buckets.every((b) => !b.buy && !b.sell) ? (
              <PanelEmpty>
                {t("近 7 天本站读到的成交里没有上游标出的爆仓。")}
              </PanelEmpty>
            ) : (
              <FlowBars
                from={buckets[0].t0}
                to={buckets[buckets.length - 1].t1}
                periods={buckets}
                axis={(v) => usdShort(v)}
                upLabel={t("多头")}
                downLabel={t("空头")}
                ariaLabel={t(
                  "全站多空爆仓，{n} 段，近 24 小时多头 {l}、空头 {s}。用左右方向键逐段查看。",
                  {
                    n: buckets.length,
                    l: usdShort(view.day.longUsd),
                    s: usdShort(view.day.shortUsd),
                  },
                )}
                ticks={ticks}
                tickSteps={[1, 2, 6, 24]}
                tickLabel={(i) => dayLabel(buckets[i].t0)}
                tip={(i) => {
                  const b = buckets[i];
                  return (
                    <>
                      <div className="lag-tip__value">
                        {width === 24
                          ? dayLabel(b.t0)
                          : `${when(b.t0)} – ${new Date(b.t1 * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false })}`}
                      </div>
                      {b.buy == null ? (
                        <div className="ds-hint">{t("这一段本站没读到")}</div>
                      ) : (
                        <>
                          <div>{t("多头 {v}", { v: usdShort(b.buy) })}</div>
                          <div>{t("空头 {v}", { v: usdShort(b.sell) })}</div>
                          <div>{t("{n} 笔", { n: count(b.count) })}</div>
                          {b.partial ? (
                            <div className="ds-hint">
                              {t("这一段没走完或有没读到的小时：数是下限")}
                            </div>
                          ) : null}
                        </>
                      )}
                    </>
                  );
                }}
              />
            )}
          </Panel>

          <Panel
            title={t("各品种近 24 小时")}
            note={
              <>
                <div>
                  {t(
                    "近 24 小时有上游标出爆仓的品种，按多空合计从大到小。点品种名看它的估算清算地图和实际爆仓。",
                  )}
                </div>
                {view.lagging.length > 0 ? (
                  <div style={{ color: TONE_COLOR.down }}>
                    {t(
                      "这几个品种超过 {min} 分钟没读到成交，数可能偏少：{list}",
                      {
                        min: PERPS_LIQ_LAG_SEC / 60,
                        list:
                          view.lagging
                            .slice(0, 12)
                            .map((r) => r.display)
                            .join(lang === "en" ? ", " : "、") +
                          (view.lagging.length > 12
                            ? lang === "en"
                              ? " …"
                              : " 等"
                            : ""),
                      },
                    )}
                  </div>
                ) : null}
              </>
            }
          >
            {view.ranking.length === 0 ? (
              <PanelEmpty>{t("近 24 小时没有上游标出的爆仓。")}</PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("品种")}</th>
                      <th scope="col" className="is-right">
                        {t("多头爆仓")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("空头爆仓")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("笔数")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("最大一笔")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("最近一笔")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.ranking.map((r) => (
                      <tr key={r.slug}>
                        <td>
                          <span className="cell-inline">
                            <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
                              {r.display}
                            </Link>
                            {view.lagging.some((x) => x.slug === r.slug) ? (
                              <Tag variant="down">{t("采集慢了")}</Tag>
                            ) : null}
                          </span>
                        </td>
                        <td className="is-right num">{usdShort(r.longUsd)}</td>
                        <td className="is-right num">{usdShort(r.shortUsd)}</td>
                        <td className="is-right num">{count(r.count)}</td>
                        <td className="is-right num">
                          {usdShort(r.largestUsd)}
                        </td>
                        <td className="is-right num">{when(r.lastTs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title={t("最新爆仓")}
            note={t(
              "全站最新 {n} 笔上游标出的爆仓。名义额是成交价 × 数量；标记价是上游在这一笔上给的。",
              { n: PERPS_LIQ_LATEST },
            )}
          >
            {view.latest.length === 0 ? (
              <PanelEmpty>
                {t("本站读到的成交里还没有上游标出的爆仓。")}
              </PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("时间")}</th>
                      <th scope="col">{t("品种")}</th>
                      <th scope="col">{t("被强平")}</th>
                      <th scope="col" className="is-right">
                        {t("名义额")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("成交价")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("标记价")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.latest.map((r) => (
                      <tr key={r.tradeId}>
                        <td className="num">{when(r.ts)}</td>
                        <td>
                          <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
                            {r.display}
                          </Link>
                        </td>
                        <td>{sideTag(r.liqSide)}</td>
                        <td className="is-right num">{usdShort(r.notional)}</td>
                        <td className="is-right num">
                          {perpsPriceText(r.price)}
                        </td>
                        <td className="is-right num">
                          {perpsPriceText(r.mark)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title={t("大额成交")}
            className="pw-events"
            note={t(
              "名义额 ≥ $50,000 的成交，含爆仓行；方向是主动方（主动买入 = 吃卖单）。这一张表跟着这里的品种、方向、金额和时间窗筛选。",
            )}
          >
            <div className="pw-filters">
              <label className="pw-filters__inst">
                <span className="muted">{t("品种")}</span>{" "}
                <select
                  className="ds-input"
                  value={inst}
                  onChange={(e) => reset(setInst)(e.target.value)}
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
                  { value: "long", label: t("主动买入") },
                  { value: "short", label: t("主动卖出") },
                ]}
                value={side}
                onChange={reset(setSide)}
              />
              <Segmented<MinFilter>
                ariaLabel={t("名义价值")}
                options={PERPS_BIG_MIN_USD.map((n) => ({
                  value: n,
                  label: `≥${usdShort(n)}`,
                }))}
                value={min}
                onChange={reset(setMin)}
              />
              <Segmented<PerpsLiqWindow>
                ariaLabel={t("时间窗")}
                options={[
                  { value: 24, label: t("24 小时") },
                  { value: 168, label: t("7 天") },
                ]}
                value={hours}
                onChange={reset(setHours)}
              />
            </div>
            <div className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
              {t("{n} 笔，合计 {usd}", {
                n: count(view.big.matched),
                usd: usdShort(view.big.usd),
              })}
            </div>
            {view.big.rows.length === 0 ? (
              <PanelEmpty>{t("这段时间没有符合筛选的大额成交。")}</PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("时间")}</th>
                      <th scope="col">{t("品种")}</th>
                      <th scope="col">{t("方向")}</th>
                      <th scope="col" className="is-right">
                        {t("名义额")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("成交价")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("数量")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.big.rows.map((r) => (
                      <tr key={r.tradeId}>
                        <td className="num">{when(r.ts)}</td>
                        <td>
                          <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
                            {r.display}
                          </Link>
                        </td>
                        <td>
                          <Tag variant={r.side === "long" ? "up" : "down"}>
                            {r.side === "long" ? t("主动买入") : t("主动卖出")}
                          </Tag>
                          {r.liq ? (
                            <>
                              {" "}
                              <Tag>{t("爆仓")}</Tag>
                            </>
                          ) : null}
                        </td>
                        <td className="is-right num">{usdShort(r.notional)}</td>
                        <td className="is-right num">
                          {perpsPriceText(r.price)}
                        </td>
                        <td className="is-right num">
                          {r.quantity.toLocaleString("en-US", {
                            maximumFractionDigits: 6,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pages > 1 ? (
              <div className="pf-flow-pager">
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  {t("上一页")}
                </button>
                <span className="muted">
                  {t("第 {n} / {total} 页", { n: page + 1, total: pages })}
                </span>
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  disabled={page + 1 >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  {t("下一页")}
                </button>
              </div>
            ) : null}
          </Panel>

          <div className="note-strip">
            <div>
              {t(
                "「—」是没有读数，不是 0。估算清算价在各品种页的「清算地图（估算）」。",
              )}{" "}
              <Link href="/perps">{t("永续总表")} →</Link>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}
