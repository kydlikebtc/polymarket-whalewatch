"use client";

import { SiteA } from "../Link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { OiBoard, OiChange, OiLevel } from "../../lib/oiBoard";
import { isoTime } from "../../lib/tableCsv";
import {
  OI_MIN_CHANGE_USD,
  OI_MIN_VOLUME_USD,
  OI_NEW_MONEY_RATIO,
  OI_PAGE_PATH_HOURS,
  OI_TURNOVER_RATIO,
  type OiReading,
} from "../../lib/oiRules";
import {
  FILTER_WINDOW_HOURS,
  siteFilterEntries,
  type FilterDim,
  type FilterWindow,
} from "../../lib/siteFilterRules";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import {
  count,
  pctChange,
  priceCents,
  signedUsdShort,
  usdShort,
} from "../format";
import { useLang } from "../i18n";
import {
  agoText,
  Dash,
  flowWindowLabel,
  namedOutcome,
  num,
  Toned,
  usdPlain,
} from "../markets/marketColumns";
import { Sparkline } from "../charts/Sparkline";
import { EmbedSnippet } from "../EmbedSnippet";
import { dayAxis, LevelSpark } from "../home/KpiSparks";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  MarketSlugActions,
  PageHead,
  RefreshControl,
  StatCard,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { WatchButton } from "../WatchButton";
import { useWatchlist } from "../watchlist";
import { CatStackPanel } from "./CatStackPanel";
import { CategoryPanel } from "./CategoryPanel";
import { GlobalCharts } from "./GlobalCharts";
import { OiQuadrant } from "./OiQuadrant";
import {
  categoryOptions,
  categoryRows,
  DEFAULT_OI_QUERY,
  DEFAULT_OI_SORT,
  oiQueryEntries,
  parseOiQuery,
  QUERY_MAX_LEN,
  readingRank,
  scopedMoves,
  searchMoves,
  totalsOf,
  windowIndex,
  type OiMove,
  type OiQuery,
} from "./oiView";

// 未平仓量(Coinglass 方向第三期 ⑦ G10–G12,2026-11-11)。交易所那边的「持仓」页在预测
// 市场上对应的是未平仓量:还留在市场里的钱。这一页三块:
//   - 全站(G11,ETF 资金流的对应物):全站未平仓量和 PUSD 总量,指标条上是现在和所选时间窗
//     里的增减,数下面一条近 24 小时的小走势(图表化 V3,global.recent),再下面两张走势图
//     (线 + 每小时 / 每天的净变化柱)。
//   - 按品类:下面那张表里的市场按品类加。
//   - 市场(G10、G12):成交前 500 名里读数新鲜的二元市场,这个时间窗里未平仓量增减多少、
//     这一段成交多少,照 /pulse 那四种读法判新钱进场、只是换手、资金撤出还是两者都有。
//     表里的数下面有细条(图表化 V4:未平仓量是灰的金额条,增减是正负条),最后一列是近 24
//     小时每个整点的小走势。
//
// 数全部来自本地:/api/oi(lib/oiBoard.ts),零上游。全局筛选条这一页读品类、时间窗和
// 「只看自选」:时间窗管指标条上的增减、品类表和市场表;品类和自选只管指标条里的市场合计
// 和市场表(全站的两个数说的是全站)。自选在浏览器里筛,不上传。
//
// 只展示:这里的数不进告警、战绩、评分或信号总线。页头的「未平仓量提醒」(第四期 G28)只是
// 跳到「我的 → 监控规则」预填一条未平仓量变化规则,推送由个人规则那一套做(lib/marketAlerts.ts)。

const REFRESH_MS = 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "win", "watch"];
/** 带正负的美元四舍五入到整美元以后是 0 就算持平;比例不到 0.05% 算持平。 */
const FLAT_USD = 0.5;
/**
 * 近 24 小时小走势的读数是相对最新读数的万分比:首尾差不到 0.05% 算持平(灰),纵轴至少撑开
 * 1%(一条只在 0.1% 里抖的线不该被放大成满格的锯齿)。
 */
const PATH_FLAT = 5;
const PATH_MIN_RANGE = 100;
const FLAT_PCT = 0.0005;

type T = (zh: string, params?: Record<string, string | number>) => string;

/** 「较 N 小时前」里的那一段。四个分支各写一次直接调用,coverage 闸才扫得到。 */
function agoLabel(win: FilterWindow, t: T): string {
  if (win === "1h") return t("1 小时前");
  if (win === "4h") return t("4 小时前");
  if (win === "7d") return t("7 天前");
  return t("24 小时前");
}

// 读法是本站的分类,不是涨跌,不上色(与脉搏榜同一个写法)。
function readingText(r: OiReading | null, t: T): string | null {
  if (r === "new_money") return t("新钱进场");
  if (r === "turnover") return t("只是换手");
  if (r === "outflow") return t("资金撤出");
  if (r === "mixed") return t("两者都有");
  return null;
}

const signedPct = (r: number): string => {
  const p = Math.abs(r) * 100;
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${p < 10 ? p.toFixed(1) : Math.round(p)}%`;
};

export default function OiPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<OiBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<OiQuery>(DEFAULT_OI_QUERY);
  // 地址栏读过一次之后才往回写,否则挂载时的回写会先把带来的参数抹掉。
  const [hydrated, setHydrated] = useState(false);
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  const watch = useWatchlist();
  const { has: isWatched, toggle: toggleWatch } = watch;
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/oi");
      const j = (await res.json()) as OiBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  // 全站读数 10 分钟一格、市场读数每小时一个,接口缓存半分钟:一分钟拉一次足够。标签页
  // 在后台时不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setQuery(parseOiQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...oiQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<OiQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const win = filter.win;
  const winIdx = windowIndex(win);
  const winHours = FILTER_WINDOW_HOURS[win];
  const winLabel = flowWindowLabel(winHours, t);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);

  const allMoves = useMemo(
    () =>
      board
        ? scopedMoves(board.markets, winIdx, { cat: null, watch: null })
        : [],
    [board, winIdx],
  );
  const scoped = useMemo(
    () =>
      board
        ? scopedMoves(board.markets, winIdx, {
            cat: filter.cat,
            watch: filter.watch ? watchSet : null,
          })
        : [],
    [board, winIdx, filter.cat, filter.watch, watchSet],
  );
  const rows = useMemo(() => searchMoves(scoped, query.q), [scoped, query.q]);
  const totals = useMemo(() => totalsOf(scoped), [scoped]);
  const cats = useMemo(() => categoryRows(allMoves), [allMoves]);
  const catOptions = useMemo(
    () => (board ? categoryOptions(board.markets) : null),
    [board],
  );

  const thisYear = new Date(nowSec * 1000).getFullYear();
  const dateTime = (sec: number): string => {
    const d = new Date(sec * 1000);
    return d.toLocaleString(locale, {
      ...(d.getFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };
  const clock = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const sort: SortState = query.sort ?? DEFAULT_OI_SORT;
  const volTip = t(
    "这一段这个市场的成交额：行情快照里的累计成交（Polymarket 给的数，所有成交，不只是大单）两头相减，一头在最新读数那一刻，一头在 {w}，各取 10 分钟以内最近的一轮快照。",
    { w: agoLabel(win, t) },
  );

  const columns = useMemo<DataColumn<OiMove>[]>(
    () => [
      {
        key: "market",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (m) => m.row.title,
        csv: [
          {
            label: t("市场"),
            value: (m) => m.row.title || m.row.slug || m.row.conditionId,
          },
          { label: "conditionId", value: (m) => m.row.conditionId },
          { label: t("品类"), value: (m) => m.row.category },
          { label: t("事件"), value: (m) => m.row.eventTitle },
        ],
        render: (m) => {
          const r = m.row;
          const watched = isWatched(r.conditionId);
          return (
            <div className="mk-cell">
              <button
                type="button"
                className="watch-star"
                aria-pressed={watched}
                aria-label={watched ? t("取消自选") : t("加入自选")}
                title={
                  watched ? t("取消自选") : t("加入自选（只存在这台设备上）")
                }
                onClick={() => toggleWatch(r.conditionId)}
              >
                {watched ? "★" : "☆"}
              </button>
              <div className="mk-cell__body">
                <SiteA
                  href={`/market/${r.conditionId}`}
                  target="_blank"
                  rel="noreferrer"
                  title={t("新标签打开市场卡")}
                >
                  {r.title || r.slug || r.conditionId}
                </SiteA>
                {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
                <div className="mk-cell__sub">
                  <span>{catLabelFineT(t, r.category, r.subcategory)}</span>{" "}
                  {r.eventSlug && r.eventTitle && r.eventTitle !== r.title ? (
                    <>
                      <SiteA
                        className="mk-cell__event"
                        href={`/event/${r.eventSlug}`}
                        target="_blank"
                        rel="noreferrer"
                        title={t("新标签打开事件页")}
                      >
                        {r.eventTitle}
                      </SiteA>{" "}
                    </>
                  ) : null}
                  <span className="mk-cell__acts">
                    <MarketSlugActions slug={r.slug} eventSlug={r.eventSlug} />
                  </span>
                </div>
              </div>
            </div>
          );
        },
      },
      {
        key: "price",
        label: t("价格"),
        tip: t(
          "第一个结果的价格（0–100¢，也就是市场给的概率），行情快照最新一轮。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。",
        ),
        align: "right",
        minor: true,
        sortValue: (m) => m.row.price,
        csv: [
          { label: t("价格"), value: (m) => m.row.price },
          { label: t("价格对应的结果"), value: (m) => m.row.outcome0 },
        ],
        render: (m) => {
          const name = namedOutcome(m.row.outcome0);
          if (m.row.price == null) return <Dash />;
          return (
            <span className="cell-stack">
              <span>{priceCents(m.row.price)}</span>
              {name ? <span className="cell-sub">{name}</span> : null}
            </span>
          );
        },
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t(
          "这个市场最新一次读到的未平仓量（本站每小时给成交前 500 名各读一次）。二元市场的未平仓量就是还开着的完整仓份数，不随价格动。",
        ),
        align: "right",
        sortValue: (m) => m.row.oi,
        csv: [
          { label: t("未平仓量"), value: (m) => m.row.oi },
          { label: t("读于"), value: (m) => isoTime(m.row.oiAt) },
        ],
        render: (m) => (
          <span title={t("读于 {time}", { time: dateTime(m.row.oiAt) })}>
            {usdShort(m.row.oi)}
          </span>
        ),
        bar: { kind: "amount", value: (m) => m.row.oi },
      },
      {
        key: "delta",
        label: t("{w} 增减", { w: winLabel }),
        tip: t(
          "最新读数减去 {w}那一小时的读数。那一小时本站没读到这个市场（当时不在前 500 名，或者没读成）是「—」。",
          { w: agoLabel(win, t) },
        ),
        align: "right",
        sortValue: (m) => m.delta,
        bar: { kind: "signed", value: (m) => m.delta },
        csv: [
          { label: t("{w} 增减", { w: winLabel }), value: (m) => m.delta },
          {
            label: t("{w}的读数", { w: agoLabel(win, t) }),
            value: (m) => m.ref,
          },
        ],
        render: (m) =>
          m.delta == null ? (
            <Dash />
          ) : (
            <Toned
              value={m.delta}
              dead={FLAT_USD}
              text={signedUsdShort(m.delta)}
              title={
                m.ref != null
                  ? t("{w}是 {v}", { w: agoLabel(win, t), v: usdShort(m.ref) })
                  : undefined
              }
            />
          ),
      },
      {
        key: "pct",
        label: t("增减 %"),
        tip: t("增减占 {w}那个读数的比例。", { w: agoLabel(win, t) }),
        align: "right",
        sortValue: (m) => m.pct,
        render: (m) =>
          m.pct == null ? (
            <Dash />
          ) : (
            <Toned value={m.pct} dead={FLAT_PCT} text={pctChange(m.pct)} />
          ),
      },
      {
        key: "vol",
        label: t("{w} 成交", { w: winLabel }),
        tip: volTip,
        align: "right",
        sortValue: (m) => m.vol,
        render: (m) => num(usdShort(m.vol)),
      },
      {
        key: "ratio",
        label: t("增减 ÷ 成交"),
        tip: t(
          "成交不到 {v} 的不算比值（分母太小）。撮合新开一份仓时成交只按一边记，所以比值可能超过 100%。",
          { v: usdPlain(OI_MIN_VOLUME_USD) },
        ),
        align: "right",
        minor: true,
        sortValue: (m) => m.ratio,
        render: (m) => (m.ratio == null ? <Dash /> : signedPct(m.ratio)),
      },
      {
        key: "reading",
        label: t("读法"),
        tip: t(
          "增减 ÷ 成交 ≥ {hi} 记新钱进场，在 ±{lo} 以内记只是换手，≤ −{hi} 记资金撤出，其余记两者都有；成交不到 {v} 的，增减至少 {c} 才按方向记。这几条线是本站定的。",
          {
            hi: `${Math.round(OI_NEW_MONEY_RATIO * 100)}%`,
            lo: `${Math.round(OI_TURNOVER_RATIO * 100)}%`,
            v: usdPlain(OI_MIN_VOLUME_USD),
            c: usdPlain(OI_MIN_CHANGE_USD),
          },
        ),
        sortValue: (m) => readingRank(m.reading),
        csv: (m) => readingText(m.reading, t),
        render: (m) => readingText(m.reading, t) ?? <Dash />,
      },
      {
        key: "path",
        label: t("24h 走势"),
        tip: t(
          "近 24 小时每个整点本站读到的未平仓量，最后一个点是最新读数。只看形状：涨了是绿线、跌了是红线；那个整点没读到画成断开，本站开始读这个市场以前没有线。",
        ),
        align: "right",
        card: "wide",
        render: (m) => (
          <Sparkline
            points={m.row.path}
            from={m.row.pathFrom}
            total={OI_PAGE_PATH_HOURS + 1}
            minRange={PATH_MIN_RANGE}
            flatWithin={PATH_FLAT}
            label={t("近 24 小时未平仓量走势")}
          />
        ),
      },
    ],
    // dateTime 只读 locale、thisYear。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, win, winLabel, volTip, isWatched, toggleWatch, locale],
  );

  const filtersOn = filter.cat != null || filter.watch || query.q.trim() !== "";
  const empty =
    filter.watch && watch.ready && watch.list.length === 0 ? (
      <>
        <div>
          {t(
            "还没有自选市场。先关掉「只看自选」，在总表里点市场名前面的 ☆ 把市场加进来。",
          )}
        </div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => patchFilter({ watch: false })}
        >
          {t("看全部市场")}
        </button>
      </>
    ) : filtersOn ? (
      <>
        <div>{t("没有符合这些条件的市场。")}</div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => {
            patch({ q: "" });
            patchFilter({ cat: null, watch: false });
          }}
        >
          {t("清除筛选")}
        </button>
      </>
    ) : (
      <div>
        {t(
          "还没有市场的未平仓量读数。引擎每小时给成交前 500 名的市场各读一次，第一轮读完以后这里就有了。",
        )}
      </div>
    );

  const global = board?.global ?? null;
  const changeOf = (col: "oi" | "pusd"): OiChange | null =>
    global?.changes.find((c) => c.hours === winHours)?.[col] ?? null;

  const levelCard = (
    label: string,
    level: OiLevel | null,
    ch: OiChange | null,
    hint: string,
    spark: ReactNode,
  ) => (
    <StatCard label={label} spark={spark}>
      <div className="kpi-value" title={hint}>
        {num(usdShort(level?.value))}
      </div>
      <div className="kpi-sub">
        {level == null ? (
          t("还没有读数")
        ) : (
          <>
            {ch == null ? (
              t("还没有 {w}的读数可比", { w: agoLabel(win, t) })
            ) : (
              <span
                title={t("和 {time} 那一格比：{v}", {
                  time: dateTime(ch.refAt),
                  v: usdShort(ch.ref),
                })}
              >
                {t("较 {w}", { w: agoLabel(win, t) })}{" "}
                <Toned
                  value={ch.pct}
                  dead={FLAT_PCT}
                  text={
                    pctChange(ch.pct) +
                    t("（{p}）", { p: signedUsdShort(ch.delta) })
                  }
                />
              </span>
            )}
            {level.stale ? (
              <>
                {" · "}
                <span style={{ color: "var(--ww-warn)" }}>
                  {t("读数停在 {time}", { time: clock(level.at) })}
                </span>
              </>
            ) : null}
          </>
        )}
      </div>
    </StatCard>
  );

  const scopeNote = filter.cat != null || filter.watch ? t("（筛过的）") : "";
  const share =
    global?.oi && global.oi.value > 0 ? totals.oi / global.oi.value : null;

  return (
    <>
      <FilterBar
        dims={DIMS}
        ready={ready}
        filter={filter}
        onChange={patchFilter}
        onClear={clearFilter}
        cats={catOptions}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "时间窗：指标条上的增减、按品类和市场表看多久（和多久以前的读数比）。走势图有自己的区间切换，不跟它走。",
              )}
            </li>
            <li>
              {t(
                "品类：市场表和指标条里的市场合计只算这个品类的市场。全站未平仓量、PUSD 总量说的是全站，按品类那张表列的一直是全部品类。品类下拉里的数是市场个数。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」：只管市场表和指标条里的市场合计。自选只存在这台设备的浏览器里，不上传。",
              )}
            </li>
            <li>
              {t(
                "最小金额这一页没有：未平仓量不按单笔金额分，成交也是所有成交。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("未平仓量")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "未平仓量是还留在市场里的钱。全站的数是 Polymarket 给的，本站每 10 分钟读一次存下来；上游只给现在，所以走势从本站开始记录的那一刻起。",
                  )}
                </li>
                <li>
                  {t(
                    "市场：本站每小时给成交前 500 名的市场各读一次未平仓量。负风险市场（一个事件下几个互斥的结果）的读数会跟着价格动，不能拿来比增减，这一页不列；短周期盘不读。",
                  )}
                </li>
                <li>
                  {t(
                    "新钱还是换手：这一段未平仓量的增减和同一段的成交比，和市场脉搏的未平仓量榜是同四种读法、同几条线；那边按天、成交只算单笔 ≥$2k 的，这边按小时、成交是所有成交。",
                  )}
                </li>
                <li>
                  {t(
                    "这一页不发告警、不进战绩，也不改任何公开数字。想在未平仓量变动时收到通知：点「未平仓量提醒」，在「我的 → 监控规则」设一条个人规则（行情提醒，同样不是信号）。",
                  )}
                </li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "还留在 Polymarket 里的钱：全站未平仓量和 PUSD 总量怎么走、每天进出多少，前 500 个市场里哪些在进钱、哪些在撤钱，是新钱进场还是只是换手。",
          )}
          actions={
            <>
              <WatchButton kind="oi_change" />
              <RefreshControl
                updatedAt={updatedAt}
                loading={loading}
                failed={error != null}
                auto={auto}
                onAutoChange={setAuto}
                intervalLabel={t("每 60 秒自动刷新")}
                onRefresh={() => void load()}
              />
            </>
          }
        />

        {error ? (
          <LoadError
            error={error}
            staleAt={board ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!board && !error ? (
          <div className="ds-empty">{t("加载中…")}</div>
        ) : null}

        {board && global ? (
          <>
            {global.oi?.stale || global.pusd?.stale ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "全站读数停在 {time}（{ago}），超过 40 分钟没有新的读数；下面是那一刻的数，恢复之后会自己接上。",
                  {
                    time: dateTime(
                      Math.max(global.oi?.at ?? 0, global.pusd?.at ?? 0),
                    ),
                    ago: agoText(
                      Math.max(global.oi?.at ?? 0, global.pusd?.at ?? 0),
                      nowSec,
                      t,
                    ),
                  },
                )}
              </div>
            ) : null}
            {board.marketsStale && board.marketsAt != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "市场的未平仓量停在 {time}（{ago}），超过 90 分钟没有新的读数；读数旧过 2.5 小时的市场不再列。",
                  {
                    time: dateTime(board.marketsAt),
                    ago: agoText(board.marketsAt, nowSec, t),
                  },
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
              aria-label={t("未平仓量指标")}
            >
              {levelCard(
                t("全站未平仓量"),
                global.oi,
                changeOf("oi"),
                t(
                  "还留在 Polymarket 全部市场里的钱（Polymarket 给的全站读数），每 10 分钟读一次。",
                ),
                <LevelSpark
                  axis={dayAxis(board.nowSec)}
                  start={global.recent.t0}
                  step={global.recent.step}
                  values={global.recent.oi}
                  label={t("全站未平仓量近 24 小时的走势")}
                  name={t("全站未平仓量")}
                  ctx={{ t, clock, nowSec: board.nowSec }}
                />,
              )}
              {levelCard(
                t("PUSD 总量"),
                global.pusd,
                changeOf("pusd"),
                t(
                  "Polymarket 的美元抵押代币在链上一共有多少（totalSupply），每 10 分钟读一次。",
                ),
                <LevelSpark
                  axis={dayAxis(board.nowSec)}
                  start={global.recent.t0}
                  step={global.recent.step}
                  values={global.recent.pusd}
                  label={t("PUSD 总量近 24 小时的走势")}
                  name={t("PUSD 总量")}
                  ctx={{ t, clock, nowSec: board.nowSec }}
                />,
              )}
              <StatCard label={t("列出的二元市场") + scopeNote}>
                <div className="kpi-value">
                  {t("{n} 个", { n: count(totals.markets) })}
                </div>
                <div className="kpi-sub">
                  {totals.markets === 0
                    ? t("没有读数新鲜的市场")
                    : share != null
                      ? t("未平仓量 {v}，是全站的 {p}", {
                          v: usdShort(totals.oi),
                          p: `${(share * 100).toFixed(1)}%`,
                        })
                      : t("未平仓量 {v}", { v: usdShort(totals.oi) })}
                  {board.negRisk.markets > 0 &&
                  filter.cat == null &&
                  !filter.watch
                    ? ` · ${t("另有 {n} 个负风险市场没列", {
                        n: count(board.negRisk.markets),
                      })}`
                    : ""}
                </div>
              </StatCard>
              <StatCard label={t("这些市场 {w} 增减", { w: winLabel })}>
                <div className="kpi-value">
                  {totals.matched === 0 ? (
                    <Dash />
                  ) : (
                    <Toned
                      value={totals.delta}
                      dead={FLAT_USD}
                      text={signedUsdShort(totals.delta)}
                    />
                  )}
                </div>
                <div className="kpi-sub">
                  {totals.matched === 0
                    ? t("还没有 {w}的读数可比", { w: agoLabel(win, t) })
                    : t("新钱进场 {a} 个 · 资金撤出 {b} 个 · 只是换手 {c} 个", {
                        a: count(totals.readings.new_money),
                        b: count(totals.readings.outflow),
                        c: count(totals.readings.turnover),
                      })}
                </div>
              </StatCard>
            </section>

            <GlobalCharts g={global} nowSec={nowSec} locale={locale} />
            <EmbedSnippet
              path="/embed/oi"
              title="WhaleWatch · Polymarket open interest"
              summary={t("把全站未平仓量这张图嵌到别的网站")}
              width={600}
              height={400}
            />

            <CatStackPanel cats={board.cats} nowSec={nowSec} locale={locale} />

            <CategoryPanel
              rows={cats}
              cat={filter.cat}
              onPick={(c) => patchFilter({ cat: c })}
              winLabel={winLabel}
              ago={agoLabel(win, t)}
            />

            <OiQuadrant
              moves={rows}
              winLabel={winLabel}
              ago={agoLabel(win, t)}
            />

            <DataTable<OiMove>
              id="oi"
              ariaLabel={t("市场的未平仓量")}
              columns={columns}
              rows={rows}
              rowKey={(m) => m.row.conditionId}
              sort={sort}
              onSort={(s) => patch({ sort: s })}
              empty={empty}
              cap={100}
              toolbar={
                <>
                  <input
                    className="ds-input mk-search"
                    type="search"
                    value={query.q}
                    maxLength={QUERY_MAX_LEN}
                    placeholder={t("搜市场、事件或 slug")}
                    aria-label={t("搜市场、事件或 slug")}
                    onChange={(e) => patch({ q: e.target.value })}
                  />
                  <CaveatChip label={t("口径")}>
                    <p>
                      {t(
                        "成交前 500 名里、最近 2.5 小时内读到过未平仓量的二元市场，一行一个。增减是最新读数减去 {w}那一小时的读数；成交是同一段 Polymarket 记的成交额（所有成交）。",
                        { w: agoLabel(win, t) },
                      )}
                    </p>
                    <p>
                      {t(
                        "读法：增减 ÷ 成交 ≥ {hi} 记新钱进场（钱是新开仓进来的），≤ −{hi} 记资金撤出，在 ±{lo} 以内记只是换手（成交了，但钱没多没少），其余记两者都有；成交不到 {v} 的，增减至少 {c} 才按方向记。成交不知道（快照缺了一头）就不判。",
                        {
                          hi: `${Math.round(OI_NEW_MONEY_RATIO * 100)}%`,
                          lo: `${Math.round(OI_TURNOVER_RATIO * 100)}%`,
                          v: usdPlain(OI_MIN_VOLUME_USD),
                          c: usdPlain(OI_MIN_CHANGE_USD),
                        },
                      )}
                    </p>
                    <p>
                      {t(
                        "做市商用抵押金拆出来的库存也算未平仓量：涨了说明有钱锁进来了，不说明有人在押哪一边。",
                      )}
                    </p>
                  </CaveatChip>
                </>
              }
              footer={
                <div className="note-strip">
                  {board.markets.length > 0 ? (
                    <div>
                      {t(
                        "「—」是没有读数，不是 0：{w}那一小时本站没读到这个市场，或者那一段的快照缺了一头。",
                        { w: agoLabel(win, t) },
                      )}
                    </div>
                  ) : null}
                  {board.negRisk.markets > 0 ? (
                    <div>
                      {t(
                        "另有 {n} 个负风险市场（读数合计 {v}）没列：它们的读数跟着价格动。",
                        {
                          n: count(board.negRisk.markets),
                          v: usdShort(board.negRisk.oi),
                        },
                      )}
                    </div>
                  ) : null}
                  {board.marketsAt != null ? (
                    <div>
                      {t("市场的读数最近一次是 {time}（{ago}）。", {
                        time: clock(board.marketsAt),
                        ago: agoText(board.marketsAt, nowSec, t),
                      })}
                    </div>
                  ) : null}
                </div>
              }
            />
          </>
        ) : null}
      </main>
    </>
  );
}
