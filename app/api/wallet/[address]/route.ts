import { openDb, type DB } from "../../../../lib/db";
import {
  ALERT_HITS_WINDOW_DAYS,
  parseAlertHit,
  queryAlertHitRows,
  type AlertHit,
} from "../../../../lib/alertHits";
import { getWalletAges } from "../../../../lib/walletAge";
import {
  getWalletStats,
  WALLET_PROFILE_LIMITS,
} from "../../../../lib/walletStats";
import { guardExpensive } from "../../../../lib/apiGuard";
import { subjectFor } from "../../../../lib/actorGuard";
import { createBoundedCache } from "../../../../lib/boundedCache";
import { fetchPusdBalance } from "../../../../lib/pusdBalance";
import { getSmartTags } from "../../../../lib/smartWallets";
import { getWalletTags } from "../../../../lib/walletTags";
import { walletPriceImpact } from "../../../../lib/priceImpact";
import {
  buildPoolStyles,
  similarWallets,
} from "../../../../lib/walletFingerprint";
import {
  getEventCategories,
  readEventCategories,
  type EventTaxonomy,
} from "../../../../lib/gamma";
import {
  analyzeTrades,
  fetchRecentTrades,
  type ActivityTrade,
  type WalletProfile,
} from "../../../../lib/walletProfile";
import {
  fetchCurrentHoldings,
  type HoldingsSummary,
} from "../../../../lib/holdings";
import {
  fetchPortfolioValue,
  type PortfolioValue,
} from "../../../../lib/portfolioValue";
import { loadWalletCombos } from "../../../../lib/walletCombos";
import { loadWalletTimeline } from "../../../../lib/walletTimeline";
import {
  RELATIVE_PARAM,
  relativeOn,
} from "../../../../lib/orders/relativeSize";
import { EXEC_PARAM, execOn } from "../../../../lib/orders/execStyle";
import {
  loadWalletOrders,
  withExecStyles,
  withRelativeSizes,
} from "../../../../lib/orders/walletOrders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

// The activity pull is 1-2 upstream requests; keep a short in-memory cache so
// tab refreshes / repeat visits don't refetch the same 2000 rows. (Bounding
// and eviction now live in lib/boundedCache.)
const PROFILE_TTL_MS = 10 * 60_000;

// Holdings get their OWN, much shorter TTL. They were previously bundled into
// the profile entry under one 10-minute TTL, which was backwards on both axes:
//   cost — the profile is a multi-page 2000-trade pull; holdings are ONE
//          /positions page for a typical wallet. Caching the cheap half for
//          ten minutes saves nothing.
//   volatility — holdings are the one number here that moves tick by tick.
//          Measured live 2026-08-21 on 0x6d20…a165 in an in-play Dota 2
//          market: 231,026 shares at 14:01 → 416,835 by 14:18. A ten-minute
//          snapshot of that reads as a data bug next to Polymarket's own page.
// 60s matches /api/positions so the market card and this dossier can no longer
// disagree about the same wallet.
const HOLDINGS_TTL_MS = 60_000;
const CACHE_MAX = 500;

const profileCache = createBoundedCache<{
  profile: WalletProfile;
  recent: ActivityTrade[];
}>(PROFILE_TTL_MS, CACHE_MAX);
const holdingsCache = createBoundedCache<HoldingsSummary>(
  HOLDINGS_TTL_MS,
  CACHE_MAX,
);
// 总资产(/v2/value,第二轮 U8)和持仓一样随价格走,同一个 60 秒。
const valueCache = createBoundedCache<PortfolioValue>(
  HOLDINGS_TTL_MS,
  CACHE_MAX,
);

const EMPTY_HOLDINGS: HoldingsSummary = {
  holdings: [],
  totalValue: 0,
  totalCashPnl: 0,
  count: 0,
  truncated: false,
};

async function loadProfile(address: string) {
  const hit = profileCache.get(address);
  if (hit) {
    console.log(`[/api/wallet] profile HIT ${address}`);
    return hit;
  }
  const trades = await fetchRecentTrades(address);
  const entry = { profile: analyzeTrades(trades), recent: trades.slice(0, 20) };
  profileCache.set(address, entry);
  console.log(
    `[/api/wallet] profile MISS ${address} — fetched ${trades.length} trades (ttl ${PROFILE_TTL_MS / 1000}s)`,
  );
  return entry;
}

async function loadHoldings(address: string): Promise<HoldingsSummary> {
  const hit = holdingsCache.get(address);
  if (hit) {
    console.log(`[/api/wallet] holdings HIT ${address}`);
    return hit;
  }
  try {
    const holdings = await fetchCurrentHoldings(address);
    holdingsCache.set(address, holdings);
    // 持仓陈旧度是这个页面唯一会被用户拿去和 Polymarket 逐字对账的东西 ——
    // 出问题时必须能从日志直接读出「这一次到底是缓存还是新拉的、拉到了多少」。
    console.log(
      `[/api/wallet] holdings MISS ${address} — ${holdings.count} live positions, ` +
        `$${Math.round(holdings.totalValue)} total (ttl ${HOLDINGS_TTL_MS / 1000}s)`,
    );
    return holdings;
  } catch (e) {
    // Degrade to an empty book so the rest of the dossier still renders — but
    // do NOT cache the failure, or one upstream blip would pin the wallet to
    // "no holdings" for the whole TTL. Same discipline as lib/promiseCache.
    console.warn("[/api/wallet] holdings fetch failed:", e);
    return EMPTY_HOLDINGS;
  }
}

// 总资产(/v2/value):持仓按市价 + 未结束的组合单按成本。拿不到就是 null,档案退回
// 只显示活仓市值;失败不缓存(与持仓同一条纪律)。
async function loadPortfolioValue(
  address: string,
): Promise<PortfolioValue | null> {
  const hit = valueCache.get(address);
  if (hit) return hit;
  try {
    const v = await fetchPortfolioValue(address);
    valueCache.set(address, v);
    return v;
  } catch (e) {
    console.warn("[/api/wallet] portfolio value fetch failed:", e);
    return null;
  }
}

// 这个钱包的组合单(组合单雷达收录的,lib/walletCombos)和池内持仓时间线
// (lib/walletTimeline):纯本地读,正常 / 降级两条路径都给;失败只降级 null。
function combosOf(db: DB, address: string) {
  try {
    return loadWalletCombos(db, address);
  } catch (e) {
    console.warn("[/api/wallet] walletCombos 读失败,降级 null:", e);
    return null;
  }
}

function timelineOf(db: DB, address: string) {
  try {
    return loadWalletTimeline(db, address, Math.floor(Date.now() / 1000));
  } catch (e) {
    console.warn("[/api/wallet] walletTimeline 读失败,降级 null:", e);
    return null;
  }
}

// 出手记录(拆单聚合 S20,lib/orders/walletOrders):合单引擎的跟进链,加上引擎没记过的
// 大额行现切的合单。同样纯本地读,两条路径都给;读失败只降级 null,页面其余部分照常。
// 带 relative=1 时(拆单聚合 S29)每一行多一个 relative:链按根合单号去掉整条链,现切的按同市场、
// 时间重叠去掉引擎合单。带 exec=1 时(S31)每一行多一个 exec(链的首发合单的执行方式),出手记录
// 多一个 exec(近 90 天四种的占比)。算不出来只是没有这一项,出手记录照常给;不带时响应逐字节不变。
type OrdersExtras = { relative: boolean; exec: boolean };
function ordersOf(db: DB, address: string, extras: OrdersExtras) {
  const nowSec = Math.floor(Date.now() / 1000);
  let orders: ReturnType<typeof loadWalletOrders>;
  try {
    orders = loadWalletOrders(db, address, nowSec);
  } catch (e) {
    console.warn("[/api/wallet] walletOrders 读失败,降级 null:", e);
    return null;
  }
  if (extras.relative) {
    try {
      orders = withRelativeSizes(db, address, orders, nowSec);
    } catch (e) {
      console.warn("[/api/wallet] 相对大小读失败,不带这一项:", e);
    }
  }
  if (extras.exec) {
    try {
      orders = withExecStyles(db, address, orders, nowSec);
    } catch (e) {
      console.warn("[/api/wallet] 执行方式读失败,不带这一项:", e);
    }
  }
  return orders;
}

// Category focus via EVENT TAGS over the top markets — the market-level
// category field is null for most modern markets. Shared by the live and the
// degraded path (they differ only in WHERE the taxonomy comes from: live may
// backfill upstream, degraded reads the local cache only).
function decorateWithTaxonomy(
  profile: WalletProfile,
  eventCats: Record<string, EventTaxonomy>,
) {
  const catUsd = new Map<string, number>();
  const topMarkets = profile.topMarkets.map((m) => {
    const tax = eventCats[m.eventSlug];
    const category = tax?.category ?? null;
    // 类别集中度聚合保持一级口径(评分/画像的既有键不动,见二级分类
    // 设计文档 §2 红线);市场行额外带上二级,展示层合成「体育·NBA」。
    const subcategory = tax?.subcategory ?? null;
    if (category) {
      catUsd.set(category, (catUsd.get(category) ?? 0) + m.buyUsd + m.sellUsd);
    }
    return { ...m, category, subcategory };
  });
  const catTotal = [...catUsd.values()].reduce((s, v) => s + v, 0);
  const categories = [...catUsd.entries()]
    .map(([category, usd]) => ({
      category,
      usd,
      share: catTotal > 0 ? usd / catTotal : 0,
    }))
    .sort((a, b) => b.usd - a.usd);
  return { topMarkets, categories };
}

/**
 * 降级档案:**零上游请求**,只回本地/内存缓存里现成的东西。
 *
 * 「被限流」和「上游故障」都不等于「无数据」—— alerts 台账、战绩/年龄的
 * SQLite 缓存、smart 标签、以及可能还温着的 profile/holdings 内存缓存,
 * 全都不花任何上游预算。此前这些跟着 429/error 一起消失,整页只剩一条
 * 红字;现在客户端拿到 degraded 响应先渲染本地档案,再倒计时重试实时层。
 *
 * 纪律:此函数内**严禁触发上游**(与 SEO 层同一条红线)。stats/age 用
 * 抛错 fetcher + 超长 TTL 实现「只读缓存、绝不回源」:命中(哪怕过期)
 * 即返回,miss 时 fetcher 立刻拒绝 → null 且不污染缓存(两个模块对失败
 * 的既有语义都是 uncached,见 lib/walletStats / lib/walletAge)。
 */
// 交易风格(2026-08-28 八件套):池表一趟扫,10 分钟进程缓存(池与告警窗
// 都是慢变量);池外钱包 null 整块省略。失败同样降级 null。
let poolStylesCache: {
  at: number;
  styles: ReturnType<typeof buildPoolStyles>;
} | null = null;
const POOL_STYLES_TTL_MS = 600_000;
function styleOf(db: DB, address: string) {
  try {
    const now = Date.now();
    if (!poolStylesCache || now - poolStylesCache.at > POOL_STYLES_TTL_MS) {
      poolStylesCache = { at: now, styles: buildPoolStyles(db) };
    }
    const styles = poolStylesCache.styles;
    const me = styles.get(address.toLowerCase());
    if (!me) return null;
    return {
      tags: me.tags,
      alerts: me.alerts,
      similar: similarWallets(styles, address, 3).map((s) => s.wallet),
    };
  } catch (e) {
    console.warn("[/api/wallet] poolStyles 现算失败,降级 null:", e);
    return null;
  }
}

// 价格影响持久性(2026-08-28 八件套):纯本地读,正常/降级两条路径都能算;
// 任何失败只降级 null(块整体省略),不拖垮档案。
function impactOf(db: DB, address: string) {
  try {
    return walletPriceImpact(db, address);
  } catch (e) {
    console.warn("[/api/wallet] priceImpact 现算失败,降级 null:", e);
    return null;
  }
}

async function localOnlyDossier(
  db: DB,
  address: string,
  degraded: "rate_limited" | "upstream_error",
  retryAfterSec: number,
  extras: OrdersExtras,
) {
  const localOnly = () =>
    Promise.reject(new Error("degraded dossier reads local cache only"));
  const [ages, stats] = await Promise.all([
    getWalletAges(db, [address], { fetcher: localOnly }),
    getWalletStats(db, [address], {
      ttlSec: Number.MAX_SAFE_INTEGER,
      fetcher: localOnly,
    }),
  ]);
  const firstTs = ages[address] ?? null;
  const smart = getSmartTags(db, [address])[address] ?? null;
  const tags = getWalletTags(db, address);
  const alertHits = queryAlertHitRows(db, address)
    .map(parseAlertHit)
    .filter((h): h is AlertHit => h !== null);

  // 内存缓存还温着就白拿(profile 10min / holdings 60s TTL 内),分类装饰
  // 走只读的 readEventCategories —— 缓存里没有的 slug 只是缺标签,不回源。
  const warm = profileCache.get(address) ?? null;
  const holdings = holdingsCache.get(address) ?? EMPTY_HOLDINGS;
  const decorated = warm
    ? decorateWithTaxonomy(
        warm.profile,
        readEventCategories(
          db,
          warm.profile.topMarkets.map((m) => m.eventSlug),
        ),
      )
    : null;

  console.log(
    `[/api/wallet] degraded(${degraded}) ${address} — local-only dossier ` +
      `(stats ${stats[address] ? "cached" : "none"}, profile ${warm ? "warm" : "none"}, ${alertHits.length} alert hits)`,
  );
  return Response.json({
    address,
    firstTs,
    ageDays: firstTs != null ? (Date.now() / 1000 - firstTs) / 86400 : null,
    stats: stats[address],
    smart,
    tags,
    // RPC 也是外部依赖,降级模式一并跳过(客户端本就把 null 显示成暂不可用)。
    pusdBalance: null,
    profile:
      warm && decorated
        ? { ...warm.profile, topMarkets: decorated.topMarkets }
        : null,
    holdings,
    portfolioValue: valueCache.get(address) ?? null,
    categories: decorated?.categories ?? [],
    alertHits,
    alertHitsWindowDays: ALERT_HITS_WINDOW_DAYS,
    impact: impactOf(db, address),
    style: styleOf(db, address),
    combos: combosOf(db, address),
    timeline: timelineOf(db, address),
    orders: ordersOf(db, address, extras),
    recent: warm?.recent ?? [],
    degraded,
    retryAfterSec,
  });
}

const WALLET_LIMITS = WALLET_PROFILE_LIMITS;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: raw } = await params;
  const address = String(raw ?? "").toLowerCase();
  if (!ADDRESS_RE.test(address)) {
    return Response.json({ error: "invalid address" }, { status: 400 });
  }
  // 出手记录的相对大小(拆单聚合 S29):只有 relative=1 才算,别的值和不带一样。
  // 执行方式(S31)同样只有 exec=1 才算。
  const sp = new URL(req.url).searchParams;
  const extras: OrdersExtras = {
    relative: relativeOn(sp.get(RELATIVE_PARAM)),
    exec: execOn(sp.get(EXEC_PARAM)),
  };
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    // Same getWalletStats fanout as POST /api/wallet-stats (plus activity
    // pages, holdings and an RPC call) and the same fanout GET
    // /api/selftest/[address] triggers, so all three share the
    // "wallet-profile" budget — otherwise enumerating public leaderboard
    // addresses through whichever of the three is least guarded would walk
    // straight around the others' ceiling. The bucket is keyed by identity
    // (subjectFor): signed-in callers get their own "user:<id>" bucket,
    // anonymous callers share "ip:<ip>". Cost 3: a cold profile is worth
    // several batch wallets.
    const limited = guardExpensive(
      req,
      "wallet-profile",
      WALLET_LIMITS,
      { error: "rate limited" },
      undefined,
      subjectFor(req, db, WALLET_LIMITS),
    );
    if (limited) {
      // 限流 ≠ 无数据:计费照收(枚举者刷不动上游 —— 他们只能反复拿到
      // 本地缓存),但把本地能给的全给出去,客户端 60s 后自动重试实时层。
      // 窗口定长 1 分钟(lib/apiGuard),retryAfterSec 与之对齐。
      return await localOnlyDossier(db, address, "rate_limited", 60, extras);
    }
    try {
      // Still fetched concurrently, but each half now hits its OWN cache and
      // its own TTL — a warm profile no longer forces a stale holdings book.
      const [{ profile, recent }, holdings, portfolioValue] = await Promise.all(
        [
          loadProfile(address),
          loadHoldings(address),
          loadPortfolioValue(address),
        ],
      );

      // Age + settled record + live PUSD cash (all fetched concurrently; the
      // balance is a single RPC eth_call and degrades to null on failure).
      const [ages, stats, pusdBalance] = await Promise.all([
        getWalletAges(db, [address]),
        getWalletStats(db, [address]),
        fetchPusdBalance(address),
      ]);
      const firstTs = ages[address] ?? null;
      const smart = getSmartTags(db, [address])[address] ?? null;
      // Derived wallet tags (pool source / discovery-channel evidence / bot),
      // same model the /discovery funnel shows — lib/walletTags.
      const tags = getWalletTags(db, address);

      const eventCats = await getEventCategories(
        db,
        profile.topMarkets.map((m) => m.eventSlug),
      );
      const { topMarkets, categories } = decorateWithTaxonomy(
        profile,
        eventCats,
      );

      // This tool's own history with the wallet, bounded to the recent window
      // (see lib/alertHits for the LIKE-probe and lower-bound rationale).
      const alertHits = queryAlertHitRows(db, address)
        .map(parseAlertHit)
        .filter((h): h is AlertHit => h !== null);

      return Response.json({
        address,
        firstTs,
        ageDays: firstTs != null ? (Date.now() / 1000 - firstTs) / 86400 : null,
        stats: stats[address],
        smart,
        tags,
        pusdBalance,
        profile: { ...profile, topMarkets },
        holdings,
        portfolioValue,
        categories,
        alertHits,
        // Surfaced so the page can label the coverage window it's showing.
        alertHitsWindowDays: ALERT_HITS_WINDOW_DAYS,
        impact: impactOf(db, address),
        style: styleOf(db, address),
        combos: combosOf(db, address),
        timeline: timelineOf(db, address),
        orders: ordersOf(db, address, extras),
        recent,
      });
    } catch (e) {
      // 上游故障走与限流同一条降级路:本地档案 + 客户端稍后重试。
      // (此前这里直接回 {error},整页跟着变成一条红字。)
      console.error("[/api/wallet] live dossier failed, degrading:", e);
      return await localOnlyDossier(db, address, "upstream_error", 30, extras);
    }
  } catch (e) {
    // 连本地组装都失败(SQLite 故障等)才是真·错误,保留旧错误信封。
    console.error("[/api/wallet] dossier failed:", e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 200 },
    );
  } finally {
    db.close();
  }
}
