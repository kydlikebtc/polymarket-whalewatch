// 程序化 SEO / GEO 的数据层 —— 全部只读本地 SQLite。
//
// 红线(设计文档 §1):本模块与消费它的服务端组件/路由严禁触发上游请求。
// /api/wallet 每次 1-2+ 个上游调用,爬虫一天爬几千页会把 Polymarket API
// 打爆 —— SEO 层的一切数据都来自引擎已经落库的表(wallet_stats/
// smart_wallets/wallet_age/alerts/market_meta/token_map/consensus_state)。
//
// 质量门(设计文档 §D):本地查无数据的钱包/市场 hasData=false,消费方
// 据此 noindex;sitemap 只收有实质内容的页 —— 薄页交给索引只会拉低全站。
import { ALERT_MARKET_EXPR, ALERT_WALLET_EXPR, type DB } from "./db";
import { EN_PREFIX, langAlternates } from "./i18n/paths";
import { siteBaseFrom, siteHostFrom } from "./siteDefaults";
import { getWalletTags, type WalletTag } from "./walletTags";

const DAY_SEC = 86400;
const ALERT_WINDOW_SEC = 30 * DAY_SEC;
const SITEMAP_MARKET_WINDOW_SEC = 180 * DAY_SEC;
export const SITEMAP_WALLET_CAP = 1_000;
export const SITEMAP_MARKET_CAP = 1_500;
export const SITEMAP_EVENT_CAP = 300;
/** 近 180 天少于这么多条提醒的页面,写不出几行字。 */
export const SITEMAP_MIN_ALERTS = 3;
// 不在白名单的钱包,至少要有这么多已结算仓,胜率才说得出口。
export const SITEMAP_MIN_SETTLED = 20;

/** PUBLIC_URL 去尾斜杠,没配时是本机地址(lib/siteDefaults.ts) —— 与 lib/config 的 publicUrl 同语义。 */
export function siteBase(): string {
  return siteBaseFrom(process.env);
}

/** 站点主机名(带端口),分享图和 CSV 署名里用。 */
export function siteHost(): string {
  return siteHostFrom(process.env);
}

export function isValidWalletAddress(s: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(s);
}

export function isValidConditionId(s: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(s);
}

// ---------------------------------------------------------------------------
// 钱包摘要
// ---------------------------------------------------------------------------

export interface WalletSeoSummary {
  address: string; // 小写归一(canonical 用它收敛大小写重复收录)
  hasData: boolean;
  winRatePct: number | null;
  realizedPnlUsd: number | null;
  roiPct: number | null;
  settledCount: number | null;
  isWhitelist: boolean;
  score: number | null;
  source: string | null;
  firstSeenTs: number | null;
  alerts30d: number;
  tags: WalletTag[];
}

export function buildWalletSeoSummary(
  db: DB,
  address: string,
  nowSec: number,
): WalletSeoSummary {
  const addr = address.toLowerCase();
  const stats = db
    .prepare(
      "SELECT win_rate, realized_pnl, roi, settled_count FROM wallet_stats WHERE wallet = ?",
    )
    .get(addr) as
    | {
        win_rate: number | null;
        realized_pnl: number | null;
        roi: number | null;
        settled_count: number | null;
      }
    | undefined;
  const smart = db
    .prepare(
      "SELECT score, is_whitelist, source, win_rate, realized_pnl FROM smart_wallets WHERE address = ?",
    )
    .get(addr) as
    | {
        score: number | null;
        is_whitelist: number | null;
        source: string | null;
        win_rate: number | null;
        realized_pnl: number | null;
      }
    | undefined;
  const age = db
    .prepare("SELECT first_ts FROM wallet_age WHERE wallet = ?")
    .get(addr) as { first_ts: number | null } | undefined;
  // 按钱包走 idx_alerts_wallet(R15)。2026-12-24 之前扫近 30 天全部提醒。
  const alerts30d = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM alerts
          WHERE created_at >= ? AND type IN ('large','smart')
            AND ${ALERT_WALLET_EXPR} = ?`,
      )
      .get(nowSec - ALERT_WINDOW_SEC, addr) as { n: number }
  ).n;

  const winRate = stats?.win_rate ?? smart?.win_rate ?? null;
  const pnl = stats?.realized_pnl ?? smart?.realized_pnl ?? null;
  return {
    address: addr,
    hasData: !!stats || !!smart || !!age || alerts30d > 0,
    winRatePct: winRate != null ? winRate * 100 : null,
    realizedPnlUsd: pnl,
    roiPct: stats?.roi != null ? stats.roi * 100 : null,
    settledCount: stats?.settled_count ?? null,
    isWhitelist: (smart?.is_whitelist ?? 0) === 1,
    score: smart?.score ?? null,
    source: smart?.source ?? null,
    firstSeenTs: age?.first_ts ?? null,
    alerts30d,
    tags: getWalletTags(db, addr, nowSec),
  };
}

// ---------------------------------------------------------------------------
// 市场摘要
// ---------------------------------------------------------------------------

export interface MarketSeoSummary {
  conditionId: string;
  hasData: boolean;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  category: string | null;
  closed: boolean | null;
  endDate: string | null;
  outcomes: string[];
  outcomePrices: number[];
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  alerts30d: number;
  alertUsd30d: number;
  lastAlertTs: number | null;
  consensus: { outcome: string; walletCount: number; totalUsd: number }[];
}

export function buildMarketSeoSummary(
  db: DB,
  conditionId: string,
  nowSec: number,
): MarketSeoSummary {
  const cid = conditionId.toLowerCase();
  const metaRow = db
    .prepare("SELECT meta_json FROM market_meta WHERE condition_id = ?")
    .get(cid) as { meta_json: string } | undefined;
  let meta: Record<string, unknown> | null = null;
  if (metaRow) {
    try {
      meta = JSON.parse(metaRow.meta_json) as Record<string, unknown>;
    } catch {
      meta = null;
    }
  }
  const token = db
    .prepare(
      "SELECT question, slug, event_slug FROM token_map WHERE condition_id = ? AND question IS NOT NULL LIMIT 1",
    )
    .get(cid) as
    | {
        question: string | null;
        slug: string | null;
        event_slug: string | null;
      }
    | undefined;

  // 30 天告警聚合:payload 是 JSON,JS 侧聚合(与 xPregame 同理由)。
  const rows = db
    .prepare(
      `SELECT type, payload, created_at FROM alerts
        WHERE created_at >= ? AND type IN ('large','smart','consensus')
          AND ${ALERT_MARKET_EXPR} = ?`,
    )
    .all(nowSec - ALERT_WINDOW_SEC, cid) as {
    type: string;
    payload: string;
    created_at: number;
  }[];
  let alertUsd = 0;
  let lastAlertTs: number | null = null;
  let fallbackTitle: string | null = null;
  for (const r of rows) {
    lastAlertTs = Math.max(lastAlertTs ?? 0, r.created_at);
    try {
      const p = JSON.parse(r.payload) as Record<string, unknown>;
      if (typeof p.title === "string" && fallbackTitle == null) {
        fallbackTitle = p.title;
      }
      if (r.type === "consensus") {
        if (typeof p.totalNetUsd === "number") alertUsd += p.totalNetUsd;
      } else if (typeof p.size === "number" && typeof p.price === "number") {
        alertUsd += p.size * p.price;
      }
    } catch {
      // 坏 payload 只影响聚合数字,不影响页面存在性。
    }
  }

  const consensus = (
    db
      .prepare(
        "SELECT outcome, wallet_count, total_usd FROM consensus_state WHERE condition_id = ? ORDER BY wallet_count DESC",
      )
      .all(cid) as {
      outcome: string;
      wallet_count: number;
      total_usd: number;
    }[]
  ).map((r) => ({
    outcome: r.outcome,
    walletCount: r.wallet_count,
    totalUsd: r.total_usd,
  }));

  const outcomes = Array.isArray(meta?.outcomes)
    ? (meta.outcomes as unknown[]).filter(
        (o): o is string => typeof o === "string",
      )
    : [];
  const outcomePrices = Array.isArray(meta?.outcomePrices)
    ? (meta.outcomePrices as unknown[]).filter(
        (p): p is number => typeof p === "number",
      )
    : [];
  return {
    conditionId: cid,
    hasData: !!meta || !!token || rows.length > 0 || consensus.length > 0,
    title: token?.question ?? fallbackTitle,
    slug: token?.slug ?? null,
    eventSlug: token?.event_slug ?? null,
    category: typeof meta?.category === "string" ? meta.category : null,
    closed: typeof meta?.closed === "boolean" ? meta.closed : null,
    endDate: typeof meta?.endDate === "string" ? meta.endDate : null,
    outcomes,
    outcomePrices,
    volume24hUsd: typeof meta?.volume24hr === "number" ? meta.volume24hr : null,
    liquidityUsd: typeof meta?.liquidity === "number" ? meta.liquidity : null,
    alerts30d: rows.length,
    alertUsd30d: alertUsd,
    lastAlertTs,
    consensus,
  };
}

// ---------------------------------------------------------------------------
// 站点地图
// ---------------------------------------------------------------------------

// 2026-12-24(R15)收紧:之前凡是查得到一点数据的都列,九千多个网址里大半只有一两行字。现在只列
// 「要点」(lib/pageFacts.ts)写得出一段话的页面;没列进来的照样打得开、照样允许收录,只是不主动提交。

/** 不带域名、不带 /en 的一页;中英两个网址由 bothLanguages 展开。 */
export interface SitemapPage {
  path: string;
  lastModified?: Date;
  changeFrequency?: "hourly" | "daily" | "yearly";
  priority?: number;
}

/**
 * 钱包:在白名单里的,或者已结算仓够多(SITEMAP_MIN_SETTLED)而且近 180 天本站报过至少
 * SITEMAP_MIN_ALERTS 笔大额成交的。成交多的在前。
 */
export function sitemapWalletPages(db: DB, nowSec: number): SitemapPage[] {
  const alerts = new Map(
    (
      db
        .prepare(
          `SELECT ${ALERT_WALLET_EXPR} AS w, COUNT(*) AS n FROM alerts
            WHERE created_at >= ? AND type IN ('large','smart') GROUP BY w`,
        )
        .all(nowSec - SITEMAP_MARKET_WINDOW_SEC) as {
        w: string | null;
        n: number;
      }[]
    ).map((r) => [r.w, r.n]),
  );
  const at = new Map<string, number | null>();
  const smart = db
    .prepare(
      "SELECT address, updated_at FROM smart_wallets WHERE is_whitelist = 1",
    )
    .all() as { address: string; updated_at: number | null }[];
  for (const r of smart) at.set(r.address.toLowerCase(), r.updated_at);
  const stats = db
    .prepare(
      "SELECT wallet, fetched_at FROM wallet_stats WHERE settled_count >= ?",
    )
    .all(SITEMAP_MIN_SETTLED) as {
    wallet: string;
    fetched_at: number | null;
  }[];
  for (const r of stats) {
    const a = r.wallet.toLowerCase();
    if (!at.has(a) && (alerts.get(a) ?? 0) >= SITEMAP_MIN_ALERTS) {
      at.set(a, r.fetched_at);
    }
  }
  return [...at.entries()]
    .filter(([a]) => isValidWalletAddress(a))
    .sort((x, y) => (alerts.get(y[0]) ?? 0) - (alerts.get(x[0]) ?? 0))
    .slice(0, SITEMAP_WALLET_CAP)
    .map(([a, ts]) => ({
      path: `/wallet/${a}`,
      changeFrequency: "daily" as const,
      priority: 0.4,
      ...(ts ? { lastModified: new Date(ts * 1000) } : {}),
    }));
}

/** 市场:近 180 天报过至少 SITEMAP_MIN_ALERTS 条提醒的,按最近一条提醒排。 */
export function sitemapMarketPages(db: DB, nowSec: number): SitemapPage[] {
  const rows = db
    .prepare(
      `SELECT ${ALERT_MARKET_EXPR} AS cid, MAX(created_at) AS last_ts
         FROM alerts
        WHERE created_at >= ? AND type IN ('large','smart','consensus')
        GROUP BY cid
       HAVING COUNT(*) >= ?
        ORDER BY last_ts DESC
        LIMIT ?`,
    )
    .all(
      nowSec - SITEMAP_MARKET_WINDOW_SEC,
      SITEMAP_MIN_ALERTS,
      SITEMAP_MARKET_CAP,
    ) as { cid: string | null; last_ts: number }[];
  return rows
    .filter((r): r is { cid: string; last_ts: number } =>
      typeof r.cid === "string" ? isValidConditionId(r.cid) : false,
    )
    .map((r) => ({
      path: `/market/${r.cid}`,
      changeFrequency: "hourly" as const,
      priority: 0.5,
      lastModified: new Date(r.last_ts * 1000),
    }));
}

/** 事件:最近一轮行情快照里、至少两个市场的,按整个事件的 24 小时成交排。 */
export function sitemapEventPages(db: DB): SitemapPage[] {
  const rows = db
    .prepare(
      `SELECT event_slug AS slug, MAX(seen_at) AS at FROM market_latest
        WHERE short_window = 0 AND event_slug IS NOT NULL
          AND seen_at >= (SELECT MAX(seen_at) FROM market_latest) - 86400
        GROUP BY event_slug
       HAVING COUNT(*) >= 2
        ORDER BY MAX(event_vol24) DESC
        LIMIT ?`,
    )
    .all(SITEMAP_EVENT_CAP) as { slug: string; at: number }[];
  return rows
    .filter((r) => /^[a-z0-9][a-z0-9_-]*$/.test(r.slug))
    .map((r) => ({
      path: `/event/${r.slug}`,
      changeFrequency: "hourly" as const,
      priority: 0.5,
      lastModified: new Date(r.at * 1000),
    }));
}

export interface SitemapEntry extends Omit<SitemapPage, "path"> {
  url: string;
  alternates: { languages: Record<string, string> };
}

/** 每一页列两个网址(中文、英文),各自都写明对方;其他语言的人给英文。 */
export function bothLanguages(
  base: string,
  pages: SitemapPage[],
): SitemapEntry[] {
  return pages.flatMap(({ path, ...rest }) => {
    const alt = langAlternates(path);
    if (!alt) return [];
    const zh = alt.zh === "/" ? base : `${base}${alt.zh}`;
    const en = `${base}${alt.en}`;
    const alternates = { languages: { zh, en, "x-default": en } };
    return [zh, en].map((url) => ({ url, ...rest, alternates }));
  });
}

// ---------------------------------------------------------------------------
// llms.txt(GEO)
// ---------------------------------------------------------------------------

/**
 * llms.txt 规范形态:H1 + 一段引言 blockquote + 分节链接列表。英文
 * (AI 引用场景的主语言),带少量活数示新鲜度。内容刻意稳定 —— 这是给
 * AI 爬虫的站点说明书,不是营销页。
 */
export function llmsTxt(db: DB, base: string): string {
  const wallets = (
    db.prepare("SELECT COUNT(*) AS n FROM smart_wallets").get() as { n: number }
  ).n;
  const alerts = (
    db.prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }
  ).n;
  // 说明书是英文的,链接也给英文网址(R15)。
  const en = `${base}${EN_PREFIX}`;
  return `# WhaleWatch — Polymarket Whale & Smart-Money Monitor

> Real-time, read-only monitoring of Polymarket prediction markets: large executed fills, split-buy accumulation, fresh-wallet activity and smart-money consensus — with a public validation loop that backfills 1h/24h price follow-through and the final settlement result for every alert it fired. Currently tracking ${wallets} tracked smart-money wallets and ${alerts} recorded alerts.

## Key pages

- [Dashboard](${en}): site-wide open interest, 24h volume, large trades and smart-money net change, price movers over 5m/30m/1h/24h, money by category, a whale feed, a market heat map and what ends in the next 24 hours (research readings, not signals)
- [All markets](${en}/markets): the 1,000 most actively traded markets in one sortable table — price and change, volume, open interest, large-trade net flow and smart-money positioning
- [All events](${en}/events): one row per event — the whole event's 24h volume, open interest and liquidity, how many markets it has, which outcome leads and at what price, and how far buying or selling every outcome of a negative-risk event lands from $1 (research readings, not signals)
- [Category boards](${en}/category): every category's 24h volume and open interest against a day earlier, rising and falling markets, large trades and smart-money positions, with a page per category for its movers, whale actions, smart-money holdings and recent settlements (research readings, not signals)
- [Heat map](${en}/heatmap): every market as a tile sized by 24h volume or open interest and colored by price or open-interest change, grouped by category, and a category-by-hour and category-by-day grid of volume and large trades (research readings, not signals)
- [Settlement & game calendar](${en}/calendar): what ends and which games start over the next 7 days, by day and by open interest, and which markets are in their UMA challenge period or disputed (research readings, not signals)
- [Endgame yield & set sums](${en}/yield): markets whose leading side is already at 90¢ or more, with what buying at the ask and holding to resolution pays after fees as an annual rate, resolution progress and ask depth; and how far buying or selling every outcome of a negative-risk event lands from $1 (research readings, not advice)
- [Open interest](${en}/oi): Polymarket's site-wide open interest and PUSD supply over the last day, week or month with hourly or daily net change, open interest by category, and which of the 500 most traded binary markets took in new money, only changed hands or let money out over 1h, 4h, 24h or 7d (research readings, not signals)
- [Money flow](${en}/flow): site-wide taker buys and sells of large trades by hour and day, what smart money and fresh wallets are buying or selling, net flow by category and market, and each market's long/short split by smart-money holdings, large-trade flow and top holders over 1h, 4h, 24h or 7d (research readings, not signals)
- [Settlement wipe-outs](${en}/wipeouts): Polymarket's counterpart of an exchange liquidations page: how much entry cost the losing side of each settled market (lifetime volume of $100,000 or more) held when it went to zero, by hour and day, by category and market, how many of the top 100 holders were wiped out, and the largest single losses over 1h, 4h, 24h or 7d (research readings, not signals)
- [Polymarket vs Kalshi](${en}/compare): the same questions on Polymarket and on Kalshi side by side, matched by name: each venue's midpoint, the gap in cents, 24h volume on both sides and when each closes, with every row linked back to Kalshi; Kalshi data is shown on this page only (research readings, not advice)
- [Large trades](${en}/trades): 24h large-trade scanner with odds, wallet-age and track-record badges
- [Strategy Center](${en}/follow): 25 paper-trading strategies with verified equity curves, drawdowns and per-track edge analysis (real data, simulated execution)
- [Consensus](${en}/consensus): markets where ≥2 whitelisted smart-money wallets bought the same outcome, plus disagreement detection
- [Smart-money holdings](${en}/holdings): what whitelisted smart-money wallets hold right now, summed per market and side from an hourly position snapshot, and what they opened, added, trimmed or exited between snapshots (display only, not a signal)
- [Accumulation](${en}/accumulation): split-buy positions built from many small orders
- [Combo radar](${en}/combos): large combo (parlay) fills that the main scanner skips, with every leg's market, price and settlement state (display only, not a signal)
- [Whale rankings](${en}/whales): this site's smart-money wallets ranked by score, with 7- and 30-day P/L, current exposure and main category, beside Polymarket's own daily, weekly, monthly and all-time profit boards marked with how this site tracks each wallet, and site-wide large trades split by size and by hour of the week (research readings, not signals)
- [Discovery](${en}/discovery): skilled-but-small wallets found by behavior channels, gated by a quality admission funnel
- [Daily indices](${en}/indices): daily market indices such as smart-money buy share, whale net inflow and settlement wipe-out cost, each frozen once a day and never rewritten, with its method, inputs and full history; the same values are in the data API, a CSV and an embeddable chart (research readings, not signals)
- [Perpetuals](${en}/perps): every Polymarket perpetual on one page with mark price, 1h and 24h change, open interest, 24h volume, funding per period and annualized, long and short accounts and the largest positions' long and short notional; each instrument has a page with price, open-interest and funding history, hourly order-book depth within 5, 20 and 100 bp of the mid with the spread over the last 7 days (read on demand), and its top 20 positions (research readings, not signals)
- [Perpetuals funding rates](${en}/perps/funding): the most positive and most negative perpetual funding rates now, every instrument's hourly funding rate over the last 7 days as a heat grid with unread hours left blank, and one instrument's funding curve (research readings, not signals)
- [Perpetuals whale positions](${en}/perps/whales): the largest perpetual positions across every instrument with side, leverage, entry, notional and unrealized P&L, filterable by instrument, side and leverage, plus the last 24 hours of opens, adds, trims, closes and flips found by comparing consecutive rounds (research readings, not signals)
- [Perpetuals leaderboard](${en}/perps/leaderboard): the official Polymarket perpetuals leaderboard by day, week, month or all time, ranked by P&L, return, volume or account value (top 100), with the weekly P&L rank 7 days ago from the site's daily copy; every account links to a perpetuals wallet page with its current positions and equity (read on demand, cached 5 minutes), the opens and closes the site recorded and its weekly rank over 60 days (research readings, not signals)
- [Perpetuals whale flow](${en}/perps/flow): every open, add, trim, close and flip by large perpetuals accounts, newest first, filterable by instrument, side, move, minimum notional and account over 24 hours or 7 days, with totals by move; alerts for these moves start switched off (research readings, not signals)
- [Perpetuals liquidations](${en}/perps/liquidations): liquidations Polymarket flags on its perpetuals trade tape, which covers only fills taken over by the insurance-fund backstop (a lower bound): longs and shorts liquidated site-wide per hour or day over 7 days, each instrument's last 24 hours, the latest liquidations and every fill of $50,000 and up, filterable by instrument, taker side, size and window (research readings, not signals)
- [Liquidity rewards](${en}/rewards): every Polymarket market that pays liquidity rewards, with the daily amount, the max spread and minimum size that score, Polymarket's competitiveness figure, and an estimate from the live order book of what $500 a side within 1¢ of the midpoint would earn a day (shown only while the order-book reading agrees with Polymarket's figure; research readings, not advice)
- [New markets](${en}/new): markets that just went live on Polymarket, as seen on the live market feed, with the first big trades after launch, how many of the wallets behind them are new, and each market's first-hour price path; short up/down markets are left out; alerts for first big trades start switched off (research readings, not signals)
- [Holder comments](${en}/voices): what holders say themselves — comments from Polymarket's comment section on the busiest markets whose author is in the smart-money pool or holds at least $1,000 there, with the author's position, shown as plain text with links removed (third-party content, not this site's views); alerts for these comments start switched off
- [Event recaps](${en}/recap): a frozen recap of each settled event with $5M or more of volume: how every market settled, the biggest winners and losers, smart money's share on the winning side, early buyers of the winner, the alerts and public signals sent at the time, and the winning side's price path (research readings, not signals)
- [User guide](${en}/docs): how to use every page — where to start, which page answers which question, step-by-step usage, tips and FAQ
- [Glossary](${en}/glossary): every symbol, tag and metric definition used across the site

## Programmatic pages

- Wallet dossiers at ${en}/wallet/{address}: settled win rate, realized PnL (matches Polymarket's official user-pnl curve), odds-band histogram, category focus, split-buy tendency
- Market pages at ${en}/market/{conditionId}: smart-money flow, whale alerts and consensus state per market

## API

- [API reference](${en}/api-docs): the signal feed, research readings and on-demand market, event and wallet lookups (API key), plus public endpoints for the track record, engine health and data continuity
- [OpenAPI 3.1](${base}/api-docs/openapi.json): machine-readable description of every endpoint and webhook, for generating clients
- Daily index values: \`${base}/api/data/index/{id}\` (JSON, key optional) and \`${base}/api/dataset/index/{id}.csv\` (CSV, CC BY 4.0)
- MCP server: \`npx -y whalewatch-mcp\` — each tool maps onto one documented endpoint

## Methodology

- Signals come only from public Polymarket APIs; no authentication, no trading, no order flow of our own
- Every alert is validated after the fact: 1h/24h price movement plus settlement outcome — hit rates are computed over the FULL alert history, not a curated sample
- Paper-trading strategies enter at market price at signal time and hold to settlement; execution cost is modeled from CLOB order-book snapshots

## Notes

- Research tool only. Not financial advice. Browsing needs no account; optional sign-in (Telegram, Discord or an email code, whichever the site has switched on) is only for personal alerts, membership and API keys. Page opens are counted per page, never per visitor.
- Data updates continuously (worker polls every few seconds; leaderboard reseeded daily).
`;
}
