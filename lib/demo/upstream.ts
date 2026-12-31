// Answers, from the demo database, the Polymarket requests that pages make when
// somebody opens them: the scanner, a market card, an event, a wallet.
//
// Shapes follow the upstream's documented ones, trimmed to the fields this
// repository reads. Only routes a page asks for on demand are here. The ones the
// engine alone uses are missing on purpose: the engine is off in a demo.
import type { DB } from "../db";
import type { DemoFill, DemoMarket, DemoWorld } from "./world";
import { demoMarkets, demoRandom } from "./world";

const HOUR = 3_600;
const DAY = 86_400;
const PAGE = 1_000;

export interface DemoSource {
  world: DemoWorld;
  db: DB;
}

const round = (x: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(x * k) / k;
};
const priceOf = (m: DemoMarket, side: number): number =>
  round(side === 0 ? m.price : 1 - m.price, 4);
const page = (data: unknown[]) => ({
  data,
  pagination: { has_more: false, limit: PAGE, next_cursor: null, offset: 0 },
});
const iso = (sec: number): string =>
  new Date(sec * 1000).toISOString().replace(".000Z", "Z");

function gammaMarket(m: DemoMarket) {
  return {
    conditionId: m.conditionId,
    question: m.title,
    groupItemTitle: m.label ?? undefined,
    slug: m.slug,
    outcomes: JSON.stringify(m.outcomes),
    outcomePrices: JSON.stringify([
      String(priceOf(m, 0)),
      String(priceOf(m, 1)),
    ]),
    clobTokenIds: JSON.stringify(m.tokens),
    bestBid: round(m.price - 0.005, 3),
    bestAsk: round(m.price + 0.005, 3),
    lastTradePrice: m.price,
    volume24hr: m.vol24,
    volumeNum: m.vol24 * 20,
    liquidityNum: m.liquidity,
    endDate: iso(m.endSec),
    ...(m.startSec == null ? {} : { gameStartTime: iso(m.startSec) }),
    active: true,
    closed: false,
    negRisk: m.negRisk,
    feesEnabled: false,
    events: [{ slug: m.eventSlug, title: m.eventTitle }],
  };
}

function gammaEvent(w: DemoWorld, slug: string) {
  const ms = demoMarkets(w).filter((m) => m.eventSlug === slug);
  if (ms.length === 0) return null;
  const sum = (f: (m: DemoMarket) => number) =>
    ms.reduce((a, m) => a + f(m), 0);
  return {
    id: ms[0].n,
    slug,
    title: ms[0].eventTitle,
    negRisk: ms[0].negRisk,
    active: true,
    closed: false,
    volume24hr: sum((m) => m.vol24),
    volume: sum((m) => m.vol24 * 20),
    liquidity: sum((m) => m.liquidity),
    openInterest: sum((m) => m.vol24 * 3),
    endDate: iso(Math.max(...ms.map((m) => m.endSec))),
    tags: [ms[0].category, ms[0].subcategory]
      .filter((x) => x != null)
      .map((label) => ({ label })),
    markets: ms.map(gammaMarket),
  };
}

const tradeRow = (f: DemoFill) => ({
  proxy_wallet: f.wallet.address,
  side: f.action,
  token_id: f.m.tokens[f.side],
  condition_id: f.m.conditionId,
  size: round(f.usd / f.price, 2),
  price: f.price,
  timestamp: f.ts,
  title: f.m.title,
  slug: f.m.slug,
  event_slug: f.m.eventSlug,
  outcome: f.m.outcomes[f.side],
  outcome_index: f.side,
  transaction_hash: f.tx,
  name: f.wallet.name ?? "",
});

function trades(w: DemoWorld, q: URLSearchParams): DemoFill[] {
  const user = q.get("user")?.toLowerCase();
  const condition = q.get("condition")?.toLowerCase();
  const side = q.get("side");
  const min = Number(q.get("filter_amount") ?? 0);
  const start = Number(q.get("start") ?? 0);
  const end = Number(q.get("end") ?? Infinity);
  return w.fills
    .filter(
      (f) =>
        (!user || f.wallet.address === user) &&
        (!condition || f.m.conditionId === condition) &&
        (!side || f.action === side) &&
        f.usd >= min &&
        f.ts >= start &&
        f.ts <= end,
    )
    .sort((a, b) => b.ts - a.ts)
    .slice(0, PAGE);
}

interface HoldingRow {
  wallet: string;
  condition_id: string;
  outcome_index: number;
  size: number;
  cost_usd: number;
}

function positionRow(w: DemoWorld, h: HoldingRow) {
  const m = w.markets.find((x) => x.conditionId === h.condition_id);
  if (!m) return null;
  const side = h.outcome_index;
  const price = priceOf(m, side);
  const value = h.size * price;
  return {
    proxy_wallet: h.wallet,
    token_id: m.tokens[side],
    condition_id: m.conditionId,
    current_size: h.size,
    total_size: h.size,
    avg_price: round(h.cost_usd / h.size, 4),
    entry_cost_usdc: h.cost_usd,
    current_price: price,
    current_value: round(value, 2),
    unrealized_pnl: round(value - h.cost_usd, 2),
    percent_pnl: round((value / h.cost_usd - 1) * 100, 2),
    realized_pnl: 0,
    percent_realized_pnl: 0,
    redeemable: false,
    mergeable: false,
    title: m.title,
    slug: m.slug,
    event_slug: m.eventSlug,
    outcome: m.outcomes[side],
    outcome_index: side,
    opposite_outcome: m.outcomes[1 - side],
    opposite_token_id: m.tokens[1 - side],
    end_date: iso(m.endSec).slice(0, 10),
    negative_risk: m.negRisk,
  };
}

function holdings({ db }: DemoSource, q: URLSearchParams): HoldingRow[] {
  const user = q.get("user")?.toLowerCase() ?? null;
  const condition = q.get("condition")?.toLowerCase() ?? null;
  return db
    .prepare(
      `SELECT wallet, condition_id, outcome_index, size, cost_usd FROM smart_positions
        WHERE (@user IS NULL OR wallet = @user) AND (@condition IS NULL OR condition_id = @condition)
        ORDER BY value_usd DESC LIMIT 1000`,
    )
    .all({ user, condition }) as HoldingRow[];
}

function holders(src: DemoSource, q: URLSearchParams) {
  const cid = q.get("condition")?.toLowerCase();
  const m = demoMarkets(src.world).find((x) => x.conditionId === cid);
  if (!m) return [];
  const limit = Number(q.get("limit") ?? 50);
  const known = holdings(src, q);
  const r = demoRandom(m.n * 97);
  return m.tokens.map((token_id, side) => {
    const price = priceOf(m, side);
    const rows = new Map<
      string,
      { wallet: string; size: number; cost: number }
    >();
    for (const h of known)
      if (h.outcome_index === side)
        rows.set(h.wallet, {
          wallet: h.wallet,
          size: h.size,
          cost: h.cost_usd,
        });
    // Holders outside the smart-money list.
    for (let i = 0; i < 24; i++) {
      const x = src.world.wallets[90 + Math.floor(r() * 80)];
      if (rows.has(x.address)) continue;
      const size = Math.round(400 * Math.pow(1 / Math.max(r(), 0.01), 1.1));
      const avg = Math.min(0.98, Math.max(0.02, price + (r() - 0.5) * 0.2));
      rows.set(x.address, { wallet: x.address, size, cost: size * avg });
    }
    return {
      token_id,
      holders: [...rows.values()]
        .sort((a, b) => b.size - a.size)
        .slice(0, limit)
        .map((h) => ({
          proxy_wallet: h.wallet,
          name:
            src.world.wallets.find((x) => x.address === h.wallet)?.name ?? null,
          amount: h.size,
          outcome_index: side,
          entry_cost_usdc: round(h.cost, 2),
          current_price: price,
          current_value: round(h.size * price, 2),
          unrealized_pnl: round(h.size * price - h.cost, 2),
        })),
    };
  });
}

/** Asks and bids that thin out away from the price. */
function book(w: DemoWorld, token: string | null) {
  const m = demoMarkets(w).find(
    (x) => token != null && x.tokens.includes(token),
  );
  if (!m) return null;
  const price = priceOf(m, m.tokens[0] === token ? 0 : 1);
  const r = demoRandom(m.n * 131);
  const levels = (dir: 1 | -1) =>
    Array.from({ length: 24 }, (_, i) => {
      const p = round(price + dir * (0.005 + i * 0.01), 3);
      const size = Math.round(
        (m.liquidity / 24 / Math.max(p, 0.05)) * (0.4 + r() * 1.2),
      );
      return { price: String(p), size: String(size) };
    }).filter((l) => Number(l.price) > 0 && Number(l.price) < 1);
  return {
    market: m.conditionId,
    asset_id: token,
    tick_size: "0.001",
    last_trade_price: String(price),
    bids: levels(-1),
    asks: levels(1),
  };
}

function priceHistory({ world, db }: DemoSource, q: URLSearchParams) {
  const token = q.get("token_id");
  const m = demoMarkets(world).find(
    (x) => token != null && x.tokens.includes(token),
  );
  if (!m) return [];
  const flip = m.tokens[1] === token;
  const start = Number(q.get("start") ?? 0);
  const end = Number(q.get("end") ?? Infinity);
  const bucket = Number(q.get("bucket_seconds") ?? HOUR);
  const rows = db
    .prepare(
      `SELECT ts, c AS p FROM series_market_1h WHERE market_id = @id AND ts >= @from
       UNION SELECT ts, price AS p FROM series_market_5m WHERE market_id = @id AND ts >= @from
       ORDER BY ts`,
    )
    .all({ id: m.n, from: start - HOUR }) as { ts: number; p: number | null }[];
  const out: {
    timestamp: number;
    price: number;
    resolution_seconds: number;
  }[] = [];
  const side = (p: number) => round(flip ? 1 - p : p, 4);
  let i = 0;
  let price: number | null = null;
  const newest = rows.at(-1)?.ts ?? 0;
  const first = Math.max(Math.ceil(start / bucket) * bucket, rows[0]?.ts ?? 0);
  for (
    let t = Math.ceil(first / bucket) * bucket;
    t <= newest && t < end && out.length < 10_000;
    t += bucket
  ) {
    while (i < rows.length && rows[i].ts <= t) price = rows[i++].p ?? price;
    if (price != null)
      out.push({
        timestamp: t,
        price: side(price / 10_000),
        resolution_seconds: bucket,
      });
  }
  if (end === Infinity)
    out.push({
      timestamp: Math.floor(Date.now() / 1000) - 20,
      price: side(m.price),
      resolution_seconds: 0,
    });
  return out;
}

function userPnl({ world, db }: DemoSource, q: URLSearchParams) {
  const user = q.get("user")?.toLowerCase();
  const x = world.wallets.find((w) => w.address === user);
  if (!x) return [];
  const row = db
    .prepare("SELECT pnl_curve AS c FROM wallet_stats WHERE wallet = ?")
    .get(user) as { c: string | null } | undefined;
  const month = row?.c ? (JSON.parse(row.c) as [number, number][]) : [];
  if (month.length === 0) return [];
  // The month on file, continued back to the wallet's first day.
  const r = demoRandom(x.settled * 7 + x.markets);
  const points = [...month];
  const days = Math.min(400, Math.max(0, x.ageDays - 30));
  for (let d = 1; d <= days; d++) {
    const [ts, v] = points[0];
    const left = 1 - 1 / (days - d + 2);
    points.unshift([
      ts - DAY,
      Math.round(v * left + (r() - 0.5) * Math.abs(x.pnl) * 0.03),
    ]);
  }
  return points.map(([timestamp, v]) => ({
    timestamp,
    realized_market_pnl: Math.round(v * 0.9),
    realized_lp_pnl: 0,
    realized_combo_pnl: 0,
    unrealized_pnl: Math.round(v * 0.1),
    position_pnl: v,
    trade_pnl: v,
    economic_pnl: Math.round(v * 1.03),
    wallet_income: Math.round(v * 0.03),
    maker_rebate: 0,
    taker_rebate: 0,
    reward_income: Math.round(v * 0.03),
    yield_income: 0,
    referral_income: 0,
    fees_paid: 0,
    fees_refunded: 0,
    deposits: null,
    withdrawals: null,
  }));
}

function gamma(w: DemoWorld, url: URL): unknown {
  const keyset = url.pathname.endsWith("/keyset");
  const kind = url.pathname.split("/")[1];
  const closed = url.searchParams.get("closed") === "true";
  let rows: unknown[];
  if (kind === "markets") {
    const ids = new Set(
      url.searchParams.getAll("condition_ids").map((x) => x.toLowerCase()),
    );
    const slug = url.searchParams.get("slug");
    rows = closed
      ? []
      : demoMarkets(w)
          .filter((m) => ids.has(m.conditionId) || m.slug === slug)
          .map(gammaMarket);
  } else if (kind === "events") {
    rows = url.searchParams
      .getAll("slug")
      .map((slug) => gammaEvent(w, slug))
      .filter((e) => e != null && !closed);
  } else return undefined;
  return keyset ? { [kind]: rows, next_cursor: null } : rows;
}

function dataApi(src: DemoSource, url: URL): unknown {
  const q = url.searchParams;
  const { world } = src;
  switch (url.pathname.replace(/^\/v2/, "")) {
    case "/trades":
      return page(trades(world, q).map(tradeRow));
    case "/activity":
      return page(
        trades(world, q).map((f) => ({
          ...tradeRow(f),
          type: "TRADE",
          usdc_size: round(f.usd, 2),
          is_combo: false,
        })),
      );
    case "/positions": {
      const status = q.get("status");
      if (status != null && status !== "OPEN") return page([]);
      return page(
        holdings(src, q)
          .map((h) => positionRow(world, h))
          .filter((x) => x != null),
      );
    }
    case "/holders":
      return page(holders(src, q));
    case "/oi": {
      const cid = q.get("condition")?.toLowerCase() ?? null;
      const row = src.db
        .prepare("SELECT oi FROM market_latest WHERE condition_id = ?")
        .get(cid) as { oi: number | null } | undefined;
      return page(row ? [{ condition_id: cid, value: row.oi }] : []);
    }
    case "/value": {
      const user = q.get("user")?.toLowerCase();
      const row = src.db
        .prepare(
          "SELECT COALESCE(SUM(value_usd), 0) AS v FROM smart_positions WHERE wallet = ?",
        )
        .get(user) as { v: number };
      return { data: { proxy_wallet: user, value: row.v } };
    }
    case "/user-pnl":
      return { data: { points: userPnl(src, q) } };
    case "/user-stats": {
      const x = world.wallets.find(
        (w) => w.address === q.get("user")?.toLowerCase(),
      );
      return {
        data: x && {
          trades: x.markets,
          biggest_win: Math.round(Math.abs(x.pnl) * 0.18),
          views: x.settled * 11,
          join_date: world.nowSec - x.ageDays * DAY,
        },
      };
    }
    case "/prices-history":
      return page(priceHistory(src, q));
    // Known routes with nothing to tell about invented markets.
    case "/resolutions":
    case "/leaderboard":
    case "/biggest-winners":
    case "/tokens":
      return page([]);
    default:
      return undefined;
  }
}

function clob(w: DemoWorld, url: URL, body: string | null): unknown {
  if (url.pathname === "/book")
    return book(w, url.searchParams.get("token_id"));
  if (url.pathname === "/books") {
    const asked: unknown = JSON.parse(body ?? "[]");
    return Array.isArray(asked)
      ? asked
          .map((x) => book(w, String((x as { token_id?: unknown }).token_id)))
          .filter((x) => x != null)
      : [];
  }
  return undefined;
}

/**
 * The body Polymarket would answer with, or `undefined` for a route the demo
 * does not know and `null` for a thing that does not exist (404).
 */
export function demoUpstream(
  src: DemoSource,
  url: URL,
  body: string | null,
): unknown {
  switch (url.hostname) {
    case "gamma-api.polymarket.com":
      return gamma(src.world, url);
    case "data-api.polymarket.com":
      return dataApi(src, url);
    case "clob.polymarket.com":
      return clob(src.world, url, body);
    default:
      return undefined;
  }
}
