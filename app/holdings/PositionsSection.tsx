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
  CHEAP_EVERY_HOURS,
  CHEAP_MAX_AVG_PRICE,
  CHEAP_MAX_PAGES,
  CHEAP_PAGE_ROWS,
  CHEAP_STALE_AFTER_HOURS,
  FRESH_DAYS,
  HEDGE_RATIO,
  LONG_DAYS,
  ROWS_PER_WALLET,
  STALE_AFTER_HOURS,
  type HoldFilter,
} from "../../lib/holdingsRules";
import type { PositionsBoard } from "../../lib/positionsBoard";
import { isoTime } from "../../lib/tableCsv";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import {
  count,
  DASH,
  pctChange,
  priceCents,
  signedUsdShort,
  usdShort,
} from "../format";
import { shortWallet } from "../home/overviewView";
import { useLang } from "../i18n";
import { agoText, Dash, Toned, usdPlain } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  CopyButton,
  LoadError,
  MarketSlugActions,
  PageHead,
  Segmented,
  StateBlock,
  StatCard,
  Tag,
  WalletLink,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { ago, shares } from "./moveCells";
import {
  defaultPositionsQuery,
  defaultSort,
  filterPositions,
  FLAT_USD,
  heldDays,
  joinPositions,
  marketLabel,
  minUsdChoices,
  parsePositionsQuery,
  positionCategoryOptions,
  positionKpis,
  positionsQueryEntries,
  QUERY_MAX_LEN,
  type PositionsMode,
  type PositionsQuery,
  type PositionView,
} from "./positionsView";

// 聪明钱仓位总表(/holdings 的「按仓位」视图,Coinglass 方向 G21,2026-11-11)。和「按市场」
// 同一张每小时的持仓快照,不加起来:每个钱包在每个市场每一边的仓一行,最大的在前。读取层是
// lib/positionsBoard.ts(/api/holdings/positions,零上游),口径写在那个文件头。
//
// 金额下限是接口的参数(四档);持有时长、搜索词、排序是这一视图自己的,和金额下限一起写进
// 地址栏(view=positions 加 usd、hold、q、sort、dir)。顶上的全局筛选条这一视图读两样:品类和
// 只看自选,都在浏览器里筛(自选从不发给服务器)。「按市场」「变动」两个视图不读全局筛选。
//
// 「低价埋伏」视图(mode="cheap",下一轮脑暴 W6)用同一个组件:读 /api/holdings/cheap
// (lib/cheapPositions.ts,池内钱包均价 ≤ 5¢ 的仓,每 3 小时取一遍),金额下限按成本算,默认按
// 成本排,第四格是「押中能拿」。不同的只有说明文字、档位和页脚那几行。
//
// 只展示:不发信号、不进战绩。

/** 这一视图读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "watch"];
/** 收益率在 ±0.05% 以内显示成「0.0%」,颜色也跟着持平(和未平仓量变化同一条)。 */
const FLAT_ROI = 0.0005;
/**
 * 金额下限的写法:≥$1k / ≥$10k(和「变动」视图的金额门槛同一个写法;usdShort 是读数用的),
 * 不到 $1k 的写整数。
 */
const floorLabel = (n: number): string =>
  n < 1000 ? `≥$${n}` : `≥$${n / 1000}k`;

export default function PositionsSection({
  viewSwitch,
  mode = "positions",
}: {
  viewSwitch: ReactNode;
  mode?: PositionsMode;
}) {
  const cheap = mode === "cheap";
  const floorChoices = minUsdChoices(mode);
  const MIN_FLOOR = Math.min(...floorChoices);
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  const watch = useWatchlist();
  const { has: isWatched, toggle: toggleWatch } = watch;
  const [query, setQuery] = useState<PositionsQuery>(() =>
    defaultPositionsQuery(mode),
  );
  const [hydrated, setHydrated] = useState(false);
  const [board, setBoard] = useState<PositionsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const activeReq = useRef(0);

  // 这一视图的参数只在挂载后从地址栏读一次(与这一页另外两个视图同一约定)。
  useEffect(() => {
    setQuery(parsePositionsQuery(window.location.search, mode));
    setHydrated(true);
  }, [mode]);

  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ["view", mode],
        ...positionsQueryEntries(query, mode),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [hydrated, ready, query, filter, mode]);

  const patch = useCallback(
    (p: Partial<PositionsQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const minUsd = query.minUsd;
  const load = useCallback(async () => {
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/holdings/${cheap ? "cheap" : "positions"}?min=${minUsd}`,
      );
      const json = (await res.json()) as PositionsBoard & { error?: string };
      if (reqId !== activeReq.current) return;
      if (!res.ok || json.error) {
        setError(json.error ?? `HTTP ${res.status}`);
        return;
      }
      setError(null);
      setBoard(json);
    } catch (e) {
      if (reqId === activeReq.current) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [minUsd, cheap]);

  useEffect(() => {
    if (!hydrated) return;
    void load();
  }, [hydrated, load]);

  const nowSec = Math.floor(Date.now() / 1000);
  const rows = useMemo(() => (board ? joinPositions(board) : []), [board]);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const shown = useMemo(
    () =>
      filterPositions(rows, {
        hold: query.hold,
        cat: filter.cat,
        watch: filter.watch ? watchSet : null,
        q: query.q,
      }),
    [rows, query.hold, query.q, filter.cat, filter.watch, watchSet],
  );
  const cats = useMemo(
    () => (board ? positionCategoryOptions(rows) : null),
    [board, rows],
  );
  const k = useMemo(() => positionKpis(shown), [shown]);
  const sort: SortState = query.sort ?? defaultSort(mode);

  const snapshotAt = board?.snapshotAt ?? null;
  const run = board?.run ?? null;
  const snapTime =
    snapshotAt != null
      ? new Date(snapshotAt * 1000).toLocaleTimeString(locale, {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : null;
  const capped = board != null && board.total > board.positions.length;
  const smallestListed = capped
    ? Math.min(...rows.map((r) => r.stakeUsd))
    : null;
  // 两条图例只说表里看得见的:筛过之后没有这种行,就不说。
  const anyCarried = shown.some((r) => r.carriedAt != null);
  const anyMissing = shown.some(
    (r) => r.curPrice == null || r.firstEntryAt == null,
  );

  const columns = useMemo<DataColumn<PositionView>[]>(
    () => [
      {
        key: "market",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 240,
        firstDir: "asc",
        sortValue: (r) => r.title,
        csv: [
          {
            label: t("市场"),
            value: (r) => r.title || r.slug || r.conditionId,
          },
          { label: "conditionId", value: (r) => r.conditionId },
          { label: t("事件"), value: (r) => r.eventTitle || null },
          { label: t("档名"), value: (r) => r.groupItemTitle || null },
          { label: t("结束日期"), value: (r) => r.endDate },
        ],
        render: (r) => {
          const watched = isWatched(r.conditionId);
          const label = marketLabel(r);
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
                  title={
                    label.full
                      ? `${label.full} · ${t("新标签打开市场卡")}`
                      : t("新标签打开市场卡")
                  }
                >
                  {label.main}
                </SiteA>
                {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
                <div className="mk-cell__sub">
                  {label.event && r.eventSlug ? (
                    <>
                      <SiteA
                        className="mk-cell__event"
                        href={`/event/${r.eventSlug}`}
                        target="_blank"
                        rel="noreferrer"
                        title={t("新标签打开事件页")}
                      >
                        {label.event}
                      </SiteA>{" "}
                    </>
                  ) : null}
                  <span>{catLabelFineT(t, r.category, r.subcategory)}</span>{" "}
                  {r.endDate ? (
                    <>
                      <span>{t("{date} 结束", { date: r.endDate })}</span>{" "}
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
        key: "side",
        label: t("方向"),
        tip: t(
          "这个仓押的是哪个结果。同一个钱包另一边也有仓的，下面写着另一边的现值；两边差不到 {k} 倍是对冲。",
          { k: HEDGE_RATIO },
        ),
        firstDir: "asc",
        sortValue: (r) => r.outcome || null,
        csv: [
          { label: t("方向"), value: (r) => r.outcome || null },
          { label: t("另一边的现值"), value: (r) => r.otherUsd },
          { label: t("对冲"), value: (r) => (r.hedged ? 1 : 0) },
        ],
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span>
              <Tag>{r.outcome || DASH}</Tag>
            </span>
            {r.otherUsd != null ? (
              <span
                className="cell-sub"
                title={
                  r.hedged
                    ? t(
                        "两边都有仓、大的一边不到小的一边 {k} 倍：持仓榜不把它算进任何一边的人头。",
                        { k: HEDGE_RATIO },
                      )
                    : undefined
                }
              >
                {r.hedged
                  ? t("对冲 · 另一边 {usd}", { usd: usdShort(r.otherUsd) })
                  : t("另一边也有 {usd}", { usd: usdShort(r.otherUsd) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "wallet",
        label: t("钱包"),
        card: "wide",
        firstDir: "asc",
        sortValue: (r) => (r.name ?? r.wallet).toLowerCase(),
        csv: [
          { label: t("钱包地址"), value: (r) => r.wallet },
          { label: t("钱包名"), value: (r) => r.name },
          { label: t("手动白名单"), value: (r) => (r.isWhitelist ? 1 : 0) },
          {
            label: t("沿用的快照时刻"),
            value: (r) => isoTime(r.carriedAt),
          },
        ],
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              {r.isWhitelist ? (
                <span title={t("手动白名单")} style={{ marginRight: 4 }}>
                  🏆
                </span>
              ) : null}
              {r.name ? <span style={{ marginRight: 6 }}>{r.name}</span> : null}
              {/* 地址和复制按钮一起折行:按钮不单独掉到下一行。 */}
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  whiteSpace: "nowrap",
                }}
              >
                <WalletLink address={r.wallet}>
                  {shortWallet(r.wallet)}
                </WalletLink>
                <CopyButton text={r.wallet} />
              </span>
            </span>
            {r.carriedAt != null ? (
              <span
                className="cell-sub"
                title={
                  cheap
                    ? t(
                        "这个钱包这一遍没取到，这一行沿用它上一次取到的那一遍（最多 {h} 小时前）。",
                        { h: 2 * CHEAP_EVERY_HOURS + 1 },
                      )
                    : t(
                        "这个钱包这一轮没取到，这一行沿用它上一次取到的那张快照（最多 3 小时前）。",
                      )
                }
              >
                {cheap
                  ? t("沿用 {ago}那一遍", { ago: ago(r.carriedAt, t) })
                  : t("沿用 {ago}的快照", { ago: ago(r.carriedAt, t) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "value",
        label: t("市值"),
        tip: t("快照时的现值：股数 × 现价。"),
        align: "right",
        sortValue: (r) => r.valueUsd,
        bar: { kind: "amount", value: (r) => r.valueUsd },
        render: (r) => usdShort(r.valueUsd),
      },
      {
        key: "avg",
        label: t("均价"),
        tip: t("建仓均价：成本 ÷ 股数，不含手续费。"),
        align: "right",
        sortValue: (r) => r.avgPrice,
        render: (r) => (r.avgPrice == null ? <Dash /> : priceCents(r.avgPrice)),
      },
      {
        key: "price",
        label: t("现价"),
        tip: t("快照拍下时这个结果的价格；上游没给是「—」。"),
        align: "right",
        sortValue: (r) => r.curPrice,
        render: (r) => (r.curPrice == null ? <Dash /> : priceCents(r.curPrice)),
      },
      {
        key: "pnl",
        label: t("浮盈亏"),
        tip: t(
          "现值 − 成本，快照时的纸面盈亏；下面是它占成本的百分比。成本不含手续费。",
        ),
        align: "right",
        sortValue: (r) => r.pnlUsd,
        bar: { kind: "signed", value: (r) => r.pnlUsd },
        render: (r) => (
          <span className="cell-stack">
            <Toned
              value={r.pnlUsd}
              dead={FLAT_USD}
              text={signedUsdShort(r.pnlUsd)}
            />
            {r.roi != null ? (
              <span className="cell-sub">{pctChange(r.roi)}</span>
            ) : null}
          </span>
        ),
      },
      {
        key: "roi",
        label: t("收益率"),
        tip: t("浮盈亏 ÷ 成本。"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.roi,
        render: (r) => (
          <Toned value={r.roi} dead={FLAT_ROI} text={pctChange(r.roi)} />
        ),
      },
      {
        key: "held",
        label: t("持有"),
        tip: t("从首次建仓到快照时刻，按天四舍五入；上游没给建仓时间是「—」。"),
        align: "right",
        sortValue: (r) => r.heldSec,
        // 格子里四舍五入到天;导出给两位小数的天数和首次建仓的时刻。
        csv: [
          {
            label: t("持有天数"),
            value: (r) =>
              r.heldSec == null ? null : Math.round(r.heldSec / 864) / 100,
          },
          { label: t("首次建仓"), value: (r) => isoTime(r.firstEntryAt) },
        ],
        render: (r) => {
          const d = heldDays(r.heldSec);
          return d == null ? <Dash /> : t("{n} 天", { n: d });
        },
      },
      {
        key: "last",
        label: t("最近动作"),
        tip: t(
          "这个钱包在这个仓上最近一次成交、合并或拆分的时刻（上游给的）。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) => r.lastEventAt,
        csv: (r) => isoTime(r.lastEventAt),
        render: (r) =>
          r.lastEventAt == null ? (
            <Dash />
          ) : (
            <span className="muted">{agoText(r.lastEventAt, nowSec, t)}</span>
          ),
      },
      {
        key: "score",
        label: t("评分"),
        tip: t("本站给这个钱包的评分；已经不在池子里的是「—」。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.score,
        render: (r) => (r.score == null ? <Dash /> : Math.round(r.score)),
      },
      {
        key: "cat",
        label: t("品类"),
        tip: t("市场所在事件的品类；还没查到的算「其他」。"),
        minor: true,
        firstDir: "asc",
        sortValue: (r) => catLabelFineT(t, r.category, r.subcategory),
        csv: [
          { label: t("品类"), value: (r) => r.category },
          { label: t("二级品类"), value: (r) => r.subcategory },
        ],
        render: (r) => catLabelFineT(t, r.category, r.subcategory),
      },
      {
        key: "cost",
        label: t("成本"),
        tip: t("买进这些股数花的钱，不含手续费。"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.costUsd,
        render: (r) => usdShort(r.costUsd),
      },
      {
        key: "size",
        label: t("股数"),
        align: "right",
        defaultHidden: true,
        sortValue: (r) => r.size,
        render: (r) => shares(r.size),
      },
    ],
    // nowSec 每次渲染都换,只给「最近动作」那一格用,不值得为它重建列。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, isWatched, toggleWatch, cheap],
  );

  const filtersOn =
    filter.cat != null ||
    filter.watch ||
    query.hold !== "all" ||
    query.q.trim() !== "";
  const clearAll = () => {
    patch({ hold: "all", q: "" });
    patchFilter({ cat: null, watch: false });
  };
  const empty =
    board != null && board.total === 0 ? (
      <>
        <div>
          {cheap
            ? t("池内钱包眼下没有成本 {label} 的低价仓。", {
                label: floorLabel(minUsd),
              })
            : t("快照里没有 {label} 的仓。", { label: floorLabel(minUsd) })}
        </div>
        {minUsd > MIN_FLOOR ? (
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => patch({ minUsd: MIN_FLOOR })}
          >
            {t("降到 {label}", { label: floorLabel(MIN_FLOOR) })}
          </button>
        ) : null}
      </>
    ) : filter.watch && watch.ready && watch.list.length === 0 ? (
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
    ) : (
      <>
        <div>{t("没有符合这些条件的仓。")}</div>
        {filtersOn ? (
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={clearAll}
          >
            {t("清除筛选")}
          </button>
        ) : null}
      </>
    );

  const searchBox = (
    <input
      className="ds-input mk-search"
      type="search"
      value={query.q}
      maxLength={QUERY_MAX_LEN}
      placeholder={t("搜市场、钱包名或 0x 地址")}
      aria-label={t("搜市场、钱包名或 0x 地址")}
      onChange={(e) => patch({ q: e.target.value })}
    />
  );

  const scopeNote = filtersOn ? t("（筛过的）") : "";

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
                "品类：只管「按仓位」这张表和它上面的指标，按市场所在事件的品类筛，还没查到品类的算「其他」。下拉里的数是这一档金额里的仓数。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」：只列自选市场里的仓。自选只存在这台设备的浏览器里，不上传。",
              )}
            </li>
            <li>
              {t(
                "时间窗、最小金额这一视图没有：快照是此刻拿着的仓，不是一段时间里的成交；金额下限用表上面这一视图自己的那一档。「按市场」「变动」两个视图不看这条筛选。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        {cheap ? (
          <PageHead
            title={t("聪明钱持仓榜")}
            aside={
              <CaveatChip
                label={t("低价埋伏 · 只展示")}
                heading={t("这张表怎么读")}
              >
                <p>
                  {t(
                    "白名单钱包建仓均价不超过 {cents}¢ 的仓：押冷门、押小概率，押中了一股兑 $1。它不是信号，也不进任何战绩。",
                    { cents: Math.round(CHEAP_MAX_AVG_PRICE * 100) },
                  )}
                </p>
                <p>
                  {t(
                    "每小时的持仓快照只取每个钱包市值最大的 {rows} 个仓，低价仓市值小，常常排不进去；所以引擎每 {h} 小时按均价从低到高把每个钱包单独问一遍。做市机器人不问。",
                    { rows: ROWS_PER_WALLET, h: CHEAP_EVERY_HOURS },
                  )}
                </p>
                <p>
                  {t(
                    "下限按成本算（押了多少钱，不含手续费），最低一档 {floor}；均价 = 成本 ÷ 股数。「押中能拿」是股数合计，按结算时一股 $1 算，没扣成本。现价和现值是取的那一刻的。",
                    { floor: usdPlain(MIN_FLOOR) },
                  )}
                </p>
                <p>
                  {t(
                    "这一视图只问低价那一头，同一个钱包另一边的仓不在这里；要看两边，去「按仓位」。",
                  )}
                </p>
              </CaveatChip>
            }
            desc={t(
              "白名单钱包押在冷门结果上的仓：均价 ≤ {cents}¢、押了多少、押中能拿多少、现在涨到几分。押得多的在前。",
              { cents: Math.round(CHEAP_MAX_AVG_PRICE * 100) },
            )}
          />
        ) : (
          <PageHead
            title={t("聪明钱持仓榜")}
            aside={
              <CaveatChip
                label={t("仓位快照 · 只展示")}
                heading={t("这张表怎么读")}
              >
                <p>
                  {t(
                    "和「按市场」同一张每小时的持仓快照，只是不加起来：每个钱包在每个市场每一边的仓各占一行。它不是信号，也不进任何战绩。",
                  )}
                </p>
                <p>
                  {t(
                    "金额 = 成本和现值取大的，不到下限的仓不列；最低一档 {floor} 就是「按市场」算人头的门槛。做市机器人不拍。",
                    { floor: usdPlain(MIN_FLOOR) },
                  )}
                </p>
                <p>
                  {t(
                    "均价 = 成本 ÷ 股数，浮盈亏 = 现值 − 成本，收益率 = 浮盈亏 ÷ 成本，同一个成本口径（不含手续费）。现价和现值是快照拍下时的。",
                  )}
                </p>
                <p>
                  {t(
                    "同一个钱包两边都有仓的，行里写着另一边的现值；大的一边不到小的一边 {k} 倍算对冲，照列、标出来（「按市场」不把它算人头）。",
                    { k: HEDGE_RATIO },
                  )}
                </p>
                <p>
                  {t(
                    "持有时长从首次建仓算到快照时刻；「刚建仓」是 {fresh} 天以内，「拿了很久」是 {long} 天以上。",
                    { fresh: FRESH_DAYS, long: LONG_DAYS },
                  )}
                </p>
              </CaveatChip>
            }
            desc={t(
              "白名单钱包的每一个仓：谁、押在哪个市场哪一边、多少钱、均价对比现价、浮盈亏、拿了多久。「按市场」看的是加起来的，这里一个仓一行，大的在前。",
            )}
          />
        )}

        <div className="filter-bar filter-bar--groups">
          {viewSwitch}
          <div className="filter-row">
            <span className="filter-row__label">{t("持有时长")}</span>
            <Segmented<HoldFilter>
              ariaLabel={t("持有时长")}
              value={query.hold}
              onChange={(hold) => patch({ hold })}
              options={[
                { label: t("全部"), value: "all" },
                {
                  label: (
                    <span
                      title={t("{n} 天以内首次建仓的仓", { n: FRESH_DAYS })}
                    >
                      {t("刚建仓")}
                    </span>
                  ),
                  value: "fresh",
                },
                {
                  label: (
                    <span
                      title={t("已经拿了 {n} 天以上的仓", { n: LONG_DAYS })}
                    >
                      {t("拿了很久")}
                    </span>
                  ),
                  value: "long",
                },
              ]}
            />
          </div>
          <div className="filter-row">
            <span
              className="filter-row__label"
              title={
                cheap
                  ? t("一个仓的成本（押了多少钱）不到这个数不列。")
                  : t("一个仓的成本和现值取大的，不到这个数不列。")
              }
            >
              {cheap ? t("成本") : t("金额")}
            </span>
            <Segmented<number>
              ariaLabel={cheap ? t("成本下限") : t("金额下限")}
              value={minUsd}
              onChange={(n) => patch({ minUsd: n })}
              options={floorChoices.map((n) => ({
                label: floorLabel(n),
                value: n,
              }))}
            />
          </div>
        </div>

        {error ? (
          <div style={{ marginBottom: "var(--s-4)" }}>
            <LoadError
              error={error}
              staleAt={board ? snapTime : null}
              onRetry={() => void load()}
            />
          </div>
        ) : null}

        {board?.stale && snapshotAt != null ? (
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-4)" }}
          >
            {cheap
              ? t(
                  "最近一遍在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那时候的低价仓。",
                  { ago: ago(snapshotAt, t), h: CHEAP_STALE_AFTER_HOURS },
                )
              : t(
                  "最近一次快照在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那时候的持仓。",
                  { ago: ago(snapshotAt, t), h: STALE_AFTER_HOURS },
                )}
          </div>
        ) : null}

        {!board ? (
          !error && (
            <div className="ds-empty">
              <div>{t("加载中…")}</div>
            </div>
          )
        ) : snapshotAt == null ? (
          <StateBlock
            title={cheap ? t("还没有取过低价仓") : t("还没有持仓快照")}
          >
            {run == null
              ? cheap
                ? t("引擎启动后约 25 分钟取第一遍，之后每 {h} 小时一次。", {
                    h: CHEAP_EVERY_HOURS,
                  })
                : t("引擎启动后约 3 分钟拍第一张，之后每小时一次。")
              : run.pool === 0
                ? t(
                    "聪明钱白名单还是空的：引擎每天从官方盈利榜播种，播完的下一轮快照就有了。",
                  )
                : cheap
                  ? t("上一遍一个钱包都没取到，30 分钟后自动重试。")
                  : t("上一轮快照一个钱包的持仓都没取到，10 分钟后自动重试。")}
          </StateBlock>
        ) : (
          <div style={{ opacity: loading ? 0.6 : 1 }}>
            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
            >
              <StatCard label={t("仓位") + scopeNote}>
                <div className="kpi-value">{count(k.positions)}</div>
                <div className="kpi-sub">
                  {t("钱包：{w} · 市场：{m}", {
                    w: count(k.wallets),
                    m: count(k.markets),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("市值合计")}>
                <div className="kpi-value">
                  {k.positions === 0 ? DASH : usdShort(k.valueUsd)}
                </div>
                <div className="kpi-sub">
                  {t("成本：{usd}", {
                    usd: k.positions === 0 ? DASH : usdShort(k.costUsd),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("浮盈亏合计")}>
                <div className="kpi-value">
                  {k.positions === 0 ? (
                    DASH
                  ) : (
                    <Toned
                      value={k.pnlUsd}
                      dead={FLAT_USD}
                      text={signedUsdShort(k.pnlUsd)}
                    />
                  )}
                </div>
                <div className="kpi-sub">
                  {t("浮盈：{up} · 浮亏：{down}", {
                    up: count(k.up),
                    down: count(k.down),
                  })}
                </div>
              </StatCard>
              {cheap ? (
                <StatCard label={t("押中能拿")}>
                  <div className="kpi-value">
                    {k.positions === 0 ? DASH : usdShort(k.payoutUsd)}
                  </div>
                  <div className="kpi-sub">
                    {t("股数合计，一股 $1 · {n} 天内建仓 {fresh} 个", {
                      n: FRESH_DAYS,
                      fresh: count(k.fresh),
                    })}
                  </div>
                </StatCard>
              ) : (
                <StatCard label={t("{n} 天内建仓", { n: FRESH_DAYS })}>
                  <div className="kpi-value">{count(k.fresh)}</div>
                  <div className="kpi-sub">
                    {t("市值：{usd}", {
                      usd: k.fresh === 0 ? DASH : usdShort(k.freshUsd),
                    })}
                  </div>
                </StatCard>
              )}
            </section>

            <DataTable<PositionView>
              id="holdings-positions"
              ariaLabel={t("聪明钱仓位")}
              columns={columns}
              rows={shown}
              rowKey={(r) => r.key}
              sort={sort}
              onSort={(s) => patch({ sort: s })}
              empty={empty}
              cap={100}
              toolbar={searchBox}
              footer={
                <>
                  {capped && smallestListed != null ? (
                    <div className="note-strip note-strip--warn">
                      {t(
                        "这一档有 {total} 个仓，只列了金额最大的 {n} 个（最小的 {usd}）；筛选、排序和上面的指标都只看这 {n} 个。",
                        {
                          total: count(board.total),
                          n: count(board.positions.length),
                          usd: usdShort(smallestListed),
                        },
                      )}
                    </div>
                  ) : null}
                  {run && run.failed > 0 ? (
                    <div className="note-strip note-strip--warn">
                      {cheap
                        ? t(
                            "上一遍有 {n} 个钱包没取到，沿用它们前一两遍取到的低价仓。",
                            { n: run.failed },
                          )
                        : t(
                            "上一轮快照有 {n} 个钱包没取到，沿用它们最近 3 小时内的持仓。",
                            { n: run.failed },
                          )}
                    </div>
                  ) : null}
                  <div className="note-strip">
                    {run && snapTime && cheap ? (
                      <div>
                        {t(
                          "{time} 取的一遍（每 {h} 小时一次）· 取到 {ok}/{pool} 个白名单钱包 · 做市机器人 {mm} 个不问",
                          {
                            time: snapTime,
                            h: CHEAP_EVERY_HOURS,
                            ok: run.ok,
                            pool: run.pool,
                            mm: run.skippedMm,
                          },
                        )}
                      </div>
                    ) : run && snapTime ? (
                      <div>
                        {t(
                          "{time} 的快照（每小时一次）· 取到 {ok}/{pool} 个白名单钱包 · 做市机器人 {mm} 个不拍",
                          {
                            time: snapTime,
                            ok: run.ok,
                            pool: run.pool,
                            mm: run.skippedMm,
                          },
                        )}
                      </div>
                    ) : snapTime ? (
                      <div>
                        {t("{time} 的快照（每小时一次）", { time: snapTime })}
                      </div>
                    ) : null}
                    {run && run.truncated > 0 ? (
                      <div>
                        {cheap
                          ? t(
                              "{n} 个钱包的低价仓多于 {rows} 行，只取了均价最低的 {rows} 行，均价更高一点的可能没算上。",
                              {
                                n: run.truncated,
                                rows: CHEAP_PAGE_ROWS * CHEAP_MAX_PAGES,
                              },
                            )
                          : t(
                              "{n} 个钱包的仓位多于 {rows} 个，只取了市值最大的 {rows} 个，更小的仓可能没算上。",
                              { n: run.truncated, rows: ROWS_PER_WALLET },
                            )}
                      </div>
                    ) : null}
                    {anyCarried ? (
                      <div>
                        {cheap
                          ? t(
                              "写着「沿用」的行：那个钱包这一遍没取到，用的是它上一次取到的那一遍。",
                            )
                          : t(
                              "写着「沿用」的行：那个钱包这一轮没取到，用的是它上一次取到的快照。",
                            )}
                      </div>
                    ) : null}
                    {anyMissing ? (
                      <div>
                        {t("「—」是没有读数，不是 0：上游没给现价或建仓时间。")}
                      </div>
                    ) : null}
                  </div>
                </>
              }
            />
          </div>
        )}
      </main>
    </>
  );
}
