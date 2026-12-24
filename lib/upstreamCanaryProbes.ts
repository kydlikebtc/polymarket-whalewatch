import { fetchBiggestWinners } from "./bigWinners";
import { CHEAP_MIN_TOKENS, fetchCheapBook } from "./cheapPositions";
import { fetchComboDetail, parseComboRows } from "./comboFills";
import { COMBO_MIN_USD } from "./comboRules";
import { readV2Page } from "./dataApiV2";
import { EW_MIN_MARKET_VOLUME, fetchRecentlyClosedMarkets } from "./earlyWinner";
import { dataApiV2Url, newCacheBust } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";
import {
  fetchEventCategories,
  fetchMarketMeta,
  fetchNegRiskFlags,
  parseGammaTs,
  gammaNumber,
  type MarketMeta,
} from "./gamma";
import {
  fetchGammaPage,
  isRow,
  KEYSET_MAX_LIMIT,
  keysetUrl,
  legacyUrl,
  readKeysetPage,
  readLegacyRows,
  type GammaKind,
  type GammaParams,
  type GammaRow,
} from "./gammaClient";
import { fetchWalletMarketPositions } from "./holdings";
import { fetchLeaderboard } from "./leaderboard";
import { fetchMarketWindow } from "./marketBrief";
import { resolveMarketInput } from "./marketCard";
import {
  fetchClarificationsPage,
  isVisible,
  lookupMarketIds,
} from "./clarifications";
import { readCompareBoard } from "./compareBoard";
import {
  bothTwoSided,
  compareStats,
  kalshiPageUrl,
  type CompareRow,
  type CompareStats,
} from "./compareRules";
import { openDb } from "./db";
import {
  fetchKalshiEvents,
  fetchKalshiEventsByTicker,
  fetchKalshiMarkets,
  fetchKalshiStatus,
  KALSHI_API_ALT,
  kalshiUrl,
  type KalshiEvent,
} from "./kalshi";
import {
  createKalshiCatalog,
  kalshiLogLine,
  runKalshiPass,
  type KalshiRun,
} from "./kalshiSweep";
import { fetchMarketHolders } from "./marketHolders";
import {
  readTopMarkets,
  runMarketSweep,
  type SnapshotRow,
  type TopMarketsRead,
} from "./marketSnapshot";
import { fetchOiValue } from "./oiSnapshot";
import { fetchAskBook, fetchBook } from "./orderBook";
import { rereadVia } from "./orders/reread";
import {
  getLargeTrades,
  getMarketTrades,
  getWalletTrades,
  parseTradesPage,
  tradesPageUrl,
  WALLET_TRADES_PAGE_LIMIT,
  type MarketTradesResult,
  type WalletTradesResult,
} from "./polymarket";
import { fetchPortfolioValue } from "./portfolioValue";
import {
  lastClosedDay,
  parseSnapshotPage,
  SNAPSHOT_PAGE_LIMIT,
} from "./positionSnapshot";
import {
  MINUTE_STEP_MAX_SEC,
  fetchGridWindow,
  fetchPriceAt,
  fetchPriceSeries,
  seriesStep,
} from "./priceHistory";
import { ABILITY_FETCH_RULES, fetchAbilityPositions } from "./abilityPositions";
import { runAbilityTest } from "./abilityTest";
import { fetchFineSeries } from "./priceHistoryV2";
import {
  blockAt,
  createChainRpc,
  isContract,
  latestBlock,
  receiptTransfers,
  sentCount,
  transferLogs,
  txEnds,
  ZERO_ADDRESS,
} from "./chainFunding";
import {
  CHAIN_FILLS,
  hourBlocks,
  sampleWindow,
  scanFills,
  takerFills,
} from "./chainFills";
import { fetchReceiptLogs, orderHashEvidence } from "./orderHash";
import { DEFAULT_RPCS, fetchPusdBalance, fetchPusdSupply } from "./pusdBalance";
import { fetchResolution, parseResolutionRows } from "./resolutions";
import { fetchRewardsPage, parseRewardMarket, REWARDS_MIN_RATE, type RewardMarket } from "./rewards";
import { fetchGlobalOi } from "./seriesGlobal";
import {
  fetchClosedHolders,
  listClosedMarkets,
  summarizeLosingSide,
  type LosingSide,
} from "./settleWipeout";
import { fetchWalletBook } from "./smartPositions";
import { dedupKey } from "./trades";
import type { Trade } from "./types";
import { discoverMarkets } from "./updown/discovery";
import { MARKET_WS_URL, type WsFactory, type WsLike } from "./updown/recorder";
import { slugFor, windowStart } from "./updown/slugs";
import {
  CHANGELOG_URLS,
  changelogFindings,
  createRecorder,
  displayUrl,
  errorMessage,
  gammaLegacyFindings,
  httpFindings,
  missingKeys,
  parseChangelog,
  probeStatus,
  routeOf,
  type CanaryRun,
  type Exchange,
  type Finding,
  type ProbeGroup,
  type ProbeResult,
  type Severity,
} from "./upstreamCanary";
import {
  defaultPerpsFetcher,
  fetchPerpsLeaderboard,
  getPerpsJson,
  parseTicker,
  perpsApiUrl,
  rowsOf,
  totalOf,
  type PerpsFetcher,
} from "./perps/client";
import { judgeGateP1, runPerpsRound } from "./perps/collect";
import { fetchPerpsTradesPage, type PerpsTrade } from "./perps/trades";
import { parseLadderNumber, parseLadders } from "./ladder";
import { fetchEventComments, fetchEventIds } from "./holderComments";
import {
  US_EVENT_PAGES,
  US_MATCH_SAMPLE,
  US_PAGE_LIMIT,
  parseUsEvents,
  slugCandidates,
  summarizeUsMatch,
  usAmount,
  usGatewayUrl,
  type IntlEventLite,
} from "./usGateway";
import { SPORTS_WS_URL, parseSportsMessage } from "./sportsScores";
import { readUpstreamStatus } from "./upstreamStatus";
import { fetchFirstActivityTs } from "./walletAge";
import { fetchRecentTrades } from "./walletProfile";
import {
  fetchClosedPositions,
  fetchMarketsTraded,
  fetchResolvedOpenPositions,
  fetchUserPnl,
  USER_PNL_INTERVAL,
} from "./walletStats";

// 上游契约金丝雀的探针(说明见 lib/upstreamCanary.ts 文件头)。
//
// 每个探针调用本站**自己的**取数函数(同一套 URL、参数、重试和解析),全局 fetch
// 换成记录器,所以每次交换的状态码、行数、第一行的字段、响应头都看得到。这样
// 查出来的是「本站现在读不读得动」,不是另写一份会和代码漂移的接口描述。
//
// 夹具(用哪个市场、哪个钱包)从前面的探针现取,不写死:写死的钱包会不再交易,
// 写死的市场会结算。取不到夹具,依赖它的探针记「跳过」,不算失败 —— 取夹具的那个
// 探针自己已经报了失败。
//
// 字段清单(TRADE_KEYS 这类)是本站解析器**必读**的字段,抄自各模块的 zod
// 模式和改名表;那边加了必读字段,这里跟着加。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
/** 取样那笔成交至少这么旧:各接口的索引都该跟上了。 */
export const FIXTURE_MIN_AGE_SEC = 15 * 60;
/** 默认每个探针最多等这么久(含重试和翻页)。 */
export const PROBE_TIMEOUT_MS = 90_000;
/** 探针之间歇一下,别把十几条请求挤在同一秒。 */
export const PROBE_GAP_MS = 250;
/** 上游时间戳的合理下限(2017 年);再小就不是秒了,或者根本不是时间。 */
const MIN_EPOCH_SEC = 1_500_000_000;

/** /v2/trades 一行里本站必读的字段(lib/polymarket.ts TradeRowV2Schema)。 */
export const TRADE_KEYS = [
  "proxy_wallet",
  "side",
  "token_id",
  "condition_id",
  "size",
  "price",
  "timestamp",
  "title",
  "slug",
  "event_slug",
  "outcome",
  "outcome_index",
  "transaction_hash",
] as const;
/** /v2/activity TRADE 行(lib/walletProfile.ts ActivityTradeSchema + 改名表)。 */
export const ACTIVITY_KEYS = [
  "timestamp",
  "condition_id",
  "side",
  "size",
  "usdc_size",
  "price",
] as const;
/**
 * /v2/positions status=OPEN 行:持仓快照(smartPositions RowSchema)、档案持仓
 * (holdings HoldingRowSchema)、已结算未赎回(walletStats ResolvedOpenSchema)
 * 三处必读字段的并集。
 */
export const OPEN_POSITION_KEYS = [
  "condition_id",
  "token_id",
  "outcome_index",
  "outcome",
  "title",
  "current_size",
  "avg_price",
  "entry_cost_usdc",
  "current_price",
  "current_value",
  "unrealized_pnl",
  "percent_pnl",
  "redeemable",
] as const;
/** /v2/positions status=CLOSED 行(walletStats ClosedPositionSchema + 去重指纹)。 */
export const CLOSED_POSITION_KEYS = [
  "condition_id",
  "token_id",
  "realized_pnl",
  "total_size",
  "avg_price",
] as const;
/**
 * gamma /markets 行(lib/gamma.ts normalize):少了哪个,结算、反向对照或市场卡
 * 就会读空。negRisk 由它自己的探针查。
 */
export const GAMMA_MARKET_KEYS = [
  "conditionId",
  "outcomes",
  "outcomePrices",
  "clobTokenIds",
  "closed",
] as const;

export interface MarketFixture {
  conditionId: string; // 小写
  tokenId: string;
  slug: string;
  eventSlug: string;
  title: string;
  /** 取样那笔成交的时刻(秒)。 */
  tradeTs: number;
  txHash: string;
}

export interface Fixtures {
  /** 大额成交流里一笔 15 分钟以前的买单所在的市场。 */
  market?: MarketFixture;
  /** 大额成交流里几个不同的市场(market 在第一个):按一批 id 查用。 */
  openCids?: string[];
  /** 那笔买单的钱包。 */
  wallet?: string;
  /**
   * 周盈利榜上第一个有成交的钱包:老钱包,平仓、盈亏曲线都有。成交量是 0 的行(转入、赎回
   * 出来的盈亏,2026-12-10 起周榜前几名都是这种)跳过,和聪明钱池的入池规矩一样。
   */
  lbWallet?: string;
  /** 大赢家榜上一个已结算的真市场。 */
  resolved?: { conditionId: string; resolvedAt: number; title: string };
  /** 当前这一轮 BTC 5 分钟涨跌盘的 Up token:一定在交易。 */
  updownToken?: string;
  /** Kalshi 开着的事件(配对探针用)。 */
  kalshiEvents?: KalshiEvent[];
  /** Kalshi 一个开着的事件的票号(读市场用)。 */
  kalshiEvent?: string;
}

const FIXTURE_LABEL: Record<keyof Fixtures, string> = {
  market: "取样市场",
  openCids: "取样市场列表",
  wallet: "取样钱包",
  lbWallet: "周盈利榜取样钱包",
  resolved: "已结算市场",
  updownToken: "涨跌盘 token",
  kalshiEvents: "Kalshi 开着的事件",
  kalshiEvent: "Kalshi 取样事件",
};

export interface ProbeEnv {
  wsFactory: WsFactory;
  /** WebSocket 等第一份盘口快照的时限。 */
  wsTimeoutMs: number;
  /** 探针自己要等的时候用它(量限流的那种);测试里是立刻返回。 */
  pause: (ms: number) => Promise<void>;
}

/** 一个探针跑的时候手里的东西。 */
export class ProbeCtx {
  readonly findings: Finding[] = [];

  constructor(
    readonly fx: Fixtures,
    readonly nowSec: number,
    readonly exchanges: Exchange[],
    readonly env: ProbeEnv,
  ) {}

  add(severity: Severity, code: string, message: string): void {
    this.findings.push({ severity, code, message });
  }
  fail(code: string, message: string): void {
    this.add("fail", code, message);
  }
  warn(code: string, message: string): void {
    this.add("warn", code, message);
  }
  info(message: string): void {
    this.add("info", "info", message);
  }

  private answered(match?: string): Exchange[] {
    return this.exchanges.filter(
      (e) =>
        e.status != null &&
        e.status >= 200 &&
        e.status < 300 &&
        (match == null || routeOf(e.rawUrl).includes(match)),
    );
  }

  /** 这个探针里 2xx 响应的行数之和(`match` 按 host+path 子串筛)。 */
  rawRows(match?: string): number {
    return this.answered(match).reduce((s, e) => s + (e.rawRows ?? 0), 0);
  }

  /** 第一条带行的 2xx 响应的第一行。 */
  firstRow(match?: string): Record<string, unknown> | null {
    for (const e of this.answered(match)) {
      if (e.firstRow && (e.rawRows ?? 0) > 0) return e.firstRow;
    }
    return null;
  }

  /** 本站必读的字段不在了 → 失败。没有行时不判(由 expectRows 说空)。 */
  requireKeys(
    row: Record<string, unknown> | null,
    keys: readonly string[],
    what: string,
  ): void {
    if (!row) return;
    const miss = missingKeys(row, keys);
    if (miss.length > 0) {
      this.fail(
        `missing:${miss.join(",")}`,
        `${what}缺字段 ${miss.join("、")}:本站要读这些字段`,
      );
    }
  }

  /**
   * 解析后一行都没有时:上游其实给了行 → 失败(strict:解析器只做校验,丢光
   * 就是字段形状变了)或提醒(非 strict:解析器还会按业务过滤,丢光也可能正常);
   * 上游本来就是空的 → 提醒。请求本身没答上来的,由请求层发现去报。
   */
  expectRows(
    parsed: number,
    what: string,
    opts: { strict?: boolean; match?: string } = {},
  ): void {
    if (parsed > 0) return;
    const strict = opts.strict ?? true;
    const raw = this.rawRows(opts.match);
    if (raw > 0) {
      this.add(
        strict ? "fail" : "warn",
        "parse_drop",
        strict
          ? `上游给了 ${raw} 行${what},本站的解析一行也没收:字段形状可能变了`
          : `上游给了 ${raw} 行${what},本站解析后一行不剩:可能都被正常过滤了,也可能字段变了`,
      );
    } else if (this.answered(opts.match).length > 0) {
      this.warn("empty", `上游没有返回${what}`);
    }
  }
}

export interface Probe {
  /** 稳定的 id:报告、指纹都用它,改了会让已开的 issue 以为问题变了。 */
  id: string;
  group: ProbeGroup;
  /** 报告里显示的名字。 */
  label: string;
  /** 依赖的夹具;缺了就跳过。 */
  needs?: (keyof Fixtures)[];
  /** 请求失败只算提醒:有备用源、或者不是本站取数用的(文档站)。 */
  soft?: boolean;
  /**
   * 故意去问 gamma 已弃用的旧路由(新旧并排比对):碰到的弃用提示只记 info,
   * 也不算「取数退回了旧路由」。别的探针碰到旧路由都记失败(gammaLegacyFindings)。
   */
  legacyGamma?: boolean;
  /** 这个探针自己的时限;缺省是 PROBE_TIMEOUT_MS(真跑一轮循环的那种要几分钟)。 */
  timeoutMs?: number;
  /**
   * 只在这个环境变量是 "1" 时跑(工作流只在 PR 上设):不设就不在这一轮里,报告里也没有它。
   * 给一天跑一次嫌太重、改到相关代码时才值得真跑的探针用。
   */
  optIn?: string;
  run(ctx: ProbeCtx): Promise<void>;
}

const isEpochSec = (ts: number, nowSec: number): boolean =>
  Number.isFinite(ts) && ts >= MIN_EPOCH_SEC && ts <= nowSec + 600;

const isoMinute = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

const cacheBust = newCacheBust;

const fmtUsd = (v: number): string =>
  `$${Math.round(v).toLocaleString("en-US")}`;

/** 盈亏曲线至少跨这么多天才算一个月的窗口还在(/whales 的近 30 天要它)。 */
const USER_PNL_MIN_SPAN_DAYS = 25;

/**
 * 从大额成交流里挑夹具:最新的一笔、15 分钟以前的、标得出结果的买单(买家
 * 此刻多半还拿着,各接口的索引也该跟上了);一笔都没有就退到最新的买单、
 * 最新的一行。
 */
export function pickMarketFixture(
  trades: Trade[],
  nowSec: number,
): { market: MarketFixture; wallet: string } | null {
  const usable = usableTrades(trades);
  const t =
    usable.find(
      (r) => r.side === "BUY" && r.timestamp <= nowSec - FIXTURE_MIN_AGE_SEC,
    ) ??
    usable.find((r) => r.side === "BUY") ??
    usable[0];
  if (!t) return null;
  return {
    market: {
      conditionId: t.conditionId.toLowerCase(),
      tokenId: t.asset,
      slug: t.slug,
      eventSlug: t.eventSlug,
      title: t.title,
      tradeTs: t.timestamp,
      txHash: t.transactionHash,
    },
    wallet: t.proxyWallet.toLowerCase(),
  };
}

/** 标得出市场、结果和钱包的成交(组合单那种 outcome_index 999、没有 slug 的不要)。 */
function usableTrades(trades: Trade[]): Trade[] {
  return trades.filter(
    (t) =>
      CID_RE.test(t.conditionId) &&
      t.asset !== "" &&
      (t.outcomeIndex === 0 || t.outcomeIndex === 1) &&
      t.slug !== "" &&
      ADDR_RE.test(t.proxyWallet),
  );
}

/** 按一批 id 查用的几个市场:`first` 打头,再按成交流顺序补满 `max` 个不同的。 */
export function pickOpenCids(
  trades: Trade[],
  first: string,
  max = 5,
): string[] {
  const out = [first.toLowerCase()];
  for (const t of usableTrades(trades)) {
    if (out.length >= max) break;
    const cid = t.conditionId.toLowerCase();
    if (!out.includes(cid)) out.push(cid);
  }
  return out;
}

function findMeta(
  metas: Record<string, MarketMeta>,
  cid: string,
): MarketMeta | undefined {
  return Object.values(metas).find((m) => m.conditionId.toLowerCase() === cid);
}

// ------------------------------------------------------------- 探针

const LARGE_TRADE_USD = 5_000;
/** 大额成交流最新一笔比这还旧,记提醒:平时每小时都有好几十笔。 */
const TRADES_STALE_SEC = 3 * 3600;
/** 大赢家榜最新一条比这还旧,记提醒:多半读到了某层缓存里的旧页。 */
const WINNERS_STALE_SEC = 8 * 86_400;

/** 成交流的时效用这个金额量:这一档平时几秒就有一笔,最新一笔的年龄约等于读到的延迟。 */
const LAG_FLOOR_USD = 500;
/** 带 `_cb` 读到的最新一笔比这还旧,记提醒:大额和聪明钱提醒会跟着一起晚。 */
const TRADES_LAG_SEC = 90;

/** 一页成交里最新一笔距今几秒;一行都没有是 null。 */
export function newestAgeSec(rows: Trade[], nowSec: number): number | null {
  if (rows.length === 0) return null;
  return Math.max(0, nowSec - Math.max(...rows.map((t) => t.timestamp)));
}

/**
 * 成交流此刻有多旧:带 `_cb` 读一次(告警就是这么读的),同一个请求不带再读一次作对照。
 * 只有带 `_cb` 的那次会记提醒;不带的那次把中间层的缓存响应头一起写进报告,用来看 `_cb`
 * 是不是还有必要。对照那次读不到不算问题。
 */
async function checkTradesLag(c: ProbeCtx): Promise<void> {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const age = newestAgeSec(await getLargeTrades(LAG_FLOOR_USD, 250), nowSec());
  if (age == null) return;
  if (age > TRADES_LAG_SEC) {
    c.warn(
      "trades_lag",
      `带 _cb 读到的最新一笔 ≥$${LAG_FLOOR_USD} 成交已是 ${age} 秒前:大额和聪明钱提醒会跟着晚`,
    );
  }
  let bare = "没读到";
  try {
    const res = await fetchWithRetry(
      tradesPageUrl({ minUsd: LAG_FLOOR_USD }, null, 250),
      { timeoutMs: 12_000, attempts: 2, label: "canary-trades-bare" },
    );
    if (res.ok) {
      const page = parseTradesPage(await res.json(), "canary-trades-bare");
      const headers = ["cf-cache-status", "age", "cache-control"]
        .map((k) => `${k}=${res.headers?.get?.(k) ?? "无"}`)
        .join("、");
      bare = `${newestAgeSec(page.rows, nowSec()) ?? "?"} 秒前(${headers})`;
    }
  } catch {
    // 对照而已,读不到就写「没读到」。
  }
  c.info(`最新一笔 ≥$${LAG_FLOOR_USD}:带 _cb ${age} 秒前,不带 ${bare}`);
}

const tradesProbe: Probe = {
  id: "trades",
  group: "data-api",
  label: "GET /v2/trades · 大额成交流",
  async run(c) {
    const rows = await getLargeTrades(LARGE_TRADE_USD, 100);
    c.requireKeys(c.firstRow(), TRADE_KEYS, "/v2/trades 的行");
    c.expectRows(rows.length, "大额成交");
    const bad = rows.filter(
      (t) =>
        !(t.price > 0 && t.price <= 1) ||
        !(t.size > 0) ||
        !isEpochSec(t.timestamp, c.nowSec) ||
        !CID_RE.test(t.conditionId) ||
        !ADDR_RE.test(t.proxyWallet),
    );
    if (bad.length > 0) {
      const b = bad[0];
      c.fail(
        "trade_units",
        `${bad.length}/${rows.length} 行的价格、股数、时间戳或地址不对(例:price ${b.price}、size ${b.size}、timestamp ${b.timestamp})`,
      );
    }
    const under = rows.filter(
      (t) => t.size * t.price < LARGE_TRADE_USD * 0.99,
    );
    if (under.length > 0) {
      c.fail(
        "cash_filter",
        `${under.length}/${rows.length} 行金额低于 filter_amount=${LARGE_TRADE_USD}:CASH 过滤没生效,告警门槛会失真`,
      );
    }
    if (rows.length > 0) {
      const newest = Math.max(...rows.map((t) => t.timestamp));
      const age = c.nowSec - newest;
      if (age > TRADES_STALE_SEC) {
        c.warn(
          "trades_stale",
          `最新一笔 ≥$5k 成交是 ${(age / 3600).toFixed(1)} 小时前(${isoMinute(newest)} UTC):成交流可能停更了`,
        );
      } else {
        c.info(`最新一笔 ≥$5k 成交在 ${Math.max(0, Math.round(age / 60))} 分钟前`);
      }
    }
    await checkTradesLag(c);
    const fx = pickMarketFixture(rows, c.nowSec);
    if (fx) {
      c.fx.market = fx.market;
      c.fx.wallet = fx.wallet;
      c.fx.openCids = pickOpenCids(rows, fx.market.conditionId);
      c.info(`取样市场「${fx.market.title}」`);
    }
  },
};

const tradesMarketProbe: Probe = {
  id: "trades-market",
  group: "data-api",
  label: "GET /v2/trades?condition= · 单个市场的成交",
  needs: ["market"],
  async run(c) {
    const m = c.fx.market!;
    const { trades } = await fetchMarketWindow(m.conditionId, {
      minUsd: 1_000,
      sinceSec: m.tradeTs - 60,
    });
    c.expectRows(trades.length, "这个市场的成交");
    const other = trades.filter(
      (t) => t.conditionId.toLowerCase() !== m.conditionId,
    );
    if (other.length > 0) {
      c.fail(
        "condition_filter",
        `${other.length}/${trades.length} 行不是这个市场的:condition 过滤没生效,市场卡会混进别的市场`,
      );
    }
    if (
      trades.length > 0 &&
      !trades.some(
        (t) => t.transactionHash === m.txHash || t.timestamp === m.tradeTs,
      )
    ) {
      c.warn(
        "trades_market_missing",
        "单个市场的成交里找不到大额成交流给的那一笔:两个视图对不上",
      );
    }
  },
};

const leaderboardProbe: Probe = {
  id: "leaderboard",
  group: "data-api",
  label: "GET /v2/leaderboard · 周盈利榜",
  async run(c) {
    const rows = await fetchLeaderboard({
      period: "WEEK",
      orderBy: "PNL",
      maxEntries: 20,
      cacheBust: true,
    });
    c.requireKeys(
      c.firstRow(),
      ["rank", "user_id", "volume", "pnl"],
      "/v2/leaderboard 的行",
    );
    c.expectRows(rows.length, "榜单");
    const bad = rows.filter(
      (r) =>
        !ADDR_RE.test(r.proxyWallet) ||
        !Number.isFinite(r.pnl) ||
        !Number.isFinite(r.rank),
    );
    if (bad.length > 0) {
      c.fail(
        "leaderboard_units",
        `${bad.length}/${rows.length} 行的钱包、名次或盈亏读不出来`,
      );
    }
    if (rows[0]) {
      // 钱包类探针的取样:第一个有成交的(lib/smartWallets 入池也跳过成交量为 0 的行)。
      // 2026-12-10 周榜前五都是成交量 0、整数盈亏的钱包(user-stats 回 null、盈亏曲线只有
      // 一行),拿它去探 user-stats 会把「这个钱包没交易过」报成「接口坏了」。
      const traded = rows.find((r) => r.vol > 0);
      const skipped = traded ? rows.indexOf(traded) : rows.length;
      c.fx.lbWallet = (traded ?? rows[0]).proxyWallet;
      c.info(
        `读到 ${rows.length} 行,第一名本周 ${fmtUsd(rows[0].pnl)}` +
          (skipped > 0
            ? `;前 ${skipped} 名成交量是 0(转入或赎回出来的盈亏),钱包探针改用第 ${skipped + 1} 名`
            : ""),
      );
      if (!traded) {
        c.warn("leaderboard_no_volume", "这一页没有一行有成交量:钱包探针只能用第一名,结果可能是假警报");
      }
    }
  },
};

const winnersProbe: Probe = {
  id: "biggest-winners",
  group: "data-api",
  label: "GET /v2/biggest-winners · 本周大赢家",
  async run(c) {
    const rows = await fetchBiggestWinners("week", "overall", 20);
    c.requireKeys(
      c.firstRow(),
      [
        "win_rank",
        "kind",
        "user_id",
        "pnl",
        "initial_value",
        "final_value",
        "resolved_at",
        "condition_id",
      ],
      "/v2/biggest-winners 的行",
    );
    c.expectRows(rows.length, "大赢家");
    const bad = rows.filter((r) => !isEpochSec(r.resolvedAt, c.nowSec));
    if (bad.length > 0) {
      c.fail(
        "winners_units",
        `${bad.length}/${rows.length} 行的 resolved_at 不是秒级时间戳(例:${bad[0].resolvedAt})`,
      );
    }
    if (rows.length > 0) {
      const newest = Math.max(...rows.map((r) => r.resolvedAt));
      if (c.nowSec - newest > WINNERS_STALE_SEC) {
        c.warn(
          "winners_stale",
          `本周榜最新一条结算在 ${isoMinute(newest)} UTC:多半读到了某层缓存里的旧页`,
        );
      }
    }
    const markets = rows.filter(
      (r) => r.kind === "market" && r.conditionId != null,
    );
    const pick =
      markets.find((r) => r.resolvedAt <= c.nowSec - 86_400) ?? markets[0];
    if (pick?.conditionId) {
      c.fx.resolved = {
        conditionId: pick.conditionId,
        resolvedAt: pick.resolvedAt,
        title: pick.title,
      };
    }
  },
};

const statusProbe: Probe = {
  id: "status",
  group: "data-api",
  label: "GET /v2/status · 上游自报延迟",
  async run(c) {
    const r = await readUpstreamStatus();
    const lag = r.freshness?.lagSec;
    switch (r.verdict) {
      case "ok":
        c.info(`上游自报落后 ${lag ?? "?"} 秒`);
        break;
      case "slow":
        c.warn("status_slow", `上游自报落后 ${lag} 秒,超过 ${r.thresholds.slowLagSec} 秒`);
        break;
      case "stale_snapshot":
        c.warn("status_stale", "状态快照本身是旧的,现在的延迟判不了");
        break;
      case "unmeasured":
        c.warn("status_unmeasured", "状态快照里没有延迟读数");
        break;
      case "unreachable":
        c.fail("status_unreachable", `状态接口没答上来:${r.error ?? "原因不明"}`);
        break;
    }
  },
};

const activityProbe: Probe = {
  id: "activity",
  group: "data-api",
  label: "GET /v2/activity · 钱包成交记录",
  needs: ["wallet"],
  async run(c) {
    const rows = await fetchRecentTrades(c.fx.wallet!);
    c.requireKeys(c.firstRow(), ACTIVITY_KEYS, "/v2/activity 的行");
    c.expectRows(rows.length, "这个钱包的成交记录");
    const bad = rows.filter(
      (t) =>
        !isEpochSec(t.timestamp, c.nowSec) ||
        !(t.price > 0 && t.price <= 1) ||
        !(t.usdcSize >= 0),
    );
    if (bad.length > 0) {
      c.fail(
        "activity_units",
        `${bad.length}/${rows.length} 行的时间戳、价格或金额不对(例:timestamp ${bad[0].timestamp}、price ${bad[0].price})`,
      );
    }
  },
};

const firstActivityProbe: Probe = {
  id: "activity-first",
  group: "data-api",
  label: "GET /v2/activity 升序 + end · 钱包第一笔活动",
  needs: ["wallet", "market"],
  async run(c) {
    const ts = await fetchFirstActivityTs(c.fx.wallet!);
    const tradeTs = c.fx.market!.tradeTs;
    if (ts == null) {
      c.warn("first_activity_null", "读不出取样钱包的第一笔活动时间");
    } else if (!isEpochSec(ts, c.nowSec)) {
      c.fail("first_activity_units", `第一笔活动时间不是秒级时间戳:${ts}`);
    } else if (ts > tradeTs + 60) {
      c.fail(
        "first_activity_order",
        `第一笔活动(${isoMinute(ts)})比取样那笔成交(${isoMinute(tradeTs)})还晚:排序或 end 过滤不对,钱包年龄会算错`,
      );
    } else {
      c.info(`第一笔活动 ${isoMinute(ts)} UTC`);
    }
  },
};

const positionsProbe: Probe = {
  id: "positions",
  group: "data-api",
  label: "GET /v2/positions status=OPEN · 持仓快照",
  needs: ["wallet"],
  async run(c) {
    const book = await fetchWalletBook(c.fx.wallet!, cacheBust());
    c.requireKeys(c.firstRow(), OPEN_POSITION_KEYS, "/v2/positions 的行");
    c.expectRows(book.positions.length, "持仓", { strict: false });
  },
};

const positionsMarketProbe: Probe = {
  id: "positions-market",
  group: "data-api",
  label: "GET /v2/positions?condition= · 钱包在一个市场的仓",
  needs: ["wallet", "market"],
  async run(c) {
    const byOutcome = await fetchWalletMarketPositions(
      c.fx.wallet!,
      c.fx.market!.conditionId,
    );
    if (Object.keys(byOutcome).length === 0) {
      if (c.rawRows() > 0) {
        c.warn(
          "position_market_dropped",
          "上游给了这个市场的仓,本站解析后一个不剩:可能是零头被过滤,也可能字段变了",
        );
      } else {
        c.warn(
          "position_market_empty",
          "取样钱包在取样市场里查不到仓:可能已经卖了,也可能 condition 过滤不认了",
        );
      }
    }
  },
};

const closedPositionsProbe: Probe = {
  id: "positions-closed",
  group: "data-api",
  label: "GET /v2/positions status=CLOSED · 已平仓",
  needs: ["lbWallet"],
  async run(c) {
    const { positions } = await fetchClosedPositions(c.fx.lbWallet!, {
      maxRows: 50,
    });
    c.requireKeys(c.firstRow(), CLOSED_POSITION_KEYS, "已平仓的行");
    c.expectRows(positions.length, "已平仓");
  },
};

/**
 * 能力名单的读法(R6,2026-12-24,lib/abilityPositions.ts):两份持仓清单都按最后一次变动从新到旧取,
 * 取不完时在同一个时刻截断。上游要是不认 sort_by=TIMESTAMP,截断就会偏向赢的或输的一头,检验结果
 * 不能用 —— 所以排序不对记失败。顺带把取样钱包的检验结果写进报告。
 */
const abilityPositionsProbe: Probe = {
  id: "positions-ability",
  group: "data-api",
  label: "GET /v2/positions sort_by=TIMESTAMP · 能力名单的检验",
  needs: ["lbWallet"],
  async run(c) {
    for (const status of ["CLOSED", "OPEN"] as const) {
      const res = await fetchWithRetry(
        dataApiV2Url("/positions", {
          user: c.fx.lbWallet!,
          status,
          sort_by: "TIMESTAMP",
          sort_direction: "DESC",
          start: c.nowSec - ABILITY_FETCH_RULES.windowDays * 86_400,
          include_archived: status === "OPEN" ? true : null,
          limit: 200,
          _cb: newCacheBust(),
        }),
        {
          timeoutMs: 15_000,
          headers: { "User-Agent": "polymarket-whalewatch" },
          label: "canary",
        },
      );
      if (!res.ok) {
        c.fail("ability-http", `status=${status} sort_by=TIMESTAMP:HTTP ${res.status}`);
        continue;
      }
      const { rows } = readV2Page(await res.json());
      const ts = rows.map((r) => Number((r as GammaRow)?.last_event_at));
      const bad = ts.filter((t, i) => i > 0 && t > ts[i - 1]).length;
      if (ts.some((t) => !Number.isFinite(t)))
        c.fail("ability-time", `status=${status} 的行没有 last_event_at,能力检验没法按时间截断`);
      else if (bad > 0)
        c.fail(
          "ability-order",
          `status=${status} sort_by=TIMESTAMP 没有按时间从新到旧排(${bad}/${ts.length} 处倒着)`,
        );
      else c.info(`status=${status}:${ts.length} 行,按时间从新到旧`);
    }
    const f = await fetchAbilityPositions(c.fx.lbWallet!, c.nowSec);
    const t0 = Date.now();
    const r = await runAbilityTest(c.fx.lbWallet!, f.positions);
    const held = f.positions.filter((p) => p.held).length;
    c.info(
      `盈利榜取样钱包近一年 ${f.positions.length} 个持仓(拿到结算 ${held} 个)、${r.events} 个事件` +
        `${f.truncated ? `,没取完,从 ${isoMinute(f.from)} 起` : ""};盈亏 ${fmtUsd(r.pnl)},` +
        `打乱方向 p=${r.pSign.toFixed(4)}、按价重抽 p=${r.pFair.toFixed(4)}(抽 ${r.draws} 次,${Date.now() - t0} ms)`,
    );
  },
};

/**
 * 低价埋伏(下一轮脑暴 W6,lib/cheapPositions.ts):按均价从低到高要一个钱包的仓。本站读到均价
 * 超过 5¢ 的行就停,所以上游不认 sort_by=AVG_PRICE(排序乱了)会漏仓 —— 只提醒,不失败(页面
 * 照样能用,只是少了)。12-04 起行里带 event_title / group_item_title(持仓表拿它写多结果市场),
 * 不在了也只提醒:没有它们,表里照旧写整句问题。
 */
const cheapPositionsProbe: Probe = {
  id: "positions-cheap",
  group: "data-api",
  label: "GET /v2/positions sort_by=AVG_PRICE · 低价埋伏",
  needs: ["lbWallet"],
  async run(c) {
    const book = await fetchCheapBook(c.fx.lbWallet!, cacheBust());
    const row = c.firstRow("/v2/positions");
    c.requireKeys(row, OPEN_POSITION_KEYS, "/v2/positions 的行");
    if (row) {
      const miss = ["event_title", "group_item_title"].filter(
        (k) => !(k in row),
      );
      if (miss.length > 0) {
        c.warn(
          `titles_missing:${miss.join(",")}`,
          `/v2/positions 的行没有 ${miss.join("、")}:持仓表写不出多结果市场的档名,退回整句问题`,
        );
      }
    }
    const avgs = book.rawAvgs;
    let flips = 0;
    for (let i = 1; i < avgs.length; i++) {
      if (avgs[i] < avgs[i - 1] - 1e-9) flips++;
    }
    if (flips > 0) {
      c.warn(
        "avg_sort_order",
        `按均价从低到高要的 ${avgs.length} 行里有 ${flips} 处倒序:上游可能不认 sort_by=AVG_PRICE,低价埋伏会漏仓`,
      );
    }
    const range =
      avgs.length > 0
        ? `,均价 ${(Math.min(...avgs) * 100).toFixed(1)}–${(Math.max(...avgs) * 100).toFixed(1)}¢`
        : "";
    const sample = book.positions.find((p) => p.groupItemTitle);
    c.info(
      `${book.pages} 页 ${avgs.length} 行(≥ ${CHEAP_MIN_TOKENS.toLocaleString("en-US")} 股)${range};` +
        `均价 ≤ 5¢、成本 ≥ $500 的 ${book.positions.length} 个` +
        (book.truncated ? ",没读到头" : "") +
        (sample
          ? `;例:「${sample.groupItemTitle}」/「${sample.eventTitle}」`
          : ""),
    );
    if (row) {
      const ev = typeof row.event_title === "string" ? row.event_title : "";
      const gi =
        typeof row.group_item_title === "string" ? row.group_item_title : "";
      c.info(
        `第一行 event_title「${ev.slice(0, 60)}」 group_item_title「${gi.slice(0, 40)}」`,
      );
    }
  },
};

/**
 * 持仓日历(下一轮脑暴 W2,lib/positionSnapshot.ts):取样钱包昨天收盘的仓,一次请求、5 行。本站要读
 * 的行字段和当日合计不在了 → 失败(钱包页的持仓日历读不出来)。限流很紧,只问这一次。
 */
export const SNAPSHOT_ROW_KEYS = [
  "condition_id",
  "asset",
  "outcome",
  "title",
  "size",
  "avg_price",
  "cost_basis",
  "price",
  "price_source",
  "value",
] as const;
export const SNAPSHOT_SUMMARY_KEYS = [
  "date",
  "positions",
  "value",
  "cost_basis",
  "value_by_source",
] as const;

const snapshotProbe: Probe = {
  id: "positions-snapshot",
  group: "data-api",
  label: "GET /v2/positions/snapshot · 钱包某天收盘的仓(持仓日历)",
  needs: ["lbWallet"],
  async run(c) {
    const date = lastClosedDay(c.nowSec);
    const res = await fetchWithRetry(
      dataApiV2Url("/positions/snapshot", {
        user: c.fx.lbWallet!,
        date,
        limit: 5,
      }),
      {
        attempts: 1,
        timeoutMs: 20_000,
        headers: { "User-Agent": "polymarket-whalewatch" },
        label: "canary",
      },
    );
    if (!res.ok) return; // 请求层发现会报
    const body = (await res.json()) as Record<string, unknown>;
    c.requireKeys(c.firstRow("/positions/snapshot"), SNAPSHOT_ROW_KEYS, "持仓日历的行");
    const summary = body?.summary;
    if (!summary || typeof summary !== "object") {
      c.fail("summary_missing", "第一页没有 summary:持仓日历的当日合计读不出来");
    } else {
      const miss = missingKeys(
        summary as Record<string, unknown>,
        SNAPSHOT_SUMMARY_KEYS,
      );
      if (miss.length > 0) {
        c.fail(
          `missing:summary.${miss.join(",summary.")}`,
          `summary 缺字段 ${miss.join("、")}:持仓日历的当日合计要读它们`,
        );
      }
    }
    const page = parseSnapshotPage(body);
    c.expectRows(page.rows.length, "某天收盘的仓", { match: "/positions/snapshot" });
    if (page.summary) {
      const s = page.summary;
      c.info(
        `${date} 收盘 ${s.positions ?? "?"} 个仓,市值 ${s.value != null ? fmtUsd(s.value) : "?"}` +
          `(收盘价 ${s.bySource.mark != null ? fmtUsd(s.bySource.mark) : "?"}、结算价 ${
            s.bySource.settlement != null ? fmtUsd(s.bySource.settlement) : "?"
          }、按成本 ${s.bySource.basis != null ? fmtUsd(s.bySource.basis) : "?"})`,
      );
    }
  },
};

const resolvedOpenProbe: Probe = {
  id: "positions-resolved",
  group: "data-api",
  label: "GET /v2/positions sort_by=TOKENS · 已结算未赎回",
  needs: ["lbWallet"],
  async run(c) {
    await fetchResolvedOpenPositions(c.fx.lbWallet!, { maxRows: 20 });
    c.requireKeys(c.firstRow(), OPEN_POSITION_KEYS, "/v2/positions 的行");
  },
};

const userStatsProbe: Probe = {
  id: "user-stats",
  group: "data-api",
  label: "GET /v2/user-stats · 交易过的市场数",
  needs: ["lbWallet"],
  async run(c) {
    const n = await fetchMarketsTraded(c.fx.lbWallet!);
    if (n == null) {
      c.fail(
        "user_stats_null",
        "读不出 data.trades:做市商判定会失效",
      );
    } else if (n <= 0) {
      c.warn("user_stats_zero", "周盈利榜取样钱包交易过的市场数是 0");
    } else {
      c.info(`交易过 ${n} 个市场`);
    }
  },
};

const userPnlProbe: Probe = {
  id: "user-pnl",
  group: "data-api",
  label: "GET /v2/user-pnl · 盈亏曲线(评分用)",
  needs: ["lbWallet"],
  async run(c) {
    const p = await fetchUserPnl(c.fx.lbWallet!);
    c.requireKeys(c.firstRow(), ["trade_pnl"], "/v2/user-pnl 的点");
    if (p.tradePnl == null) {
      if (c.rawRows() > 0) {
        c.fail("trade_pnl_null", "曲线有点,但读不出 trade_pnl:评分和准入会停在旧值");
      } else {
        c.warn("user_pnl_empty", "周盈利榜取样钱包没有盈亏曲线");
      }
    } else {
      c.info(`trade_pnl ${fmtUsd(p.tradePnl)}`);
    }
    if (p.tradePnl != null && p.economicPnl == null) {
      c.warn("economic_pnl_null", "读不出 economic_pnl:全口径盈亏会显示 —");
    }
    // 窗口是一个月(interval=1m,2026-11-11 起;/whales 的近 7 天、近 30 天按它算):曲线该
    // 跨大约 30 天。跨得太短,多半是上游不认这个窗口了(或者这个钱包是新开的)。
    if (p.oldestTs == null || p.newestTs == null) {
      if (c.rawRows() > 0) {
        c.warn("user_pnl_untimed", "曲线的点读不出 timestamp:近 7 天、近 30 天会显示 —");
      }
    } else {
      const days = (p.newestTs - p.oldestTs) / 86_400;
      if (days < USER_PNL_MIN_SPAN_DAYS) {
        c.warn(
          "user_pnl_short",
          `interval=${USER_PNL_INTERVAL} 的曲线只跨 ${days.toFixed(1)} 天(要 ${USER_PNL_MIN_SPAN_DAYS} 天以上):近 30 天会显示 —(也可能是新钱包)`,
        );
      } else {
        const usd = (v: number | null) => (v == null ? "—" : fmtUsd(v));
        c.info(
          `曲线跨 ${days.toFixed(1)} 天,近 7 天 ${usd(p.pnl7d)},近 30 天 ${usd(p.pnl30d)}`,
        );
      }
    }
  },
};

const valueProbe: Probe = {
  id: "value",
  group: "data-api",
  label: "GET /v2/value · 钱包总资产(档案)",
  needs: ["lbWallet"],
  async run(c) {
    let value: number | null = null;
    try {
      value = (await fetchPortfolioValue(c.fx.lbWallet!, c.nowSec)).value;
    } catch (e) {
      // 非 2xx 由请求层报;回包认不出(形状变了、回的钱包对不上)在下面说清楚。
      if (errorMessage(e) !== "portfolioValue: unexpected body") throw e;
    }
    c.requireKeys(c.firstRow(), ["proxy_wallet", "value"], "/v2/value 的回包");
    if (value == null) {
      if (c.rawRows() > 0) {
        c.fail(
          "value_unparsed",
          "有返回,但读不出这个钱包的 value(或回的不是问的那个钱包):档案的总资产会退回活仓市值",
        );
      } else {
        c.warn("value_empty", "周盈利榜取样钱包查不到总资产");
      }
    } else if (value <= 0) {
      c.warn("value_zero", "周盈利榜取样钱包总资产读成 0");
    } else {
      c.info(`总资产 ${fmtUsd(value)}`);
    }
  },
};

const holdersProbe: Probe = {
  id: "holders",
  group: "data-api",
  label: "GET /v2/holders · 市场持有人",
  needs: ["market"],
  async run(c) {
    const groups = await fetchMarketHolders(c.fx.market!.conditionId, 20);
    const g = c.firstRow();
    c.requireKeys(g, ["token_id", "holders"], "/v2/holders 的分组");
    const hs = g?.holders;
    const first = Array.isArray(hs) ? hs[0] : null;
    if (first && typeof first === "object") {
      c.requireKeys(
        first as Record<string, unknown>,
        ["proxy_wallet", "amount", "outcome_index"],
        "/v2/holders 的持有人行",
      );
    }
    c.expectRows(groups.length, "持有人分组");
    if (groups.length > 0 && groups.every((x) => x.holders.length === 0)) {
      c.warn("holders_empty", "每一边都没有解析出持有人");
    }
  },
};

/**
 * 结算清零记录的探针取样:结算满 30 分钟的市场才算数(持有人接口把输的一侧标成 0 要
 * 一点时间,刚结算的不拿来判),取最新的 3 个。
 */
export const WIPEOUT_PROBE_MIN_AGE_SEC = 30 * 60;
export const WIPEOUT_PROBE_SAMPLES = 3;

/**
 * 结算清零记录(lib/settleWipeout.ts)靠的一条上游行为:市场结算之后,/v2/holders 照样
 * 给输的一侧的持有人和建仓成本(2026-11-10 实测,四周前结算的市场也是)。文档没有写这
 * 一条,哪天不给了,记录不会报错,只会一行行记成 0 人。这个探针用同一套取数和汇总函数,
 * 对着刚结算的真市场验一遍;不成立就要改回结算前存持有人快照。
 */
const holdersResolvedProbe: Probe = {
  id: "holders-resolved",
  group: "data-api",
  label: "GET /v2/holders · 已结算市场输的一侧(结算清零记录)",
  async run(c) {
    const listing = await listClosedMarkets({
      sinceSec: c.nowSec - 12 * 3600,
      maxPages: 1,
    });
    c.requireKeys(
      c.firstRow("/markets"),
      ["conditionId", "closed", "closedTime", "outcomePrices", "outcomes", "clobTokenIds", "volumeNum"],
      "gamma 已结算列表的行",
    );
    const due = listing.rows.flatMap((r) => (r.kind === "market" ? [r.market] : []));
    const sample = due
      .filter((m) => m.closedAt <= c.nowSec - WIPEOUT_PROBE_MIN_AGE_SEC)
      .slice(0, WIPEOUT_PROBE_SAMPLES);
    if (sample.length === 0) {
      const raw = c.rawRows("/markets");
      if (raw > 0 && listing.rows.length === 0) {
        c.fail(
          "wipeout_list_unparsed",
          `gamma 给了 ${raw} 行已结算的市场,结算清零记录一行也没认出来:closed、closedTime 或 conditionId 的形状可能变了`,
        );
      } else {
        c.warn(
          "wipeout_no_sample",
          `近 12 小时的结算列表里没有结算满 30 分钟、累计成交 $100,000 以上、一赢一输的市场(列表 ${listing.rows.length} 行,该记的 ${due.length} 个):这一轮没验到已结算市场的持有人`,
        );
      }
      return;
    }

    const sides: LosingSide[] = [];
    for (const m of sample) {
      try {
        sides.push(
          summarizeLosingSide(await fetchClosedHolders(m.conditionId, cacheBust()), m),
        );
      } catch {
        // 非 2xx、超时:请求层已经报了,接着试下一个。
      }
    }
    const g = c.firstRow("/holders");
    c.requireKeys(g, ["token_id", "holders"], "/v2/holders 的分组");
    const hs = g?.holders;
    const first = Array.isArray(hs) ? hs[0] : null;
    if (first && typeof first === "object") {
      c.requireKeys(
        first as Record<string, unknown>,
        ["proxy_wallet", "amount", "outcome_index", "entry_cost_usdc", "current_value"],
        "/v2/holders(include_pnl=true)的持有人行",
      );
    }
    if (sides.length === 0) return;

    const readings = sides.flatMap((s) => (s.ok ? [s.reading] : []));
    const reasons = sides.flatMap((s) => (s.ok ? [] : [s.reason]));
    const listed = readings.filter((r) => r.holders > 0);
    const costed = listed.filter((r) => r.costHolders > 0);
    if (costed.length > 0) {
      const r = costed[0];
      c.info(
        `${sides.length} 个已结算的市场里 ${costed.length} 个读到了输的一侧的持有人和建仓成本(例:${r.holders} 人,其中 ${r.costHolders} 人有成本,合计 ${fmtUsd(r.cost)})`,
      );
      if (reasons.length > 0) {
        c.warn(
          `wipeout_partial:${[...new Set(reasons)].sort().join(",")}`,
          `另有 ${reasons.length} 个没读成(${reasons.join("、")}):记录里这样的市场会晚记,或者记成没有名单`,
        );
      }
      return;
    }
    if (listed.length > 0) {
      c.fail(
        "wipeout_cost_gone",
        `${listed.length} 个已结算的市场输的一侧还列着持有人,但没有一个带建仓成本(entry_cost_usdc):结算清零记录的成本会全是 0`,
      );
    } else if (reasons.includes("unsettled")) {
      c.fail(
        "wipeout_unsettled",
        "结算满 30 分钟的市场,持有人接口还把输的一侧标着不低的现值:结算清零记录会一直等着不记",
      );
    } else if (readings.length > 0) {
      c.fail(
        "wipeout_losers_gone",
        `${readings.length} 个已结算的市场,持有人接口只给了赢的一侧,输的一侧一个人都没有:上游可能不再保留输的一侧,结算清零记录要改回结算前存快照`,
      );
    } else if (reasons.every((r) => r === "empty")) {
      c.fail(
        "wipeout_holders_gone",
        "持有人接口对已结算的市场一边都不给了:结算清零记录要改回结算前存快照",
      );
    } else {
      c.fail(
        "wipeout_mismatch",
        "持有人接口给的分组和 gamma 的 clobTokenIds、结果序号对不上:认不出哪一侧是输的",
      );
    }
  },
};

const oiProbe: Probe = {
  id: "oi",
  group: "data-api",
  label: "GET /v2/oi · 未平仓量",
  needs: ["market"],
  async run(c) {
    const v = await fetchOiValue(c.fx.market!.conditionId, cacheBust());
    c.requireKeys(c.firstRow(), ["condition_id", "value"], "/v2/oi 的行");
    if (v == null) {
      if (c.rawRows() > 0) {
        c.fail("oi_unparsed", "有返回,但读不出这个市场的 value:未平仓量快照会断");
      } else {
        c.warn("oi_empty", "上游没有这个市场的未平仓量行");
      }
    } else if (v <= 0) {
      c.warn("oi_zero", "刚有大额买单的市场,未平仓量读成 0");
    } else {
      c.info(`未平仓量 ${fmtUsd(v)}`);
    }
  },
};

const globalOiProbe: Probe = {
  id: "oi-global",
  group: "data-api",
  label: "GET /v2/oi(不带市场) · 全站未平仓量",
  async run(c) {
    const v = await fetchGlobalOi(cacheBust());
    if (v == null) {
      if (c.exchanges.some((e) => e.status === 200)) {
        c.fail(
          "oi_global_missing",
          "答了,但没有 condition_id 为 GLOBAL 的那一行(或者读不出它的 value):全站未平仓量曲线会断",
        );
      }
    } else if (v < 1_000_000) {
      c.warn("oi_global_small", `全站未平仓量只有 ${fmtUsd(v)},不像全站的数`);
    } else {
      c.info(`全站未平仓量 ${fmtUsd(v)}`);
    }
  },
};

const resolutionsProbe: Probe = {
  id: "resolutions",
  group: "data-api",
  label: "GET /v2/resolutions · 结算进度",
  needs: ["resolved"],
  async run(c) {
    const st = await fetchResolution(c.fx.resolved!.conditionId);
    c.requireKeys(c.firstRow(), ["condition_id", "status"], "/v2/resolutions 的行");
    if (st == null) {
      if (c.rawRows() > 0) {
        c.fail("resolution_unparsed", "有返回,但读不出这个市场的结算状态:结算雷达会空白");
      } else {
        c.warn("resolution_empty", "大赢家榜上已结算的市场,结算接口查不到");
      }
    } else if (st.phase !== "resolved") {
      c.warn(
        "resolution_phase",
        `大赢家榜说已结算,结算接口说「${st.status}」:两个来源对不上`,
      );
    } else {
      c.info(`已结算(${st.status})`);
    }
  },
};

// V2 市场走 UMA 结算的那一段(下一轮脑暴 W4,2026-12-11):/v2/resolutions 的行上多一个 uma 对象
// (当前这一轮的请求、提议、质疑,lib/resolutions.ts toUma)。新版市场的顶层 status 在 UMA 结清前
// 不动,本站的阶段要从 uma 推,挑战期截止读 uma.proposal.expires_at。每天验一遍:近一天结算的
// 市场里(涨跌盘走 Chainlink,不看)挑最多 12 个逐个问,带 uma 的看字段还在不在、本站读不读得出。
const UMA_PROBE_MAX = 12;
const UMA_KEYS = ["state", "proposal_count", "dispute_count", "proposal"] as const;

const resolutionsUmaProbe: Probe = {
  id: "resolutions-uma",
  group: "data-api",
  label: "GET /v2/resolutions · 新版市场的 UMA 一轮(结算进度、日历的挑战期截止)",
  timeoutMs: 120_000,
  async run(c) {
    const closed = await fetchRecentlyClosedMarkets({
      sinceSec: c.nowSec - 86_400,
      maxMarkets: 100,
      pageSize: 100,
      maxPages: 1,
    });
    const picks = closed
      .filter((m) => !/up or down/i.test(m.title))
      .slice(0, UMA_PROBE_MAX);
    if (picks.length === 0) {
      c.info("近一天没有新结算的市场(涨跌盘除外),这一轮没验");
      return;
    }
    let withUma = 0;
    const states = new Map<string, number>();
    let sample: string | null = null;
    for (const m of picks) {
      const res = await fetchWithRetry(
        dataApiV2Url("/resolutions", { condition: m.conditionId }),
        {
          attempts: 2,
          timeoutMs: 10_000,
          headers: { "User-Agent": "polymarket-whalewatch" },
          label: "canary",
        },
      );
      if (!res.ok) continue; // 请求层发现会报
      const body = (await res.json()) as { data?: Record<string, unknown>[] };
      const row = Array.isArray(body?.data) ? body.data[0] : undefined;
      const uma = row?.uma;
      if (uma == null || typeof uma !== "object") continue;
      withUma += 1;
      const u = uma as Record<string, unknown>;
      const state = typeof u.state === "string" ? u.state : "(没给)";
      states.set(state, (states.get(state) ?? 0) + 1);
      if (sample == null) {
        const keys = (o: unknown) =>
          o && typeof o === "object" ? Object.keys(o).sort().join(",") : String(o);
        sample = `「${m.title}」status ${String(row?.status)}:uma{${keys(u)}};proposal{${keys(u.proposal)}};dispute{${keys(u.dispute)}}`;
        const miss = UMA_KEYS.filter((k) => !(k in u));
        if (miss.length > 0) {
          c.fail(
            `missing:uma.${miss.join(",uma.")}`,
            `uma 对象缺字段 ${miss.join("、")}:本站的阶段和挑战期截止要读它们`,
          );
        }
      }
      const parsed = parseResolutionRows(body).get(m.conditionId.toLowerCase());
      if (!parsed?.uma) {
        c.fail(
          "uma_unparsed",
          `「${m.title}」上游给了 uma 对象,本站读出来是空的:字段形状可能变了`,
        );
        break;
      }
      const p = u.proposal as Record<string, unknown> | null | undefined;
      if (p && p.expires_at != null && parsed.uma.challengeEndsAt == null) {
        c.warn(
          "uma_expiry_unread",
          `「${m.title}」提议带 expires_at(${String(p.expires_at)}),本站读不出挑战期截止`,
        );
      }
    }
    c.info(
      `近一天结算的 ${closed.length} 个市场里问了 ${picks.length} 个,${withUma} 个带 uma${
        withUma > 0
          ? `(state:${[...states].map(([k, n]) => `${k} ${n}`).join("、")})`
          : ""
      }${sample ? `;${sample}` : ""}`,
    );
  },
};

const fineSeriesProbe: Probe = {
  id: "prices-history-v2",
  group: "data-api",
  label: "GET /v2/prices-history · 1 分钟价格(复盘)",
  needs: ["market"],
  async run(c) {
    const { points } = await fetchFineSeries(
      c.fx.market!.tokenId,
      c.nowSec - 2 * 3600,
      null,
    );
    c.requireKeys(c.firstRow(), ["timestamp", "price"], "/v2/prices-history 的行");
    c.expectRows(points.length, "价格点");
    const bad = points.filter((p) => !isEpochSec(p.t, c.nowSec));
    if (bad.length > 0) {
      c.fail(
        "fine_units",
        `${bad.length}/${points.length} 个点的时间戳不是秒(例:${bad[0].t})`,
      );
    }
    if (points.length > 0) c.info(`近 2 小时 ${points.length} 个点`);
  },
};

const combosProbe: Probe = {
  id: "combos",
  group: "data-api",
  label: "GET /v2/positions/combos + /v2/activity/combos · 组合单的腿",
  async run(c) {
    const res = await fetchWithRetry(
      tradesPageUrl({ minUsd: COMBO_MIN_USD }, null, 250),
      {
        timeoutMs: 12_000,
        headers: { "User-Agent": "polymarket-whalewatch" },
        label: "canary",
      },
    );
    if (!res.ok) return; // 请求层发现会报
    const fills = parseComboRows(readV2Page(await res.json()).rows);
    const fill =
      fills.find((f) => f.ts <= c.nowSec - FIXTURE_MIN_AGE_SEC) ?? null;
    if (!fill) {
      c.info(
        `最新一页 ≥${fmtUsd(COMBO_MIN_USD)} 的成交里没有 15 分钟以前的组合单(一共 ${fills.length} 笔),这次没查腿`,
      );
      return;
    }
    try {
      const d = await fetchComboDetail(fill.wallet, fill.comboId, {
        cacheBust: cacheBust(),
      });
      c.info(`组合单 ${d.legs.length} 条腿(取自 ${d.source === "activity" ? "活动" : "持仓"}接口)`);
    } catch (e) {
      if (errorMessage(e) === "no legs yet") {
        c.warn(
          "combo_no_legs",
          "两个组合单接口都答了,但解析不出腿:腿的字段可能变了",
        );
        return;
      }
      throw e;
    }
  },
};

// 结算说明(下一轮脑暴 W3,2026-12-11):引擎每 10 分钟按 id 从新到旧读 gamma
// /market-clarifications 的第一页(lib/clarifications.ts),对不上市场的按 id 问 gamma /markets。
// 这里每天验一遍:字段还在、order=id&ascending=false 真的从新到旧、按 id 查市场查得到,
// 顺带记下最近一天、一周贴了多少条和 state 的分布(推送量就看它)。
const CLARIFY_KEYS = ["id", "marketId", "content"] as const;

const clarificationsProbe: Probe = {
  id: "market-clarifications",
  group: "gamma",
  label: "GET /market-clarifications · 结算说明(市场卡、个人规则)",
  async run(c) {
    const rows = await fetchClarificationsPage(0);
    c.requireKeys(c.firstRow(), CLARIFY_KEYS, "gamma /market-clarifications 的行");
    c.expectRows(rows.length, "结算说明");
    if (rows.length === 0) return;
    const ids = rows.map((r) => r.id);
    const sorted = ids.every((id, i) => i === 0 || ids[i - 1] > id);
    if (!sorted) {
      c.warn(
        "clarify_order",
        `order=id&ascending=false 没按 id 从新到旧排(前几条 id:${ids.slice(0, 5).join(", ")}):引擎「碰到存过的就停」会漏读`,
      );
    }
    const states = new Map<string, number>();
    for (const r of rows) {
      const k = r.state ?? "(没给)";
      states.set(k, (states.get(k) ?? 0) + 1);
    }
    const posted = (r: (typeof rows)[number]) => r.txAt ?? r.createdAt;
    const within = (sec: number) =>
      rows.filter((r) => {
        const t = posted(r);
        return t != null && t >= c.nowSec - sec;
      }).length;
    const newest = rows
      .map(posted)
      .filter((t): t is number => t != null)
      .reduce((a, b) => Math.max(a, b), 0);
    const hidden = rows.filter((r) => r.showInFrontend === false).length;
    const visible = rows.filter(isVisible).length;
    const withMarket = rows.filter((r) => r.marketId != null).length;
    c.info(
      `第一页 ${rows.length} 条(id ${ids[ids.length - 1]}–${ids[0]}${sorted ? ",从新到旧" : ""}),最新一条贴于 ${newest > 0 ? isoMinute(newest) : "未知"};近 24 小时 ${within(86_400)} 条,近 7 天 ${within(7 * 86_400)} 条;state:${[...states].map(([k, n]) => `${k} ${n}`).join("、")};showInFrontend=false ${hidden} 条;本站算看得见的 ${visible} 条;带 marketId 的 ${withMarket} 条`,
    );
    const marketIds = [
      ...new Set(
        rows.map((r) => r.marketId).filter((v): v is number => v != null),
      ),
    ].slice(0, 5);
    if (marketIds.length === 0) {
      c.warn("clarify_no_market_id", "第一页没有一条带 marketId:说明对不上市场");
      return;
    }
    const eventOf = new Map<number, number>();
    for (const r of rows) {
      if (r.marketId != null && r.eventId != null) eventOf.set(r.marketId, r.eventId);
    }
    const byId = await lookupMarketIds(marketIds);
    const found =
      byId.size < marketIds.length ? await lookupMarketIds(marketIds, eventOf) : byId;
    if (found.size === 0) {
      c.warn(
        "clarify_lookup",
        `按 id 问 gamma /markets(${marketIds.join(", ")})一个都没查到,按事件 id 问 /events 也没有:不在行情快照里的市场对不上`,
      );
    } else {
      c.info(
        `按 id 问 gamma /markets:${marketIds.length} 个里查到 ${byId.size} 个` +
          (found.size > byId.size ? `,按事件 id 问 /events 又补到 ${found.size - byId.size} 个` : ""),
      );
    }
  },
};

const gammaMarketProbe: Probe = {
  id: "gamma-market",
  group: "gamma",
  label: "GET /markets/keyset?condition_ids= · 市场元数据",
  needs: ["market"],
  async run(c) {
    const m = c.fx.market!;
    const meta = findMeta(await fetchMarketMeta([m.conditionId]), m.conditionId);
    c.requireKeys(c.firstRow(), GAMMA_MARKET_KEYS, "gamma /markets/keyset 的行");
    if (!meta) {
      if (c.exchanges.some((e) => e.status === 200)) {
        c.fail(
          "gamma_market_missing",
          "gamma(连 closed=true 一起)查不到成交流里的市场:元数据、结算都会缺",
        );
      }
      return;
    }
    if (meta.outcomes.length < 2) {
      c.fail("gamma_outcomes", `outcomes 只读出 ${meta.outcomes.length} 个`);
    }
    if (meta.outcomePrices.some((p) => !(p >= 0 && p <= 1))) {
      c.fail(
        "gamma_prices",
        `outcomePrices 读出了 0–1 以外的值:${meta.outcomePrices.join(", ")}`,
      );
    }
    if (meta.clobTokenIds.length !== meta.outcomes.length) {
      c.fail(
        "gamma_token_count",
        `clobTokenIds 有 ${meta.clobTokenIds.length} 个,outcomes 有 ${meta.outcomes.length} 个:反向对照会找错 token`,
      );
    } else if (!meta.clobTokenIds.includes(m.tokenId)) {
      c.fail(
        "gamma_token_mismatch",
        "clobTokenIds 里找不到成交流给的 token_id:两个来源的 token 对不上",
      );
    }
    if (meta.outcomes.length === 2) {
      const sum = meta.outcomePrices.reduce((s, p) => s + p, 0);
      if (!(sum > 0.9 && sum < 1.1)) {
        c.warn("gamma_price_sum", `二元市场的 outcomePrices 加起来是 ${sum.toFixed(3)}`);
      }
    }
  },
};

const gammaClosedProbe: Probe = {
  id: "gamma-market-closed",
  group: "gamma",
  label: "GET /markets/keyset?closed=true · 已结算市场(结算判定用)",
  needs: ["resolved"],
  async run(c) {
    const r = c.fx.resolved!;
    const meta = findMeta(await fetchMarketMeta([r.conditionId]), r.conditionId);
    if (!meta) {
      if (c.exchanges.some((e) => e.status === 200)) {
        c.fail(
          "gamma_closed_missing",
          "gamma(连 closed=true 一起)查不到大赢家榜上已结算的市场:结算回填会卡住",
        );
      }
      return;
    }
    const resolvedLongAgo = r.resolvedAt <= c.nowSec - 86_400;
    if (!meta.closed) {
      if (resolvedLongAgo) {
        c.warn(
          "gamma_not_closed",
          `大赢家榜说 ${isoMinute(r.resolvedAt)} UTC 已结算,gamma 的 closed 还是 false:本站的结算判定看的是 closed`,
        );
      } else {
        c.info("gamma 还没标 closed(结算不到一天,可能还在走流程)");
      }
      return;
    }
    const decided =
      meta.outcomePrices.some((p) => p >= 0.99) ||
      (meta.outcomePrices.length > 0 &&
        meta.outcomePrices.every((p) => Math.abs(p - 0.5) < 0.01));
    if (!decided) {
      c.warn(
        "gamma_closed_prices",
        `closed 了,但 outcomePrices 还不是终局价:${meta.outcomePrices.join(", ")}`,
      );
    } else {
      c.info("closed,outcomePrices 是终局价");
    }
  },
};

const gammaNegRiskProbe: Probe = {
  id: "gamma-negrisk",
  group: "gamma",
  label: "GET /markets/keyset negRisk · 负风险标记(未平仓量快照用)",
  needs: ["market"],
  async run(c) {
    const cid = c.fx.market!.conditionId;
    const flags = await fetchNegRiskFlags([cid]);
    if (typeof flags[cid] !== "boolean") {
      if (c.exchanges.some((e) => e.status === 200)) {
        c.fail("negrisk_missing", "读不出这个市场的 negRisk 布尔:未平仓量快照会把负风险盘当普通盘");
      }
    } else {
      c.info(`negRisk = ${flags[cid]}`);
    }
  },
};

/** 全市场快照每一行都要读的字段(lib/marketSnapshot.ts)。 */
export const GAMMA_TOP_LIST_KEYS = [
  "conditionId",
  "outcomes",
  "outcomePrices",
  "volume24hr",
  "volumeNum",
  "events",
] as const;

/**
 * 按 24h 成交排序的那两页读回来之后,看快照要用的东西还在不在:顺序、游标、默认只回
 * 开着的、每个字段读得出的比例。纯函数,探针和测试共用。
 */
export function topListFindings(read: TopMarketsRead): Finding[] {
  const out: Finding[] = [];
  const add = (severity: Severity, code: string, message: string) =>
    out.push({ severity, code, message });
  if (read.error) {
    add("fail", "top_list_error", `没读完:${read.error}`);
  }
  if (read.closed > 0) {
    add(
      "fail",
      "top_list_closed",
      `不带 closed 也回了 ${read.closed} 个已关闭的市场:默认不再是只回开着的,快照里开着的市场会被挤掉`,
    );
  }
  if (read.unreadable > 0) {
    add(
      "warn",
      "top_list_unreadable",
      `${read.unreadable} 行没有合法的 conditionId,快照会丢掉它们`,
    );
  }
  const rows = read.rows;
  const n = rows.length;
  if (n === 0) return out;
  if (read.duplicates > n * 0.1) {
    add(
      "fail",
      "top_list_cursor",
      `${read.raw} 行里有 ${read.duplicates} 行和前面的页重复:游标可能没生效`,
    );
  }
  // 顺序:相邻两行后一行明显比前一行大的次数。两页之间成交额在变,零星几个不算。
  let inversions = 0;
  for (let i = 1; i < n; i++) {
    const a = rows[i - 1].vol24;
    const b = rows[i].vol24;
    if (a != null && b != null && b > a * 1.05) inversions++;
  }
  if (inversions > n * 0.1) {
    add(
      "fail",
      "top_list_order",
      `${n} 行里有 ${inversions} 处不是从大到小:order=volume24hr 可能不认了`,
    );
  }
  const share = (pick: (r: TopMarketsRead["rows"][number]) => boolean) =>
    rows.filter(pick).length / n;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const must: [string, string, number][] = [
    ["price", "价格(outcomePrices)", share((r) => r.price != null)],
    ["vol24", "24h 成交(volume24hr)", share((r) => r.vol24 != null)],
    ["vol_total", "累计成交(volumeNum)", share((r) => r.volTotal != null)],
    ["event", "所属事件(events[0].slug)", share((r) => r.eventSlug != null)],
    ["outcomes", "结果名(outcomes)", share((r) => r.outcome0 != null)],
  ];
  for (const [code, what, got] of must) {
    if (got < 0.9) {
      add(
        "fail",
        `top_list_field:${code}`,
        `只有 ${pct(got)} 的行读得出${what}:快照的这一列会大面积是空的`,
      );
    }
  }
  const nice: [string, string, number, number][] = [
    ["liq", "流动性(liquidityNum)", share((r) => r.liq != null), 0.5],
    ["spread", "价差(spread)", share((r) => r.spread != null), 0.5],
    ["end", "截止时刻(endDate)", share((r) => r.endTs != null), 0.5],
    ["event_oi", "事件未平仓量(events[0].openInterest)", share((r) => r.eventOi != null), 0.5],
    ["ch24h", "24h 价格变化(oneDayPriceChange)", share((r) => r.ch24h != null), 0.3],
    ["uma", "UMA 结算进度(umaResolutionStatuses)", share((r) => r.umaStatus != null), 0.8],
  ];
  for (const [code, what, got, min] of nice) {
    if (got < min) {
      add(
        "warn",
        `top_list_field:${code}`,
        `只有 ${pct(got)} 的行读得出${what}`,
      );
    }
  }
  // 持仓奖励(下一轮脑暴 W5):/yield 的持仓奖励表和尾盘表的奖励一列靠 holdingRewardsEnabled。
  const rewardKnown = share((r) => r.holdingRewards != null);
  const rewarded = rows.filter((r) => r.holdingRewards === true).length;
  if (rewardKnown < 0.5) {
    add(
      "warn",
      "top_list_field:holding_rewards",
      `只有 ${pct(rewardKnown)} 的行带持仓奖励标记(holdingRewardsEnabled):/yield 的持仓奖励表会是空的`,
    );
  }
  const withFees = rows.filter((r) => r.feesEnabled);
  const priced = withFees.filter((r) => r.feeRate != null).length;
  if (withFees.length > 0 && priced < withFees.length * 0.9) {
    add(
      "warn",
      "top_list_fees",
      `${withFees.length} 个收费的市场里只有 ${priced} 个读得出费率(feeSchedule)`,
    );
  }
  const first = rows[0].vol24;
  const last = rows[n - 1].vol24;
  add(
    "info",
    "info",
    `前 ${n} 个开着的市场(${read.pages} 页):24h 成交第 1 名 ${first == null ? "—" : fmtUsd(first)},` +
      `第 ${n} 名 ${last == null ? "—" : fmtUsd(last)};${rows.filter((r) => r.shortWindow).length} 个短周期盘,` +
      `${withFees.length} 个收费,${rows.filter((r) => r.eventOi != null).length} 个带事件未平仓量,` +
      `${rewarded} 个开了持仓奖励`,
  );
  return out;
}

const gammaTopListProbe: Probe = {
  id: "gamma-top-list",
  group: "gamma",
  label: "GET /markets/keyset?order=volume24hr · 全市场快照(前两页)",
  async run(c) {
    // 引擎一轮读 10 页;这里读两页,够验顺序、游标和字段。
    const read = await readTopMarkets({ maxPages: 2 });
    c.requireKeys(
      c.firstRow(),
      GAMMA_TOP_LIST_KEYS,
      "按 24h 成交排序的市场行",
    );
    c.expectRows(read.rows.length, "按 24h 成交排序的市场");
    for (const f of topListFindings(read)) c.add(f.severity, f.code, f.message);
  },
};

const gammaEventsProbe: Probe = {
  id: "gamma-events",
  group: "gamma",
  label: "GET /events/keyset?slug= · 事件分类",
  needs: ["market"],
  async run(c) {
    const slug = c.fx.market!.eventSlug;
    if (!slug) {
      c.info("取样成交没带 event_slug,这次没查");
      return;
    }
    const cats = await fetchEventCategories([slug]);
    c.requireKeys(c.firstRow(), ["slug", "tags", "markets"], "gamma /events/keyset 的行");
    const got = cats[slug];
    if (got && got.category === "") {
      c.info("这个事件没有分类标签");
    } else if (got) {
      c.info(`分类「${got.category}${got.subcategory ? ` / ${got.subcategory}` : ""}」`);
    }
  },
};

const gammaClosedFeedProbe: Probe = {
  id: "gamma-closed-feed",
  group: "gamma",
  label: "GET /markets/keyset?closed=true&order=closedTime · 新结算的市场(早赢家发现)",
  async run(c) {
    const markets = await fetchRecentlyClosedMarkets({
      sinceSec: c.nowSec - 6 * 3600,
      maxMarkets: 100,
      pageSize: 100,
      maxPages: 1,
    });
    c.requireKeys(
      c.firstRow(),
      ["conditionId", "closedTime", "outcomePrices", "outcomes"],
      "gamma /markets/keyset 已结算的行",
    );
    c.expectRows(markets.length, "新结算的市场", { strict: false });
    const bad = markets.filter(
      (m) => !isEpochSec(m.closedTimeSec, c.nowSec),
    );
    if (bad.length > 0) {
      c.fail(
        "closed_time_units",
        `${bad.length}/${markets.length} 个 closedTime 读出来不对(例:${bad[0].closedTimeSec})`,
      );
    }
    for (let i = 1; i < markets.length; i++) {
      if (markets[i].closedTimeSec > markets[i - 1].closedTimeSec) {
        c.fail(
          "closed_order",
          "order=closedTime&ascending=false 没按结算时间倒序:早赢家扫描会提前停",
        );
        break;
      }
    }
  },
};

const gammaSlugProbe: Probe = {
  id: "gamma-slug",
  group: "gamma",
  label: "GET /markets/keyset?slug= · 链接解析(市场卡、bot)",
  needs: ["market"],
  async run(c) {
    const m = c.fx.market!;
    const r = await resolveMarketInput(m.slug);
    if (r.kind === "cid") {
      if (r.conditionId.toLowerCase() !== m.conditionId) {
        c.fail("slug_mismatch", "用 slug 解析到的不是成交流里的那个市场");
      }
    } else if (r.kind === "error") {
      c.fail("slug_error", `用 slug 解析不到市场:${r.message}`);
    } else {
      c.fail("slug_ambiguous", "市场 slug 解析成了一串候选:按 slug 精确查不灵了");
    }
  },
};

const gammaUpdownProbe: Probe = {
  id: "gamma-updown",
  group: "gamma",
  label: "GET /events/keyset?slug=btc-updown-… · 涨跌盘发现",
  async run(c) {
    const targets = (["5m", "15m"] as const).map((d) => ({
      coin: "btc",
      duration: d,
      windowStart: windowStart(c.nowSec, d),
    }));
    const { found, missing } = await discoverMarkets(targets);
    for (const slug of missing) {
      c.fail(
        "updown_missing",
        `当前窗口 ${slug} 没找到,或核对没过(slug 格式、outcomes、起止时间):涨跌模拟单会停`,
      );
    }
    const fiveMin = found.find((f) => f.duration === "5m") ?? found[0];
    if (fiveMin) c.fx.updownToken = fiveMin.upToken;
  },
};

// ------------------------------------------------------------- gamma 新旧并排

/**
 * 并排比对时比的市场字段:本站会读、两次请求之间不会变的那些。价格、成交量、
 * 流动性随时在变,不比(已结算市场的终局价不变,单独加上)。
 */
export const GAMMA_STABLE_MARKET_KEYS = [
  "conditionId",
  "question",
  "slug",
  "outcomes",
  "clobTokenIds",
  "closed",
  "negRisk",
  "endDate",
  "closedTime",
  "createdAt",
  "eventStartTime",
  "gameStartTime",
  "feesEnabled",
  "feeType",
  "feeSchedule",
  "umaResolutionStatuses",
] as const;

/** 涨跌盘事件里嵌着的市场:发现涨跌盘要读的字段。 */
const GAMMA_NESTED_MARKET_KEYS = [
  "slug",
  "outcomes",
  "clobTokenIds",
  "eventStartTime",
  "endDate",
  "feesEnabled",
  "feeSchedule",
] as const;

/** 新结算市场的第一页,两边重合不到这个比例记提醒(两次请求之间会有新结算挤进来)。 */
const FEED_MIN_OVERLAP = 0.8;

function canon(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/**
 * 比较用的规范写法:本站读出来一样的,写法不同不算不同 —— JSON 字符串里的
 * 数组先解开(本站的 jsonArr 两种都认)、对象键排序、时间字段读成秒(两种时间
 * 格式 parseGammaTs 都认)、缺字段和 null 一样(本站都当「没有」)。
 */
export function canonicalField(key: string, v: unknown): string {
  if (typeof v === "string") {
    if (/(Date|Time|At)$/.test(key)) {
      const sec = parseGammaTs(v);
      if (sec != null) return `t:${sec}`;
    }
    const t = v.trim();
    if (t.startsWith("[") || t.startsWith("{")) {
      try {
        return canon(JSON.parse(t));
      } catch {
        // 不是 JSON:原样比
      }
    }
  }
  return canon(v);
}

/** 两行里不一样的字段(`keys` 之内)。 */
export function diffFields(
  a: GammaRow,
  b: GammaRow,
  keys: readonly string[],
): string[] {
  return keys.filter(
    (k) => canonicalField(k, a[k]) !== canonicalField(k, b[k]),
  );
}

const lc = (v: unknown): string =>
  typeof v === "string" ? v.toLowerCase() : "";

function byKey(rows: GammaRow[], key: string): Map<string, GammaRow> {
  const out = new Map<string, GammaRow>();
  for (const r of rows) {
    const k = lc(r[key]);
    if (k && !out.has(k)) out.set(k, r);
  }
  return out;
}

function nested(ev: GammaRow, key: "tags" | "markets"): GammaRow[] {
  const v = ev[key];
  return Array.isArray(v)
    ? v.filter(
        (x): x is GammaRow =>
          x !== null && typeof x === "object" && !Array.isArray(x),
      )
    : [];
}

/**
 * 同一份事件两边比:标签(按原顺序:二级分类按标签顺序取)、嵌着的市场、
 * 嵌着的市场里涨跌盘要读的字段。回不一样的地方的名字。
 */
export function diffEvents(k: GammaRow, l: GammaRow): string[] {
  const out = diffFields(k, l, ["id", "slug", "closed"]);
  const labels = (ev: GammaRow) => nested(ev, "tags").map((t) => t.label);
  if (canon(labels(k)) !== canon(labels(l))) out.push("tags");
  const km = byKey(nested(k, "markets"), "conditionId");
  const lm = byKey(nested(l, "markets"), "conditionId");
  if (canon([...km.keys()].sort()) !== canon([...lm.keys()].sort())) {
    out.push("markets");
  }
  const fields = new Set<string>();
  for (const [cid, a] of km) {
    const b = lm.get(cid);
    if (!b) continue;
    for (const f of diffFields(a, b, GAMMA_NESTED_MARKET_KEYS)) fields.add(f);
  }
  for (const f of [...fields].sort()) out.push(`markets.${f}`);
  return out;
}

const fmtList = (xs: string[], max = 3): string =>
  xs.length <= max
    ? xs.join("、")
    : `${xs.slice(0, max).join("、")} 等 ${xs.length} 个`;

const shortId = (cid: string): string =>
  cid.length > 12 ? `${cid.slice(0, 10)}…` : cid;

/** 对照探针自己的请求:不重试太多次,答不上来回 null(请求层发现会报)。 */
async function gammaGet(url: string): Promise<unknown> {
  try {
    const res = await fetchWithRetry(url, {
      attempts: 2,
      timeoutMs: 15_000,
      headers: { "User-Agent": "polymarket-whalewatch" },
      label: "canary_gamma_diff",
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

interface BothSides {
  keyset: { rows: GammaRow[]; nextCursor: string | null } | null;
  legacy: GammaRow[] | null;
}

/** 同一个查询两边各问一次。形状认不出记提醒;没答上来由请求层报。 */
async function bothSides(
  c: ProbeCtx,
  kind: GammaKind,
  params: GammaParams,
): Promise<BothSides> {
  const kBody = await gammaGet(keysetUrl(kind, params));
  const lBody = await gammaGet(legacyUrl(kind, params));
  const keyset = kBody == null ? null : readKeysetPage(kind, kBody);
  const legacy = lBody == null ? null : readLegacyRows(lBody);
  if (kBody != null && !keyset) {
    c.warn(
      `keyset_shape:${kind}`,
      `/${kind}/keyset 答的形状认不出(不是 {${kind}: [...]})`,
    );
  }
  if (lBody != null && !legacy) {
    c.warn(`legacy_shape:${kind}`, `旧的 /${kind} 答的形状认不出(不是数组)`);
  }
  return { keyset, legacy };
}

/**
 * 两边按同一批 id 查回来的市场比一比。keyset 少回了 → 失败:本站现在走 keyset,
 * 这些市场的元数据、结算会缺。多回了、字段不一样 → 提醒。
 */
function compareMarkets(
  c: ProbeCtx,
  what: string,
  side: string,
  k: GammaRow[],
  l: GammaRow[],
  keys: readonly string[],
): void {
  const km = byKey(k, "conditionId");
  const lm = byKey(l, "conditionId");
  const missing = [...lm.keys()].filter((id) => !km.has(id));
  const extra = [...km.keys()].filter((id) => !lm.has(id));
  if (missing.length > 0) {
    c.fail(
      `keyset_diff:${what}_missing`,
      `${side}:旧路由回了、keyset 没回的市场 ${missing.length} 个(${fmtList(missing.map(shortId))}):本站现在走 keyset,这些市场会缺元数据`,
    );
  }
  if (extra.length > 0) {
    c.warn(
      `keyset_diff:${what}_extra`,
      `${side}:keyset 多回了 ${extra.length} 个旧路由没有的市场(${fmtList(extra.map(shortId))})`,
    );
  }
  const fields = new Set<string>();
  for (const [id, a] of km) {
    const b = lm.get(id);
    if (b) for (const f of diffFields(a, b, keys)) fields.add(f);
  }
  if (fields.size > 0) {
    const list = [...fields].sort();
    c.warn(
      `keyset_diff:${what}_fields:${list.join(",")}`,
      `${side}:同一个市场两边的 ${list.join("、")} 不一样`,
    );
  }
}

const gammaKeysetDiffProbe: Probe = {
  id: "gamma-keyset-diff",
  group: "gamma",
  label: "gamma keyset 版与旧路由并排比对(同一个查询两边各问一次)",
  needs: ["market"],
  // 旧路由是兜底,挂了只提醒(请求层);两边对不上的判定见各条。
  soft: true,
  legacyGamma: true,
  async run(c) {
    const m = c.fx.market!;
    const notes: string[] = [];

    // 1. 按一批 condition_ids 查开着的市场(元数据、负风险标记、证据回填都这么查)
    const ids = c.fx.openCids?.length ? c.fx.openCids : [m.conditionId];
    const open = await bothSides(c, "markets", {
      condition_ids: ids,
      limit: KEYSET_MAX_LIMIT,
    });
    if (open.keyset && open.legacy) {
      compareMarkets(
        c,
        "open",
        `按 ${ids.length} 个 condition_ids 查`,
        open.keyset.rows,
        open.legacy,
        GAMMA_STABLE_MARKET_KEYS,
      );
      notes.push(
        `${ids.length} 个 condition_ids:keyset 回 ${open.keyset.rows.length} 个、旧路由回 ${open.legacy.length} 个`,
      );
    }

    // 2. 已结算的市场(closed=true;结算判定、结算回填)
    const r = c.fx.resolved;
    if (r) {
      const closed = await bothSides(c, "markets", {
        condition_ids: [r.conditionId],
        closed: true,
        limit: KEYSET_MAX_LIMIT,
      });
      if (closed.keyset && closed.legacy) {
        // 已结算市场的终局价不会再变,一起比。
        compareMarkets(
          c,
          "closed",
          "按 id 查已结算市场",
          closed.keyset.rows,
          closed.legacy,
          [...GAMMA_STABLE_MARKET_KEYS, "outcomePrices"],
        );
      }
    } else {
      notes.push("没有已结算市场的夹具,结算查询这次没比");
    }

    // 3. 按市场 slug 查(市场卡、bot 的链接解析)
    const bySlug = await bothSides(c, "markets", { slug: m.slug });
    if (bySlug.keyset && bySlug.legacy) {
      const cidOf = (rows: GammaRow[]) =>
        lc(byKey(rows, "slug").get(m.slug.toLowerCase())?.conditionId);
      const kCid = cidOf(bySlug.keyset.rows);
      const lCid = cidOf(bySlug.legacy);
      if (lCid && !kCid) {
        c.fail("keyset_diff:slug_missing", "按市场 slug 查:旧路由查得到、keyset 查不到");
      } else if (kCid !== lCid) {
        c.warn("keyset_diff:slug", "按市场 slug 查:两边回的不是同一个市场");
      }
    }

    // 4. 按一批事件 slug 查(事件分类按 20 个一批;涨跌盘发现、链接解析按一个)
    const updown = slugFor("btc", "5m", windowStart(c.nowSec, "5m"));
    const slugs = [...new Set([m.eventSlug, updown].filter((x) => x !== ""))];
    const events = await bothSides(c, "events", {
      slug: slugs,
      limit: KEYSET_MAX_LIMIT,
    });
    if (events.keyset && events.legacy) {
      const ke = byKey(events.keyset.rows, "slug");
      const le = byKey(events.legacy, "slug");
      const missing = [...le.keys()].filter((s) => !ke.has(s));
      if (missing.length > 0) {
        c.fail(
          "keyset_diff:events_missing",
          `按事件 slug 查:旧路由回了、keyset 没回的事件 ${missing.length} 个(${fmtList(missing)}):事件分类、涨跌盘发现会缺`,
        );
      }
      const extra = [...ke.keys()].filter((s) => !le.has(s));
      if (extra.length > 0) {
        c.warn(
          "keyset_diff:events_extra",
          `按事件 slug 查:keyset 多回了 ${fmtList(extra)}`,
        );
      }
      const fields = new Set<string>();
      for (const [slug, a] of ke) {
        const b = le.get(slug);
        if (b) for (const f of diffEvents(a, b)) fields.add(f);
      }
      if (fields.size > 0) {
        const list = [...fields].sort();
        c.warn(
          `keyset_diff:events_fields:${list.join(",")}`,
          `按事件 slug 查:同一个事件两边的 ${list.join("、")} 不一样`,
        );
      }
      notes.push(
        `${slugs.length} 个事件 slug:keyset 回 ${ke.size} 个、旧路由回 ${le.size} 个`,
      );
    }

    // 5. 新结算市场的列表(早赢家发现):第一页两边比,keyset 再翻一页
    const feedParams: GammaParams = {
      closed: true,
      order: "closedTime",
      ascending: false,
      limit: KEYSET_MAX_LIMIT,
      volume_num_min: EW_MIN_MARKET_VOLUME,
    };
    const feed = await bothSides(c, "markets", feedParams);
    if (feed.keyset && feed.legacy) {
      const k1 = feed.keyset.rows;
      const kIds = new Set(byKey(k1, "conditionId").keys());
      const lIds = new Set(byKey(feed.legacy, "conditionId").keys());
      const both = [...kIds].filter((id) => lIds.has(id)).length;
      const base = Math.min(kIds.size, lIds.size);
      if (base > 0 && both / base < FEED_MIN_OVERLAP) {
        c.warn(
          "keyset_diff:feed_overlap",
          `新结算市场第一页:两边只有 ${both}/${base} 个相同(排序或过滤条件可能不一样)`,
        );
      }
      notes.push(
        `新结算市场第一页:keyset ${kIds.size} 个、旧路由 ${lIds.size} 个、相同 ${both} 个`,
      );
      const cursor = feed.keyset.nextCursor;
      if (cursor) {
        const body2 = await gammaGet(keysetUrl("markets", feedParams, cursor));
        const p2 = body2 == null ? null : readKeysetPage("markets", body2);
        if (body2 != null && !p2) {
          c.warn(
            "keyset_shape:markets_page2",
            "/markets/keyset 第二页答的形状认不出",
          );
        }
        if (p2) {
          const repeat = p2.rows.filter((row) =>
            kIds.has(lc(row.conditionId)),
          ).length;
          if (repeat > 0) {
            c.warn(
              "keyset_diff:feed_page2_repeat",
              `新结算市场第二页有 ${repeat} 个和第一页重复:游标翻页不对`,
            );
          }
          const times = (rows: GammaRow[]) =>
            rows
              .map((row) =>
                parseGammaTs(
                  typeof row.closedTime === "string" ? row.closedTime : null,
                ),
              )
              .filter((t): t is number => t != null);
          const oldest1 = Math.min(...times(k1));
          const newest2 = Math.max(...times(p2.rows));
          if (
            Number.isFinite(oldest1) &&
            Number.isFinite(newest2) &&
            newest2 > oldest1
          ) {
            c.warn(
              "keyset_diff:feed_page2_order",
              "新结算市场第二页比第一页还新:游标没接着按结算时间往下翻",
            );
          }
          notes.push(`keyset 第二页 ${p2.rows.length} 个`);
        }
      } else if (k1.length >= KEYSET_MAX_LIMIT) {
        c.warn(
          "keyset_diff:feed_no_cursor",
          "新结算市场第一页满了却没给 next_cursor:早赢家扫描翻不到第二页",
        );
      }
    }

    // 旧路由的每次尝试:都答上来了,弃用提示就只是预料之中的事;有没答上来的,
    // 请求层已经记了提醒,这里补一句该怎么办。
    const legacyTries = c.exchanges.filter((e) =>
      /\/(markets|events)$/.test(routeOf(e.rawUrl)),
    );
    const answered = (e: Exchange) =>
      e.status != null && e.status >= 200 && e.status < 300;
    if (legacyTries.length > 0 && legacyTries.every(answered)) {
      notes.push("旧路由还在答(带弃用提示是正常的:本站已经不用它们取数,只拿来对照)");
    } else if (legacyTries.length > 0) {
      notes.push(
        "旧路由有请求没答上来:兜底靠不住了;keyset 正常的话本站不受影响,旧路由真关了就删掉 lib/gammaClient.ts 的兜底和这个探针",
      );
    }
    c.info(notes.join(";"));
  },
};

// 告警成绩、跟单现价与 markout、反事实退出、持仓核对、复盘全程读的历史价(lib/priceHistory.ts)。
// 2026-12-11 以前走 CLOB 的 /prices-history,那天 Polymarket 把它下线了(410),改走 v2。
const priceAtProbe: Probe = {
  id: "price-at",
  group: "data-api",
  label: "GET /v2/prices-history · 告警价格与 markout(取点、序列)",
  needs: ["market"],
  async run(c) {
    const token = c.fx.market!.tokenId;
    const points = await fetchPriceSeries(token, c.nowSec - 6 * 3600, c.nowSec);
    c.requireKeys(c.firstRow(), ["timestamp", "price"], "/v2/prices-history 的行");
    c.expectRows(points.length, "价格点");
    const bad = points.filter(
      (p) => !isEpochSec(p.t, c.nowSec) || p.p < 0 || p.p > 1,
    );
    if (bad.length > 0) {
      c.fail(
        "price_history_units",
        `${bad.length}/${points.length} 个点的时间或价格不对(例:t ${bad[0].t}、p ${bad[0].p})`,
      );
    }
    const at = await fetchPriceAt(token, c.nowSec - 3600);
    if (at == null) {
      c.warn("price_at_null", "取不到一小时前的价格:markout 回看会空");
    } else if (!(at >= 0 && at <= 1)) {
      c.fail("price_at_units", `一小时前的价格读成 ${at}`);
    }
  },
};

// 可跟性报告(拆单聚合 S8)要的一分钟价格能往回看多久。当初探的是 CLOB /prices-history 带
// fidelity=1(2026-12-03 量到至少 90 天),alert_outcomes 因此加了 price_1m、price_5m、price_15m
// 三列。2026-12-11 CLOB 那个接口下线,改走 v2 的 /v2/prices-history:每档直接按 1 分钟网格和
// 10 分钟网格各问一次(fetchGridWindow,不挑粒度),量 v2 的 1 分钟数据实际留多久 —— 结果回填
// 的一分钟标记在成交后 7 天内重试,靠的就是这个保留期(文档说至少 7 天)。只在 PR 上跑
// (工作流设 CANARY_PRICE_1M_PASS=1):结论写进那个 PR 的说明,每天那一轮不跑。
//
// 每档往回看一小时,同一小时再按 10 分钟一个点要一次做对照:十分钟档有点、一分钟档稀了,
// 才说明一分钟的数据那时已经没了;两档都没点,是那时市场还没开或者没成交,这一档不算。
// 市场挑全市场快照第一页里一个月以前成交最多的(累计成交减近一个月),它多半开了很久。
export const PRICE_1M_PASS_ENV = "CANARY_PRICE_1M_PASS";
/** 往回看的几档(天前)。 */
export const MINUTE_PROBE_AGES_DAYS: readonly number[] = [
  0, 1, 3, 7, 14, 30, 60, 90,
];
/** 每档看多长(秒)。 */
export const MINUTE_PROBE_SPAN_SEC = 3_600;
/**
 * 算一分钟粒度:一小时里至少这么多个点,相邻两点间隔的中位数不超过 MINUTE_MAX_STEP_SEC
 * (和结果回填取一分钟标记时用的是同一条线,lib/priceHistory.ts)。
 */
export const MINUTE_MIN_POINTS = 30;
export const MINUTE_MAX_STEP_SEC = MINUTE_STEP_MAX_SEC;
/** 十分钟档至少这么多个点,才算那一小时市场在交易(对照)。 */
const TEN_MIN_CONTROL_POINTS = 3;

/** 挑一个开了很久、成交多的市场:一个月以前的成交(累计减近一个月)最多的那个。 */
export function pickOldMarket(
  rows: readonly SnapshotRow[],
): SnapshotRow | null {
  let best: SnapshotRow | null = null;
  let bestOld = 0;
  for (const r of rows) {
    if (!r.token0 || r.shortWindow || r.volTotal == null) continue;
    const old = r.volTotal - (r.vol1m ?? 0);
    if (old > bestOld) {
      best = r;
      bestOld = old;
    }
  }
  return best;
}

export type MinuteAgeVerdict = "minute" | "coarse" | "idle";

/** 一档的判定:一分钟粒度、比一分钟粗(十分钟档有点)、那时没成交(两档都没点,不算)。 */
export function minuteAgeVerdict(
  minute: { points: number; medianStepSec: number | null },
  tenMin: { points: number },
): MinuteAgeVerdict {
  if (
    minute.points >= MINUTE_MIN_POINTS &&
    minute.medianStepSec != null &&
    minute.medianStepSec <= MINUTE_MAX_STEP_SEC
  ) {
    return "minute";
  }
  return tenMin.points >= TEN_MIN_CONTROL_POINTS ? "coarse" : "idle";
}

/**
 * 一分钟粒度能回看到几天前:从近到远,碰到第一档「比一分钟粗」就停,取停之前最远的「一分钟」
 * 档;「那时没成交」的档跳过。近 1 小时就不是一分钟时是 null。
 */
export function minuteReachDays(
  ages: readonly { days: number; verdict: MinuteAgeVerdict }[],
): number | null {
  let reach: number | null = null;
  for (const a of ages) {
    if (a.verdict === "coarse") break;
    if (a.verdict === "minute") reach = a.days;
  }
  return reach;
}

const MINUTE_VERDICT_TEXT: Record<MinuteAgeVerdict, string> = {
  minute: "一分钟粒度",
  coarse: "比一分钟粗",
  idle: "那时没成交,不算",
};

const minuteHistoryProbe: Probe = {
  id: "prices-history-1m",
  group: "data-api",
  label:
    "GET /v2/prices-history bucket_seconds=60 · 一分钟价格能回看多久(可跟性报告,只在 PR 上跑)",
  optIn: PRICE_1M_PASS_ENV,
  // 8 档、每档两次,每次最多 15 秒。
  timeoutMs: 300_000,
  async run(c) {
    const top = await readTopMarkets({ maxPages: 1 });
    const old = pickOldMarket(top.rows);
    const token = old?.token0 ?? c.fx.market?.tokenId ?? null;
    if (!token) {
      c.warn(
        "minute_no_market",
        "全市场快照和取样市场都没给出 token,这一轮没验",
      );
      return;
    }
    c.info(
      old
        ? `市场:「${old.title ?? old.conditionId}」(累计成交 ${fmtUsd(old.volTotal ?? 0)},近一个月 ${fmtUsd(old.vol1m ?? 0)})`
        : `市场:取样市场「${c.fx.market!.title}」(快照里没挑到老市场,往回看的档可能是它还没开)`,
    );
    const ages: { days: number; verdict: MinuteAgeVerdict }[] = [];
    for (const days of MINUTE_PROBE_AGES_DAYS) {
      // 近 1 小时那档离现在留 5 分钟:上游最新的几分钟可能还没落定。
      const end = c.nowSec - days * 86_400 - (days === 0 ? 300 : 0);
      const start = end - MINUTE_PROBE_SPAN_SEC;
      const minute = seriesStep(
        await fetchGridWindow(token, start, end, 60),
        start,
        end,
      );
      const tenMin = seriesStep(
        await fetchGridWindow(token, start, end, 600),
        start,
        end,
      );
      const verdict = minuteAgeVerdict(minute, tenMin);
      ages.push({ days, verdict });
      const step =
        minute.medianStepSec == null
          ? ""
          : `,间隔中位数 ${minute.medianStepSec} 秒`;
      const when = days === 0 ? "近 1 小时" : `${days} 天前`;
      c.info(
        `${when}(${isoMinute(start)} 起):一分钟档 ${minute.points} 个点${step};十分钟档 ${tenMin.points} 个点 → ${MINUTE_VERDICT_TEXT[verdict]}`,
      );
    }
    const reach = minuteReachDays(ages);
    if (reach == null) {
      c.warn(
        "minute_history_unavailable",
        "近 1 小时就取不到一分钟粒度:可跟性报告只用现有的 10 分钟、1 小时、24 小时价格",
      );
    } else {
      c.info(
        reach === 0
          ? "一分钟粒度只在近 1 小时里取得到"
          : `一分钟粒度能回看到 ${reach} 天前(往回看的档:${MINUTE_PROBE_AGES_DAYS.join("、")} 天)`,
      );
    }
  },
};

// 一分钟价格的保留期,每天轻量验一次(下一轮脑暴 W13,2026-12-11)。上面那个探针只在 PR 上跑、
// 8 档 16 次请求;这里每天只问 3 次:全市场快照第一页挑老市场(1 次),6.75 天前那一小时按
// 1 分钟网格、10 分钟网格各一次(2 次)。结果回填的 1/5/15 分钟价在成交后 7 天内重试
// (MINUTE_RETRY_HORIZON_SEC),取价按 v2 文档的 1 分钟网格留 7 天挑粒度(V2_PRICE_GRIDS):
// v2 哪天把一分钟数据留得更短,这一档先变成「比一分钟粗」,当天的金丝雀 issue 就报,不用等读数
// 悄悄空掉。那一小时两档都没点(市场那时没成交)不算,只记一行。
/** 每天验的那一档离现在几天(留出 7 天保留期前的余量,不卡在边上)。 */
export const MINUTE_RETENTION_PROBE_DAYS = 6.75;

const minuteRetentionProbe: Probe = {
  id: "prices-history-1m-retention",
  group: "data-api",
  label: `GET /v2/prices-history bucket_seconds=60 · ${MINUTE_RETENTION_PROBE_DAYS} 天前还是一分钟粒度(1/5/15 分钟价重试 7 天靠它)`,
  // 3 次请求,每次最多 15 秒。
  timeoutMs: 60_000,
  async run(c) {
    const top = await readTopMarkets({ maxPages: 1 });
    const old = pickOldMarket(top.rows);
    const token = old?.token0 ?? c.fx.market?.tokenId ?? null;
    if (!token) {
      c.warn(
        "minute_retention_no_market",
        "全市场快照和取样市场都没给出 token,这一轮没验一分钟保留期",
      );
      return;
    }
    const end = Math.round(c.nowSec - MINUTE_RETENTION_PROBE_DAYS * 86_400);
    const start = end - MINUTE_PROBE_SPAN_SEC;
    const minute = seriesStep(
      await fetchGridWindow(token, start, end, 60),
      start,
      end,
    );
    const tenMin = seriesStep(
      await fetchGridWindow(token, start, end, 600),
      start,
      end,
    );
    const verdict = minuteAgeVerdict(minute, tenMin);
    const step =
      minute.medianStepSec == null
        ? ""
        : `,间隔中位数 ${minute.medianStepSec} 秒`;
    c.info(
      `${old ? `「${old.title ?? old.conditionId}」` : "取样市场"} ${MINUTE_RETENTION_PROBE_DAYS} 天前(${isoMinute(start)} 起):一分钟档 ${minute.points} 个点${step};十分钟档 ${tenMin.points} 个点 → ${MINUTE_VERDICT_TEXT[verdict]}`,
    );
    if (verdict === "coarse") {
      c.warn(
        "minute_retention_short",
        `${MINUTE_RETENTION_PROBE_DAYS} 天前已经取不到一分钟粒度:v2 的一分钟数据留不到 7 天了。结果回填的 1/5/15 分钟价重试 7 天会有一截白跑,lib/priceHistory.ts 的 V2_PRICE_GRIDS 也要跟着改`,
      );
    }
  },
};

// 点名补读(拆单聚合 S15)按钱包和时间窗读成交:/v2/trades 带 user、condition、side、start、end 和
// taker_only(lib/polymarket.ts 的 getWalletTrades,引擎用 rereadVia 拼成一次补读)。规格的做法是
// 先探后开:这个探针在 PR 上确认时间窗生效、taker_only=false 多给了钱包自己的挂单成交,才把
// rereadOnFire 的默认值改成开。只在 PR 上跑(工作流设 CANARY_REREAD_PASS=1):结论写进那个 PR 的
// 说明,每天那一轮不跑。
//
// 钱包从大额成交流里挑:15 分钟以前的、标得出市场的成交,最多 5 个不同的钱包。每个钱包:
// - 按那一笔的市场、方向和前后 10 分钟补读一次(和引擎一样的两个请求):行都要在窗里、都是这个
//   钱包的;那一笔要读得到,去重键要和成交流的一样;只要吃单的那份要在连挂单的那份里;
// - 时间窗挪到那一笔之后再读一次:那一笔不该再出现(时间窗真的生效了,不是碰巧都在窗里);
// - 还没找到挂单成交时,前 24 小时、不限市场,连挂单的和只要吃单的各读一次,比一比有没有多出来
//   的行(挂单参数生效的证据;哪一份被页数截断了,只比两份都读全了的那一段)。
// 找到了挂单成交,再核对挂单行的方向口径:补读按方向筛挂单成交,要的是行里的 side 是钱包自己的
// 方向。取挂单成交最新的两个市场,各读一页市场的成交流(只有吃单),按交易哈希和吃方的行对上:同一
// 代币的方向应当相反,对立代币(铸造、合并)的应当相同(makerSideAgreement)。对不上是提醒。
export const REREAD_PASS_ENV = "CANARY_REREAD_PASS";
/** 最多挑几个钱包。 */
export const REREAD_PROBE_WALLETS = 5;
/** 补读的时间窗:那一笔前后各这么多秒。 */
export const REREAD_PROBE_HALF_SEC = 600;
/** 找挂单成交的时间窗:读数时刻往前这么多秒(到读数时刻前 1 分钟)。 */
export const REREAD_MAKER_SPAN_SEC = 86_400;
/** 核对挂单行的方向时读几个市场的成交流(各一页)。 */
export const REREAD_SIDE_MARKETS = 2;

/**
 * 连挂单的那份里多出来的行(只要吃单的那份里没有的去重键)。哪一份被页数截断了,只比两份都读全了
 * 的那一段:各自最旧的那一秒之后(不含那一秒,同一秒的几行可能被页切开)。
 */
export function makerOnlyRows(
  all: WalletTradesResult,
  taker: WalletTradesResult,
): Trade[] {
  const oldest = (r: WalletTradesResult): number =>
    r.truncated && r.rows.length > 0
      ? Math.min(...r.rows.map((t) => t.timestamp))
      : -Infinity;
  const from = Math.max(oldest(all), oldest(taker));
  const takerKeys = new Set(taker.rows.map(dedupKey));
  return all.rows.filter(
    (t) => t.timestamp > from && !takerKeys.has(dedupKey(t)),
  );
}

/**
 * 挂单行的方向口径:挂单行和同一笔交易里吃方的行(市场的成交流,只有吃单)对上,同一个代币的
 * 方向应当相反,对立的代币(铸造、合并)方向应当相同;这时挂单行的 side 是钱包自己的方向。一笔
 * 交易在这一页里正好有一行别的钱包、同一个市场的吃方时才比,其余的不算。
 */
export function makerSideAgreement(
  maker: readonly Trade[],
  takers: readonly Trade[],
): { matched: number; agree: number; disagree: number } {
  const byTx = new Map<string, Trade[]>();
  for (const t of takers) {
    const k = t.transactionHash.toLowerCase();
    byTx.set(k, [...(byTx.get(k) ?? []), t]);
  }
  let agree = 0;
  let disagree = 0;
  for (const m of maker) {
    const w = m.proxyWallet.toLowerCase();
    const other = (byTx.get(m.transactionHash.toLowerCase()) ?? []).filter(
      (t) =>
        t.proxyWallet.toLowerCase() !== w &&
        t.conditionId.toLowerCase() === m.conditionId.toLowerCase(),
    );
    if (other.length !== 1) continue;
    const t = other[0];
    const ok = t.asset === m.asset ? t.side !== m.side : t.side === m.side;
    if (ok) agree++;
    else disagree++;
  }
  return { matched: agree + disagree, agree, disagree };
}

const shortWallet = (w: string): string => `${w.slice(0, 6)}…${w.slice(-4)}`;

const rereadProbe: Probe = {
  id: "data-wallet-trades-reread",
  group: "data-api",
  label:
    "GET /v2/trades?user= · 按钱包和时间窗补读(合单的点名补读,只在 PR 上跑)",
  optIn: REREAD_PASS_ENV,
  // 每个钱包 3 到 5 次请求,每次最多试两回、一回 8 秒。
  timeoutMs: 300_000,
  async run(c) {
    const feed = usableTrades(await getLargeTrades(LARGE_TRADE_USD, 100));
    const picks: Trade[] = [];
    for (const t of feed) {
      if (t.timestamp > c.nowSec - FIXTURE_MIN_AGE_SEC) continue;
      const w = t.proxyWallet.toLowerCase();
      if (picks.some((p) => p.proxyWallet.toLowerCase() === w)) continue;
      picks.push(t);
      if (picks.length >= REREAD_PROBE_WALLETS) break;
    }
    if (picks.length === 0) {
      c.warn(
        "reread_no_wallet",
        "大额成交流里没有 15 分钟以前、标得出市场的成交,这一轮没验",
      );
      return;
    }
    const reread = rereadVia((q) => getWalletTrades(q));
    // 读回来的行:时间窗、钱包不对是失败(补读会读错),市场、方向不对只是提醒(补读自己会再筛)。
    const checkRows = (
      who: string,
      rows: readonly Trade[],
      q: { wallet: string; start: number; end: number },
      market?: { conditionId: string; side: string },
    ) => {
      const outside = rows.filter(
        (r) => r.timestamp < q.start || r.timestamp > q.end,
      );
      if (outside.length > 0) {
        c.fail(
          "reread_window_ignored",
          `${who}:读回来的 ${rows.length} 行里有 ${outside.length} 行在时间窗(${isoMinute(q.start)} 到 ${isoMinute(q.end)})外:start、end 没生效`,
        );
      }
      const others = rows.filter((r) => r.proxyWallet.toLowerCase() !== q.wallet);
      if (others.length > 0) {
        c.fail(
          "reread_user_ignored",
          `${who}:读回来的行里有 ${others.length} 行不是这个钱包的:user 没生效`,
        );
      }
      if (!market) return;
      const off = rows.filter(
        (r) =>
          r.conditionId.toLowerCase() !== market.conditionId.toLowerCase() ||
          r.side !== market.side,
      );
      if (off.length > 0) {
        c.warn(
          "reread_filter_ignored",
          `${who}:读回来的行里有 ${off.length} 行不是这个市场或方向的:condition、side 没生效(补读会再筛一遍,只是多读了)`,
        );
      }
    };
    const ms: number[] = [];
    let makerWallets = 0;
    let makerRows = 0;
    /** 第一个读出挂单成交的钱包的那些挂单行(核对方向用)。 */
    let makerSample: Trade[] = [];
    for (const t of picks) {
      const wallet = t.proxyWallet.toLowerCase();
      const who = `钱包 ${shortWallet(wallet)}`;
      const market = { conditionId: t.conditionId, side: t.side };
      const q = {
        wallet,
        conditionId: t.conditionId,
        side: t.side,
        start: t.timestamp - REREAD_PROBE_HALF_SEC,
        end: t.timestamp + REREAD_PROBE_HALF_SEC,
      };
      const t0 = Date.now();
      const a = await reread(q);
      ms.push(Date.now() - t0);
      checkRows(who, [...a.all, ...a.taker], q, market);
      const key = dedupKey(t);
      if (!a.taker.some((r) => dedupKey(r) === key)) {
        const sameTx = a.taker.find(
          (r) => r.transactionHash === t.transactionHash,
        );
        if (sameTx) {
          c.warn(
            "reread_key_differs",
            `${who}:读得到成交流的那一笔,但去重键不一样(成交流 ${t.size} 份,补读 ${sameTx.size} 份):两边的行认不出是同一笔`,
          );
        } else {
          c.fail(
            "reread_known_missing",
            `${who}:只要吃单的那份里没有成交流给过的那一笔(${isoMinute(t.timestamp)},${fmtUsd(t.size * t.price)}):补读读不到成交流里的成交`,
          );
        }
      }
      const allKeys = new Set(a.all.map(dedupKey));
      const notInAll = a.taker.filter((r) => !allKeys.has(dedupKey(r)));
      if (!a.truncated && notInAll.length > 0) {
        c.fail(
          "reread_taker_not_subset",
          `${who}:只要吃单的那份有 ${notInAll.length} 行不在连挂单的那份里:挂单成交没法按两份的差认出来`,
        );
      }
      const windowMaker = makerOnlyRows(
        { rows: [...a.all], truncated: a.truncated },
        { rows: [...a.taker], truncated: a.truncated },
      );
      c.info(
        `${who}:前后 10 分钟读到吃单 ${a.taker.length} 行、连挂单 ${a.all.length} 行(挂单成交 ${windowMaker.length} 行,${fmtUsd(windowMaker.reduce((s, r) => s + r.size * r.price, 0))})${a.truncated ? ",页数用完了" : ""}`,
      );
      // 时间窗挪到那一笔之后:那一笔不该再出现。
      const later = {
        wallet,
        start: t.timestamp + 1,
        end: t.timestamp + 1 + REREAD_PROBE_HALF_SEC,
      };
      const after = await getWalletTrades({
        ...later,
        condition: t.conditionId,
        side: t.side,
        takerOnly: true,
      });
      checkRows(who, after.rows, later, market);
      let maker = windowMaker.length;
      if (makerSample.length === 0) makerSample = windowMaker;
      if (makerWallets === 0 && maker === 0) {
        const span = {
          wallet,
          start: c.nowSec - REREAD_MAKER_SPAN_SEC,
          end: c.nowSec - 60,
        };
        const all = await getWalletTrades({ ...span, takerOnly: false });
        const taker = await getWalletTrades({ ...span, takerOnly: true });
        checkRows(who, [...all.rows, ...taker.rows], span);
        const extra = makerOnlyRows(all, taker);
        maker = extra.length;
        if (makerSample.length === 0) makerSample = extra;
        c.info(
          `${who}:近 24 小时、不限市场读到吃单 ${taker.rows.length} 行、连挂单 ${all.rows.length} 行(多出 ${extra.length} 行)${all.truncated || taker.truncated ? ",页数用完了,只比两份都读全的那一段" : ""}`,
        );
      }
      if (maker > 0) {
        makerWallets++;
        makerRows += maker;
      }
    }
    ms.sort((x, y) => x - y);
    c.info(
      `补读一次(两个请求)用时:中位数 ${ms[Math.floor((ms.length - 1) / 2)]} 毫秒,最长 ${ms[ms.length - 1]} 毫秒(引擎 45 秒没回来就放弃)`,
    );
    if (makerWallets === 0) {
      c.warn(
        "reread_no_maker_evidence",
        `挑的 ${picks.length} 个钱包都没读出挂单成交:taker_only=false 生不生效还看不出,rereadOnFire 的默认值先不改`,
      );
    } else {
      c.info(
        `taker_only=false 多给了挂单成交:${makerWallets} 个钱包、${makerRows} 行`,
      );
    }
    // 挂单行的方向口径:和挂单成交最新的两个市场的成交流按交易对一对。
    if (makerSample.length > 0) {
      const markets = [
        ...new Set(
          [...makerSample]
            .sort((a, b) => b.timestamp - a.timestamp)
            .map((t) => t.conditionId),
        ),
      ].slice(0, REREAD_SIDE_MARKETS);
      let matched = 0;
      let disagree = 0;
      for (const cid of markets) {
        const res = await fetchWithRetry(
          tradesPageUrl({ minUsd: 1, condition: cid }, null, WALLET_TRADES_PAGE_LIMIT),
          {
            timeoutMs: 12_000,
            headers: { "User-Agent": "polymarket-whalewatch" },
            label: "canary",
          },
        );
        if (!res.ok) continue; // 请求层发现会报
        const takers = parseTradesPage(await res.json(), "canary").rows;
        const r = makerSideAgreement(
          makerSample.filter((t) => t.conditionId === cid),
          takers,
        );
        matched += r.matched;
        disagree += r.disagree;
      }
      if (disagree > 0) {
        c.warn(
          "reread_maker_side",
          `挂单行的方向:和同一笔交易里吃方的行对上 ${matched} 行,${disagree} 行对不上(同一代币和吃方同向,或对立代币和吃方反向):挂单行的 side 可能不是钱包自己的方向,补读按方向筛挂单成交会筛错`,
        );
      } else if (matched > 0) {
        c.info(
          `挂单行的方向:和同一笔交易里吃方的行对上 ${matched} 行,都是钱包自己的方向(同一代币和吃方相反,对立代币相同)`,
        );
      } else {
        c.info(
          `挂单行的方向:挂单成交所在的 ${markets.length} 个市场最新一页的成交里没有同一笔交易,这次没核对`,
        );
      }
    }
    if (!c.findings.some((f) => f.severity !== "info")) {
      c.info(
        "结论:时间窗和挂单参数都生效,rereadOnFire 的默认值可以改成开",
      );
    }
  },
};

// 合单的对手盘(拆单聚合 S28):一张合单是从谁手里买(卖)到的。规格先探后做:按市场读成交带
// taker_only=false 时,(1) 挂单方的行带不带钱包地址;(2) 挂单方的行和吃单方的行是不是同一个交易
// 哈希;(3) 从最新的往回翻,几页能翻到多早(裸的市场成交流不认 start / end,只能往回翻)。三件都成立
// 才做 P26,结论写进那个 PR 的说明。只在 PR 上跑(工作流设 CANARY_COUNTERPARTY_PASS=1)。
//
// 市场从大额成交流里挑:15 分钟以前的、标得出市场的吃单,最多 3 个不同的市场。每个市场连挂单的、
// 只要吃单的各往回翻到那一笔(最多 4 页):多出来的行是挂单方的;那一笔的交易哈希在连挂单的那份里
// 应当还有别的钱包的行(它的对手)。打一行原样的挂单行进报告,地址打码。
export const COUNTERPARTY_PASS_ENV = "CANARY_COUNTERPARTY_PASS";
/** 最多挑几个市场。 */
export const COUNTERPARTY_PROBE_MARKETS = 3;

/** 一个市场上两份读数核对出来的东西。 */
export interface CounterpartyEvidence {
  /** 连挂单的那份里多出来的行(挂单方)。 */
  makerRows: number;
  /** 其中钱包地址读不出的。 */
  makerNoWallet: number;
  /** 其中交易哈希在只要吃单的那份里出现过的(和吃单方同一笔交易)。 */
  makerSharedTx: number;
  /** 挑的那一笔有没有翻到(两份里都读到了它才算)。 */
  pickReached: boolean;
  /** 挑的那一笔同一个交易哈希里别的钱包的行(它的对手)。 */
  pickCounterparts: Trade[];
}

/** 一个市场上连挂单的和只要吃单的两份读数,对上挑的那一笔。 */
export function counterpartyEvidence(
  all: MarketTradesResult,
  taker: MarketTradesResult,
  pick: Trade,
): CounterpartyEvidence {
  // 两份各自翻到的最早一秒不一样:只比两份都读全了的那一段(两份最早一秒里较晚的那一秒之后)。
  const from = Math.max(all.oldestTs ?? -Infinity, taker.oldestTs ?? -Infinity);
  const takerKeys = new Set(taker.rows.map(dedupKey));
  const maker = all.rows.filter(
    (t) => t.timestamp > from && !takerKeys.has(dedupKey(t)),
  );
  const takerTx = new Set(taker.rows.map((t) => t.transactionHash.toLowerCase()));
  const pickKey = dedupKey(pick);
  const reached = (r: MarketTradesResult) =>
    r.rows.some((t) => dedupKey(t) === pickKey);
  const tx = pick.transactionHash.toLowerCase();
  const w = pick.proxyWallet.toLowerCase();
  return {
    makerRows: maker.length,
    makerNoWallet: maker.filter((t) => !ADDR_RE.test(t.proxyWallet)).length,
    makerSharedTx: maker.filter((t) => takerTx.has(t.transactionHash.toLowerCase()))
      .length,
    pickReached: reached(all) && reached(taker),
    pickCounterparts: all.rows.filter(
      (t) =>
        t.transactionHash.toLowerCase() === tx &&
        t.proxyWallet.toLowerCase() !== w,
    ),
  };
}

/** 原样的一行打码:地址只留头尾,名字、头像这类个人字段换成「(打码)」。 */
export function maskTradeRow(row: Record<string, unknown>): Record<string, unknown> {
  const personal = /^(name|pseudonym|bio|profile_image|profile_image_optimized|display_username_public)$/;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (personal.test(k)) out[k] = "(打码)";
    else if (typeof v === "string" && ADDR_RE.test(v)) out[k] = shortWallet(v);
    else out[k] = v;
  }
  return out;
}

const ageText = (sec: number): string =>
  sec >= 86_400
    ? `${(sec / 86_400).toFixed(1)} 天`
    : sec >= 3600
      ? `${(sec / 3600).toFixed(1)} 小时`
      : `${Math.max(1, Math.round(sec / 60))} 分钟`;

const counterpartyProbe: Probe = {
  id: "data-market-trades-counterparty",
  group: "data-api",
  label:
    "GET /v2/trades?condition=&taker_only=false · 按市场读挂单方(合单的对手盘,只在 PR 上跑)",
  optIn: COUNTERPARTY_PASS_ENV,
  // 每个市场最多 8 次请求,每次最多试两回、一回 8 秒。
  timeoutMs: 300_000,
  async run(c) {
    const feed = usableTrades(await getLargeTrades(LARGE_TRADE_USD, 100));
    const picks: Trade[] = [];
    for (const t of feed) {
      if (t.timestamp > c.nowSec - FIXTURE_MIN_AGE_SEC) continue;
      const cid = t.conditionId.toLowerCase();
      if (picks.some((p) => p.conditionId.toLowerCase() === cid)) continue;
      picks.push(t);
      if (picks.length >= COUNTERPARTY_PROBE_MARKETS) break;
    }
    if (picks.length === 0) {
      c.warn(
        "counterparty_no_market",
        "大额成交流里没有 15 分钟以前、标得出市场的成交,这一轮没验",
      );
      return;
    }
    let makerRows = 0;
    let makerNoWallet = 0;
    let makerSharedTx = 0;
    let reached = 0;
    let pickWithCounterparts = 0;
    let sample: Trade | null = null;
    for (const t of picks) {
      const who = `市场 ${t.conditionId.slice(0, 10)}…(${t.title.slice(0, 40)})`;
      const opts = { untilTs: t.timestamp };
      const all = await getMarketTrades(
        { condition: t.conditionId, takerOnly: false },
        opts,
      );
      const taker = await getMarketTrades(
        { condition: t.conditionId, takerOnly: true },
        opts,
      );
      const ev = counterpartyEvidence(all, taker, t);
      makerRows += ev.makerRows;
      makerNoWallet += ev.makerNoWallet;
      makerSharedTx += ev.makerSharedTx;
      if (ev.pickReached) reached++;
      if (ev.pickCounterparts.length > 0) pickWithCounterparts++;
      if (sample == null && ev.pickCounterparts.length > 0) {
        sample = ev.pickCounterparts[0];
      }
      const reach = (r: MarketTradesResult) =>
        r.oldestTs == null
          ? "一行没有"
          : `读了 ${r.pages} 页 ${r.rows.length} 行,最早 ${ageText(c.nowSec - r.oldestTs)}前${r.truncated ? ",页数用完了" : ""}`;
      c.info(
        `${who}:挑的那一笔是 ${ageText(c.nowSec - t.timestamp)}前、${fmtUsd(t.size * t.price)}。连挂单的${reach(all)};只要吃单的${reach(taker)}。多出挂单方 ${ev.makerRows} 行(${ev.makerSharedTx} 行和吃单方同一笔交易),那一笔${ev.pickReached ? "翻到了" : "没翻到"},同一笔交易里别的钱包 ${ev.pickCounterparts.length} 行`,
      );
    }
    const raw = c.exchanges.find(
      (e) => e.rawUrl.includes("taker_only=false") && e.firstRow && (e.rawRows ?? 0) > 0,
    )?.firstRow;
    if (raw) {
      c.info(`连挂单那份的第一行(原样,地址打码):${JSON.stringify(maskTradeRow(raw))}`);
    }
    if (sample) {
      c.info(
        `挑的那一笔的一个对手(解析后,地址打码):${JSON.stringify({
          ...sample,
          proxyWallet: shortWallet(sample.proxyWallet),
        })}`,
      );
    }
    // 一:挂单方的行带不带钱包。
    if (makerRows === 0) {
      c.warn(
        "counterparty_no_maker_rows",
        `挑的 ${picks.length} 个市场里,连挂单的那份没比只要吃单的多出一行:taker_only=false 在按市场读时没给挂单方,P26 搁置`,
      );
    } else if (makerNoWallet > 0) {
      c.warn(
        "counterparty_maker_no_wallet",
        `挂单方的 ${makerRows} 行里有 ${makerNoWallet} 行读不出钱包地址:对手认不出是谁,P26 搁置`,
      );
    } else {
      c.info(`一、挂单方的行带钱包:${makerRows} 行全都有地址`);
    }
    // 二:和吃单方是不是同一个交易哈希。
    if (makerRows > 0) {
      if (pickWithCounterparts === 0 && makerSharedTx === 0) {
        c.warn(
          "counterparty_tx_mismatch",
          `挂单方的 ${makerRows} 行没有一行和吃单方同一个交易哈希,挑的那几笔交易里也没有别的钱包:对不上是哪一张合单的对手,P26 搁置`,
        );
      } else {
        c.info(
          `二、同一个交易哈希:挂单方 ${makerSharedTx}/${makerRows} 行和吃单方同一笔交易;挑的 ${picks.length} 笔里 ${pickWithCounterparts} 笔在同一个交易哈希下读到了对手`,
        );
      }
    }
    // 三:能翻到多早(读到挑的那一笔就够这一轮的判断,能多早写在上面的每个市场里)。
    if (reached === 0) {
      c.warn(
        "counterparty_shallow",
        `挑的 ${picks.length} 笔(都在 15 分钟以前)在 4 页以内都没翻到:按市场往回翻太浅,点开一张旧合单读不到它的对手,P26 搁置`,
      );
    } else {
      c.info(`三、翻页深度:挑的 ${picks.length} 笔里 ${reached} 笔在 4 页以内翻到了`);
    }
    if (!c.findings.some((f) => f.severity !== "info")) {
      c.info("结论:三件事都成立,P26 对手盘读数可以做");
    }
  },
};

// 链上订单哈希(拆单聚合 S35,P33):用链上成交事件里的订单哈希当真值核对合单引擎。规格先探后做:按交易
// 哈希读 Polygon 公共节点上的回执,交易所的成交事件里(1)有没有订单哈希,(2)挂单方、(3)吃单方能不能
// 认出这个钱包(lib/orderHash.ts 按形状认)。三件都成立才做校准脚本和卡片,结论写进那个 PR 的说明。
// 只在 PR 上跑(工作流设 CANARY_ORDER_HASH_PASS=1)。
export const ORDER_HASH_PASS_ENV = "CANARY_ORDER_HASH_PASS";
/** 最多读几笔。 */
export const ORDER_HASH_PROBE_TXS = 4;

const orderHashProbe: Probe = {
  id: "chain-order-hash",
  group: "chain",
  label:
    "eth_getTransactionReceipt · 成交事件里的订单哈希、挂单方、吃单方(链上订单哈希校准,只在 PR 上跑)",
  optIn: ORDER_HASH_PASS_ENV,
  timeoutMs: 180_000,
  async run(c) {
    const feed = usableTrades(await getLargeTrades(LARGE_TRADE_USD, 100));
    const picks: Trade[] = [];
    for (const t of feed) {
      if (t.timestamp > c.nowSec - FIXTURE_MIN_AGE_SEC) continue;
      if (!/^0x[0-9a-fA-F]{64}$/.test(t.transactionHash)) continue;
      if (picks.some((p) => p.transactionHash === t.transactionHash)) continue;
      picks.push(t);
      if (picks.length >= ORDER_HASH_PROBE_TXS) break;
    }
    if (picks.length === 0) {
      c.warn(
        "order_hash_no_tx",
        "大额成交流里没有 15 分钟以前、带交易哈希的成交,这一轮没验",
      );
      return;
    }
    let read = 0;
    let withOwn = 0;
    let withTaker = 0;
    const shapes: Record<string, number> = {};
    const contracts = new Set<string>();
    const walletShapes: Record<string, number> = {};
    const errors: string[] = [];
    for (const t of picks) {
      const r = await fetchReceiptLogs(t.transactionHash, DEFAULT_RPCS);
      const who = `交易 ${t.transactionHash.slice(0, 10)}…(${shortWallet(t.proxyWallet)},${fmtUsd(t.size * t.price)})`;
      if ("error" in r) {
        errors.push(r.error);
        c.info(`${who}:回执没读到,${r.error}`);
        continue;
      }
      read++;
      const ev = orderHashEvidence(r.logs, t.proxyWallet);
      if (ev.ownOrderHashes.length > 0) withOwn++;
      if (ev.asTaker > 0) withTaker++;
      for (const [k, v] of Object.entries(ev.fillShapes)) {
        shapes[k] = (shapes[k] ?? 0) + v;
      }
      for (const a of ev.contracts) contracts.add(a);
      for (const [k, v] of Object.entries(ev.walletShapes)) {
        walletShapes[k] = (walletShapes[k] ?? 0) + v;
      }
      c.info(
        `${who}:${new URL(r.rpc).host} 回执 ${ev.logs} 条日志,成交形状的 ${Object.values(ev.fillShapes).reduce((a, b) => a + b, 0)} 条;这个钱包在挂单方那一格 ${ev.ownOrderHashes.length} 个订单哈希,在吃单方那一格 ${ev.asTaker} 条`,
      );
    }
    c.info(
      `成交形状的事件签名:${Object.entries(shapes)
        .map(([k, v]) => `${k.slice(0, 10)}… ${v} 条`)
        .join(",") || "没有"};认出钱包的那几条:${Object.entries(walletShapes)
        .map(([k, v]) => `${k.slice(0, 10)}… ${v} 条`)
        .join(",") || "没有"};发事件的合约:${[...contracts].join(", ") || "没有"}`,
    );
    if (read === 0) {
      c.warn(
        "order_hash_rpc_unreachable",
        `${picks.length} 笔的回执一笔都没读到(${errors[0] ?? "原因不明"}):公共节点不让读,P33 搁置`,
      );
      return;
    }
    if (withOwn === 0) {
      c.warn(
        "order_hash_no_own_order",
        `读到 ${read} 笔回执,没有一笔在成交事件的挂单方那一格认出下单的钱包:订单哈希对不上钱包,P33 搁置`,
      );
      return;
    }
    c.info(
      `一、订单哈希和挂单方:${withOwn}/${read} 笔认出了钱包自己那张订单;二、吃单方:${withTaker}/${read} 笔在吃单方那一格认出了它(它吃掉的别人的挂单)`,
    );
  },
};

// 同一实体钱包(下一轮脑暴 W18「疑似同一人」):链上入金来源。规格先探后做,前两轮(12-11)看到:
// publicnode 对几周前的块一律 HTTP 403(不给老日志),1rpc.io 一次只认 50 块,Blockscout 对运行器 403;
// 最近 3 天的块 publicnode 一次认 6,250 块;转出的去向全是合约(交易所、代理钱包、提现走的跨链合约)。
// 这一轮看(1)publicnode 往回能读几天的日志,(2)第一笔活动就在这几天里的新钱包,第一笔入金是谁打的。
// 只在 PR 上跑(工作流设 CANARY_ENTITY_PASS=1)。
export const ENTITY_PASS_ENV = "CANARY_ENTITY_PASS";
/** 最多看几个新钱包。 */
export const ENTITY_PROBE_WALLETS = 3;
/** 往回试这些天数。 */
const ENTITY_RETENTION_DAYS = [1, 2, 3, 4, 5, 7, 10, 14];
/** 新钱包:第一笔活动在这么多天以内。 */
const ENTITY_NEW_DAYS = 4;
/** 最多问几个钱包的第一笔活动。 */
const ENTITY_AGE_LOOKUPS = 40;

const addrKind = (code: boolean | null): string =>
  code == null ? "没读到" : code ? "合约" : "普通地址";

const walletFundingProbe: Probe = {
  id: "chain-wallet-funding",
  group: "chain",
  label:
    "eth_getLogs · 公共节点能往回读几天、新钱包第一笔入金从哪来(疑似同一人,只在 PR 上跑)",
  optIn: ENTITY_PASS_ENV,
  timeoutMs: 420_000,
  async run(c) {
    const rpc = createChainRpc({ rpcs: [DEFAULT_RPCS[0]] });
    const head = await latestBlock(rpc);
    if (!head) {
      c.warn(
        "entity_rpc_unreachable",
        "最新块都没读到:公共节点不让读,W18 的链上证据搁置",
      );
      return;
    }
    c.info(`最新块 ${head.number}(${isoMinute(head.ts)})`);
    // 一、往回能读几天:每个天数读 1,000 块(抵押币转进某个地址的,结果多半是空的,看答不答)。
    const probeAddr = "0x0000000000000000000000000000000000000001";
    const ret: string[] = [];
    let reach = 0;
    for (const d of ENTITY_RETENTION_DAYS) {
      const b = await blockAt(rpc, c.nowSec - d * 86_400, head);
      if (b == null) {
        ret.push(`${d} 天 块号没读到`);
        continue;
      }
      const r = await transferLogs(rpc, { to: probeAddr }, b, b + 999, 1);
      ret.push(`${d} 天 ${r.complete ? "能" : `不能(${(r.error ?? "?").slice(0, 60)})`}`);
      if (r.complete) reach = d;
    }
    c.info(`publicnode 往回读日志:${ret.join(";")}`);
    // 二、新钱包的第一笔入金。
    const feed = usableTrades(await getLargeTrades(LARGE_TRADE_USD, 100));
    const seen = new Set<string>();
    const fresh: { wallet: string; first: number }[] = [];
    let asked = 0;
    for (const t of feed) {
      const w = t.proxyWallet.toLowerCase();
      if (seen.has(w)) continue;
      seen.add(w);
      if (asked >= ENTITY_AGE_LOOKUPS || fresh.length >= ENTITY_PROBE_WALLETS) break;
      asked++;
      const first = await fetchFirstActivityTs(w).catch(() => null);
      if (first != null && first >= c.nowSec - ENTITY_NEW_DAYS * 86_400) {
        fresh.push({ wallet: w, first });
      }
    }
    c.info(
      `问了 ${asked} 个大额成交钱包的第一笔活动,${fresh.length} 个在 ${ENTITY_NEW_DAYS} 天以内`,
    );
    let funded = 0;
    for (const { wallet: w, first } of fresh) {
      const before = rpc.calls;
      const fromB = await blockAt(rpc, first - 86_400, head);
      const toB = await blockAt(rpc, first + 3_600, head);
      if (fromB == null || toB == null) continue;
      const inbound = await transferLogs(rpc, { to: w }, fromB, toB, 20);
      let line = `${shortWallet(w)}(第一笔活动 ${isoMinute(first)}):块 ${fromB}–${toB} 扫了 ${inbound.calls} 次,转进来 ${inbound.logs.length} 笔${inbound.complete ? "" : `(没扫完:${(inbound.error ?? "预算用完").slice(0, 80)})`}`;
      const firstIn = inbound.logs[0];
      if (firstIn) {
        funded++;
        const ends = await txEnds(rpc, firstIn.tx);
        const fromCode =
          firstIn.from === ZERO_ADDRESS ? null : await isContract(rpc, firstIn.from);
        const fromSent = fromCode === false ? await sentCount(rpc, firstIn.from) : null;
        const senderCode = ends ? await isContract(rpc, ends.from) : null;
        const senderSent = senderCode === false && ends ? await sentCount(rpc, ends.from) : null;
        const steps = await receiptTransfers(rpc, firstIn.tx);
        line += `;第一笔 ${firstIn.symbol} ${fmtUsd(firstIn.usd)},转账 from ${firstIn.from === ZERO_ADDRESS ? "0x0(铸出来的)" : `${firstIn.from}(${addrKind(fromCode)}${fromSent != null ? `,发过 ${fromSent} 笔` : ""})`};交易发起人 ${ends ? `${ends.from}(${addrKind(senderCode)}${senderSent != null ? `,发过 ${senderSent} 笔` : ""})→ ${ends.to ?? "?"}` : "没读到"};这笔交易里的抵押币转账:${steps ? steps.map((s) => `${s.symbol} ${shortWallet(s.from)}→${shortWallet(s.to)} ${fmtUsd(s.usd)}`).join(" / ") || "没有" : "回执没读到"};前 5 笔转进来的 from:${inbound.logs
          .slice(0, 5)
          .map((l) => `${shortWallet(l.from)} ${l.symbol} ${fmtUsd(l.usd)}`)
          .join(",")}`;
      }
      c.info(`${line};${rpc.calls - before} 次请求`);
    }
    c.info(
      `publicnode 认的 eth_getLogs 块数:${rpc.logRange.get(new URL(DEFAULT_RPCS[0]).host) ?? "没成功过"};一共 ${rpc.calls} 次请求;往回最多读到 ${reach} 天`,
    );
    if (reach === 0) {
      c.warn("entity_no_history", "publicnode 一天前的日志都读不到:入金来源读不出");
    } else if (fresh.length > 0 && funded === 0) {
      c.warn(
        "entity_no_funding",
        `${fresh.length} 个新钱包都没在第一笔活动前 1 天到后 1 小时找到转进来的抵押币`,
      );
    }
  },
};

// 原始响应里一边的前两档是怎么排的(firstRow 只留每个数组的前两个元素)。
function rawSideOrder(levels: unknown): string {
  if (!Array.isArray(levels) || levels.length < 2) return "不到两档,看不出";
  const p = levels.map((l) => Number((l as { price?: unknown })?.price));
  if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return "价格读不出";
  return p[0] < p[1]
    ? `由低到高(${p[0]}、${p[1]}…)`
    : p[0] > p[1]
      ? `由高到低(${p[0]}、${p[1]}…)`
      : `前两档同价(${p[0]})`;
}

const clobBookProbe: Probe = {
  id: "clob-book",
  group: "clob",
  label: "GET /book · 盘口(卖盘给纸面跟单,两边给合单推送的现价段)",
  needs: ["updownToken"],
  async run(c) {
    const book = await fetchAskBook(c.fx.updownToken!);
    c.requireKeys(c.firstRow(), ["bids", "asks"], "CLOB /book 的响应");
    if (book == null) {
      if (c.exchanges.some((e) => e.status === 200)) {
        c.fail("book_shape", "/book 的 asks 不是数组:跟单容量会读不出");
      }
    } else if (book.asks.length === 0) {
      c.warn("book_empty", "当前涨跌盘的卖盘是空的");
    } else {
      c.info(`卖盘 ${book.asks.length} 档,最优 ${book.asks[0].price}`);
    }
    // 合单推送的现价段(拆单聚合 S13)读两边:fetchBook 解析后买盘降序、卖盘升序,最优在前。
    // 原始顺序记下来(解析层无条件重排,不靠它;夹具照它写)。
    const raw = c.firstRow("/book");
    if (raw) {
      c.info(
        `原始顺序:买盘${rawSideOrder(raw.bids)},卖盘${rawSideOrder(raw.asks)}`,
      );
    }
    const both = await fetchBook(c.fx.updownToken!);
    if (both == null) {
      if (c.exchanges.some((e) => e.status === 200)) {
        c.fail(
          "book_sides_shape",
          "/book 的 bids 或 asks 不是数组:合单推送的现价段会读不出",
        );
      }
      return;
    }
    const bid = both.bids[0]?.price ?? null;
    const ask = both.asks[0]?.price ?? null;
    if (bid == null || ask == null) {
      // 快到点、结果已经定了的涨跌盘一边空着是常事,不是上游变了:只记一笔,不让每天这一轮因此
      // 变成提醒(main 上提醒会开 issue)。现价段那边空的一边写「现在没有卖单」或不写。
      c.info(
        `两边:买盘 ${both.bids.length} 档,卖盘 ${both.asks.length} 档(有一边是空的,市场状态,不是契约变化)`,
      );
    } else if (bid >= ask) {
      c.warn("book_crossed", `买一 ${bid} 不低于卖一 ${ask}:盘口交叉`);
    } else {
      c.info(
        `两边:买盘 ${both.bids.length} 档、买一 ${bid},卖盘 ${both.asks.length} 档、卖一 ${ask}`,
      );
    }
  },
};

/** 奖励列表（Z3）一页读几行：只看形状和排序，不必读满 500 行。 */
const REWARDS_PROBE_PAGE = 50;

const configCount = (r: unknown): number => {
  const cfg = r != null && typeof r === "object" ? (r as { rewards_config?: unknown }).rewards_config : null;
  return Array.isArray(cfg) ? cfg.length : 0;
};

const clobRewardsProbe: Probe = {
  id: "clob-rewards",
  group: "clob",
  label: "GET /rewards/markets/multi · 流动性奖励(按每日奖励从高到低翻页)",
  async run(c) {
    const page = await fetchRewardsPage(null, { pageSize: REWARDS_PROBE_PAGE });
    const row = c.firstRow("/rewards/markets/multi");
    c.requireKeys(
      row,
      ["condition_id", "market_id", "question", "rewards_config", "rewards_max_spread", "rewards_min_size", "market_competitiveness", "tokens", "event_slug", "end_date"],
      "奖励列表的一行",
    );
    const cfg = Array.isArray(row?.rewards_config) ? row.rewards_config[0] : null;
    if (cfg != null && typeof cfg === "object") {
      c.requireKeys(cfg as Record<string, unknown>, ["rate_per_day", "start_date", "end_date"], "奖励列表的 rewards_config");
    }
    const parsed = page.rows.map(parseRewardMarket).filter((m): m is RewardMarket => m != null);
    c.expectRows(parsed.length, "有奖励的市场", { match: "/rewards/markets/multi" });
    if (parsed.length === 0) return;
    // 循环按「某页最后一行 < $1/天」停：排序不是从高到低，就会停早或停不下来。
    const outOfOrder = parsed.filter((m, i) => i > 0 && m.rate > parsed[i - 1].rate + 1e-9).length;
    if (outOfOrder > 0) {
      c.warn("rewards_order", `${outOfOrder} 行比上一行的每日奖励还高:order_by=rate_per_day&position=DESC 可能不再按奖励降序`);
    }
    if (page.rows.length >= REWARDS_PROBE_PAGE && page.nextCursor == null) {
      c.warn("rewards_cursor", `满页 ${page.rows.length} 行却没有下一页的游标:循环会以为翻到头了`);
    }
    const multi = page.rows.filter((r) => configCount(r) > 1).length;
    const top = parsed[0];
    c.info(
      `第一页 ${page.rows.length} 行,解析 ${parsed.length} 行;最高 $${Math.round(top.rate)}/天(最大价差 ${top.maxSpread}¢,最小 ${top.minSize} 份),` +
        `≥ $${REWARDS_MIN_RATE}/天 ${parsed.filter((m) => m.rate >= REWARDS_MIN_RATE).length} 行` +
        (multi > 0 ? `;有 ${multi} 行带不止一条奖励配置` : "") +
        `;下一页游标 ${page.nextCursor ?? "(没有)"}`,
    );
  },
};

const clobWsProbe: Probe = {
  id: "clob-ws",
  group: "clob",
  label: "WSS /ws/market · 实时盘口(涨跌模拟单)",
  needs: ["updownToken"],
  async run(c) {
    await wsProbe(c, MARKET_WS_URL, c.fx.updownToken!);
  },
};

/** 订阅一个 token,等第一份 book 快照。WebSocket 不走 fetch,交换自己记。 */
async function wsProbe(c: ProbeCtx, url: string, token: string): Promise<void> {
  const started = performance.now();
  const ex: Exchange = {
    method: "WS",
    rawUrl: url,
    url: displayUrl(url),
    status: null,
    error: null,
    ms: 0,
    notices: [],
    rawRows: null,
    firstRow: null,
  };
  c.exchanges.push(ex);
  await new Promise<void>((resolve) => {
    let ws: WsLike | null = null;
    let done = false;
    const finish = (
      outcome: { severity: Severity; code: string; message: string } | null,
    ) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ex.ms = Math.round(performance.now() - started);
      if (outcome) {
        c.add(outcome.severity, outcome.code, outcome.message);
        if (outcome.severity === "fail") ex.error = outcome.message;
      }
      if (ws) {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        try {
          ws.close();
        } catch {
          // 已经关了
        }
      }
      resolve();
    };
    const timer = setTimeout(
      () =>
        finish({
          severity: "warn",
          code: "ws_no_book",
          message: `${Math.round(c.env.wsTimeoutMs / 1000)} 秒内没收到盘口快照`,
        }),
      c.env.wsTimeoutMs,
    );
    try {
      ws = c.env.wsFactory(url);
    } catch (e) {
      finish({ severity: "fail", code: "ws_connect", message: `连不上:${errorMessage(e)}` });
      return;
    }
    ws.onopen = () => {
      ex.status = 101;
      ws?.send(JSON.stringify({ assets_ids: [token], type: "market" }));
    };
    ws.onmessage = (ev) => {
      const s = typeof ev.data === "string" ? ev.data : String(ev.data);
      if (s === "PONG") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(s);
      } catch {
        finish({
          severity: "fail",
          code: "ws_nonjson",
          message: `收到非 JSON 帧:${s.slice(0, 60)}`,
        });
        return;
      }
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
        const o = m as Record<string, unknown> | null;
        if (o?.event_type !== "book" || String(o.asset_id) !== token) continue;
        ex.rawRows = 1;
        ex.firstRow = o;
        if (!Array.isArray(o.bids) || !Array.isArray(o.asks)) {
          finish({
            severity: "fail",
            code: "ws_book_shape",
            message: "盘口快照里没有 bids / asks 数组",
          });
        } else {
          c.info(`${Math.round(performance.now() - started)} 毫秒收到盘口快照`);
          finish(null);
        }
        return;
      }
    };
    ws.onerror = () =>
      finish({ severity: "fail", code: "ws_error", message: "连接出错" });
    ws.onclose = (ev) => {
      const code = (ev as { code?: unknown } | null)?.code;
      finish({
        severity: "fail",
        code: "ws_closed",
        message: `还没收到快照就断开了${code != null ? `(code ${String(code)})` : ""}`,
      });
    };
  });
}

// 查余额用的地址:PUSD 合约自己。任何合法地址都能查,用它免得报告里出现
// 某个用户的钱包。
const RPC_PROBE_ADDRESS = "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb";

const rpcProbe: Probe = {
  id: "rpc",
  group: "chain",
  label: "POST eth_call · PUSD 余额",
  // 有两个备用 RPC:挂一个本站照样读得到,只算提醒;都挂了才失败(下面判)。
  soft: true,
  async run(c) {
    const failed: string[] = [];
    for (const rpc of DEFAULT_RPCS) {
      const v = await fetchPusdBalance(RPC_PROBE_ADDRESS, { rpcs: [rpc] });
      if (v == null) failed.push(new URL(rpc).host);
    }
    if (failed.length === DEFAULT_RPCS.length) {
      c.fail("rpc_all_down", `所有 RPC 都读不出 PUSD 余额(${failed.join("、")}):档案的现金余额会空`);
    } else if (failed.length > 0) {
      c.warn(`rpc_down:${failed.join(",")}`, `${failed.join("、")} 读不出 PUSD 余额,本站会退到下一个`);
    }
  },
};

const supplyProbe: Probe = {
  id: "rpc-supply",
  group: "chain",
  label: "POST eth_call · PUSD 总量",
  // 和余额一样有两个备用 RPC:挂一个只算提醒,都挂了才失败。
  soft: true,
  async run(c) {
    const failed: string[] = [];
    let supply: number | null = null;
    for (const rpc of DEFAULT_RPCS) {
      const v = await fetchPusdSupply({ rpcs: [rpc] });
      if (v == null) failed.push(new URL(rpc).host);
      else supply = v;
    }
    if (supply == null) {
      c.fail(
        "supply_all_down",
        `所有 RPC 都读不出 PUSD 总量(${failed.join("、")}):全站资金曲线上 PUSD 那条线会空`,
      );
      return;
    }
    if (failed.length > 0) {
      c.warn(
        `supply_down:${failed.join(",")}`,
        `${failed.join("、")} 读不出 PUSD 总量,本站会退到下一个`,
      );
    }
    if (supply < 1_000_000) {
      c.warn("supply_small", `PUSD 总量只有 ${fmtUsd(supply)},不像全站的数`);
    } else {
      c.info(`PUSD 总量 ${fmtUsd(supply)}`);
    }
  },
};

const changelogProbe: Probe = {
  id: "changelog",
  group: "docs",
  label: "docs.polymarket.com/changelog",
  // 文档站不是本站取数的上游:读不到只提醒。
  soft: true,
  async run(c) {
    for (const url of CHANGELOG_URLS) {
      const res = await fetchWithRetry(`${url}?nocache=${cacheBust()}`, {
        attempts: 2,
        timeoutMs: 15_000,
        headers: { "User-Agent": "polymarket-whalewatch", Accept: "text/markdown" },
        label: "canary_changelog",
      });
      if (!res.ok) continue;
      const entries = parseChangelog(await res.text());
      if (entries.length === 0) continue;
      for (const f of changelogFindings(entries, c.nowSec)) {
        c.add(f.severity, f.code, f.message);
      }
      return;
    }
    if (c.exchanges.some((e) => e.status === 200)) {
      for (const f of changelogFindings([], c.nowSec)) {
        c.add(f.severity, f.code, f.message);
      }
    } else {
      c.warn("changelog_unreachable", "变更日志读不到");
    }
  },
};

// ------------------------------------------------------------- 持仓日历(W2)

/**
 * 持仓日历(下一轮脑暴 W2,lib/positionSnapshot.ts):/v2/positions/snapshot 一个钱包某个已收盘 UTC 日
 * 的仓。形状 12-11 量过(每天跑的 positions-snapshot 守着);只在 PR 上跑的这一个量一页 1,000 行
 * 多大、按什么排,和限流多紧(隔 3、6、12 秒各问 5 天):本站队里两次请求隔多久按它定。会故意
 * 撞 429,所以是 soft。
 */
export const SNAPSHOT_PASS_ENV = "CANARY_SNAPSHOT_PASS";

/** UTC 日期 YYYY-MM-DD:往回 back 天(0 = 今天)。 */
export function utcDay(nowSec: number, back: number): string {
  return new Date((nowSec - back * 86_400) * 1000).toISOString().slice(0, 10);
}

const keysOf = (o: unknown): string =>
  o && typeof o === "object" && !Array.isArray(o)
    ? Object.keys(o as Record<string, unknown>).sort().join(",")
    : Array.isArray(o)
      ? `[${o.length}]`
      : String(o);

const brief = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s == null ? "undefined" : s.length > 60 ? `${s.slice(0, 60)}…` : s;
};

const snapshotShapeProbe: Probe = {
  id: "positions-snapshot-shape",
  group: "data-api",
  label:
    "GET /v2/positions/snapshot · 钱包某天收盘的仓:一页多大、怎么排、限流多紧(持仓日历,只在 PR 上跑)",
  optIn: SNAPSHOT_PASS_ENV,
  soft: true,
  timeoutMs: 330_000,
  async run(c) {
    const w = c.fx.lbWallet ?? c.fx.wallet;
    if (!w) {
      c.info("没有取样钱包,这一轮没验");
      return;
    }
    const sleep = c.env.pause;
    const ask = async (date: string, limit: number) => {
      const t0 = Date.now();
      const res = await fetchWithRetry(
        dataApiV2Url("/positions/snapshot", { user: w, date, limit }),
        {
          attempts: 1,
          timeoutMs: 20_000,
          headers: { "User-Agent": "polymarket-whalewatch" },
          label: "canary",
        },
      );
      const ms = Date.now() - t0;
      const ra = res.headers.get("retry-after");
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, ms, ra, body };
    };
    // 上一个探针刚问过一次:先等一个窗口。
    await sleep(20_000);
    // 一页 1,000 行:多大、多久、按什么排。
    const big = await ask(utcDay(c.nowSec, 1), SNAPSHOT_PAGE_LIMIT);
    if (big.status === 200) {
      const page = parseSnapshotPage(big.body);
      const values = page.rows.map((r) => r.value);
      let desc = 0;
      let asc = 0;
      for (let i = 1; i < values.length; i++) {
        if (values[i] <= values[i - 1]) desc++;
        if (values[i] >= values[i - 1]) asc++;
      }
      c.info(
        `limit=${SNAPSHOT_PAGE_LIMIT}:${big.ms} ms,${page.rawRows} 行,${JSON.stringify(big.body).length} 字节,` +
          `还有下一页 ${page.nextCursor ? "是" : "否"};合计 ${page.summary?.positions ?? "?"} 个仓;` +
          `市值从大到小的相邻对 ${desc}/${Math.max(0, values.length - 1)},从小到大 ${asc};前 5 个市值 ${values
            .slice(0, 5)
            .map((v) => v.toFixed(2))
            .join(", ")}`,
      );
    } else {
      c.info(`limit=${SNAPSHOT_PAGE_LIMIT}:HTTP ${big.status}(retry-after ${big.ra ?? "无"})`);
    }
    // 限流:不同的日子(每个网址都不一样,不吃缓存),隔 3、6、12 秒各问 5 次,中间各等 20 秒。
    let back = 2;
    for (const gap of [3_000, 6_000, 12_000]) {
      await sleep(20_000);
      const seen: string[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await ask(utcDay(c.nowSec, back++), 1);
        seen.push(
          r.status === 200
            ? `200(${(r.ms / 1000).toFixed(1)}s)`
            : `${r.status}${r.ra ? `/ra${r.ra}` : ""}`,
        );
        await sleep(gap);
      }
      c.info(`隔 ${gap / 1000} 秒问 5 天:${seen.join(" ")}`);
    }
  },
};

// ------------------------------------------------------------- 持仓奖励(W5)

/**
 * 持仓奖励(下一轮脑暴 W5):帮助中心那篇文章列的 18 个事件(2026-12-11 读)。只在 PR 上跑的这一个
 * 看 gamma 有没有字段说「这个市场开了持仓奖励」:把这些事件和一个不在单子上的事件的行里名字带
 * reward / hold 的键全列出来对比;也看单子上的事件还在不在、开着没有。
 */
export const HOLDING_PASS_ENV = "CANARY_HOLDING_PASS";

export const HOLDING_ARTICLE_SLUGS: readonly string[] = [
  "presidential-election-winner-2028",
  "republican-presidential-nominee-2028",
  "democratic-presidential-nominee-2028",
  "which-party-wins-2028-us-presidential-election",
  "balance-of-power-2026-midterms",
  "which-party-will-win-the-senate-in-2026",
  "which-party-will-win-the-house-in-2026",
  "erdoan-out-before-2027",
  "zelenskyy-out-as-ukraine-president-before-2027",
  "netanyahu-out-before-2027",
  "xi-jinping-out-before-2027",
  "putin-out-before-2027",
  "russia-x-ukraine-ceasefire-before-2027",
  "what-price-will-bitcoin-hit-before-2027",
  "what-price-will-ethereum-hit-before-2027",
  "what-price-will-hyperliquid-hit-before-2027",
  "what-price-will-solana-hit-before-2027",
  "what-price-will-xrp-hit-before-2027",
];

const REWARD_KEY = /reward|hold|incentive|yield|apy|apr/i;

function rewardKeys(o: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!o || typeof o !== "object") return out;
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (REWARD_KEY.test(k)) out.set(k, brief(v));
  }
  return out;
}

const holdingShapeProbe: Probe = {
  id: "holding-rewards-shape",
  group: "gamma",
  label:
    "gamma /events?slug= · 持仓奖励的事件还在不在、有没有字段标出开了奖励(/yield,只在 PR 上跑)",
  optIn: HOLDING_PASS_ENV,
  soft: true,
  timeoutMs: 120_000,
  async run(c) {
    const found = new Map<string, GammaRow>();
    for (let i = 0; i < HOLDING_ARTICLE_SLUGS.length; i += 10) {
      const chunk = HOLDING_ARTICLE_SLUGS.slice(i, i + 10);
      const { rows } = await fetchGammaPage(
        "events",
        { slug: [...chunk], limit: KEYSET_MAX_LIMIT },
        { label: "canary", timeoutMs: 20_000 },
      );
      for (const r of rows) {
        if (typeof r.slug === "string") found.set(r.slug, r);
      }
    }
    const missing = HOLDING_ARTICLE_SLUGS.filter((s) => !found.has(s));
    let markets = 0;
    let open = 0;
    const evKeys = new Map<string, Set<string>>();
    const mkKeys = new Map<string, Set<string>>();
    const add = (m: Map<string, Set<string>>, k: string, v: string) => {
      const set = m.get(k) ?? new Set<string>();
      if (set.size < 4) set.add(v);
      m.set(k, set);
    };
    for (const ev of found.values()) {
      for (const [k, v] of rewardKeys(ev)) add(evKeys, k, v);
      const ms = Array.isArray(ev.markets) ? (ev.markets as unknown[]) : [];
      for (const m of ms) {
        markets++;
        const mo = m as Record<string, unknown>;
        if (mo.closed !== true && mo.active !== false) open++;
        for (const [k, v] of rewardKeys(mo)) add(mkKeys, k, v);
      }
    }
    const fmt = (m: Map<string, Set<string>>) =>
      [...m].map(([k, vs]) => `${k}=${[...vs].join("|")}`).join(" ") || "(没有)";
    c.info(
      `单子上 ${HOLDING_ARTICLE_SLUGS.length} 个事件,找到 ${found.size} 个,${markets} 个市场,${open} 个开着` +
        (missing.length > 0 ? `;没找到:${missing.join("、")}` : ""),
    );
    c.info(`单子上的事件行里带 reward/hold 的键:${fmt(evKeys)}`);
    c.info(`单子上的市场行里带 reward/hold 的键:${fmt(mkKeys)}`);
    // 对照:取样市场所在的事件(多半不在单子上)。
    const other = c.fx.market?.eventSlug;
    if (other && !HOLDING_ARTICLE_SLUGS.includes(other)) {
      const { rows } = await fetchGammaPage(
        "events",
        { slug: [other], limit: 5 },
        { label: "canary", timeoutMs: 20_000 },
      );
      const ev = rows.find((r) => r.slug === other);
      if (ev) {
        const ek = new Map<string, Set<string>>();
        const mk = new Map<string, Set<string>>();
        for (const [k, v] of rewardKeys(ev)) add(ek, k, v);
        for (const m of Array.isArray(ev.markets) ? (ev.markets as unknown[]) : []) {
          for (const [k, v] of rewardKeys(m)) add(mk, k, v);
        }
        c.info(`对照事件 ${other}:事件 ${fmt(ek)};市场 ${fmt(mk)}`);
      }
    }
  },
};

// ------------------------------------------------------------- Kalshi(跨平台价差)

// 门 C(脑暴文档第五期的前置,2026-11-12 过了)用这几个探针从真实客户端探了一次 Kalshi。
// 现在引擎里有那条循环(lib/kalshiSweep.ts),每天这一轮只看它读的几条路由还是不是那样:
// 交易所状态、开着的事件(只翻前两页,看字段和翻页)、一个事件下的市场(价格、张数的写法)、
// 按票号一批读事件带嵌套的市场(循环读报价就靠它)。
//
// 改到那条循环的 PR 上(工作流设 CANARY_KALSHI_PASS=1)再多跑两个:链回 Kalshi 的地址
// 打不打得开,和真跑一轮循环 —— 本站的行情快照读一轮 Polymarket,Kalshi 的目录从头翻一遍,
// 配对、读报价、存进表,再用页面的读取层读出来,报价差和配对的样本。这两个只出读数和提醒
// (soft):一天跑一次嫌太重,每天去开 Kalshi 的网页也没必要。

/** Kalshi 事件行里本站要读的字段(lib/kalshi.ts parseKalshiEvent 和配对)。 */
export const KALSHI_EVENT_KEYS = [
  "event_ticker",
  "series_ticker",
  "title",
  "sub_title",
  "mutually_exclusive",
] as const;
/** Kalshi 市场行里本站要读的字段;价格、张数两种写法另外核对。 */
export const KALSHI_MARKET_KEYS = [
  "ticker",
  "event_ticker",
  "status",
  "close_time",
  "yes_sub_title",
] as const;
/** 开着的事件只翻这么多页(一页 200 个)、这么久:看字段和翻页,不是把目录翻完。 */
export const KALSHI_EVENT_PAGES = 2;
export const KALSHI_EVENT_BUDGET_MS = 20_000;
/** 按票号一批读:拿开着的事件里前几个(不含多元组合)去问。 */
export const KALSHI_BATCH_PROBE_TICKERS = 3;
/** 真跑那条循环的探针:只在这个环境变量是 "1" 时跑(工作流只在 PR 上设)。 */
export const KALSHI_PASS_ENV = "CANARY_KALSHI_PASS";
/**
 * 真跑一轮:循环自己一轮最多 4 分半,目录在一轮里翻不完就再跑一轮(接着上一轮的游标),
 * 最多两轮;加上先读一轮行情快照,10 分钟够了。
 */
export const KALSHI_SWEEP_PASSES = 2;
export const KALSHI_SWEEP_TIMEOUT_MS = 600_000;
const KALSHI_SWEEP_SAMPLES = 20;
/** 看一眼这些响应头:限额、缓存、前面有没有 CDN。 */
const KALSHI_HEADERS = [
  "server",
  "via",
  "cf-ray",
  "cf-cache-status",
  "cache-control",
  "age",
  "content-encoding",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "ratelimit",
  "ratelimit-policy",
  "retry-after",
];

const countTop = <T>(items: readonly T[], key: (t: T) => string, n: number): string =>
  [...items.reduce((m, t) => m.set(key(t), (m.get(key(t)) ?? 0) + 1), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k} ${v}`)
    .join("、");

const kalshiStatusProbe: Probe = {
  id: "kalshi-status",
  group: "kalshi",
  label: "GET /exchange/status · 交易所状态(连不连得上)",
  async run(c) {
    const s = await fetchKalshiStatus();
    c.requireKeys(
      c.firstRow(),
      ["exchange_active", "trading_active"],
      "Kalshi /exchange/status",
    );
    c.info(`exchange_active ${s.exchangeActive},trading_active ${s.tradingActive}`);
  },
};

const kalshiAltHostProbe: Probe = {
  id: "kalshi-alt-host",
  group: "kalshi",
  label: "GET /exchange/status · 旧主机 api.elections.kalshi.com",
  // 本站读的是推荐主机;旧主机只是看看它还在不在,答不上来只算提醒。
  soft: true,
  async run(c) {
    const s = await fetchKalshiStatus({ base: KALSHI_API_ALT });
    c.info(`旧主机也答:exchange_active ${s.exchangeActive}`);
  },
};

const kalshiEventsProbe: Probe = {
  id: "kalshi-events",
  group: "kalshi",
  label: "GET /events?status=open · 开着的事件(按游标翻前两页)",
  async run(c) {
    // 先要一个事件,只为看响应头(限额、缓存、CDN);URL 和下面翻页的不同,报告里
    // 不会被当成同一个请求的重试。
    const peek = await fetch(kalshiUrl("/events", { status: "open", limit: 1 }), {
      signal: AbortSignal.timeout(15_000),
    });
    await peek.text();
    const seen = KALSHI_HEADERS.flatMap((h) => {
      const v = peek.headers.get(h);
      return v == null ? [] : [`${h}: ${v.slice(0, 80)}`];
    });
    c.info(`响应头:${seen.length > 0 ? seen.join(",") : "没有限额、缓存相关的头"}`);
    const read = await fetchKalshiEvents({
      maxPages: KALSHI_EVENT_PAGES,
      budgetMs: KALSHI_EVENT_BUDGET_MS,
    });
    c.requireKeys(c.firstRow(), KALSHI_EVENT_KEYS, "Kalshi /events 的行");
    if (read.stop === "error" && read.pages === 0) {
      // 非 2xx 由请求层报;这里兜住「答了 2xx 但形状认不出」。
      if (read.error && /形状认不出|不是 JSON/.test(read.error)) {
        c.fail("kalshi_events_shape", `第一页就读不动:${read.error}`);
      }
      return;
    }
    c.expectRows(read.events.length, "Kalshi 开着的事件");
    const stop =
      read.stop === "end"
        ? "翻到了头"
        : read.stop === "budget"
          ? `${KALSHI_EVENT_BUDGET_MS / 1000} 秒没翻完`
          : read.stop === "pages"
            ? `只翻前 ${KALSHI_EVENT_PAGES} 页,还有下一页`
            : `翻到第 ${read.pages + 1} 页出错:${read.error}`;
    if (read.stop === "error") {
      // 循环翻目录时也会碰到:它记下游标,下一轮接着翻。
      c.warn("kalshi_events_partial", `开着的事件只读到前 ${read.pages} 页:${read.error}`);
    }
    const mve = read.events.filter((e) => e.multivariate).length;
    c.info(
      `开着的事件 ${read.events.length} 个(${read.pages} 页,${(read.bytes / 1e6).toFixed(1)} MB,${stop});` +
        `多元组合 ${mve} 个,缺票号或标题 ${read.unreadable} 行,系列 ${new Set(read.events.map((e) => e.seriesTicker)).size} 个,` +
        `互斥 ${read.events.filter((e) => e.mutuallyExclusive).length} 个`,
    );
    c.info(
      `前 5 个:${read.events
        .slice(0, 5)
        .map((e) => `${e.eventTicker}「${e.title}${e.subTitle ? ` · ${e.subTitle}` : ""}」`)
        .join(",")}`,
    );
    if (read.events.length > 0) {
      c.fx.kalshiEvents = read.events;
      c.fx.kalshiEvent = read.events[0].eventTicker;
    }
  },
};

const kalshiMarketsProbe: Probe = {
  id: "kalshi-markets",
  group: "kalshi",
  label: "GET /markets?event_ticker= · 一个事件下的市场(价格、张数的写法)",
  needs: ["kalshiEvent"],
  async run(c) {
    const r = await fetchKalshiMarkets(c.fx.kalshiEvent!);
    const row = c.firstRow();
    c.requireKeys(row, KALSHI_MARKET_KEYS, "Kalshi /markets 的行");
    c.expectRows(r.markets.length, "Kalshi 市场");
    if (!row) return;
    const has = (k: string) => k in row;
    const price = has("yes_bid_dollars") ? "美元字符串" : has("yes_bid") ? "整数分" : null;
    const count = has("volume_24h_fp") ? "定点字符串" : has("volume_24h") ? "整数" : null;
    if (!price) {
      c.fail("kalshi_price_fields", "市场行里没有 yes_bid_dollars 也没有 yes_bid:读不出价格");
    }
    if (!count) {
      c.warn("kalshi_volume_fields", "市场行里没有 volume_24h_fp 也没有 volume_24h:读不出成交");
    }
    c.info(
      `${c.fx.kalshiEvent} 有 ${r.markets.length} 个市场;价格是${price ?? "—"},张数是${count ?? "—"};` +
        `status ${countTop(r.markets, (m) => m.status ?? "—", 5)};` +
        `有买一卖一的 ${r.markets.filter((m) => m.yesBid != null && m.yesAsk != null).length} 个`,
    );
  },
};

/** 拿去试的几个事件:开着的事件里前几个,不含多元组合(循环也不配它们)。 */
const probeTickers = (events: readonly KalshiEvent[], n: number): string[] =>
  events
    .filter((e) => !e.multivariate)
    .slice(0, n)
    .map((e) => e.eventTicker);

const kalshiBatchProbe: Probe = {
  id: "kalshi-batch",
  group: "kalshi",
  label: "GET /events?tickers=…&with_nested_markets=true · 按票号一批读(循环读报价用)",
  needs: ["kalshiEvents"],
  async run(c) {
    const tickers = probeTickers(c.fx.kalshiEvents!, KALSHI_BATCH_PROBE_TICKERS);
    if (tickers.length === 0) {
      c.info("开着的事件全是多元组合:没有拿得出来试的");
      return;
    }
    const r = await fetchKalshiEventsByTicker(tickers);
    const nested = r.events.filter((e) => e.markets != null);
    const markets = nested.reduce((n, e) => n + (e.markets?.length ?? 0), 0);
    if (r.events.length === 0) {
      // 循环把这一批当成没读到,旧的报价留着、慢慢过期:/compare 会空掉。
      c.fail(
        "kalshi_batch_empty",
        `问了 ${tickers.length} 个事件,一个都没回${r.foreign > 0 ? `(回了 ${r.foreign} 个没问的:上游可能不认 tickers 了)` : ""}`,
      );
    } else if (r.foreign > 0) {
      c.warn("kalshi_batch_foreign", `回了 ${r.foreign} 个没问的事件(本站只收所问的,不影响读数)`);
    }
    if (r.events.length > 0 && nested.length === 0) {
      // 循环会退到一个事件一个事件地读市场,一轮最多补 10 个:大部分报价会读不到。
      c.warn("kalshi_batch_no_nested", "回来的事件都没带 markets:with_nested_markets 不灵了");
    }
    c.info(
      `问了 ${tickers.join(",")};回了 ${r.events.length} 个所问的(${(r.bytes / 1e3).toFixed(0)} KB),` +
        `${nested.length} 个带着市场,共 ${markets} 个`,
    );
  },
};

const kalshiLinkProbe: Probe = {
  id: "kalshi-link",
  group: "kalshi",
  label: "kalshi.com/markets/<系列> · 跨平台价差链回 Kalshi 的地址",
  needs: ["kalshiEvents"],
  soft: true,
  optIn: KALSHI_PASS_ENV,
  async run(c) {
    const e = c.fx.kalshiEvents!.find((x) => !x.multivariate) ?? c.fx.kalshiEvents![0];
    const url = kalshiPageUrl(e.seriesTicker, e.eventTicker);
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    const body = await res.text();
    // 非 2xx 由请求层报(soft:提醒)。
    c.info(
      `${url} → ${res.status}${res.redirected ? `(跳到 ${res.url})` : ""},${(body.length / 1e3).toFixed(0)} KB`,
    );
  },
};

const pp = (v: number | null): string =>
  v == null ? "—" : `${(v * 100).toFixed(1)} 个百分点`;
const share = (k: number, n: number): string =>
  n === 0 ? "—" : `${k}(${Math.round((k / n) * 100)}%)`;
const cents = (v: number | null): string => (v == null ? "—" : `${Math.round(v * 100)}¢`);
const clip = (s: string, n = 40): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function statsLine(what: string, s: CompareStats): string {
  return (
    `${what} ${s.priced} 对:价差绝对值中位 ${pp(s.medianAbs)},≤5 个百分点 ${share(s.within5, s.priced)},` +
    `>10 个百分点 ${share(s.over10, s.priced)}`
  );
}

/**
 * 一对结果一行。full:标题不截,结果名的市场和 Kalshi 的事件标题也写上 —— 差得多的那几对
 * 要看清两边问的是什么(截短的标题曾让人把「低于 $68,000」读成了价位区间)。
 */
function rowLine(r: CompareRow, full = false): string {
  const [ev, lab, kl] = full ? [90, 140, 60] : [36, 28, 24];
  const pmName =
    full && r.kind === "outcome" && r.marketTitle ? `${r.label}(${clip(r.marketTitle, ev)})` : clip(r.label, lab);
  return (
    `「${clip(r.eventTitle, ev)}」${pmName} ${cents(r.pmPrice)}${r.pmTwoSided ? "" : "(参考)"}` +
    ` ↔ ${r.ticker}${full ? `「${clip(r.kalshiTitle, ev)}」` : ""}「${clip(r.kalshiLabel ?? r.kalshiTitle, kl)}」` +
    `${cents(r.kalshiPrice)}${r.kalshiTwoSided ? "" : "(参考)"}` +
    `,差 ${r.gap == null ? "—" : `${(r.gap * 100).toFixed(1)}¢`},配对 ${(r.single ? r.eventScore : r.legScore).toFixed(2)}`
  );
}

const kalshiSweepProbe: Probe = {
  id: "kalshi-sweep",
  group: "kalshi",
  label: "跨平台价差那条循环 · 真跑一轮(快照 → 目录 → 配对 → 报价 → 读取层)",
  soft: true,
  optIn: KALSHI_PASS_ENV,
  timeoutMs: KALSHI_SWEEP_TIMEOUT_MS,
  async run(c) {
    const db = openDb(":memory:");
    try {
      const sweep = await runMarketSweep(db);
      c.info(
        `行情快照:${sweep.pages} 页,${sweep.listed} 个市场(短周期盘 ${sweep.shortWindow} 个)` +
          `${sweep.complete ? "" : ",没读完"}${sweep.error ? `:${sweep.error}` : ""}`,
      );
      if (sweep.listed === 0) {
        c.warn("pm_top_empty", "Polymarket 的行情快照一个市场都没读到,没法配对");
        return;
      }
      const cat = createKalshiCatalog();
      let run: KalshiRun | null = null;
      for (let i = 0; i < KALSHI_SWEEP_PASSES; i++) {
        run = await runKalshiPass(db, cat);
        c.info(`第 ${i + 1} 轮:${kalshiLogLine(run)}`);
        // 存下了报价,或者目录翻完了却什么都没配上(再跑也一样):不用再跑。
        if (run.lastOkAt != null || (cat.completeAt != null && run.eventPairs === 0)) break;
      }
      if (run == null || run.lastOkAt == null) {
        c.warn(
          "kalshi_sweep_no_quotes",
          `跑了 ${KALSHI_SWEEP_PASSES} 轮没存下报价${run?.error ? `:${run.error}` : ""}`,
        );
        return;
      }
      if (run.quoteFailed > 0 || run.timedOut) {
        c.warn(
          "kalshi_sweep_partial",
          `最后一轮${run.quoteFailed > 0 ? ` ${run.quoteFailed} 批报价没读到` : ""}${run.timedOut ? ",时间到了没做完" : ""}`,
        );
      }
      const board = readCompareBoard(db, Math.floor(Date.now() / 1000));
      const all = compareStats(board.rows);
      c.info(
        `读取层(/api/compare 读的那一份):${all.events} 个事件、${all.pairs} 对结果。` +
          `${statsLine("两边都有价的", all)}。` +
          `${statsLine("两边都有买一卖一的", compareStats(board.rows.filter(bothTwoSided)))}`,
      );
      for (const r of board.rows.slice(0, KALSHI_SWEEP_SAMPLES)) c.info(`样本:${rowLine(r)}`);
      // 差得最多的几对:多半是配错了、或者两边问的不是一件事,看这里调配对。
      const widest = board.rows
        .filter((r) => r.gap != null)
        .sort((a, b) => Math.abs(b.gap!) - Math.abs(a.gap!))
        .slice(0, 10);
      for (const r of widest) c.info(`差得多:${rowLine(r, true)}`);
    } finally {
      db.close();
    }
  },
};

/** 跑的顺序:先跑取夹具的(成交流、榜单、大赢家、涨跌盘),再跑依赖它们的。 */
// ------------------------------------------------- Y3:上游三处小变化(只在 PR 上跑)
//
// 2026-12 上游的三处变化,写正式代码之前先在运行器上看真实字段(开发环境连不上 Polymarket):
// - 市场 WebSocket 的盘口消息加了 epoch + seq(12-29 起 hash 变空串)。录制器要按它们判漏更新,
//   但字段在消息的哪一层(顶层还是 price_changes 的每一项)、seq 是按资产连续还是按连接连续,
//   文档没写清:ws-market-seq 订阅当前这一轮涨跌盘,收 20 秒消息,把这些原样报出来。
// - /v2/positions 的行加了 metadata(module、instrument)。positions-metadata 看取样钱包的仓
//   里有几行带、module 有哪些值;positions-instrument 找 module 不是普通二元的行,把 instrument
//   的样子打出来(区间、阶梯这类盘的档位字段)。
// 三个都只在 CANARY_Y3_PASS=1 时跑:结论写进那个 PR 的说明,每天那一轮不跑(字段还没铺开时
// 每天都会报提醒)。
export const Y3_PASS_ENV = "CANARY_Y3_PASS";
/** ws-market-seq 收多久的消息。 */
export const WS_SEQ_LISTEN_MS = 20_000;

export interface PositionMetaSummary {
  rows: number;
  withMetadata: number;
  withModule: number;
  modules: Record<string, number>;
  /** 出现过的 instrument 的键(去重,排好序)。 */
  instrumentKeys: string[];
  /** module 不是 binary 的前几行(只留 metadata、标题、结果名)。 */
  nonBinary: Record<string, unknown>[];
}

const asObj = (v: unknown): Record<string, unknown> | null =>
  v != null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

/** 一批持仓行里 metadata 的样子。纯函数。 */
export function summarizePositionMetadata(
  rows: readonly unknown[],
  sampleMax = 3,
): PositionMetaSummary {
  const out: PositionMetaSummary = {
    rows: rows.length,
    withMetadata: 0,
    withModule: 0,
    modules: {},
    instrumentKeys: [],
    nonBinary: [],
  };
  const keys = new Set<string>();
  for (const r of rows) {
    const row = asObj(r);
    const meta = asObj(row?.metadata);
    if (!meta) continue;
    out.withMetadata++;
    const mod = typeof meta.module === "string" ? meta.module : null;
    if (mod) {
      out.withModule++;
      out.modules[mod] = (out.modules[mod] ?? 0) + 1;
    }
    const inst = asObj(meta.instrument);
    if (inst) for (const k of Object.keys(inst)) keys.add(k);
    if (
      mod &&
      mod.toLowerCase() !== "binary" &&
      out.nonBinary.length < sampleMax
    ) {
      out.nonBinary.push({
        title: row?.title ?? null,
        outcome: row?.outcome ?? null,
        metadata: meta,
      });
    }
  }
  out.instrumentKeys = [...keys].sort();
  return out;
}

export interface WsSeqSummary {
  messages: number;
  byType: Record<string, number>;
  /** epoch / seq / hash 出现在哪一层:顶层("top")、price_changes 的项("change")。 */
  where: Record<"epoch" | "seq" | "hash", ("top" | "change")[]>;
  /** 顶层 hash 是空串的消息数、非空的消息数。 */
  hashEmpty: number;
  hashSet: number;
  /** 同一资产、同一 epoch 里相邻两条 seq 的差:1 的、大于 1 的、不增反减的。 */
  seqSteps: { one: number; gap: number; back: number };
  /** 同一资产 epoch 变了几次。 */
  epochChanges: number;
  /** 同样的比法,按市场(condition)而不是资产:seq 若按市场编号,这一组才是 +1。 */
  seqStepsByMarket: { one: number; gap: number; back: number };
  /** book 消息的 seq 和同一资产上一条变化比:相等、落后、超前;没带 seq 的(订阅时的首份快照)。 */
  bookVsLast: { equal: number; behind: number; ahead: number; noSeq: number };
  /** 每种消息的第一条(原样,数组截短)。 */
  samples: Record<string, unknown>;
}

const clipSample = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.slice(0, 2).map(clipSample);
  const o = asObj(v);
  if (!o) return v;
  return Object.fromEntries(
    Object.entries(o).map(([k, x]) => [k, clipSample(x)]),
  );
};

const numOf = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** 市场 WebSocket 收到的一串 JSON 帧里 epoch / seq / hash 的样子。纯函数。 */
export function analyzeWsSeq(frames: readonly unknown[]): WsSeqSummary {
  const out: WsSeqSummary = {
    messages: 0,
    byType: {},
    where: { epoch: [], seq: [], hash: [] },
    hashEmpty: 0,
    hashSet: 0,
    seqSteps: { one: 0, gap: 0, back: 0 },
    epochChanges: 0,
    seqStepsByMarket: { one: 0, gap: 0, back: 0 },
    bookVsLast: { equal: 0, behind: 0, ahead: 0, noSeq: 0 },
    samples: {},
  };
  const mark = (k: "epoch" | "seq" | "hash", at: "top" | "change") => {
    if (!out.where[k].includes(at)) out.where[k].push(at);
  };
  const epochOf = (v: unknown): string | null =>
    v == null || v === "" ? null : String(v);
  const last = new Map<string, { epoch: string | null; seq: number }>();
  const step = (asset: string, epoch: string | null, seq: number | null) => {
    if (seq == null) return;
    const prev = last.get(asset);
    if (prev) {
      if (epoch !== prev.epoch) out.epochChanges++;
      else if (seq === prev.seq + 1) out.seqSteps.one++;
      else if (seq > prev.seq + 1) out.seqSteps.gap++;
      else out.seqSteps.back++;
    }
    last.set(asset, { epoch, seq });
  };
  const lastByMarket = new Map<string, { epoch: string | null; seq: number }>();
  const stepMarket = (market: unknown, epoch: string | null, seq: number | null) => {
    if (seq == null || typeof market !== "string" || !market) return;
    const prev = lastByMarket.get(market);
    if (prev && epoch === prev.epoch) {
      if (seq === prev.seq + 1) out.seqStepsByMarket.one++;
      else if (seq > prev.seq + 1) out.seqStepsByMarket.gap++;
      else out.seqStepsByMarket.back++;
    }
    lastByMarket.set(market, { epoch, seq });
  };
  for (const f of frames) {
    for (const m of Array.isArray(f) ? f : [f]) {
      const o = asObj(m);
      if (!o) continue;
      out.messages++;
      if ("seq" in o) stepMarket(o.market, epochOf(o.epoch), numOf(o.seq));
      const type = String(o.event_type ?? "?");
      out.byType[type] = (out.byType[type] ?? 0) + 1;
      if (!(type in out.samples)) out.samples[type] = clipSample(o);
      for (const k of ["epoch", "seq", "hash"] as const)
        if (k in o) mark(k, "top");
      if ("hash" in o) {
        if (o.hash === "" || o.hash == null) out.hashEmpty++;
        else out.hashSet++;
      }
      const changes = Array.isArray(o.price_changes) ? o.price_changes : [];
      for (const ch of changes) {
        const c = asObj(ch);
        if (!c) continue;
        for (const k of ["epoch", "seq", "hash"] as const)
          if (k in c) mark(k, "change");
      }
      if (type === "book") {
        const seq = numOf(o.seq);
        const prev = last.get(String(o.asset_id ?? "?"));
        if (seq == null) out.bookVsLast.noSeq++;
        else if (prev && prev.epoch === epochOf(o.epoch)) {
          if (seq === prev.seq) out.bookVsLast.equal++;
          else if (seq < prev.seq) out.bookVsLast.behind++;
          else out.bookVsLast.ahead++;
        }
      } else if ("seq" in o) {
        step(
          String(o.asset_id ?? o.market ?? "?"),
          epochOf(o.epoch),
          numOf(o.seq),
        );
      } else {
        for (const ch of changes) {
          const c = asObj(ch);
          if (c && "seq" in c)
            step(
              String(c.asset_id ?? "?"),
              epochOf(c.epoch ?? o.epoch),
              numOf(c.seq),
            );
        }
      }
    }
  }
  return out;
}

async function readPositionRows(wallet: string): Promise<unknown[]> {
  const url = dataApiV2Url("/positions", {
    user: wallet,
    status: "OPEN",
    limit: 100,
    _cb: cacheBust(),
  });
  const res = await fetchWithRetry(url, {
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "canary-y3",
  });
  if (!res.ok) throw new Error(`/v2/positions ${res.status}`);
  return readV2Page(await res.json()).rows;
}

const positionsMetadataProbe: Probe = {
  id: "positions-metadata",
  group: "data-api",
  label: "GET /v2/positions · 行里的 metadata.module(只在 PR 上跑)",
  optIn: Y3_PASS_ENV,
  needs: ["wallet"],
  async run(c) {
    const wallets = [c.fx.wallet, c.fx.lbWallet].filter(
      (w): w is string => typeof w === "string",
    );
    const rows: unknown[] = [];
    for (const w of wallets) rows.push(...(await readPositionRows(w)));
    const s = summarizePositionMetadata(rows);
    c.info(
      `${wallets.length} 个钱包 ${s.rows} 行仓:带 metadata 的 ${s.withMetadata} 行,带 module 的 ${s.withModule} 行;module 取值 ${JSON.stringify(s.modules)}`,
    );
    if (s.rows > 0 && s.withModule === 0) {
      c.warn(
        "positions_no_module",
        "持仓行里都没有 metadata.module:上游还没铺开,或者字段名不一样",
      );
    }
    const first = rows.find((r) => asObj(asObj(r)?.metadata));
    if (first)
      c.info(
        `第一行的 metadata:${JSON.stringify(asObj(first)!.metadata).slice(0, 400)}`,
      );
  },
};

const positionsInstrumentProbe: Probe = {
  id: "positions-instrument",
  group: "data-api",
  label: "GET /v2/positions · 非二元盘的 metadata.instrument(只在 PR 上跑)",
  optIn: Y3_PASS_ENV,
  needs: ["wallet"],
  async run(c) {
    const wallets = [c.fx.wallet, c.fx.lbWallet].filter(
      (w): w is string => typeof w === "string",
    );
    const rows: unknown[] = [];
    for (const w of wallets) rows.push(...(await readPositionRows(w)));
    const s = summarizePositionMetadata(rows, 5);
    c.info(`instrument 出现过的键:${s.instrumentKeys.join("、") || "(没有)"}`);
    if (s.nonBinary.length === 0) {
      c.info("取样钱包的仓里没有 module 不是 binary 的行,这一轮没看到档位字段");
      return;
    }
    for (const r of s.nonBinary)
      c.info(`非二元行:${JSON.stringify(r).slice(0, 500)}`);
  },
};

const wsMarketSeqProbe: Probe = {
  id: "ws-market-seq",
  group: "clob",
  label: "WSS /ws/market · 盘口消息的 epoch、seq、hash(只在 PR 上跑)",
  optIn: Y3_PASS_ENV,
  needs: ["updownToken"],
  timeoutMs: 60_000,
  async run(c) {
    // 取样时挑的 5 分钟盘到这里多半已经收盘(收盘的盘不再推消息):按现在的时钟重新找当前窗口,
    // 再加上大额成交流里那个市场,保证这 20 秒里有消息可看。
    const tokens = new Set<string>();
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const { found } = await discoverMarkets([
        { coin: "btc", duration: "5m", windowStart: windowStart(nowSec, "5m") },
      ]);
      for (const f of found) {
        tokens.add(f.upToken);
        tokens.add(f.downToken);
      }
    } catch {
      // 找不到就用取样时的 token
    }
    if (tokens.size === 0) tokens.add(c.fx.updownToken!);
    if (c.fx.market?.tokenId) tokens.add(c.fx.market.tokenId);
    c.info(`订阅 ${tokens.size} 个 token`);
    const frames: unknown[] = [];
    const ex: Exchange = {
      method: "WS",
      rawUrl: MARKET_WS_URL,
      url: displayUrl(MARKET_WS_URL),
      status: null,
      error: null,
      ms: 0,
      notices: [],
      rawRows: null,
      firstRow: null,
    };
    c.exchanges.push(ex);
    const started = performance.now();
    await new Promise<void>((resolve) => {
      let ws: WsLike | null = null;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (ws) {
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
          try {
            ws.close();
          } catch {
            // 已经关了
          }
        }
        resolve();
      };
      // 收多久走 c.env.pause(测试里立刻返回);连接先断了就提前收尾。
      void c.env.pause(WS_SEQ_LISTEN_MS).then(done);
      try {
        ws = c.env.wsFactory(MARKET_WS_URL);
      } catch (e) {
        c.fail("ws_connect", `连不上:${errorMessage(e)}`);
        done();
        return;
      }
      ws.onopen = () => {
        ex.status = 101;
        ws?.send(JSON.stringify({ assets_ids: [...tokens], type: "market" }));
      };
      ws.onmessage = (ev) => {
        const s = typeof ev.data === "string" ? ev.data : String(ev.data);
        if (s === "PONG") return;
        try {
          frames.push(JSON.parse(s));
        } catch {
          // 非 JSON 帧不计
        }
      };
      ws.onerror = () => {
        c.fail("ws_error", "连接出错");
        done();
      };
      ws.onclose = () => done();
    });
    ex.ms = Math.round(performance.now() - started);
    const s = analyzeWsSeq(frames);
    ex.rawRows = s.messages;
    c.info(
      `${Math.round(ex.ms / 1000)} 秒收到 ${s.messages} 条消息:${JSON.stringify(s.byType)}`,
    );
    c.info(
      `字段位置:epoch ${s.where.epoch.join("+") || "没有"},seq ${s.where.seq.join("+") || "没有"},hash ${s.where.hash.join("+") || "没有"};顶层 hash 空串 ${s.hashEmpty} 条、非空 ${s.hashSet} 条`,
    );
    c.info(
      `同一资产相邻 seq:+1 的 ${s.seqSteps.one} 次,跳号 ${s.seqSteps.gap} 次,倒退 ${s.seqSteps.back} 次;epoch 变了 ${s.epochChanges} 次;按市场比:+1 的 ${s.seqStepsByMarket.one} 次,跳号 ${s.seqStepsByMarket.gap} 次,倒退 ${s.seqStepsByMarket.back} 次`,
    );
    c.info(
      `book 的 seq 和同一资产上一条变化比:相等 ${s.bookVsLast.equal},落后 ${s.bookVsLast.behind},超前 ${s.bookVsLast.ahead};没带 seq 的 ${s.bookVsLast.noSeq}`,
    );
    for (const [type, sample] of Object.entries(s.samples)) {
      c.info(`${type} 样本:${JSON.stringify(sample).slice(0, 600)}`);
    }
    if (s.messages === 0) c.warn("ws_seq_silent", "这段时间一条消息都没收到");
    else if (s.where.seq.length === 0) {
      c.warn("ws_no_seq", "消息里没有 seq:上游还没铺开,或者字段名不一样");
    }
  },
};

// ------------------------------------------------------------- Y13 新盘雷达(T36,只在 PR 上跑)
//
// 市场 WebSocket 订阅时带 custom_feature_enabled: true 会多推 best_bid_ask、new_market、market_resolved
// (docs.polymarket.com/api-reference/wss/market,2026-12-18 读)。开发环境连不上 ws-subscriptions-clob,新盘
// 雷达(lib/newMarkets.ts)按文档写:ws-market-features 在运行器上照引擎的订阅方式连一次,收 90 秒,确认三种事件
// 真的会来、new_market 是不是不管订了什么都推、字段在不在。只在 CANARY_NEW_MARKETS_PASS=1 时跑(新盘一小时
// 才几个,每天那一轮收 90 秒常常一个都碰不到,会天天报提醒)。
export const NEW_MARKETS_PASS_ENV = "CANARY_NEW_MARKETS_PASS";
/** ws-market-features 收多久。 */
export const WS_FEATURES_LISTEN_MS = 90_000;
/** new_market / market_resolved 里引擎要用的字段。 */
export const NEW_MARKET_FIELDS = ["market", "assets_ids", "outcomes", "question", "slug", "timestamp"] as const;
export const RESOLVED_FIELDS = ["market", "winning_asset_id", "winning_outcome", "timestamp"] as const;

export interface WsFeatureSummary {
  messages: number;
  byType: Record<string, number>;
  newMarket: { count: number; missing: string[]; eventSlug: number; sample: unknown };
  resolved: { count: number; missing: string[]; sample: unknown };
  bestBidAsk: { count: number; sample: unknown };
}

/** 一串帧里三种扩展事件的样子。纯函数。missing = 至少一条缺这个字段。 */
export function analyzeWsFeatures(frames: readonly unknown[]): WsFeatureSummary {
  const out: WsFeatureSummary = {
    messages: 0,
    byType: {},
    newMarket: { count: 0, missing: [], eventSlug: 0, sample: null },
    resolved: { count: 0, missing: [], sample: null },
    bestBidAsk: { count: 0, sample: null },
  };
  const miss = (o: Record<string, unknown>, fields: readonly string[], into: string[]) => {
    for (const f of fields) {
      const v = o[f];
      const empty = v == null || v === "" || (Array.isArray(v) && v.length === 0);
      if (empty && !into.includes(f)) into.push(f);
    }
  };
  for (const f of frames) {
    for (const m of Array.isArray(f) ? f : [f]) {
      const o = asObj(m);
      if (!o) continue;
      out.messages++;
      const type = String(o.event_type ?? "?");
      out.byType[type] = (out.byType[type] ?? 0) + 1;
      if (type === "new_market") {
        out.newMarket.count++;
        miss(o, NEW_MARKET_FIELDS, out.newMarket.missing);
        if (typeof asObj(o.event_message)?.slug === "string") out.newMarket.eventSlug++;
        out.newMarket.sample ??= clipSample(o);
      } else if (type === "market_resolved") {
        out.resolved.count++;
        miss(o, RESOLVED_FIELDS, out.resolved.missing);
        out.resolved.sample ??= clipSample(o);
      } else if (type === "best_bid_ask") {
        out.bestBidAsk.count++;
        out.bestBidAsk.sample ??= clipSample(o);
      }
    }
  }
  return out;
}

const wsMarketFeaturesProbe: Probe = {
  id: "ws-market-features",
  group: "clob",
  label: "WSS /ws/market · 扩展事件 new_market、market_resolved、best_bid_ask(只在 PR 上跑)",
  optIn: NEW_MARKETS_PASS_ENV,
  needs: ["updownToken"],
  timeoutMs: 120_000,
  async run(c) {
    // 和引擎一样:订一两个普通资产当种子(订阅不能为空),打开扩展事件、不要首份盘口。
    const tokens = new Set<string>();
    if (c.fx.market?.tokenId) tokens.add(c.fx.market.tokenId);
    if (tokens.size === 0) tokens.add(c.fx.updownToken!);
    c.info(`订阅 ${tokens.size} 个 token,打开 custom_feature_enabled,收 ${WS_FEATURES_LISTEN_MS / 1000} 秒`);
    const frames: unknown[] = [];
    const ex: Exchange = {
      method: "WS",
      rawUrl: MARKET_WS_URL,
      url: displayUrl(MARKET_WS_URL),
      status: null,
      error: null,
      ms: 0,
      notices: [],
      rawRows: null,
      firstRow: null,
    };
    c.exchanges.push(ex);
    const started = performance.now();
    await new Promise<void>((resolve) => {
      let ws: WsLike | null = null;
      let finished = false;
      let ping: ReturnType<typeof setInterval> | null = null;
      const done = () => {
        if (finished) return;
        finished = true;
        if (ping) clearInterval(ping);
        if (ws) {
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
          try {
            ws.close();
          } catch {
            // 已经关了
          }
        }
        resolve();
      };
      void c.env.pause(WS_FEATURES_LISTEN_MS).then(done);
      try {
        ws = c.env.wsFactory(MARKET_WS_URL);
      } catch (e) {
        c.fail("ws_connect", `连不上:${errorMessage(e)}`);
        done();
        return;
      }
      ws.onopen = () => {
        ex.status = 101;
        ws?.send(
          JSON.stringify({
            assets_ids: [...tokens],
            type: "market",
            custom_feature_enabled: true,
            initial_dump: false,
          }),
        );
        // 90 秒比上游的静默判死长:每 10 秒 PING 一次,和引擎一样。
        ping = setInterval(() => {
          try {
            ws?.send("PING");
          } catch {
            // 连接没了,等 onclose
          }
        }, 10_000);
      };
      ws.onmessage = (ev) => {
        const s = typeof ev.data === "string" ? ev.data : String(ev.data);
        if (s === "PONG") return;
        try {
          frames.push(JSON.parse(s));
        } catch {
          // 非 JSON 帧不计
        }
      };
      ws.onerror = () => {
        c.fail("ws_error", "连接出错");
        done();
      };
      ws.onclose = () => done();
    });
    ex.ms = Math.round(performance.now() - started);
    const s = analyzeWsFeatures(frames);
    ex.rawRows = s.messages;
    c.info(`${Math.round(ex.ms / 1000)} 秒收到 ${s.messages} 条消息:${JSON.stringify(s.byType)}`);
    c.info(
      `new_market ${s.newMarket.count} 条(带 event_message.slug 的 ${s.newMarket.eventSlug} 条,缺字段:${s.newMarket.missing.join("、") || "没有"});market_resolved ${s.resolved.count} 条(缺字段:${s.resolved.missing.join("、") || "没有"});best_bid_ask ${s.bestBidAsk.count} 条`,
    );
    if (s.newMarket.sample) c.info(`new_market 样本:${JSON.stringify(s.newMarket.sample).slice(0, 700)}`);
    if (s.resolved.sample) c.info(`market_resolved 样本:${JSON.stringify(s.resolved.sample).slice(0, 500)}`);
    if (s.bestBidAsk.sample) c.info(`best_bid_ask 样本:${JSON.stringify(s.bestBidAsk.sample).slice(0, 400)}`);
    if (s.messages === 0) c.warn("ws_features_silent", "这段时间一条消息都没收到");
    else if (s.newMarket.count === 0)
      c.warn(
        "ws_no_new_market",
        "这段时间没收到 new_market:可能只是没有新盘上线,也可能上游只给订了的资产推(那新盘雷达收不到),再跑一次确认",
      );
    if (s.newMarket.missing.length)
      c.warn("new_market_fields", `new_market 缺字段:${s.newMarket.missing.join("、")}`);
    if (s.resolved.missing.length)
      c.warn("market_resolved_fields", `market_resolved 缺字段:${s.resolved.missing.join("、")}`);
  },
};

// ------------------------------------------------------------- Y16 比分流(T38,只在 PR 上跑)
//
// 比分推送 wss://sports-api.polymarket.com/ws(docs.polymarket.com,2026-12-18 读):不用订阅,连上就推所有进行中
// 的比赛;服务器每 5 秒发 ping,10 秒内不回 pong 就断。两页文档的字段不一样(一页是 slug,一页的例子是 gameId),
// 开发环境连不上这台主机,录制器(lib/sportsScores.ts)两种都认、只录 slug 对得上本站事件的。ws-sports 收 30 秒,
// 数消息、看 slug / gameId / score 在不在,再拿前 20 个 slug 去 gamma 按事件 slug 查,看对得上几个。
// 只在 CANARY_SPORTS_PASS=1 时跑(没比赛的时段一条都没有,天天跑会天天报提醒)。
export const SPORTS_PASS_ENV = "CANARY_SPORTS_PASS";
/** ws-sports 收多久。 */
export const SPORTS_LISTEN_MS = 30_000;

export interface SportsWsSummary {
  messages: number;
  parsed: number;
  withSlug: number;
  withGameId: number;
  withScore: number;
  slugs: string[];
  leagues: Record<string, number>;
  sample: unknown;
}

/** 一串比分帧的样子。纯函数。ping / pong 不算消息。 */
export function analyzeSportsFrames(frames: readonly unknown[]): SportsWsSummary {
  const out: SportsWsSummary = {
    messages: 0,
    parsed: 0,
    withSlug: 0,
    withGameId: 0,
    withScore: 0,
    slugs: [],
    leagues: {},
    sample: null,
  };
  for (const f of frames) {
    for (const m of Array.isArray(f) ? f : [f]) {
      if (typeof m === "string" && /^(ping|pong)$/i.test(m.trim())) continue;
      out.messages++;
      const u = parseSportsMessage(m);
      if (!u) continue;
      out.parsed++;
      if (u.slug) {
        out.withSlug++;
        if (!out.slugs.includes(u.slug)) out.slugs.push(u.slug);
      }
      if (u.gameId != null) out.withGameId++;
      if (u.score != null) out.withScore++;
      const lg = u.league ?? "?";
      out.leagues[lg] = (out.leagues[lg] ?? 0) + 1;
      if (out.sample == null && asObj(m)) out.sample = clipSample(asObj(m)!);
    }
  }
  return out;
}

const wsSportsProbe: Probe = {
  id: "ws-sports",
  group: "sports",
  label: "WSS sports-api /ws · 比分推送的字段和 slug 对不对得上 gamma 事件(只在 PR 上跑)",
  optIn: SPORTS_PASS_ENV,
  timeoutMs: 90_000,
  async run(c) {
    c.info(`连上就收,不发订阅;回 pong;收 ${SPORTS_LISTEN_MS / 1000} 秒`);
    const frames: unknown[] = [];
    const ex: Exchange = {
      method: "WS",
      rawUrl: SPORTS_WS_URL,
      url: displayUrl(SPORTS_WS_URL),
      status: null,
      error: null,
      ms: 0,
      notices: [],
      rawRows: null,
      firstRow: null,
    };
    c.exchanges.push(ex);
    let pings = 0;
    const started = performance.now();
    await new Promise<void>((resolve) => {
      let ws: WsLike | null = null;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (ws) {
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
          try {
            ws.close();
          } catch {
            // 已经关了
          }
        }
        resolve();
      };
      void c.env.pause(SPORTS_LISTEN_MS).then(done);
      try {
        ws = c.env.wsFactory(SPORTS_WS_URL);
      } catch (e) {
        c.fail("ws_connect", `连不上:${errorMessage(e)}`);
        done();
        return;
      }
      ws.onopen = () => {
        ex.status = 101;
      };
      ws.onmessage = (ev) => {
        const s = typeof ev.data === "string" ? ev.data : String(ev.data);
        if (/^ping$/i.test(s.trim())) {
          pings++;
          try {
            ws?.send("pong");
          } catch {
            // 连接没了,等 onclose
          }
          return;
        }
        try {
          frames.push(JSON.parse(s));
        } catch {
          frames.push(s);
        }
      };
      ws.onerror = () => {
        c.fail("ws_error", "连接出错");
        done();
      };
      ws.onclose = () => done();
    });
    ex.ms = Math.round(performance.now() - started);
    const s = analyzeSportsFrames(frames);
    ex.rawRows = s.messages;
    c.info(
      `${Math.round(ex.ms / 1000)} 秒收到 ${s.messages} 条消息、${pings} 次 ping;认得出的 ${s.parsed} 条:带 slug ${s.withSlug}、带 gameId ${s.withGameId}、带 score ${s.withScore};联赛 ${JSON.stringify(s.leagues)}`,
    );
    if (s.sample) c.info(`样本:${JSON.stringify(s.sample).slice(0, 700)}`);
    if (s.messages === 0) {
      c.warn("sports_silent", "这段时间一条比分都没收到:可能只是没有进行中的比赛,换个有比赛的时段再跑一次");
      return;
    }
    if (s.parsed === 0) c.fail("sports_unparsed", "收到了消息但一条都认不出(没有 slug 也没有 gameId):字段名和文档不一样");
    if (s.parsed > 0 && s.withSlug === 0)
      c.fail("sports_no_slug", "认得出的消息都没有 slug:录制器只按 slug 对本站事件,一条都录不上");
    if (s.parsed > 0 && s.withScore === 0) c.warn("sports_no_score", "认得出的消息都没有 score");
    if (s.slugs.length === 0) return;
    const ids = await fetchEventIds(s.slugs.slice(0, 20));
    const hit = [...ids.values()].filter((v) => v != null).length;
    c.info(`前 ${ids.size} 个 slug 在 gamma 按事件 slug 查到 ${hit} 个`);
    if (ids.size > 0 && hit === 0)
      c.warn("sports_slug_mismatch", "比分 slug 在 gamma 一个事件都对不上:录制器按事件 slug 匹配会全落空,要换对法");
  },
};

// ------------------------------------------------------------- Y20 美国站公开网关(T43,只在 PR 上跑)
//
// docs.polymarket.us(12-18 读):公开网关 gateway.polymarket.us 不要 key;事件没有 conditionId,也没有指向国际站的
// 字段。开发环境连不上这台主机。us-gateway 读两页开着的事件、一页市场、三个市场的买一卖一,看字段在不在;再拿前 60 个
// 事件的 slug(原样,和去掉日期后短尾巴的写法)去国际站 gamma 按事件 slug 查,数对得上几个、标题和日期是不是同一件事。
// 结论写在 docs/plans/2026-12-18-y20-us-gateway.md;本站不接这个数据源。只在 CANARY_US_PASS=1 时跑。
export const US_PASS_ENV = "CANARY_US_PASS";

async function usGet(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "polymarket-whalewatch", Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const usGatewayProbe: Probe = {
  id: "us-gateway",
  group: "us",
  label: "GET gateway.polymarket.us /v1/events、/v1/markets、/bbo · 美国站公开数据的字段和能不能按 slug 对上国际站(只在 PR 上跑)",
  optIn: US_PASS_ENV,
  timeoutMs: 180_000,
  async run(c) {
    const events = [];
    for (let page = 0; page < US_EVENT_PAGES; page++) {
      const body = await usGet(
        usGatewayUrl("/v1/events", { limit: US_PAGE_LIMIT, offset: page * US_PAGE_LIMIT, active: true, closed: false }),
      );
      if (body == null) break;
      const rows = parseUsEvents(body);
      events.push(...rows);
      if (rows.length < US_PAGE_LIMIT) break;
    }
    c.requireKeys(c.firstRow("gateway.polymarket.us/v1/events"), ["id", "slug", "title", "markets"], "美国站 /v1/events 的行");
    c.expectRows(events.length, "美国站事件", { match: "gateway.polymarket.us/v1/events" });
    const cats: Record<string, number> = {};
    for (const e of events) cats[e.category ?? "?"] = (cats[e.category ?? "?"] ?? 0) + 1;
    c.info(
      `开着的事件读到 ${events.length} 个:带 gameId ${events.filter((e) => e.gameId).length}、带 sportradarGameId ${events.filter((e) => e.sportradarGameId).length}、有日期 ${events.filter((e) => e.dateSec != null).length};品类 ${JSON.stringify(cats)}`,
    );

    const mBody = await usGet(usGatewayUrl("/v1/markets", { limit: US_PAGE_LIMIT, offset: 0, active: true, closed: false }));
    const markets = (mBody && typeof mBody === "object" && Array.isArray((mBody as { markets?: unknown }).markets)
      ? (mBody as { markets: unknown[] }).markets
      : []
    ).filter(isRow);
    c.requireKeys(c.firstRow("gateway.polymarket.us/v1/markets"), ["id", "slug", "marketSides"], "美国站 /v1/markets 的行");
    if (markets.length > 0) {
      const quoted = markets.filter((m) => usAmount(m.bestBidQuote) != null || usAmount(m.bestAskQuote) != null).length;
      const asset = markets.filter((m) => m.assetPriceTerms != null).length;
      const keys = Object.keys(markets[0]).sort().slice(0, 60).join(",");
      c.info(`市场读到 ${markets.length} 个:带报价 ${quoted}、带资产价格条款 ${asset};第一行字段 ${keys}`);
    }
    const slugs = markets.map((m) => (typeof m.slug === "string" ? m.slug : null)).filter((x): x is string => !!x);
    let bboOk = 0;
    for (const slug of slugs.slice(0, 3)) {
      const b = await usGet(usGatewayUrl(`/v1/markets/${encodeURIComponent(slug)}/bbo`));
      const md = b && typeof b === "object" ? (b as { marketData?: unknown }).marketData : null;
      if (md && typeof md === "object") {
        const o = md as Record<string, unknown>;
        if (bboOk === 0) c.info(`买一卖一样本(${slug}):${JSON.stringify(clipSample(o)).slice(0, 600)}`);
        if ("bestBid" in o || "bestAsk" in o || "currentPx" in o) bboOk++;
      }
    }
    if (slugs.length > 0 && bboOk === 0)
      c.warn("us_bbo_shape", "前 3 个市场的 /bbo 都没有 marketData.bestBid / bestAsk / currentPx:字段和文档不一样");

    if (events.length === 0) return;
    const sample = events.slice(0, US_MATCH_SAMPLE);
    const want = [...new Set(sample.flatMap((e) => slugCandidates(e.slug)))];
    const intl = new Map<string, IntlEventLite>();
    for (let i = 0; i < want.length; i += 20) {
      const chunk = want.slice(i, i + 20);
      try {
        const { rows } = await fetchGammaPage("events", { slug: chunk, limit: 20 }, { label: "canary", timeoutMs: 30_000 });
        for (const ev of rows) {
          const slug = typeof ev.slug === "string" ? ev.slug.toLowerCase() : null;
          if (!slug) continue;
          const d = typeof ev.endDate === "string" ? Date.parse(ev.endDate) : NaN;
          intl.set(slug, {
            slug,
            title: typeof ev.title === "string" ? ev.title : "",
            dateSec: Number.isFinite(d) ? Math.floor(d / 1000) : null,
          });
        }
      } catch (e) {
        c.warn("us_intl_lookup", `国际站按 slug 查事件失败:${errorMessage(e)}`);
        return;
      }
    }
    const m = summarizeUsMatch(sample, intl);
    c.info(
      `前 ${m.checked} 个事件按 slug 在国际站查到 ${m.slugHits} 个,其中标题和日期也对得上 ${m.confirmed} 个;按品类 ${JSON.stringify(m.byCategory)}` +
        (m.examples.length ? `;例:${m.examples.join("、")}` : "") +
        (m.conflicts.length ? `;同 slug 对不上的:${m.conflicts.join("、")}` : ""),
    );
    if (m.checked > 0 && m.slugHits === 0)
      c.warn("us_slug_no_match", "美国站事件的 slug 在国际站一个都查不到:配对要换别的对法(体育的 gameId、标题加日期)");
  },
};

// ------------------------------------------------------------- Y5 永续一轮采集(关口 P1)

export const PERPS_PASS_ENV = "CANARY_PERPS_PASS";

const RATE_HEADER_RE = /rate|limit|weight|retry|quota|remaining|reset/i;

/**
 * 永续采集(T6)的真实一轮:tickers 一次、每个品种的大户仓位读到底、exchange-stats 一次,和引擎以后
 * 跑的是同一个函数(lib/perps/collect.ts 的 runPerpsRound)。容器连不上永续主机,外层形状、翻页参数、
 * 限流响应头都在这里看。关口 P1 四条:所有品种读到、没有 429、仓位扫描 ≤ 120 秒、仓位行 ≤ 10 万。
 */
const perpsLoopProbe: Probe = {
  id: "perps-loop",
  group: "perps",
  label: "永续 · tickers + 每个品种的大户仓位 + exchange-stats 跑一轮(只在 PR 上跑)",
  optIn: PERPS_PASS_ENV,
  timeoutMs: 300_000,
  async run(c) {
    // 先看原样的外层和第一行,再跑一轮。
    const headerSeen = new Map<string, string>();
    const statuses: Record<string, number> = {};
    const fetcher: PerpsFetcher = async (url) => {
      const res = await defaultPerpsFetcher(url);
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      res.headers.forEach((v, k) => {
        if (RATE_HEADER_RE.test(k) && !headerSeen.has(k)) headerSeen.set(k, v);
      });
      return res;
    };
    const shape = (body: unknown): string => {
      if (Array.isArray(body)) return `数组 ${body.length} 行`;
      if (body && typeof body === "object") {
        return `对象 {${Object.entries(body as Record<string, unknown>)
          .map(([k, v]) => `${k}:${Array.isArray(v) ? `数组${v.length}` : typeof v}`)
          .join(", ")}}`;
      }
      return typeof body;
    };
    const rawTickers = await getPerpsJson(perpsApiUrl("tickers"), fetcher);
    const tickerRows = rowsOf(rawTickers) ?? [];
    c.info(`tickers 外层:${shape(rawTickers)};第一行:${JSON.stringify(tickerRows[0] ?? null).slice(0, 700)}`);
    const parsedTickers = tickerRows.map(parseTicker).filter((t) => t != null);
    c.expectRows(parsedTickers.length, "永续品种", { match: "perpetuals" });
    if (parsedTickers.length === 0) return;
    const biggest = [...parsedTickers].sort(
      (a, b) => (b!.openInterestUsd ?? 0) - (a!.openInterestUsd ?? 0),
    )[0]!;
    const rawPos = await getPerpsJson(
      perpsApiUrl("largest-positions", { instrument_id: biggest.instrumentId, limit: 5 }),
      fetcher,
    );
    const posRows = rowsOf(rawPos) ?? [];
    c.info(
      `largest-positions(${biggest.symbol}, limit=5)外层:${shape(rawPos)};total=${totalOf(rawPos)};第一行:${JSON.stringify(posRows[0] ?? null).slice(0, 500)}`,
    );
    // 翻页参数:offset=5 的第一行名次是不是 6;不认 offset 的话会和第一页一样。page=2 也试一次。
    for (const extra of [{ offset: 5 }, { page: 2 }, { cursor: 5 }] as const) {
      try {
        const rawNext = await getPerpsJson(
          perpsApiUrl("largest-positions", {
            instrument_id: biggest.instrumentId,
            limit: 5,
            ...extra,
          }),
          fetcher,
        );
        const next = rowsOf(rawNext) ?? [];
        c.info(
          `${JSON.stringify(extra)}:${next.length} 行,名次 ${next.map((r) => r.rank).join(",")};第一页名次 ${posRows.map((r) => r.rank).join(",")}`,
        );
      } catch (e) {
        c.info(`${JSON.stringify(extra)} 答不上来:${errorMessage(e)}`);
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    try {
      const lb = await fetchPerpsLeaderboard("week", "pnl", { fetcher });
      c.info(`leaderboard(week, pnl):${lb.rows.length} 行,total=${lb.total};第一行 ${JSON.stringify(lb.rows[0] ?? null)}`);
      const rawLb = await getPerpsJson(perpsApiUrl("leaderboard", { window: "week", sort_by: "pnl" }), fetcher);
      c.info(`leaderboard 外层:${shape(rawLb)}`);
      // T32 用到的翻页和另外三种排序(按文档写,容器里没实测):第二页的名次、每种排序第一行。
      await new Promise((r) => setTimeout(r, 300));
      const lb2 = await fetchPerpsLeaderboard("week", "pnl", { fetcher }, { offset: 25 });
      c.info(`leaderboard(week, pnl, offset=25):${lb2.rows.length} 行,名次 ${lb2.rows.slice(0, 5).map((r) => r.rank).join(",")};第一页前 5 名 ${lb.rows.slice(0, 5).map((r) => r.rank).join(",")}`);
      for (const sortBy of ["roi", "notional", "account_value"] as const) {
        await new Promise((r) => setTimeout(r, 300));
        try {
          const x = await fetchPerpsLeaderboard("month", sortBy, { fetcher });
          c.info(`leaderboard(month, ${sortBy}):${x.rows.length} 行;第一行 ${JSON.stringify(x.rows[0] ?? null)}`);
        } catch (e) {
          c.warn("perps_leaderboard_sort", `leaderboard sort_by=${sortBy} 答不上来:${errorMessage(e)}`);
        }
      }
    } catch (e) {
      c.warn("perps_leaderboard", `leaderboard 答不上来:${errorMessage(e)}`);
    }

    // 上面几次试探之后先歇 2 秒,再按引擎以后的间隔(PERPS_GAP_MS)跑一整轮。
    await new Promise((r) => setTimeout(r, 2000));
    const round = await runPerpsRound({ fetcher });
    const gate = judgeGateP1(round);
    c.info(gate.text);
    c.info(
      `一轮:品种 ${round.tickers.length}(上游给了 ${round.tickerRawRows} 行),总耗时 ${(round.totalMs / 1000).toFixed(1)} 秒;` +
        `exchange-stats ${round.stats ? JSON.stringify(round.stats.raw).slice(0, 300) : `没读到:${round.statsError}`}`,
    );
    const per = round.positions
      .map((p) => ({ s: p.symbol, n: p.rows.length, t: p.total, pg: p.pages, ms: p.ms, e: p.error }))
      .sort((a, b) => b.n - a.n);
    c.info(`仓位行最多的 10 个:${JSON.stringify(per.slice(0, 10))}`);
    const errs = per.filter((p) => p.e);
    if (errs.length) c.info(`读失败的品种:${JSON.stringify(errs.slice(0, 10))}`);
    const truncated = round.positions.filter((p) => p.truncated).length;
    c.info(
      `翻页:最多 ${Math.max(0, ...round.positions.map((p) => p.pages))} 页,没读全的品种 ${truncated} 个;最慢一个 ${Math.max(0, ...round.positions.map((p) => p.ms))} 毫秒`,
    );
    c.info(`状态码:${JSON.stringify(statuses)};限流相关的响应头:${JSON.stringify(Object.fromEntries(headerSeen))}`);
    if (!gate.pass) c.warn("perps_gate_p1", gate.text);
  },
};

// ------------------------------------------------------------- Z5 永续成交与爆仓

/**
 * 永续成交流水(Z5,lib/perps/trades.ts):未平仓最大的品种(一般是 BTC)从 30 分钟前往后读两页(sort=asc 加
 * start_timestamp,第二页跟 cursor),看字段、升序、cursor 接不接得上(第二页不早于第一页、没有重复的 trade_id),
 * 数一数上游标了爆仓的行和结算行。容器连不上永续主机,在 PR 上真读一次。
 */
const perpsTradesProbe: Probe = {
  id: "perps-trades",
  group: "perps",
  label: "永续 · 成交流水往后读两页(升序 + cursor),数爆仓行(只在 PR 上跑)",
  optIn: PERPS_PASS_ENV,
  timeoutMs: 60_000,
  async run(c) {
    const rawTickers = await getPerpsJson(perpsApiUrl("tickers"), defaultPerpsFetcher);
    const tickers = (rowsOf(rawTickers) ?? []).map(parseTicker).filter((t) => t != null);
    c.expectRows(tickers.length, "永续品种", { match: "perpetuals" });
    if (tickers.length === 0) return;
    const pick =
      tickers.find((t) => t!.symbol.startsWith("BTC-")) ??
      [...tickers].sort((a, b) => (b!.openInterestUsd ?? 0) - (a!.openInterestUsd ?? 0))[0]!;
    const startMs = (c.nowSec - 1800) * 1000;
    const p1 = await fetchPerpsTradesPage(pick!.instrumentId, startMs, null, {
      fetcher: defaultPerpsFetcher,
    });
    c.requireKeys(
      c.firstRow("info/trades"),
      ["trade_id", "instrument_id", "side", "price", "quantity", "timestamp"],
      "info/trades 的行",
    );
    c.expectRows(p1.rows.length, `${pick!.symbol} 近 30 分钟的成交`, { strict: true, match: "info/trades" });
    const rows: PerpsTrade[] = [...p1.rows];
    let p2Note = "只有一页";
    if (p1.more) {
      if (p1.cursor == null) {
        c.fail("perps_trades_no_cursor", "第一页 more 是 true 却没有 cursor:翻不了页,Z5 会停在第一页");
      } else {
        await c.env.pause(300);
        const p2 = await fetchPerpsTradesPage(pick!.instrumentId, startMs, p1.cursor, {
          fetcher: defaultPerpsFetcher,
        });
        const seen = new Set(p1.rows.map((t) => t.tradeId));
        const dup = p2.rows.filter((t) => seen.has(t.tradeId)).length;
        const lastMs = p1.rows.length ? p1.rows[p1.rows.length - 1].tsMs : 0;
        const back = p2.rows.length > 0 && p2.rows[0].tsMs < lastMs;
        p2Note = `第二页 ${p2.rows.length} 行,more=${p2.more},和第一页重复 ${dup} 行`;
        if (dup > 0 || back)
          c.fail(
            "perps_trades_cursor",
            `跟 cursor 读的第二页${dup > 0 ? `和第一页重复 ${dup} 行` : ""}${back ? "比第一页最后一行还早" : ""}:Z5 的去重会算错`,
          );
        rows.push(...p2.rows);
      }
    }
    const unsorted = rows.some((t, i) => i > 0 && t.tsMs < rows[i - 1].tsMs);
    if (unsorted) c.fail("perps_trades_order", "sort=asc 读回来的成交不是从旧到新:Z5 的游标会漏行");
    const early = rows.filter((t) => t.tsMs < startMs).length;
    if (early > 0) c.warn("perps_trades_start", `${early} 行早于 start_timestamp:上游不按这个参数筛了`);
    const liqs = rows.filter((t) => t.liq != null);
    const settle = rows.filter((t) => t.settlement).length;
    const methods = [...new Set(liqs.map((t) => t.liq!.method ?? "—"))].join("、");
    const maxUsd = rows.reduce((m, t) => Math.max(m, t.notional), 0);
    c.info(
      `${pick!.symbol}(id ${pick!.instrumentId})从 30 分钟前读:第一页 ${p1.rows.length} 行(上游 ${p1.rawRows} 行),more=${p1.more};${p2Note};` +
        `爆仓行 ${liqs.length}${liqs.length ? `(方式 ${methods})` : ""},结算行 ${settle},最大一笔 $${Math.round(maxUsd).toLocaleString("en-US")}`,
    );
    if (liqs.length > 0) c.info(`爆仓行样本:${JSON.stringify(liqs[0]).slice(0, 400)}`);
  },
};

// ------------------------------------------------------------- Y4 链上大额成交对账

export const Y4_PASS_ENV = "CANARY_Y4_PASS";

/**
 * 链上大额成交对账(T4)的真实循环:上一个整点小时里交易所合约的成交事件,按预算扫(每小时 10 次节点调用、
 * 一次 ≤ 2,000 块),认出吃单方 ≥ $10k 的,和 ≥ $10k 的成交流比(交易哈希 + 钱包)。容器连不上 Polygon,
 * 事件布局、一小时的日志量、吃单方那一格是不是交易所合约,都在这里看。
 */
const chainFillsHourProbe: Probe = {
  id: "chain-fills-hour",
  group: "chain",
  label: "eth_getLogs · 上一个整点小时抽一段成交事件和成交流对账(只在 PR 上跑)",
  optIn: Y4_PASS_ENV,
  timeoutMs: 240_000,
  async run(c) {
    const rpc = createChainRpc();
    const hour = Math.floor(c.nowSec / 3600) * 3600 - 3600;
    const range = await hourBlocks(rpc, hour, hour + 3600);
    if ("error" in range) {
      c.warn("chain_fills_no_blocks", `块号没读到:${range.error}`);
      return;
    }
    // 生产上每小时抽一段(sampleBlocks);这里抽两段长的量,好看清认法。
    const win = sampleWindow(range.from, range.to, hour);
    const to = Math.min(range.to, win.from + 2 * CHAIN_FILLS.sampleBlocks - 1);
    const scan = await scanFills(rpc, win.from, to, CHAIN_FILLS.callBudget);
    const total = range.to - range.from + 1;
    const scanned = Math.max(0, scan.through - win.from + 1);
    c.info(
      `${new Date(hour * 1000).toISOString().slice(0, 13)} 时:块 ${range.from}–${range.to}(${total} 块),从 ${win.from} 起扫了 ${scanned} 块,${rpc.calls} 次调用,日志 ${scan.logs} 条,成交形状 ${scan.events.length} 条,认不出金额 ${scan.undecoded} 条${scan.error ? `;最后的错误:${scan.error}` : ""}`,
    );
    const sigs: Record<string, number> = {};
    for (const e of scan.events) sigs[e.sig] = (sigs[e.sig] ?? 0) + 1;
    c.info(`事件签名(全):${JSON.stringify(sigs)}`);
    const undecoded = scan.events.filter((e) => e.usd == null).slice(0, 2);
    for (const e of undecoded) {
      c.info(
        `认不出的:交易 ${e.tx.slice(0, 12)}… 挂单方 ${shortWallet(e.maker)} 吃单方 ${shortWallet(e.taker)} 字:${e.words
          .map((w) => (w === 0n ? "0" : w >= 1n << 128n ? "代币" : w.toString()))
          .join(",")}`,
      );
    }
    if (scanned === 0) {
      c.warn("chain_fills_no_scan", "一段都没扫完:节点不给读,T4 的循环在生产上会记 na");
      return;
    }
    const all = takerFills(scan.events);
    const big = all.filter((f) => f.usd >= CHAIN_FILLS.minUsd);
    const feed = usableTrades(
      await getLargeTrades(CHAIN_FILLS.minUsd, 500, { maxPages: 6 }),
    );
    const key = (tx: string, w: string) => `${tx.toLowerCase()}:${w.toLowerCase()}`;
    const byKey = new Map(feed.map((t) => [key(t.transactionHash, t.proxyWallet), t]));
    const oldest = feed.reduce((m, t) => Math.min(m, t.timestamp), Number.POSITIVE_INFINITY);
    c.info(
      `成交流读了 ${feed.length} 笔 ≥ $10k,最早 ${Number.isFinite(oldest) ? new Date(oldest * 1000).toISOString().slice(0, 16) : "—"}${oldest <= hour ? "" : "(没翻到这一小时开头,比对偏少)"}`,
    );
    for (const rule of ["own", "sum"] as const) {
      const set = big.filter((f) => f.rule === rule);
      const hit = set.filter((f) => byKey.has(key(f.tx, f.wallet)));
      const usd = set.reduce((a, f) => a + f.usd, 0);
      const missUsd = set
        .filter((f) => !byKey.has(key(f.tx, f.wallet)))
        .reduce((a, f) => a + f.usd, 0);
      const close = hit.filter((f) => {
        const t = byKey.get(key(f.tx, f.wallet))!;
        const u = t.size * t.price;
        return Math.abs(u - f.usd) <= Math.max(1, 0.01 * u);
      }).length;
      c.info(
        `${rule === "own" ? "按吃单那张订单的事件" : "按挂单成交加总"}认出的 ≥ $10k:${set.length} 笔,${fmtUsd(usd)};成交流里有 ${hit.length} 笔(金额差 1% 以内 ${close} 笔),没有 ${set.length - hit.length} 笔(${fmtUsd(missUsd)})`,
      );
      const misses = set
        .filter((f) => !byKey.has(key(f.tx, f.wallet)))
        .slice(0, 4)
        .map((f) => `${f.tx.slice(0, 12)}…(${shortWallet(f.wallet)},${fmtUsd(f.usd)})`);
      if (misses.length > 0) c.info(`  没对上的:${misses.join(";")}`);
    }
    // 反过来:成交流里落在扫过这段时间的 ≥ $10k,链上认出来没有(看认法漏不漏)。
    const txs = new Set(scan.events.map((e) => e.tx));
    const feedInScan = feed.filter((t) => txs.has(t.transactionHash.toLowerCase()));
    const seen = new Set(all.map((f) => key(f.tx, f.wallet)));
    const found = feedInScan.filter((t) => seen.has(key(t.transactionHash, t.proxyWallet)));
    c.info(
      `反查:成交流里交易落在这段的 ${feedInScan.length} 笔,链上按这两种认法认出了 ${found.length} 笔`,
    );
    if (big.length === 0 && scan.events.length > 0)
      c.warn("chain_fills_no_big", "扫到了成交事件,但一笔吃单 ≥ $10k 都没认出来:布局或吃单方的认法不对");
  },
};


/**
 * 阶梯盘（Y12，T34，lib/ladder.ts）：门槛只在 groupItemTitle 里、groupItemThreshold 是展示顺序、没有 groupItemRange、
 * 每格带 bestBid / bestAsk —— 这是 12-18 读三个事件看到的形状（docs/plans/2026-12-18-y-series-phase5.md）。
 * 按 24h 成交问前 40 个进行中的事件，看这些还对不对，并说出读成了几条阶梯（区间、向上、向下）和几条倒挂。
 */
const gammaLadderProbe: Probe = {
  id: "gamma-ladder",
  group: "gamma",
  label: "GET /events/keyset · 阶梯盘的档位字段（区间盘、阈值盘）",
  async run(c) {
    const { rows } = await fetchGammaPage(
      "events",
      { closed: "false", order: "volume24hr", ascending: "false", limit: 40 },
      { label: "canary", timeoutMs: 30_000 },
    );
    c.expectRows(rows.length, "事件", { strict: false });
    if (rows.length === 0) return;
    const kinds = { range: 0, up: 0, down: 0 };
    let inversions = 0;
    let withRange = 0;
    let thresholdLooksLikeValue = 0;
    let quoted = 0;
    let rungs = 0;
    const sample: string[] = [];
    // Z1：方向型事件（moduleType "directional"）和市场的 instrumentKind，有就数出来；读成阶梯的方向型事件另数。
    let directional = 0;
    let directionalParsed = 0;
    const instrumentKinds: Record<string, number> = {};
    for (const ev of rows) {
      const markets = Array.isArray(ev.markets) ? ev.markets.filter(isRow) : [];
      if (markets.some((m) => "groupItemRange" in m)) withRange++;
      for (const m of markets)
        if (typeof m.instrumentKind === "string")
          instrumentKinds[m.instrumentKind] = (instrumentKinds[m.instrumentKind] ?? 0) + 1;
      const ls = parseLadders(ev);
      if (String(ev.moduleType ?? "").toLowerCase() === "directional") {
        directional++;
        if (ls.length > 0) directionalParsed++;
      }
      for (const l of ls) {
        kinds[l.kind]++;
        inversions += l.inversions.length;
        rungs += l.rungs.length;
        quoted += l.rungs.filter((r) => r.bid != null && r.ask != null).length;
        if (sample.length < 3)
          sample.push(`${String(ev.slug)}（${l.kind}，${l.rungs.length} 格，中位数 ${l.median ?? "—"}）`);
        // groupItemThreshold 如果等于解析出的门槛，说明它改成了门槛值（本站目前按标题读，不受影响，但要知道）。
        for (const m of markets) {
          const t = gammaNumber(m.groupItemThreshold);
          const title = typeof m.groupItemTitle === "string" ? m.groupItemTitle : "";
          const x = parseLadderNumber(title.replace(/^[↑↓<>≥≤]\s*/, ""));
          if (t != null && x != null && t === x && x > 100) thresholdLooksLikeValue++;
        }
      }
    }
    const total = kinds.range + kinds.up + kinds.down;
    c.info(
      `前 ${rows.length} 个事件读成阶梯 ${total} 条（区间 ${kinds.range}、向上 ${kinds.up}、向下 ${kinds.down}），${rungs} 格里 ${quoted} 格有买一卖一，盘口倒挂 ${inversions} 对` +
        (sample.length ? `；例：${sample.join("、")}` : ""),
    );
    if (total === 0)
      c.warn("ladder_none", "前 40 个事件一条阶梯都没读成：groupItemTitle 的写法可能变了");
    if (withRange > 0)
      c.warn("ladder_range_key", `${withRange} 个事件出现了 groupItemRange：档位字段的形状变了，看一眼要不要改用它`);
    if (thresholdLooksLikeValue > 0)
      c.warn("ladder_threshold_value", `${thresholdLooksLikeValue} 格的 groupItemThreshold 等于标题里的门槛：它可能不再是展示顺序`);
    if (rungs > 0 && quoted === 0)
      c.warn("ladder_no_quotes", "阶梯的格一格都没有 bestBid / bestAsk：倒挂没法按盘口算");
    const kindList = Object.entries(instrumentKinds)
      .map(([k, v]) => `${k} ${v}`)
      .join("、");
    c.info(
      directional > 0 || kindList
        ? `方向型事件 ${directional} 个（读成阶梯的 ${directionalParsed} 个）；市场的 instrumentKind：${kindList || "无"}`
        : "前 40 个事件里没有方向型事件（moduleType 都不是 directional）",
    );
    if (directional > 0 && directionalParsed === 0)
      c.warn(
        "ladder_directional_unparsed",
        `${directional} 个方向型事件一条阶梯都没读成：instrumentKind / instrumentIndex 或门槛线标题的写法和文档不一样`,
      );
  },
};

/**
 * 持仓者发言（Y15，T37，lib/holderComments.ts）：gamma /comments 按事件数字 id 读、带持仓（get_positions）、只要持有人
 * （holders_only）。12-18 实读：作者交易钱包在 profile.proxyWallet，持仓是 profile.positions[{tokenId, positionSize}]，
 * positionSize 是 6 位小数的整数字符串。问评论最多的一个开着的事件，看这些还在不在。
 */
const gammaCommentsProbe: Probe = {
  id: "gamma-comments",
  group: "gamma",
  label: "GET /comments · 持仓者发言（按事件、带持仓、只要持有人）",
  async run(c) {
    const { rows } = await fetchGammaPage(
      "events",
      { closed: "false", order: "commentCount", ascending: "false", limit: 5 },
      { label: "canary", timeoutMs: 30_000 },
    );
    const ev = rows.find((r) => Number(r.id) > 0);
    if (!ev) {
      c.expectRows(0, "事件", { strict: false });
      return;
    }
    const comments = await fetchEventComments(Number(ev.id), undefined, 20);
    c.expectRows(comments.length, "评论", { match: "/comments" });
    c.requireKeys(c.firstRow("/comments"), ["id", "body", "createdAt", "profile"], "评论行");
    if (comments.length === 0) return;
    const withWallet = comments.filter((x) => x.wallet != null).length;
    const withPos = comments.filter((x) => x.positions.length > 0).length;
    const first = c.firstRow("/comments");
    const profile = first && typeof first.profile === "object" && first.profile ? (first.profile as Record<string, unknown>) : null;
    const rawPos = Array.isArray(profile?.positions) ? (profile!.positions as unknown[]) : [];
    const sizeShape = rawPos.length
      ? rawPos.every((p) => typeof (p as { positionSize?: unknown })?.positionSize === "string" && /^\d+$/.test((p as { positionSize: string }).positionSize))
      : null;
    c.info(
      `事件 ${String(ev.slug ?? ev.id)}（评论 ${String(ev.commentCount ?? "?")} 条）最新 ${comments.length} 条：带交易钱包 ${withWallet} 条，带持仓 ${withPos} 条`,
    );
    if (withWallet === 0)
      c.fail("comments_no_wallet", "评论一条都没有 profile.proxyWallet：认不出作者是哪个交易钱包，持仓者发言没法筛");
    if (withPos === 0)
      c.warn("comments_no_positions", "holders_only=true 读到的评论一条都没带持仓：get_positions 可能不起作用了，只剩聪明钱作者能留下");
    if (sizeShape === false)
      c.warn("comments_size_shape", "positionSize 不再是整数字符串：本站按 6 位小数的整数读股数，要改");
  },
};

export const PROBES: Probe[] = [
  tradesProbe,
  tradesMarketProbe,
  leaderboardProbe,
  winnersProbe,
  statusProbe,
  activityProbe,
  firstActivityProbe,
  positionsProbe,
  positionsMarketProbe,
  closedPositionsProbe,
  abilityPositionsProbe,
  resolvedOpenProbe,
  cheapPositionsProbe,
  snapshotProbe,
  userStatsProbe,
  userPnlProbe,
  valueProbe,
  holdersProbe,
  holdersResolvedProbe,
  oiProbe,
  globalOiProbe,
  resolutionsProbe,
  resolutionsUmaProbe,
  fineSeriesProbe,
  minuteRetentionProbe,
  priceAtProbe,
  combosProbe,
  gammaMarketProbe,
  clarificationsProbe,
  gammaClosedProbe,
  gammaNegRiskProbe,
  gammaTopListProbe,
  gammaEventsProbe,
  gammaClosedFeedProbe,
  gammaSlugProbe,
  gammaUpdownProbe,
  gammaKeysetDiffProbe,
  clobBookProbe,
  clobRewardsProbe,
  clobWsProbe,
  rpcProbe,
  supplyProbe,
  changelogProbe,
  kalshiStatusProbe,
  kalshiAltHostProbe,
  kalshiEventsProbe,
  kalshiMarketsProbe,
  kalshiBatchProbe,
  // 下面两个只在 CANARY_KALSHI_PASS=1 时跑(改到那条循环的 PR 上)。
  kalshiLinkProbe,
  kalshiSweepProbe,
  // 只在 CANARY_PRICE_1M_PASS=1 时跑(可跟性报告的 PR 上)。
  minuteHistoryProbe,
  // 只在 CANARY_REREAD_PASS=1 时跑(合单点名补读的 PR 上)。
  rereadProbe,
  // 只在 CANARY_COUNTERPARTY_PASS=1 时跑(合单对手盘的 PR 上)。
  counterpartyProbe,
  // 只在 CANARY_ORDER_HASH_PASS=1 时跑(链上订单哈希校准的 PR 上)。
  orderHashProbe,
  // 只在 CANARY_SNAPSHOT_PASS=1 时跑(持仓日历的 PR 上)。
  snapshotShapeProbe,
  // 只在 CANARY_HOLDING_PASS=1 时跑(持仓奖励的 PR 上)。
  holdingShapeProbe,
  // 只在 CANARY_ENTITY_PASS=1 时跑(疑似同一人的 PR 上)。
  walletFundingProbe,
  // 只在 CANARY_Y3_PASS=1 时跑(上游三处小变化的 PR 上)。
  positionsMetadataProbe,
  positionsInstrumentProbe,
  wsMarketSeqProbe,
  chainFillsHourProbe,
  // 只在 CANARY_PERPS_PASS=1 时跑(永续采集的 PR 上)。
  perpsLoopProbe,
  perpsTradesProbe,
  gammaLadderProbe,
  gammaCommentsProbe,
  // 只在 CANARY_NEW_MARKETS_PASS=1 时跑(新盘雷达的 PR 上)。
  wsMarketFeaturesProbe,
  // 只在 CANARY_SPORTS_PASS=1 时跑(比分流的 PR 上)。
  wsSportsProbe,
  // 只在 CANARY_US_PASS=1 时跑(美国站探针的 PR 上)。
  usGatewayProbe,
];

// ------------------------------------------------------------- 跑一轮

class ProbeTimeout extends Error {
  constructor(ms: number) {
    super(`探针 ${Math.round(ms / 1000)} 秒没跑完`);
  }
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProbeTimeout(ms)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const defaultWsFactory: WsFactory = (url) =>
  new WebSocket(url) as unknown as WsLike;

export interface CanaryDeps {
  /** 真正发请求的 fetch(默认全局 fetch);跑的时候全局 fetch 换成它的记录器。 */
  fetch?: typeof fetch;
  /** 读 Probe.optIn 的环境变量(默认 process.env)。 */
  env?: Record<string, string | undefined>;
  wsFactory?: WsFactory;
  /** 墙钟(epoch 毫秒)。 */
  nowMs?: () => number;
  probeTimeoutMs?: number;
  wsTimeoutMs?: number;
  gapMs?: number;
  /** 探针自己的等待;缺省是真等,gapMs 为 0(测试)时不等。 */
  pause?: (ms: number) => Promise<void>;
  probes?: Probe[];
  log?: (line: string) => void;
}

/**
 * 跑一轮:按顺序跑完每个探针,永不抛 —— 探针抛错、超时都记成发现。跑的时候
 * 全局 fetch 换成记录器(取数函数都调全局 fetch),跑完换回来。
 */
export async function runCanary(deps: CanaryDeps = {}): Promise<CanaryRun> {
  const nowMs = deps.nowMs ?? Date.now;
  const timeoutMs = deps.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const gapMs = deps.gapMs ?? PROBE_GAP_MS;
  const env: ProbeEnv = {
    wsFactory: deps.wsFactory ?? defaultWsFactory,
    wsTimeoutMs: deps.wsTimeoutMs ?? 20_000,
    pause:
      deps.pause ??
      (gapMs === 0
        ? async () => undefined
        : (ms) => new Promise((r) => setTimeout(r, ms))),
  };
  const optedIn = deps.env ?? process.env;
  const probes = (deps.probes ?? PROBES).filter(
    (p) => p.optIn == null || optedIn[p.optIn] === "1",
  );
  const original = globalThis.fetch;
  const rec = createRecorder(deps.fetch ?? original.bind(globalThis));
  globalThis.fetch = rec.fetch;
  const fx: Fixtures = {};
  const results: ProbeResult[] = [];
  const startedAt = nowMs();
  try {
    for (const p of probes) {
      const t0 = nowMs();
      const missing = (p.needs ?? []).filter((k) => fx[k] == null);
      if (missing.length > 0) {
        results.push({
          id: p.id,
          group: p.group,
          label: p.label,
          status: "skip",
          findings: [],
          exchanges: [],
          ms: 0,
          skipReason: `缺少${missing.map((k) => FIXTURE_LABEL[k]).join("、")}(取它的探针没拿到)`,
        });
        deps.log?.(`[canary] ${p.id}: skip`);
        continue;
      }
      const exchanges = rec.begin();
      const ctx = new ProbeCtx(fx, Math.floor(t0 / 1000), exchanges, env);
      let threw: unknown = null;
      try {
        await withTimeout(p.run(ctx), p.timeoutMs ?? timeoutMs);
      } catch (e) {
        threw = e;
      }
      rec.end(exchanges);
      const findings = [
        ...httpFindings(exchanges, {
          soft: p.soft,
          expectNotices: p.legacyGamma,
        }),
        // 取数退回了 gamma 的旧路由:keyset 版没读动(对照探针是故意去问的)。
        ...(p.legacyGamma ? [] : gammaLegacyFindings(exchanges)),
        ...ctx.findings,
      ];
      if (threw != null) {
        // 取数函数因为非 2xx 抛错时,请求层已经报了,这条只留作说明。
        const reported = findings.some(
          (f) =>
            f.severity !== "info" &&
            (f.code.startsWith("http") || f.code.startsWith("net:")),
        );
        findings.push({
          severity: reported ? "info" : p.soft ? "warn" : "fail",
          code: threw instanceof ProbeTimeout ? "timeout" : "threw",
          message:
            threw instanceof ProbeTimeout
              ? threw.message
              : `取数函数抛错:${errorMessage(threw)}`,
        });
      }
      const status = probeStatus(findings);
      results.push({
        id: p.id,
        group: p.group,
        label: p.label,
        status,
        findings,
        exchanges,
        ms: nowMs() - t0,
        skipReason: null,
      });
      deps.log?.(`[canary] ${p.id}: ${status}`);
      if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
    }
  } finally {
    globalThis.fetch = original;
  }
  return {
    startedAt,
    finishedAt: nowMs(),
    probes: results,
    requests: rec.total(),
  };
}
