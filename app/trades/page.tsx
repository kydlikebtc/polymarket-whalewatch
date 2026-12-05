"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AgeBadge,
  CaveatChip,
  Icon,
  LoadError,
  MarketSlugActions,
  PageHead,
  RefreshControl,
  Segmented,
  SideTag,
  SoundToggle,
  WalletLink,
  WalletStatsBadge,
  catLabel,
  catLabelFine,
  type SmartInfoLite,
  type WalletStatsLite,
} from "../ui";
import { useLang } from "../i18n";
import { GamePhaseTag } from "../GamePhaseTag";
import { viewEntry, type FeedView } from "../../lib/feedViewRules";
import { useFeedView } from "../filters/feedViewStore";
import { OrderFills } from "../OrderFills";
import {
  feedViewOptions,
  orderDurLabel,
  orderFloorLabel,
  orderRuleLabel,
} from "../orderRowView";
import { useSoundToggle } from "../useSound";
import { useNewRecordChime } from "../useNewRecordChime";
import { TradeBubbles } from "./TradeBubbles";
import { useAutoRetryOnError } from "../autoRetry";
import {
  RELATIVE_PARAM,
  type RelativeSize,
} from "../../lib/orders/relativeSize";
import { MERGE_PARAM } from "../../lib/orders/eventMerge";
import { ExecStyleTag } from "../ExecStyleTag";
import { execStyle } from "../../lib/orders/execStyle";
import { RelativeSizeCell } from "../RelativeSizeCell";
import { useWalletIntel } from "../useWalletIntel";
import { useWalletAges } from "../useWalletAges";
import { capRows, tableViewState } from "../tableView";
import { activeMoreFilters, summarizeTrades } from "../scanSummary";
import {
  buildQueryString,
  parseChoiceParam,
  parseNumParam,
  replaceUrlQuery,
} from "../urlQuery";

type ScanTrade = {
  title: string;
  outcome: string;
  side: "BUY" | "SELL";
  usd: number;
  price: number;
  wallet: string;
  conditionId: string;
  eventSlug: string;
  slug: string;
  txHash: string;
  ts: number;
  category: string | null;
  // 二级分类(体育联盟/加密资产等;null = 无/未知)。行内标签合成
  // 「体育·NBA」;类别筛选刻意保持一级 —— 二级会把 chips 从 ≤8 个炸到
  // 几十个,筛选粒度与展示粒度是两个决定。
  subcategory?: string | null;
  // 体育相位(U13):成交在开赛前 / 后;非体育、没缓存开赛时刻的是 null。
  gamePhase?: string | null;
  gameStartTs?: number | null;
  // 按订单时才有(拆单聚合 S18):这一行是一张合单。usd 是合计、price 是均价、ts 是最后
  // 一笔的时刻;不止一笔时 txHash 是空串,每一笔的在 items 里。
  order?: ScanOrder;
};

type ScanOrder = {
  key: string;
  fills: number;
  firstTs: number;
  lastTs: number;
  items: { ts: number; usd: number; price: number; txHash: string }[];
  more: number;
  /** 相对大小（拆单聚合 S29）：页面带 relative=1 时才有；读不动库时没有。 */
  relative?: RelativeSize;
  /** 同事件分组（拆单聚合 S30）：页面带 merge=1 时，能合的几张共用一个组键（组里第一张的 key）。 */
  group?: string;
};

type ScanStats = {
  count: number;
  totalUsd: number;
  buyUsd: number;
  sellUsd: number;
  maxTrade: ScanTrade | null;
};

type ScanResponse = {
  filters: { minUsd: number; side: "BUY" | "SELL" | "ALL"; hours: number };
  stats: ScanStats;
  truncated: boolean;
  // 这一批的窗口起点和两边都读全的起点(秒),气泡带的横轴按它画;失败、限流时没有。
  sinceSec?: number;
  coveredFrom?: number;
  trades: ScanTrade[];
  // 按订单时才有:视图、合计算到的底线、现切合单用的间隔。
  view?: "order";
  floorUsd?: number;
  orderRule?: { gapSec: number; maxSpanSec: number };
  error?: string;
};

type Side = "ALL" | "BUY" | "SELL";
type Hours = 1 | 6 | 24;
type SortKey = "time" | "amount";
type SortDir = "asc" | "desc";

const AMOUNT_PRESETS = [10000, 50000, 100000];

// Sentinel for the "全部" (no cap) option in the address-age segmented control,
// since the control's value type can't be null.
const AGE_ALL = -1;

const SIDES = ["ALL", "BUY", "SELL"] as const;
const HOURS_CHOICES = [1, 6, 24] as const;
const SORT_KEYS = ["time", "amount"] as const;
const SORT_DIRS = ["asc", "desc"] as const;
// Page defaults — doubling as the "omit from URL" baseline so the default
// view serializes to a bare pathname.
const DEFAULTS = {
  minUsd: 10000,
  side: "ALL" as Side,
  hours: 24 as Hours,
  sortKey: "time" as SortKey,
  sortDir: "desc" as SortDir,
};

function fmtUsd(usd: number): string {
  return usd.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function shortWallet(w: string): string {
  if (!w) return "";
  return w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;
}

function fmtClock(sec: number): string {
  if (!sec) return "";
  return new Date(sec * 1000).toLocaleTimeString("zh-CN", { hour12: false });
}

const fmtPrice = (p: number): string => p.toFixed(3);

/** 一行的标识:按订单时是合单的,按成交时是成交哈希(没有就是钱包加时刻)。 */
const rowKey = (t: ScanTrade): string =>
  t.order?.key ?? (t.txHash || `${t.wallet}-${t.ts}`);

/* ------------------------------------------------------------------ Row */

// One table row, memoized so the lazy age/stats batches (100 / 50 wallets per
// chunk) only re-render the rows whose wallet data actually arrived — without
// this every merged batch re-rendered ALL rows (~6000 on a low-floor scan).
type ScanRowProps = {
  t: ScanTrade;
  age: number | null | undefined;
  stats: WalletStatsLite | null | undefined;
  smart: SmartInfoLite | null | undefined;
  /** 这一批是按订单的:多出笔数、时长两列,多笔的合单能点开。 */
  byOrder: boolean;
  /** 这一行点开了没有(只有多笔的合单能点开)。 */
  open: boolean;
  onToggle: (key: string) => void;
};

/** 按订单时表多出三列(笔数、时长、相对大小),点开的那一行横跨全部列。 */
const ORDER_COLS = 12;

const ScanRow = memo(function ScanRow({
  t,
  age,
  stats,
  smart,
  byOrder,
  open,
  onToggle,
}: ScanRowProps) {
  // Prop `t` is the trade, so the translator gets aliased to `tr` here. The
  // memo doesn't block language switches: useLang reads context, and context
  // updates re-render memoized consumers regardless of props.
  const { t: tr } = useLang();
  const whale = t.usd >= 50000;
  const order = byOrder ? (t.order ?? null) : null;
  const fillsId = order ? `fills-${order.key}` : undefined;
  // 只有一笔的合单：笔数淡写、时长空着（「同一秒」读起来像好几笔），窄屏的卡片里这两格不出现
  // （col-desktop），和按成交时的那一行一样。多笔的合单没有一个交易哈希（每一笔的在展开里），
  // 卡片里也不留空着的 tx 那一格。
  const single = !order || order.fills <= 1;
  const orderCell = single ? "is-right col-desktop" : "is-right";
  // 同事件分组（S30）：组里第一张以外的几张缩进，市场名前写「↳ 同事件」。
  const mergedInto =
    order?.group && order.group !== order.key ? order.group : null;
  return (
    <>
      <tr className={mergedInto ? "scan-row--merged" : undefined}>
        <td data-label={tr("时间")}>{fmtClock(t.ts)}</td>
        {/* 市场名永不截断 —— 换行（.cell-wrap：line-height 1.35 +
          overflow-wrap:anywhere），顶对齐。这一格刻意不带 data-label：
          移动端堆叠卡靠「无 label 的格」把它铺满整行当卡头。 */}
        <td className="cell-wrap" style={{ maxWidth: 420 }}>
          {mergedInto ? (
            <span
              className="merge-mark"
              title={tr(
                "同一钱包 10 秒内在同一事件里买入，和上面那一张算一组（只是页面上缩进，推送是否合并看合单推送的开关）",
              )}
            >
              {tr("↳ 同事件")}{" "}
            </span>
          ) : null}
          {t.eventSlug ? (
            <a
              href={`https://polymarket.com/event/${t.eventSlug}`}
              target="_blank"
              rel="noreferrer"
            >
              {t.title}
            </a>
          ) : (
            t.title
          )}
          {/* Copy button lives on the (short, single-line) subtitle row so it
            can never orphan-wrap under a long title. It copies the MARKET slug
            (the per-market key gamma /markets?slug= takes) — not the event
            slug. */}
          <div
            className="kpi-sub"
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "var(--s-2)",
            }}
          >
            {/* 结果名走灰底名称标签（Etherscan name tag）—— 灰底不表示状态。
              .ds-tag 默认 nowrap + 22px 定高；结果名不许截断，所以给超长的
              那几个解开换行（短名视觉零变化：minHeight 仍是 22）。 */}
            {t.outcome ? (
              <span
                className="ds-tag"
                style={{
                  whiteSpace: "normal",
                  overflowWrap: "anywhere",
                  maxWidth: "100%",
                  height: "auto",
                  minHeight: "var(--h-tag)",
                  lineHeight: 1.35,
                }}
              >
                {t.outcome}
              </span>
            ) : null}
            {/* 「体育·NBA」的合成/去重仍归 catLabelFine 唯一属主；这里只把
              合成结果按「·」逐段过字典（段=类别词表单词，词表不含「·」，
              未知标签透传英文原文、缺译回退原样）。 */}
            {t.category ? (
              <span>
                {catLabelFine(t.category, t.subcategory)
                  .split("·")
                  .map((seg) => tr(seg))
                  .join("·")}
              </span>
            ) : null}
            {/* 体育相位紧跟分类:「体育·NBA」后面一枚「赛前 2.5 小时」。 */}
            <GamePhaseTag
              phase={t.gamePhase}
              startTs={t.gameStartTs}
              ts={t.ts}
            />
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              <MarketSlugActions
                slug={t.slug}
                eventSlug={t.eventSlug}
                conditionId={t.conditionId}
              />
            </span>
          </div>
        </td>
        <td data-label={tr("方向")}>
          <SideTag side={t.side} />
        </td>
        {/* 金额只在巨鲸单上带 🐳 —— 每行都挂一个 💰 等于没挂，emoji 要承担语义 */}
        <td className="is-right" data-label={tr("金额")}>
          {whale ? (
            <>
              <Icon s="🐳" />{" "}
            </>
          ) : null}
          ${fmtUsd(t.usd)}
        </td>
        <td className="is-right" data-label={tr("价格")}>
          {fmtPrice(t.price)}
        </td>
        {byOrder ? (
          <>
            <td className={orderCell} data-label={tr("笔数")}>
              {order && !single ? (
                <button
                  type="button"
                  className="order-toggle"
                  aria-expanded={open}
                  aria-controls={open ? fillsId : undefined}
                  title={open ? tr("收起每一笔") : tr("展开每一笔")}
                  onClick={() => onToggle(order.key)}
                >
                  {tr("{n} 笔", { n: order.fills })}
                  <span className="ds-btn__caret" aria-hidden />
                </button>
              ) : (
                <span className="muted">{tr("1 笔")}</span>
              )}
            </td>
            <td className={orderCell} data-label={tr("时长")}>
              {order && !single
                ? orderDurLabel(order.lastTs - order.firstTs, tr)
                : ""}
            </td>
            <td
              className={order?.relative ? "is-right" : "is-right col-desktop"}
              data-label={tr("相对大小")}
            >
              {order?.relative ? <RelativeSizeCell r={order.relative} /> : ""}
            </td>
          </>
        ) : null}
        <td data-label={tr("钱包")}>
          {/* No explicit title: WalletLink's default is this exact copy, already
            translated via the common dict shard. */}
          <WalletLink address={t.wallet ?? ""}>
            {shortWallet(t.wallet)}
          </WalletLink>
        </td>
        <td data-label={tr("地址年龄")}>
          <AgeBadge ageDays={age} />
        </td>
        <td data-label={tr("战绩")}>
          <WalletStatsBadge stats={stats} smart={smart} />
        </td>
        <td data-label="tx" className={t.txHash ? undefined : "col-desktop"}>
          {t.txHash ? (
            <a
              href={`https://polygonscan.com/tx/${t.txHash}`}
              target="_blank"
              rel="noreferrer"
            >
              ↗
            </a>
          ) : (
            ""
          )}
        </td>
      </tr>
      {order && open ? (
        <tr className="scan-order-fills">
          <td colSpan={ORDER_COLS}>
            {order.more === 0 ? <ExecStyleLine items={order.items} /> : null}
            <OrderFills
              id={fillsId}
              items={order.items}
              more={order.more}
              clock={fmtClock}
              price={fmtPrice}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
});

/**
 * 点开一行以后的执行方式（拆单聚合 S31）：按这里列出来的成交现算（这一页的合单是现切的，只看得到过
 * 门槛的吃单，没有挂单，所以不会判「挂单为主」）。没列全的不判。
 */
function ExecStyleLine({ items }: { items: { ts: number; usd: number }[] }) {
  const { t: tr } = useLang();
  const style = execStyle(items, null);
  if (style == null) return null;
  return (
    <div
      className="muted"
      style={{
        fontSize: "var(--t-sm)",
        marginBottom: "var(--s-2)",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "var(--s-2)",
      }}
    >
      <span>{tr("执行方式（按这里列出的成交）")}</span>
      <ExecStyleTag style={style} />
    </div>
  );
}

export default function Page() {
  const { t } = useLang();
  const [minUsd, setMinUsd] = useState<number>(DEFAULTS.minUsd);
  const [side, setSide] = useState<Side>(DEFAULTS.side);
  const [hours, setHours] = useState<Hours>(DEFAULTS.hours);
  const [data, setData] = useState<ScanResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [lastRefreshed, setLastRefreshed] = useState<string>("");
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  // Local text state for the custom amount input so typing intermediate values
  // (e.g. while clearing the field) doesn't immediately refetch with garbage.
  const [customText, setCustomText] = useState<string>("");
  // Sorting is purely client-side over the already-fetched rows.
  const [sortKey, setSortKey] = useState<SortKey>(DEFAULTS.sortKey);
  const [sortDir, setSortDir] = useState<SortDir>(DEFAULTS.sortDir);
  // Client-side insider-pattern filters. Insider-information money tends to buy
  // at FAVORABLE ODDS (a price band) using RELATIVELY NEW wallets, so these two
  // filters let the user isolate that pattern (e.g. price 0.5–0.9 AND age ≤ 7天).
  const [minPrice, setMinPrice] = useState<string>("");
  const [maxPrice, setMaxPrice] = useState<string>("");
  // null = 全部 (no age cap); otherwise keep only confirmed wallets with age ≤ N天.
  const [maxAgeDays, setMaxAgeDays] = useState<number | null>(null);
  // Flips true once the URL params have been read into state — the first fetch
  // and the URL write-back both wait for it.
  const [urlReady, setUrlReady] = useState<boolean>(false);
  // Render cap escape hatch ("显示其余 N 行"). Sticky once expanded so the 30s
  // auto-refresh doesn't collapse the table under the user.
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  // Market-category filter (client-side, over the server-enriched rows).
  // null = 全部; matches on the DISPLAY label so "其他" buckets all unknowns.
  const [category, setCategory] = useState<string | null>(null);
  // 「更多筛选」面板(价格区间 / 类型 / 地址年龄)展开与否。默认收起;收起
  // 时生效中的项以标签露出(见下方 filter-chips)。
  const [moreOpen, setMoreOpen] = useState<boolean>(false);
  // 按成交还是按订单(拆单聚合 S18):全站一份,地址栏的 view 优先,本机记着(和鲸鱼动态
  // 共用)。认领之前不拉、不回写地址栏。
  const {
    ready: viewReady,
    view: feedView,
    setView: setFeedView,
  } = useFeedView();
  // 点开了的合单(按合单的标识);刷新之后还开着。
  const [openOrders, setOpenOrders] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleOrder = useCallback((key: string) => {
    setOpenOrders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const activeReq = useRef<number>(0);

  // Hydrate filters from the URL once on mount (client-only, so SSR markup and
  // the first client render agree — no hydration mismatch). Absent or invalid
  // params keep the defaults; the write-back effect below then canonicalizes
  // the address bar.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const qMinUsd = parseNumParam(p.get("minUsd"), { min: 1, int: true });
    if (qMinUsd != null) setMinUsd(qMinUsd);
    const qSide = parseChoiceParam(p.get("side"), SIDES);
    if (qSide != null) setSide(qSide);
    const qHours = parseChoiceParam(p.get("hours"), HOURS_CHOICES);
    if (qHours != null) setHours(qHours);
    if (parseNumParam(p.get("minPrice"), { min: 0, max: 1 }) != null) {
      setMinPrice(p.get("minPrice") as string);
    }
    if (parseNumParam(p.get("maxPrice"), { min: 0, max: 1 }) != null) {
      setMaxPrice(p.get("maxPrice") as string);
    }
    const qMaxAge = parseNumParam(p.get("maxAgeDays"), { min: 0, int: true });
    if (qMaxAge != null) setMaxAgeDays(qMaxAge);
    const qSort = parseChoiceParam(p.get("sort"), SORT_KEYS);
    if (qSort != null) setSortKey(qSort);
    const qDir = parseChoiceParam(p.get("dir"), SORT_DIRS);
    if (qDir != null) setSortDir(qDir);
    setUrlReady(true);
  }, []);

  // Mirror the filter state back into the URL (replaceState → no history spam)
  // so a tuned view survives refresh and can be shared as a link.
  useEffect(() => {
    if (!urlReady || !viewReady) return;
    replaceUrlQuery(
      buildQueryString([
        ["minUsd", minUsd !== DEFAULTS.minUsd ? String(minUsd) : null],
        ["side", side !== DEFAULTS.side ? side : null],
        ["hours", hours !== DEFAULTS.hours ? String(hours) : null],
        ["minPrice", minPrice || null],
        ["maxPrice", maxPrice || null],
        ["maxAgeDays", maxAgeDays != null ? String(maxAgeDays) : null],
        ["sort", sortKey !== DEFAULTS.sortKey ? sortKey : null],
        ["dir", sortDir !== DEFAULTS.sortDir ? sortDir : null],
        viewEntry(feedView),
      ]),
    );
  }, [
    urlReady,
    viewReady,
    feedView,
    minUsd,
    side,
    hours,
    minPrice,
    maxPrice,
    maxAgeDays,
    sortKey,
    sortDir,
  ]);

  const load = useCallback(async () => {
    const reqId = ++activeReq.current;
    setLoading(true);
    // 拉取失败时,同一组服务端筛选下已经显示着的行留在页上、标成旧数据
    // (LoadError 写明是哪一刻的),不再被一张空表顶掉 —— 2026-10-30 之前
    // 开着自动刷新时一次失败就把 300 行换成「扫描失败: fetch failed」+
    // 「暂无成交」,读者分不清是没有成交还是没拉到。筛选变了就没有可留的
    // 旧数(那是另一组成交)。留着旧行时 rowCount > 0,一次性自动重试按
    // 原约定不触发(那是「后台刷新失败、表还在」的情形)。
    // 按订单的响应带 view: "order";按成交的不带。
    const wantView = feedView === "order" ? ("order" as const) : undefined;
    const failWith = (error: string) =>
      setData((prev) =>
        prev &&
        prev.trades.length > 0 &&
        prev.filters.minUsd === minUsd &&
        prev.filters.side === side &&
        prev.filters.hours === hours &&
        prev.view === wantView
          ? { ...prev, error }
          : {
              filters: { minUsd, side, hours },
              view: wantView,
              stats: {
                count: 0,
                totalUsd: 0,
                buyUsd: 0,
                sellUsd: 0,
                maxTrade: null,
              },
              truncated: false,
              trades: [],
              error,
            },
      );
    try {
      const qs = new URLSearchParams({
        minUsd: String(minUsd),
        side,
        hours: String(hours),
      });
      if (wantView) qs.set("view", wantView);
      // 按订单时顺带要相对大小(拆单聚合 S29);按成交时不带,响应和以前一样。
      if (wantView === "order") qs.set(RELATIVE_PARAM, "1");
      // 同事件分组（S30）：也只在按订单时要。
      if (wantView === "order") qs.set(MERGE_PARAM, "1");
      const res = await fetch(`/api/scan?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as ScanResponse;
      // Ignore stale responses from superseded filter changes.
      if (reqId !== activeReq.current) return;
      // /api/scan 失败时回 200 + 空表 + error 串(见 route.ts),与网络异常
      // 走同一条「留旧数」路径。
      if (json.error && json.trades.length === 0) {
        failWith(json.error);
        return;
      }
      setData(json);
      // 「更新时间」只记成功的那一次 —— 它是 LoadError「下方仍是 {time} 的
      // 数据」与刷新控件状态的依据,失败的那次不能把它刷新成「刚刚」。
      if (!json.error) {
        setLastRefreshed(
          new Date().toLocaleTimeString("zh-CN", { hour12: false }),
        );
      }
    } catch (e) {
      if (reqId !== activeReq.current) return;
      failWith(e instanceof Error ? e.message : String(e));
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [minUsd, side, hours, feedView]);

  // Refetch whenever a filter changes. The FIRST fetch waits for the URL
  // hydration above so a shared link never fires a throwaway default query.
  useEffect(() => {
    if (!urlReady || !viewReady) return;
    load();
  }, [urlReady, viewReady, load]);

  // Optional 30s auto-refresh.
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  // One-shot auto retry: a cold upstream cache 408s the deep pull (first load
  // AND filter switches — a new baseKey is a new cold query); our failed
  // attempts warm it, so a single delayed retry usually succeeds. While
  // pending, the error callout is swapped for a warm-up notice.
  const { retrying: autoRetrying, rearm: rearmAutoRetry } = useAutoRetryOnError(
    data,
    data?.trades.length ?? 0,
    load,
  );

  // wallet(lowercased) -> ageDays|null. Filled lazily after the table renders;
  // permanently cached server-side so repeat lookups are instant.
  const ages = useWalletAges((data?.trades ?? []).map((t) => t.wallet));

  // --- New-trade sound notification --------------------------------------
  // Ring when a same-filter refresh brings genuinely new trades (a change of the
  // server filters reseeds the baseline silently). See useNewRecordChime.
  const { soundOn, toggle } = useSoundToggle();
  // 按订单时一张合单只算一条:长大了不再响。换视图也是换了一个问法,不响。
  useNewRecordChime(
    data
      ? `${data.filters.minUsd}|${data.filters.side}|${data.filters.hours}|${data.view ?? "fill"}`
      : null,
    (data?.trades ?? []).map(rowKey),
    soundOn,
  );

  function applyCustom() {
    const n = Number(customText);
    if (Number.isFinite(n) && n > 0) {
      setMinUsd(Math.floor(n));
      setCustomText("");
    }
  }

  const sortedTrades = useMemo(() => {
    const arr = data?.trades ? [...data.trades] : [];
    arr.sort((a, b) => {
      const av = sortKey === "time" ? a.ts : a.usd;
      const bv = sortKey === "time" ? b.ts : b.usd;
      return sortDir === "asc" ? av - bv : bv - av;
    });
    return arr;
  }, [data, sortKey, sortDir]);

  // Apply the client-side insider-pattern filters (price band + young-wallet cap)
  // on top of the sorted rows. Blank/NaN bounds are ignored. The age filter HIDES
  // unknown-age and older rows, so the view converges to confirmed-young wallets
  // as `ages` lazily fills in.
  const displayedTrades = useMemo(() => {
    const min = parseFloat(minPrice);
    const max = parseFloat(maxPrice);
    const hasMin = Number.isFinite(min);
    const hasMax = Number.isFinite(max);
    return sortedTrades.filter((t) => {
      if (hasMin && t.price < min) return false;
      if (hasMax && t.price > max) return false;
      if (category != null && catLabel(t.category) !== category) return false;
      if (maxAgeDays != null) {
        const a = ages[t.wallet?.toLowerCase()];
        if (typeof a !== "number" || !Number.isFinite(a) || a > maxAgeDays) {
          return false;
        }
      }
      return true;
    });
  }, [sortedTrades, minPrice, maxPrice, category, maxAgeDays, ages]);

  // Category chips: the display labels present in the current pull, by row
  // count (max 8 shown) — the taxonomy on screen always matches the data.
  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data?.trades ?? []) {
      const label = catLabel(t.category);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label]) => label);
  }, [data]);

  // When the age filter is active, some rows that pass the price band may still
  // have unresolved age (showing "…"); the result keeps converging as ages load.
  const agesStillLoading = useMemo(() => {
    if (maxAgeDays == null) return false;
    const min = parseFloat(minPrice);
    const max = parseFloat(maxPrice);
    const hasMin = Number.isFinite(min);
    const hasMax = Number.isFinite(max);
    return sortedTrades.some((t) => {
      if (hasMin && t.price < min) return false;
      if (hasMax && t.price > max) return false;
      if (category != null && catLabel(t.category) !== category) return false;
      const w = t.wallet?.toLowerCase();
      return !w || !(w in ages);
    });
  }, [sortedTrades, minPrice, maxPrice, category, maxAgeDays, ages]);

  // Settled-market track record + smart-wallet flags, enriched lazily for the
  // rows that survive the client-side filters (the narrowed view fills first).
  const { stats: walletStats, smart } = useWalletIntel(
    displayedTrades.map((t) => t.wallet),
  );

  // Cap the DOM rows — sorting/filtering/stat cards above all keep operating
  // on the FULL displayedTrades set; only the rendered row count truncates.
  const { visible: visibleTrades, hiddenCount } = capRows(
    displayedTrades,
    showAllRows,
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  const sortArrow = (key: SortKey) =>
    sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : "";

  // 汇总行(表卡顶)—— 对表里这一批(displayedTrades)在客户端重算,
  // 不读服务端 stats:后者没过价格 / 类型 / 地址年龄三项客户端筛选,会与
  // 紧挨着的表不是同一批成交。理由详见 ./scanSummary。
  const summary = useMemo(
    () => summarizeTrades(displayedTrades),
    [displayedTrades],
  );
  const buyPct = summary.buyShare != null ? summary.buyShare * 100 : null;

  const moreActive = activeMoreFilters({
    minPrice,
    maxPrice,
    category,
    maxAgeDays,
  });
  function clearMoreFilters() {
    setMinPrice("");
    setMaxPrice("");
    setCategory(null);
    setMaxAgeDays(null);
  }
  // 收起时露在外面的标签:说出这一项筛的是什么,× 单独移除。
  const moreChips: { key: string; label: string; clear: () => void }[] = [];
  for (const k of moreActive) {
    if (k === "price") {
      moreChips.push({
        key: k,
        label: t("价格 {range}", {
          range: `${minPrice || "0"}–${maxPrice || "1"}`,
        }),
        clear: () => {
          setMinPrice("");
          setMaxPrice("");
        },
      });
    } else if (k === "category" && category != null) {
      moreChips.push({
        key: k,
        label: t("类型 {c}", { c: t(category) }),
        clear: () => setCategory(null),
      });
    } else if (k === "age" && maxAgeDays != null) {
      moreChips.push({
        key: k,
        label: t("地址年龄 ≤{n} 天", { n: maxAgeDays }),
        clear: () => setMaxAgeDays(null),
      });
    }
  }

  // 自动重试排队中时,错误由「预热中」空态接管,不算失败。
  const failed = Boolean(data?.error) && !autoRetrying;
  function refresh() {
    // Manual refresh = a fresh user-triggered pull: re-arm the one-shot
    // auto-retry budget before firing.
    rearmAutoRetry();
    load();
  }

  const view = tableViewState(data != null, data?.trades.length ?? 0, loading);
  // 表照着手上这一批画:换了视图、新的一批还没回来时,表和图一起停在上一批的样子。
  const byOrder = data?.view === "order";
  const rule = byOrder ? (data?.orderRule ?? null) : null;

  return (
    <main className="ds-main">
      <PageHead
        title={t("大单流")}
        aside={
          <CaveatChip label={t("实时扫描 · 不落库")}>
            <ul>
              <li>
                {t(
                  "每次刷新都直接向 Polymarket 公开接口深拉所选时间窗内的成交；本站不落库，关掉页面不留历史。",
                )}
              </li>
              <li>{t("时间列按你的浏览器本地时区显示。")}</li>
              <li>
                {t(
                  "表卡顶上的汇总行只算表里这一批成交：被价格 / 类型 / 地址年龄筛掉的不计入。",
                )}
              </li>
              <li>
                {t(
                  "按订单时一行是一张合单：同一钱包、同一结果、同一方向的连续成交，在服务端现切，不落库。合计只算扫描底线以上的成交，最小金额比的是合计。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={t("逐笔筛出 Polymarket 的大额成交，每行可点进钱包档案。")}
        actions={
          <>
            <SoundToggle on={soundOn} onToggle={toggle} />
            <RefreshControl
              updatedAt={lastRefreshed || null}
              loading={loading}
              failed={failed}
              auto={autoRefresh}
              onAutoChange={setAutoRefresh}
              intervalLabel={t("每 30 秒自动刷新")}
              onRefresh={refresh}
            />
          </>
        }
      />

      {/* 筛选 —— 常用三项(金额 / 方向 / 时间)一行;价格区间 / 类型 / 地址
          年龄收进「更多筛选」(2026-10-30 UI 评审:原来 6 组 20 多个选项同时
          摊开,一个决策点摆这么多超出工作记忆)。收起时生效中的项以标签露在
          外面,可单个移除或全部清除 —— 不让读者对着一张被悄悄筛过的表找原因。
          筛选条不装卡:它是主表卡的参数,不是并列的内容块。 */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--s-3)",
          marginBottom: "var(--s-4)",
        }}
      >
        {/* 每个「小标 + 控件」包成一组整体折行:窄屏上小标不会孤零零挂在
            上一行行尾、控件掉到下一行(390px 实测)。 */}
        <div
          className="filter-bar filter-bar--groups"
          style={{ marginBottom: 0 }}
        >
          <div className="filter-row">
            <span className="filter-row__label">{t("金额")}</span>
            <Segmented<number>
              ariaLabel={t("最低金额")}
              value={minUsd}
              onChange={setMinUsd}
              options={AMOUNT_PRESETS.map((p) => ({
                label: `$${fmtUsd(p)}`,
                value: p,
              }))}
            />
            <input
              type="number"
              min={0}
              placeholder={t("自定义 USD")}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              onBlur={applyCustom}
              onKeyDown={(e) => {
                if (e.key === "Enter") applyCustom();
              }}
              className="ds-input"
              style={{ width: 130 }}
            />
            {/* 自定义金额时分段控件没有选中项,这句是唯一说出当前门槛的地方;
              预设档已在分段控件上高亮,不再重复。 */}
            {!AMOUNT_PRESETS.includes(minUsd) ? (
              <span className="ds-hint">
                {t("当前 ≥")} ${fmtUsd(minUsd)}
              </span>
            ) : null}
          </div>
          <div className="filter-row">
            <span className="filter-row__label">{t("方向")}</span>
            <Segmented<Side>
              ariaLabel={t("方向")}
              value={side}
              onChange={setSide}
              options={[
                { label: t("全部"), value: "ALL" },
                { label: t("买入 BUY"), value: "BUY" },
                { label: t("卖出 SELL"), value: "SELL" },
              ]}
            />
          </div>
          <div className="filter-row">
            <span className="filter-row__label">{t("时间")}</span>
            <Segmented<Hours>
              ariaLabel={t("时间窗")}
              value={hours}
              onChange={setHours}
              options={([1, 6, 24] as Hours[]).map((h) => ({
                label: `${h}h`,
                value: h,
              }))}
            />
          </div>
          {/* 按订单(拆单聚合 S18):一行一张合单。和首页鲸鱼动态共用一份选择。 */}
          <div className="filter-row">
            <span className="filter-row__label">{t("视图")}</span>
            <Segmented<FeedView>
              ariaLabel={t("按成交还是按订单")}
              value={feedView}
              onChange={setFeedView}
              options={feedViewOptions(t)}
            />
          </div>
          <button
            type="button"
            className={
              moreActive.length > 0 ? "ds-btn ds-btn--active" : "ds-btn"
            }
            aria-expanded={moreOpen}
            aria-controls="scan-more-filters"
            onClick={() => setMoreOpen((v) => !v)}
            style={{ marginLeft: "auto" }}
          >
            {moreActive.length > 0
              ? t("更多筛选 · {n}", { n: moreActive.length })
              : t("更多筛选")}
            <span className="ds-btn__caret" aria-hidden />
          </button>
        </div>

        {moreOpen ? (
          <div id="scan-more-filters" className="filter-more">
            {/* Price (odds) band — insider money tends to buy at favorable odds. */}
            <div className="filter-row">
              <span className="filter-row__label">{t("价格")}</span>
              {/* 单位口径（赔率 0–1，不是 ¢）收进两个输入框的 title —— 占位符
                  已经写着 0 / 1，行内再挂一条 hint 是同一句话说两遍。 */}
              <input
                type="number"
                step={0.01}
                min={0}
                max={1}
                placeholder="0"
                title={t("赔率 0–1")}
                value={minPrice}
                onChange={(e) => setMinPrice(e.target.value)}
                className="ds-input"
                style={{ width: 70 }}
              />
              <span className="ds-hint">–</span>
              <input
                type="number"
                step={0.01}
                min={0}
                max={1}
                placeholder="1"
                title={t("赔率 0–1")}
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                className="ds-input"
                style={{ width: 70 }}
              />
              {minPrice || maxPrice ? (
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  onClick={() => {
                    setMinPrice("");
                    setMaxPrice("");
                  }}
                >
                  {t("清除")}
                </button>
              ) : null}
            </div>

            {/* Market category — from the event's gamma tags, server-enriched. */}
            <div className="filter-row">
              <span className="filter-row__label">{t("类型")}</span>
              <Segmented<string>
                ariaLabel={t("市场类型")}
                className="ds-segmented--wrap"
                value={category ?? "__ALL__"}
                onChange={(v) => setCategory(v === "__ALL__" ? null : v)}
                options={[
                  { label: t("全部"), value: "__ALL__" },
                  // 筛选比较（catLabel(t.category) !== category）用原中文标签作
                  // value；只有展示 label 过字典 —— 逻辑零变化。
                  ...categoryOptions.map((c) => ({ label: t(c), value: c })),
                ]}
              />
            </div>

            {/* Address age — insider money tends to use relatively new wallets. */}
            <div className="filter-row">
              <span className="filter-row__label">{t("地址年龄")}</span>
              <Segmented<number>
                ariaLabel={t("地址年龄")}
                value={maxAgeDays ?? AGE_ALL}
                onChange={(v) => setMaxAgeDays(v === AGE_ALL ? null : v)}
                options={[
                  { label: t("全部"), value: AGE_ALL },
                  { label: t("≤1天"), value: 1 },
                  { label: t("≤7天"), value: 7 },
                  { label: t("≤30天"), value: 30 },
                ]}
              />
              <span className="ds-hint">≤</span>
              <input
                type="number"
                min={0}
                placeholder="__"
                value={
                  maxAgeDays != null && ![1, 7, 30].includes(maxAgeDays)
                    ? String(maxAgeDays)
                    : ""
                }
                onChange={(e) => {
                  const v = e.target.value.trim();
                  if (v === "") {
                    setMaxAgeDays(null);
                    return;
                  }
                  const n = Number(v);
                  setMaxAgeDays(Number.isFinite(n) && n >= 0 ? n : null);
                }}
                className="ds-input"
                style={{ width: 56 }}
              />
              <span className="ds-hint">{t("天")}</span>
            </div>
            {moreActive.length > 0 ? (
              <div>
                <button
                  type="button"
                  className="filter-clear"
                  onClick={clearMoreFilters}
                >
                  {t("全部清除")}
                </button>
              </div>
            ) : null}
          </div>
        ) : moreChips.length > 0 ? (
          <div className="filter-chips">
            {moreChips.map((c) => (
              <span key={c.key} className="filter-chip">
                {c.label}
                <button
                  type="button"
                  className="filter-chip__x"
                  onClick={c.clear}
                  aria-label={t("移除筛选：{f}", { f: c.label })}
                  title={t("移除筛选：{f}", { f: c.label })}
                >
                  ×
                </button>
              </span>
            ))}
            <button
              type="button"
              className="filter-clear"
              onClick={clearMoreFilters}
            >
              {t("全部清除")}
            </button>
          </div>
        ) : null}
      </div>

      {/* 异常条 —— 贴在表的正上方,说的就是这张表。失败条在留着旧行时写明
          「下方仍是 HH:MM:SS 的数据」;自动重试排队中时由下方「预热中」接管。 */}
      {failed && data?.error ? (
        <div style={{ marginBottom: "var(--s-4)" }}>
          <LoadError
            error={data.error}
            staleAt={data.trades.length > 0 ? lastRefreshed || null : null}
            autoRetry={autoRefresh}
            onRetry={refresh}
          />
        </div>
      ) : null}

      {/* 回看深度用满是运行时的真异常(读数是下界),保留琥珀。 */}
      {data?.truncated ? (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-4)" }}
        >
          {t("成交太密集，API 回看深度已用满 —— 窗口尾部未全覆盖")}
        </div>
      ) : null}

      {/* 大单气泡带(V21)—— 表里这一批成交画成泡泡,跟着全部筛选走,只在下面画出表的时候
          画;更多筛选把这一批全筛掉时不画(表卡说是谁筛掉的)。轴用这一批自己的服务端筛选
          (data.filters):换了筛选、新的一批还没回来时,图和表一起停在上一批。 */}
      {!autoRetrying &&
      view === "rows" &&
      data &&
      displayedTrades.length > 0 ? (
        <TradeBubbles
          trades={displayedTrades}
          hours={data.filters.hours}
          minUsd={data.filters.minUsd}
          side={data.filters.side}
          sinceSec={data.sinceSec}
          coveredFrom={data.coveredFrom}
          truncated={data.truncated}
          smart={smart}
          byOrder={byOrder}
        />
      ) : null}

      {/* 主表卡 —— 卡内：汇总行 → 表头 → 行 → 说明条 */}
      {autoRetrying ? (
        // The pull failed on a cold upstream cache and a one-shot retry is
        // scheduled — show progress instead of an error + empty table.
        // 空态的第二行只留「下一步」，机制解释（为什么重试会成）删掉。
        <div className="ds-empty">
          <div>{t("上游缓存预热中，自动重试…")}</div>
          <div style={{ marginTop: "var(--s-2)" }}>
            {t("也可以直接点「刷新」。")}
          </div>
        </div>
      ) : view === "loading" ? (
        // First fetch, nothing to show yet — a deep 24h pull can take 5-15s
        // and a blank area reads as "the tool is broken".
        <div className="ds-empty">
          <div>
            {t("正在扫描 {hours}h 成交 —— 首次深拉约 5-15 秒…", {
              hours,
            })}
          </div>
          <div style={{ marginTop: "var(--s-2)" }}>
            {t("嫌慢就把时间窗切到 1h。")}
          </div>
        </div>
      ) : view === "empty" ? (
        // 拉取失败且没有旧行可留:上方失败条已经说了「这部分数据暂时没有
        // 显示」并给了重试 —— 这里再说「暂无成交」就是在撒谎(不是没有,
        // 是没拉到)。
        failed ? null : (
          <div className="ds-empty">
            <div>{t("该筛选条件下 {hours}h 内暂无成交", { hours })}</div>
            <div style={{ marginTop: "var(--s-2)" }}>
              {t(
                "试试降低金额门槛、拉长时间窗，或清掉价格 / 类型 / 地址年龄。",
              )}
            </div>
          </div>
        )
      ) : view === "rows" ? (
        <div className="ds-table-wrap">
          {/* 汇总行 —— 取代原来表格上方的四张 KPI 卡(2026-10-30 UI 评审)。
              贴在表卡顶上、对表里这一批重算:读者看到的数与紧挨着的表永远
              是同一批成交,不再需要「符合筛选 240 笔」那种副行来圆口径。 */}
          <div className="scan-summary">
            <span className="scan-summary__item">
              <span className="scan-summary__k">
                {byOrder ? t("合单数") : t("笔数")}
              </span>
              <span className="scan-summary__v">{fmtUsd(summary.count)}</span>
              {hiddenCount > 0 ? (
                <span className="muted">
                  {t("（显示前 {n} 条）", { n: fmtUsd(visibleTrades.length) })}
                </span>
              ) : null}
            </span>
            <span className="scan-summary__item">
              <span className="scan-summary__k">{t("总额")}</span>
              <span
                className="scan-summary__v"
                style={{ color: "var(--ww-link)" }}
              >
                ${fmtUsd(summary.totalUsd)}
              </span>
            </span>
            <span className="scan-summary__item">
              <span className="scan-summary__k">{t("买 / 卖")}</span>
              <span className="scan-summary__v up">
                ${fmtUsd(summary.buyUsd)}
              </span>
              <span className="muted">/</span>
              <span className="scan-summary__v down">
                ${fmtUsd(summary.sellUsd)}
              </span>
              {/* 比例条 6px / 圆角 99 —— 买绿卖红是真正的方向语义。
                  买卖都为 0 时不画:那是「判不了」,不是一半一半。 */}
              {buyPct != null ? (
                <>
                  <span className="split-bar scan-summary__bar" aria-hidden>
                    <span
                      style={{
                        flex: `0 0 ${buyPct}%`,
                        background: "var(--ww-up)",
                      }}
                    />
                    <span
                      style={{
                        flex: `0 0 ${100 - buyPct}%`,
                        background: "var(--ww-down)",
                      }}
                    />
                  </span>
                  <span className="muted">
                    {t("买方占 {pct}%", { pct: buyPct.toFixed(1) })}
                  </span>
                </>
              ) : null}
            </span>
            {summary.maxTrade ? (
              <span className="scan-summary__item scan-summary__item--grow">
                <span className="scan-summary__k">
                  {byOrder ? t("最大合单") : t("最大单")}
                </span>
                <span className="scan-summary__v">
                  ${fmtUsd(summary.maxTrade.usd)}
                </span>
                {/* 市场名永不截断 —— 换行，不做省略号 */}
                <span className="scan-summary__name">
                  {summary.maxTrade.eventSlug ? (
                    <a
                      href={`https://polymarket.com/event/${summary.maxTrade.eventSlug}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {summary.maxTrade.title}
                    </a>
                  ) : (
                    summary.maxTrade.title
                  )}
                </span>
              </span>
            ) : null}
            {agesStillLoading ? (
              <span className="muted">{t("地址年龄加载中，结果会补全")}</span>
            ) : null}
            {/* 按订单的口径写在表头:怎么归并(间隔读配置)、合计算到哪个底线。 */}
            {byOrder ? (
              <span className="scan-summary__note">
                {rule ? orderRuleLabel(rule.gapSec, t) : null}
                {rule && data?.floorUsd != null ? " · " : null}
                {data?.floorUsd != null
                  ? orderFloorLabel(data.floorUsd, t)
                  : null}
              </span>
            ) : null}
          </div>
          {displayedTrades.length === 0 ? (
            // 拉到了成交,但「更多筛选」把它们全筛掉了 —— 说清是谁筛掉的,
            // 给一键清除;不画一张只有表头的空表。
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              <div>
                {byOrder
                  ? t("价格 / 类型 / 地址年龄筛选把这 {n} 张合单都筛掉了", {
                      n: fmtUsd(data?.trades.length ?? 0),
                    })
                  : t("价格 / 类型 / 地址年龄筛选把这 {n} 笔都筛掉了", {
                      n: fmtUsd(data?.trades.length ?? 0),
                    })}
              </div>
              <div style={{ marginTop: "var(--s-2)" }}>
                <button
                  type="button"
                  className="filter-clear"
                  onClick={clearMoreFilters}
                >
                  {t("全部清除")}
                </button>
              </div>
            </div>
          ) : (
            <table className="ds-table">
              <thead>
                <tr>
                  <th
                    className="is-sortable"
                    onClick={() => toggleSort("time")}
                    title={t("点击按时间排序")}
                  >
                    {t("时间")}
                    {sortArrow("time")}
                  </th>
                  <th>{t("市场 / 结果")}</th>
                  {/* 有口径的列头把口径写在 title 里（与下方「战绩」同一做法） */}
                  <th
                    title={t(
                      "该笔成交的方向：BUY = 买入该结果的份额，SELL = 卖出该结果的份额",
                    )}
                  >
                    {t("方向")}
                  </th>
                  <th
                    className="is-sortable is-right"
                    onClick={() => toggleSort("amount")}
                    title={
                      byOrder
                        ? t("合单的合计，点击按合计排序")
                        : t("点击按金额排序")
                    }
                  >
                    {t("金额")}
                    {sortArrow("amount")}
                  </th>
                  <th
                    className="is-right"
                    title={byOrder ? t("金额加权的均价") : undefined}
                  >
                    {t("价格")}
                  </th>
                  {byOrder ? (
                    <>
                      <th
                        className="is-right"
                        title={t("这张合单有几笔成交；多笔的点开看每一笔")}
                      >
                        {t("笔数")}
                      </th>
                      <th className="is-right" title={t("从首笔到末笔")}>
                        {t("时长")}
                      </th>
                      <th
                        className="is-right"
                        title={t(
                          "这张合单是这个钱包近 90 天合单金额中位数的几倍；占这个市场 24 小时成交量的多少。只显示，不进推送和评分。",
                        )}
                      >
                        {t("相对大小")}
                      </th>
                    </>
                  ) : null}
                  <th>{t("钱包")}</th>
                  <th>{t("地址年龄")}</th>
                  <th
                    title={t(
                      "已结算市场胜率 · 已实现盈亏（🏆 = 聪明钱白名单）",
                    )}
                  >
                    {t("战绩")}
                  </th>
                  <th>tx</th>
                </tr>
              </thead>
              <tbody>
                {visibleTrades.map((t, i) => (
                  <ScanRow
                    key={t.order ? t.order.key : `${t.txHash}-${t.wallet}-${i}`}
                    t={t}
                    age={ages[t.wallet?.toLowerCase()]}
                    stats={walletStats[t.wallet?.toLowerCase()]}
                    smart={smart[t.wallet?.toLowerCase()]}
                    byOrder={byOrder}
                    open={t.order != null && openOrders.has(t.order.key)}
                    onToggle={toggleOrder}
                  />
                ))}
              </tbody>
            </table>
          )}
          {hiddenCount > 0 ? (
            <div
              className="note-strip"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "var(--s-3)",
                flexWrap: "wrap",
              }}
            >
              <button
                className="ds-btn ds-btn--sm"
                onClick={() => setShowAllRows(true)}
              >
                {t("显示其余 {n} 行", { n: fmtUsd(hiddenCount) })}
              </button>
              <span>
                {byOrder
                  ? t("汇总行已包含全部 {n} 张合单", {
                      n: fmtUsd(displayedTrades.length),
                    })
                  : t("汇总行已包含全部 {n} 笔", {
                      n: fmtUsd(displayedTrades.length),
                    })}
              </span>
            </div>
          ) : null}
          {/* 降级态图例 —— 「—」是「判不了」，不是零（readme §1.2 要求这条
              留在表下）。两种降级态用最短句式列全，不写成段落。灰底:它是
              读表的图例,不是异常;琥珀留给回看深度用满那种真异常。 */}
          <div className="note-strip">
            {t(
              "「…」= 后台补齐中 · 「—」= 判不了，不是零：战绩的「—」是无已结算市场，不是 0 胜率",
            )}
          </div>
        </div>
      ) : (
        // view === "idle" —— 还没发出第一次请求（URL 参数尚未读入）。
        // 空态绝不返回 null：给内容，也给出路。
        <div className="ds-empty">
          <div>{t("正在准备扫描…")}</div>
          <div style={{ marginTop: "var(--s-2)" }}>
            {t("一直停着就点页头的「刷新」。")}
          </div>
        </div>
      )}
    </main>
  );
}
