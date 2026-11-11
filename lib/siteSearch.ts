import { ADMIT_EVIDENCE_WINDOW_SEC } from "./admission";
import type { PoolStatus } from "./bigWinners";
import type { DB } from "./db";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import {
  SEARCH_EVENT_HITS,
  SEARCH_HEX_PREFIX_MIN,
  SEARCH_MARKET_HITS,
  SEARCH_MIN_QUERY,
  SEARCH_WALLET_HITS,
  marketMatchesTokens,
  normalizeSearchQuery,
  searchTokens,
} from "./searchRules";

// 顶栏搜索的读取层(Coinglass 方向第二期,2026-11-10)。
//
// 按名字找市场和事件,按地址开头找钱包。全部读本地表,零上游:
//   - 市场、事件:行情快照最新一轮里的市场(market_latest,成交最大的 1,000 个)。不在这
//     一千个里的市场按名字找不到 —— 面板上直说,并且提示可以粘贴 Polymarket 的链接。
//   - 钱包:聪明钱池(smart_wallets)和 30 天内有证据的候选(wallet_candidates)。本站不存
//     钱包的名字,所以只能按地址开头找;完整的地址不用找,面板直接去钱包档案。
//
// 分两步:buildSearchIndex 把要找的东西读成一份索引(路由缓存半分钟),searchIndex 在索引
// 里找,是纯函数。访客每敲一个字只是在内存里过一遍一两千行,不碰数据库。
//
// 只是展示:不写任何表。

export interface SearchMarketHit {
  conditionId: string;
  title: string;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  /** 第一个结果的名字和价格(绝大多数是 Yes)。 */
  outcome0: string | null;
  price: number | null;
  vol24: number | null;
  /** 短周期盘(几分钟一轮的涨跌盘)。 */
  shortWindow: boolean;
}

export interface SearchEventHit {
  slug: string;
  title: string;
  category: string | null;
  subcategory: string | null;
  /** 表里属于这个事件的市场有几个。 */
  markets: number;
  /** 这几个市场的 24h 成交合计;一个都没有读数是 null。 */
  vol24: number | null;
}

export interface SearchWalletHit {
  address: string;
  status: Exclude<PoolStatus, "none">;
  /** 池内评分;候选没有。 */
  score: number | null;
}

export interface SiteSearch {
  /** 收拾过的搜索词。 */
  q: string;
  /** 行情快照是哪一刻的;null = 还没有快照。 */
  asOf: number | null;
  /** 在多少个市场里找的。 */
  scope: number;
  markets: SearchMarketHit[];
  /** 配得上的市场一共几个(markets 只给头几个)。 */
  marketsTotal: number;
  events: SearchEventHit[];
  wallets: SearchWalletHit[];
}

interface IndexedMarket extends SearchMarketHit {
  rank: number;
  /** 标题、事件标题、两个 slug,小写,换行隔开。 */
  hay: string;
  titleLower: string;
}

interface IndexedEvent extends SearchEventHit {
  hay: string;
  titleLower: string;
}

export interface SearchIndex {
  asOf: number | null;
  markets: IndexedMarket[];
  events: IndexedEvent[];
  /** 池内在前(按评分),候选在后。 */
  wallets: SearchWalletHit[];
}

const lower = (s: string | null): string => (s ?? "").toLowerCase();

// 价格留 4 位小数、成交额留到整数美元:面板上显示不到更细的,浮点尾数
// (0.36000000000000004 这种)不值得每敲一个字传一遍。
const round4 = (n: number | null): number | null =>
  n == null ? null : Math.round(n * 1e4) / 1e4;
const wholeUsd = (n: number | null): number | null =>
  n == null ? null : Math.round(n);

/** 把要找的东西读成一份索引。nowSec 由调用方给,便于测试。 */
export function buildSearchIndex(db: DB, nowSec: number): SearchIndex {
  const head = db
    .prepare("SELECT MAX(seen_at) AS at FROM market_latest")
    .get() as { at: number | null };
  const asOf = head.at ?? null;

  const rows =
    asOf == null
      ? []
      : (db
          .prepare(
            `SELECT condition_id, rank, slug, title, event_slug, event_title, category,
                    subcategory, outcome0, price, vol24, short_window
               FROM market_latest
              WHERE seen_at >= ?
              ORDER BY rank, condition_id`,
          )
          .all(asOf - LATEST_FRESH_SEC) as {
          condition_id: string;
          rank: number;
          slug: string | null;
          title: string | null;
          event_slug: string | null;
          event_title: string | null;
          category: string | null;
          subcategory: string | null;
          outcome0: string | null;
          price: number | null;
          vol24: number | null;
          short_window: number;
        }[]);

  const markets: IndexedMarket[] = rows.map((r) => {
    const title = r.title || r.slug || r.condition_id;
    return {
      conditionId: r.condition_id,
      title,
      eventSlug: r.event_slug || null,
      eventTitle: r.event_title || null,
      category: r.category || null,
      subcategory: r.subcategory || null,
      outcome0: r.outcome0 || null,
      price: round4(r.price),
      vol24: wholeUsd(r.vol24),
      shortWindow: r.short_window === 1,
      rank: r.rank,
      hay: [r.title, r.event_title, r.slug, r.event_slug]
        .filter(Boolean)
        .join("\n")
        .toLowerCase(),
      titleLower: title.toLowerCase(),
    };
  });

  // 事件:表里同一个事件的市场归到一起。短周期盘的事件几分钟换一个,不单列。
  const byEvent = new Map<string, IndexedEvent>();
  for (const m of markets) {
    if (!m.eventSlug || m.shortWindow) continue;
    const ev = byEvent.get(m.eventSlug);
    if (ev) {
      ev.markets += 1;
      if (m.vol24 != null) ev.vol24 = (ev.vol24 ?? 0) + m.vol24;
    } else {
      const title = m.eventTitle || m.eventSlug;
      byEvent.set(m.eventSlug, {
        slug: m.eventSlug,
        title,
        category: m.category,
        subcategory: m.subcategory,
        markets: 1,
        vol24: m.vol24,
        hay: `${lower(m.eventTitle)}\n${m.eventSlug.toLowerCase()}`,
        titleLower: title.toLowerCase(),
      });
    }
  }

  const pool = db
    .prepare(
      "SELECT address, is_whitelist, score FROM smart_wallets ORDER BY score DESC, address",
    )
    .all() as { address: string; is_whitelist: number; score: number | null }[];
  const wallets: SearchWalletHit[] = pool.map((p) => ({
    address: p.address.toLowerCase(),
    status: p.is_whitelist ? "whitelist" : "pool",
    score: p.score,
  }));
  const inPool = new Set(wallets.map((w) => w.address));
  const candidates = db
    .prepare(
      "SELECT DISTINCT address FROM wallet_candidates WHERE evidence_ts >= ? ORDER BY address",
    )
    .all(nowSec - ADMIT_EVIDENCE_WINDOW_SEC) as { address: string }[];
  for (const c of candidates) {
    const address = c.address.toLowerCase();
    if (inPool.has(address)) continue;
    wallets.push({ address, status: "candidate", score: null });
  }

  return { asOf, markets, events: [...byEvent.values()], wallets };
}

const volDesc = (a: number | null, b: number | null): number =>
  (b ?? -1) - (a ?? -1);

const publicMarket = (m: IndexedMarket): SearchMarketHit => ({
  conditionId: m.conditionId,
  title: m.title,
  eventSlug: m.eventSlug,
  eventTitle: m.eventTitle,
  category: m.category,
  subcategory: m.subcategory,
  outcome0: m.outcome0,
  price: m.price,
  vol24: m.vol24,
  shortWindow: m.shortWindow,
});

const publicEvent = (e: IndexedEvent): SearchEventHit => ({
  slug: e.slug,
  title: e.title,
  category: e.category,
  subcategory: e.subcategory,
  markets: e.markets,
  vol24: e.vol24,
});

/**
 * 在索引里找。每个词都要出现(在市场标题、事件标题或 slug 里),不分大小写;0x 开头的
 * 半截另外可以是 conditionId 的开头(marketMatchesTokens,全市场总表的搜索框也用它)。
 * 排在前面的:不是短周期盘的、标题里整句出现搜索词的、24h 成交大的。
 * 整个搜索词是一个 0x 开头的半截时,另外按地址的开头找钱包。
 */
export function searchIndex(index: SearchIndex, rawQuery: string): SiteSearch {
  const q = normalizeSearchQuery(rawQuery);
  const out: SiteSearch = {
    q,
    asOf: index.asOf,
    scope: index.markets.length,
    markets: [],
    marketsTotal: 0,
    events: [],
    wallets: [],
  };
  if (q.length < SEARCH_MIN_QUERY) return out;
  const tokens = searchTokens(q);
  if (tokens.length === 0) return out;
  const phrase = q.toLowerCase();
  const hexPrefix =
    /^0x[0-9a-f]+$/.test(phrase) && phrase.length >= 2 + SEARCH_HEX_PREFIX_MIN
      ? phrase
      : null;

  const matched = index.markets.filter((m) =>
    marketMatchesTokens(m.hay, m.conditionId, tokens),
  );
  matched.sort(
    (a, b) =>
      Number(a.shortWindow) - Number(b.shortWindow) ||
      Number(b.titleLower.includes(phrase)) -
        Number(a.titleLower.includes(phrase)) ||
      volDesc(a.vol24, b.vol24) ||
      a.rank - b.rank,
  );
  out.marketsTotal = matched.length;
  out.markets = matched.slice(0, SEARCH_MARKET_HITS).map(publicMarket);

  // 事件只在它自己的名字配得上、而且表里有它两个以上的市场时单列:只有一个市场的事件,
  // 上面那一行市场已经是它了。
  out.events = index.events
    .filter((e) => e.markets >= 2 && tokens.every((tok) => e.hay.includes(tok)))
    .sort(
      (a, b) =>
        Number(b.titleLower.includes(phrase)) -
          Number(a.titleLower.includes(phrase)) ||
        volDesc(a.vol24, b.vol24) ||
        a.slug.localeCompare(b.slug),
    )
    .slice(0, SEARCH_EVENT_HITS)
    .map(publicEvent);

  if (hexPrefix != null) {
    out.wallets = index.wallets
      .filter((w) => w.address.startsWith(hexPrefix))
      .slice(0, SEARCH_WALLET_HITS);
  }
  return out;
}
