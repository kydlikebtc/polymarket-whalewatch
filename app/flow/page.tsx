"use client";

import { SiteA } from "../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { basisEntry, type FlowBasis } from "../../lib/flowBasisRules";
import type { FlowResponse, FlowSums } from "../../lib/flowBoard";
import { FLOW_LAYER_FLOOR_USD } from "../../lib/flowRules";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { SplitKey } from "../charts/Bars";
import { FilterBar } from "../filters/FilterBar";
import { useFlowBasis } from "../filters/flowBasisStore";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, priceCents, signedUsdShort, usdShort } from "../format";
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
import { flowBasisLabel, flowBasisOptions } from "../orderRowView";
import { DataTable, type DataColumn } from "../table/DataTable";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  MarketSlugActions,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { FlowCategoryPanel } from "./FlowCategoryPanel";
import { FlowCatDailyPanel } from "./FlowCatDailyPanel";
import { FlowChart } from "./FlowChart";
import {
  categoryOptions,
  categoryRows,
  DEFAULT_FLOW_QUERY,
  flowQueryEntries,
  grossOf,
  listedShare,
  netBuyOf,
  otherRows,
  parseFlowQuery,
  QUERY_MAX_LEN,
  scopedMoves,
  searchMoves,
  shareOf,
  sharePct,
  sortOf,
  viewMoves,
  type FlowMove,
  type FlowQuery,
  type FlowSide,
  type FlowView,
} from "./flowView";
import {
  HoldersCell,
  holderSide,
  holdersShare,
  useHolders,
} from "./HoldersCell";

// 资金流向(Coinglass 方向第三期 ⑧ G14、G15,2026-11-11)。交易所那边的「资金流向」「主动
// 买卖量」「多空比」三页,在预测市场上合成这一页:
//   - 全站(G14):指标条是所选时间窗里大单的主动买入、卖出,聪明钱和新钱包在买还是在卖;
//     下面是全站买卖的走势(买入朝上、卖出朝下,一小时或一天一根)。
//   - 按品类:下面那张表里的市场按品类加,表脚补上没列的几份,加起来是全站。
//   - 市场:两种看法。资金流向(G14)是每个市场大单的净流向、买卖合计、买入占比,聪明钱和
//     新钱包的净流;多空比(G15)是两边的份额:聪明钱持仓的市值和人数、大单流向、前 100 名
//     持有人(点了才读)。
//
// 数全部来自本地:/api/flow(lib/flowBoard.ts),零上游;只有「前 100 名持有人」那一列点了
// 才问一次 Polymarket(和市场卡的持仓透视同一条接口)。全局筛选条这一页四样都读:时间窗、
// 最小金额是接口参数(管指标条、品类表、市场表;最小金额还管走势图的大单那一层),品类和
// 「只看自选」只管市场表,在浏览器里筛,自选不上传。
//
// 指标条上面有一个「按单笔、按合单」的切换(拆单聚合 S24,P22;和鲸鱼排行页的大单金额分档
// 共用一份选择,地址栏 basis=order):按合单时,指标条前两张(大单买卖、大单买入占比)和
// 走势图的大单那一层换成按合单的读数(/api/flow?basis=order 多给的 order 一块),合计不小于
// 最小金额的合单才算,整张记在首笔所在的小时。聪明钱、新钱包两层,品类表和市场表还是按单笔
// (小时桶里只有全站一行有合单列)。
//
// 只展示:这里的数不进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "win", "min", "watch"];
/** 其中哪几样是接口参数。 */
const API_DIMS: readonly FilterDim[] = ["win", "min"];
/** 带正负的美元四舍五入到整美元以后是 0 就算持平。 */
const FLAT_USD = 0.5;

type T = (zh: string, params?: Record<string, string | number>) => string;

/** 买卖差在一句话里怎么说:不写成「净买入 −$3K」。 */
function balanceText(s: FlowSums, t: T): string {
  const d = Math.round(netBuyOf(s));
  if (d > 0) return t("买入比卖出多 {v}", { v: usdShort(d) });
  if (d < 0) return t("卖出比买入多 {v}", { v: usdShort(-d) });
  return t("买卖持平");
}

export default function FlowPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<FlowResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<FlowQuery>(DEFAULT_FLOW_QUERY);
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
  const holders = useHolders();
  // 大单按单笔还是按合单:全站一份,地址栏的 basis 优先,本机记着(和鲸鱼排行页共用)。
  // 认领之前不拉、不回写地址栏。
  const { ready: basisReady, basis, setBasis } = useFlowBasis();
  // 换了时间窗、最小金额或口径之后,晚到的上一组的响应不要盖掉新的。
  const seq = useRef(0);

  const url = `/api/flow${buildQueryString([
    ...siteFilterEntries(filter, API_DIMS),
    basisEntry(basis),
  ])}`;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(url);
      const j = (await res.json()) as FlowResponse & { error?: string };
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

  // 全局筛选和口径认领过了才拉:否则先按默认值白拉一次。之后时间窗、最小金额、口径一变
  // 就重拉。
  useEffect(() => {
    if (ready && basisReady) void load();
  }, [load, ready, basisReady]);

  // 小时桶 5 分钟重算一次,接口缓存半分钟:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto || !ready || !basisReady) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load, ready, basisReady]);

  useEffect(() => {
    setQuery(parseFlowQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,口径和全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready || !basisReady) return;
    replaceUrlQuery(
      buildQueryString([
        ...flowQueryEntries(query),
        basisEntry(basis),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, basis, hydrated, ready, basisReady]);

  const patch = useCallback(
    (p: Partial<FlowQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const view = query.view;
  const winLabel = flowWindowLabel(board?.windowHours ?? 24, t);
  const minUsd = board?.minUsd ?? filter.min;
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);

  const allMoves = useMemo(
    () => (board ? scopedMoves(board.markets, { cat: null, watch: null }) : []),
    [board],
  );
  const scoped = useMemo(
    () =>
      board
        ? scopedMoves(board.markets, {
            cat: filter.cat,
            watch: filter.watch ? watchSet : null,
          })
        : [],
    [board, filter.cat, filter.watch, watchSet],
  );
  const rows = useMemo(
    () => viewMoves(searchMoves(scoped, query.q), view),
    [scoped, query.q, view],
  );
  const cats = useMemo(
    () => (board ? categoryRows(allMoves, board.site) : []),
    [board, allMoves],
  );
  const others = useMemo(
    () => (board ? otherRows(board.others, board.site) : []),
    [board],
  );
  const catOptions = useMemo(
    () => (board ? categoryOptions(allMoves) : null),
    [board, allMoves],
  );
  const covered = useMemo(
    () => listedShare(allMoves, board?.site ?? null),
    [allMoves, board],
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
  const usd = usdPlain(minUsd);
  const layerUsd = usdPlain(FLOW_LAYER_FLOOR_USD);

  // 两种看法共用的两列。
  const marketCol = useMemo<DataColumn<FlowMove>>(
    () => ({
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
    }),
    [t, isWatched, toggleWatch],
  );
  const priceCol = useMemo<DataColumn<FlowMove>>(
    () => ({
      key: "price",
      label: t("价格"),
      tip: t(
        "第一个结果的价格（0–100¢，也就是市场给的概率），行情快照最新一轮。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。这一页说的「第一个结果」就是它。",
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
    }),
    [t],
  );

  /** 这个市场进本站快照字典以前的成交分不出来:只算了几个小时,条画浅。 */
  const partialRow = (m: FlowMove): boolean =>
    board?.site != null && m.row.hours < board.site.read;

  /** 一层的净流:正数是流向第一个结果。 */
  const netCell = (m: FlowMove, s: FlowSide | null) => {
    if (s == null) return <Dash />;
    if (s.fills === 0) return <span className="faint">$0</span>;
    return (
      <Toned
        value={s.net}
        dead={FLAT_USD}
        text={signedUsdShort(s.net)}
        title={t("流向 {o0} {a} · 流向 {o1} {b} · {n} 笔", {
          o0: m.row.outcome0 ?? t("第一个结果"),
          a: usdShort(s.to0),
          o1: m.row.outcome1 ?? t("第二个结果"),
          b: usdShort(s.to1),
          n: count(s.fills),
        })}
      />
    );
  };

  const flowColumns = useMemo<DataColumn<FlowMove>[]>(
    () => [
      marketCol,
      priceCol,
      {
        key: "net",
        label: t("大单净流 {w}", { w: winLabel }),
        tip: t(
          "这一段单笔 {usd} 以上的主动成交：买第一个结果、卖第二个结果算流向第一个结果，反过来算流向第二个结果。正数是净流向第一个结果（价格那一列的结果，多数是 Yes）。",
          { usd },
        ),
        align: "right",
        sortValue: (m) => m.whale?.net ?? null,
        bar: {
          kind: "signed",
          value: (m) => m.whale?.net,
          partial: (m) => partialRow(m),
        },
        render: (m) => netCell(m, m.whale),
      },
      {
        key: "gross",
        label: t("大单买卖 {w}", { w: winLabel }),
        tip: t(
          "这一段单笔 {usd} 以上的主动成交合计（买入加卖出），下面是笔数。市场进本站快照字典以前的成交分不出来，这样的市场下面写着只算了几个小时。",
          { usd },
        ),
        align: "right",
        sortValue: (m) => m.whale?.gross ?? null,
        bar: {
          kind: "amount",
          value: (m) => m.whale?.gross,
          partial: (m) => partialRow(m),
        },
        csv: [
          {
            label: t("大单买卖 {w}", { w: winLabel }),
            value: (m) => m.whale?.gross,
          },
          {
            label: t("大单笔数 {w}", { w: winLabel }),
            value: (m) => m.whale?.fills,
          },
          { label: t("这个市场算了几个小时"), value: (m) => m.row.hours },
        ],
        render: (m) => {
          const s = m.whale;
          if (s == null) return <Dash />;
          const partial = partialRow(m);
          return (
            <span className="cell-stack">
              <span className={s.fills === 0 ? "faint" : undefined}>
                {usdShort(s.gross)}
              </span>
              <span className="cell-sub">
                {t("{n} 笔", { n: count(s.fills) })}
                {partial
                  ? " · " + t("只算了 {h} 小时", { h: m.row.hours })
                  : ""}
              </span>
            </span>
          );
        },
      },
      {
        key: "buy",
        label: t("大单买入 {w}", { w: winLabel }),
        tip: t(
          "这一段单笔 {usd} 以上、吃单一方是买入的成交（两个结果加起来）。",
          {
            usd,
          },
        ),
        align: "right",
        defaultHidden: true,
        sortValue: (m) => m.whale?.buy ?? null,
        render: (m) => num(usdShort(m.whale?.buy)),
      },
      {
        key: "sell",
        label: t("大单卖出 {w}", { w: winLabel }),
        tip: t(
          "这一段单笔 {usd} 以上、吃单一方是卖出的成交（两个结果加起来）。",
          {
            usd,
          },
        ),
        align: "right",
        defaultHidden: true,
        sortValue: (m) => m.whale?.sell ?? null,
        render: (m) => num(usdShort(m.whale?.sell)),
      },
      {
        key: "buyShare",
        label: t("买入占比"),
        tip: t(
          "大单里吃单一方是买入的那部分占多少：高说明这一段开仓、加仓的多，低说明平仓、减仓的多。没有大单是「—」。",
        ),
        align: "right",
        sortValue: (m) => m.buyShare,
        // 买绿卖红,和上面的大单买卖柱同一个意思。
        bar: {
          kind: "split",
          tone: "trade",
          value: (m) => (m.whale ? [m.whale.buy, m.whale.sell] : null),
        },
        render: (m) => (m.buyShare == null ? <Dash /> : sharePct(m.buyShare)),
      },
      {
        key: "smartNet",
        label: t("聪明钱净流 {w}", { w: winLabel }),
        tip: t(
          "本站聪明钱池里的钱包（做市商除外）这一段单笔 {usd} 以上的主动成交，正数是净流向第一个结果。不跟最小金额走。",
          { usd: layerUsd },
        ),
        align: "right",
        sortValue: (m) => m.smart?.net ?? null,
        bar: {
          kind: "signed",
          value: (m) => m.smart?.net,
          partial: (m) => partialRow(m),
        },
        render: (m) => netCell(m, m.smart),
      },
      {
        key: "freshNet",
        label: t("新钱包净流 {w}", { w: winLabel }),
        tip: t(
          "第一笔活动不到 7 天的钱包这一段单笔 {usd} 以上的主动成交，正数是净流向第一个结果。只认本站验证过出生时刻的钱包。不跟最小金额走。",
          { usd: layerUsd },
        ),
        align: "right",
        sortValue: (m) => m.fresh?.net ?? null,
        bar: {
          kind: "signed",
          value: (m) => m.fresh?.net,
          partial: (m) => partialRow(m),
        },
        render: (m) => netCell(m, m.fresh),
      },
    ],
    // netCell 只读 t;partialRow 只读 board。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, marketCol, priceCol, winLabel, usd, layerUsd, board],
  );

  const lsColumns = useMemo<DataColumn<FlowMove>[]>(
    () => [
      marketCol,
      priceCol,
      {
        key: "smartUsd",
        label: t("聪明钱持仓"),
        tip: t(
          "最新一张聪明钱持仓快照里，池内钱包在两边的持仓市值（第一个结果 : 第二个结果），下面是两边各几个钱包。按两边合计排。两边仓位差不多大的对冲钱包不计。",
        ),
        align: "right",
        sortValue: (m) => m.smartUsd,
        bar: { kind: "amount", value: (m) => m.smartUsd },
        csv: [
          {
            label: t("聪明钱持仓（第一个结果）"),
            value: (m) => m.row.holdings?.usd0,
          },
          {
            label: t("聪明钱持仓（第二个结果）"),
            value: (m) => m.row.holdings?.usd1,
          },
          {
            label: t("聪明钱钱包（第一个结果）"),
            value: (m) => m.row.holdings?.w0,
          },
          {
            label: t("聪明钱钱包（第二个结果）"),
            value: (m) => m.row.holdings?.w1,
          },
        ],
        render: (m) => {
          const h = m.row.holdings;
          if (!h) return <Dash />;
          if (h.w0 + h.w1 === 0) return <span className="faint">0</span>;
          return (
            <span
              className="cell-stack"
              title={t("{o0}：{w0} 个钱包，{u0}；{o1}：{w1} 个钱包，{u1}", {
                o0: m.row.outcome0 ?? t("第一个结果"),
                w0: h.w0,
                u0: usdShort(h.usd0),
                o1: m.row.outcome1 ?? t("第二个结果"),
                w1: h.w1,
                u1: usdShort(h.usd1),
              })}
            >
              <span>
                {usdShort(h.usd0)} : {usdShort(h.usd1)}
              </span>
              <span className="cell-sub">
                {t("{a} : {b} 个钱包", { a: h.w0, b: h.w1 })}
              </span>
            </span>
          );
        },
      },
      {
        key: "smartShare",
        label: t("聪明钱占比"),
        tip: t(
          "聪明钱的持仓市值有多少在第一个结果（价格那一列的结果）那边，下面是按人数算的。",
        ),
        align: "right",
        sortValue: (m) => m.smartUsdShare,
        bar: {
          kind: "split",
          value: (m) =>
            m.row.holdings ? [m.row.holdings.usd0, m.row.holdings.usd1] : null,
        },
        csv: [
          { label: t("聪明钱占比"), value: (m) => m.smartUsdShare },
          {
            label: t("聪明钱占比（按人数）"),
            value: (m) => m.smartWalletShare,
          },
        ],
        render: (m) =>
          m.smartUsdShare == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{sharePct(m.smartUsdShare)}</span>
              <span className="cell-sub">
                {t("按人数 {p}", { p: sharePct(m.smartWalletShare) })}
              </span>
            </span>
          ),
      },
      {
        key: "flowShare",
        label: t("大单流向占比 {w}", { w: winLabel }),
        tip: t(
          "这一段单笔 {usd} 以上的主动成交里，流向第一个结果（买它，或者卖另一个结果）的占多少，下面是流向两边各多少钱。",
          { usd },
        ),
        align: "right",
        sortValue: (m) => m.flowShare,
        bar: {
          kind: "split",
          value: (m) => (m.whale ? [m.whale.to0, m.whale.to1] : null),
        },
        csv: [
          {
            label: t("大单流向占比 {w}", { w: winLabel }),
            value: (m) => m.flowShare,
          },
          {
            label: t("大单流向第一个结果 {w}", { w: winLabel }),
            value: (m) => m.whale?.to0,
          },
          {
            label: t("大单流向第二个结果 {w}", { w: winLabel }),
            value: (m) => m.whale?.to1,
          },
        ],
        render: (m) =>
          m.whale == null || m.flowShare == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{sharePct(m.flowShare)}</span>
              <span className="cell-sub">
                {usdShort(m.whale.to0)} : {usdShort(m.whale.to1)}
              </span>
            </span>
          ),
      },
      {
        key: "holders",
        label: t("前 100 名持有人"),
        tip: t(
          "Polymarket 给的每边前 100 名持有人，按现值第一个结果那边占多少，下面是两边各多少钱。点「读取」才读（一次两个上游请求，和市场卡的持仓透视是同一份），读到的留在这一页上。",
        ),
        align: "right",
        sortValue: (m) => holdersShare(holders.entries.get(m.row.conditionId)),
        bar: {
          kind: "split",
          value: (m) => {
            const e = holders.entries.get(m.row.conditionId);
            const v0 = holderSide(e, 0);
            const v1 = holderSide(e, 1);
            return v0 == null || v1 == null ? null : [v0, v1];
          },
        },
        // 只有点过「读取」的市场有数,别的是空格子。
        csv: [
          {
            label: t("前 100 名持有人（第一个结果的份额）"),
            value: (m) => holdersShare(holders.entries.get(m.row.conditionId)),
          },
          {
            label: t("前 100 名持有人现值（第一个结果）"),
            value: (m) => holderSide(holders.entries.get(m.row.conditionId), 0),
          },
          {
            label: t("前 100 名持有人现值（第二个结果）"),
            value: (m) => holderSide(holders.entries.get(m.row.conditionId), 1),
          },
        ],
        render: (m) => (
          <HoldersCell
            entry={holders.entries.get(m.row.conditionId)}
            onLoad={() => holders.load(m.row.conditionId)}
            outcome0={m.row.outcome0}
            outcome1={m.row.outcome1}
            locale={locale}
          />
        ),
      },
    ],
    [t, marketCol, priceCol, winLabel, usd, holders, locale],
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
    ) : view === "flow" ? (
      <div>
        {board?.end == null
          ? t(
              "还没有读全的整点小时。引擎每 5 分钟读一次大单成交，整点过后的下一轮读全上一小时，这里就有了。",
            )
          : t("这一段成交前 1,000 名的市场里没有单笔 {usd} 以上的成交。", {
              usd,
            })}
      </div>
    ) : (
      <div>
        {t(
          "这一段成交前 1,000 名的市场里没有大单成交，也没有聪明钱持仓的读数。",
        )}
      </div>
    );

  const site = board?.site ?? null;
  const lower = site != null && site.missing > 0;
  const ge = lower ? "≥ " : "";
  // 指标条前两张和走势图的大单那一层:按合单时换成 order 那一块。刚切过去、带 basis 的那一份
  // 还没回来时先空着,不拿按单笔的数冒充。按合单分得比按单笔晚,时间窗里有没分过的小时就是
  // 下限。
  const byOrder = basis === "order";
  const order = board?.order ?? null;
  const orderPending = byOrder && board != null && order == null;
  const orderSite = order?.site ?? null;
  const whale: FlowSums | null = byOrder
    ? orderSite != null && orderSite.read > 0
      ? orderSite.whale
      : null
    : (site?.whale ?? null);
  const whaleGe = byOrder
    ? orderSite != null && orderSite.read < orderSite.hours
      ? "≥ "
      : ""
    : ge;
  const whaleEmpty = byOrder
    ? orderPending
      ? t("加载中…")
      : t("还没有按合单分过的小时")
    : t("还没有读全的小时");

  const layerCard = (label: string, s: FlowSums | undefined) => (
    <StatCard label={label}>
      <div className="kpi-value">
        {s == null ? (
          <Dash />
        ) : s.fills === 0 ? (
          "$0"
        ) : (
          <Toned
            value={netBuyOf(s)}
            dead={FLAT_USD}
            text={signedUsdShort(netBuyOf(s))}
          />
        )}
      </div>
      <div className="kpi-sub">
        {s == null
          ? t("还没有读全的小时")
          : t("买入 {b} · 卖出 {s} · {n} 笔", {
              b: ge + usdShort(s.buy),
              s: ge + usdShort(s.sell),
              n: count(s.fills),
            })}
      </div>
    </StatCard>
  );

  const viewOptions: { label: string; value: FlowView }[] = [
    { label: t("资金流向"), value: "flow" },
    { label: t("多空比"), value: "ls" },
  ];

  const tableCaveat = (
    <CaveatChip label={t("口径")}>
      <p>
        {t(
          "这一轮行情快照里成交前 1,000 名的市场（短周期涨跌盘除外），这一段有大单成交、或者聪明钱有持仓的，一行一个；「资金流向」只列有成交的。",
        )}
      </p>
      {view === "flow" ? (
        <p>
          {t(
            "大单净流：买第一个结果、卖第二个结果算流向第一个结果，反过来算流向第二个结果，正数是净流向第一个结果（价格那一列的结果，多数是 Yes）。买入占比是吃单一方在买的那部分。聪明钱、新钱包两列按单笔 ≥ {usd} 算，不跟最小金额走；它们的成交也在大单里，不能相加。",
            { usd: layerUsd },
          )}
        </p>
      ) : (
        <p>
          {t(
            "多空比：二元市场里押第一个结果（价格那一列的结果）的算「多」，押第二个结果的算「空」，百分比都是「多」那一边的份额。聪明钱是最新一张持仓快照里池内钱包两边的市值和人数；大单流向是这一段流向第一个结果的那部分；前 100 名持有人点了才读。",
          )}
        </p>
      )}
      <p>
        {t(
          "一个市场进本站快照字典以前的成交，记在「不在快照字典里的小市场」那一份里，分不出来；这样的市场成交那一列下面写着只算了几个小时。",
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
                "时间窗：指标条、按品类和市场表看多久，到最近一个读全的整点小时为止往回数。走势图有自己的区间切换，不跟它走。",
              )}
            </li>
            <li>
              {t(
                "最小金额：大单那一层单笔多少钱起（指标条、走势图的「大单」、按品类和市场表的大单几列）。聪明钱、新钱包两层一直按单笔 ≥ {usd} 算。",
                { usd: layerUsd },
              )}
            </li>
            <li>
              {t(
                "品类：只管市场表。指标条和走势图说的是全站，按品类那张表列的一直是全部品类。品类下拉里的数是市场个数。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」：只管市场表。自选只存在这台设备的浏览器里，不上传。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("资金流向")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "数来自本站每 5 分钟读一次的大单成交（单笔 ≥ {usd}，近 6 小时的窗口），按小时、市场和金额档存下来，不存逐笔。比 {usd} 小的成交不在里面，所以这里说的是大单，不是全部成交。",
                    { usd: layerUsd },
                  )}
                </li>
                <li>
                  {t(
                    "买、卖是吃单一方做了什么：主动买入是有人吃掉卖单开仓或加仓，主动卖出是在平仓或减仓。买第一个结果、卖第二个结果算流向第一个结果，反过来算流向第二个结果。",
                  )}
                </li>
                <li>
                  {t(
                    "聪明钱是本站聪明钱池里的钱包（做市商除外），新钱包是第一笔活动不到 7 天的钱包；这两层是叠在大单上面的，同一笔成交也算在大单里，三层不能相加。",
                  )}
                </li>
                <li>
                  {t(
                    "只算读全了的整点小时：整点过后的下一轮才读全上一小时，所以最新的数到上一个整点为止。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "大单的钱往哪去：全站的主动买入和卖出怎么走，聪明钱和新钱包在买还是在卖，哪些品类、哪些市场在进钱，两边各押了多少。",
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

        {board ? (
          <>
            {board.stale && board.end != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "大单资金流停在 {time}（{ago}），超过 90 分钟没有读全新的整点小时；下面是那一刻为止的数，恢复之后会自己接上。",
                  {
                    time: dateTime(board.end),
                    ago: agoText(board.end, nowSec, t),
                  },
                )}
              </div>
            ) : null}
            {site && site.missing > 0 ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "这个时间窗里有 {m} 个整点小时没读全（引擎停过，或者成交太密、窗口没盖住），指标条和品类表只算读全了的 {r} 个小时，是下限。",
                  { m: site.missing, r: site.read },
                )}
              </div>
            ) : null}
            {site && site.before > 0 && site.missing === 0 ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "本站从 {time} 起记录大单资金流，这个时间窗里只有 {r} 个小时。",
                  {
                    time: board.since != null ? dateTime(board.since) : "—",
                    r: site.read,
                  },
                )}
              </div>
            ) : null}
            {byOrder && orderSite && orderSite.missing > 0 ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "按合单：这个时间窗里有 {m} 个整点小时没读全或没按合单分，前两张卡和走势图的大单那一层只算其余 {r} 个小时，是下限。",
                  { m: orderSite.missing, r: orderSite.read },
                )}
              </div>
            ) : null}
            {byOrder &&
            orderSite &&
            orderSite.before > 0 &&
            orderSite.missing === 0 ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {order?.since != null
                  ? t(
                      "本站从 {time} 起按合单分，这个时间窗里只有 {r} 个小时按合单分过，前两张卡是这几个小时的，是下限。",
                      { time: dateTime(order.since), r: orderSite.read },
                    )
                  : t(
                      "还没有按合单分过的小时：引擎换上这一版以后的第一轮就补上最近几个小时。",
                    )}
              </div>
            ) : null}

            <div className="fl-basis">
              <span className="filter-row__label">{t("大单口径")}</span>
              <Segmented<FlowBasis>
                ariaLabel={t("按单笔还是按合单")}
                options={flowBasisOptions(t)}
                value={basis}
                onChange={setBasis}
              />
              {byOrder && order ? (
                <span className="fl-basis__label">
                  {t("{label}。聪明钱、新钱包、品类表和市场表仍按单笔。", {
                    label: flowBasisLabel(order.rule.gapSec, t),
                  })}
                </span>
              ) : null}
            </div>

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
              aria-label={t("资金流向指标")}
            >
              <StatCard label={t("大单买卖 {w}", { w: winLabel })}>
                <div className="kpi-value">
                  {whale ? whaleGe + usdShort(grossOf(whale)) : <Dash />}
                </div>
                <div className="kpi-sub">
                  {whale
                    ? byOrder
                      ? t("合单合计 ≥ {usd} · {n} 张", {
                          usd,
                          n: count(whale.fills),
                        })
                      : t("单笔 ≥ {usd} · {n} 笔", {
                          usd,
                          n: count(whale.fills),
                        })
                    : whaleEmpty}
                </div>
              </StatCard>
              <StatCard label={t("大单买入占比 {w}", { w: winLabel })}>
                <div className="kpi-value">
                  {whale && grossOf(whale) > 0 ? (
                    sharePct(shareOf(whale.buy, whale.sell))
                  ) : (
                    <Dash />
                  )}
                </div>
                <div className="kpi-sub">
                  {whale ? balanceText(whale, t) : whaleEmpty}
                </div>
              </StatCard>
              {layerCard(t("聪明钱净买入 {w}", { w: winLabel }), site?.smart)}
              {layerCard(t("新钱包净买入 {w}", { w: winLabel }), site?.fresh)}
            </section>

            <FlowChart board={board} basis={basis} locale={locale} />

            <FlowCategoryPanel
              rows={cats}
              others={others}
              site={site}
              cat={filter.cat}
              onPick={(c) => patchFilter({ cat: c })}
              winLabel={winLabel}
            />

            <div className="fl-views">
              <Segmented<FlowView>
                options={viewOptions}
                value={view}
                onChange={(v) => patch({ view: v, sort: null })}
                ariaLabel={t("市场表看哪一种")}
              />
            </div>

            <DataTable<FlowMove>
              key={view}
              id={view === "flow" ? "flow" : "flow-ls"}
              ariaLabel={
                view === "flow" ? t("市场的大单资金流向") : t("市场的多空比")
              }
              columns={view === "flow" ? flowColumns : lsColumns}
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
                  {tableCaveat}
                </>
              }
              footer={
                <div className="note-strip">
                  {rows.length > 0 ? (
                    view === "flow" ? (
                      <SplitKey
                        tone="trade"
                        label={t(
                          "买入占比下面的条：大单里主动买入、卖出各占多少。浅色的条只算了几个小时。",
                        )}
                        a={t("买入")}
                        b={t("卖出")}
                      />
                    ) : (
                      <SplitKey
                        label={t("占比下面的条：两边各占多少。")}
                        a={t("第一个结果（价格那一列的结果）")}
                        b={t("第二个结果")}
                      />
                    )
                  ) : null}
                  {rows.length > 0 ? (
                    <div>
                      {t(
                        "「—」是没有读数，不是 0：这个市场进本站快照字典以前的成交分不出来，或者聪明钱持仓快照旧过 3 小时。",
                      )}
                    </div>
                  ) : null}
                  {site && covered.share != null ? (
                    <div>
                      {t(
                        "表里这些市场的大单买卖合计 {v}，占全站的 {p}；其余在掉出前 1,000 名的市场、不在快照字典里的小市场和短周期涨跌盘里（见按品类那张表的表脚）。",
                        {
                          v: usdShort(covered.gross),
                          p: sharePct(covered.share),
                        },
                      )}
                    </div>
                  ) : null}
                  {view === "ls" && board.smartAt == null ? (
                    <div>
                      {t(
                        "聪明钱持仓快照旧过 3 小时（或者还没有），聪明钱那两列先不给。",
                      )}
                    </div>
                  ) : null}
                  {board.end != null ? (
                    <div>
                      {t("数到 {time} 为止（最近一个读全的整点小时）。", {
                        time: dateTime(board.end),
                      })}
                    </div>
                  ) : null}
                </div>
              }
            />

            <FlowCatDailyPanel cats={board.cats ?? null} locale={locale} />
          </>
        ) : null}
      </main>
    </>
  );
}
