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
import type { CalendarBoard, SettlingMarket } from "../../lib/calendarBoard";
import {
  CALENDAR_PAGE_DAYS,
  type CalendarKind,
  type SettlingPhase,
} from "../../lib/calendarRules";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { isoTime } from "../../lib/tableCsv";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, DASH, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText, Dash, num, untilText } from "../markets/marketColumns";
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
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import {
  calendarCategoryOptions,
  calendarQueryEntries,
  calendarRows,
  DEFAULT_CALENDAR_QUERY,
  DEFAULT_CALENDAR_SORT,
  DEFAULT_SETTLE_SORT,
  eventsPerDay,
  groupCalendar,
  inCalendarScope,
  localDayStart,
  next24h,
  parseCalendarQuery,
  settlingCounts,
  type CalendarDay,
  type CalendarEvent,
  type CalendarQuery,
} from "./calendarView";
import { CalendarWave } from "./CalendarWave";

// 结算与开赛日历(Coinglass 方向第三期 G25,2026-11-11)。
//
// 上面一张表是往后 7 天要截止的市场和要开赛的比赛:按访客自己的时区分天,同一个事件
// 同一天的并成一行,默认按日期排、同一天里按未平仓量从大到小。下面一张是正在结算的
// 市场(挑战期、被质疑、UMA 投票),按未平仓量排。
//
// 数全部来自本地:/api/calendar(lib/calendarBoard.ts)从行情快照和本站每 10 分钟查一次
// 的结算进度现算,零上游。顶上的全局筛选条这一页只读品类和「只看自选」(看的是往后,
// 不是往回,时间窗和最小金额管不着它);两样都在浏览器里筛,自选的市场 id 不上传。
//
// 只展示:提议不是结果,这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "watch"];

type TFn = (zh: string, params?: Record<string, string | number>) => string;

function phaseText(phase: SettlingPhase, t: TFn): string {
  if (phase === "proposed") return t("挑战期");
  if (phase === "challenged") return t("被质疑 · 等重新提议");
  return t("UMA 投票中");
}

function phaseTag(phase: SettlingPhase, t: TFn) {
  const text = phaseText(phase, t);
  return phase === "proposed" ? (
    <Tag>{text}</Tag>
  ) : (
    <Tag variant="warn">{text}</Tag>
  );
}

function phaseTip(s: SettlingMarket, t: TFn): string {
  if (s.source === "gamma") {
    return s.phase === "proposed"
      ? t(
          "行情快照里 gamma 给的状态：已有人提交了结果，挑战期内还能被质疑。本站没有跟踪这个市场的结算进度，所以没有那份提议和预计结算时刻。",
        )
      : t(
          "行情快照里 gamma 给的状态：提议被质疑了。gamma 的状态分不出是在等重新提议，还是已经交给 UMA 投票。",
        );
  }
  if (s.phase === "proposed") {
    return t("已有人提议结果，挑战期内还能被质疑。");
  }
  if (s.phase === "challenged") {
    return t("首个提议被质疑，等有人重新提议。");
  }
  return t("重新提议又被质疑，交给 UMA 投票裁决。");
}

export default function CalendarPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<CalendarBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<CalendarQuery>(DEFAULT_CALENDAR_QUERY);
  // 地址栏读过一次之后才往回写,否则挂载时的回写会先把带来的参数抹掉。
  const [hydrated, setHydrated] = useState(false);
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  const watch = useWatchlist();
  const seq = useRef(0);
  // 访客的时区:分天、写时刻都按它。挂载以后才读(服务端渲染没有访客的时区)。
  const [offsetMin, setOffsetMin] = useState(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/calendar");
      const j = (await res.json()) as CalendarBoard & { error?: string };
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

  // 快照 5 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setOffsetMin(new Date().getTimezoneOffset());
    setQuery(parseCalendarQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...calendarQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<CalendarQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo(
    () => ({ cat: filter.cat, watch: filter.watch ? watchSet : null }),
    [filter.cat, filter.watch, watchSet],
  );
  const markets = useMemo(
    () => (board ? board.markets.filter((m) => inCalendarScope(m, scope)) : []),
    [board, scope],
  );
  const settling = useMemo(
    () =>
      board ? board.settling.filter((s) => inCalendarScope(s, scope)) : [],
    [board, scope],
  );
  const events = useMemo(
    () => groupCalendar(markets, nowSec, offsetMin),
    [markets, nowSec, offsetMin],
  );
  // 日期条上的数跟着「截止 / 开赛」走:点哪一天,表里就是那么多行。
  const kindEvents = useMemo(
    () =>
      query.kind === "all"
        ? events
        : events.filter((e) => e.kind === query.kind),
    [events, query.kind],
  );
  const perDay = useMemo(() => eventsPerDay(kindEvents), [kindEvents]);
  const rows = useMemo(() => calendarRows(events, query), [events, query]);
  const cats = useMemo(
    () =>
      board
        ? calendarCategoryOptions(
            board.markets,
            board.settling,
            nowSec,
            offsetMin,
          )
        : null,
    [board, nowSec, offsetMin],
  );
  const soon = useMemo(() => next24h(markets, nowSec), [markets, nowSec]);
  const phases = useMemo(() => settlingCounts(settling), [settling]);
  const weekMarkets = events.reduce((a, e) => a + e.markets, 0);
  const weekStarts = events.filter((e) => e.kind === "start").length;

  // 日期和时刻都按浏览器自己的时区写(就是 offsetMin 的那个时区)。写日期取那一天的
  // 中午:夏令时前后差一个小时,也还落在同一天。
  const dayLabel = (i: number): string => {
    if (i === 0) return t("今天");
    if (i === 1) return t("明天");
    return new Date(
      (localDayStart(i, nowSec, offsetMin) + 43_200) * 1000,
    ).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      weekday: "short",
    });
  };
  /** 导出用:本地第几天 → 这台设备时区里的年-月-日。 */
  const dayIso = (i: number): string => {
    const d = new Date((localDayStart(i, nowSec, offsetMin) + 43_200) * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const clock = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  // 不在今年的日期带上年份(年底截止的市场,换算到访客的时区可能已经是明年)。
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

  const sort: SortState = query.sort ?? DEFAULT_CALENDAR_SORT;
  const settleSort: SortState = query.settleSort ?? DEFAULT_SETTLE_SORT;

  const columns = useMemo<DataColumn<CalendarEvent>[]>(
    () => [
      {
        key: "title",
        label: t("事件"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (e) => e.title,
        csv: [
          { label: t("事件"), value: (e) => e.title || e.key },
          { label: t("事件 slug"), value: (e) => e.eventSlug },
          {
            label: t("开赛还是截止"),
            value: (e) => (e.kind === "start" ? t("开赛") : t("截止")),
          },
          { label: t("品类"), value: (e) => e.category },
        ],
        render: (e) => (
          <div className="mk-cell__body">
            <SiteA
              href={
                e.eventSlug
                  ? `/event/${encodeURIComponent(e.eventSlug)}`
                  : `/market/${e.lead.conditionId}`
              }
              target="_blank"
              rel="noreferrer"
              title={
                e.eventSlug ? t("新标签打开事件页") : t("新标签打开市场卡")
              }
            >
              {e.title || e.key}
            </SiteA>
            {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
            <div className="mk-cell__sub">
              <Tag>{e.kind === "start" ? t("开赛") : t("截止")}</Tag>{" "}
              <span>{catLabelFineT(t, e.category, e.subcategory)}</span>{" "}
              {e.markets > 1 ? (
                <>
                  <span>{t("{n} 个市场", { n: count(e.markets) })}</span>{" "}
                </>
              ) : null}
              {e.settling ? phaseTag(e.settling, t) : null}
            </div>
          </div>
        ),
      },
      {
        key: "day",
        label: t("日期"),
        firstDir: "asc",
        sortValue: (e) => e.day,
        csv: (e) => dayIso(e.day),
        render: (e) => dayLabel(e.day),
      },
      {
        key: "at",
        label: t("时刻"),
        tip: t(
          "比赛看开赛时刻，别的市场看写明的截止时间；按你这台设备的时区写。结算可能比截止晚。",
        ),
        firstDir: "asc",
        sortValue: (e) => e.at,
        csv: (e) => isoTime(e.at),
        render: (e) => {
          const u = untilText(e.at, nowSec, t);
          return (
            <span className="cell-stack cell-stack--start">
              <span>{clock(e.at)}</span>
              {u && !u.past ? (
                <span className="cell-sub">
                  {t("{span}后", { span: u.text })}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "lead",
        label: t("领先"),
        tip: t(
          "一个市场：价格高的那一边。一个事件下几个互斥的结果：价格最高的那个。几个各自独立的市场（比如一场比赛的几个盘口）：成交最大的那个市场里价格高的那一边。",
        ),
        wrap: true,
        minWidth: 140,
        sortValue: (e) => e.lead.price,
        csv: [
          { label: t("领先"), value: (e) => e.lead.price },
          { label: t("领先的结果"), value: (e) => e.lead.text },
        ],
        render: (e) =>
          e.lead.price == null ? (
            <Dash />
          ) : (
            <span className="cell-stack cell-stack--start">
              <span>{priceCents(e.lead.price)}</span>
              {e.lead.text ? (
                <span className="cell-sub cal-lead" title={e.lead.text}>
                  {e.lead.text}
                </span>
              ) : null}
            </span>
          ),
      },
      {
        key: "markets",
        label: t("市场数"),
        align: "right",
        minor: true,
        defaultHidden: true,
        sortValue: (e) => e.markets,
        render: (e) => count(e.markets),
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        tip: t(
          "整个事件的 24h 成交（Polymarket 给的）；没有就是这几个市场的合计。",
        ),
        align: "right",
        sortValue: (e) => e.vol24,
        render: (e) => (e.vol24 == null ? <Dash /> : num(usdShort(e.vol24))),
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t(
          "整个事件的未平仓量（Polymarket 给的）；没有就是这几个市场的合计，负风险盘不算。",
        ),
        align: "right",
        sortValue: (e) => e.oi,
        render: (e) => (e.oi == null ? <Dash /> : num(usdShort(e.oi))),
      },
    ],
    // dayLabel、clock 只读 nowSec、offsetMin、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, offsetMin, locale],
  );

  const verdictText = (s: SettlingMarket): string | null => {
    if (s.verdict == null) return null;
    if (s.verdict === "split") return t("五五开");
    return (
      (s.verdict === 0 ? s.outcome0 : s.outcome1) ||
      t("第 {n} 个结果", { n: s.verdict + 1 })
    );
  };

  const settleColumns = useMemo<DataColumn<SettlingMarket>[]>(
    () => [
      {
        key: "title",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (s) => s.title,
        csv: [
          { label: t("市场"), value: (s) => s.title || s.conditionId },
          { label: "conditionId", value: (s) => s.conditionId },
          { label: t("品类"), value: (s) => s.category },
          { label: t("事件"), value: (s) => s.eventTitle },
        ],
        render: (s) => (
          <div className="mk-cell__body">
            <SiteA
              href={`/market/${s.conditionId}`}
              target="_blank"
              rel="noreferrer"
              title={t("新标签打开市场卡")}
            >
              {s.title || s.conditionId}
            </SiteA>
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, s.category, s.subcategory)}</span>{" "}
              {s.eventSlug && s.eventTitle && s.eventTitle !== s.title ? (
                <SiteA
                  className="mk-cell__event"
                  href={`/event/${encodeURIComponent(s.eventSlug)}`}
                  target="_blank"
                  rel="noreferrer"
                  title={t("新标签打开事件页")}
                >
                  {s.eventTitle}
                </SiteA>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        key: "phase",
        label: t("进度"),
        firstDir: "desc",
        sortValue: (s) =>
          s.phase === "disputed" ? 3 : s.phase === "challenged" ? 2 : 1,
        csv: [
          { label: t("进度"), value: (s) => phaseText(s.phase, t) },
          {
            label: t("本站看到这个状态的时刻"),
            value: (s) => isoTime(s.since),
          },
        ],
        render: (s) => (
          <span
            title={[
              phaseTip(s, t),
              s.since != null
                ? t("本站 {time} 起看到这个状态", { time: dateTime(s.since) })
                : null,
            ]
              .filter(Boolean)
              .join("\n")}
          >
            {phaseTag(s.phase, t)}
          </span>
        ),
      },
      {
        key: "verdict",
        label: t("提议"),
        tip: t(
          "挑战期内的那份提议；重新提议过的取最新一份。提议不是结果，挑战期内可被质疑。只有本站跟踪结算进度的市场有。",
        ),
        csv: (s) => verdictText(s),
        render: (s) => verdictText(s) ?? <Dash />,
      },
      {
        key: "expectedAt",
        label: t("预计结算"),
        tip: t(
          "上游给的预计结算时刻：估计，不是保证。只有本站跟踪结算进度的市场有。走 UMA 的新版（V2）市场在挑战期里还写着挑战期到几点：过了没人质疑就结清。",
        ),
        firstDir: "asc",
        sortValue: (s) => s.expectedAt ?? s.challengeEndsAt,
        csv: (s) => isoTime(s.expectedAt ?? s.challengeEndsAt),
        render: (s) => {
          const at = s.expectedAt ?? s.challengeEndsAt;
          if (at == null) return <Dash />;
          const u = untilText(at, nowSec, t);
          return (
            <span className="cell-stack cell-stack--start">
              <span>{dateTime(at)}</span>
              {u ? (
                <span className="cell-sub">
                  {u.past ? u.text : t("{span}后", { span: u.text })}
                </span>
              ) : null}
              {s.challengeEndsAt != null && s.challengeEndsAt !== at ? (
                <span className="cell-sub">
                  {t("挑战期到 {t}", { t: dateTime(s.challengeEndsAt) })}
                </span>
              ) : s.challengeEndsAt != null ? (
                <span className="cell-sub">{t("挑战期截止")}</span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "endTs",
        label: t("截止"),
        minor: true,
        firstDir: "asc",
        sortValue: (s) => s.endTs,
        csv: (s) => isoTime(s.endTs),
        render: (s) => (s.endTs == null ? <Dash /> : dateTime(s.endTs)),
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        align: "right",
        minor: true,
        sortValue: (s) => s.vol24,
        render: (s) => (s.vol24 == null ? <Dash /> : num(usdShort(s.vol24))),
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t(
          "事件的未平仓量（Polymarket 给的）；没有就是这个市场的，负风险盘的市场读数不算。",
        ),
        align: "right",
        sortValue: (s) => s.eventOi ?? s.oi,
        render: (s) => {
          const v = s.eventOi ?? s.oi;
          return v == null ? <Dash /> : num(usdShort(v));
        },
      },
    ],
    // dateTime 只读 nowSec、offsetMin、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, offsetMin, locale],
  );

  const scoped = filter.cat != null || filter.watch;
  const watchEmpty = filter.watch && watch.ready && watch.list.length === 0;
  const clearScope = (
    <button
      type="button"
      className="ds-btn ds-btn--sm"
      onClick={() => patchFilter({ cat: null, watch: false })}
    >
      {t("清除筛选")}
    </button>
  );
  const tableEmpty = watchEmpty ? (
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
  ) : query.day !== "all" || query.kind !== "all" ? (
    <>
      <div>
        {query.day !== "all"
          ? t("{day}没有符合这些条件的截止或开赛。", {
              day: dayLabel(query.day),
            })
          : t("往后 7 天没有符合这些条件的截止或开赛。")}
      </div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patch({ day: "all", kind: "all" })}
      >
        {t("看往后 7 天全部")}
      </button>
    </>
  ) : scoped ? (
    <>
      <div>{t("筛出来的市场里，往后 7 天没有要截止或开赛的。")}</div>
      {clearScope}
    </>
  ) : (
    <div>{t("表里往后 7 天没有要截止或开赛的市场。")}</div>
  );
  const settleEmpty = scoped ? (
    <>
      <div>{t("筛出来的市场里，现在没有在挑战期或被质疑的。")}</div>
      {clearScope}
    </>
  ) : (
    <div>{t("表里现在没有在挑战期或被质疑的市场。")}</div>
  );

  const dayOptions: { label: ReactNode; value: CalendarDay }[] = [
    {
      label: (
        <>
          {t("7 天")} <span className="muted">{count(kindEvents.length)}</span>
        </>
      ),
      value: "all",
    },
    ...Array.from({ length: CALENDAR_PAGE_DAYS }, (_, i) => ({
      label: (
        <>
          {dayLabel(i)} <span className="muted">{count(perDay[i] ?? 0)}</span>
        </>
      ),
      value: i as CalendarDay,
    })),
  ];

  const asOfTime =
    board?.asOf != null
      ? new Date(board.asOf * 1000).toLocaleTimeString(locale, {
          hour12: false,
        })
      : null;
  const tzName = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  })();
  const offsetText = (() => {
    const m = -offsetMin;
    const sign = m >= 0 ? "+" : "-";
    const a = Math.abs(m);
    const hh = Math.floor(a / 60);
    const mm = a % 60;
    return `UTC${sign}${hh}${mm ? ":" + String(mm).padStart(2, "0") : ""}`;
  })();

  return (
    <>
      <FilterBar
        dims={DIMS}
        ready={ready}
        filter={filter}
        onChange={patchFilter}
        onClear={clearFilter}
        cats={cats}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类和「只看自选」：两张表和上面的指标只算这些市场。品类下拉里的数是这一页列得出来的市场（往后 7 天的和在结算的）。",
              )}
            </li>
            <li>
              {t(
                "时间窗和最小金额这一页没有：日历看的是往后，不是往回，也不按单笔金额筛。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("结算与开赛日历")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "只算这一轮行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮，不含几分钟一轮的短周期盘。更小的市场不在这里。",
                  )}
                </li>
                <li>
                  {t(
                    "比赛看开赛时刻，别的市场看写明的截止时间。结算可能比截止晚：截止以后要有人提交结果，过了挑战期才算数。",
                  )}
                </li>
                <li>
                  {t(
                    "结算进度先看本站每 10 分钟查一次的 UMA 结算记录（只跟踪聪明钱持仓榜前列的市场），没有就看行情快照里 Polymarket 给的状态。提议不是结果，挑战期内还能被质疑。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "往后 7 天什么要截止、哪些比赛要开赛，按天排、同一天里先看钱多的；还有哪些市场正在结算、卡在哪一步。",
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
              <StatCard label={t("未来 24 小时")}>
                <div className="kpi-value">
                  {t("{n} 个事件", { n: count(soon.events) })}
                </div>
                <div className="kpi-sub">
                  {t("{n} 个市场要截止或开赛", { n: count(soon.markets) })}
                </div>
              </StatCard>
              <StatCard label={t("往后 7 天")}>
                <div className="kpi-value">
                  {t("{n} 个事件", { n: count(events.length) })}
                </div>
                <div className="kpi-sub">
                  {t("{m} 个市场 · 其中 {s} 场比赛开赛", {
                    m: count(weekMarkets),
                    s: count(weekStarts),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("挑战期")}>
                <div className="kpi-value">{count(phases.proposed)}</div>
                <div className="kpi-sub">{t("有人提交了结果，还能被质疑")}</div>
              </StatCard>
              <StatCard label={t("被质疑")}>
                <div className="kpi-value">
                  {count(phases.challenged + phases.disputed)}
                </div>
                <div className="kpi-sub">
                  {t("其中交 UMA 投票的 {n} 个", {
                    n: count(phases.disputed),
                  })}
                </div>
              </StatCard>
            </section>

            <CalendarWave
              wave={board.wave}
              nowSec={nowSec}
              offsetMin={offsetMin}
              locale={locale}
              dayLabel={dayLabel}
              onPickDay={(day) => patch({ day })}
            />

            <section className="cal-section">
              <DataTable<CalendarEvent>
                id="calendar"
                ariaLabel={t("往后 7 天的截止与开赛")}
                columns={columns}
                rows={rows}
                rowKey={(e) => e.key}
                sort={sort}
                onSort={(s) => patch({ sort: s })}
                empty={tableEmpty}
                cap={100}
                toolbar={
                  <>
                    <h2 className="ov-panel__title">{t("截止与开赛")}</h2>
                    <CaveatChip label={t("口径")}>
                      <p>
                        {t(
                          "同一个事件同一天要截止或开赛的几个市场并成一行，时刻取最早的那个。默认按日期排，同一天里按未平仓量从大到小；点表头可以换。",
                        )}
                      </p>
                      <p>
                        {t(
                          "按你这台设备的时区分天（{tz}）：「今天」只算还没过去的部分。",
                          {
                            tz: tzName
                              ? `${tzName} · ${offsetText}`
                              : offsetText,
                          },
                        )}
                      </p>
                    </CaveatChip>
                    <Segmented<CalendarKind>
                      ariaLabel={t("只看截止还是开赛")}
                      options={[
                        { label: t("全部"), value: "all" },
                        { label: t("截止"), value: "end" },
                        { label: t("开赛"), value: "start" },
                      ]}
                      value={query.kind}
                      onChange={(kind) => patch({ kind })}
                    />
                    <div className="cal-days">
                      <Segmented<CalendarDay>
                        className="ds-segmented--wrap"
                        ariaLabel={t("看哪一天")}
                        options={dayOptions}
                        value={query.day}
                        onChange={(day) => patch({ day })}
                      />
                    </div>
                  </>
                }
              />
            </section>

            <section className="cal-section">
              <DataTable<SettlingMarket>
                id="calendar-settling"
                ariaLabel={t("正在结算的市场")}
                columns={settleColumns}
                rows={settling}
                rowKey={(s) => s.conditionId}
                sort={settleSort}
                onSort={(s) => patch({ settleSort: s })}
                empty={settleEmpty}
                cap={50}
                capNarrow={20}
                toolbar={
                  <>
                    <h2 className="ov-panel__title">{t("正在结算")}</h2>
                    <CaveatChip label={t("口径")}>
                      <p>
                        {t(
                          "挑战期 = 已有人提交了结果，挑战期内还能被质疑；被质疑 = 首个提议被质疑，等有人重新提议；UMA 投票 = 重新提议又被质疑，交给 UMA 投票裁决。",
                        )}
                      </p>
                      <p>
                        {t(
                          "进度先看本站每 10 分钟查一次的结算记录（聪明钱持仓榜前列的市场），有那份提议和上游预计的结算时刻；没有就看行情快照里 Polymarket 给的状态，它只分得出「有人提议」和「被质疑」。",
                        )}
                      </p>
                      <p>
                        {t(
                          "提议不是结果：战绩和结算判定都不看它。截止以后成交掉出前 1,000 名的市场不在这张表里；聪明钱押得重的市场的结算进度在聪明钱持仓页。",
                        )}
                      </p>
                    </CaveatChip>
                  </>
                }
                footer={
                  <div className="note-strip">
                    {board.settleCheckedAt == null ? (
                      <div>
                        {t(
                          "本站的结算进度还没查过一轮：下面全是行情快照里的状态。",
                        )}
                      </div>
                    ) : board.settleStale ? (
                      <div style={{ color: "var(--ww-warn)" }}>
                        {t(
                          "本站的结算进度上一次查成是 {time}（{ago}），超过 30 分钟没更新；那几个市场改看行情快照里的状态。",
                          {
                            time: dateTime(board.settleCheckedAt),
                            ago: agoText(board.settleCheckedAt, nowSec, t),
                          },
                        )}
                      </div>
                    ) : (
                      <div>
                        {t("本站的结算进度 {ago}查过一轮。", {
                          ago: agoText(board.settleCheckedAt, nowSec, t),
                        })}
                      </div>
                    )}
                  </div>
                }
              />
            </section>

            <div className="note-strip">
              <div>
                {t(
                  "「—」是没有读数，不是 0。未平仓量：上游没给事件的数，市场的数也没有（不在成交前 500 名、最近两个半小时没读到，或者是负风险盘）。提议和预计结算：只有本站跟踪结算进度的市场才有。",
                )}
              </div>
              <div>
                {t("快照 {time}（{ago}）。", {
                  time: asOfTime ?? DASH,
                  ago: agoText(board.asOf, nowSec, t),
                })}
              </div>
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}
