import { guardExpensive } from "../../../lib/apiGuard";
import { quantizeFloor } from "../../../lib/scanFloor";
import { getEventCategories, type EventTaxonomy } from "../../../lib/gamma";
import { openDb } from "../../../lib/db";
import {
  RELATIVE_PARAM,
  relativeOn,
  relativeSizes,
  type RelativeSize,
} from "../../../lib/orders/relativeSize";
import {
  MERGE_PARAM,
  mergeOn,
  pageMergeKeys,
} from "../../../lib/orders/eventMerge";
import { FEED_VIEW_PARAM, parseViewParam } from "../../../lib/feedViewRules";
import type { GamePhaseFact } from "../../../lib/gamePhase";
import { readGamePhases } from "../../../lib/gamePhaseRead";
import {
  groupTrades,
  ORDER_ROW_FILLS,
  orderRuleOf,
  type OrderRule,
  type TradeOrder,
} from "../../../lib/orders/feedOrders";
import { getScanWindow, SCAN_SAFE_FLOOR } from "../../../lib/scanWindow";
import { notionalUsd } from "../../../lib/trades";
import type { Trade } from "../../../lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ScanTrade = {
  title: string;
  outcome: string;
  side: "BUY" | "SELL";
  usd: number;
  price: number;
  wallet: string;
  conditionId: string; // powers the 🎯 market-card jump
  eventSlug: string;
  // Market slug (e.g. strait-of-hormuz-…) — not rendered, powers copy-to-clipboard.
  slug: string;
  txHash: string;
  ts: number;
  // Market category from the event's gamma tags (null = unknown).
  category: string | null;
  // 二级分类(体育联盟/加密资产等,gamma tags 白名单派生;null = 无/未知)。
  subcategory: string | null;
  // 体育相位(U13):成交在开赛之前("pregame")还是之后("inplay");只有体育 /
  // 电竞、且本地缓存里有这个市场的开赛时刻才有值。只读本地缓存,不为它打 gamma。
  gamePhase: string | null;
  gameStartTs: number | null;
  // 按订单时才有(拆单聚合 S18):这张合单的标识、笔数、首末时刻和每一笔。这时 usd 是合计、
  // price 是均价、ts 是最后一笔的时刻;不止一笔时 txHash 是空串(每一笔的在 items 里)。
  order?: ScanOrder;
};

type ScanOrder = {
  key: string;
  fills: number;
  firstTs: number;
  lastTs: number;
  items: { ts: number; usd: number; price: number; txHash: string }[];
  more: number;
  // 带 relative=1 时才有(拆单聚合 S29):相对钱包、相对市场两个倍数。读不动库时没有。
  relative?: RelativeSize;
  // 带 merge=1 时才有(拆单聚合 S30):同一钱包 10 秒内在同一事件里买入、能合的几张合单共用的组键
  // (组里首笔最早那一张的 key);自己一组的没有这一项。只是页面上缩进成一组。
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
  // 这一批的窗口(秒):起点是读窗口那一刻往前 hours 小时(窗口缓存约 20 秒,所以是那一次
  // 读的时刻,不是这次请求的时刻);coveredFrom 是买卖两边都读全的起点,没截断时等于
  // sinceSec。大单气泡带(V21)的横轴和「没读全」那一段按它画。失败、限流时没有。
  sinceSec?: number;
  coveredFrom?: number;
  trades: ScanTrade[];
  // 按订单时才有:视图、合计算到的底线(只含这个数以上的成交)、现切用的间隔和最长时长。
  view?: "order";
  floorUsd?: number;
  orderRule?: OrderRule;
  error?: string;
};

const EMPTY_STATS: ScanStats = {
  count: 0,
  totalUsd: 0,
  buyUsd: 0,
  sellUsd: 0,
  maxTrade: null,
};

// The Data API's server-side `filterAmount` is FAST when dense (low threshold)
// but the origin times out (~5.75s → 408) on high thresholds because matching
// trades are sparse and it scans huge history to fill a page. So we ALWAYS fetch
// at a low, fast floor (SCAN_SAFE_FLOOR) and apply the user's (higher) amount +
// side filters in memory. The low-floor result is a superset of any higher
// threshold, so the filtered output is exact — and switching amount/side is
// instant (no refetch).
//
// The BASE fetch is cached in lib/scanWindow keyed by floor:hours (NOT by
// amount/side — those are applied here). ~20s TTL so rapid filter changes don't
// hammer the API; promise-cached, so a cold cache under concurrent requests
// collapses to ONE in-flight deep fetch. The event page (/api/event) reads the
// same window, so the two never pull it twice.
//
// 按订单(view=order,拆单聚合 S18):同一个底线窗口,先按方向筛,再用 sessionize() 在
// 服务端现切(同一钱包、同一结果、同一方向,间隔和最长时长读合单引擎的配置),不落库。合计
// 只算底线以上的成交(floorUsd),最小金额比的是合计。不带 view 时响应和加这个参数之前逐字节
// 相同;认不出来答 400。

const ALLOWED_HOURS = new Set([1, 6, 24]);

function clampHours(raw: string | null): number {
  const n = Number(raw);
  return ALLOWED_HOURS.has(n) ? n : 24;
}

function parseSide(raw: string | null): "BUY" | "SELL" | "ALL" {
  return raw === "BUY" || raw === "SELL" ? raw : "ALL";
}

function parseMinUsd(raw: string | null): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 10_000;
}

function toScanTrade(
  t: Trade,
  categories: Record<string, EventTaxonomy>,
  phase: GamePhaseFact | null,
): ScanTrade {
  return {
    title: t.title,
    outcome: t.outcome,
    side: t.side,
    usd: notionalUsd(t),
    price: t.price,
    wallet: t.proxyWallet,
    conditionId: t.conditionId,
    eventSlug: t.eventSlug,
    slug: t.slug,
    txHash: t.transactionHash,
    ts: t.timestamp,
    category: categories[t.eventSlug]?.category ?? null,
    subcategory: categories[t.eventSlug]?.subcategory ?? null,
    gamePhase: phase?.phase ?? null,
    gameStartTs: phase?.startTs ?? null,
  };
}

/** 一张现切的合单摆成一行:身份取最后一笔,金额是合计,价格是均价。 */
function toScanOrder(
  o: TradeOrder,
  categories: Record<string, EventTaxonomy>,
  phase: GamePhaseFact | null,
): ScanTrade {
  const last = o.fills[o.fills.length - 1];
  const items = o.fills.slice(0, ORDER_ROW_FILLS).map((f) => ({
    ts: f.timestamp,
    usd: notionalUsd(f),
    price: f.price,
    txHash: f.transactionHash,
  }));
  return {
    ...toScanTrade(last, categories, phase),
    usd: o.usd,
    price: o.shares > 0 ? o.usd / o.shares : last.price,
    txHash: o.fills.length === 1 ? last.transactionHash : "",
    ts: o.lastTs,
    order: {
      key: o.key,
      fills: o.fills.length,
      firstTs: o.firstTs,
      lastTs: o.lastTs,
      items,
      more: o.fills.length - items.length,
    },
  };
}

/** 相对大小(S29):页面上现切的合单没有合单号,「不含这张」按同市场、时间重叠去掉引擎合单。 */
function attachRelative(
  db: ReturnType<typeof openDb>,
  orders: TradeOrder[],
  rows: ScanTrade[],
): void {
  let sizes: RelativeSize[];
  try {
    sizes = relativeSizes(
      db,
      orders.map((o) => {
        const last = o.fills[o.fills.length - 1];
        return {
          wallet: last.proxyWallet,
          conditionId: last.conditionId,
          usd: o.usd,
          firstTs: o.firstTs,
          lastTs: o.lastTs,
        };
      }),
      Math.floor(Date.now() / 1000),
    );
  } catch (error) {
    console.error(
      "[/api/scan] relative sizes failed:",
      error instanceof Error ? error.message : String(error),
    );
    return;
  }
  rows.forEach((r, i) => {
    if (r.order) r.order.relative = sizes[i];
  });
}

/** 同事件分组(S30):只是页面上缩进,读不动库就不分。 */
function attachGroups(db: ReturnType<typeof openDb>, rows: ScanTrade[]): void {
  try {
    const keys = pageMergeKeys(
      db,
      rows.map((r) => ({
        key: r.order?.key ?? "",
        wallet: r.wallet,
        eventSlug: r.eventSlug,
        side: r.side,
        firstTs: r.order?.firstTs ?? r.ts,
        conditionId: r.conditionId,
      })),
    );
    rows.forEach((r, i) => {
      if (r.order && keys[i] != null) r.order.group = keys[i]!;
    });
  } catch (error) {
    console.error(
      "[/api/scan] merge groups failed:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

function computeStats(trades: ScanTrade[]): ScanStats {
  let totalUsd = 0;
  let buyUsd = 0;
  let sellUsd = 0;
  let maxTrade: ScanTrade | null = null;
  for (const t of trades) {
    totalUsd += t.usd;
    if (t.side === "BUY") buyUsd += t.usd;
    else sellUsd += t.usd;
    if (!maxTrade || t.usd > maxTrade.usd) maxTrade = t;
  }
  return { count: trades.length, totalUsd, buyUsd, sellUsd, maxTrade };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const minUsd = parseMinUsd(url.searchParams.get("minUsd"));
  const side = parseSide(url.searchParams.get("side"));
  const hours = clampHours(url.searchParams.get("hours"));
  const filters = { minUsd, side, hours };
  const view = parseViewParam(url.searchParams.get(FEED_VIEW_PARAM));
  if (view == null) {
    return Response.json({ error: "bad view" }, { status: 400 });
  }
  const byOrder = view === "order";
  const relative = byOrder && relativeOn(url.searchParams.get(RELATIVE_PARAM));
  const merge = byOrder && mergeOn(url.searchParams.get(MERGE_PARAM));
  // 按订单时响应里多一个 view,失败、限流的也带上:页面据此认出是哪一个视图的结果。
  const viewMark = byOrder ? { view: "order" as const } : {};

  // Fetch at a fast floor; never ask the origin for a slow high-amount query.
  // Quantized so the cache-key space (and therefore the number of distinct
  // deep fetches a caller can provoke) is bounded to ladder × hours.
  const baseFloor = quantizeFloor(Math.min(minUsd, SCAN_SAFE_FLOOR));

  // A cache MISS here costs a two-sided multi-page sweep, so charge the
  // public-deployment budget. Cheap relative to the wallet routes (the key
  // space is small and warm keys are free), hence the roomier ceiling.
  const limited = guardExpensive(req, "scan", { perIp: 60, global: 300 }, {
    filters,
    stats: EMPTY_STATS,
    truncated: false,
    trades: [],
    ...viewMark,
  } satisfies Omit<ScanResponse, "error">);
  if (limited) return limited;

  try {
    const base = await getScanWindow(baseFloor, hours);

    // Category enrichment via event tags — permanently cached per slug, so
    // only first-seen events cost a gamma call. Failures degrade to null.
    // 体育相位(U13)只读本地 market_meta,与分类同一个连接、同一份分类;
    // 只给筛完剩下的行判。
    let filtered: ScanTrade[];
    // 按订单时多出来的三项;按成交时是空的,响应和加 view 之前逐字节相同。
    let orderMeta: Pick<ScanResponse, "view" | "floorUsd" | "orderRule"> = {};
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const categories = await getEventCategories(
        db,
        base.trades.map((t) => t.eventSlug),
      );
      if (byOrder) {
        const rule = orderRuleOf(db);
        const sided = base.trades.filter(
          (t) =>
            notionalUsd(t) >= baseFloor && (side === "ALL" || t.side === side),
        );
        const orders = groupTrades(sided, rule)
          .filter((o) => o.usd >= minUsd)
          .sort(
            (a, b) =>
              b.lastTs - a.lastTs || b.usd - a.usd || (a.key < b.key ? -1 : 1),
          );
        const phases = readGamePhases(
          db,
          orders.map((o) => {
            const last = o.fills[o.fills.length - 1];
            return {
              conditionId: last.conditionId,
              eventSlug: last.eventSlug,
              ts: o.lastTs,
            };
          }),
          { cats: categories },
        );
        filtered = orders.map((o, i) => toScanOrder(o, categories, phases[i]));
        if (relative) attachRelative(db, orders, filtered);
        if (merge) attachGroups(db, filtered);
        orderMeta = { view: "order", floorUsd: baseFloor, orderRule: rule };
      } else {
        const kept = base.trades.filter(
          (t) =>
            notionalUsd(t) >= minUsd && (side === "ALL" || t.side === side),
        );
        const phases = readGamePhases(
          db,
          kept.map((t) => ({
            conditionId: t.conditionId,
            eventSlug: t.eventSlug,
            ts: t.timestamp,
          })),
          { cats: categories },
        );
        filtered = kept.map((t, i) => toScanTrade(t, categories, phases[i]));
      }
    } finally {
      db.close();
    }

    const body: ScanResponse = {
      filters,
      stats: computeStats(filtered),
      truncated: base.truncated,
      sinceSec: base.sinceSec,
      coveredFrom: base.effectiveSinceSec,
      trades: filtered,
      ...orderMeta,
    };
    return Response.json(body);
  } catch (error) {
    // Never 500 the UI: degrade to empty stats plus an error string the page can show.
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/scan] live scan failed:", message);
    const body: ScanResponse = {
      filters,
      stats: EMPTY_STATS,
      truncated: false,
      trades: [],
      ...viewMark,
      error: message,
    };
    return Response.json(body);
  }
}
