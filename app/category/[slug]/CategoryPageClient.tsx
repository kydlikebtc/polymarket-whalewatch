"use client";

import Link from "../../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CategoryPage } from "../../../lib/categoryBoard";
import { categoryHref } from "../../../lib/categoryRules";
import type { Overview } from "../../../lib/overview";
import {
  FILTER_CAT_OTHER,
  siteFilterEntries,
} from "../../../lib/siteFilterRules";
import { viewEntry } from "../../../lib/feedViewRules";
import { FilterBar } from "../../filters/FilterBar";
import { useFeedView } from "../../filters/feedViewStore";
import { useSiteFilter } from "../../filters/siteFilterStore";
import { count, DASH, pctChange, usdShort } from "../../format";
import { CalendarPanel } from "../../home/CalendarPanel";
import { HeatPanel } from "../../home/HeatPanel";
import {
  dayAxis,
  LevelSpark,
  ONE_HOUR,
  WhaleSpark,
} from "../../home/KpiSparks";
import { MoversPanel } from "../../home/MoversPanel";
import { listsMatch, listsOfOverview } from "../../home/overviewView";
import { TopTable } from "../../home/TopTable";
import { WhaleFeedPanel } from "../../home/WhaleFeedPanel";
import { useLang } from "../../i18n";
import { agoText, num, Toned } from "../../markets/marketColumns";
import {
  catLabelFineT,
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  StatCard,
} from "../../ui";
import { buildQueryString, replaceUrlQuery } from "../../urlQuery";
import { useWatchlist } from "../../watchlist";
import { VolumePanel } from "../../volumeHistory/VolumeHistory";
import { SettledPanel, SmartPanel, SubcatPanel } from "../CategoryPanels";
import {
  CATEGORY_PAGE_DIMS,
  categoryScope,
  changeOf,
  hasSubs,
  overviewQuery,
  pageFilter,
  shareOf,
  switchItems,
} from "../categoryView";

// 一个品类的一页(Coinglass 方向第三期 ② G23,2026-11-11)。
//
// 从上到下:品类切换条 → 这个品类的指标条 → 三栏(异动榜、聪明钱持仓、鲸鱼动作流)→
// 两栏(热力图、未来 24 小时)→ 近期结算和二级品类 → 这个品类的总表预览。
//
// 数全部来自本地,零上游:
//   - 指标条、聪明钱持仓、近期结算、二级品类:/api/category?slug=…(lib/categoryBoard.ts),
//     固定口径(24 小时、单笔 $2,000 起),不跟筛选条走。
//   - 异动榜、放量榜、热力图、未来 24 小时、总表预览:/api/overview?cat=…,和首页选了这个
//     品类时是同一份数(lib/overview.ts),用的也是首页那几块面板(app/home/)。动作流自己
//     拉 /api/whale-feed?cat=…。
// 全局筛选条这一页只管时间窗和最小金额:品类是地址定的(换品类走切换条,不改访客记着的
// 筛选),「只看自选」在首页和总表上。
//
// 指标条的 24h 成交、未平仓量、大单三格下面各有一条近 24 小时的小走势(图表化 V3,
// detail.trend,app/home/KpiSparks.tsx);市场数、涨跌家数、聪明钱持仓没有历史读数,不画。
//
// 只展示:这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 金额的变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;
const WARN = { color: "var(--ww-warn)" } as const;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const j = (await res.json()) as T & { error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j;
}

export default function CategoryPageClient({ slug }: { slug: string }) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const { ready, filter, patch, clear } = useSiteFilter(CATEGORY_PAGE_DIMS);
  // 鲸鱼动作流的「按成交、按订单」(拆单聚合 S18):和首页、成交页共用一份。
  const feedView = useFeedView();
  const watch = useWatchlist();
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const [page, setPage] = useState<CategoryPage | null>(null);
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  // 换了筛选之后,晚到的上一组筛选的响应不要盖掉新的。
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const next = await getJson<CategoryPage>(
        `/api/category?slug=${encodeURIComponent(slug)}`,
      );
      // 跟着筛选走的那几块要先知道这个品类在筛选里叫什么(gamma 的品类名)。
      const nextO = next.detail
        ? await getJson<Overview>(
            `/api/overview${overviewQuery(next.detail.key, filter)}`,
          )
        : null;
      if (mine !== seq.current) return;
      setPage(next);
      setO(nextO);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
    // filter 里这一页只读时间窗和最小金额。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, filter.win, filter.min, locale]);

  // 筛选认领过了才拉:否则先按默认值白拉一次。之后筛选一变就重拉。
  useEffect(() => {
    if (ready) void load();
  }, [load, ready]);

  // 快照 5 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto || !ready) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load, ready]);

  // 时间窗和最小金额写进地址栏:发出去的链接打开是同一个视图。等于默认的不写。
  useEffect(() => {
    if (!ready || !feedView.ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...siteFilterEntries(filter, CATEGORY_PAGE_DIMS),
        viewEntry(feedView.view),
      ]),
    );
  }, [filter, ready, feedView.ready, feedView.view]);

  const detail = page?.detail ?? null;
  const key = detail?.key ?? null;
  const stat = detail?.stat ?? null;
  const catName = useCallback(
    (k: string): string =>
      k === FILTER_CAT_OTHER ? t("其他") : catLabelFineT(t, k, null),
    [t],
  );
  const name = key != null ? catName(key) : null;
  const scope = useMemo(
    () => (key != null ? categoryScope(key, filter) : null),
    [key, filter],
  );
  const lists = useMemo(() => (o ? listsOfOverview(o) : null), [o]);
  // 手上这一份还是上一组筛选的,新的在路上。
  const busy =
    lists != null && key != null && !listsMatch(lists, pageFilter(key, filter));
  const feedFilter = useMemo(
    () => (key != null ? pageFilter(key, filter) : null),
    [key, filter],
  );
  const switcher = page ? switchItems(page.rows, detail) : [];

  const nowSec = page?.nowSec ?? Math.floor(Date.now() / 1000);
  const clock = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const sparkCtx = { t, clock, nowSec };

  const scopeEmpty = t("这个品类现在没有可以排的市场。");
  const tableEmpty =
    lists == null || lists.asOf == null ? (
      <div>
        {t(
          "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
        )}
      </div>
    ) : (
      <div>{scopeEmpty}</div>
    );

  const vol24Ch = stat ? changeOf(stat.vol24, stat.vol24Ref) : null;
  const oiCh = stat ? changeOf(stat.oi, stat.oiRef) : null;
  const share = stat ? shareOf(stat.vol24, page?.vol24 ?? null) : null;
  const breadthTotal = stat
    ? stat.breadth.up + stat.breadth.down + stat.breadth.flat
    : 0;

  return (
    <>
      <FilterBar
        dims={CATEGORY_PAGE_DIMS}
        ready={ready}
        filter={filter}
        onChange={patch}
        onClear={clear}
        cats={null}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类是这一页的地址定的：换品类用页头下面那一排，不改你在别的页上选的品类。",
              )}
            </li>
            <li>
              {t(
                "时间窗：异动榜和热力图看这段时间的价格变化，动作流往回看这么久，总表里的大单净流加这么多个整点小时。",
              )}
            </li>
            <li>
              {t(
                "最小金额：动作流只列金额不小于它的，大单净流只加单笔不小于它的成交。",
              )}
            </li>
            <li>
              {t(
                "不跟筛选走的：指标条、聪明钱持仓、近期结算和二级品类说的是这个品类的全部（24 小时、单笔 $2,000 以上）；放量榜一直是 24h 成交比 7 日日均；「无大单」一直按单笔 $2,000 以上算。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          crumb={<Link href="/category">{t("品类看板")}</Link>}
          title={
            name != null
              ? name
              : page
                ? t("没有这个品类")
                : t("品类看板")
          }
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "只算这一轮行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮。更小的市场不在这里，所以这个品类的合计比 Polymarket 上它的全部小。",
                  )}
                </li>
                <li>
                  {t(
                    "品类是 Polymarket 给事件打的标签（本站按事件查一次记下来）；没有标签的归在「其他」。",
                  )}
                </li>
                <li>
                  {t(
                    "大单只算单笔 $2,000 以上的主动成交；聪明钱是本站聪明钱池里的钱包，不是全市场的持仓。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "一个品类现在的样子：钱有多少、比昨天多还是少，哪些市场在动、鲸鱼和聪明钱在做什么，最近结算了什么。",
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
        >
          {switcher.length > 0 ? (
            <nav className="cat-switch" aria-label={t("换一个品类")}>
              {switcher.map((s) => (
                <Link
                  key={s.key}
                  href={categoryHref(s.key)}
                  className="cat-switch__item"
                  aria-current={s.current ? "page" : undefined}
                >
                  {catName(s.key)}
                </Link>
              ))}
            </nav>
          ) : null}
        </PageHead>

        {error ? (
          <LoadError
            error={error}
            staleAt={page ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!page && !error ? (
          <div className="ds-empty">{t("加载中…")}</div>
        ) : null}

        {page && !detail ? (
          <div className="ds-empty">
            <div>
              {t(
                "没有这个品类：这一轮行情快照里没有它的市场，本站也没有记下它的聪明钱持仓和结算。",
              )}
            </div>
            <Link
              className="ds-btn ds-btn--sm"
              href="/category"
              style={{ marginTop: "var(--s-3)" }}
            >
              {t("看全部品类")}
            </Link>
          </div>
        ) : null}

        {page && detail && stat ? (
          <>
            {page.asOf == null ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
                )}
              </div>
            ) : page.stale ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "行情快照停在 {time}（{ago}），下面是那一刻的数。快照恢复之后这里会自己接上。",
                  {
                    time: clock(page.asOf),
                    ago: agoText(page.asOf, nowSec, t),
                  },
                )}
              </div>
            ) : page.partial ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "最近一轮快照没有读完（上游超时或报错），表里可能缺一部分市场，下一轮会补上。",
                )}
              </div>
            ) : stat.markets === 0 ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "这一轮行情快照里没有这个品类的市场：下面只有本站记下的聪明钱持仓和结算。",
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--six"
              aria-label={t("{cat}的指标", { cat: name ?? "" })}
            >
              <StatCard
                label={t("24h 成交")}
                spark={
                  <LevelSpark
                    axis={dayAxis(page.nowSec)}
                    start={detail.trend.from}
                    step={ONE_HOUR}
                    values={detail.trend.vol24}
                    now={
                      stat.vol24 != null && page.asOf != null && !page.partial
                        ? { at: page.asOf, value: stat.vol24 }
                        : null
                    }
                    label={t("这个品类 24h 成交近 24 小时的走势")}
                    name={t("24h 成交")}
                    ctx={sparkCtx}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "这个品类在这一轮快照里的市场的 24h 成交合计（Polymarket 给的），连总表默认不显示的小市场和短周期盘也在内。",
                  )}
                >
                  {num(usdShort(stat.vol24))}
                </div>
                <div className="kpi-sub">
                  {vol24Ch == null ? (
                    t("还没有 24 小时前的读数可比")
                  ) : (
                    <>
                      {t("较 24 小时前")}{" "}
                      <Toned
                        value={vol24Ch}
                        dead={FLAT_PCT}
                        text={pctChange(vol24Ch)}
                      />
                    </>
                  )}
                  {share != null ? (
                    <>
                      {" · "}
                      {t("占全部 {pct}", {
                        pct: `${(share * 100).toFixed(1)}%`,
                      })}
                    </>
                  ) : null}
                </div>
              </StatCard>

              <StatCard
                label={t("未平仓量")}
                spark={
                  <LevelSpark
                    axis={dayAxis(page.nowSec)}
                    start={detail.trend.from}
                    step={ONE_HOUR}
                    values={detail.trend.oi}
                    now={
                      stat.oi != null && page.asOf != null && !page.partial
                        ? { at: page.asOf, value: stat.oi }
                        : null
                    }
                    label={t("这个品类未平仓量近 24 小时的走势")}
                    name={t("未平仓量")}
                    ctx={sparkCtx}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "这个品类的事件未平仓量之和（Polymarket 给的事件读数），同一个事件只算一次；没有读数的事件不算。",
                  )}
                >
                  {num(usdShort(stat.oi))}
                </div>
                <div className="kpi-sub">
                  {oiCh == null ? (
                    t("还没有 24 小时前的读数可比")
                  ) : (
                    <>
                      {t("较 24 小时前")}{" "}
                      <Toned value={oiCh} dead={FLAT_PCT} text={pctChange(oiCh)} />
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard label={t("市场数")}>
                <div className="kpi-value">
                  {t("{n} 个市场", { n: count(stat.markets) })}
                </div>
                <div className="kpi-sub">
                  {t("{e} 个事件 · 默认显示 {s} 个", {
                    e: count(stat.events),
                    s: count(stat.shown),
                  })}
                </div>
              </StatCard>

              <StatCard label={t("24h 涨跌家数")}>
                <div
                  className="kpi-value"
                  title={t(
                    "按 24h 的价格变化数：±0.5¢ 以内算持平，上游没给变化的不计。",
                  )}
                >
                  {breadthTotal === 0 ? (
                    <span className="faint">{DASH}</span>
                  ) : (
                    <>
                      <span className="up">
                        {t("涨 {n}", { n: count(stat.breadth.up) })}
                      </span>
                      {" · "}
                      <span className="down">
                        {t("跌 {n}", { n: count(stat.breadth.down) })}
                      </span>
                    </>
                  )}
                </div>
                <div className="kpi-sub">
                  {breadthTotal === 0 ? (
                    t("还没有行情快照")
                  ) : (
                    <>
                      <span className="split-bar ov-breadth" aria-hidden>
                        <span
                          className="ov-breadth__up"
                          style={{ flexGrow: stat.breadth.up }}
                        />
                        <span
                          className="ov-breadth__flat"
                          style={{ flexGrow: stat.breadth.flat }}
                        />
                        <span
                          className="ov-breadth__down"
                          style={{ flexGrow: stat.breadth.down }}
                        />
                      </span>
                      {t("平 {n} · ±0.5¢ 以内算持平", {
                        n: count(stat.breadth.flat),
                      })}
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard
                label={t("大单成交 24h")}
                spark={
                  <WhaleSpark
                    axis={dayAxis(page.nowSec)}
                    hours={detail.trend.whale}
                    label={t("这个品类大单成交每小时的合计")}
                    ctx={sparkCtx}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "这个品类的市场近 24 个整点小时里单笔 $2,000 以上的主动成交：买卖合计和笔数。只加本站读全了的小时，只算还在快照里的市场。",
                  )}
                >
                  {num(usdShort(stat.whale?.usd))}
                </div>
                <div className="kpi-sub">
                  {stat.whale == null ? (
                    t("单笔 $2,000 以上 · 还没有读全的小时")
                  ) : (
                    <>
                      {t("{n} 笔 · 单笔 $2,000 以上", {
                        n: count(stat.whale.fills),
                      })}
                      {page.flowHours < page.flowWindowHours ? (
                        <>
                          {" · "}
                          {t("读全了 {h} 个小时", { h: page.flowHours })}
                        </>
                      ) : null}
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard label={t("聪明钱持仓")}>
                <div
                  className="kpi-value"
                  title={t(
                    "本站聪明钱池里的钱包在这个品类的市场上的仓位市值（最新一张持仓快照），两边都算；一个钱包在几个市场有仓只算一个人。",
                  )}
                >
                  {num(usdShort(stat.smart?.usd))}
                </div>
                <div className="kpi-sub">
                  {stat.smart == null ? (
                    <span style={page.smartAt == null ? WARN : undefined}>
                      {t("持仓快照还没有拍过，或者超过 3 小时没更新")}
                    </span>
                  ) : (
                    t("{w} 个钱包 · {m} 个市场", {
                      w: count(stat.smart.wallets),
                      m: count(stat.smart.markets),
                    })
                  )}
                </div>
              </StatCard>
            </section>

            {lists && feedFilter ? (
              <>
                <div className="ov-grid ov-grid--three">
                  <MoversPanel
                    lists={lists}
                    win={filter.win}
                    scopeEmpty={scopeEmpty}
                    busy={busy}
                    locale={locale}
                    scope={scope}
                  />
                  <SmartPanel
                    detail={detail}
                    smartAt={page.smartAt}
                    locale={locale}
                  />
                  <WhaleFeedPanel
                    filter={feedFilter}
                    ready={ready && feedView.ready}
                    view={feedView.view}
                    onView={feedView.setView}
                    watch={watchSet}
                    locale={locale}
                    scope={scope}
                  />
                </div>

                <div className="ov-grid ov-grid--two ov-desktop">
                  <HeatPanel
                    lists={lists}
                    win={filter.win}
                    scopeEmpty={scopeEmpty}
                    busy={busy}
                    scope={scope}
                  />
                  <CalendarPanel
                    lists={lists}
                    scoped
                    busy={busy}
                    nowSec={nowSec}
                    locale={locale}
                    scope={scope}
                  />
                </div>
              </>
            ) : null}

            {/* 成交额历史(Coinglass 方向第三期 G13):这个品类每天单笔 ≥ $2k 的成交,按单笔
                金额分三档。数据自己拉(/api/volume?cat=…),不跟着筛选走。 */}
            <VolumePanel
              url={`/api/volume?cat=${encodeURIComponent(slug)}`}
              scope="category"
              title={t("成交额历史")}
              locale={locale}
            />

            <div
              className={
                hasSubs(stat) ? "ov-grid ov-grid--two" : "ov-grid"
              }
            >
              <SettledPanel detail={detail} nowSec={nowSec} locale={locale} />
              {hasSubs(stat) ? (
                <SubcatPanel
                  detail={detail}
                  refAt={page.refAt}
                  partial={page.partial}
                  locale={locale}
                />
              ) : null}
            </div>

            {lists ? (
              <div className="ov-table" aria-busy={busy || undefined}>
                <TopTable
                  lists={lists}
                  win={filter.win}
                  scopeLabel={name}
                  empty={tableEmpty}
                  nowSec={nowSec}
                  isWatched={watch.has}
                  toggleWatch={watch.toggle}
                  scope={scope}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </main>
    </>
  );
}
