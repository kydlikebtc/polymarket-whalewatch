"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { BoardRow, MarketsBoard } from "../../lib/marketsBoard";
import { Sparkline } from "../charts/Sparkline";
import {
  agoParts,
  centsChange,
  count,
  DASH,
  pctChange,
  priceCents,
  signedUsdShort,
  TONE_COLOR,
  toneOf,
  untilParts,
  usdShort,
} from "../format";
import { useLang } from "../i18n";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  MarketSlugActions,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import {
  boardTotals,
  CAT_OTHER,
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
  type MarketsQuery,
  type MarketsView,
} from "./marketsView";

// /markets 全市场总表(Coinglass 方向第二期 G2,2026-11-10)。
//
// 一张表看成交最活跃的 1,000 个市场:价格、涨跌、成交、流动性、未平仓量和它的变化、
// 大单净流、聪明钱、截止时间、7 天走势。全部来自本站自己攒的本地表(/api/markets 读
// lib/marketsBoard.ts),访客刷新不会多打一次 Polymarket;每个读数的口径写在那个文件头。
//
// 页面自己只做三件事:筛选(品类、搜索、自选、薄市场和短周期盘),把筛选和排序写进
// 地址栏(发出去的链接打开就是同一张表),把表摆出来。合计条按表里显示的这一批行算。
//
// 只展示:这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 涨跌以外带正负的数(净流、聪明钱差额)四舍五入到整美元以后是 0 就算持平。 */
const FLAT_USD = 0.5;
/** 未平仓量变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;
/** 迷你走势的读数是价格 × 10,000:首尾差不到 0.5¢ 算持平,纵轴至少撑开 2¢。 */
const SPARK_FLAT = 50;
const SPARK_MIN_RANGE = 200;

const MARKET_SORT: SortState = { key: "vol24", dir: "desc" };
const EVENT_SORT: SortState = { key: "vol24", dir: "desc" };
const MARKET_SORT_KEYS = [
  "market",
  "price",
  "ch1h",
  "ch24h",
  "ch7d",
  "vol24",
  "vol1w",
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

type TFn = (zh: string, params?: Record<string, string | number>) => string;

const Dash = () => <span className="faint">{DASH}</span>;

/** 一个写好的数:是「—」就画成浅灰。 */
const num = (s: string): ReactNode => (s === DASH ? <Dash /> : s);

function Toned({
  value,
  dead,
  text,
  title,
}: {
  value: number | null;
  dead: number;
  text: string;
  title?: string;
}) {
  return (
    <span style={{ color: TONE_COLOR[toneOf(value, dead)] }} title={title}>
      {text}
    </span>
  );
}

function untilText(
  ts: number | null,
  nowSec: number,
  t: TFn,
): { text: string; past: boolean } | null {
  const u = untilParts(ts, nowSec);
  if (!u) return null;
  const span =
    u.unit === "d"
      ? t("{n} 天", { n: u.n })
      : u.unit === "h"
        ? t("{n} 小时", { n: u.n })
        : t("{n} 分钟", { n: u.n });
  return { text: u.past ? t("已过 {span}", { span }) : span, past: u.past };
}

function agoText(ts: number, nowSec: number, t: TFn): string {
  const a = agoParts(ts, nowSec);
  if (a.unit === "s") return t("{n} 秒前", { n: a.n });
  if (a.unit === "m") return t("{n} 分钟前", { n: a.n });
  if (a.unit === "h") return t("{n} 小时前", { n: a.n });
  return t("{n} 天前", { n: a.n });
}

/** 价格下面要不要写结果名:绝大多数市场第一个结果是 Yes,只在不是的时候写。 */
const namedOutcome = (o: string | null): string | null =>
  o && o.trim().toLowerCase() !== "yes" ? o : null;

function PriceCell({ row }: { row: BoardRow }) {
  const name = namedOutcome(row.outcome0);
  if (row.price == null) return <Dash />;
  return (
    <span className="cell-stack">
      <span>{priceCents(row.price)}</span>
      {name ? <span className="cell-sub">{name}</span> : null}
    </span>
  );
}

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
  const watch = useWatchlist();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/markets");
      const j = (await res.json()) as MarketsBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  // 快照 5 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setQuery(parseMarketsQuery(window.location.search, sortKeysOf));
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    replaceUrlQuery(buildQueryString(marketsQueryEntries(query)));
  }, [query, hydrated]);

  const patch = useCallback(
    (p: Partial<MarketsQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const rows = board?.rows ?? NO_ROWS;
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const filtered = useMemo(
    () => filterRows(rows, query, watchSet),
    [rows, query, watchSet],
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

  const catName = useCallback(
    (key: string): string =>
      key === CAT_OTHER ? t("其他") : catLabelFineT(t, key, null),
    [t],
  );
  const sparkTotal = (board?.sparkSlots ?? 0) + 1;
  const { has: isWatched, toggle: toggleWatch } = watch;

  const marketColumns = useMemo<DataColumn<BoardRow>[]>(() => {
    const change = (d: number | null): ReactNode => (
      <Toned value={d} dead={FLAT_PRICE_DIFF} text={centsChange(d)} />
    );
    // 负风险盘(一个事件下几个互斥结果)的未平仓量读数会跟着价格动(lib/oiSnapshot.ts
    // 开头):照显示,但灰字、不上色、不参与排序,和 /pulse 的「不判读法、不排」一致。
    const negRiskTip = t(
      "负风险盘（一个事件下几个互斥的结果）：未平仓量的读数会跟着价格动，只作参考。看事件的未平仓量更准。",
    );
    const oiCell = (r: BoardRow, text: string): ReactNode =>
      text === DASH ? (
        <Dash />
      ) : r.negRisk ? (
        <span className="muted" title={negRiskTip}>
          {text}
        </span>
      ) : (
        text
      );
    const oiChange = (r: BoardRow, f: number | null): ReactNode =>
      r.negRisk ? (
        oiCell(r, pctChange(f))
      ) : (
        <Toned value={f} dead={FLAT_PCT} text={pctChange(f)} />
      );
    const changeTip = t(
      "价格差：+4.2¢ 就是价格涨了 4.2 美分，也就是概率涨了 4.2 个百分点，不是涨了 4.2%。±0.5¢ 以内显示成灰色。",
    );
    return [
      {
        key: "market",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (r) => r.title,
        render: (r) => {
          const watched = isWatched(r.conditionId);
          const cat = catLabelFineT(t, r.category, r.subcategory);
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
                <a
                  href={`/market/${r.conditionId}`}
                  target="_blank"
                  rel="noreferrer"
                  title={t("新标签打开市场卡")}
                >
                  {r.title || r.slug || r.conditionId}
                </a>
                {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
                <div className="mk-cell__sub">
                  <span>{cat}</span>{" "}
                  {r.eventSlug && r.eventTitle && r.eventTitle !== r.title ? (
                    <>
                      <a
                        className="mk-cell__event"
                        href={`/event/${r.eventSlug}`}
                        target="_blank"
                        rel="noreferrer"
                        title={t("新标签打开事件页")}
                      >
                        {r.eventTitle}
                      </a>{" "}
                    </>
                  ) : null}
                  {r.shortWindow ? (
                    <>
                      <Tag>{t("短周期盘")}</Tag>{" "}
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
          "第一个结果的价格（0–100¢，也就是市场给的概率）。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。",
        ),
        align: "right",
        sortValue: (r) => r.price,
        render: (r) => <PriceCell row={r} />,
      },
      {
        key: "ch1h",
        label: "1h",
        menuLabel: t("1h 涨跌"),
        tip: changeTip,
        align: "right",
        minor: true,
        sortValue: (r) => r.ch1h,
        render: (r) => change(r.ch1h),
      },
      {
        key: "ch24h",
        label: "24h",
        menuLabel: t("24h 涨跌"),
        tip: changeTip,
        align: "right",
        sortValue: (r) => r.ch24h,
        render: (r) => change(r.ch24h),
      },
      {
        key: "ch7d",
        label: t("7 日"),
        menuLabel: t("7 日涨跌"),
        tip: changeTip,
        align: "right",
        minor: true,
        sortValue: (r) => r.ch7d,
        render: (r) => change(r.ch7d),
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        tip: t("过去 24 小时的成交额（Polymarket 给的数）。"),
        align: "right",
        sortValue: (r) => r.vol24,
        render: (r) => num(usdShort(r.vol24)),
      },
      {
        key: "vol1w",
        label: t("7 日成交"),
        tip: t("过去 7 天的成交额（Polymarket 给的数）。"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.vol1w,
        render: (r) => num(usdShort(r.vol1w)),
      },
      {
        key: "volTotal",
        label: t("累计成交"),
        tip: t("这个市场开盘以来的成交额（Polymarket 给的数）。"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.volTotal,
        render: (r) => num(usdShort(r.volTotal)),
      },
      {
        key: "liq",
        label: t("流动性"),
        tip: t("盘口上挂着的流动性（Polymarket 给的数）。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.liq,
        render: (r) => num(usdShort(r.liq)),
      },
      {
        key: "spread",
        label: t("价差"),
        tip: t("买一和卖一之间差多少。"),
        align: "right",
        defaultHidden: true,
        firstDir: "asc",
        sortValue: (r) => r.spread,
        render: (r) => num(priceCents(r.spread)),
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t(
          "还留在这个市场里的钱：没平掉的完整仓位有多少份，一份 $1。每小时读一次，只有成交前 500 名的市场有。负风险盘的读数会跟着价格动，灰字显示、不参与排序。",
        ),
        align: "right",
        sortValue: (r) => (r.negRisk ? null : r.oi),
        render: (r) => oiCell(r, usdShort(r.oi)),
      },
      {
        key: "oiCh1h",
        label: t("未平仓 1h"),
        menuLabel: t("未平仓量 1h 变化"),
        tip: t("未平仓量和 1 小时前那次读数比，变了百分之几。"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => (r.negRisk ? null : r.oiCh1h),
        render: (r) => oiChange(r, r.oiCh1h),
      },
      {
        key: "oiCh4h",
        label: t("未平仓 4h"),
        menuLabel: t("未平仓量 4h 变化"),
        tip: t("未平仓量和 4 小时前那次读数比，变了百分之几。"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => (r.negRisk ? null : r.oiCh4h),
        render: (r) => oiChange(r, r.oiCh4h),
      },
      {
        key: "oiCh24h",
        label: t("未平仓 24h"),
        menuLabel: t("未平仓量 24h 变化"),
        tip: t("未平仓量和 24 小时前那次读数比，变了百分之几。"),
        align: "right",
        minor: true,
        sortValue: (r) => (r.negRisk ? null : r.oiCh24h),
        render: (r) => oiChange(r, r.oiCh24h),
      },
      {
        key: "eventOi",
        label: t("事件未平仓量"),
        tip: t(
          "这个市场所属的整个事件的未平仓量（Polymarket 给的数）。负风险盘看这一列。",
        ),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.eventOi,
        render: (r) => num(usdShort(r.eventOi)),
      },
      {
        key: "flow",
        label: t("大单净流"),
        menuLabel: t("大单净流 24h"),
        tip: t(
          "近 24 个整点小时里单笔 $2,000 以上的主动成交：买价格列那个结果、卖另一个结果算流入，反过来算流出。正数是净流向价格列那个结果。",
        ),
        align: "right",
        sortValue: (r) => r.flowNet,
        render: (r) =>
          r.flowNet == null ? (
            <Dash />
          ) : (
            <Toned
              value={r.flowNet}
              dead={FLAT_USD}
              text={signedUsdShort(r.flowNet)}
              title={t("买卖合计 {gross} · {n} 笔 · 覆盖 {h} 个整点小时", {
                gross: usdShort(r.flowGross),
                n: count(r.flowN),
                h: r.flowHours,
              })}
            />
          ),
      },
      {
        key: "smart",
        label: t("聪明钱"),
        tip: t(
          "本站聪明钱池里的钱包在这个市场两边的持仓市值之差（正数偏向价格列那个结果），后面是两边各有几个钱包。两边仓位差不多大的对冲钱包不计。",
        ),
        align: "right",
        sortValue: (r) => (r.smart ? r.smart.usd0 - r.smart.usd1 : null),
        render: (r) => {
          const s = r.smart;
          if (!s) return <Dash />;
          if (s.w0 + s.w1 === 0) return <span className="faint">0</span>;
          const net = s.usd0 - s.usd1;
          return (
            <span
              title={t("{o0}：{w0} 个钱包，{u0}；{o1}：{w1} 个钱包，{u1}", {
                o0: r.outcome0 ?? t("第一个结果"),
                w0: s.w0,
                u0: usdShort(s.usd0),
                o1: r.outcome1 ?? t("第二个结果"),
                w1: s.w1,
                u1: usdShort(s.usd1),
              })}
            >
              <Toned value={net} dead={FLAT_USD} text={signedUsdShort(net)} />
              <span className="muted">
                {" "}
                {s.w0}:{s.w1}
              </span>
            </span>
          );
        },
      },
      {
        key: "ends",
        label: t("截止"),
        tip: t("离市场写明的截止时间还有多久。结算可能比它晚。"),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.endTs,
        render: (r) => {
          const u = untilText(r.endTs, nowSec, t);
          if (!u) return <Dash />;
          return u.past ? <span className="muted">{u.text}</span> : u.text;
        },
      },
      {
        key: "spark",
        label: t("7 日走势"),
        tip: t(
          "近 7 天的价格，每 4 小时一个点，最后一个点是现价。本站开始记录这个市场之前没有线；中间缺的时段画成断开。",
        ),
        align: "right",
        card: "wide",
        render: (r) => (
          <Sparkline
            points={r.spark}
            from={r.sparkFrom}
            total={sparkTotal}
            minRange={SPARK_MIN_RANGE}
            flatWithin={SPARK_FLAT}
            label={t("近 7 天价格走势")}
          />
        ),
      },
    ];
    // nowSec 每次渲染都变:截止列跟着数据刷新重算就够了,不放进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, isWatched, toggleWatch, sparkTotal, board]);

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
        render: (e) => (
          <div className="mk-cell">
            <div className="mk-cell__body">
              <a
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
              </a>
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
      },
      {
        key: "flowGross",
        label: t("大单成交"),
        menuLabel: t("大单成交 24h"),
        tip: t(
          "表里这几个市场近 24 个整点小时里单笔 $2,000 以上的主动成交，买卖合计。",
        ),
        align: "right",
        sortValue: (e) => e.flowGross,
        render: (e) => num(usdShort(e.flowGross)),
      },
      {
        key: "lead",
        label: t("成交最大的市场"),
        wrap: true,
        card: "wide",
        minWidth: 200,
        render: (e) => (
          <a
            href={`/market/${e.lead.conditionId}`}
            target="_blank"
            rel="noreferrer"
            title={t("新标签打开市场卡")}
          >
            {e.lead.title || e.lead.slug || e.lead.conditionId}
          </a>
        ),
      },
      {
        key: "leadPrice",
        label: t("价格"),
        menuLabel: t("那个市场的价格"),
        tip: t("成交最大的那个市场第一个结果的价格。"),
        align: "right",
        sortValue: (e) => e.lead.price,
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
    query.cat != null ||
    query.q.trim() !== "" ||
    query.watch ||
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
      <label className="filter-row">
        <span className="filter-row__label">{t("品类")}</span>
        <select
          className="ds-input dt__select"
          value={query.cat ?? ""}
          onChange={(e) => patch({ cat: e.target.value || null })}
        >
          <option value="">{t("全部品类")}</option>
          {cats.map((o) => (
            <option key={o.key} value={o.key}>
              {catName(o.key)} · {o.markets}
            </option>
          ))}
          {query.cat != null && !cats.some((o) => o.key === query.cat) ? (
            <option value={query.cat}>{catName(query.cat)} · 0</option>
          ) : null}
        </select>
      </label>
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
        on={query.watch}
        onChange={(v) => patch({ watch: v })}
        title={t("只显示加了星标的市场。自选只存在这台设备的浏览器里。")}
      >
        {watch.list.length > 0
          ? t("只看自选 {n}", { n: watch.list.length })
          : t("只看自选")}
      </ToggleBtn>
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
    query.watch && watch.ready && watch.list.length === 0 ? (
      <>
        <div>
          {t(
            "还没有自选市场。点市场名前面的 ☆ 就加进来了；自选只存在这台设备的浏览器里。",
          )}
        </div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => patch({ watch: false })}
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
            onClick={() => patch({ ...DEFAULT_FILTERS })}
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
      {board.flowHours < 24 ? (
        <div>
          {t("大单净流现在只覆盖近 24 小时里的 {n} 个整点小时。", {
            n: board.flowHours,
          })}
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
                  "大单净流只算单笔 $2,000 以上的主动成交，而且只算读全了的整点小时；更小的成交这里看不到。",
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
      {!board && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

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
            <StatCard label={t("大单成交 24h")}>
              <div className="kpi-value">{num(usdShort(totals.flowGross))}</div>
              <div className="kpi-sub">
                {totals.flowN != null
                  ? t("{n} 笔 · 单笔 $2,000 以上的主动成交", {
                      n: count(totals.flowN),
                    })
                  : board.flowHours === 0
                    ? t("单笔 $2,000 以上的主动成交 · 还没有读全的小时")
                    : t("单笔 $2,000 以上的主动成交")}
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
  );
}
