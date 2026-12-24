"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MarketsBoard } from "../../lib/marketsBoard";
import type { Overview } from "../../lib/overview";
import {
  FILTER_CAT_OTHER,
  FILTER_DIMS,
  siteFilterEntries,
  type FilterDim,
} from "../../lib/siteFilterRules";
import { viewEntry } from "../../lib/feedViewRules";
import { FilterBar } from "../filters/FilterBar";
import { useFeedView } from "../filters/feedViewStore";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, DASH, pctChange, signedUsdShort, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText, num, Toned } from "../markets/marketColumns";
import { useSession } from "../session";
import {
  catLabelFineT,
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  StatCard,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { CalendarPanel } from "./CalendarPanel";
import { CategoryPanel } from "./CategoryPanel";
import { HeatPanel } from "./HeatPanel";
import {
  dayAxis,
  EndingSpark,
  LevelSpark,
  ONE_HOUR,
  SmartSpark,
  TEN_MINUTES,
  WhaleSpark,
} from "./KpiSparks";
import { MoversPanel } from "./MoversPanel";
import { OnboardingCard } from "./OnboardingCard";
import { listsMatch, listsOfBoard, listsOfOverview } from "./overviewView";
import { SiteTrendPanel } from "./SiteTrendPanel";
import { TopTable } from "./TopTable";
import { WhaleFeedPanel } from "./WhaleFeedPanel";

// 首页仪表盘(Coinglass 方向第二期 G1、G3、G5、G20 和 G6、G25、G2 的预览,2026-11-10)。
//
// 指标条的卡片下面各有一条近 24 小时的小走势(图表化 V3,2026-11-13,./KpiSparks.tsx);
// 涨跌家数那张卡下面本来就是一根比例条,不另画。
//
// 仪表盘上面还有一块第一屏(./HomeHero.tsx,下一轮优化 R11):没登录的访客先看到这是什么、
// 今天最大的一笔下注和 Telegram 按钮;三步引导(./OnboardingCard.tsx)只给登录了的人看。
//
// 从上到下:全站指标条 → 两栏(全站走势、市场热力图;图表化 V6 把这一排提到了三栏前面,
// 第一屏是两张图)→ 三栏(异动榜、品类资金分布、鲸鱼动作流)→ 未来 24 小时(一整行,
// 宽屏分两列)→ 全市场总表的头 50 行。手机上只留指标条、全站走势、异动榜、动作流和总表
// (总表折成卡片),别的块在 globals.css 里收起来。
//
// 数全部来自本站自己攒的本地表:/api/overview 一次给齐动作流和全站走势以外的全部内容
// (lib/overview.ts,每个数的口径写在那个文件头),动作流自己拉 /api/whale-feed,全站走势
// 自己拉 /api/site-trend(lib/siteTrend.ts)。
// 访客刷新不会多打一次 Polymarket。
//
// 顶栏下面是全局筛选条(app/filters/,2026-11-11):品类、时间窗、最小金额、只看自选。
// 这一页上它管的是异动榜、放量榜、热力图、未来 24 小时、动作流和总表预览;指标条、
// 全站走势和品类资金分布说的是全站,不跟它走。品类、时间窗、最小金额是 /api/overview 的参数。
// 「只看自选」不是:自选只存在访客的浏览器里,所以这时页面另外把整张总表
// (/api/markets)拉下来,用服务端排榜的同一个函数(lib/boardLists.ts)自己排,市场 id
// 不上传。
//
// 只展示:这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 金额的变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;
/** 聪明钱净变动四舍五入到整美元以后是 0 就算持平。 */
const FLAT_USD = 0.5;

const WARN = { color: "var(--ww-warn)" } as const;

/** 这一页读全局筛选的全部四样。 */
const DIMS = FILTER_DIMS;
/** 接口认的那几样:自选不在里面(它不上传)。 */
const API_DIMS: readonly FilterDim[] = ["cat", "win", "min"];
/** 整张总表只跟「大单净流看多久、多少钱起」有关。 */
const FLOW_DIMS: readonly FilterDim[] = ["win", "min"];

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const j = (await res.json()) as T & { error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j;
}

export function Dashboard() {
  const { t, lang } = useLang();
  const { signedIn } = useSession();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const { ready, filter, patch, clear } = useSiteFilter(DIMS);
  // 鲸鱼动作流的「按成交、按订单」(拆单聚合 S18):和成交页共用一份,地址栏的 view 优先。
  const feedView = useFeedView();
  const watch = useWatchlist();
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const [o, setO] = useState<Overview | null>(null);
  // 整张总表:只在「只看自选」的时候拉(一千行,压完两百多 KB)。
  const [board, setBoard] = useState<MarketsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  // 换了筛选之后,晚到的上一组筛选的响应不要盖掉新的。
  const seq = useRef(0);

  const overviewUrl = `/api/overview${buildQueryString(siteFilterEntries(filter, API_DIMS))}`;
  const boardUrl = filter.watch
    ? `/api/markets${buildQueryString(siteFilterEntries(filter, FLOW_DIMS))}`
    : null;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const [nextO, nextBoard] = await Promise.all([
        getJson<Overview>(overviewUrl),
        boardUrl ? getJson<MarketsBoard>(boardUrl) : null,
      ]);
      if (mine !== seq.current) return;
      setO(nextO);
      if (nextBoard) setBoard(nextBoard);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [overviewUrl, boardUrl, locale]);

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

  // 筛选写进地址栏:发出去的链接打开是同一个视图。等于默认的不写。
  useEffect(() => {
    if (!ready || !feedView.ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...siteFilterEntries(filter, DIMS),
        viewEntry(feedView.view),
      ]),
    );
  }, [filter, ready, feedView.ready, feedView.view]);

  // 跟着筛选走的那几块读这一份。「只看自选」时从整张总表里自己排;总表还没到,先摆着
  // 手上那一份(调暗)。
  const lists = useMemo(() => {
    if (!o) return null;
    if (filter.watch && board) {
      return listsOfBoard(board, filter.cat, watchSet);
    }
    return listsOfOverview(o);
  }, [o, board, filter.watch, filter.cat, watchSet]);
  // 手上这一份还是上一组筛选的,新的在路上。
  const busy = lists != null && !listsMatch(lists, filter);

  const catName = (key: string): string =>
    key === FILTER_CAT_OTHER ? t("其他") : catLabelFineT(t, key, null);
  const scoped = filter.watch || filter.cat != null;
  const scopeLabel =
    [
      filter.watch ? t("自选") : null,
      filter.cat != null ? catName(filter.cat) : null,
    ]
      .filter(Boolean)
      .join(" · ") || null;
  const watchEmpty = filter.watch && watch.ready && watch.list.length === 0;
  // 筛选之后一个可以排的市场都没有的时候,各块说同一句话。
  const scopeEmpty: string | null = !scoped
    ? null
    : watchEmpty
      ? t(
          "还没有自选市场。先关掉「只看自选」，在总表里点市场名前面的 ☆ 把市场加进来。",
        )
      : filter.watch
        ? filter.cat != null
          ? t("自选的市场里，现在没有这个品类的、可以排的市场。")
          : t(
              "自选的市场里现在没有可以排的：要在成交最大的 1,000 个市场里、24h 成交够 $1k、不是短周期盘。",
            )
        : t("这个品类现在没有可以排的市场。");

  const tableEmpty: ReactNode =
    lists == null || lists.asOf == null ? (
      <div>
        {t(
          "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
        )}
      </div>
    ) : scopeEmpty ? (
      <>
        <div>{scopeEmpty}</div>
        {filter.watch ? (
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => patch({ watch: false })}
          >
            {t("看全部市场")}
          </button>
        ) : (
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => patch({ cat: null })}
          >
            {t("看全部品类")}
          </button>
        )}
      </>
    ) : (
      <div>{t("表里现在没有可以排的市场。")}</div>
    );

  const nowSec = Math.floor(Date.now() / 1000);
  const clock = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const kpi = o?.kpi;
  const smartNet = kpi?.smart ? kpi.smart.buyUsd - kpi.smart.sellUsd : null;
  const breadthTotal = kpi
    ? kpi.breadth.up + kpi.breadth.down + kpi.breadth.flat
    : 0;

  return (
    <>
      <FilterBar
        ready={ready}
        filter={filter}
        onChange={patch}
        onClear={clear}
        cats={o ? o.filterCats : null}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类和「只看自选」：异动榜、放量榜、热力图、未来 24 小时、鲸鱼动作流和底下的总表，只列这些市场。",
              )}
            </li>
            <li>
              {t(
                "时间窗：异动榜和热力图看这段时间的价格变化，动作流往回看这么久，总表里的大单净流加这么多个整点小时，这一段的涨跌那一列默认显示。",
              )}
            </li>
            <li>
              {t(
                "最小金额：动作流只列金额不小于它的，大单净流只加单笔不小于它的成交。",
              )}
            </li>
            <li>
              {t(
                "不跟筛选走的：指标条、全站走势和品类资金分布说的是全站；放量榜一直是 24h 成交比 7 日日均；「无大单」一直按单笔 $2,000 以上算。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("总览")}
          titleAs={signedIn ? "h1" : "h2"}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "这一页的数全部来自本站自己攒的本地表：行情快照每 5 分钟一轮，这一页每分钟刷新一次，鲸鱼动作流每半分钟一次。",
                  )}
                </li>
                <li>
                  {t(
                    "全站未平仓量是 Polymarket 给的全站读数，每 10 分钟读一次。别的合计只算这一轮快照里成交最大的 1,000 个市场，所以比 Polymarket 全站的数小。",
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
            "Polymarket 现在什么在动：场内有多少钱、哪些市场的价格在变、钱在哪些品类、鲸鱼刚做了什么、未来 24 小时有什么要截止。",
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

        {signedIn ? <OnboardingCard /> : null}

        {error ? (
          <LoadError
            error={error}
            staleAt={o ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!o && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

        {o && kpi && lists ? (
          <>
            {o.asOf == null ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
                )}
              </div>
            ) : o.stale ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "行情快照停在 {time}（{ago}），下面是那一刻的数。快照恢复之后这里会自己接上。",
                  { time: clock(o.asOf), ago: agoText(o.asOf, nowSec, t) },
                )}
              </div>
            ) : o.partial ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "最近一轮快照没有读完（上游超时或报错），表里可能缺一部分市场，下一轮会补上。",
                )}
              </div>
            ) : null}

            <section className="kpi kpi--six" aria-label={t("全站指标")}>
              <StatCard
                label={t("全站未平仓量")}
                spark={
                  <LevelSpark
                    axis={dayAxis(o.nowSec)}
                    start={o.trend.from}
                    step={TEN_MINUTES}
                    values={o.trend.oi}
                    label={t("全站未平仓量近 24 小时的走势")}
                    name={t("全站未平仓量")}
                    ctx={{ t, clock, nowSec: o.nowSec }}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "还留在 Polymarket 全部市场里的钱（Polymarket 给的全站读数），每 10 分钟读一次。",
                  )}
                >
                  {num(usdShort(kpi.oi?.value))}
                </div>
                <div className="kpi-sub">
                  {kpi.oi == null ? (
                    t("还没有读数")
                  ) : (
                    <>
                      {kpi.oi.ch24h == null ? (
                        t("还没有 24 小时前的读数可比")
                      ) : (
                        <>
                          {t("较 24 小时前")}{" "}
                          <Toned
                            value={kpi.oi.ch24h}
                            dead={FLAT_PCT}
                            text={pctChange(kpi.oi.ch24h)}
                          />
                        </>
                      )}
                      {kpi.oi.stale ? (
                        <>
                          {" · "}
                          <span style={WARN}>
                            {t("读数停在 {time}", { time: clock(kpi.oi.at) })}
                          </span>
                        </>
                      ) : null}
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard
                label={t("24h 成交合计")}
                spark={
                  <LevelSpark
                    axis={dayAxis(o.nowSec)}
                    start={o.trend.from}
                    step={ONE_HOUR}
                    values={o.trend.vol24}
                    now={
                      kpi.vol24 && o.asOf != null && !o.partial
                        ? { at: o.asOf, value: kpi.vol24.value }
                        : null
                    }
                    label={t("24h 成交合计近 24 小时的走势")}
                    name={t("24h 成交合计")}
                    ctx={{ t, clock, nowSec: o.nowSec }}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "这一轮快照里的市场（成交最大的 1,000 个）24h 成交的合计。当天已经收盘的市场不在里面，所以比 Polymarket 全站的日成交小。",
                  )}
                >
                  {num(usdShort(kpi.vol24?.value))}
                </div>
                <div className="kpi-sub">
                  {kpi.vol24 == null ? (
                    t("还没有行情快照")
                  ) : (
                    <>
                      {kpi.vol24.ch24h == null ? (
                        t("{n} 个市场", { n: count(kpi.vol24.markets) })
                      ) : (
                        <>
                          {t("较 24 小时前")}{" "}
                          <Toned
                            value={kpi.vol24.ch24h}
                            dead={FLAT_PCT}
                            text={pctChange(kpi.vol24.ch24h)}
                          />
                          {" · "}
                          {t("{n} 个市场", { n: count(kpi.vol24.markets) })}
                        </>
                      )}
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard
                label={t("大单成交 24h")}
                spark={
                  <WhaleSpark
                    axis={dayAxis(o.nowSec)}
                    hours={o.trend.whale}
                    label={t("大单成交每小时的合计")}
                    ctx={{ t, clock, nowSec: o.nowSec }}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "本站读到的单笔 $2,000 以上的主动成交，按整点小时记。只加近 24 个整点小时里读全了的那些小时，没读全的小时不拿半截的数凑。",
                  )}
                >
                  {num(usdShort(kpi.whale?.usd))}
                </div>
                <div className="kpi-sub">
                  {kpi.whale == null ? (
                    t("单笔 $2,000 以上 · 还没有读全的小时")
                  ) : (
                    <>
                      {t("{n} 笔 · 单笔 $2,000 以上", {
                        n: count(kpi.whale.fills),
                      })}
                      {kpi.whale.hours < 24 ? (
                        <>
                          {" · "}
                          {t("读全了 {h} 个小时", { h: kpi.whale.hours })}
                        </>
                      ) : null}
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard
                label={t("聪明钱 24h 净变动")}
                spark={
                  <SmartSpark
                    trend={o.trend}
                    ctx={{ t, clock, nowSec: o.nowSec }}
                  />
                }
              >
                <div
                  className="kpi-value"
                  title={t(
                    "聪明钱池里的钱包近 24 小时的持仓变动（单笔 $1,000 以上）：新开和加仓的金额，减去减仓和清仓的金额。每小时比一次持仓得出来的。",
                  )}
                >
                  {smartNet == null ? (
                    <span className="faint">{DASH}</span>
                  ) : (
                    <Toned
                      value={smartNet}
                      dead={FLAT_USD}
                      text={signedUsdShort(smartNet)}
                    />
                  )}
                </div>
                <div className="kpi-sub">
                  {kpi.smart == null ? (
                    t("聪明钱的持仓还没有比过")
                  ) : (
                    <>
                      <Link href="/holdings">
                        {t("加 {buy} · 减 {sell} · {n} 笔", {
                          buy: usdShort(kpi.smart.buyUsd),
                          sell: usdShort(kpi.smart.sellUsd),
                          n: count(kpi.smart.moves),
                        })}
                      </Link>
                      {kpi.smart.stale ? (
                        <>
                          {" · "}
                          <span style={WARN}>
                            {t("持仓快照停在 {time}", {
                              time: clock(kpi.smart.at),
                            })}
                          </span>
                        </>
                      ) : null}
                    </>
                  )}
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
                        {t("涨 {n}", { n: count(kpi.breadth.up) })}
                      </span>
                      {" · "}
                      <span className="down">
                        {t("跌 {n}", { n: count(kpi.breadth.down) })}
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
                          style={{ flexGrow: kpi.breadth.up }}
                        />
                        <span
                          className="ov-breadth__flat"
                          style={{ flexGrow: kpi.breadth.flat }}
                        />
                        <span
                          className="ov-breadth__down"
                          style={{ flexGrow: kpi.breadth.down }}
                        />
                      </span>
                      {t("平 {n} · ±0.5¢ 以内算持平", {
                        n: count(kpi.breadth.flat),
                      })}
                    </>
                  )}
                </div>
              </StatCard>

              <StatCard
                label={t("未来 24 小时")}
                spark={
                  <EndingSpark
                    trend={o.trend}
                    ctx={{ t, clock, nowSec: o.nowSec }}
                  />
                }
              >
                <div className="kpi-value">
                  {o.asOf == null ? (
                    <span className="faint">{DASH}</span>
                  ) : (
                    t("{n} 个市场", { n: count(kpi.ending.markets) })
                  )}
                </div>
                <div className="kpi-sub">
                  {o.asOf == null
                    ? t("还没有行情快照")
                    : t("{n} 个事件截止或开赛", {
                        n: count(kpi.ending.events),
                      })}
                </div>
              </StatCard>
            </section>

            <div className="ov-grid ov-grid--two">
              <SiteTrendPanel locale={locale} />
              <HeatPanel
                lists={lists}
                win={filter.win}
                scopeEmpty={scopeEmpty}
                busy={busy}
                className="ov-desktop"
              />
            </div>

            <div className="ov-grid ov-grid--three">
              <MoversPanel
                lists={lists}
                win={filter.win}
                scopeEmpty={scopeEmpty}
                busy={busy}
                locale={locale}
              />
              <CategoryPanel
                o={o}
                cat={filter.cat}
                onPick={(cat) => patch({ cat })}
                locale={locale}
              />
              <WhaleFeedPanel
                filter={filter}
                ready={ready && feedView.ready}
                view={feedView.view}
                onView={feedView.setView}
                watch={watchSet}
                locale={locale}
              />
            </div>

            <div className="ov-grid ov-desktop">
              <CalendarPanel
                lists={lists}
                scoped={scoped}
                busy={busy}
                nowSec={nowSec}
                locale={locale}
                wide
              />
            </div>

            <div className="ov-table" aria-busy={busy || undefined}>
              <TopTable
                lists={lists}
                win={filter.win}
                scopeLabel={scopeLabel}
                empty={tableEmpty}
                nowSec={nowSec}
                isWatched={watch.has}
                toggleWatch={watch.toggle}
              />
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}
