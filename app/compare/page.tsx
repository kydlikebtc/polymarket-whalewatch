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
import {
  COMPARE_BIG_GAP,
  compareStats,
  GAP_FLOORS,
  kalshiPageUrl,
  type CompareBoard,
  type CompareRow,
  type GapFloor,
} from "../../lib/compareRules";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { centsChange, count, DASH, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText, Dash, num } from "../markets/marketColumns";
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
  closeDiffers,
  compareCategoryOptions,
  compareQueryEntries,
  DEFAULT_COMPARE_QUERY,
  DEFAULT_COMPARE_SORT,
  inCompareScope,
  inOwnFilter,
  kalshiSideLabel,
  parseCompareQuery,
  sideLabel,
  type CompareQuery,
} from "./compareView";
import { CompareCharts } from "./CompareCharts";

// 跨平台价差(Coinglass 方向第五期 G18,2026-11-12):Coinglass 上「各交易所价格对比」那一类
// 页面在预测市场里的对应物。同一件事在 Polymarket 和 Kalshi 上各是什么价、差多少。
//
// 一行是一对结果:Polymarket 一个市场的一边(Yes/No 市场是 Yes,两个结果各有名字的市场是那个
// 结果)对 Kalshi 一个市场的 Yes。配对是按名字自动配的(lib/kalshiPairing.ts),配不上的
// 不列;同名不一定是同一件事,价差大的标一句先核对规则。
//
// 数全部来自本地:/api/compare(lib/compareBoard.ts),Kalshi 一边是引擎那条循环
// (lib/kalshiSweep.ts)每 10 分钟读一次存下的,Polymarket 一边从行情快照现读。顶上的全局
// 筛选条这一页只读品类和「只看自选」,在浏览器里筛,自选的市场 id 不上传。
//
// 只展示:不进告警、战绩、评分或信号总线。Kalshi 的数据没有找到允许再分发的条款,所以这张表
// 没有「导出 CSV」,数据接口、嵌入图和 MCP 里也没有它;页面上写明来源、每一行链回 Kalshi。

const REFRESH_MS = 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "watch"];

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

export default function ComparePage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<CompareBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<CompareQuery>(DEFAULT_COMPARE_QUERY);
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
      const res = await fetch("/api/compare");
      const j = (await res.json()) as CompareBoard & { error?: string };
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

  // Kalshi 那条循环 10 分钟一轮、快照 5 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页
  // 在后台时不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setQuery(parseCompareQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...compareQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<CompareQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo(
    () => ({ cat: filter.cat, watch: filter.watch ? watchSet : null }),
    [filter.cat, filter.watch, watchSet],
  );
  const own = useMemo(
    () => ({ gap: query.gap, both: query.both }),
    [query.gap, query.both],
  );
  const rows = useMemo(
    () =>
      board
        ? board.rows.filter(
            (r) => inOwnFilter(r, own) && inCompareScope(r, scope),
          )
        : [],
    [board, own, scope],
  );
  const cats = useMemo(
    () => (board ? compareCategoryOptions(board.rows, own) : null),
    [board, own],
  );
  const stats = useMemo(() => compareStats(rows), [rows]);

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
  const dateOnly = (sec: number): string => {
    const d = new Date(sec * 1000);
    return d.toLocaleDateString(locale, {
      ...(d.getFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
    });
  };

  const sort: SortState = query.sort ?? DEFAULT_COMPARE_SORT;

  const columns = useMemo<DataColumn<CompareRow>[]>(
    () => [
      {
        key: "event",
        label: t("事件"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (r) => r.eventTitle,
        render: (r) => (
          <div className="mk-cell__body">
            <SiteA
              href={
                r.eventSlug
                  ? `/event/${encodeURIComponent(r.eventSlug)}`
                  : `/market/${r.conditionId}`
              }
              target="_blank"
              rel="noreferrer"
              title={
                r.eventSlug ? t("新标签打开事件页") : t("新标签打开市场卡")
              }
            >
              {r.eventTitle}
            </SiteA>
            {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, r.category, r.subcategory)}</span>{" "}
              <a
                className="mk-cell__event"
                href={kalshiPageUrl(r.seriesTicker, r.eventTicker)}
                target="_blank"
                rel="noreferrer"
                title={t("新标签打开 Kalshi 上这个系列的页面")}
              >
                {r.kalshiSub
                  ? t("Kalshi：{title} · {sub}", {
                      title: r.kalshiTitle,
                      sub: r.kalshiSub,
                    })
                  : t("Kalshi：{title}", { title: r.kalshiTitle })}
              </a>
            </div>
          </div>
        ),
      },
      {
        key: "label",
        label: t("结果"),
        tip: t(
          "上面一行是 Polymarket 这一边（Yes/No 市场比的是 Yes，两个结果各有名字的市场比的是这个结果），下面一行是配上的 Kalshi 市场，比的是它的 Yes。",
        ),
        wrap: true,
        minWidth: 200,
        firstDir: "asc",
        sortValue: (r) => sideLabel(r),
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <SiteA
              className="cp-label"
              href={`/market/${r.conditionId}`}
              target="_blank"
              rel="noreferrer"
              title={r.marketTitle ?? t("新标签打开市场卡")}
            >
              {sideLabel(r)}
            </SiteA>
            <span className="cell-sub cp-label" title={r.ticker}>
              {kalshiSideLabel(r) ?? t("Kalshi 同名")}
            </span>
          </span>
        ),
      },
      {
        key: "pm",
        label: "Polymarket",
        tip: t(
          "Polymarket 这一边的中间价（买一卖一的中点），从行情快照现读。写「参考价」的是这一边没有挂单，用的是展示价或最新成交，不是能成交的价。",
        ),
        align: "right",
        sortValue: (r) => r.pmPrice,
        render: (r) => (
          <span className="cell-stack">
            <span>{num(priceCents(r.pmPrice))}</span>
            {r.pmPrice != null && !r.pmTwoSided ? (
              <span className="cell-sub">{t("参考价")}</span>
            ) : null}
          </span>
        ),
      },
      {
        key: "kalshi",
        label: "Kalshi",
        tip: t(
          "Kalshi 那个市场 Yes 的中间价（买一卖一的中点），本站每 10 分钟读一次，悬停看买一、卖一和读到的时刻。写「参考价」的是没有挂单，用的是最新成交。",
        ),
        align: "right",
        sortValue: (r) => r.kalshiPrice,
        render: (r) => (
          <span
            className="cell-stack"
            title={t("买一 {bid} · 卖一 {ask} · 读于 {time}", {
              bid: priceCents(r.kalshiBid),
              ask: priceCents(r.kalshiAsk),
              time: dateTime(r.quotedAt),
            })}
          >
            <span>{num(priceCents(r.kalshiPrice))}</span>
            {r.kalshiPrice != null && !r.kalshiTwoSided ? (
              <span className="cell-sub">{t("参考价")}</span>
            ) : null}
          </span>
        ),
      },
      {
        key: "gap",
        label: t("两边价差"),
        tip: t(
          "Kalshi 减 Polymarket，1¢ = 1 个百分点；按绝对值排。差超过 10¢ 的多半是两边问的不完全是一件事（截止时间、结算口径、「至少」还是「恰好」），先去两边核对规则。",
        ),
        align: "right",
        sortValue: (r) => (r.gap == null ? null : Math.abs(r.gap)),
        render: (r) => {
          if (r.gap == null) {
            return (
              <span title={t("有一边没有价：算不出价差。")}>
                <Dash />
              </span>
            );
          }
          const big = Math.abs(r.gap) > COMPARE_BIG_GAP + 1e-9;
          return (
            <span className="cell-stack">
              <span className={big ? "cp-strong" : undefined}>
                {centsChange(r.gap)}
              </span>
              {big ? (
                <span
                  title={t(
                    "差得多：两边问的可能不完全是一件事，先核对两边的规则。",
                  )}
                >
                  <Tag variant="warn">{t("先核对规则")}</Tag>
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "eventVol",
        label: t("事件 24h 成交"),
        tip: t(
          "Polymarket 上这个事件的 24h 成交（行情快照里这个事件所有市场的合计）。默认按它排，同一个事件的几行排在一起。",
        ),
        align: "right",
        sortValue: (r) => r.eventVol24,
        render: (r) => num(usdShort(r.eventVol24)),
      },
      {
        key: "pmVol",
        label: t("市场 24h 成交"),
        tip: t("Polymarket 上这个市场的 24h 成交。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.pmVol24,
        render: (r) =>
          r.pmVol24 == null ? <Dash /> : num(usdShort(r.pmVol24)),
      },
      {
        key: "kalshiVol",
        label: t("Kalshi 24h 成交"),
        tip: t(
          "Kalshi 这个市场 24h 成交的合约张数（一张到期付 $1），Kalshi 给的。",
        ),
        align: "right",
        sortValue: (r) => r.kalshiVol24,
        render: (r) =>
          r.kalshiVol24 == null ? (
            <Dash />
          ) : (
            t("{n} 张", { n: count(r.kalshiVol24) })
          ),
      },
      {
        key: "kalshiOi",
        label: t("Kalshi 未平仓"),
        tip: t("Kalshi 这个市场的未平仓合约张数，Kalshi 给的。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.kalshiOi,
        render: (r) =>
          r.kalshiOi == null ? <Dash /> : t("{n} 张", { n: count(r.kalshiOi) }),
      },
      {
        key: "end",
        label: t("截止"),
        tip: t(
          "Polymarket 写明的截止，按你这台设备的时区写；和 Kalshi 的收盘差一天以上时，下面一行写 Kalshi 的。截止不一样，问的可能不是同一件事。",
        ),
        minor: true,
        firstDir: "asc",
        sortValue: (r) => r.endTs ?? r.closeTs,
        render: (r) => {
          const main = r.endTs ?? r.closeTs;
          if (main == null) return <Dash />;
          return (
            <span className="cell-stack cell-stack--start">
              <span>{dateTime(main)}</span>
              {closeDiffers(r) && r.closeTs != null ? (
                <span className="cell-sub">
                  {t("Kalshi {date}", { date: dateOnly(r.closeTs) })}
                </span>
              ) : r.endTs == null ? (
                <span className="cell-sub">{t("Kalshi 的收盘")}</span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "match",
        label: t("配对"),
        tip: t(
          "按名字配的相似度（0 到 1）：先是事件名，再是结果名。两边各只有一个市场的事件直接配上，只有事件的分。",
        ),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => (r.single ? r.eventScore : r.legScore),
        render: (r) => (
          <span className="cell-stack">
            <span>
              {r.single
                ? t("各只一个")
                : t("结果 {s}", { s: r.legScore.toFixed(2) })}
            </span>
            <span className="cell-sub">
              {t("事件 {s}", { s: r.eventScore.toFixed(2) })}
            </span>
          </span>
        ),
      },
    ],
    // dateTime、dateOnly 只读 nowSec、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, locale],
  );

  const scoped = filter.cat != null || filter.watch;
  const narrowed = query.gap > 0 || query.both;
  const watchEmpty = filter.watch && watch.ready && watch.list.length === 0;
  const empty = watchEmpty ? (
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
  ) : board && board.rows.length === 0 ? (
    board.passAt == null ? (
      <div>
        {t(
          "Kalshi 的报价还没读到过：引擎启动后几分钟开始翻 Kalshi 的目录（两万多个事件），翻完一遍之后每 10 分钟配对、读一次报价。",
        )}
      </div>
    ) : (
      <div>{t("最近 30 分钟没有配上、读到报价的市场。")}</div>
    )
  ) : narrowed ? (
    <>
      <div>{t("配上的结果对里，没有符合这些条件的。")}</div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patch({ gap: 0, both: false })}
      >
        {t("看全部结果对")}
      </button>
    </>
  ) : scoped ? (
    <>
      <div>{t("筛出来的市场里没有配上 Kalshi 的。")}</div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patchFilter({ cat: null, watch: false })}
      >
        {t("清除筛选")}
      </button>
    </>
  ) : (
    <div>{t("最近 30 分钟没有配上、读到报价的市场。")}</div>
  );

  const gapOptions: { label: string; value: GapFloor }[] = GAP_FLOORS.map(
    (f) => ({
      label: f === 0 ? t("全部") : t("{c}¢ 以上", { c: Math.round(f * 100) }),
      value: f,
    }),
  );

  const asOfTime =
    board?.asOf != null
      ? new Date(board.asOf * 1000).toLocaleTimeString(locale, {
          hour12: false,
        })
      : null;
  const passLine = () => {
    if (!board) return null;
    const run = board.run;
    if (board.passAt == null) {
      return (
        <div>
          {run && run.catalogEvents > 0
            ? t(
                "Kalshi：那条循环还没读到过报价（目录里已经有 {n} 个事件，先翻完一遍再配对）。",
                { n: count(run.catalogEvents) },
              )
            : t("Kalshi：那条循环还没读到过报价。")}
        </div>
      );
    }
    if (board.passStale) {
      return (
        <div style={{ color: "var(--ww-warn)" }}>
          {t(
            "Kalshi 的报价上一次读到是 {time}（{ago}），超过 40 分钟没更新；30 分钟以前的报价不再列。",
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
        {run
          ? t(
              "Kalshi：本站 {ago}读过一轮报价。Polymarket 成交最大的 {pm} 个事件里配上 {pairs} 个，读了其中 {quoted} 个的报价；Kalshi 的目录 {catalog} 个事件。每 10 分钟一轮。",
              {
                ago: agoText(board.passAt, nowSec, t),
                pm: count(run.pmEvents),
                pairs: count(run.eventPairs),
                quoted: count(run.quotedEvents),
                catalog: count(run.catalogEvents),
              },
            )
          : t("Kalshi：本站 {ago}读过一轮报价（每 10 分钟一轮）。", {
              ago: agoText(board.passAt, nowSec, t),
            })}
      </div>
    );
  };

  const pctOf = (n: number, of: number): string =>
    of === 0 ? DASH : `${Math.round((n / of) * 100)}%`;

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
                "品类：表和上面的指标只算这个品类的（品类是 Polymarket 的）。品类下拉里的数是这一页列得出来的结果对。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」：只列你自选里的 Polymarket 市场；自选的市场 id 不上传。",
              )}
            </li>
            <li>
              {t(
                "时间窗和最小金额这一页没有：价差看的是两边现在的报价，不按成交金额筛。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("跨平台价差")}
          aside={
            <CaveatChip label={t("研究读数 · 不是建议")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "价差 = Kalshi 的中间价 − Polymarket 这一边的中间价，1¢ = 1 个百分点。中间价是买一卖一的中点；有一边没挂单，退到展示价（Polymarket）或最新成交（Kalshi），标「参考价」。",
                  )}
                </li>
                <li>
                  {t(
                    "两边是按名字自动配的：先配事件，再配结果，配不上的不列。名字像不等于是同一件事：截止时间、结算口径、「至少」还是「恰好」都可能不一样，差超过 10¢ 的多半是这个原因，先去两边核对规则。",
                  )}
                </li>
                <li>
                  {t(
                    "Polymarket 一边只看行情快照里的事件（24 小时成交最大的 1,000 个市场，不含短周期盘），按事件成交取前 500 个去配；配上的按成交取前 200 个读 Kalshi 的报价，每 10 分钟一轮，只用 30 分钟以内读到的。",
                  )}
                </li>
                <li>
                  {t(
                    "两边的手续费、资金占用、结算时间都不一样，这个差不能直接当成套利。这一页不发告警、不进战绩；Kalshi 的数据只在这一页展示，不进数据接口和 CSV 导出。",
                  )}
                </li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "同一件事在 Polymarket 和 Kalshi 上各是什么价、差多少。Kalshi 的报价取自 Kalshi 公开的行情接口，每一行都链回 Kalshi。",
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
                  "行情快照停在 {time}（{ago}），Polymarket 一边是那一刻的价。快照恢复之后这里会自己接上。",
                  {
                    time: asOfTime ?? DASH,
                    ago: agoText(board.asOf, nowSec, t),
                  },
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
            >
              <StatCard label={t("配上的事件")}>
                <div className="kpi-value">{count(stats.events)}</div>
                <div className="kpi-sub">
                  {t("{n} 对结果", { n: count(stats.pairs) })}
                </div>
              </StatCard>
              <StatCard label={t("价差中位数")}>
                <div className="kpi-value">
                  {stats.medianAbs == null ? DASH : priceCents(stats.medianAbs)}
                </div>
                <div className="kpi-sub">
                  {t("两边都有价的 {n} 对，按绝对值", {
                    n: count(stats.priced),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("差 5¢ 以内")}>
                <div className="kpi-value">{count(stats.within5)}</div>
                <div className="kpi-sub">
                  {t("占有价的 {pct}", {
                    pct: pctOf(stats.within5, stats.priced),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("差超过 10¢")}>
                <div className="kpi-value">{count(stats.over10)}</div>
                <div className="kpi-sub">{t("先核对两边的规则")}</div>
              </StatCard>
            </section>

            <CompareCharts rows={rows} />

            <DataTable<CompareRow>
              id="compare-pairs"
              ariaLabel={t("跨平台价差")}
              columns={columns}
              rows={rows}
              rowKey={(r) => `${r.conditionId}|${r.side}`}
              sort={sort}
              onSort={(s) => patch({ sort: s })}
              empty={empty}
              cap={100}
              exportable={false}
              toolbar={
                <>
                  <CaveatChip label={t("口径")}>
                    <p>
                      {t(
                        "一行是一对结果：Polymarket 一个市场的一边，对 Kalshi 一个市场的 Yes。Yes/No 市场比的是 Yes；两个结果各有名字的市场（比如两个选手）两边各配一次。",
                      )}
                    </p>
                    <p>
                      {t(
                        "配对按名字：先拿事件名配 Kalshi 的事件，再在配上的事件里拿结果名配 Kalshi 的市场，一对一，相似度不够的不配。两边各只有一个市场的事件直接配上。配错、配漏都有可能，以两边的页面为准。",
                      )}
                    </p>
                    <p>
                      {t(
                        "「两边都有挂单」：两边都有买一和卖一，中间价不是退到参考价算的。价差的档按绝对值算。",
                      )}
                    </p>
                  </CaveatChip>
                  <Segmented<GapFloor>
                    ariaLabel={t("价差至少")}
                    options={gapOptions}
                    value={query.gap}
                    onChange={(gap) => patch({ gap })}
                  />
                  <ToggleBtn
                    on={query.both}
                    onChange={(both) => patch({ both })}
                    title={t(
                      "只列两边都有买一和卖一的：没有挂单的一边是参考价，差出来的不一定能成交。",
                    )}
                  >
                    {t("只看两边都有挂单")}
                  </ToggleBtn>
                </>
              }
              footer={<div className="note-strip">{passLine()}</div>}
            />

            <div className="note-strip">
              <div>
                {t(
                  "「—」是没有读数，不是 0。「参考价」：那一边没有买一或卖一，用的是展示价（Polymarket）或最新成交（Kalshi），不是能成交的价。",
                )}
              </div>
              <div>
                {t(
                  "Kalshi 的价格、成交和未平仓取自 Kalshi（kalshi.com）公开的行情接口，以 Kalshi 页面为准。",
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
