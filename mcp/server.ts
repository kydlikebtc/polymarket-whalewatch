#!/usr/bin/env node
// whalewatch MCP server —— 把只读 API 暴露给任何 MCP 客户端(Claude Code /
// Claude Desktop / 其他 agent)。stdio 传输,跑在使用者机器上:
//
//   已发布包:claude mcp add whalewatch -- npx -y whalewatch-mcp
//   仓库内跑:claude mcp add whalewatch -e WHALEWATCH_API_KEY=<key> -- npx tsx mcp/server.ts
//
// 每个工具对应 docs/api-access.md 的一个端点,不发明新语义。公开七件
// (health/continuity/record/pulse/upstream/display-loops/radar)无需 key;其余走
// x-feed-token。复盘(/api/market-card/{cid}/replay)与上游延迟 24 小时曲线
// (/api/upstream/history)是画图用的大块序列,不做成工具。
// stdout 是协议通道 —— 人类可读的日志一律走 stderr。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
// .js 后缀:npm 包以 NodeNext ESM 发布(tsc 原样保留说明符);仓库内
// tsx/vitest/根 tsc 同样接受该写法,两个世界一份源码。
import {
  authHeaders,
  buildUrl,
  httpGetText,
  httpPostJson,
  NEED_KEY_HINT,
  readEnv,
} from "./lib.js";

const env = readEnv(process.env);

const server = new McpServer({ name: "whalewatch", version: "0.4.1" });

// 路径段参数先在这里挡一道格式:服务端也会回 400,但 agent 拿到 zod 的说明
// 比拿到一个 HTTP 400 更容易自己改对。
const CONDITION_ID = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/)
  .describe("Market conditionId: 0x + 64 hex chars, from any signal payload");
const ADDRESS = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .describe("Wallet (proxy) address: 0x + 40 hex chars");
const EVENT_SLUG = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,199}$/)
  .describe(
    "Event slug: the part after polymarket.com/event/ (letters, digits, hyphens)",
  );

// 刻意不写显式返回类型:SDK 的 CallToolResult 带索引签名,自定义窄接口在
// NodeNext 严格模式下装不进去 —— 让结构推断自己对上。
const textResult = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  ...(isError ? { isError: true } : {}),
});

// body 给了就 POST 这个 JSON 体(只有批量钱包情报),否则 GET。
async function callApi(
  path: string,
  params?: Record<string, string | number | undefined>,
  needsKey = false,
  body?: unknown,
) {
  if (needsKey && !env.apiKey) return textResult(NEED_KEY_HINT, true);
  const url = buildUrl(env.baseUrl, path, params);
  const headers = authHeaders(needsKey ? env.apiKey : null);
  const r =
    body === undefined
      ? await httpGetText(url, headers)
      : await httpPostJson(url, headers, body);
  // 非 2xx 也原样透传响应体 —— 上游的错误信息(429 背压/401 指引)本身就是答案。
  return textResult(r.ok ? r.body : `HTTP ${r.status}\n${r.body}`, !r.ok);
}

// ---- 公开工具(无需 key) ----------------------------------------------------

server.registerTool(
  "get_health",
  {
    title: "Engine health",
    description:
      "Liveness of the whalewatch monitoring engine: per-loop heartbeats, stale flags, process start time. HTTP 503 body means a loop stalled.",
    inputSchema: {},
  },
  () => callApi("/api/health"),
);

server.registerTool(
  "get_continuity",
  {
    title: "Data continuity (30-day clock)",
    description:
      "Day-by-day data coverage over the last 60 UTC days, the current uninterrupted streak, its start day, and whether the 30-day re-derivation gate is reached. Verdicts are conservative and share /api/health's stall yardstick.",
    inputSchema: {},
  },
  () => callApi("/api/continuity"),
);

server.registerTool(
  "get_record",
  {
    title: "Public track record",
    description:
      "Published-signal scorecard per strategy (pushed count, 30d price-adjusted record, recent settlements) plus the daily sha256 digest chain tail for tamper-evidence. Denominator = published signals only.",
    inputSchema: {},
  },
  () => callApi("/api/record"),
);

server.registerTool(
  "get_pulse",
  {
    title: "Market pulse daily boards",
    description:
      "Daily research boards built from local aggregates (zero upstream): anomaly top list, small-vs-whale divergence, category conviction index, no-whale movers, wash-volume board, and `oi` — day-over-day open-interest changes (new money vs turnover). Research reads, not signals; `conviction` and `oi` can be null.",
    inputSchema: {},
  },
  () => callApi("/api/pulse"),
);

server.registerTool(
  "get_upstream_status",
  {
    title: "Upstream data freshness",
    description:
      "How far behind Polymarket's Data API says its own data is (`verdict`: ok / slow / stale_snapshot / unmeasured / unreachable). Use it to tell 'upstream is slow' apart from 'whalewatch loops stalled' (that one is get_health). Shared 60s reading, never 5xx.",
    inputSchema: {},
  },
  () => callApi("/api/upstream"),
);

server.registerTool(
  "get_display_loops",
  {
    title: "Display-only loops",
    description:
      "The loops that deliberately send no heartbeat because they only feed display pages — hourly holdings snapshot, combo-fill intake, daily open-interest snapshot, the 10-minute UMA resolution check on the holdings board's top markets, and the 5-minute market snapshot (top 1,000 markets by 24h volume) behind the all-markets table: when each last ran, how many of its wallets / leg lookups / markets failed, how old the data behind its page is, and whether that is past the page's own staleness line (`stale`, `staleLoops`). Not part of get_health: a stale one means that page shows old data while alerts and signals carry on. Local reads, always HTTP 200.",
    inputSchema: {},
  },
  () => callApi("/api/display-loops"),
);

server.registerTool(
  "get_index",
  {
    title: "Daily index",
    description:
      "One of this site's daily indices, one value per UTC day, frozen once the next day and never rewritten: smart-buy-share (share of smart-money pool taker fills of $2,000 or more that are buys, 0–1; per category with `category`), whale-net-inflow (site-wide taker fills of $10,000 or more, buys minus sells, USD), wipeout-cost (entry cost of the losing side's top 100 holders in markets settled that day, USD, a lower bound) and fresh-longshot-bets (a count; 404 until the operator makes it public). A day with no value is null, not zero; `frozenThrough` says how far freezing has got. Without a key: the last 7 days; a paid member's key 90 days; a developer key everything (the key is sent when set). Zero upstream calls; not a signal.",
    inputSchema: {
      id: z
        .enum([
          "smart-buy-share",
          "whale-net-inflow",
          "wipeout-cost",
          "fresh-longshot-bets",
        ])
        .describe("The index's short name"),
      days: z
        .number()
        .int()
        .min(1)
        .max(3650)
        .optional()
        .describe("Days back (default 7; capped to the caller's plan)"),
      category: z
        .string()
        .min(1)
        .max(80)
        .optional()
        .describe("smart-buy-share only: one category's values"),
    },
  },
  ({ id, days, category }) =>
    callApi(`/api/data/index/${id}`, { days, category }, Boolean(env.apiKey)),
);

server.registerTool(
  "get_rewards",
  {
    title: "Liquidity rewards",
    description:
      "Markets paying Polymarket liquidity rewards right now (at least $1 a day), highest daily rate first: the daily rate (USD), the max spread (cents) and min size an order needs to score, the upstream competitiveness figure, price and 24 h volume. Give `conditionId` to read that market's daily history instead: the last reading of each finished UTC day, a day with no reading is null, not zero. The list is the same for every caller; history goes back 7 days without a key, 90 days with a paid member's key, 400 days with a developer key (the key is sent when set). Zero upstream calls; not a signal.",
    inputSchema: {
      conditionId: CONDITION_ID.optional().describe(
        "Read this market's daily reward history instead of the list",
      ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe("List: how many rows (default 100)"),
      minRatePerDay: z
        .number()
        .min(0)
        .max(1_000_000)
        .optional()
        .describe("List: only markets paying at least this many USD a day"),
      days: z
        .number()
        .int()
        .min(1)
        .max(3650)
        .optional()
        .describe(
          "History: days back (default 7; capped to the caller's plan)",
        ),
    },
  },
  ({ conditionId, limit, minRatePerDay, days }) =>
    conditionId
      ? callApi(
          `/api/data/rewards/${conditionId}/history`,
          { days },
          Boolean(env.apiKey),
        )
      : callApi(
          "/api/data/rewards",
          { limit, minRatePerDay },
          Boolean(env.apiKey),
        ),
);

server.registerTool(
  "get_perps_liquidations",
  {
    title: "Perpetuals liquidations",
    description:
      'Liquidations on Polymarket\'s perpetuals, from this site\'s own reading of every fill. `view: "fills"` (default) lists the fills the venue flagged as liquidations, newest first: instrument, which side was liquidated (long when the fill is below the mark price), price, notional; page back with `before` set to the previous page\'s `next`. `view: "history"` gives hourly or daily totals: taker buys and sells, trade count, long and short liquidations, and `hours` (hours actually read; 0 means nulls, not zeros). Every liquidation figure is a lower bound: the venue only flags fills its insurance fund took over. Fills go back 7 days without a key and 90 days with a paid or developer key; history is daily-only for 7 days without a key, hourly or daily for 90 days with a paid key and 400 days with a developer key. Zero upstream calls; not a signal.',
    inputSchema: {
      view: z
        .enum(["fills", "history"])
        .optional()
        .describe("fills (default) or history"),
      instrument: z
        .string()
        .regex(/^[A-Za-z0-9._-]{1,40}$/)
        .optional()
        .describe(
          "Instrument as in the /perps page address, e.g. btc-usd (default: all instruments; history: the site total)",
        ),
      side: z
        .enum(["long", "short"])
        .optional()
        .describe("Fills: only liquidations of this side"),
      minUsd: z
        .number()
        .min(0)
        .max(1_000_000_000)
        .optional()
        .describe("Fills: notional of at least this many USD"),
      days: z
        .number()
        .int()
        .min(1)
        .max(3650)
        .optional()
        .describe("Days back (default 7; capped to the caller's plan)"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe("Fills: rows per page (default 100)"),
      before: z
        .string()
        .regex(/^\d{1,16}:\d{1,16}$/)
        .optional()
        .describe("Fills: the previous page's `next`"),
      interval: z
        .enum(["1d", "1h"])
        .optional()
        .describe(
          "History: 1d (default) or 1h (needs a paid or developer key)",
        ),
    },
  },
  ({ view, instrument, side, minUsd, days, limit, before, interval }) =>
    view === "history"
      ? callApi(
          "/api/data/perps/liquidations/history",
          { interval, days, instrument },
          Boolean(env.apiKey),
        )
      : callApi(
          "/api/data/perps/liquidations",
          { instrument, side, minUsd, days, limit, before },
          Boolean(env.apiKey),
        ),
);

server.registerTool(
  "get_settlement_radar",
  {
    title: "Settlement radar",
    description:
      "For published-but-unsettled signals: where each market stands in UMA resolution (proposal in liveness = `upcoming`, challenged/disputed = `contested`), and whether the proposal agrees with the side our signals took. Identify tiers by `signals[].codes`, not names. Display only — our record still settles on gamma.",
    inputSchema: {},
  },
  () => callApi("/api/record/radar"),
);

// ---- 信号工具(需 WHALEWATCH_API_KEY) ---------------------------------------

server.registerTool(
  "get_signals",
  {
    title: "Signal feed",
    description:
      "Main machine feed: raw bus[] events, folded active[] view, settled list, and per-strategy data — strategies.events[] is the action stream (paper entry AND settle/redeem as symmetric first-class events, mirroring webhook payloads) plus 30d records. Sports and esports bus[] events also carry gamePhase (pregame or inplay: emittedAt before or after kickoff; in-play includes after the final whistle until settlement; open set) and gameStartTs (kickoff, unix seconds); both null elsewhere and not on active[]. bus[] events with sourceType `order` (keys with the `large` scope, once the operator enables that type) carry an order object as payload: one wallet's split fills merged into one order and linked into a chain (open / add / exit / flip / final), the same object get_order returns in events[]. Requires an API key; delayed-tier keys see a time-shifted world.",
    inputSchema: {
      // 与 §5 同一组取值:服务端对别的数静默回落 24,这里直接挡掉,免得 agent
      // 以为自己要到了 7 小时的窗口。
      windowHours: z
        .union([z.literal(6), z.literal(12), z.literal(24), z.literal(48)])
        .optional()
        .describe("Active-window size in hours: 6, 12, 24 or 48 (default 24)"),
    },
  },
  ({ windowHours }) => callApi("/api/signals", { windowHours }, true),
);

server.registerTool(
  "list_signals",
  {
    title: "Signal catalog",
    description:
      "What THIS key actually receives: enabled raw signal definitions (type + threshold) and strategy tiers (stable ASCII `code` + source family). Use `code` to identify tiers, never numeric ids.",
    inputSchema: {},
  },
  () => callApi("/api/signals/list", undefined, true),
);

server.registerTool(
  "get_market_card",
  {
    title: "Market depth card",
    description:
      "On-demand snapshot for ONE market (conditionId): order-book depth, executable capacity, smart-money exposure summary. This endpoint DOES hit Polymarket upstream and can back-pressure with 429 — treat failures as retryable, not fatal.",
    inputSchema: {
      conditionId: z
        .string()
        .min(1)
        .describe("Market conditionId, e.g. 0x… from any signal payload"),
    },
  },
  ({ conditionId }) =>
    callApi(
      `/api/market-card/${encodeURIComponent(conditionId)}`,
      undefined,
      true,
    ),
);

// ---- 读物(需 key,realtime 专属,不需要范围) -------------------------------

server.registerTool(
  "get_holdings_board",
  {
    title: "Smart-money holdings board",
    description:
      "Markets ranked by what the smart-money pool is HOLDING right now (hourly position snapshot, zero upstream): wallets per side, value, avg entry vs current price, unrealized PnL, entry times, hedged wallets. Each wallet carries our reading (poolStatus, scoreBand, winRate, isMarketMaker). The top 50 markets also carry their UMA resolution progress (`settlement`: challenge window, challenged, UMA vote, resolved; checked by the engine every 10 minutes). A proposal is not the outcome. Research read, not a signal. Realtime-tier keys only.",
    inputSchema: {
      hold: z
        .enum(["all", "fresh", "long"])
        .optional()
        .describe(
          "fresh = every wallet on the side entered within 7 days; long = all held 30+ days",
        ),
      minWallets: z
        .union([z.literal(1), z.literal(2), z.literal(3)])
        .optional()
        .describe("At least this many wallets on one side (default 2)"),
      conditionId: CONDITION_ID.optional().describe(
        "Only this market (AND-ed with the other filters)",
      ),
      settlement: z
        .enum(["all", "active"])
        .optional()
        .describe(
          "active = only top-50 markets in the UMA challenge window, challenged, or at a UMA vote",
        ),
    },
  },
  (args) => callApi("/api/holdings-board", args, true),
);

server.registerTool(
  "get_holdings_moves",
  {
    title: "Smart-money position moves",
    description:
      "What the smart-money pool changed between hourly position snapshots (zero upstream): opens, adds, trims and exits per wallet and market, with shares and cost before/after, the move's USD size, the average price paid for what was added, and our wallet reading. A position that merely vanished from a read is not called an exit (failed, partial or emptied reads, settled markets and late reads are filtered out), and an exit stays provisional until that wallet's next snapshot. Research read, not a signal. Realtime-tier keys only.",
    inputSchema: {
      kind: z
        .enum(["all", "open", "add", "reduce", "exit"])
        .optional()
        .describe("Only one kind of move (default all)"),
      windowHours: z
        .union([z.literal(24), z.literal(168), z.literal(720)])
        .optional()
        .describe("Hours to look back from the latest snapshot (default 24)"),
      minUsd: z
        .union([z.literal(1000), z.literal(10000), z.literal(50000)])
        .optional()
        .describe("Minimum move size in USD (default 1000)"),
      wallet: ADDRESS.optional().describe("Only this wallet's moves"),
      conditionId: CONDITION_ID.optional().describe(
        "Only moves on this market (AND-ed with the other filters)",
      ),
    },
  },
  (args) => callApi("/api/holdings-moves", args, true),
);

server.registerTool(
  "get_combo_radar",
  {
    title: "Combo (parlay) radar",
    description:
      "Large multi-leg combo fills from the last 7 days (≥$1k, collected every minute, zero upstream) with every leg, the side bought, the result so far and our wallet reading; plus a 24h summary, the markets most often combined, and the settled record (`record`): actual all-win rate against the average fill price and leg product, by leg count and same-game vs cross-game, with 95% ranges clustered by decision day (verdict thin under 30 days). Research read, not a signal. Realtime-tier keys only.",
    inputSchema: {
      status: z
        .enum(["all", "open", "settled"])
        .optional()
        .describe(
          "open = some legs unresolved; settled = won, lost or partial",
        ),
      minUsd: z
        .union([z.literal(1000), z.literal(5000), z.literal(10000)])
        .optional()
        .describe("Minimum fill size in USD (default 1000)"),
      wallet: ADDRESS.optional().describe("Only this wallet's fills"),
      conditionId: CONDITION_ID.optional().describe(
        "Only fills with a leg on this market",
      ),
    },
  },
  (args) => callApi("/api/combo-radar", args, true),
);

server.registerTool(
  "get_market_oi_history",
  {
    title: "Market open-interest trend",
    description:
      "Open-interest trend for ONE market from this site's own daily snapshots (zero upstream; read just after 00:00 UTC, kept 35 days): up to 30 daily readings, each day's change with that day's volume of fills ≥$2k, a reading (new money / changing hands / money out / mixed; binary markets only) and that day's first and last ≥$2k fill price on one side; plus 7 / 14 / 30-day summaries — net change, up / down / flat days, the current streak, and the biggest day's share of the net move, i.e. whether money kept coming in or arrived in one day. On negative-risk markets (`negRisk`) open interest moves with price. Research read, not a signal. Realtime-tier keys only.",
    inputSchema: { conditionId: CONDITION_ID },
  },
  ({ conditionId }) =>
    callApi(`/api/oi-history/${conditionId}`, undefined, true),
);

server.registerTool(
  "get_big_winners",
  {
    title: "Biggest winners",
    description:
      "Polymarket's biggest single-position winners for the period, next to the same-period profit leaderboard, each wallet tagged with our reading — shows which big winners are already in our smart-money pool and which leaderboard names are new faces. Each winner row also says whether this site flagged that wallet on the winning side of that market before settlement (alert, consensus or holdings board) and how early (`backtrack`), and `leads` counts out-of-pool winners and how many joined the pool on their own within 30 days. Upstream data via one shared 10-minute cache. Realtime-tier keys only.",
    inputSchema: {
      period: z.enum(["day", "week"]).optional().describe("Default day"),
      category: z
        .enum(["overall", "esports", "combos"])
        .optional()
        .describe("Default overall"),
    },
  },
  (args) => callApi("/api/big-winners", args, true),
);

// ---- 合单(需 key + large 范围,realtime 专属,零上游) --------------------------

server.registerTool(
  "get_orders",
  {
    title: "Orders (merged split fills)",
    description:
      "Orders as they stand now, newest trigger first (zero upstream). This site merges one wallet's fills on the same side of the same market within a few minutes into one ORDER, and links that wallet's later adds, exits (selling after buying) and flips (buying the other side of the same market) into a CHAIN. Each row: the market, the chain's same-side totals right now (usd, shares, vwap, orders, fills, exitUsd), the order's own figures, its role (root / add / exit) and state (open = still merging, closed). minUsd filters on the chain's total, so small adds and exits show up with their chain. Page with nextCursor. A bad parameter gets a 400 naming it, never a silent default. Display only, not a signal. Needs a realtime key with the `large` scope; 60 calls a minute per key, 429 = back off per Retry-After.",
    inputSchema: {
      since: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
          "Unix seconds (not milliseconds): orders that fired at or after this; default 24 hours ago, anything earlier than 30 days is cut to 30 days",
        ),
      minUsd: z
        .number()
        .min(0)
        .max(100_000_000)
        .optional()
        .describe(
          "The chain's same-side total right now is at least this, in USD (default 10000)",
        ),
      wallet: ADDRESS.optional().describe("Only this wallet's orders"),
      conditionId: CONDITION_ID.optional().describe(
        "Only orders on this market",
      ),
      state: z
        .enum(["all", "open", "closed"])
        .optional()
        .describe("open = still merging, closed = done (default all)"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Rows per page (default 50)"),
      cursor: z
        .string()
        .regex(/^\d{1,15}\.\d{1,15}$/)
        .optional()
        .describe(
          "nextCursor from the previous page, passed back as is, together with the `since` the first page echoed (without it each page counts its own 24 hours back, so a slow walk loses the oldest rows)",
        ),
    },
  },
  (args) => callApi("/api/orders", args, true),
);

server.registerTool(
  "get_order",
  {
    title: "One order",
    description:
      "ONE order as it stands now (zero upstream), plus its fills (kept 90 days: null once the first fill is older; at most 1,000, fillsTruncated says when cut), every event of its chain (open / add / exit / flip / final, each the same order object that bus[] events of sourceType `order`, webhooks and the live stream carry; rootId + event + seq is the idempotency key) and the order-book readings taken for its pushes (`quotes`, none before pushes were turned on). Display only, not a signal. Needs a realtime key with the `large` scope; 404 = no such order; 120 calls a minute per key.",
    inputSchema: {
      id: z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .describe(
          "Order id: an `id` from get_orders, or `rootId` / `orderId` from an order event",
        ),
    },
  },
  ({ id }) => callApi(`/api/orders/${id}`, undefined, true),
);

// ---- 按需查询(需 key + 范围,realtime 专属,会打上游) ------------------------

server.registerTool(
  "get_market_holders",
  {
    title: "Market holders",
    description:
      "Top holders on both sides of ONE market (upstream position snapshot, 2-min shared cache), with smart-money tags as scoreBand and the top holders' share of open interest. Needs a realtime key with the `market` scope. Hits Polymarket upstream: 429 = back off per Retry-After, 502 = retry later.",
    inputSchema: { conditionId: CONDITION_ID },
  },
  ({ conditionId }) =>
    callApi(`/api/market-card/${conditionId}/holders`, undefined, true),
);

server.registerTool(
  "get_market_pretrade",
  {
    title: "Market pre-trade readings",
    description:
      "Six readings to check before trading ONE market: smart-money pool holdings on each side (wallets and value, hourly snapshot), whale net buying over the last 24 whole hours (fills ≥$10k), the top-10 holders' share of open interest, the share of each side's holders underwater at the current price, order-book depth within 2¢ of the mid on the first outcome, and the annualized yield to the end date when one side is at 90¢ or more (taker fee included). A reading that could not be read is null and listed in `unavailable` with a reason. Display only, not a signal. Needs a realtime key with the `market` scope. Hits Polymarket upstream for holders and the book: 429 = back off per Retry-After; 404 = unknown market.",
    inputSchema: { conditionId: CONDITION_ID },
  },
  ({ conditionId }) =>
    callApi(`/api/market-card/${conditionId}/pretrade`, undefined, true),
);

server.registerTool(
  "get_market_resolution",
  {
    title: "Market resolution progress",
    description:
      "Where ONE market stands in UMA resolution: phase (pending / proposed / challenged / disputed / resolved), the current proposal or final verdict, whether it was contested, expected settlement time. Display only — whalewatch's own record still settles on gamma. Needs a realtime key with the `market` scope; 429 / 502 are retryable.",
    inputSchema: { conditionId: CONDITION_ID },
  },
  ({ conditionId }) =>
    callApi(`/api/market-card/${conditionId}/resolution`, undefined, true),
);

server.registerTool(
  "get_event_card",
  {
    title: "Event card",
    description:
      "Every sub-market of ONE Polymarket event side by side (elections, championship winners): Yes price, bid / ask, 24h volume, open interest and this site's 30-day alert count per sub-market; for negative-risk events the price sum (midpoints, plus the executable sums at the ask and the bid; only those crossing 100% mean the books are out of line, before fees); the last 24h of fills ≥$10k per sub-market and outcome, with each wallet's total across the event and its main legs; smart-money pool holdings; recent site alerts. Wallets carry our reading (poolStatus, scoreBand, winRate, isMarketMaker). Fills under $10k are not in the flow. Display only, not a signal. Needs a realtime key with the `market` scope; 404 = no such event, 429 / 502 are retryable; `flow` is null when the large-fill window could not be fetched.",
    inputSchema: { slug: EVENT_SLUG },
  },
  ({ slug }) =>
    callApi(`/api/event-card/${slug.toLowerCase()}`, undefined, true),
);

server.registerTool(
  "get_wallet_pnl",
  {
    title: "Wallet PnL breakdown",
    description:
      "Polymarket's full daily PnL history for ONE wallet, split into position PnL (realized + unrealized) and wallet income (rebates, rewards, yield, referrals), with the all-in figure (economicPnl) next to the profile-page figure (tradePnl), max drawdown, a pnlReading, and our own reading of the wallet. Our score is NOT recomputed from economicPnl. Needs a realtime key with the `wallet` scope; 429 / 502 are retryable.",
    inputSchema: { address: ADDRESS },
  },
  ({ address }) => callApi(`/api/wallet-card/${address}/pnl`, undefined, true),
);

server.registerTool(
  "get_wallets_intel",
  {
    title: "Batch wallet intel",
    description:
      "What this site knows about up to 100 wallets in one call (POST /api/wallets/intel): for each address either {address, known:false} or its stats (pnl = trade PnL, economicPnl all-in, pnl7d, pnl30d, win rate, ROI, settled markets), smart-money pool membership with scoreBand (high / mid / low; the raw score is never returned), labels (smart_money, whitelist, official_board, big_winner, winner_lead, fresh_wallet, market_maker; an open set), the follow verdict, and same-entity wallets when that view is public. Read from this site's own tables only; nothing is fetched live. Duplicate addresses are merged. Needs a key with the `wallet` scope whose API plan includes wallet intel (Pro or above by default); each address counts as one call against the plan's per-minute limit, so 429 is retryable after retryAfterSec.",
    inputSchema: {
      addresses: z
        .array(ADDRESS)
        .min(1)
        .max(100)
        .describe("1 to 100 wallet (proxy) addresses"),
    },
  },
  ({ addresses }) =>
    callApi("/api/wallets/intel", undefined, true, { addresses }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
  `[whalewatch-mcp] ready — base=${env.baseUrl} key=${env.apiKey ? "set" : "absent (public tools only)"}`,
);
