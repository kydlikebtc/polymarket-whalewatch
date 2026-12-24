import { afterEach, describe, expect, it } from "vitest";
import type { Trade } from "./types";
import { canaryStatus, registryReport, renderReport, routeOf } from "./upstreamCanary";
import { findRoute } from "./upstreamRoutes";
import { parseSnapshotRow, type TopMarketsRead } from "./marketSnapshot";
import {
  COUNTERPARTY_PASS_ENV,
  ENTITY_PASS_ENV,
  KALSHI_PASS_ENV,
  MINUTE_PROBE_AGES_DAYS,
  MINUTE_RETENTION_PROBE_DAYS,
  PRICE_1M_PASS_ENV,
  PROBES,
  REREAD_PASS_ENV,
  canonicalField,
  counterpartyEvidence,
  diffEvents,
  diffFields,
  makerOnlyRows,
  makerSideAgreement,
  maskTradeRow,
  minuteAgeVerdict,
  minuteReachDays,
  pickMarketFixture,
  pickOldMarket,
  pickOpenCids,
  runCanary,
  topListFindings,
  type Probe,
} from "./upstreamCanaryProbes";
import type { WsFactory, WsLike } from "./updown/recorder";
import { DURATION_SEC, parseSlug } from "./updown/slugs";

// 一个假的上游:每条路由给一份最小的、本站解析器认的响应。用来确认探针、夹具
// 传递和判定本身没写错 —— 线上的形状由 PR 上那一轮真跑来验。

const NOW = Math.floor(Date.now() / 1000);
const CID = `0x${"a".repeat(64)}`;
const CID2 = `0x${"2".repeat(64)}`;
const RESOLVED = `0x${"d".repeat(64)}`;
const COMBO = `0x03${"e".repeat(62)}`;
const WALLET = `0x${"b".repeat(40)}`;
const LB = `0x${"c".repeat(40)}`;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

function tradeRow(over: Record<string, unknown>) {
  return {
    proxy_wallet: WALLET,
    side: "BUY",
    token_id: "111",
    condition_id: CID,
    size: 10_000,
    price: 0.6,
    timestamp: NOW - 1_200,
    title: "Will it rain?",
    slug: "will-it-rain",
    event_slug: "rain",
    outcome: "Yes",
    outcome_index: 0,
    transaction_hash: "0xfeed",
    ...over,
  };
}

const page = (data: unknown[]) => ({
  data,
  pagination: { next_cursor: null, has_more: false },
});

const POSITION = {
  proxy_wallet: WALLET,
  condition_id: CID,
  token_id: "111",
  outcome_index: 0,
  outcome: "Yes",
  title: "Will it rain?",
  slug: "will-it-rain",
  event_slug: "rain",
  event_title: "Rain this week",
  group_item_title: "",
  current_size: 10_000,
  avg_price: 0.6,
  entry_cost_usdc: 6_000,
  current_price: 0.62,
  current_value: 6_200,
  unrealized_pnl: 200,
  percent_pnl: 3.3,
  total_size: 10_000,
  realized_pnl: 0,
  redeemable: false,
  status: "OPEN",
};

const CHANGELOG = `# Predictions Changelog\n\n**Nov 2, 2026**\n\nData API v1 retirement\n\nbody\n`;

function updownEvent(slug: string, start: number, len: number) {
  return {
    id: "9001",
    slug,
    markets: [
      {
        conditionId: `0x${"9".repeat(64)}`,
        slug,
        eventStartTime: iso(start),
        endDate: iso(start + len),
        outcomes: '["Up","Down"]',
        clobTokenIds: '["901","902"]',
        feesEnabled: true,
      },
    ],
  };
}

// gamma 的行:keyset 版和旧路由的行一样,只是 keyset 在外面包一层
// {markets | events: [...], next_cursor}(2026-11-04 实测)。
type Row = Record<string, unknown>;
const OPEN_MARKETS: Record<string, Row> = {
  [CID]: {
    conditionId: CID,
    slug: "will-it-rain",
    question: "Will it rain?",
    outcomes: '["Yes","No"]',
    outcomePrices: '["0.62","0.38"]',
    clobTokenIds: '["111","222"]',
    closed: false,
    endDate: iso(NOW + 86_400),
    negRisk: false,
    events: [{ slug: "rain" }],
  },
  [CID2]: {
    conditionId: CID2,
    slug: "will-it-snow",
    question: "Will it snow?",
    outcomes: '["Yes","No"]',
    outcomePrices: '["0.3","0.7"]',
    clobTokenIds: '["555","666"]',
    closed: false,
    endDate: iso(NOW + 86_400),
    negRisk: true,
    events: [{ slug: "snow" }],
  },
};
const RESOLVED_ROW: Row = {
  conditionId: RESOLVED,
  outcomes: '["Yes","No"]',
  outcomePrices: '["1","0"]',
  clobTokenIds: '["333","444"]',
  closed: true,
  negRisk: false,
};
const closedFeedRow = (cid: string, agoSec: number): Row => ({
  conditionId: cid,
  question: "Closed one",
  closedTime: iso(NOW - agoSec),
  createdAt: iso(NOW - 10 * 86_400),
  outcomePrices: '["1","0"]',
  outcomes: '["Yes","No"]',
  volumeNum: 50_000,
});
/** 按 24h 成交从大到小的开着的市场(全市场快照读的那份列表)。 */
const topRow = (i: number): Row => ({
  conditionId: `0x${(i + 1).toString(16).padStart(64, "0")}`,
  slug: `top-${i}`,
  question: `Top market ${i}?`,
  outcomes: '["Yes","No"]',
  outcomePrices: '["0.55","0.45"]',
  clobTokenIds: '["1","2"]',
  closed: false,
  lastTradePrice: 0.55,
  bestBid: 0.54,
  bestAsk: 0.56,
  spread: 0.02,
  oneDayPriceChange: 0.01,
  volume24hr: 2_000_000 - i * 10_000,
  volumeNum: 9_000_000,
  liquidityNum: 50_000,
  endDate: iso(NOW + 5 * 86_400),
  negRisk: false,
  feesEnabled: true,
  feeType: "politics_fees",
  feeSchedule: { exponent: 1, rate: 0.05, takerOnly: true, rebateRate: 0.2 },
  umaResolutionStatuses: "[]",
  holdingRewardsEnabled: i % 10 === 0,
  events: [{ slug: `top-event-${i}`, title: `Top event ${i}`, openInterest: 700_000 }],
});
const TOP_LIST: Row[] = Array.from({ length: 150 }, (_, i) => topRow(i));

const FEED_PAGE_1 = [closedFeedRow(`0x${"f".repeat(64)}`, 3_600)];
const FEED_PAGE_2 = [closedFeedRow(`0x${"7".repeat(64)}`, 7_200)];
/** 新版(V2)市场走 UMA 结算的一行(字段按 2026-12 的 Get resolution state 文档)。 */
const UMA_ROW = {
  condition_id: `0x${"f".repeat(64)}`,
  status: "resolved",
  payouts: [1, 0],
  uma: {
    state: "settled",
    cycle: 1,
    requested_at: iso(NOW - 4 * 3600),
    proposal_count: 1,
    dispute_count: 0,
    proposal: {
      proposer: `0x${"9".repeat(40)}`,
      price: "1000000000000000000",
      proposed_at: iso(NOW - 3 * 3600),
      expires_at: iso(NOW - 3600),
      transaction_hash: `0x${"8".repeat(64)}`,
      log_index: 3,
    },
    dispute: null,
    request_transaction_hash: `0x${"7".repeat(64)}`,
    request_log_index: 1,
    settled_price: "1000000000000000000",
  },
};

// 结算清零记录读的那份列表(累计成交 $100,000 以上):一个刚结算的(探针不拿它判)、
// 一个结算满一小时的,第二个结果赢。
const SETTLED = `0x${"5".repeat(64)}`;
const settledRow = (cid: string, agoSec: number): Row => ({
  conditionId: cid,
  slug: "settled-one",
  question: "Settled one?",
  closed: true,
  closedTime: iso(NOW - agoSec),
  endDate: iso(NOW - agoSec - 86_400),
  outcomes: '["Yes","No"]',
  outcomePrices: '["0","1"]',
  clobTokenIds: '["771","772"]',
  volumeNum: 250_000,
  negRisk: false,
  umaResolutionStatus: "resolved",
  events: [{ slug: "settled", title: "Settled" }],
});
const SETTLED_FEED = [settledRow(`0x${"6".repeat(64)}`, 120), settledRow(SETTLED, 3_600)];
/** 结算后的持有人:输的一侧(第一个结果)现价 0、成本还在;赢的一侧现价 1。 */
const SETTLED_HOLDERS = {
  data: [
    {
      token_id: "771",
      holders: [
        {
          proxy_wallet: WALLET,
          amount: 10_000,
          outcome_index: 0,
          avg_price: 0.4,
          entry_cost_usdc: 4_000,
          current_price: 0,
          current_value: 0,
          unrealized_pnl: -4_000,
        },
      ],
    },
    {
      token_id: "772",
      holders: [
        {
          proxy_wallet: LB,
          amount: 300,
          outcome_index: 1,
          avg_price: 0.5,
          entry_cost_usdc: 150,
          current_price: 1,
          current_value: 300,
          unrealized_pnl: 150,
        },
      ],
    },
  ],
  pagination: { has_more: false, next_cursor: null },
};

function gammaRows(
  kind: "markets" | "events",
  q: URLSearchParams,
  keyset: boolean,
): { rows: Row[]; next?: string } {
  if (kind === "events") {
    // 阶梯盘探针:不带 slug、按 24h 成交排序列事件 → 一条向上阈值阶梯。
    if (q.getAll("slug").length === 0 && q.get("order") === "volume24hr") {
      const rung = (title: string, i: number, mid: number) => ({
        conditionId: `0xladder${i}`,
        groupItemTitle: title,
        groupItemThreshold: String(i),
        outcomePrices: JSON.stringify([String(mid), String(1 - mid)]),
        bestBid: mid - 0.01,
        bestAsk: mid + 0.01,
        active: true,
        closed: false,
      });
      return {
        rows: [
          {
            id: "88",
            slug: "btc-hit-ladder",
            title: "BTC hit?",
            negRisk: false,
            markets: [rung("↑ 90,000", 0, 0.7), rung("↑ 95,000", 1, 0.45), rung("↑ 100,000", 2, 0.2)],
          },
        ],
      };
    }
    // 持仓者发言探针：按评论数排序、不带 slug → 一个评论多的事件。
    if (q.getAll("slug").length === 0 && q.get("order") === "commentCount") {
      return { rows: [{ id: "77", slug: "busy-event", title: "Busy event", commentCount: 2127 }] };
    }
    return {
      rows: q.getAll("slug").map((slug) => {
        // 任何涨跌 slug 都答(不和 NOW 对齐):测试跑过 5 分钟边界也不会找不到。
        const ud = parseSlug(slug);
        if (ud) return updownEvent(slug, ud.windowStart, DURATION_SEC[ud.duration]);
        return { id: "77", slug, tags: [{ label: "Sports" }], markets: [{ conditionId: CID }] };
      }),
    };
  }
  if (q.get("order") === "volume24hr") {
    // 全市场快照的那两页:第一页 100 行带游标,第二页 50 行到头。旧路由一页就完。
    if (keyset && q.get("after_cursor") === "top-p2") return { rows: TOP_LIST.slice(100) };
    return { rows: TOP_LIST.slice(0, 100), next: keyset ? "top-p2" : undefined };
  }
  if (q.get("order") === "closedTime") {
    // 结算清零记录的列表(成交下限 $100,000):一页到头。
    if (Number(q.get("volume_num_min") ?? 0) >= 100_000) return { rows: SETTLED_FEED };
    // keyset 第一页给游标、第二页是更早结算的;旧路由一页就完(页不满)。
    if (keyset && q.get("after_cursor") === "feed-p2") return { rows: FEED_PAGE_2 };
    return { rows: FEED_PAGE_1, next: keyset ? "feed-p2" : undefined };
  }
  const closed = q.get("closed") === "true";
  // 结算说明按 gamma 数字 id 查市场(lib/clarifications.ts lookupMarketIds):只认 12345。
  const byId = q.getAll("id");
  if (byId.length > 0) {
    return {
      rows: !closed && byId.includes(String(CLARIFY_MARKET_ID))
        ? [{ ...OPEN_MARKETS[CID], id: String(CLARIFY_MARKET_ID) }]
        : [],
    };
  }
  const slug = q.get("slug");
  if (slug) {
    return { rows: closed ? [] : Object.values(OPEN_MARKETS).filter((m) => m.slug === slug) };
  }
  const ids = q.getAll("condition_ids");
  if (closed) return { rows: ids.includes(RESOLVED) ? [RESOLVED_ROW] : [] };
  return { rows: ids.map((id) => OPEN_MARKETS[id]).filter((m) => m != null) };
}

// 持仓者发言(gamma /comments,12-18 实读的形状):一页裸数组,从新到旧。
const COMMENTS = [
  {
    id: "3374483",
    body: "Holding yes, the polls moved this week.",
    parentEntityType: "Event",
    parentEntityID: 77,
    userAddress: "0x" + "d0".repeat(20),
    createdAt: iso(NOW - 600),
    updatedAt: iso(NOW - 590),
    profile: {
      name: "nicolas",
      pseudonym: "Grateful-Ore",
      displayUsernamePublic: true,
      proxyWallet: "0x" + "f2".repeat(20),
      baseAddress: "0x" + "d0".repeat(20),
      positions: [{ tokenId: "901", positionSize: "7457921579" }],
    },
    reactions: [],
    reportCount: 0,
    reactionCount: 1,
  },
];

// 结算说明(gamma /market-clarifications):一页裸数组,从新到旧。
const CLARIFY_MARKET_ID = 12345;
const CLARIFICATIONS = [902, 901].map((id) => ({
  id,
  marketId: CLARIFY_MARKET_ID,
  eventId: 77,
  questionId: `0x${"c".repeat(64)}`,
  content: `Clarification ${id}: a postponed game resolves to No.`,
  state: "success",
  clearBook: false,
  notifyDiscord: true,
  showInFrontend: true,
  adapterAddress: null,
  negRiskRequestId: null,
  txHash: `0x${"d".repeat(64)}`,
  createdAt: iso(NOW - 3600 * (903 - id)),
  queuedAt: null,
  scheduledFor: null,
  txTimestamp: iso(NOW - 3600 * (903 - id) + 60),
}));

function gammaRoute(url: URL): unknown {
  if (url.pathname === "/market-clarifications") return CLARIFICATIONS;
  // 持仓者发言（T37）：按事件读，带持仓。
  if (url.pathname === "/comments") return url.searchParams.get("parent_entity_type") === "Event" ? COMMENTS : [];
  const m = /^\/(markets|events)(\/keyset)?$/.exec(url.pathname);
  if (!m) return undefined;
  const kind = m[1] as "markets" | "events";
  const keyset = m[2] != null;
  const { rows, next } = gammaRows(kind, url.searchParams, keyset);
  return keyset ? { [kind]: rows, ...(next ? { next_cursor: next } : {}) } : rows;
}

// Kalshi(跨平台价差的探针):两页开着的事件,其中两个和全市场快照里的「Top event 7 / 12」
// 同名;按票号一批读时嵌着市场。字段按 2026-11 的官方 OpenAPI:价格是美元字符串,
// 张数是定点字符串。
const KALSHI_EVENTS = [
  {
    event_ticker: "KXTOP-7",
    series_ticker: "KXTOP",
    title: "Top event 7",
    sub_title: "This week",
    mutually_exclusive: false,
    collateral_return_type: "",
    category: "Politics",
    strike_date: null,
  },
  {
    event_ticker: "KXTOP-12",
    series_ticker: "KXTOP",
    title: "Top event 12",
    sub_title: "This week",
    mutually_exclusive: false,
    collateral_return_type: "",
    category: "Politics",
    strike_date: null,
  },
  {
    event_ticker: "KXRAINNYC-26NOV",
    series_ticker: "KXRAINNYC",
    title: "Rain in NYC this month?",
    sub_title: "In Nov 2026",
    mutually_exclusive: true,
    collateral_return_type: "MECNET",
    category: "Climate and Weather",
    strike_date: iso(NOW + 10 * 86_400),
  },
];
const kalshiMarket = (event: string) => ({
  ticker: `${event}-YES`,
  event_ticker: event,
  market_type: "binary",
  title: "Top market?",
  yes_sub_title: "Top market",
  no_sub_title: "Not top market",
  status: "active",
  close_time: iso(NOW + 5 * 86_400),
  yes_bid_dollars: "0.5300",
  yes_ask_dollars: "0.5500",
  last_price_dollars: "0.5400",
  volume_24h_fp: "1200.00",
  open_interest_fp: "5000.00",
});

function kalshiRoute(url: URL): unknown {
  const p = url.pathname.replace(/^\/trade-api\/v2/, "");
  const q = url.searchParams;
  if (p === "/exchange/status") return { exchange_active: true, trading_active: true };
  if (p === "/events") {
    const tickers = q.get("tickers");
    if (tickers) {
      const want = tickers.split(",");
      return {
        events: KALSHI_EVENTS.filter((e) => want.includes(e.event_ticker)).map((e) => ({
          ...e,
          markets: [kalshiMarket(e.event_ticker)],
        })),
        cursor: "",
      };
    }
    if (q.get("cursor") === "k-p2") return { events: KALSHI_EVENTS.slice(2), cursor: "" };
    return { events: KALSHI_EVENTS.slice(0, 2), cursor: "k-p2", milestones: [] };
  }
  if (p === "/markets") {
    const ev = q.get("event_ticker");
    return { markets: ev ? [kalshiMarket(ev)] : [], cursor: "" };
  }
  return undefined;
}

// 流动性奖励列表（Z3）：12-18 实测的行形状，按每日奖励从高到低。
const rewardRow = (n: number, rate: number) => ({
  condition_id: `0x${String(n).padStart(64, "0")}`,
  market_id: String(7_000_000 + n),
  event_id: String(1_500_000 + n),
  event_slug: `reward-event-${n}`,
  market_slug: `reward-market-${n}`,
  question: `Reward market ${n}?`,
  image: "",
  group_item_title: "",
  rewards_config: [
    {
      asset_address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174",
      start_date: "2026-12-18",
      end_date: "2500-12-31",
      rate_per_day: rate,
      total_rewards: 0,
      id: n,
    },
  ],
  rewards_max_spread: 4.5,
  rewards_min_size: 20,
  market_competitiveness: 1.5,
  spread: 0.01,
  tokens: [
    { token_id: `${n}01`, outcome: "Yes", price: 0.6 },
    { token_id: `${n}02`, outcome: "No", price: 0.4 },
  ],
  volume_24hr: 1000,
  created_at: "2026-12-07T23:01:08.207344Z",
  one_day_price_change: 0.01,
  end_date: "2026-12-31 12:00:00+00",
});
const REWARD_ROWS = [rewardRow(1, 4114.285714), rewardRow(2, 950), rewardRow(3, 12)];

function route(url: URL, init?: RequestInit): unknown {
  const q = url.searchParams;
  const p = url.pathname;
  switch (url.host) {
    case "data-api.polymarket.com":
      if (p === "/v2/trades") {
        if (q.get("condition")) return page([tradeRow({})]);
        if (q.get("filter_amount") === "5000") {
          return page([
            tradeRow({ timestamp: NOW - 60, transaction_hash: "0xnew" }),
            tradeRow({}),
            // 另一个市场:按一批 condition_ids 查时用
            tradeRow({
              condition_id: CID2,
              token_id: "555",
              slug: "will-it-snow",
              title: "Will it snow?",
              timestamp: NOW - 2_400,
              transaction_hash: "0xsnow",
            }),
          ]);
        }
        return page([
          tradeRow({
            condition_id: COMBO,
            token_id: "777",
            outcome: "",
            outcome_index: 999,
            slug: "",
            event_slug: "",
            title: "A AND B",
            size: 2_000,
            timestamp: NOW - 1_800,
          }),
        ]);
      }
      if (p === "/v2/leaderboard") {
        return page([{ rank: 1, user_id: LB, user_name: "lb", volume: 1, pnl: 50_000 }]);
      }
      if (p === "/v2/biggest-winners") {
        return page([
          {
            win_rank: 1,
            kind: "market",
            user_id: WALLET,
            pnl: 1_000,
            initial_value: 500,
            final_value: 1_500,
            resolved_at: NOW - 2 * 86_400,
            condition_id: RESOLVED,
            event_slug: "done",
            event_title: "Done market",
          },
        ]);
      }
      if (p === "/v2/status") {
        return {
          data: {
            computed_at: iso(NOW),
            age_seconds: 1,
            serving: { lag_seconds: 1, worst: "pnl", mechanisms: [{ name: "pnl", age_seconds: 1 }] },
          },
        };
      }
      if (p === "/v2/activity/combos") {
        return page([
          { combo_condition_id: COMBO, legs: [{ leg_index: 0, leg_position_id: "1", leg_condition_id: CID }] },
        ]);
      }
      if (p === "/v2/positions/snapshot") {
        // 持仓日历(W2):12-11 PR 金丝雀量到的形状,第一页带 summary。
        return {
          data: [
            {
              asset: "1",
              avg_price: 0.4,
              condition_id: CID,
              cost_basis: 4_000,
              event_slug: "rain",
              module: 0,
              outcome: "Yes",
              price: 0.6,
              price_source: "mark",
              size: 10_000,
              slug: "will-it-rain",
              title: "Will it rain?",
              value: 6_000,
            },
          ],
          pagination: { limit: 5, offset: 0, has_more: false, next_cursor: null },
          summary: {
            date: q.get("date"),
            cut: "x",
            closed_block: 1,
            positions: 1,
            value: 6_000,
            cost_basis: 4_000,
            value_by_source: { settlement: 0, mark: 6_000, basis: 0 },
          },
        };
      }
      if (p === "/v2/positions/combos") {
        return page([
          { combo_condition_id: COMBO, combo_position_id: "888", outcome_index: 0, legs: [{ leg_index: 0, leg_position_id: "1" }] },
        ]);
      }
      if (p === "/v2/activity") {
        if (q.get("end")) return page([]);
        if (q.get("sort_direction") === "ASC") return page([{ timestamp: NOW - 30 * 86_400 }]);
        return page([
          {
            timestamp: NOW - 1_200,
            condition_id: CID,
            side: "BUY",
            size: 10_000,
            usdc_size: 6_000,
            price: 0.6,
            title: "Will it rain?",
            outcome: "Yes",
            event_slug: "rain",
            transaction_hash: "0xfeed",
          },
        ]);
      }
      if (p === "/v2/positions") {
        if (q.get("status") === "CLOSED") {
          return page([
            { condition_id: RESOLVED, token_id: "333", realized_pnl: 100, total_size: 1_000, avg_price: 0.4, first_entry_at: NOW - 86_400, last_event_at: NOW - 3_600 },
          ]);
        }
        return page([{ ...POSITION, last_event_at: NOW - 3_600 }]);
      }
      if (p === "/v2/user-stats") return { data: { trades: 42 } };
      if (p === "/v2/user-pnl") {
        // 一个月的窗口(interval=1m):跨 30 天的点。
        return {
          data: {
            points: [
              { timestamp: NOW - 31 * 86_400, trade_pnl: 400, economic_pnl: 500 },
              { timestamp: NOW - 8 * 86_400, trade_pnl: 700, economic_pnl: 800 },
              { timestamp: NOW - 86_400, trade_pnl: 1_000, economic_pnl: 1_100 },
            ],
          },
        };
      }
      if (p === "/v2/holders") {
        if (q.get("condition") === SETTLED) return SETTLED_HOLDERS;
        return {
          data: [
            { token_id: "111", holders: [{ proxy_wallet: WALLET, amount: 10_000, outcome_index: 0 }] },
            { token_id: "222", holders: [{ proxy_wallet: LB, amount: 5_000, outcome_index: 1 }] },
          ],
        };
      }
      if (p === "/v2/oi") {
        // 不带市场:全站那一行。
        return q.get("condition")
          ? { data: [{ condition_id: CID, value: 123_456 }] }
          : { data: [{ condition_id: "GLOBAL", value: 323_549_729.33 }] };
      }
      if (p === "/v2/value") return { data: { proxy_wallet: q.get("user"), value: 250_000 } };
      if (p === "/v2/resolutions") {
        // 近一天结算的那个(新结算列表的第一行)是走 UMA 的新版市场:行上带 uma 对象。
        if (q.get("condition") === FEED_PAGE_1[0].conditionId) {
          return { data: [UMA_ROW] };
        }
        return { data: [{ condition_id: RESOLVED, status: "resolved", payouts: [1, 0] }] };
      }
      if (p === "/v2/prices-history") {
        return page([
          { timestamp: NOW - 3_600, price: 0.6, resolution_seconds: 60 },
          { timestamp: NOW - 3_540, price: 0.61, resolution_seconds: 60 },
        ]);
      }
      break;
    case "gamma-api.polymarket.com":
      return gammaRoute(url);
    case "external-api.kalshi.com":
    case "api.elections.kalshi.com":
      return kalshiRoute(url);
    case "clob.polymarket.com":
      // /prices-history 2026-12-11 下线(410),本站不再问:这里不答,误打过去会露出来。
      if (p === "/book") {
        return { asset_id: "901", bids: [{ price: "0.5", size: "10" }], asks: [{ price: "0.52", size: "10" }] };
      }
      if (p === "/rewards/markets/multi") {
        return { data: REWARD_ROWS, next_cursor: "NTA=", limit: 50, count: REWARD_ROWS.length };
      }
      break;
    case "polygon-bor-rpc.publicnode.com":
    case "1rpc.io":
      if (init?.method === "POST") {
        // totalSupply() 回 5 亿,balanceOf() 回 1 美元(都是 6 位小数的原始值)。
        const data = (
          JSON.parse(String(init.body)) as { params: [{ data: string }] }
        ).params[0].data;
        const raw = data === "0x18160ddd" ? 500_000_000 * 1_000_000 : 1_000_000;
        return { jsonrpc: "2.0", id: 1, result: `0x${raw.toString(16).padStart(64, "0")}` };
      }
      break;
  }
  return undefined;
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...extra },
  });

// 2026-11-04 线上看到的:gamma 旧路由每个响应都带这几个头。
const LEGACY_GAMMA_HEADERS = {
  deprecation: "true",
  sunset: "Fri, 01 May 2026 00:00:00 GMT",
};
const isLegacyGamma = (url: URL) =>
  url.host === "gamma-api.polymarket.com" && /^\/(markets|events)$/.test(url.pathname);
const isKeysetGamma = (url: URL) =>
  url.host === "gamma-api.polymarket.com" && /^\/(markets|events)\/keyset$/.test(url.pathname);

/**
 * 假上游。`gamma` 可以改写 gamma 的回答(返回 undefined 照常答),用来造「keyset
 * 挂了」「旧路由关了」「两边对不上」。
 */
function makeFetch(
  opts: {
    gamma?: (url: URL) => Response | undefined;
    data?: (url: URL) => Response | undefined;
  } = {},
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.host === "docs.polymarket.com" && url.pathname === "/changelog.md") {
      return new Response(CHANGELOG, { headers: { "content-type": "text/markdown" } });
    }
    // 跨平台价差链回 Kalshi 的地址(kalshi-link):系列页是一页 HTML。
    if (url.host === "kalshi.com" && url.pathname.startsWith("/markets/")) {
      return new Response("<html><title>Kalshi</title></html>", {
        headers: { "content-type": "text/html" },
      });
    }
    if (url.host === "gamma-api.polymarket.com" && opts.gamma) {
      const r = opts.gamma(url);
      if (r) return r;
    }
    if (url.host === "data-api.polymarket.com" && opts.data) {
      const r = opts.data(url);
      if (r) return r;
    }
    const body = route(url, init);
    if (body === undefined) return json({ error: "not found" }, 404);
    return json(body, 200, isLegacyGamma(url) ? LEGACY_GAMMA_HEADERS : {});
  }) as typeof fetch;
}

const fakeFetch = makeFetch();

/** 连上就回一份所订 token 的盘口快照。 */
const bookSocket: WsFactory = () => {
  const ws: WsLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data: string) {
      const asset = (JSON.parse(data) as { assets_ids: string[] }).assets_ids[0];
      setTimeout(() =>
        ws.onmessage?.({
          data: JSON.stringify([{ event_type: "book", asset_id: asset, bids: [], asks: [] }]),
        }),
      );
    },
    close() {},
  };
  setTimeout(() => ws.onopen?.({}));
  return ws;
};

const deadSocket: WsFactory = () => {
  const ws: WsLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send() {},
    close() {},
  };
  setTimeout(() => ws.onerror?.({}));
  return ws;
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("runCanary against a fake upstream", () => {
  it("every route the canary touches is in the stop registry (W10, lib/upstreamRoutes.ts)", async () => {
    // 每天那一轮加上只在 PR 上跑的几个:碰到的每条路由都要登记过。新接一条上游路由先登记。
    const env = Object.fromEntries(PROBES.filter((p) => p.optIn).map((p) => [p.optIn!, "1"]));
    const run = await runCanary({ fetch: fakeFetch, wsFactory: bookSocket, gapMs: 0, env });
    const routes = new Set(run.probes.flatMap((p) => p.exchanges.map((ex) => routeOf(ex.rawUrl))));
    expect(routes.size).toBeGreaterThan(20);
    const missing = [...routes].filter((r) => findRoute(r) == null).sort();
    expect(missing).toEqual([]);
    expect(registryReport(run, new Map()).filter((l) => l.includes("登记里没有"))).toEqual([]);
  });

  it("passes every probe when each route answers in the shape the parsers read", async () => {
    const run = await runCanary({ fetch: fakeFetch, wsFactory: bookSocket, gapMs: 0, env: {} });
    const notPass = run.probes
      .filter((p) => p.status !== "pass")
      .map((p) => ({ id: p.id, skip: p.skipReason, findings: p.findings }));
    expect(notPass).toEqual([]);
    // 只在 PR 上跑的(optIn)不在每天这一轮里。
    const daily = PROBES.filter((p) => p.optIn == null);
    expect(daily.length).toBe(PROBES.length - 18);
    expect(run.probes.map((p) => p.id)).toEqual(daily.map((p) => p.id));
    expect(canaryStatus(run.probes)).toBe("pass");
    expect(run.requests).toBeGreaterThan(PROBES.length);
    // 跑完把全局 fetch 换回来
    expect(globalThis.fetch).toBe(realFetch);
  });

  it("reports how old the newest fill is, with and without the cache-buster, and warns only on the first", async () => {
    const old = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.pathname === "/v2/trades" && url.searchParams.get("filter_amount") === "500") {
        const now = Math.floor(Date.now() / 1000);
        const age = url.searchParams.get("_cb") ? 240 : 300;
        return new Response(
          JSON.stringify({
            data: [tradeRow({ timestamp: now - age })],
            pagination: { limit: 1, offset: 0, has_more: false, next_cursor: null },
          }),
          { status: 200, headers: { "content-type": "application/json", "cf-cache-status": "HIT" } },
        );
      }
      return fakeFetch(input, init);
    }) as unknown as typeof fetch;
    const run = await runCanary({ fetch: old, wsFactory: bookSocket, gapMs: 0, env: {} });
    const trades = run.probes.find((p) => p.id === "trades")!;
    expect(trades.status).toBe("warn");
    expect(trades.findings.map((f) => f.code)).toContain("trades_lag");
    const info = trades.findings.find((f) => f.message.includes("不带"))!;
    expect(info.message).toMatch(/带 _cb 24\d 秒前,不带 30\d 秒前\(cf-cache-status=HIT/);
  });

  it("fails cleanly when every route answers 410, and skips what depends on it", async () => {
    const gone = (async () =>
      new Response(JSON.stringify({ error: "gone" }), {
        status: 410,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const run = await runCanary({
      fetch: gone,
      wsFactory: deadSocket,
      gapMs: 0,
      wsTimeoutMs: 200,
    });
    const byId = new Map(run.probes.map((p) => [p.id, p]));
    expect(canaryStatus(run.probes)).toBe("fail");
    expect(byId.get("trades")?.status).toBe("fail");
    expect(byId.get("trades")?.findings.map((f) => f.code)).toContain(
      "http410:data-api.polymarket.com/v2/trades",
    );
    expect(byId.get("activity")?.status).toBe("skip");
    expect(byId.get("activity")?.skipReason).toContain("取样钱包");
    expect(byId.get("rpc")?.findings.map((f) => f.code)).toContain("rpc_all_down");
    // 文档站读不到只是提醒
    expect(byId.get("changelog")?.status).toBe("warn");
    expect(renderReport(run)).toContain("个探针失败");
    expect(globalThis.fetch).toBe(realFetch);
  });

  it("fails /v2/value when the answer names another wallet (a comma list still answers 200, value 0)", async () => {
    const joined = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host === "data-api.polymarket.com" && url.pathname === "/v2/value") {
        return json({ data: { proxy_wallet: `${LB},${WALLET}`, value: 0 } });
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
    const probes = PROBES.filter((p) => p.id === "leaderboard" || p.id === "value");
    const run = await runCanary({ fetch: joined, probes, gapMs: 0 });
    const value = run.probes.find((p) => p.id === "value");
    expect(value?.status).toBe("fail");
    expect(value?.findings.map((f) => f.code)).toEqual(["value_unparsed"]);
  });

  it("turns a hung probe into a timeout finding and moves on", async () => {
    const hung: Probe = {
      id: "hung",
      group: "data-api",
      label: "hangs",
      run: () => new Promise(() => {}),
    };
    const ok: Probe = { id: "ok", group: "data-api", label: "ok", run: async () => {} };
    const run = await runCanary({ probes: [hung, ok], probeTimeoutMs: 50, gapMs: 0 });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([
      ["hung", "fail"],
      ["ok", "pass"],
    ]);
    expect(run.probes[0].findings[0].code).toBe("timeout");
  });
});

describe("user-pnl(/whales 的近 7 天、近 30 天靠的一个月窗口)", () => {
  // 周盈利榜那个探针挑出要查的钱包,所以带上它。
  const probes = PROBES.filter((p) => p.id === "leaderboard" || p.id === "user-pnl");
  /** 假上游,但盈亏曲线换一组点。 */
  const withPoints = (points: unknown[]): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/v2/user-pnl") return json({ data: { points } });
      return fakeFetch(input, init);
    }) as typeof fetch;
  const run = async (f: typeof fetch) =>
    (await runCanary({ fetch: f, probes, gapMs: 0 })).probes.find((p) => p.id === "user-pnl")!;

  it("曲线跨一个月:通过,报出近 7 天和近 30 天;问的是 interval=1m", async () => {
    const p = await run(fakeFetch);
    expect(p.status).toBe("pass");
    expect(p.findings.map((f) => f.code)).toEqual(["info", "info"]);
    expect(p.findings[1].message).toBe("曲线跨 30.0 天,近 7 天 $300,近 30 天 $600");
    const asked = p.exchanges
      .map((e) => new URL(e.rawUrl))
      .find((u) => u.pathname === "/v2/user-pnl");
    expect(asked?.searchParams.get("interval")).toBe("1m");
    expect(asked?.searchParams.get("fidelity")).toBe("1d");
  });

  it("曲线只跨一周(上游不认一个月的窗口了):提醒,近 30 天会是 —", async () => {
    const week = Array.from({ length: 8 }, (_, i) => ({
      timestamp: NOW - (8 - i) * 86_400,
      trade_pnl: 100 * i,
      economic_pnl: 100 * i,
    }));
    const p = await run(withPoints(week));
    expect(p.status).toBe("warn");
    expect(p.findings.map((f) => f.code)).toEqual(["info", "user_pnl_short"]);
    expect(p.findings[1].message).toContain("只跨 7.0 天");
  });

  it("点读不出 timestamp:提醒", async () => {
    const p = await run(withPoints([{ trade_pnl: 5, economic_pnl: 6 }]));
    expect(p.status).toBe("warn");
    expect(p.findings.map((f) => f.code)).toEqual(["info", "user_pnl_untimed"]);
  });
});

describe("leaderboard 的取样钱包(钱包类探针都问它)", () => {
  const probes = PROBES.filter((p) => p.id === "leaderboard" || p.id === "user-stats");
  const ZERO = `0x${"9".repeat(40)}`;
  /** 假上游,但周榜换一组行;user-stats 只认有成交的 LB。 */
  const withBoard = (rows: unknown[]): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/v2/leaderboard") return json({ data: rows, pagination: { has_more: false, next_cursor: null } });
      if (url.pathname === "/v2/user-stats") {
        return json({ data: url.searchParams.get("user") === LB ? { trades: 42 } : null });
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
  const run = async (f: typeof fetch) => (await runCanary({ fetch: f, probes, gapMs: 0 })).probes;

  it("前几名成交量是 0(转入、赎回出来的盈亏):跳过,钱包探针问第一个有成交的", async () => {
    const [lb, stats] = await run(
      withBoard([
        { rank: 1, user_id: ZERO, user_name: ZERO, volume: 0, pnl: 7_035_000 },
        { rank: 2, user_id: LB, user_name: "lb", volume: 12, pnl: 50_000 },
      ]),
    );
    expect(lb.status).toBe("pass");
    expect(lb.findings[0].message).toBe(
      "读到 2 行,第一名本周 $7,035,000;前 1 名成交量是 0(转入或赎回出来的盈亏),钱包探针改用第 2 名",
    );
    expect(stats.status).toBe("pass");
    expect(new URL(stats.exchanges[0].rawUrl).searchParams.get("user")).toBe(LB);
  });

  it("一行有成交的都没有:只能用第一名,提醒结果可能是假警报", async () => {
    const [lb, stats] = await run(
      withBoard([{ rank: 1, user_id: ZERO, user_name: ZERO, volume: 0, pnl: 7_035_000 }]),
    );
    expect(lb.status).toBe("warn");
    expect(lb.findings.map((f) => f.code)).toEqual(["info", "leaderboard_no_volume"]);
    expect(stats.status).toBe("fail");
  });
});

describe("holders-resolved(结算清零记录靠的那条上游行为)", () => {
  const probes = PROBES.filter((p) => p.id === "holders-resolved");
  /** 假上游,但已结算市场的持有人换一个答法。 */
  const withHolders = (answer: () => Response): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/v2/holders" && url.searchParams.get("condition") === SETTLED) {
        return answer();
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
  const run = async (f: typeof fetch) => (await runCanary({ fetch: f, probes, gapMs: 0 })).probes[0];
  const holder = (over: Record<string, unknown>) => ({
    ...SETTLED_HOLDERS.data[0].holders[0],
    ...over,
  });

  it("读得到输的一侧的持有人和成本:通过,只问结算满 30 分钟的市场", async () => {
    const p = await run(fakeFetch);
    expect(p.status).toBe("pass");
    expect(p.findings.map((f) => f.code)).toEqual(["info"]);
    expect(p.findings[0].message).toContain("1 个已结算的市场里 1 个读到了");
    expect(p.findings[0].message).toContain("$4,000");
    const asked = p.exchanges.map((e) => new URL(e.rawUrl));
    expect(asked.map((u) => u.pathname)).toEqual(["/markets/keyset", "/v2/holders"]);
    expect(asked[0].searchParams.get("volume_num_min")).toBe("100000");
    expect(asked[1].searchParams.get("condition")).toBe(SETTLED);
    expect(asked[1].searchParams.get("include_pnl")).toBe("true");
  });

  it("只给赢的一侧:失败(记录会一行行记成 0 人)", async () => {
    const p = await run(
      withHolders(() => json({ data: [SETTLED_HOLDERS.data[1]] })),
    );
    expect(p.status).toBe("fail");
    expect(p.findings.map((f) => f.code)).toEqual(["wipeout_losers_gone"]);
  });

  it("一边都不给:失败", async () => {
    const p = await run(withHolders(() => json({ data: [] })));
    expect(p.findings.map((f) => f.code)).toEqual(["wipeout_holders_gone"]);
  });

  it("输的一侧还列着人,但没有成本字段:失败,并点出缺的字段", async () => {
    const bare = { proxy_wallet: WALLET, amount: 10_000, outcome_index: 0 };
    const p = await run(
      withHolders(() => json({ data: [{ token_id: "771", holders: [bare] }] })),
    );
    expect(p.status).toBe("fail");
    expect(p.findings.map((f) => f.code)).toEqual([
      "missing:entry_cost_usdc,current_value",
      "wipeout_cost_gone",
    ]);
  });

  it("结算满 30 分钟还把输的一侧标着不低的现值:失败", async () => {
    const p = await run(
      withHolders(() =>
        json({
          data: [{ token_id: "771", holders: [holder({ current_price: 0.9, current_value: 9_000 })] }],
        }),
      ),
    );
    expect(p.findings.map((f) => f.code)).toEqual(["wipeout_unsettled"]);
  });

  it("分组和 gamma 的 token 对不上:失败", async () => {
    const p = await run(
      withHolders(() =>
        json({ data: [{ token_id: "772", holders: [holder({ outcome_index: 0 })] }] }),
      ),
    );
    expect(p.findings.map((f) => f.code)).toEqual(["wipeout_mismatch"]);
  });

  it("持有人接口答 404:请求层报失败,探针自己不再多说", async () => {
    const p = await run(withHolders(() => json({ error: "not found" }, 404)));
    expect(p.status).toBe("fail");
    expect(p.findings.map((f) => f.code)).toEqual([
      "http404:data-api.polymarket.com/v2/holders",
    ]);
  });

  it("列表里没有结算满 30 分钟的市场:只提醒这一轮没验到", async () => {
    const fresh = makeFetch({
      gamma: (u) =>
        u.searchParams.get("order") === "closedTime"
          ? json({ markets: [settledRow(SETTLED, 120)] })
          : undefined,
    });
    const p = await run(fresh);
    expect(p.status).toBe("warn");
    expect(p.findings.map((f) => f.code)).toEqual(["wipeout_no_sample"]);
    expect(p.exchanges).toHaveLength(1); // 没去问持有人
  });

  it("列表给了行却一行也认不出:失败", async () => {
    const odd = makeFetch({
      gamma: (u) =>
        u.searchParams.get("order") === "closedTime"
          ? json({ markets: [{ ...settledRow(SETTLED, 3_600), closed: "true" }] })
          : undefined,
    });
    const p = await run(odd);
    expect(p.status).toBe("fail");
    expect(p.findings.map((f) => f.code)).toEqual(["wipeout_list_unparsed"]);
  });
});

describe("gamma: keyset first, legacy only as a fallback", () => {
  const GAMMA_APP_PROBES = [
    "gamma-market",
    "gamma-market-closed",
    "gamma-negrisk",
    "gamma-events",
    "gamma-closed-feed",
    "gamma-slug",
    "gamma-updown",
  ];
  const runWith = async (
    gamma: (url: URL) => Response | undefined,
    data?: (url: URL) => Response | undefined,
  ) => {
    const run = await runCanary({ fetch: makeFetch({ gamma, data }), wsFactory: bookSocket, gapMs: 0 });
    const byId = new Map(run.probes.map((p) => [p.id, p]));
    const codes = (id: string) =>
      byId.get(id)!.findings.filter((f) => f.severity !== "info").map((f) => f.code);
    return { byId, codes };
  };

  it("the site's probes only ever ask keyset; the side-by-side probe asks both and notes the legacy notices", async () => {
    const run = await runCanary({ fetch: fakeFetch, wsFactory: bookSocket, gapMs: 0 });
    for (const p of run.probes.filter((x) => GAMMA_APP_PROBES.includes(x.id))) {
      const urls = p.exchanges.map((e) => new URL(e.rawUrl));
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.every(isKeysetGamma)).toBe(true);
      expect(urls.some((u) => u.searchParams.has("offset"))).toBe(false); // keyset 带 offset 回 422
    }
    const diff = run.probes.find((p) => p.id === "gamma-keyset-diff")!;
    expect(diff.status).toBe("pass");
    expect(diff.exchanges.some((e) => isLegacyGamma(new URL(e.rawUrl)))).toBe(true);
    // 旧路由的弃用提示在这个探针上只是 info
    expect(diff.findings.filter((f) => f.code.startsWith("notice:")).map((f) => f.severity)).toEqual(
      expect.arrayContaining(["info"]),
    );
    expect(diff.findings.some((f) => f.code.startsWith("notice:") && f.severity !== "info")).toBe(false);
    const note = diff.findings.find((f) => f.code === "info")?.message ?? "";
    expect(note).toContain("2 个 condition_ids:keyset 回 2 个、旧路由回 2 个");
    expect(note).toContain("keyset 第二页 1 个");
  });

  it("fails the site's probes when they had to fall back to the legacy routes", async () => {
    const { byId, codes } = await runWith((u) =>
      isKeysetGamma(u) ? json({ error: "not found" }, 404) : undefined,
    );
    expect(byId.get("gamma-market")?.status).toBe("fail");
    expect(codes("gamma-market")).toEqual(
      expect.arrayContaining([
        "http404:gamma-api.polymarket.com/markets/keyset",
        "gamma_legacy:gamma-api.polymarket.com/markets",
      ]),
    );
    expect(codes("gamma-updown")).toContain("gamma_legacy:gamma-api.polymarket.com/events");
    // 兜底拿到了数据,探针自己的核对都过了:除了请求层的发现,只剩「退回了旧路由」
    expect(codes("gamma-slug").filter((c) => !c.startsWith("http") && !c.startsWith("notice:"))).toEqual([
      "gamma_legacy:gamma-api.polymarket.com/markets",
    ]);
    // 旧路由的弃用提示又回到了这些探针上
    expect(codes("gamma-market").some((c) => c.startsWith("notice:"))).toBe(true);
    expect(byId.get("gamma-keyset-diff")?.status).toBe("warn"); // keyset 没答上来,对照探针只提醒
  });

  it("catches a keyset answer in a shape the site cannot read (no HTTP error to see)", async () => {
    const { codes } = await runWith((u) => (isKeysetGamma(u) ? json([]) : undefined));
    expect(codes("gamma-market")).toContain("gamma_legacy:gamma-api.polymarket.com/markets");
    expect(codes("gamma-market").some((c) => c.startsWith("http"))).toBe(false);
    expect(codes("gamma-keyset-diff")).toEqual(
      expect.arrayContaining(["keyset_shape:markets", "keyset_shape:events"]),
    );
  });

  it("the legacy routes switching off only warns, on the side-by-side probe", async () => {
    const { byId, codes } = await runWith((u) =>
      isLegacyGamma(u) ? json({ error: "gone" }, 410) : undefined,
    );
    for (const id of GAMMA_APP_PROBES) expect([id, byId.get(id)?.status]).toEqual([id, "pass"]);
    expect(byId.get("gamma-keyset-diff")?.status).toBe("warn");
    expect(codes("gamma-keyset-diff")).toEqual(
      expect.arrayContaining([
        "http410:gamma-api.polymarket.com/markets",
        "http410:gamma-api.polymarket.com/events",
      ]),
    );
    const note = byId.get("gamma-keyset-diff")!.findings.find((f) => f.code === "info")?.message;
    expect(note).toContain("旧路由有请求没答上来");
  });

  it("market-clarifications reads the page, the volume and the id lookup", async () => {
    const { byId } = await runWith(() => undefined);
    const p = byId.get("market-clarifications");
    expect(p?.status).toBe("pass");
    const notes = p!.findings.filter((f) => f.code === "info").map((f) => f.message);
    expect(notes[0]).toContain("第一页 2 条(id 901–902,从新到旧)");
    expect(notes[0]).toContain("近 24 小时 2 条");
    expect(notes[0]).toContain("state:success 2");
    expect(notes[1]).toBe("按 id 问 gamma /markets:1 个里查到 1 个");
  });

  it("market-clarifications warns when the list is not newest first or ids do not resolve", async () => {
    const { codes } = await runWith((u) => {
      if (u.pathname === "/market-clarifications") {
        return json(
          [901, 902].map((id) => ({ id, marketId: 999, content: `Note ${id}`, state: "success" })),
        );
      }
      return undefined;
    });
    expect(codes("market-clarifications")).toEqual(
      expect.arrayContaining(["clarify_order", "clarify_lookup"]),
    );
  });

  it("positions-cheap asks by average price, low first, and notes the title fields", async () => {
    const { byId } = await runWith(() => undefined, (u) =>
      u.pathname === "/v2/positions" && u.searchParams.get("sort_by") === "AVG_PRICE"
        ? json({
            data: [
              { ...POSITION, condition_id: `0x${"c".repeat(64)}`, avg_price: 0.02, current_size: 50_000, entry_cost_usdc: 1_000, event_title: "Who wins?", group_item_title: "Long Shot" },
              { ...POSITION, avg_price: 0.6 },
            ],
            pagination: { next_cursor: "c2", has_more: true },
          })
        : undefined,
    );
    const p = byId.get("positions-cheap")!;
    expect(p.status).toBe("pass");
    const url = new URL(p.exchanges[0].rawUrl);
    expect(url.searchParams.get("sort_by")).toBe("AVG_PRICE");
    expect(url.searchParams.get("sort_direction")).toBe("ASC");
    expect(p.exchanges).toHaveLength(1); // 读到 60¢ 那一行就停,不翻页
    const notes = p.findings.filter((f) => f.code === "info").map((f) => f.message);
    expect(notes[0]).toContain("1 页 2 行");
    expect(notes[0]).toContain("均价 ≤ 5¢、成本 ≥ $500 的 1 个");
    expect(notes[0]).toContain("「Long Shot」/「Who wins?」");
  });

  it("positions-cheap warns when the order is not ascending or the title fields are gone", async () => {
    const { event_title: _e, group_item_title: _g, ...bare } = POSITION;
    const { codes } = await runWith(() => undefined, (u) =>
      u.pathname === "/v2/positions" && u.searchParams.get("sort_by") === "AVG_PRICE"
        ? json({ data: [{ ...bare, avg_price: 0.6 }, { ...bare, avg_price: 0.01 }] })
        : undefined,
    );
    expect(codes("positions-cheap")).toEqual(
      expect.arrayContaining(["titles_missing:event_title,group_item_title", "avg_sort_order"]),
    );
  });

  it("positions-snapshot reads yesterday's close once and notes the totals (W2)", async () => {
    const { byId } = await runWith(() => undefined);
    const p = byId.get("positions-snapshot")!;
    expect(p.status).toBe("pass");
    expect(p.exchanges).toHaveLength(1);
    const url = new URL(p.exchanges[0].rawUrl);
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.get("date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const note = p.findings.find((f) => f.code === "info")?.message ?? "";
    expect(note).toContain("收盘 1 个仓,市值 $6,000");
  });

  it("positions-snapshot fails when the summary or a row field is gone (W2)", async () => {
    const { codes } = await runWith(() => undefined, (u) =>
      u.pathname === "/v2/positions/snapshot"
        ? json({
            data: [{ asset: "1", condition_id: "0xc", size: 1, value: 1, outcome: "Yes", title: "T", avg_price: 0.5, cost_basis: 0.5, price: 1 }],
            pagination: { has_more: false, next_cursor: null },
          })
        : undefined,
    );
    expect(codes("positions-snapshot")).toEqual(
      expect.arrayContaining(["missing:price_source", "summary_missing"]),
    );
  });

  it("resolutions-uma reads the uma object of a new-version market", async () => {
    const { byId } = await runWith(() => undefined);
    const p = byId.get("resolutions-uma");
    expect(p?.status).toBe("pass");
    const note = p!.findings.find((f) => f.code === "info")?.message ?? "";
    expect(note).toContain("问了 1 个,1 个带 uma(state:settled 1)");
    expect(note).toContain("proposal{expires_at,log_index,price,proposed_at,proposer,transaction_hash}");
  });

  it("resolutions-uma fails when the uma object loses the fields the site reads", async () => {
    const { codes } = await runWith(() => undefined, (u) =>
      u.pathname === "/v2/resolutions"
        ? json({ data: [{ ...UMA_ROW, uma: { cycle: 1 } }] })
        : undefined,
    );
    expect(codes("resolutions-uma")).toEqual(
      expect.arrayContaining([
        "missing:uma.state,uma.proposal_count,uma.dispute_count,uma.proposal",
        "uma_unparsed",
      ]),
    );
  });

  it("fails when keyset drops ids from a multi-id lookup (a single-id probe would not see it)", async () => {
    const { byId, codes } = await runWith((u) => {
      const ids = u.searchParams.getAll("condition_ids");
      if (u.pathname === "/markets/keyset" && ids.length > 1) {
        return json({ markets: [OPEN_MARKETS[ids[0]]] });
      }
      return undefined;
    });
    expect(byId.get("gamma-market")?.status).toBe("pass");
    expect(byId.get("gamma-keyset-diff")?.status).toBe("fail");
    expect(codes("gamma-keyset-diff")).toContain("keyset_diff:open_missing");
  });

  it("names the fields that differ between the two routes", async () => {
    const { byId, codes } = await runWith((u) => {
      const ids = u.searchParams.getAll("condition_ids");
      if (u.pathname === "/markets/keyset" && ids.length > 1) {
        return json({
          markets: ids.map((id) => (id === CID ? { ...OPEN_MARKETS[id], question: "Will it pour?" } : OPEN_MARKETS[id])),
        });
      }
      if (u.pathname === "/events/keyset" && u.searchParams.getAll("slug").length > 1) {
        return json({
          events: u.searchParams.getAll("slug").map((slug) => ({
            id: "77",
            slug,
            tags: [{ label: "Sports" }, { label: "Soccer" }],
            markets: [{ conditionId: CID }],
          })),
        });
      }
      return undefined;
    });
    expect(byId.get("gamma-keyset-diff")?.status).toBe("warn");
    expect(codes("gamma-keyset-diff")).toEqual(
      expect.arrayContaining(["keyset_diff:open_fields:question"]),
    );
    expect(codes("gamma-keyset-diff").some((c) => c.startsWith("keyset_diff:events_fields:"))).toBe(true);
  });
});

describe("side-by-side comparison helpers", () => {
  it("does not count spelling differences the site's parsers read the same", () => {
    expect(
      diffFields(
        {
          outcomes: '["Yes", "No"]',
          endDate: "2026-11-04T05:00:00Z",
          closedTime: "2026-11-04 05:00:00+00",
          feeSchedule: { rate: 0.07, exponent: 1 },
          negRisk: null,
        },
        {
          outcomes: ["Yes", "No"],
          endDate: "2026-11-04T05:00:00.000Z",
          closedTime: "2026-11-04T05:00:00Z",
          feeSchedule: { exponent: 1, rate: 0.07 },
        },
        ["outcomes", "endDate", "closedTime", "feeSchedule", "negRisk"],
      ),
    ).toEqual([]);
  });

  it("counts what the parsers would read differently", () => {
    expect(diffFields({ negRisk: false }, { negRisk: "false" }, ["negRisk"])).toEqual(["negRisk"]);
    expect(diffFields({ outcomes: '["Yes","No"]' }, { outcomes: '["No","Yes"]' }, ["outcomes"])).toEqual([
      "outcomes",
    ]);
    expect(diffFields({ endDate: "2026-11-04T05:00:00Z" }, { endDate: "2026-11-04T05:15:00Z" }, ["endDate"])).toEqual([
      "endDate",
    ]);
    expect(canonicalField("slug", "abc")).toBe('"abc"');
  });

  it("compares events by tag order, nested markets and the fields up/down discovery reads", () => {
    const ev = (over: Record<string, unknown> = {}) => ({
      id: "1",
      slug: "e",
      tags: [{ label: "Crypto" }, { label: "Bitcoin" }],
      markets: [{ conditionId: "0xa", eventStartTime: "2026-11-04T04:45:00Z", endDate: "2026-11-04T05:00:00Z" }],
      ...over,
    });
    expect(diffEvents(ev(), ev())).toEqual([]);
    expect(diffEvents(ev(), ev({ tags: [{ label: "Bitcoin" }, { label: "Crypto" }] }))).toEqual(["tags"]);
    expect(
      diffEvents(
        ev(),
        ev({ markets: [{ conditionId: "0xa", eventStartTime: "2026-11-04T04:50:00Z", endDate: "2026-11-04T05:00:00Z" }] }),
      ),
    ).toEqual(["markets.eventStartTime"]);
    expect(diffEvents(ev(), ev({ markets: [] }))).toEqual(["markets"]);
  });

  it("picks a few distinct usable markets for the multi-id lookup, the fixture first", () => {
    const t = (cid: string, over: Partial<Trade> = {}): Trade => ({
      proxyWallet: WALLET,
      side: "BUY",
      asset: "1",
      conditionId: cid,
      size: 1,
      price: 0.5,
      timestamp: NOW,
      title: "m",
      slug: "m",
      eventSlug: "e",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: "0x1",
      ...over,
    });
    const A = `0x${"1".repeat(64)}`;
    const B = `0x${"B".repeat(64)}`;
    expect(
      pickOpenCids([t(A), t(B), t(CID), t(COMBO, { outcomeIndex: 999, slug: "" }), t(A)], CID, 3),
    ).toEqual([CID, A, B.toLowerCase()]);
  });
});

describe("the WebSocket probe", () => {
  // 只跑「找涨跌 token」和 WS 两个探针:前者给后者夹具。
  const wsOnly = PROBES.filter((p) => p.id === "gamma-updown" || p.id === "clob-ws");
  const socket =
    (behave: (ws: WsLike) => void): WsFactory =>
    () => {
      const ws: WsLike = {
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        send() {},
        close() {},
      };
      setTimeout(() => behave(ws));
      return ws;
    };
  const runWs = (wsFactory: WsFactory) =>
    runCanary({ fetch: fakeFetch, wsFactory, gapMs: 0, wsTimeoutMs: 50, probes: wsOnly }).then(
      (run) => run.probes.find((p) => p.id === "clob-ws")!,
    );

  it("reports a socket error once", async () => {
    const p = await runWs(deadSocket);
    expect(p.status).toBe("fail");
    expect(p.findings.map((f) => f.code)).toEqual(["ws_error"]);
  });

  it("fails a socket that closes before the snapshot, with its close code", async () => {
    const p = await runWs(socket((ws) => ws.onclose?.({ code: 1006 })));
    expect(p.findings.map((f) => [f.severity, f.code])).toEqual([["fail", "ws_closed"]]);
    expect(p.findings[0].message).toContain("1006");
  });

  it("only warns when the socket stays silent (the site retries on its own)", async () => {
    const p = await runWs(socket((ws) => ws.onopen?.({})));
    expect(p.findings.map((f) => [f.severity, f.code])).toEqual([["warn", "ws_no_book"]]);
  });

  it("fails a snapshot without bid and ask arrays", async () => {
    const p = await runWs(
      socket((ws) => {
        ws.onopen?.({});
        ws.onmessage?.({ data: JSON.stringify({ event_type: "book", asset_id: "901" }) });
      }),
    );
    expect(p.findings.map((f) => f.code)).toEqual(["ws_book_shape"]);
  });
});

describe("clob-book(纸面跟单读卖盘,合单推送的现价段读两边)", () => {
  // 「找涨跌 token」给盘口探针夹具。
  const bookOnly = PROBES.filter((p) => p.id === "gamma-updown" || p.id === "clob-book");
  const runBook = (book: unknown) =>
    runCanary({
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.host === "clob.polymarket.com" && url.pathname === "/book") return json(book);
        return fakeFetch(input, init);
      }) as typeof fetch,
      gapMs: 0,
      probes: bookOnly,
    }).then((run) => run.probes.find((p) => p.id === "clob-book")!);
  const level = (price: string, size = "10") => ({ price, size });

  it("两边都有:通过,写出原始顺序和两边的最优价", async () => {
    const p = await runBook({
      bids: [level("0.01"), level("0.48"), level("0.5")],
      asks: [level("0.99"), level("0.53"), level("0.52")],
    });
    expect(p.status).toBe("pass");
    const notes = p.findings.map((f) => f.message).join("\n");
    expect(notes).toContain("原始顺序:买盘由低到高(0.01、0.48…),卖盘由高到低(0.99、0.53…)");
    expect(notes).toContain("两边:买盘 3 档、买一 0.5,卖盘 3 档、卖一 0.52");
  });

  it("一边是空的(快到点、结果已经定了的涨跌盘):照样通过,只记一条说明,不让每天的金丝雀为这个开 issue", async () => {
    const p = await runBook({ bids: [], asks: [level("0.999"), level("0.99"), level("0.001")] });
    expect(p.findings.filter((f) => f.severity !== "info")).toEqual([]);
    expect(p.status).toBe("pass");
    expect(p.findings.map((f) => f.message).join("\n")).toContain("买盘 0 档");
  });

  it("买一不低于卖一:提醒(两边可能换了位置)", async () => {
    const p = await runBook({ bids: [level("0.6")], asks: [level("0.55")] });
    expect(p.findings.filter((f) => f.severity !== "info").map((f) => [f.severity, f.code])).toEqual([
      ["warn", "book_crossed"],
    ]);
  });

  it("bids 不是数组:失败(现价段会读不出),卖盘照常读", async () => {
    const p = await runBook({ bids: "none", asks: [level("0.52")] });
    expect(p.status).toBe("fail");
    expect(p.findings.filter((f) => f.severity === "fail").map((f) => f.code)).toEqual(["book_sides_shape"]);
  });
});

describe("clob-rewards(流动性奖励列表,Z3)", () => {
  const only = PROBES.filter((p) => p.id === "clob-rewards");
  const runRewards = (body: unknown) =>
    runCanary({
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.host === "clob.polymarket.com" && url.pathname === "/rewards/markets/multi") return json(body);
        return fakeFetch(input, init);
      }) as typeof fetch,
      gapMs: 0,
      probes: only,
    }).then((run) => run.probes.find((p) => p.id === "clob-rewards")!);
  const nonInfo = (p: { findings: { severity: string; code: string }[] }) =>
    p.findings.filter((f) => f.severity !== "info").map((f) => [f.severity, f.code]);

  it("reads the first page sorted by rate (50 rows asked) and notes the top market", async () => {
    const asked: string[] = [];
    const run = await runCanary({
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (href.includes("/rewards/")) asked.push(href);
        return fakeFetch(input, init);
      }) as typeof fetch,
      gapMs: 0,
      probes: only,
    });
    const p = run.probes[0];
    expect(p.status).toBe("pass");
    expect(asked).toEqual([
      "https://clob.polymarket.com/rewards/markets/multi?page_size=50&order_by=rate_per_day&position=DESC",
    ]);
    expect(p.findings.map((f) => f.message).join("\n")).toContain("最高 $4114/天(最大价差 4.5¢,最小 20 份)");
  });

  it("warns when the page is not sorted by rate, or a full page has no cursor", async () => {
    const unsorted = await runRewards({ data: [rewardRow(1, 5), rewardRow(2, 50)], next_cursor: "Mg==" });
    expect(nonInfo(unsorted)).toEqual([["warn", "rewards_order"]]);
    const full = Array.from({ length: 50 }, (_, i) => rewardRow(i + 1, 500 - i));
    const noCursor = await runRewards({ data: full, next_cursor: "LTE=" });
    expect(nonInfo(noCursor)).toEqual([["warn", "rewards_cursor"]]);
  });

  it("fails when a field the loop reads is gone, or every row stops parsing", async () => {
    const { rewards_max_spread: _gone, ...noSpread } = rewardRow(1, 100);
    const missing = await runRewards({ data: [noSpread], next_cursor: "MQ==" });
    expect(missing.status).toBe("fail");
    expect(nonInfo(missing)).toContainEqual(["fail", "missing:rewards_max_spread"]);
    expect(nonInfo(missing)).toContainEqual(["fail", "parse_drop"]);
  });
});

describe("Kalshi(跨平台价差:连不连得上、字段、按票号一批读;PR 上真跑一轮循环)", () => {
  const kalshiOnly = PROBES.filter((p) => p.group === "kalshi");
  const infos = (p: { findings: { severity: string; message: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity === "info").map((f) => f.message);

  it("reads status, the first pages of open events, one event's markets and a batch by ticker; the PR-only probes stay out", async () => {
    const run = await runCanary({ fetch: fakeFetch, probes: kalshiOnly, gapMs: 0, env: {} });
    const byId = new Map(run.probes.map((p) => [p.id, p]));
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([
      ["kalshi-status", "pass"],
      ["kalshi-alt-host", "pass"],
      ["kalshi-events", "pass"],
      ["kalshi-markets", "pass"],
      ["kalshi-batch", "pass"],
    ]);
    expect(infos(byId.get("kalshi-status"))).toEqual(["exchange_active true,trading_active true"]);
    const events = infos(byId.get("kalshi-events"));
    expect(events[0]).toBe("响应头:没有限额、缓存相关的头");
    expect(events[1]).toContain("开着的事件 3 个(2 页");
    expect(events[1]).toContain("翻到了头");
    expect(infos(byId.get("kalshi-markets"))[0]).toContain("价格是美元字符串,张数是定点字符串");
    expect(infos(byId.get("kalshi-batch"))[0]).toMatch(
      /^问了 KXTOP-7,KXTOP-12,KXRAINNYC-26NOV;回了 3 个所问的\(\d+ KB\),3 个带着市场,共 3 个$/,
    );
  });

  it("fails the batch when none of the asked events come back, warns when they carry no markets", async () => {
    const batch = (rows: (e: (typeof KALSHI_EVENTS)[number]) => object | null) =>
      (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.host === "external-api.kalshi.com" && url.searchParams.get("tickers")) {
          return json({ events: KALSHI_EVENTS.map(rows).filter((r) => r != null), cursor: "" });
        }
        return fakeFetch(input, init);
      }) as typeof fetch;
    const probes = kalshiOnly.filter((p) => p.id === "kalshi-events" || p.id === "kalshi-batch");
    const none = await runCanary({ fetch: batch(() => null), probes, gapMs: 0, env: {} });
    const empty = none.probes.find((p) => p.id === "kalshi-batch")!;
    const codes = (p: { findings: { severity: string; code: string }[] }) =>
      p.findings.filter((f) => f.severity !== "info").map((f) => f.code);
    expect([empty.status, codes(empty)]).toEqual(["fail", ["kalshi_batch_empty"]]);
    const bare = await runCanary({ fetch: batch((e) => e), probes, gapMs: 0, env: {} });
    const flat = bare.probes.find((p) => p.id === "kalshi-batch")!;
    expect([flat.status, codes(flat)]).toEqual(["warn", ["kalshi_batch_no_nested"]]);
  });

  it("with CANARY_KALSHI_PASS=1 opens the link back to Kalshi and runs the real loop end to end", async () => {
    const run = await runCanary({
      fetch: fakeFetch,
      probes: kalshiOnly,
      gapMs: 0,
      env: { [KALSHI_PASS_ENV]: "1" },
    });
    const byId = new Map(run.probes.map((p) => [p.id, p]));
    expect(run.probes.map((p) => [p.id, p.status]).slice(5)).toEqual([
      ["kalshi-link", "pass"],
      ["kalshi-sweep", "pass"],
    ]);
    expect(infos(byId.get("kalshi-link"))[0]).toMatch(/^https:\/\/kalshi\.com\/markets\/kxtop → 200,/);
    const sweep = infos(byId.get("kalshi-sweep"));
    expect(sweep[0]).toMatch(/^行情快照:\d+ 页,\d+ 个市场/);
    // 一轮就够:目录两页翻完,「Top event 7 / 12」两对各配上一个市场,读到报价。
    expect(sweep[1]).toMatch(/^第 1 轮:\[kalshi\] catalog 3 events \(\+2 pages\) · pairs 2\/\d+ events, quoted 2, 2 outcomes/);
    expect(sweep.some((l) => l.startsWith("第 2 轮"))).toBe(false);
    // 快照里 Top market 是 54¢/56¢,Kalshi 53¢/55¢:差 1 个百分点。
    expect(sweep[2]).toContain("2 个事件、2 对结果");
    expect(sweep[2]).toContain("两边都有买一卖一的 2 对:价差绝对值中位 1.0 个百分点,≤5 个百分点 2(100%)");
    expect(sweep.filter((l) => l.startsWith("样本:「Top event"))).toHaveLength(2);
    expect(sweep.filter((l) => l.startsWith("差得多:"))).toHaveLength(2);
  });

  it("fails status and events when Kalshi refuses, and skips what needs their fixtures", async () => {
    const refused = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host.endsWith("kalshi.com")) return json({ error: "forbidden" }, 403);
      return fakeFetch(input, init);
    }) as typeof fetch;
    const run = await runCanary({ fetch: refused, probes: kalshiOnly, gapMs: 0, env: {} });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([
      ["kalshi-status", "fail"],
      // 旧主机只是看看:答不上来是提醒
      ["kalshi-alt-host", "warn"],
      ["kalshi-events", "fail"],
      ["kalshi-markets", "skip"],
      ["kalshi-batch", "skip"],
    ]);
  });

  it("fails the markets probe when no price field is in either spelling", async () => {
    const noPrice = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host === "external-api.kalshi.com" && url.pathname.endsWith("/markets")) {
        const { yes_bid_dollars: _a, yes_ask_dollars: _b, last_price_dollars: _c, ...rest } =
          kalshiMarket("KXTOP-7");
        return json({ markets: [rest], cursor: "" });
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
    const run = await runCanary({ fetch: noPrice, probes: kalshiOnly.slice(0, 4), gapMs: 0, env: {} });
    const markets = run.probes.find((p) => p.id === "kalshi-markets")!;
    expect(markets.status).toBe("fail");
    expect(markets.findings.map((f) => f.code)).toContain("kalshi_price_fields");
  });
});

describe("pickMarketFixture", () => {
  const t = (over: Partial<Trade>): Trade => ({
    proxyWallet: WALLET,
    side: "BUY",
    asset: "111",
    conditionId: CID,
    size: 10_000,
    price: 0.6,
    timestamp: NOW - 1_200,
    title: "m",
    slug: "m",
    eventSlug: "e",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: "0x1",
    ...over,
  });

  it("prefers the newest buy that is at least 15 minutes old", () => {
    const fx = pickMarketFixture(
      [
        t({ timestamp: NOW - 60, transactionHash: "0xfresh" }),
        t({ side: "SELL", transactionHash: "0xsell" }),
        t({ transactionHash: "0xold" }),
      ],
      NOW,
    );
    expect(fx?.market.txHash).toBe("0xold");
    expect(fx?.wallet).toBe(WALLET);
  });

  it("falls back to the newest buy, and skips rows it cannot use", () => {
    const fx = pickMarketFixture(
      [
        t({ timestamp: NOW - 30, slug: "", transactionHash: "0xnoslug" }),
        t({ timestamp: NOW - 60, transactionHash: "0xfresh" }),
      ],
      NOW,
    );
    expect(fx?.market.txHash).toBe("0xfresh");
    expect(pickMarketFixture([t({ conditionId: "0x03" })], NOW)).toBeNull();
  });
});

describe("topListFindings(全市场快照读的那份列表)", () => {
  const read = (over: Partial<TopMarketsRead> = {}, rows = TOP_LIST): TopMarketsRead => ({
    rows: rows.map((r) => parseSnapshotRow(r)!),
    pages: 2,
    raw: rows.length,
    unreadable: 0,
    closed: 0,
    duplicates: 0,
    complete: true,
    error: null,
    ...over,
  });
  const codes = (r: TopMarketsRead) =>
    topListFindings(r)
      .filter((f) => f.severity !== "info")
      .map((f) => `${f.severity}:${f.code}`);

  it("形状对的时候只有一条说明", () => {
    const f = topListFindings(read());
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("info");
    expect(f[0].message).toContain("前 150 个开着的市场(2 页)");
    expect(f[0].message).toContain("24h 成交第 1 名 $2,000,000");
    expect(f[0].message).toContain("15 个开了持仓奖励");
  });

  it("没读完、回了已关闭的市场、游标没生效、顺序不对:都是失败", () => {
    expect(codes(read({ error: "gamma /markets/keyset page 2: HTTP 502", complete: false }))).toEqual([
      "fail:top_list_error",
    ]);
    expect(codes(read({ closed: 12 }))).toEqual(["fail:top_list_closed"]);
    expect(codes(read({ duplicates: 40 }))).toEqual(["fail:top_list_cursor"]);
    // 零星几个重复(两页之间成交额在变)不算。
    expect(codes(read({ duplicates: 3 }))).toEqual([]);
    const shuffled = TOP_LIST.map((r, i) => ({ ...r, volume24hr: i % 2 === 0 ? 1_000 : 900_000 }));
    expect(codes(read({}, shuffled))).toEqual(["fail:top_list_order"]);
  });

  it("必读的字段大面积读不出是失败,锦上添花的字段只提醒", () => {
    const noPrice = TOP_LIST.map((r) => ({ ...r, outcomePrices: undefined, lastTradePrice: undefined }));
    expect(codes(read({}, noPrice))).toEqual(["fail:top_list_field:price"]);
    const noVolume = TOP_LIST.map((r) => ({ ...r, volumeNum: undefined }));
    expect(codes(read({}, noVolume))).toEqual(["fail:top_list_field:vol_total"]);
    const thin = TOP_LIST.map((r) => ({
      ...r,
      liquidityNum: undefined,
      umaResolutionStatuses: undefined,
      feeSchedule: undefined,
      events: [{ slug: (r.events as { slug: string }[])[0].slug }],
    }));
    expect(codes(read({}, thin))).toEqual([
      "warn:top_list_field:liq",
      "warn:top_list_field:event_oi",
      "warn:top_list_field:uma",
      "warn:top_list_fees",
    ]);
    expect(codes(read({ unreadable: 2 }))).toEqual(["warn:top_list_unreadable"]);
    // 持仓奖励的标记大面积没有:/yield 的持仓奖励表会是空的,提醒。
    const noReward = TOP_LIST.map((r) => ({ ...r, holdingRewardsEnabled: undefined }));
    expect(codes(read({}, noReward))).toEqual(["warn:top_list_field:holding_rewards"]);
  });

  it("一行都没有:只报没读完(空列表的说法由请求层和 expectRows 给)", () => {
    expect(
      topListFindings(read({ error: "the list came back empty", complete: false }, [])),
    ).toEqual([
      { severity: "fail", code: "top_list_error", message: "没读完:the list came back empty" },
    ]);
  });
});

describe("prices-history-1m(可跟性报告要的一分钟价格,只在 PR 上跑)", () => {
  const minuteOnly = PROBES.filter((p) => p.id === "prices-history-1m");
  const infos = (p: { findings: { severity: string; message: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity === "info").map((f) => f.message);

  it("挑全市场快照里一个月以前成交最多的市场;没有 token 的、短窗口的不挑", () => {
    const row = (i: number, total: number, month: number, over: Row = {}) =>
      parseSnapshotRow({
        ...topRow(i),
        volumeNum: total,
        volume1mo: month,
        clobTokenIds: `["${100 + i}","${200 + i}"]`,
        ...over,
      })!;
    const rows = [
      row(0, 5_000_000, 4_900_000), // 一个月以前只有 10 万
      row(1, 3_000_000, 500_000), // 250 万:挑它
      row(2, 9_000_000, 100_000, { clobTokenIds: "[]" }), // 认不出 token
      row(3, 2_000_000, 1_000_000),
    ];
    expect(pickOldMarket(rows)?.token0).toBe("101");
    expect(pickOldMarket([])).toBeNull();
  });

  it("每档的判定和能回看到几天前:碰到第一档比一分钟粗就停,那时没成交的档跳过", () => {
    const m = (points: number, step: number | null) => ({ points, medianStepSec: step });
    expect(minuteAgeVerdict(m(60, 60), { points: 6 })).toBe("minute");
    expect(minuteAgeVerdict(m(30, 90), { points: 6 })).toBe("minute");
    expect(minuteAgeVerdict(m(29, 60), { points: 6 })).toBe("coarse");
    expect(minuteAgeVerdict(m(40, 91), { points: 6 })).toBe("coarse");
    expect(minuteAgeVerdict(m(6, 600), { points: 6 })).toBe("coarse");
    expect(minuteAgeVerdict(m(0, null), { points: 2 })).toBe("idle");
    const v = (days: number, verdict: "minute" | "coarse" | "idle") => ({ days, verdict });
    expect(minuteReachDays([v(0, "minute"), v(1, "minute"), v(3, "idle"), v(7, "minute"), v(14, "coarse"), v(30, "minute")])).toBe(7);
    expect(minuteReachDays([v(0, "minute"), v(1, "coarse")])).toBe(0);
    expect(minuteReachDays([v(0, "coarse"), v(1, "minute")])).toBeNull();
    expect(minuteReachDays([v(0, "idle"), v(1, "idle")])).toBeNull();
  });

  it("不设 CANARY_PRICE_1M_PASS 不跑;设了按 1 分钟、10 分钟网格各问一次,报出能回看到几天前", async () => {
    const off = await runCanary({ fetch: fakeFetch, probes: minuteOnly, gapMs: 0, env: {} });
    expect(off.probes).toEqual([]);

    // 假上游(v2 /v2/prices-history):一分钟的数据留 8 天,更早只给稀疏的 10 分钟一行;十分钟的留
    // 70 天(再早那时还没开);末尾补一行 resolution_seconds = 0 的现价点(窗口之外,不算)。
    const asked: URLSearchParams[] = [];
    const minuteFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host !== "data-api.polymarket.com" || url.pathname !== "/v2/prices-history") {
        return fakeFetch(input, init);
      }
      asked.push(url.searchParams);
      const start = Number(url.searchParams.get("start"));
      const end = Number(url.searchParams.get("end"));
      const bucket = Number(url.searchParams.get("bucket_seconds"));
      const age = NOW - end;
      const step = bucket === 60 && age <= 8 * 86_400 ? 60 : 600;
      const rows: { timestamp: number; price: number; resolution_seconds: number }[] = [];
      if (age <= 70 * 86_400) {
        for (let t = start; t <= end; t += step) {
          rows.push({ timestamp: t, price: 0.5, resolution_seconds: step });
        }
      }
      rows.push({ timestamp: NOW, price: 0.55, resolution_seconds: 0 });
      return json({ data: rows, pagination: { has_more: false, limit: 10_000, next_cursor: null } });
    }) as typeof fetch;
    const run = await runCanary({
      fetch: minuteFetch,
      probes: minuteOnly,
      gapMs: 0,
      env: { [PRICE_1M_PASS_ENV]: "1" },
    });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([["prices-history-1m", "pass"]]);
    // 每档两次:1 分钟网格和 10 分钟网格,窗口一小时。
    expect(asked).toHaveLength(MINUTE_PROBE_AGES_DAYS.length * 2);
    expect(asked.map((q) => q.get("bucket_seconds"))).toEqual(MINUTE_PROBE_AGES_DAYS.flatMap(() => ["60", "600"]));
    expect(asked.every((q) => Number(q.get("end")) - Number(q.get("start")) === 3_600)).toBe(true);
    const lines = infos(run.probes[0]);
    expect(lines[0]).toMatch(/^市场:「Top market 0\?」/);
    expect(lines[1]).toMatch(/^近 1 小时\(.+ 起\):一分钟档 61 个点,间隔中位数 60 秒;十分钟档 7 个点 → 一分钟粒度$/);
    expect(lines[4]).toMatch(/^7 天前.*→ 一分钟粒度$/);
    expect(lines[5]).toMatch(/^14 天前.*一分钟档 7 个点,间隔中位数 600 秒;十分钟档 7 个点 → 比一分钟粗$/);
    expect(lines[8]).toMatch(/^90 天前.*一分钟档 0 个点;十分钟档 0 个点 → 那时没成交,不算$/);
    expect(lines[9]).toBe("一分钟粒度能回看到 7 天前(往回看的档:0、1、3、7、14、30、60、90 天)");
  });

  it("近 1 小时就不是一分钟:提醒,报告只用现有的三列", async () => {
    const coarse = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host !== "data-api.polymarket.com" || url.pathname !== "/v2/prices-history") {
        return fakeFetch(input, init);
      }
      const start = Number(url.searchParams.get("start"));
      const end = Number(url.searchParams.get("end"));
      const rows: { timestamp: number; price: number; resolution_seconds: number }[] = [];
      for (let t = start; t <= end; t += 600) rows.push({ timestamp: t, price: 0.5, resolution_seconds: 600 });
      return json({ data: rows, pagination: { has_more: false, limit: 10_000, next_cursor: null } });
    }) as typeof fetch;
    const run = await runCanary({
      fetch: coarse,
      probes: minuteOnly,
      gapMs: 0,
      env: { [PRICE_1M_PASS_ENV]: "1" },
    });
    expect(run.probes[0].status).toBe("warn");
    expect(run.probes[0].findings.filter((f) => f.severity === "warn").map((f) => f.code)).toEqual([
      "minute_history_unavailable",
    ]);
  });
});

describe("prices-history-1m-retention(每天验一分钟价格的保留期,W13)", () => {
  const only = PROBES.filter((p) => p.id === "prices-history-1m-retention");
  /** 假的 v2 价格历史:一分钟数据留 keepDays 天,更早按 10 分钟给;idle 时那一小时一点都没有。 */
  const v2 = (keepDays: number, idle = false, asked: URLSearchParams[] = []) =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host !== "data-api.polymarket.com" || url.pathname !== "/v2/prices-history") {
        return fakeFetch(input, init);
      }
      asked.push(url.searchParams);
      const start = Number(url.searchParams.get("start"));
      const end = Number(url.searchParams.get("end"));
      const bucket = Number(url.searchParams.get("bucket_seconds"));
      const step = bucket === 60 && NOW - end <= keepDays * 86_400 ? 60 : 600;
      const rows: { timestamp: number; price: number; resolution_seconds: number }[] = [];
      if (!idle) for (let t = start; t <= end; t += step) rows.push({ timestamp: t, price: 0.5, resolution_seconds: step });
      return json({ data: rows, pagination: { has_more: false, limit: 10_000, next_cursor: null } });
    }) as typeof fetch;

  it("每天都跑:按 1 分钟、10 分钟网格各问一次 6.75 天前那一小时,还是一分钟粒度就过", async () => {
    expect(only).toHaveLength(1);
    expect(only[0].optIn).toBeUndefined();
    const asked: URLSearchParams[] = [];
    const run = await runCanary({ fetch: v2(7, false, asked), probes: only, gapMs: 0, env: {} });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([["prices-history-1m-retention", "pass"]]);
    expect(asked.map((q) => q.get("bucket_seconds"))).toEqual(["60", "600"]);
    const end = Number(asked[0].get("end"));
    expect(Math.abs(end - (NOW - MINUTE_RETENTION_PROBE_DAYS * 86_400))).toBeLessThanOrEqual(5);
    expect(Number(asked[0].get("start"))).toBe(end - 3_600);
    const info = run.probes[0].findings.filter((f) => f.severity === "info").map((f) => f.message);
    expect(info[0]).toMatch(/6\.75 天前.*一分钟档 61 个点,间隔中位数 60 秒;十分钟档 7 个点 → 一分钟粒度$/);
  });

  it("6.75 天前已经比一分钟粗:提醒保留期短了", async () => {
    const run = await runCanary({ fetch: v2(5), probes: only, gapMs: 0, env: {} });
    expect(run.probes[0].status).toBe("warn");
    expect(run.probes[0].findings.filter((f) => f.severity === "warn").map((f) => f.code)).toEqual([
      "minute_retention_short",
    ]);
  });

  it("那一小时两档都没点(市场那时没成交):不算,不提醒", async () => {
    const run = await runCanary({ fetch: v2(7, true), probes: only, gapMs: 0, env: {} });
    expect(run.probes[0].status).toBe("pass");
    expect(run.probes[0].findings.some((f) => /那时没成交,不算$/.test(f.message))).toBe(true);
  });
});

describe("data-wallet-trades-reread(合单的点名补读按钱包读成交,只在 PR 上跑)", () => {
  const rereadOnly = PROBES.filter((p) => p.id === "data-wallet-trades-reread");
  const infos = (p: { findings: { severity: string; message: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity === "info").map((f) => f.message);
  const codes = (p: { findings: { severity: string; code: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity !== "info").map((f) => `${f.severity}:${f.code}`);
  // 成交流里那一笔(0xfeed,NOW - 1200)之外,这个钱包在同一个市场还有一笔小的吃单、两笔挂单。
  const mine = [
    { ...tradeRow({}), taker: true },
    { ...tradeRow({ size: 100, timestamp: NOW - 1_100, transaction_hash: "0xsmall" }), taker: true },
    { ...tradeRow({ size: 1_000, timestamp: NOW - 1_150, transaction_hash: "0xmk1" }), taker: false },
    { ...tradeRow({ size: 2_000, timestamp: NOW - 1_400, transaction_hash: "0xmk2" }), taker: false },
  ];
  // 市场的成交流(只有吃单):两笔挂单成交对面的吃方。0xmk1 同一代币,0xmk2 对立代币(铸造)。
  const OTHER = `0x${"c".repeat(40)}`;
  const counterparties = (makerSide: "wallet" | "taker") => [
    tradeRow({ proxy_wallet: OTHER, side: makerSide === "wallet" ? "SELL" : "BUY", size: 1_000, timestamp: NOW - 1_150, transaction_hash: "0xmk1" }),
    tradeRow({ proxy_wallet: OTHER, token_id: "222", outcome: "No", outcome_index: 1, size: 2_000, timestamp: NOW - 1_400, transaction_hash: "0xmk2" }),
    tradeRow({ proxy_wallet: OTHER, timestamp: NOW - 1_500, transaction_hash: "0xelse" }),
  ];
  /**
   * 按钱包读的假上游;`honour` 关掉某一项就当上游不认那个参数。按市场读(带 condition、不带 user)
   * 给挂单成交对面的吃方:makerSide 是 taker 时,同一代币那一笔吃方和挂单行同向(挂单行写的是吃方的
   * 方向)。
   */
  function walletFetch(
    honour: { window?: boolean; takerOnly?: boolean } = {},
    makerSide: "wallet" | "taker" = "wallet",
  ): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const q = url.searchParams;
      if (url.host === "data-api.polymarket.com" && url.pathname === "/v2/trades" && q.get("condition") && !q.get("user")) {
        return json(page(counterparties(makerSide).filter((r) => r.condition_id === q.get("condition"))));
      }
      if (url.host !== "data-api.polymarket.com" || url.pathname !== "/v2/trades" || !q.get("user")) {
        return fakeFetch(input, init);
      }
      const start = Number(q.get("start"));
      const end = Number(q.get("end"));
      const rows = mine.filter(
        (r) =>
          r.proxy_wallet === q.get("user") &&
          (honour.window === false || (r.timestamp >= start && r.timestamp <= end)) &&
          (honour.takerOnly === false || q.get("taker_only") === "false" || r.taker) &&
          (!q.get("condition") || r.condition_id === q.get("condition")) &&
          (!q.get("side") || r.side === q.get("side")),
      );
      return json(page(rows.map(({ taker: _taker, ...r }) => r)));
    }) as typeof fetch;
  }

  it("makerOnlyRows:连挂单那份多出来的行;被截断时只比两份都读全的那一段", () => {
    const t = (ts: number, tx: string): Trade => ({
      proxyWallet: WALLET,
      side: "BUY",
      asset: "111",
      conditionId: CID,
      size: 10,
      price: 0.5,
      timestamp: ts,
      title: "t",
      slug: "s",
      eventSlug: "e",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: tx,
    });
    const all = [t(100, "a"), t(90, "m1"), t(80, "b"), t(70, "m2")];
    const taker = [t(100, "a"), t(80, "b")];
    expect(makerOnlyRows({ rows: all, truncated: false }, { rows: taker, truncated: false }).map((r) => r.transactionHash)).toEqual(["m1", "m2"]);
    // 只要吃单的那份读到 80 秒就截断了:70 秒那行比不了,80 秒那一秒也不算。
    expect(makerOnlyRows({ rows: all, truncated: false }, { rows: taker, truncated: true }).map((r) => r.transactionHash)).toEqual(["m1"]);
    expect(makerOnlyRows({ rows: all.slice(0, 2), truncated: true }, { rows: taker, truncated: false })).toEqual([]);
  });

  it("makerSideAgreement:同一代币和吃方反向、对立代币同向才对;一笔交易里吃方不止一行的不比", () => {
    const t = (over: Partial<Trade>): Trade => ({
      proxyWallet: WALLET,
      side: "BUY",
      asset: "111",
      conditionId: CID,
      size: 10,
      price: 0.5,
      timestamp: 100,
      title: "t",
      slug: "s",
      eventSlug: "e",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: "0xa",
      ...over,
    });
    const other = `0x${"c".repeat(40)}`;
    const maker = [
      t({ transactionHash: "0xa" }),
      t({ transactionHash: "0xb" }),
      t({ transactionHash: "0xc" }),
      t({ transactionHash: "0xd" }),
      t({ transactionHash: "0xe" }),
    ];
    const takers = [
      // 同一代币、吃方卖:对。
      t({ proxyWallet: other, side: "SELL", transactionHash: "0xA" }),
      // 对立代币、吃方也买(铸造):对。
      t({ proxyWallet: other, asset: "222", transactionHash: "0xb" }),
      // 同一代币、吃方也买:对不上。
      t({ proxyWallet: other, transactionHash: "0xc" }),
      // 吃方两行:不比。
      t({ proxyWallet: other, side: "SELL", transactionHash: "0xd" }),
      t({ proxyWallet: `0x${"d".repeat(40)}`, side: "SELL", transactionHash: "0xd" }),
      // 吃方是这个钱包自己:不比。
      t({ side: "SELL", transactionHash: "0xe" }),
    ];
    expect(makerSideAgreement(maker, takers)).toEqual({ matched: 3, agree: 2, disagree: 1 });
    expect(makerSideAgreement(maker, [])).toEqual({ matched: 0, agree: 0, disagree: 0 });
  });

  it("不设 CANARY_REREAD_PASS 不跑;上游认时间窗和挂单参数:通过,结论写明可以改默认值", async () => {
    const off = await runCanary({ fetch: walletFetch(), probes: rereadOnly, gapMs: 0, env: {} });
    expect(off.probes).toEqual([]);
    const run = await runCanary({
      fetch: walletFetch(),
      probes: rereadOnly,
      gapMs: 0,
      env: { [REREAD_PASS_ENV]: "1" },
    });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([["data-wallet-trades-reread", "pass"]]);
    const lines = infos(run.probes[0]);
    // 成交流里 15 分钟以前的只有这一个钱包。
    expect(lines[0]).toBe("钱包 0xbbbb…bbbb:前后 10 分钟读到吃单 2 行、连挂单 4 行(挂单成交 2 行,$1,800)");
    expect(lines[1]).toMatch(/^补读一次\(两个请求\)用时:中位数 \d+ 毫秒,最长 \d+ 毫秒/);
    expect(lines[2]).toBe("taker_only=false 多给了挂单成交:1 个钱包、2 行");
    expect(lines[3]).toBe(
      "挂单行的方向:和同一笔交易里吃方的行对上 2 行,都是钱包自己的方向(同一代币和吃方相反,对立代币相同)",
    );
    expect(lines[4]).toBe("结论:时间窗和挂单参数都生效,rereadOnFire 的默认值可以改成开");
  });

  it("挂单行写的是吃方的方向:提醒,默认值先不改;市场的成交流里对不上同一笔交易:不算,照常通过", async () => {
    const taker = await runCanary({
      fetch: walletFetch({}, "taker"),
      probes: rereadOnly,
      gapMs: 0,
      env: { [REREAD_PASS_ENV]: "1" },
    });
    expect(taker.probes[0].status).toBe("warn");
    expect(codes(taker.probes[0])).toEqual(["warn:reread_maker_side"]);
    expect(infos(taker.probes[0]).some((l) => l.startsWith("结论"))).toBe(false);

    // 市场的成交流交给通用的假上游(只有成交流里那一笔,不是挂单成交的交易)。
    const plain = walletFetch();
    const noMatch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/v2/trades" && url.searchParams.get("condition") && !url.searchParams.get("user")) {
        return fakeFetch(input, init);
      }
      return plain(input, init);
    }) as typeof fetch;
    const run = await runCanary({
      fetch: noMatch,
      probes: rereadOnly,
      gapMs: 0,
      env: { [REREAD_PASS_ENV]: "1" },
    });
    expect(run.probes[0].status).toBe("pass");
    expect(infos(run.probes[0])).toContain(
      "挂单行的方向:挂单成交所在的 1 个市场最新一页的成交里没有同一笔交易,这次没核对",
    );
  });

  it("上游不认时间窗:失败;不认挂单参数:提醒,默认值先不改", async () => {
    const window = await runCanary({
      fetch: walletFetch({ window: false }),
      probes: rereadOnly,
      gapMs: 0,
      env: { [REREAD_PASS_ENV]: "1" },
    });
    expect(window.probes[0].status).toBe("fail");
    expect(codes(window.probes[0])).toContain("fail:reread_window_ignored");

    const maker = await runCanary({
      fetch: walletFetch({ takerOnly: false }),
      probes: rereadOnly,
      gapMs: 0,
      env: { [REREAD_PASS_ENV]: "1" },
    });
    expect(maker.probes[0].status).toBe("warn");
    expect(codes(maker.probes[0])).toEqual(["warn:reread_no_maker_evidence"]);
    expect(infos(maker.probes[0]).join("\n")).toContain("近 24 小时、不限市场读到吃单 4 行、连挂单 4 行(多出 0 行)");
    expect(infos(maker.probes[0]).some((l) => l.startsWith("结论"))).toBe(false);
  });
});

describe("data-market-trades-counterparty(合单的对手盘按市场读挂单方,只在 PR 上跑)", () => {
  const only = PROBES.filter((p) => p.id === "data-market-trades-counterparty");
  const infos = (p: { findings: { severity: string; message: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity === "info").map((f) => f.message);
  const codes = (p: { findings: { severity: string; code: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity !== "info").map((f) => `${f.severity}:${f.code}`);
  const M1 = `0x${"c".repeat(40)}`;
  const M2 = `0x${"d".repeat(40)}`;
  // 成交流里那一笔(0xfeed,WALLET 买 10,000 份,NOW - 1200)是吃单;同一笔交易里两个挂单方卖给它。
  const takers = [
    tradeRow({ timestamp: NOW - 600, transaction_hash: "0xnew", proxy_wallet: M2 }),
    tradeRow({}),
    tradeRow({ timestamp: NOW - 1_300, transaction_hash: "0xold" }),
  ];
  const makers = [
    tradeRow({ proxy_wallet: M1, side: "SELL", size: 6_000, transaction_hash: "0xfeed" }),
    tradeRow({ proxy_wallet: M2, side: "SELL", size: 4_000, transaction_hash: "0xfeed" }),
    // 比吃方晚记一秒(同一笔交易):连挂单那份的第一行是它。
    tradeRow({ proxy_wallet: M1, side: "SELL", timestamp: NOW - 599, transaction_hash: "0xnew" }),
  ];
  type Mode = "ok" | "no_maker" | "no_wallet" | "other_tx" | "shallow";
  function marketFetch(mode: Mode = "ok"): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const q = url.searchParams;
      if (url.host !== "data-api.polymarket.com" || url.pathname !== "/v2/trades" || !q.get("condition") || q.get("user")) {
        return fakeFetch(input, init);
      }
      if (mode === "shallow") {
        // 每页都是最近的行,后面永远还有。
        return json({ data: [tradeRow({ timestamp: NOW - 60, transaction_hash: `0xs${q.get("cursor") ?? 0}` })], pagination: { next_cursor: `${Number(q.get("cursor") ?? 0) + 1}`, has_more: true } });
      }
      // 只有 CID 这个市场有行;成交流里另一个市场(CID2)那一笔读不到。
      let rows = takers.filter((r) => r.condition_id === q.get("condition"));
      if (q.get("taker_only") === "false" && mode !== "no_maker") {
        rows = [
          ...rows,
          ...makers.filter((r) => r.condition_id === q.get("condition")).map((r) =>
            mode === "no_wallet" ? { ...r, proxy_wallet: "" } : mode === "other_tx" ? { ...r, transaction_hash: `${r.transaction_hash}x` } : r,
          ),
        ].sort((a, b) => b.timestamp - a.timestamp);
      }
      return json(page(rows));
    }) as typeof fetch;
  }
  const run = (mode: Mode) =>
    runCanary({ fetch: marketFetch(mode), probes: only, gapMs: 0, env: { [COUNTERPARTY_PASS_ENV]: "1" } });

  it("counterpartyEvidence:多出来的行是挂单方;只比两份都读到的那一段;那一笔的对手按交易哈希、不含它自己", () => {
    const t = (over: Partial<Trade>): Trade => ({
      proxyWallet: WALLET,
      side: "BUY",
      asset: "111",
      conditionId: CID,
      size: 10,
      price: 0.5,
      timestamp: 100,
      title: "t",
      slug: "s",
      eventSlug: "e",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: "0xa",
      ...over,
    });
    const pick = t({});
    const all = [
      t({}),
      t({ proxyWallet: M1, side: "SELL", size: 6 }),
      t({ proxyWallet: "", side: "SELL", size: 4 }),
      t({ proxyWallet: M2, transactionHash: "0xz", timestamp: 80 }),
      // 比只要吃单那份最早的一秒还早:不比。
      t({ proxyWallet: M2, transactionHash: "0xq", timestamp: 50 }),
    ];
    const taker = [t({}), t({ transactionHash: "0xb", timestamp: 60 })];
    const ev = counterpartyEvidence(
      { rows: all, pages: 1, oldestTs: 50, truncated: false },
      { rows: taker, pages: 1, oldestTs: 60, truncated: false },
      pick,
    );
    expect(ev).toMatchObject({ makerRows: 3, makerNoWallet: 1, makerSharedTx: 2, pickReached: true });
    expect(ev.pickCounterparts.map((r) => r.size)).toEqual([6, 4]);
    // 页数用完了、还没翻到那一笔(哪一份里没有它都算):没翻到。
    expect(
      counterpartyEvidence(
        { rows: all.slice(0, 1), pages: 4, oldestTs: 120, truncated: true },
        { rows: taker, pages: 1, oldestTs: 60, truncated: false },
        t({ transactionHash: "0xgone", timestamp: 100 }),
      ).pickReached,
    ).toBe(false);
  });

  it("maskTradeRow:地址只留头尾,名字和头像换成打码", () => {
    expect(maskTradeRow({ proxy_wallet: M1, name: "Alice", pseudonym: "x", profile_image: "u", size: 5, transaction_hash: "0xfeed" })).toEqual({
      proxy_wallet: "0xcccc…cccc",
      name: "(打码)",
      pseudonym: "(打码)",
      profile_image: "(打码)",
      size: 5,
      transaction_hash: "0xfeed",
    });
  });

  it("不设 CANARY_COUNTERPARTY_PASS 不跑;三件事都成立:通过,结论写明可以做,附打码的原样一行", async () => {
    const off = await runCanary({ fetch: marketFetch(), probes: only, gapMs: 0, env: {} });
    expect(off.probes).toEqual([]);
    const r = await run("ok");
    expect(r.probes.map((p) => [p.id, p.status])).toEqual([["data-market-trades-counterparty", "pass"]]);
    const lines = infos(r.probes[0]);
    expect(lines[0]).toMatch(/^市场 0xaaaaaaaa…\(Will it rain\?\):挑的那一笔是 20 分钟前、\$6,000。/);
    expect(lines[0]).toContain("多出挂单方 3 行(3 行和吃单方同一笔交易),那一笔翻到了,同一笔交易里别的钱包 2 行");
    expect(lines.join("\n")).toContain('"proxy_wallet":"0xcccc…cccc"');
    expect(lines.join("\n")).not.toContain(M1);
    expect(lines).toContain("一、挂单方的行带钱包:3 行全都有地址");
    expect(lines[1]).toMatch(/^市场 0x22222222….*连挂单的一行没有;只要吃单的一行没有。多出挂单方 0 行\(0 行和吃单方同一笔交易\),那一笔没翻到/);
    expect(lines).toContain("二、同一个交易哈希:挂单方 3/3 行和吃单方同一笔交易;挑的 2 笔里 1 笔在同一个交易哈希下读到了对手");
    expect(lines).toContain("三、翻页深度:挑的 2 笔里 1 笔在 4 页以内翻到了");
    expect(lines[lines.length - 1]).toBe("结论:三件事都成立,P26 对手盘读数可以做");
  });

  it("不给挂单方、挂单方没地址、交易哈希对不上、翻不到:各自提醒,没有结论行", async () => {
    for (const [mode, code] of [
      ["no_maker", "warn:counterparty_no_maker_rows"],
      ["no_wallet", "warn:counterparty_maker_no_wallet"],
      ["other_tx", "warn:counterparty_tx_mismatch"],
    ] as const) {
      const r = await run(mode);
      expect(r.probes[0].status, mode).toBe("warn");
      expect(codes(r.probes[0]), mode).toEqual([code]);
      expect(infos(r.probes[0]).some((l) => l.startsWith("结论")), mode).toBe(false);
    }
    const shallow = await run("shallow");
    expect(codes(shallow.probes[0])).toContain("warn:counterparty_shallow");
    expect(infos(shallow.probes[0]).join("\n")).toContain("读了 4 页 4 行,最早 1 分钟前,页数用完了");
  });
});

describe("chain-wallet-funding (W18, only with CANARY_ENTITY_PASS)", () => {
  const entityOnly = PROBES.filter((p) => p.id === "chain-wallet-funding");
  const infos = (p: { findings: { severity: string; message: string }[] } | undefined) =>
    (p?.findings ?? []).filter((f) => f.severity === "info").map((f) => f.message);
  const HEAD = 98_000_000;
  const HEAD_TS = Math.floor(Date.now() / 1000);
  // publicnode 照块号答时刻(两秒一块),日志一律空;别的上游交给 fakeFetch。
  const chainFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.host !== "polygon-bor-rpc.publicnode.com") return fakeFetch(input, init);
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
    const ok = (result: unknown) => json({ jsonrpc: "2.0", id: 1, result });
    if (method === "eth_getBlockByNumber") {
      const tag = params[0] as string;
      const n = tag === "latest" ? HEAD : Number.parseInt(tag, 16);
      return ok({ number: `0x${n.toString(16)}`, timestamp: `0x${(HEAD_TS - (HEAD - n) * 2).toString(16)}` });
    }
    if (method === "eth_getLogs") return ok([]);
    return json({ jsonrpc: "2.0", id: 1, error: { message: "unexpected" } });
  }) as typeof fetch;

  it("不设 CANARY_ENTITY_PASS 不跑;设了报出 publicnode 往回能读几天", async () => {
    const off = await runCanary({ fetch: chainFetch, probes: entityOnly, gapMs: 0, env: {} });
    expect(off.probes).toEqual([]);
    const run = await runCanary({
      fetch: chainFetch,
      probes: entityOnly,
      gapMs: 0,
      env: { [ENTITY_PASS_ENV]: "1" },
    });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([["chain-wallet-funding", "pass"]]);
    const lines = infos(run.probes[0]);
    expect(lines).toContain("publicnode 往回读日志:1 天 能;2 天 能;3 天 能;4 天 能;5 天 能;7 天 能;10 天 能;14 天 能");
    expect(lines.at(-1)).toMatch(/往回最多读到 14 天$/);
  });
});
