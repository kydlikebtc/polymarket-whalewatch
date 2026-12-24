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
import type { BoardRow, MarketsBoard } from "../../lib/marketsBoard";
import { isoTime } from "../../lib/tableCsv";
import {
  DEFAULT_FILTER_MIN_USD,
  DEFAULT_FILTER_WINDOW,
  FILTER_DIMS,
  FILTER_WINDOW_HOURS,
  siteFilterEntries,
  type FilterDim,
} from "../../lib/siteFilterRules";
import { SplitKey } from "../charts/Bars";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { centsChange, count, DASH, usdShort } from "../format";
import { useLang } from "../i18n";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import {
  agoText,
  buildMarketColumns,
  Dash,
  flowWindowLabel,
  num,
  PriceCell,
  Toned,
  untilText,
  usdPlain,
} from "./marketColumns";
import {
  boardTotals,
  categoryOptions,
  DEFAULT_FILTERS,
  DEFAULT_QUERY,
  filterRows,
  FLAT_PRICE_DIFF,
  groupEvents,
  marketsQueryEntries,
  parseMarketsQuery,
  QUERY_MAX_LEN,
  THIN_VOL24_USD,
  type EventRow,
  type MarketScope,
  type MarketsQuery,
  type MarketsView,
} from "./marketsView";

// /markets 全市场总表(Coinglass 方向第二期 G2,2026-11-10)。
//
// 一张表看成交最活跃的 1,000 个市场:价格、涨跌、成交、流动性、未平仓量和它的变化、
// 大单净流、聪明钱、截止时间、7 天走势。全部来自本站自己攒的本地表(/api/markets 读
// lib/marketsBoard.ts),访客刷新不会多打一次 Polymarket;每个读数的口径写在那个文件头。
//
// 页面自己只做三件事:筛选,把筛选和排序写进地址栏(发出去的链接打开就是同一张表),
// 把表摆出来。合计条按表里显示的这一批行算。
//
// 筛选分两层(2026-11-11):顶栏下面的全局筛选条(app/filters/)管品类、只看自选、
// 时间窗、最小金额,首页和这一页读的是同一份;表的工具条上是这一页自己的搜索、薄市场、
// 短周期盘。品类和自选在这里筛行(自选的市场 id 不上传);时间窗和最小金额是
// /api/markets 的参数,只改「大单净流」那一列和合计条上的「大单成交」。
//
// 只展示:这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
const MARKET_SORT: SortState = { key: "vol24", dir: "desc" };
const EVENT_SORT: SortState = { key: "vol24", dir: "desc" };
const MARKET_SORT_KEYS = [
  "market",
  "price",
  "ch1h",
  "ch4h",
  "ch24h",
  "ch7d",
  "vol24",
  "vol1w",
  "surge",
  "volTotal",
  "liq",
  "spread",
  "oi",
  "oiCh1h",
  "oiCh4h",
  "oiCh24h",
  "eventOi",
  "flow",
  "smart",
  "ends",
] as const;
const EVENT_SORT_KEYS = [
  "event",
  "markets",
  "vol24",
  "eventVol24",
  "liq",
  "eventOi",
  "flowGross",
  "leadPrice",
  "leadCh24h",
  "ends",
] as const;
const sortKeysOf = (view: MarketsView): readonly string[] =>
  view === "event" ? EVENT_SORT_KEYS : MARKET_SORT_KEYS;

const NO_ROWS: BoardRow[] = [];

/** 这一页读全局筛选的全部四样。 */
const DIMS = FILTER_DIMS;
/** 接口认的那两样:大单净流看多久、多少钱起。品类和自选在页面里筛。 */
const FLOW_DIMS: readonly FilterDim[] = ["win", "min"];

function ToggleBtn({
  on,
  onChange,
  title,
  children,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={on ? "ds-btn ds-btn--sm ds-btn--active" : "ds-btn ds-btn--sm"}
      aria-pressed={on}
      title={title}
      onClick={() => onChange(!on)}
    >
      {children}
    </button>
  );
}

export default function MarketsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<MarketsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<MarketsQuery>(DEFAULT_QUERY);
  // 地址栏读过一次之后才往回写,否则挂载时的回写会先把带来的参数抹掉。
  const [hydrated, setHydrated] = useState(false);
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  const watch = useWatchlist();
  // 换了时间窗或最小金额之后,晚到的上一组的响应不要盖掉新的。
  const seq = useRef(0);

  const boardUrl = `/api/markets${buildQueryString(siteFilterEntries(filter, FLOW_DIMS))}`;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(boardUrl);
      const j = (await res.json()) as MarketsBoard & { error?: string };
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
  }, [boardUrl, locale]);

  // 全局筛选认领过了才拉:否则先按默认值白拉一次。之后时间窗、最小金额一变就重拉。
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

  useEffect(() => {
    setQuery(parseMarketsQuery(window.location.search, sortKeysOf));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...marketsQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<MarketsQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const rows = board?.rows ?? NO_ROWS;
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo<MarketScope>(
    () => ({ cat: filter.cat, watch: filter.watch ? watchSet : null }),
    [filter.cat, filter.watch, watchSet],
  );
  const filtered = useMemo(
    () => filterRows(rows, query, scope),
    [rows, query, scope],
  );
  const totals = useMemo(() => boardTotals(filtered), [filtered]);
  const cats = useMemo(
    () => categoryOptions(rows, { thin: query.thin, short: query.short }),
    [rows, query.thin, query.short],
  );
  const events = useMemo(
    () => (query.view === "event" ? groupEvents(filtered) : []),
    [filtered, query.view],
  );

  const sparkTotal = (board?.sparkSlots ?? 0) + 1;
  const { has: isWatched, toggle: toggleWatch } = watch;
  // 大单净流这一份数实际看了多久、多少钱起(接口给的):表头和合计条照它写,不照筛选条
  // 上现在选的写,换了筛选、新的数还没回来的那一会儿两边才对得上。
  const flowWindowHours =
    board?.flowWindowHours ?? FILTER_WINDOW_HOURS[DEFAULT_FILTER_WINDOW];
  const flowMinUsd = board?.flowMinUsd ?? DEFAULT_FILTER_MIN_USD;
  const flowWin = flowWindowLabel(flowWindowHours, t);
  const flowUsd = usdPlain(flowMinUsd);

  const marketColumns = useMemo<DataColumn<BoardRow>[]>(
    () =>
      buildMarketColumns(t, {
        nowSec,
        sparkTotal,
        isWatched,
        toggleWatch,
        flowWindowHours,
        flowMinUsd,
        win: filter.win,
      }),
    // nowSec 每次渲染都变:截止列跟着数据刷新重算就够了,不放进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, isWatched, toggleWatch, sparkTotal, board, filter.win],
  );

  const eventColumns = useMemo<DataColumn<EventRow>[]>(() => {
    return [
      {
        key: "event",
        label: t("事件"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (e) => e.title,
        csv: [
          { label: t("事件"), value: (e) => e.title || e.eventSlug || e.key },
          { label: t("事件 slug"), value: (e) => e.eventSlug },
          { label: t("品类"), value: (e) => e.category },
          { label: t("二级品类"), value: (e) => e.subcategory },
        ],
        render: (e) => (
          <div className="mk-cell">
            <div className="mk-cell__body">
              <SiteA
                href={
                  e.eventSlug
                    ? `/event/${e.eventSlug}`
                    : `/market/${e.lead.conditionId}`
                }
                target="_blank"
                rel="noreferrer"
                title={
                  e.eventSlug ? t("新标签打开事件页") : t("新标签打开市场卡")
                }
              >
                {e.title || e.eventSlug || e.key}
              </SiteA>
              <div className="mk-cell__sub">
                <span>{catLabelFineT(t, e.category, e.subcategory)}</span>
              </div>
            </div>
          </div>
        ),
      },
      {
        key: "markets",
        label: t("表内市场"),
        tip: t(
          "这个事件有几个市场在这张表里。事件里成交排在 1,000 名以外的市场不在表里。",
        ),
        align: "right",
        sortValue: (e) => e.markets,
        render: (e) => count(e.markets),
      },
      {
        key: "vol24",
        label: t("表内 24h 成交"),
        tip: t("表里这几个市场过去 24 小时成交额的合计。"),
        align: "right",
        sortValue: (e) => e.vol24,
        render: (e) => num(usdShort(e.vol24)),
        bar: { kind: "amount", value: (e) => e.vol24 },
      },
      {
        key: "eventVol24",
        label: t("事件 24h 成交"),
        tip: t(
          "整个事件过去 24 小时的成交额（Polymarket 给的数，含不在表里的市场）。",
        ),
        align: "right",
        minor: true,
        sortValue: (e) => e.eventVol24,
        render: (e) => num(usdShort(e.eventVol24)),
      },
      {
        key: "liq",
        label: t("表内流动性"),
        tip: t("表里这几个市场盘口流动性的合计。"),
        align: "right",
        minor: true,
        sortValue: (e) => e.liq,
        render: (e) => num(usdShort(e.liq)),
      },
      {
        key: "eventOi",
        label: t("事件未平仓量"),
        tip: t("整个事件的未平仓量（Polymarket 给的数）。"),
        align: "right",
        sortValue: (e) => e.eventOi,
        render: (e) => num(usdShort(e.eventOi)),
        bar: { kind: "amount", value: (e) => e.eventOi },
      },
      {
        key: "flowGross",
        label: t("大单成交 {win}", { win: flowWin }),
        tip: t(
          "表里这几个市场近 {h} 个整点小时里单笔 {usd} 以上的主动成交，买卖合计。看多久、多少钱起，跟着顶上的筛选条走。",
          { h: flowWindowHours, usd: flowUsd },
        ),
        align: "right",
        sortValue: (e) => e.flowGross,
        render: (e) => num(usdShort(e.flowGross)),
        bar: { kind: "amount", value: (e) => e.flowGross },
      },
      {
        key: "lead",
        label: t("成交最大的市场"),
        wrap: true,
        card: "wide",
        minWidth: 200,
        csv: [
          {
            label: t("成交最大的市场"),
            value: (e) => e.lead.title || e.lead.slug || e.lead.conditionId,
          },
          {
            label: t("那个市场的 conditionId"),
            value: (e) => e.lead.conditionId,
          },
        ],
        render: (e) => (
          <SiteA
            href={`/market/${e.lead.conditionId}`}
            target="_blank"
            rel="noreferrer"
            title={t("新标签打开市场卡")}
          >
            {e.lead.title || e.lead.slug || e.lead.conditionId}
          </SiteA>
        ),
      },
      {
        key: "leadPrice",
        label: t("价格"),
        menuLabel: t("那个市场的价格"),
        tip: t("成交最大的那个市场第一个结果的价格。"),
        align: "right",
        sortValue: (e) => e.lead.price,
        csv: [
          { label: t("那个市场的价格"), value: (e) => e.lead.price },
          { label: t("价格对应的结果"), value: (e) => e.lead.outcome0 },
        ],
        render: (e) => <PriceCell row={e.lead} />,
      },
      {
        key: "leadCh24h",
        label: "24h",
        menuLabel: t("那个市场的 24h 涨跌"),
        tip: t(
          "价格差：+4.2¢ 就是价格涨了 4.2 美分，也就是概率涨了 4.2 个百分点，不是涨了 4.2%。±0.5¢ 以内显示成灰色。",
        ),
        align: "right",
        sortValue: (e) => e.lead.ch24h,
        render: (e) => (
          <Toned
            value={e.lead.ch24h}
            dead={FLAT_PRICE_DIFF}
            text={centsChange(e.lead.ch24h)}
          />
        ),
      },
      {
        key: "ends",
        label: t("截止"),
        menuLabel: t("最早的截止"),
        tip: t("表里这几个市场里最早的截止时间还有多久。"),
        align: "right",
        firstDir: "asc",
        sortValue: (e) => e.endTs,
        csv: (e) => isoTime(e.endTs),
        render: (e) => {
          const u = untilText(e.endTs, nowSec, t);
          if (!u) return <Dash />;
          return u.past ? <span className="muted">{u.text}</span> : u.text;
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, board]);

  const sort =
    query.sort ?? (query.view === "event" ? EVENT_SORT : MARKET_SORT);
  const filtersOn =
    filter.cat != null ||
    filter.watch ||
    query.q.trim() !== "" ||
    query.thin ||
    query.short;

  const toolbar = (
    <>
      <Segmented<MarketsView>
        ariaLabel={t("一行是一个市场还是一个事件")}
        options={[
          { label: t("按市场"), value: "market" },
          { label: t("按事件"), value: "event" },
        ]}
        value={query.view}
        onChange={(view) => patch({ view, sort: null })}
      />
      <input
        className="ds-input mk-search"
        type="search"
        value={query.q}
        maxLength={QUERY_MAX_LEN}
        placeholder={t("搜市场、事件或 slug")}
        aria-label={t("搜市场、事件或 slug")}
        onChange={(e) => patch({ q: e.target.value })}
      />
      <ToggleBtn
        on={query.thin}
        onChange={(v) => patch({ thin: v })}
        title={t("把 24h 成交不到 {usd} 的市场也显示出来。", {
          usd: usdShort(THIN_VOL24_USD),
        })}
      >
        {t("含成交不到 {usd} 的", { usd: usdShort(THIN_VOL24_USD) })}
      </ToggleBtn>
      <ToggleBtn
        on={query.short}
        onChange={(v) => patch({ short: v })}
        title={t(
          "把几分钟一轮的涨跌盘也显示出来。本站不给它们存历史，所以没有走势、大单净流和未平仓量。",
        )}
      >
        {t("含短周期盘")}
      </ToggleBtn>
    </>
  );

  const empty =
    filter.watch && watch.ready && watch.list.length === 0 ? (
      <>
        <div>
          {t(
            "还没有自选市场。点市场名前面的 ☆ 就加进来了；自选只存在这台设备的浏览器里。",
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
    ) : (
      <>
        <div>{t("没有符合这些条件的市场。")}</div>
        {filtersOn ? (
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => {
              // 清的是筛行的那几样:这一页自己的,加上全局的品类和自选。时间窗和最小
              // 金额不筛行,不动。
              patch({ ...DEFAULT_FILTERS });
              patchFilter({ cat: null, watch: false });
            }}
          >
            {t("清除筛选")}
          </button>
        ) : null}
      </>
    );

  const legend = board ? (
    <div className="note-strip">
      <div>
        {t(
          "涨跌是价格差：+4.2¢ 就是概率涨了 4.2 个百分点；只有金额的变化才写百分比。大单净流和聪明钱的正数，都是偏向价格列那个结果。",
        )}
      </div>
      {query.view === "event" ? null : (
        <SplitKey
          label={t("聪明钱下面的条：两边的持仓市值各占多少。")}
          a={t("价格那一列的结果")}
          b={t("另一个结果")}
        />
      )}
      <div>
        {t(
          "「—」是没有读数，不是 0。涨跌、价差、截止：上游没给。未平仓量：市场不在成交前 500 名，或者最近两个半小时没读到。大单净流：市场进表还不满一个整点小时，或者是短周期盘。聪明钱：持仓快照没有或超过 3 小时。走势：小时线还不到两个点。",
        )}
      </div>
      <div>
        {t(
          "负风险盘（一个事件下几个互斥的结果）的未平仓量读数会跟着价格动：灰字显示，不参与排序，也不计入上面的合计。",
        )}
      </div>
      {board.flowHours < board.flowWindowHours ? (
        <div>
          {t(
            "大单净流现在只覆盖近 {h} 个整点小时里的 {n} 个：别的小时本站还没有读全，或者还没有记录。",
            { h: board.flowWindowHours, n: board.flowHours },
          )}
        </div>
      ) : null}
      {board.historyFrom != null ? (
        <div>
          {t("本站从 {time} 开始记录行情，走势线最早从那一刻画起。", {
            time: new Date(board.historyFrom * 1000).toLocaleString(locale, {
              year: "numeric",
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            }),
          })}
        </div>
      ) : null}
    </div>
  ) : null;

  const asOfTime =
    board?.asOf != null
      ? new Date(board.asOf * 1000).toLocaleTimeString(locale, {
          hour12: false,
        })
      : null;

  return (
    <>
      <FilterBar
        ready={ready}
        filter={filter}
        onChange={patchFilter}
        onClear={clearFilter}
        cats={board ? cats : null}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类和「只看自选」：表里只列这些市场，表上面的合计跟着表走。",
              )}
            </li>
            <li>
              {t(
                "时间窗和最小金额：只改「大单净流」这一列和合计里的「大单成交」，加近多少个整点小时、单笔多少钱起。",
              )}
            </li>
            <li>
              {t(
                "涨跌每一段各有一列（1h、4h、24h、7 日），每一列看的是自己名字里的那一段；时间窗只决定默认显示哪一列：选了哪一段，那一段的涨跌默认就显示（你在「列」里自己勾过的，以你勾的为准）。成交、未平仓量和它的变化不跟时间窗走。",
              )}
            </li>
            <li>
              {t("搜索、薄市场、短周期盘是这张表自己的筛选，在表的工具条上。")}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("全市场总表")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "表里是 Polymarket 上 24 小时成交最大的 1,000 个市场，每 5 分钟更新一轮；价格、涨跌、成交、流动性、价差是那一轮 Polymarket 给的数。",
                  )}
                </li>
                <li>
                  {t(
                    "未平仓量每小时读一次，只有成交前 500 名的市场有；变化是和 1、4、24 小时前那次读数比。",
                  )}
                </li>
                <li>
                  {t(
                    "大单净流只算单笔 $2,000 以上的主动成交（顶上的「最小金额」可以调到 $10,000 或 $50,000 起），而且只算读全了的整点小时；更小的成交这里看不到。",
                  )}
                </li>
                <li>
                  {t(
                    "聪明钱是本站聪明钱池里的钱包每小时一次的持仓快照，不是全市场的持仓。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "成交最活跃的 1,000 个市场放在一张表里：价格和涨跌、成交、未平仓量、大单往哪边流、聪明钱站哪边。点表头排序，点 ☆ 加自选。",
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
            staleAt={board ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!board && !error ? (
          <div className="ds-empty">{t("加载中…")}</div>
        ) : null}

        {board && board.asOf == null ? (
          <div className="ds-empty">
            {t(
              "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
            )}
          </div>
        ) : null}

        {board && board.asOf != null ? (
          <>
            {board.stale ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "行情快照停在 {time}（{ago}），下面是那一刻的数。快照恢复之后这里会自己接上。",
                  {
                    time: asOfTime ?? DASH,
                    ago: agoText(board.asOf, nowSec, t),
                  },
                )}
              </div>
            ) : board.partial ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "最近一轮快照没有读完（上游超时或报错），表里可能缺一部分市场，下一轮会补上。",
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
            >
              <StatCard label={t("显示的市场")}>
                <div className="kpi-value">{count(totals.markets)}</div>
                <div className="kpi-sub">
                  {t("快照 {time}（{ago}）· 全表共 {n} 个", {
                    time: asOfTime ?? DASH,
                    ago: agoText(board.asOf, nowSec, t),
                    n: count(rows.length),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("24h 成交合计")}>
                <div className="kpi-value">{num(usdShort(totals.vol24))}</div>
                <div
                  className="kpi-sub"
                  title={t(
                    "按 24h 的价格变化数：±0.5¢ 以内算持平，上游没给变化的不计。",
                  )}
                >
                  <span className="up">
                    {t("涨 {n}", { n: count(totals.up) })}
                  </span>
                  {" · "}
                  <span className="down">
                    {t("跌 {n}", { n: count(totals.down) })}
                  </span>
                  {" · "}
                  {t("平 {n}", { n: count(totals.flat) })}
                </div>
              </StatCard>
              <StatCard label={t("未平仓量合计")}>
                <div className="kpi-value">{num(usdShort(totals.oi))}</div>
                <div className="kpi-sub">
                  {t("{n} 个市场有读数 · 不含负风险盘", {
                    n: count(totals.oiMarkets),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("大单成交 {win}", { win: flowWin })}>
                <div className="kpi-value">
                  {num(usdShort(totals.flowGross))}
                </div>
                <div className="kpi-sub">
                  {totals.flowN != null
                    ? board.flowHours < board.flowWindowHours
                      ? // 这一段没有读全(本站刚开始记,或者中间漏了几个小时):数旁边就说,
                        // 不让人把半截的合计当成整段的。
                        t(
                          "{n} 笔 · 单笔 {usd} 以上 · 读全了 {k} / {h} 个小时",
                          {
                            n: count(totals.flowN),
                            usd: flowUsd,
                            k: board.flowHours,
                            h: board.flowWindowHours,
                          },
                        )
                      : t("{n} 笔 · 单笔 {usd} 以上的主动成交", {
                          n: count(totals.flowN),
                          usd: flowUsd,
                        })
                    : board.flowHours === 0
                      ? t("单笔 {usd} 以上的主动成交 · 还没有读全的小时", {
                          usd: flowUsd,
                        })
                      : t("单笔 {usd} 以上的主动成交", { usd: flowUsd })}
                </div>
              </StatCard>
            </section>

            {query.view === "event" ? (
              <DataTable<EventRow>
                id="markets-events"
                ariaLabel={t("全市场总表（按事件）")}
                columns={eventColumns}
                rows={events}
                rowKey={(e) => e.key}
                sort={sort}
                onSort={(s) => patch({ sort: s })}
                toolbar={toolbar}
                empty={empty}
                footer={legend}
              />
            ) : (
              <DataTable<BoardRow>
                id="markets"
                ariaLabel={t("全市场总表")}
                columns={marketColumns}
                rows={filtered}
                rowKey={(r) => r.conditionId}
                sort={sort}
                onSort={(s) => patch({ sort: s })}
                toolbar={toolbar}
                empty={empty}
                footer={legend}
              />
            )}
          </>
        ) : null}
      </main>
    </>
  );
}
