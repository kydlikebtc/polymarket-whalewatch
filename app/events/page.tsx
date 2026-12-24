"use client";

import { SiteA } from "../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EventRow, EventsBoard } from "../../lib/eventsBoard";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { sumEdges } from "../../lib/yieldRules";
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
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { bestSide, edgeCents } from "../yield/yieldView";
import {
  DEFAULT_EVENT_SORT,
  DEFAULT_EVENTS_QUERY,
  eventCategoryOptions,
  eventsKpis,
  eventsQueryEntries,
  filterEvents,
  parseEventsQuery,
  QUERY_MAX_LEN,
  type EventsQuery,
} from "./eventsView";

// 事件总表(Coinglass 方向第三期 ⑤ G24,2026-11-11):一行一个事件。
//
// 全市场总表(/markets)一行是一个市场,「按事件」那一档是把表里的市场归并起来;这一页从
// 事件看:Polymarket 给的整个事件的 24h 成交、未平仓量和流动性,有几个市场,谁领先、多少
// 钱,负风险事件(结果互斥)把每个结果买齐或卖齐和 $1 差多少。
//
// 数全部来自本地:/api/events(lib/eventsBoard.ts)从行情快照和本站每 10 分钟读一次的负风险
// 加总现算,零上游;加总偏离和 /yield 是同一份读数、同一条算法。顶上的全局筛选条这一页只读
// 品类和「只看自选」(表里有一个自选的市场就算),搜索框是这一页自己的;都在浏览器里筛,
// 自选的市场 id 不上传。
//
// 只展示:这里的数不进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "watch"];

export default function EventsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<EventsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<EventsQuery>(DEFAULT_EVENTS_QUERY);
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

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/events");
      const j = (await res.json()) as EventsBoard & { error?: string };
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

  // 快照 5 分钟一轮、加总 10 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台时
  // 不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setQuery(parseEventsQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...eventsQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<EventsQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo(
    () => ({ cat: filter.cat, watch: filter.watch ? watchSet : null }),
    [filter.cat, filter.watch, watchSet],
  );
  const events = useMemo(
    () => (board ? filterEvents(board.events, query.q, scope) : []),
    [board, query.q, scope],
  );
  const cats = useMemo(
    () => (board ? eventCategoryOptions(board.events) : null),
    [board],
  );
  const kpis = useMemo(() => eventsKpis(events), [events]);

  // 不在今年的日期带上年份。按浏览器自己的时区写。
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

  const sort: SortState = query.sort ?? DEFAULT_EVENT_SORT;

  const columns = useMemo<DataColumn<EventRow>[]>(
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
          { label: t("事件"), value: (e) => e.title },
          { label: t("事件 slug"), value: (e) => e.slug },
          { label: t("品类"), value: (e) => e.category },
          { label: t("负风险盘"), value: (e) => (e.negRisk ? 1 : 0) },
        ],
        render: (e) => (
          <div className="mk-cell__body">
            <SiteA
              href={`/event/${encodeURIComponent(e.slug)}`}
              target="_blank"
              rel="noreferrer"
              title={t("新标签打开事件页")}
            >
              {e.title}
            </SiteA>
            {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, e.category, e.subcategory)}</span>{" "}
              {e.negRisk ? (
                <>
                  <span
                    title={t("负风险事件：几个互斥的结果，至多一个是 Yes。")}
                  >
                    <Tag>{t("负风险")}</Tag>
                  </span>{" "}
                </>
              ) : null}
              {e.sum?.augmented ? (
                <span
                  title={t(
                    "这个事件以后还能再加选项：加进来的选项赢了，现在这一套 Yes 就落空，一整套不一定值 $1。",
                  )}
                >
                  <Tag variant="warn">{t("可再加选项")}</Tag>
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        key: "markets",
        label: t("市场数"),
        tip: t(
          "这个事件有几个市场。负风险事件有整组加总的，是那一组还开着的结果数；别的只数进了行情快照的（24h 成交前 1,000 名），事件里更冷门的市场不算。",
        ),
        align: "right",
        sortValue: (e) => e.markets,
        render: (e) =>
          e.listed < e.markets ? (
            <span className="cell-stack">
              <span>{count(e.markets)}</span>
              <span className="cell-sub">
                {t("表里 {n} 个", { n: count(e.listed) })}
              </span>
            </span>
          ) : (
            count(e.markets)
          ),
      },
      {
        key: "lead",
        label: t("领先"),
        tip: t(
          "负风险事件：展示价最高的那个结果（有整组加总按整组挑，没有就只看表里的市场）。别的事件：表里 24h 成交最大的那个市场价格高的一边，几个市场的事件下面再写是哪个市场。",
        ),
        wrap: true,
        minWidth: 160,
        sortValue: (e) => e.lead?.price ?? null,
        // 领先的价格就是市场给的概率:画成 0–100% 的条,50% 处一道缺口。
        bar: { kind: "share", value: (e) => e.lead?.price, mid: true },
        csv: [
          { label: t("领先"), value: (e) => e.lead?.price },
          { label: t("领先的结果"), value: (e) => e.lead?.label },
          { label: t("领先的市场"), value: (e) => e.lead?.market },
          {
            label: t("领先的市场的 conditionId"),
            value: (e) => e.lead?.conditionId,
          },
        ],
        render: (e) => {
          const l = e.lead;
          if (!l) return <Dash />;
          const tip = l.partial
            ? t(
                "这个事件最近 30 分钟没有整组加总的读数，只在表里的市场里挑的。",
              )
            : undefined;
          return (
            <span className="cell-stack cell-stack--start" title={tip}>
              <span>{priceCents(l.price)}</span>
              {l.label ? (
                <span className="cell-sub ev-lead" title={tip ?? l.label}>
                  {l.label}
                </span>
              ) : null}
              {/* 几个市场的事件:领先的是哪个市场,点进它的市场卡。 */}
              {l.kind === "top" &&
              l.market &&
              l.market !== e.title &&
              l.conditionId ? (
                <SiteA
                  className="cell-sub ev-lead ev-market"
                  href={`/market/${l.conditionId}`}
                  target="_blank"
                  rel="noreferrer"
                  title={l.market}
                >
                  {l.market}
                </SiteA>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "edge",
        label: t("加总偏离"),
        tip: t(
          "负风险事件把每个结果的 Yes 按卖一买齐（$1 − 卖一加总），或者按买一卖齐（买一加总 − $1），各扣掉每个结果的吃单手续费以后大的那一边；一整套，1¢ = $0.01。和尾盘年化与加总偏离页是同一份读数，只看最优价。",
        ),
        align: "right",
        sortValue: (e) => (e.sum ? sumEdges(e.sum).best : null),
        render: (e) => {
          if (!e.sum) {
            return (
              <span
                title={
                  e.negRisk
                    ? t(
                        "最近 30 分钟没有读到这个事件的加总（只读成交最大的 150 个负风险事件）。",
                      )
                    : t("不是负风险事件：结果不互斥，加总没有意义。")
                }
              >
                <Dash />
              </span>
            );
          }
          const best = sumEdges(e.sum).best;
          if (best == null) {
            return (
              <span title={t("报价不齐，或者有结果的手续费读不懂。")}>
                <Dash />
              </span>
            );
          }
          return (
            <span className="cell-stack">
              <span className={best > 0 ? "ev-strong" : "faint"}>
                {edgeCents(best)}
              </span>
              <span className="cell-sub">
                {bestSide(e.sum) === "buy" ? t("买齐") : t("卖齐")}
              </span>
            </span>
          );
        },
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        tip: t(
          "整个事件过去 24 小时的成交额（Polymarket 给的数，含不在表里的市场）。",
        ),
        align: "right",
        sortValue: (e) => e.vol24,
        render: (e) => num(usdShort(e.vol24)),
        bar: { kind: "amount", value: (e) => e.vol24 },
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t("整个事件的未平仓量（Polymarket 给的数）。"),
        align: "right",
        sortValue: (e) => e.oi,
        render: (e) => num(usdShort(e.oi)),
        bar: { kind: "amount", value: (e) => e.oi },
      },
      {
        key: "liq",
        label: t("流动性"),
        tip: t("整个事件挂单的流动性（Polymarket 给的数）。"),
        align: "right",
        minor: true,
        sortValue: (e) => e.liq,
        render: (e) => num(usdShort(e.liq)),
      },
      {
        key: "endTs",
        label: t("截止"),
        tip: t("表里这几个市场里最早的截止时间还有多久。"),
        align: "right",
        firstDir: "asc",
        sortValue: (e) => e.endTs,
        csv: (e) => isoTime(e.endTs),
        render: (e) => {
          const u = untilText(e.endTs, nowSec, t);
          if (!u || e.endTs == null) return <Dash />;
          return (
            <span title={dateTime(e.endTs)}>
              {u.past ? <span className="muted">{u.text}</span> : u.text}
            </span>
          );
        },
      },
    ],
    // dateTime 只读 nowSec、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, locale],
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
          {t("看全部事件")}
        </button>
      </>
    ) : filtersOn ? (
      <>
        <div>{t("没有符合这些条件的事件。")}</div>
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
      <div>{t("这一轮行情快照里没有事件。")}</div>
    );

  const asOfTime =
    board?.asOf != null
      ? new Date(board.asOf * 1000).toLocaleTimeString(locale, {
          hour12: false,
        })
      : null;
  const passLine = (() => {
    if (!board) return null;
    if (board.passAt == null) {
      return (
        <div>
          {t("加总偏离：负风险加总那条循环还没跑过一轮，这一列先是空的。")}
        </div>
      );
    }
    if (board.passStale) {
      return (
        <div style={{ color: "var(--ww-warn)" }}>
          {t(
            "负风险加总上一次读成是 {time}（{ago}），超过 40 分钟没更新；30 分钟以前的读数不再列。",
            {
              time: dateTime(board.passAt),
              ago: agoText(board.passAt, nowSec, t),
            },
          )}
        </div>
      );
    }
    return (
      <div>
        {t(
          "加总偏离：本站 {ago}读过一轮（成交最大的 150 个负风险事件，每 10 分钟一轮）。",
          { ago: agoText(board.passAt, nowSec, t) },
        )}
      </div>
    );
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
                "品类：表和上面的指标只算这个品类的事件。品类下拉里的数是事件个数。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」：事件里有一个市场在自选里就列出来。自选只存在这台设备的浏览器里，不上传。",
              )}
            </li>
            <li>
              {t(
                "时间窗和最小金额这一页没有：这里的数是 Polymarket 给的整个事件的数，不按时间窗重算，也不按单笔金额筛。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("事件总表")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "一行一个事件：这一轮行情快照（24 小时成交最大的 1,000 个市场，每 5 分钟一轮）里至少有一个市场的事件，不含几分钟一轮的短周期盘。",
                  )}
                </li>
                <li>
                  {t(
                    "24h 成交、未平仓量、流动性是 Polymarket 给的整个事件的数，含不在表里的市场。",
                  )}
                </li>
                <li>
                  {t(
                    "负风险事件的加总偏离和整组结果数是本站每 10 分钟读一次的（成交最大的 150 个负风险事件），和尾盘年化与加总偏离页同一份。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "按事件看：整个事件的成交、未平仓量和流动性，有几个市场，谁领先、多少钱；负风险事件把每个结果买齐或卖齐，和 $1 差多少。",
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
              <StatCard label={t("事件数")}>
                <div className="kpi-value">{count(kpis.events)}</div>
                <div className="kpi-sub">
                  {t("其中负风险 {n} 个", { n: count(kpis.negRisk) })}
                </div>
              </StatCard>
              <StatCard label={t("24h 成交")}>
                <div className="kpi-value">{num(usdShort(kpis.vol24))}</div>
                <div className="kpi-sub">{t("这些事件加起来")}</div>
              </StatCard>
              <StatCard label={t("未平仓量")}>
                <div className="kpi-value">{num(usdShort(kpis.oi))}</div>
                <div className="kpi-sub">
                  {t("{n} 个事件有读数", { n: count(kpis.oiEvents) })}
                </div>
              </StatCard>
              <StatCard label={t("扣费后还有偏离")}>
                <div className="kpi-value">
                  {t("{n} 个", { n: count(kpis.edged) })}
                </div>
                <div className="kpi-sub">
                  {kpis.sums === 0
                    ? t("这些事件里没有负风险加总的读数")
                    : kpis.bestEdge != null && kpis.bestEdge > 0
                      ? t("最大 {edge}（一整套）", {
                          edge: edgeCents(kpis.bestEdge),
                        })
                      : t("有加总的 {n} 个负风险事件里没有", {
                          n: count(kpis.sums),
                        })}
                </div>
              </StatCard>
            </section>

            <DataTable<EventRow>
              id="events"
              ariaLabel={t("事件总表")}
              columns={columns}
              rows={events}
              rowKey={(e) => e.slug}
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
                    placeholder={t("搜事件、市场或 slug")}
                    aria-label={t("搜事件、市场或 slug")}
                    onChange={(e) => patch({ q: e.target.value })}
                  />
                  <CaveatChip label={t("口径")}>
                    <p>
                      {t(
                        "市场数和领先：负风险事件（结果互斥，至多一个是 Yes）有整组加总的读数时按整组算，没有就只看表里的市场；别的事件只数表里的市场，领先的是表里 24h 成交最大的那个市场价格高的一边。",
                      )}
                    </p>
                    <p>
                      {t(
                        "加总偏离：每个结果的 Yes 按卖一买齐、按买一卖齐，和 $1 差多少，扣过每个结果的吃单手续费，取大的那一边。没有买一的结果按 0 算，所以卖齐是下限；允许以后再加选项的事件标了出来，一整套不一定值 $1。",
                      )}
                    </p>
                    <p>
                      {t(
                        "截止是表里这几个市场里最早的那个。一个市场一行的看法在全市场总表里，那里也能按事件归并。",
                      )}
                    </p>
                  </CaveatChip>
                </>
              }
              footer={<div className="note-strip">{passLine}</div>}
            />

            <div className="note-strip">
              <div>
                {t(
                  "「—」是没有读数，不是 0。加总偏离：不是负风险事件，最近 30 分钟没读到它的加总，或者报价不齐。未平仓量：Polymarket 没给这个事件的数。",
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
