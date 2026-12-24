"use client";

import { SiteA } from "../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FILTER_WINDOW_HOURS,
  siteFilterEntries,
  type FilterDim,
} from "../../lib/siteFilterRules";
import { isoTime } from "../../lib/tableCsv";
import type { WipeoutBoard, WipeoutMarketRow } from "../../lib/wipeoutBoard";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, usdShort } from "../format";
import { shortWallet } from "../home/overviewView";
import { useLang } from "../i18n";
import { agoText, Dash, flowWindowLabel } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  MarketSlugActions,
  PageHead,
  RefreshControl,
  StatCard,
  Tag,
  WalletLink,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { WipeoutCategoryPanel } from "./WipeoutCategoryPanel";
import { WipeoutChart } from "./WipeoutChart";
import { WipeoutLosersPanel } from "./WipeoutLosersPanel";
import {
  categoryOptions,
  categoryRows,
  costLower,
  DEFAULT_WIPEOUT_QUERY,
  fillingFrom,
  holdersLower,
  parseWipeoutQuery,
  QUERY_MAX_LEN,
  rowCostLower,
  rowHoldersLower,
  scopedRows,
  searchRows,
  sortOf,
  windowIncomplete,
  wipeoutQueryEntries,
  type WipeoutQuery,
} from "./wipeoutView";

// 结算清零(Coinglass 方向第三期 G26,2026-11-11)。交易所那边的「爆仓」在预测市场上没有
// (没有杠杆),最接近的是结算:输的一侧手里的份额一文不值,建仓花的钱归零。这一页:
//   - 指标条:这个时间窗里结算的市场输的一侧清零了多少建仓成本(和前一段比)、几个市场、
//     多少人,单笔最大的一笔。
//   - 清零走势:一小时或一天一根。
//   - 按品类、单笔最大的清零(全站前 20)。
//   - 市场表:这个时间窗里每个结算了的市场一行。
//
// 数全部来自本地:/api/wipeouts(lib/wipeoutBoard.ts),零上游,读的是引擎每 10 分钟记下的
// 结算清零记录(lib/settleWipeout.ts)。全局筛选条这一页读三样:时间窗是接口参数(管指标条、
// 按品类、单笔最大和市场表),品类和「只看自选」只管市场表,在浏览器里筛,自选不上传。最小
// 金额说的是单笔成交多大,这一页没有成交,不读它。
//
// 只展示:这里的数不进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "win", "watch"];
/** 其中哪几样是接口参数。 */
const API_DIMS: readonly FilterDim[] = ["win"];

export default function WipeoutsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<WipeoutBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<WipeoutQuery>(DEFAULT_WIPEOUT_QUERY);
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
  // 换了时间窗之后,晚到的上一档的响应不要盖掉新的。
  const seq = useRef(0);

  const url = `/api/wipeouts${buildQueryString(siteFilterEntries(filter, API_DIMS))}`;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(url);
      const j = (await res.json()) as WipeoutBoard & { error?: string };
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
  }, [url, locale]);

  // 全局筛选认领过了才拉:否则先按默认值白拉一次。之后时间窗一变就重拉。
  useEffect(() => {
    if (ready) void load();
  }, [load, ready]);

  // 记录 10 分钟一轮,接口缓存半分钟、两轮之间答 304:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto || !ready) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load, ready]);

  useEffect(() => {
    setQuery(parseWipeoutQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...wipeoutQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<WipeoutQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const winLabel = flowWindowLabel(
    FILTER_WINDOW_HOURS[board?.win ?? filter.win],
    t,
  );
  const listCap = board?.listCap ?? 100;
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);

  const scoped = useMemo(
    () =>
      board
        ? scopedRows(board.markets, {
            cat: filter.cat,
            watch: filter.watch ? watchSet : null,
          })
        : [],
    [board, filter.cat, filter.watch, watchSet],
  );
  const rows = useMemo(() => searchRows(scoped, query.q), [scoped, query.q]);
  const cats = useMemo(
    () => (board ? categoryRows(board.markets, board.window.totals) : []),
    [board],
  );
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

  const sort = sortOf(query);

  const columns = useMemo<DataColumn<WipeoutMarketRow>[]>(
    () => [
      {
        key: "market",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (r) => r.title,
        csv: [
          {
            label: t("市场"),
            value: (r) => r.title || r.slug || r.conditionId,
          },
          { label: "conditionId", value: (r) => r.conditionId },
          { label: t("品类"), value: (r) => r.category },
          { label: t("事件"), value: (r) => r.eventTitle },
          { label: t("负风险盘"), value: (r) => (r.negRisk ? 1 : 0) },
        ],
        render: (r) => {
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
                  {r.negRisk ? (
                    <>
                      <span
                        title={t(
                          "负风险事件里的一个结果：一个事件几个互斥的结果，只有一个结成 Yes",
                        )}
                      >
                        {t("负风险")}
                      </span>{" "}
                    </>
                  ) : null}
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
        key: "closed",
        label: t("结算"),
        tip: t(
          "Polymarket 记的结算时刻（gamma 的 closedTime），下面是离最近一轮记录多久。",
        ),
        align: "right",
        sortValue: (r) => r.closedAt,
        csv: (r) => isoTime(r.closedAt),
        render: (r) => (
          <span className="cell-stack">
            <span>{dateTime(r.closedAt)}</span>
            <span className="cell-sub">{agoText(r.closedAt, nowSec, t)}</span>
          </span>
        ),
      },
      {
        key: "loser",
        label: t("结果"),
        tip: t(
          "结成 0 的那个结果（输的一边，这一页说的都是它），下面是结成 1 的那个。",
        ),
        csv: [
          {
            label: t("输的结果"),
            value: (r) =>
              r.loserName ??
              (r.loser === 0 ? t("第一个结果") : t("第二个结果")),
          },
          { label: t("赢的结果"), value: (r) => r.winnerName },
        ],
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span>
              {t("输：{o}", {
                o:
                  r.loserName ??
                  (r.loser === 0 ? t("第一个结果") : t("第二个结果")),
              })}
            </span>
            <span className="cell-sub">
              {t("赢：{o}", { o: r.winnerName ?? "—" })}
            </span>
          </span>
        ),
      },
      {
        key: "cost",
        label: t("清零成本"),
        tip: t(
          "输的一侧在上游前 {cap} 名持有人里查得到的建仓成本（不含手续费）加起来。「≥」是下限：名单满了（名单外还有人），或者有人查不到成本（转账、拆分、负风险转换得来的份额）。",
          { cap: listCap },
        ),
        align: "right",
        sortValue: (r) => r.cost,
        // 「≥」在导出里是单独一列 1/0:格子里的数照原样,下限不下限另说。
        csv: [
          { label: t("清零成本"), value: (r) => r.cost },
          {
            label: t("成本是下限"),
            value: (r) => (r.holders == null ? null : rowCostLower(r) ? 1 : 0),
          },
          { label: t("有成本的人数"), value: (r) => r.costHolders },
        ],
        render: (r) => {
          if (r.holders == null) {
            return (
              <span
                title={t(
                  "上游问了好几次都没给出能用的名单：不知道这个市场清零了多少，不是没人",
                )}
              >
                <Tag>{t("名单没读到")}</Tag>
              </span>
            );
          }
          if (r.holders === 0) return <span className="faint">$0</span>;
          const partial = (r.costHolders ?? 0) < r.holders;
          return (
            <span className="cell-stack">
              <span>{(rowCostLower(r) ? "≥ " : "") + usdShort(r.cost)}</span>
              {partial ? (
                <span className="cell-sub">
                  {t("{a}/{b} 人有成本", {
                    a: count(r.costHolders),
                    b: count(r.holders),
                  })}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "holders",
        label: t("人数"),
        tip: t(
          "输的一侧结算时还拿着的人数（上游按份额排的前 {cap} 名里）。「≥」是名单满了，下面是他们手里的份额，一份结算前最多值 $1，现在是 0。",
          { cap: listCap },
        ),
        align: "right",
        sortValue: (r) => r.holders,
        csv: [
          { label: t("人数"), value: (r) => r.holders },
          {
            label: t("人数是下限"),
            value: (r) =>
              r.holders == null ? null : rowHoldersLower(r) ? 1 : 0,
          },
        ],
        render: (r) =>
          r.holders == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{(rowHoldersLower(r) ? "≥ " : "") + count(r.holders)}</span>
              <span className="cell-sub">
                {t("{n} 份", {
                  n: (rowHoldersLower(r) ? "≥ " : "") + count(r.shares),
                })}
              </span>
            </span>
          ),
      },
      {
        key: "top",
        label: t("清零最多的钱包"),
        tip: t(
          "这个市场里建仓成本最多的那个输家和他的成本。「两边都有」是读名单那一刻他也在赢的一侧（对冲、做市），这一笔不等于他在这个市场里的盈亏。",
        ),
        align: "right",
        sortValue: (r) => r.top?.cost ?? null,
        csv: [
          { label: t("清零最多的钱包"), value: (r) => r.top?.wallet },
          { label: t("那个钱包的成本"), value: (r) => r.top?.cost },
          { label: t("那个钱包的份额"), value: (r) => r.top?.shares },
          {
            label: t("那个钱包两边都有"),
            value: (r) => (r.top ? (r.top.bothSides ? 1 : 0) : null),
          },
        ],
        render: (r) => {
          const top = r.top;
          if (!top) return <Dash />;
          return (
            <span className="cell-stack">
              <WalletLink address={top.wallet}>
                {shortWallet(top.wallet)}
              </WalletLink>
              <span className="cell-sub">
                {top.cost == null
                  ? t("{n} 份，成本不知道", { n: count(top.shares) })
                  : usdShort(top.cost)}
                {top.bothSides ? " · " + t("两边都有") : ""}
              </span>
            </span>
          );
        },
      },
      {
        key: "shares",
        label: t("份额"),
        tip: t("输的一侧前 {cap} 名持有人手里的份额加起来。", {
          cap: listCap,
        }),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.shares,
        render: (r) =>
          r.shares == null ? (
            <Dash />
          ) : (
            (rowHoldersLower(r) ? "≥ " : "") + count(r.shares)
          ),
      },
      {
        key: "vol",
        label: t("累计成交"),
        tip: t("这个市场从开盘到结算的累计成交（gamma 给的）。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.vol,
        render: (r) => (r.vol == null ? <Dash /> : usdShort(r.vol)),
      },
    ],
    // dateTime、nowSec 跟着 board 变。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, isWatched, toggleWatch, listCap, board, locale],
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
        {board?.runAt == null
          ? t(
              "还没有结算清零的记录。引擎每 10 分钟读一次刚结算的市场，第一轮往回补 24 小时，跑过以后这里就有了。",
            )
          : t("这个时间窗里还没有记下结算的市场（累计成交 ≥ {vol}）。", {
              vol: usdShort(board.minVolume),
            })}
      </div>
    );

  const w = board?.window ?? null;
  const tot = w?.totals ?? null;
  const incomplete = w != null && windowIncomplete(w);
  const filling = board && w ? fillingFrom(board, w) : null;
  const geCost =
    tot != null && (costLower(tot) || incomplete || filling != null)
      ? "≥ "
      : "";
  const geHolders =
    tot != null && (holdersLower(tot) || incomplete || filling != null)
      ? "≥ "
      : "";
  const prev = board?.prev ?? null;
  const prevText =
    prev == null
      ? null
      : prev.before && prev.totals.markets === 0
        ? t("前一段本站还没开始记录")
        : t("前一段 {v}", {
            v:
              (costLower(prev.totals) || windowIncomplete(prev) ? "≥ " : "") +
              usdShort(prev.totals.cost),
          });
  const biggest = board?.losers[0] ?? null;
  // 引擎还没跑过一轮:没有读数,四格都是「—」,不是 0。
  const never = board != null && board.runAt == null;

  const tableCaveat = (
    <CaveatChip label={t("口径")}>
      <p>
        {t(
          "这个时间窗里结算的市场一行一个：累计成交 ≥ {vol}、正好一个结果结成 1 另一个结成 0（五五开、退款、还在 UMA 争议里的和短周期涨跌盘不记）。",
          { vol: usdShort(board?.minVolume ?? 100_000) },
        )}
      </p>
      <p>
        {t(
          "人数、份额、成本都是输的一侧在上游按份额排的前 {cap} 名里的：名单满了是下限，标「≥」。成本是建仓成本，不含手续费；查不到成本的人算人数和份额，不算成本。",
          { cap: listCap },
        )}
      </p>
      <p>
        {t(
          "只看输的一侧，也只看拿到了结算的人：结算前卖掉的不在里面；同一个钱包可能在另一侧赚了。品类跟着事件走（本站的事件分类缓存），查不到的归「其他」。",
        )}
      </p>
    </CaveatChip>
  );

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
                "时间窗：指标条、按品类、单笔最大的清零和市场表看多久，按结算时刻算，到最近一轮记录为止往回数。走势图有自己的区间切换，不跟它走。",
              )}
            </li>
            <li>
              {t(
                "品类：只管市场表。指标条、走势图和单笔最大的清零说的是全站，按品类那张表列的一直是全部品类。品类下拉里的数是这个时间窗里结算了的市场个数。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」：只管市场表。自选只存在这台设备的浏览器里，不上传。",
              )}
            </li>
            <li>{t("最小金额：这一页没有成交，不读它。")}</li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("结算清零")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "预测市场没有杠杆，也就没有爆仓；最接近的是结算：输的一侧手里的份额一文不值，建仓花的钱归零。这一页就是交易所「爆仓」那一栏的对应物。",
                  )}
                </li>
                <li>
                  {t(
                    "数来自本站引擎每 10 分钟读一次的已结算市场：结算以后读一次输的一侧在 Polymarket 上的前 {cap} 名持有人（份额和建仓成本），记下来。结算后要过 10 分钟到几个小时才记进来，所以最近几个小时的数还会长。",
                    { cap: listCap },
                  )}
                </li>
                <li>
                  {t(
                    "名单满 {cap} 人的市场，名单外还有人：人数、份额、成本都是下限，写成「≥」。成本不含手续费；名单没读到的市场是不知道，不是没人。",
                    { cap: listCap },
                  )}
                </li>
                <li>
                  {t(
                    "只看拿到结算的人：结算前卖掉的、止损的都不在里面；同一个钱包可能在另一侧赚了（对冲、做市）。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "每天结算的市场里，押错的一边被清零了多少建仓成本、多少人，哪些品类最多，单笔最大的是谁。",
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

        {board && w && tot ? (
          <>
            {board.stale && board.runAt != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "结算清零记录停在 {time}（{ago}），超过 40 分钟没有跑成一轮；下面是那一刻为止的数，恢复之后会自己接上。",
                  {
                    time: dateTime(board.runAt),
                    ago: agoText(board.runAt, nowSec, t),
                  },
                )}
              </div>
            ) : null}
            {w.gaps.length > 0 ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "这个时间窗里有一段结算没列到（引擎停了太久，已结算列表翻不到那么远）：{from} 到 {to} 之间结算的市场不在表里，合计是下限。",
                  {
                    from: dateTime(w.gaps[0].from),
                    to: dateTime(w.gaps[w.gaps.length - 1].to),
                  },
                )}
              </div>
            ) : null}
            {w.before && board.since != null ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "本站从 {time} 起记录结算清零，这个时间窗里更早结算的市场不在里面。",
                  { time: dateTime(board.since) },
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
              aria-label={t("结算清零指标")}
            >
              <StatCard label={t("清零的建仓成本 {w}", { w: winLabel })}>
                <div className="kpi-value">
                  {never ? <Dash /> : geCost + usdShort(tot.cost)}
                </div>
                <div className="kpi-sub">
                  {never
                    ? t("还没有结算清零的记录")
                    : (prevText ??
                      t("{n} 人查得到成本", { n: count(tot.costHolders) }))}
                </div>
              </StatCard>
              <StatCard label={t("结算的市场 {w}", { w: winLabel })}>
                <div className="kpi-value">
                  {never ? <Dash /> : count(tot.markets)}
                </div>
                <div className="kpi-sub">
                  {tot.unread > 0
                    ? t("累计成交 ≥ {vol} · {n} 个没读到名单", {
                        vol: usdShort(board.minVolume),
                        n: count(tot.unread),
                      })
                    : t("累计成交 ≥ {vol}", { vol: usdShort(board.minVolume) })}
                </div>
              </StatCard>
              <StatCard label={t("被清零的人数 {w}", { w: winLabel })}>
                <div className="kpi-value">
                  {never ? <Dash /> : geHolders + count(tot.holders)}
                </div>
                <div className="kpi-sub">
                  {tot.capped > 0
                    ? t("{n} 个市场名单满 {cap} 人，只算了前 {cap} 名", {
                        n: count(tot.capped),
                        cap: listCap,
                      })
                    : t("每个市场输的一侧前 {cap} 名", { cap: listCap })}
                </div>
              </StatCard>
              <StatCard label={t("单笔最大的清零 {w}", { w: winLabel })}>
                <div className="kpi-value">
                  {biggest ? usdShort(biggest.cost) : <Dash />}
                </div>
                <div className="kpi-sub wo-kpi-who">
                  {biggest ? (
                    <>
                      <WalletLink address={biggest.wallet}>
                        {shortWallet(biggest.wallet)}
                      </WalletLink>
                      {" · "}
                      <SiteA
                        href={`/market/${biggest.conditionId}`}
                        target="_blank"
                        rel="noreferrer"
                        title={biggest.title ?? undefined}
                      >
                        {biggest.title || biggest.slug || biggest.conditionId}
                      </SiteA>
                    </>
                  ) : (
                    t("这个时间窗里还没有查得到成本的清零")
                  )}
                </div>
              </StatCard>
            </section>

            <WipeoutChart board={board} locale={locale} />

            <div className="wo-grid">
              <WipeoutCategoryPanel
                rows={cats}
                site={tot}
                cat={filter.cat}
                onPick={(c) => patchFilter({ cat: c })}
                winLabel={winLabel}
                listCap={listCap}
                truncated={board.truncated}
              />
              <WipeoutLosersPanel
                rows={board.losers}
                nowSec={board.end}
                winLabel={winLabel}
                listCap={listCap}
              />
            </div>

            <DataTable<WipeoutMarketRow>
              id="wipeouts"
              ariaLabel={t("结算了的市场")}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.conditionId}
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
                  {tableCaveat}
                </>
              }
              footer={
                <div className="note-strip">
                  {rows.length > 0 ? (
                    <div>
                      {t(
                        "「≥」是下限：名单满了（名单外还有人），或者有人查不到成本。「—」是没有读数，不是 0。",
                      )}
                    </div>
                  ) : null}
                  {filling != null ? (
                    <div>
                      {t(
                        "{time} 以后结算的市场还在读（结算后要过 10 分钟到几个小时才记进来），这一段的数还会长。",
                        { time: dateTime(filling) },
                      )}
                    </div>
                  ) : null}
                  {board.truncated ? (
                    <div>
                      {t(
                        "这个时间窗里结算的市场太多，表里只有最新的 {n} 个；指标条的合计是全的。",
                        { n: count(board.markets.length) },
                      )}
                    </div>
                  ) : null}
                  {board.runAt != null ? (
                    <div>
                      {t("记到 {time} 为止（最近一轮记录）。", {
                        time: dateTime(board.end),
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
