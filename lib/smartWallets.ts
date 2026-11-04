import type { DB } from "./db";
import {
  fetchLeaderboard,
  type LeaderboardPeriod,
  type LeaderboardRow,
} from "./leaderboard";
import {
  getWalletStats,
  MARKET_MAKER_MIN_MARKETS,
  type WalletStats,
} from "./walletStats";
import { evaluateAdmission } from "./admissionGate";

// A smart-wallet tag as consumed by the alert engine and the dashboards.
export interface SmartTag {
  score: number | null;
  winRate: number | null;
  netPnl: number | null; // net P/L (realized + unrealized), Polymarket-profile figure
  isWhitelist: boolean;
  // Market-maker classifier (wallet_stats.markets_traded >= 1000). MM flow is
  // inventory rebalancing, not a directional opinion, so these wallets keep
  // pool membership (scorecard data keeps accruing, 🏆 fill-tagging unchanged)
  // but are DISENFRANCHISED from consensus/disagreement voting (P0.5).
  // Optional: absent (per-wallet lookups, old constructions) = not an MM.
  isMarketMaker?: boolean;
  // All-in P/L (wallet_stats.economic_pnl: after fees, plus rebates and
  // rewards) for the pool tables, beside the score. Display only: nothing that
  // scores, gates or alerts reads it. Filled by getAllSmartTags; absent or
  // null = unknown.
  economicPnl?: number | null;
}

// Incomplete-record haircut on the win-rate axis. walletStats already merges
// held-to-zero losers from /positions (the survivorship fix — a complete
// flawless record is now honest and takes no haircut), but a TRUNCATED record
// (page cap hit on either source) only covers the newest positions, and the
// unseen tail skews toward exactly those parked losers.
const WIN_RATE_SURVIVORSHIP_DISCOUNT = 0.9;

/**
 * Composite 0-100 smart-money score. Heuristic, deliberately explainable:
 *  - up to 40 pts for absolute profit ($1m+ saturates)
 *  - up to 30 pts for capital efficiency (10%+ saturates) — this is the axis
 *    that separates informed money from high-volume market makers. Prefers the
 *    settled `roi` (realizedPnl/costBasis, numerator and denominator on the
 *    SAME basis) when the wallet is enriched; falls back to the leaderboard's
 *    paired pnl/vol row otherwise. Since the move to /v2/leaderboard (v1
 *    retired, 2026-11) the board's `vol` is traded SHARES, not USD, so the
 *    fallback reads PnL per share traded — below v1's PnL per dollar by about
 *    the wallet's average fill price (≈0.4–0.5 on the wallets checked live).
 *    It is used whenever `roi` is null: a truncated record, a market maker, or
 *    an un-enriched wallet.
 *  - up to 30 pts for settled win rate (unknown treated as a neutral 0.5);
 *    a truncated record is discounted (see WIN_RATE_SURVIVORSHIP_DISCOUNT) —
 *    the pages never fetched skew toward parked held-to-zero losers.
 * Weights are config-free v1 seeds; the validation loop can calibrate later.
 */
export function computeScore(input: {
  pnl: number;
  vol: number;
  winRate: number | null;
  roi?: number | null;
  truncated?: boolean;
}): number {
  const pnlNorm = Math.min(1, Math.max(0, input.pnl) / 1_000_000);
  const effRatio =
    input.roi != null ? input.roi : input.vol > 0 ? input.pnl / input.vol : 0;
  const eff = Math.min(1, Math.max(0, effRatio) / 0.1);
  let wr = input.winRate ?? 0.5;
  if (input.winRate != null && input.truncated) {
    wr *= WIN_RATE_SURVIVORSHIP_DISCOUNT;
  }
  return Math.round(40 * pnlNorm + 30 * eff + 30 * wr);
}

export interface SeedResult {
  seeded: number;
  enriched: number;
  // Wallets that came from the GLOBAL boards specifically. The intra-day
  // failure retry keys on this, not on `seeded`: with category boards merged
  // in, "some category board answered" must not mask "every global board is
  // down" (the pool's backbone would silently skip a day).
  globalSeeded: number;
}

/**
 * Seed/refresh the smart_wallets table from the official profit leaderboards.
 * Boards are merged per wallet keeping the WHOLE row from the wallet's
 * best-pnl board (pnl and its paired vol — mixing maxima across boards would
 * make the efficiency ratio meaningless). vol=0 rows are dropped (pure
 * holding/redeem accounts — verified these appear on DAY/WEEK boards). On v2
 * the WEEK/MONTH boards rank the marked equity change net of flows and the ALL
 * board the realized-only lifetime ledger (see lib/leaderboard).
 * By default EVERY merged wallet gets a settled track-record enrichment via
 * walletStats (cached 24h, concurrency-capped): it supplies the settled winRate
 * and roi axes (an un-enriched wallet scores those on a neutral 0.5 win rate and
 * the pnl/vol ratio alone). The PROFIT axis uses the authoritative net P/L for
 * everyone now — since "净盈亏" is net (realized + unrealized), a wallet on a big
 * unrealized paper gain scores on it (the same figure Polymarket's profile
 * shows); the old settled-realized profit axis that excluded unrealized was
 * dropped with the netPnl switch. `enrichTop` can still bound the enrichment for
 * tests. Manual whitelist flags (is_whitelist=1) survive re-seeding.
 *
 * `categories` (off by default) additionally sweeps the segmented category
 * boards (WEEK/MONTH × top `perCategory`) for SPECIALISTS the global boards
 * structurally miss — a politics-only expert whose $38k pnl never cracks the
 * global top 100. Only wallets ABSENT from the global merge are added
 * (source='category:<cat>'): a category row's pnl/vol are category-scoped, a
 * different basis that must never overwrite a global row. The category pnl
 * axis is rough by construction; enrichment overrides it with the
 * authoritative account-wide netPnl for every wallet it reaches.
 */
export async function seedSmartWallets(
  db: DB,
  opts: {
    periods?: LeaderboardPeriod[];
    perPeriod?: number;
    categories?: string[];
    perCategory?: number;
    enrichTop?: number;
    fetchBoard?: typeof fetchLeaderboard;
    statsFetcher?: (w: string) => Promise<WalletStats>;
    nowSec?: number;
  } = {},
): Promise<SeedResult> {
  const {
    periods = ["WEEK", "MONTH", "ALL"],
    perPeriod = 100,
    categories = [],
    perCategory = 25,
    // Whole merged pool (~300 wallets across three 100-row boards): the 24h
    // walletStats cache + concurrency 3 keep the daily incremental cost well
    // inside the ~150req/10s budget.
    enrichTop = Number.POSITIVE_INFINITY,
    fetchBoard = fetchLeaderboard,
    statsFetcher,
    nowSec = Math.floor(Date.now() / 1000),
  } = opts;

  // Merge the boards; a wallet on several boards keeps its best-pnl ROW.
  const merged = new Map<
    string,
    { pnl: number; vol: number; source: string }
  >();
  for (const period of periods) {
    let rows: LeaderboardRow[];
    try {
      rows = await fetchBoard({
        period,
        orderBy: "PNL",
        maxEntries: perPeriod,
      });
    } catch (e) {
      console.warn(`[smartWallets] leaderboard ${period} failed:`, e);
      continue; // partial seeding beats no seeding
    }
    for (const r of rows) {
      if (r.vol <= 0) continue; // holding/redeem-only accounts carry no signal
      const wallet = r.proxyWallet.toLowerCase(); // defensive; don't rely on the fetcher
      const prev = merged.get(wallet);
      // PAIRED semantics: take pnl AND vol from the same (best-pnl) board.
      // Independently maxing pnl and vol across boards (old behavior) could
      // pair an ALL-board pnl with a WEEK-board vol — a ratio of nothing.
      if (!prev || r.pnl > prev.pnl) {
        merged.set(wallet, { pnl: r.pnl, vol: r.vol, source: "leaderboard" });
      }
    }
  }

  // Category sweep AFTER the global merge: global rows always win (their
  // account-wide pnl/vol must not be replaced by category-scoped figures).
  // A specialist topping several categories keeps its best-pnl category row —
  // the attribution follows the board that ranked it highest.
  const CATEGORY_PERIODS: LeaderboardPeriod[] = ["WEEK", "MONTH"];
  for (const category of categories) {
    for (const period of CATEGORY_PERIODS) {
      let rows: LeaderboardRow[];
      try {
        rows = await fetchBoard({
          period,
          orderBy: "PNL",
          maxEntries: perCategory,
          category,
        });
      } catch (e) {
        console.warn(
          `[smartWallets] category board ${category}/${period} failed:`,
          e,
        );
        continue;
      }
      for (const r of rows) {
        if (r.vol <= 0) continue;
        const wallet = r.proxyWallet.toLowerCase();
        const prev = merged.get(wallet);
        if (prev?.source === "leaderboard") continue; // global row wins
        if (!prev || r.pnl > prev.pnl) {
          merged.set(wallet, {
            pnl: r.pnl,
            vol: r.vol,
            source: `category:${category}`,
          });
        }
      }
    }
  }
  if (merged.size === 0) return { seeded: 0, enriched: 0, globalSeeded: 0 };

  // Settled-record enrichment for the biggest earners (bounded upstream cost;
  // getWalletStats caches per-wallet for a day so re-seeds are nearly free).
  const byPnl = [...merged.entries()].sort((a, b) => b[1].pnl - a[1].pnl);
  const enrichWallets = byPnl.slice(0, enrichTop).map(([w]) => w);
  const stats = await getWalletStats(db, enrichWallets, {
    concurrency: 3,
    ...(statsFetcher ? { fetcher: statsFetcher } : {}),
    nowSec,
  });

  const upsert = db.prepare(
    `INSERT INTO smart_wallets (address, score, realized_pnl, win_rate, roi, volume, consistency, is_whitelist, updated_at, source)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)
     ON CONFLICT(address) DO UPDATE SET
       score = excluded.score,
       realized_pnl = excluded.realized_pnl,
       win_rate = excluded.win_rate,
       roi = excluded.roi,
       volume = excluded.volume,
       updated_at = excluded.updated_at,
       source = COALESCE(source, excluded.source)`,
  );
  // Pre-read existing sources once: category rows must never overwrite a
  // leaderboard-history row (its account-wide pnl/vol would be replaced by
  // category-scoped figures while the source still claims 'leaderboard').
  const existingSource = new Map(
    (
      db.prepare("SELECT address, source FROM smart_wallets").all() as {
        address: string;
        source: string | null;
      }[]
    ).map((r) => [r.address.toLowerCase(), r.source]),
  );
  let enriched = 0;
  let categoryGated = 0;
  const tx = db.transaction(() => {
    for (const [wallet, lb] of merged) {
      const s = stats[wallet] ?? null;
      if (s) enriched++;
      if (lb.source.startsWith("category:")) {
        // Channel-③ quality gate. Pool membership IS the consensus whitelist,
        // and a category board's tail is NOT a quality bar (measured live:
        // culture WEEK #25 ≈ $1.9k pnl — 37-80x below the global boards'
        // #100). Category rows therefore pass the same track-record gate the
        // discovered channels do; the global boards' own top-100 bar stays
        // their own gate. Un-enriched rows fail closed (no stats, no entry).
        if (evaluateAdmission(s) !== "admit") {
          categoryGated++;
          continue;
        }
        // A stale global-board row outranks a category row: skip rather than
        // mix bases. It ages out in 30 days if it never re-boards.
        if (existingSource.get(wallet) === "leaderboard") continue;
      }
      // Prefer the wallet's authoritative net P/L (/v2/user-pnl, all-time) when
      // enriched; fall back to the merged leaderboard row's pnl when the wallet
      // is un-enriched OR its netPnl is null (PnL API failed on a truncated
      // record — see computeWalletStats). Both are net figures, so the profit
      // axis is consistent and never the truncation-inflated closed sum. NOTE:
      // "net" includes UNREALIZED, so a wallet riding a large paper gain now
      // scores on it (matches Polymarket's profile figure) — a deliberate shift
      // from the old settled-only enrichment, per the "净盈亏" product decision.
      const pnl = s?.netPnl ?? lb.pnl;
      const score = computeScore({
        pnl,
        vol: lb.vol,
        winRate: s?.winRate ?? null,
        // Enriched wallets score the efficiency axis on the settled roi
        // already computed by walletStats (consistent numerator/denominator);
        // computeScore falls back to the paired lb pnl/vol when roi is null.
        roi: s?.roi ?? null,
        truncated: s?.truncated ?? false,
      });
      upsert.run(
        wallet,
        score,
        pnl,
        s?.winRate ?? null,
        s?.roi ?? null,
        lb.vol,
        nowSec,
        lb.source,
      );
    }
    // Retention: auto-seeded wallets that haven't re-appeared on any board for
    // 30 days (a full MONTH-board cycle) age out — otherwise the pool only
    // grows and stale frozen scores dilute smartOnly/consensus. Runs only on a
    // successful seed (merged non-empty), so an API outage never mass-deletes.
    // Manual whitelist rows (is_whitelist=1) are permanent.
    db.prepare(
      "DELETE FROM smart_wallets WHERE is_whitelist = 0 AND (updated_at IS NULL OR updated_at < ?)",
    ).run(nowSec - STALE_AFTER_SEC);
  });
  tx();
  // Coverage matters: an un-enriched wallet scores with a NEUTRAL 0.5 win rate
  // on mark-to-market pnl, so low coverage silently dilutes the pool with
  // unrealized-gain whales. Log the ratio so a regression (e.g. walletStats
  // failures shrinking coverage) is visible straight from the seed logs.
  const specialists = [...merged.values()].filter((v) =>
    v.source.startsWith("category:"),
  ).length;
  const globalSeeded = merged.size - specialists;
  console.log(
    `[smartWallets] seeded ${merged.size} wallets · enrichment coverage ${enriched}/${merged.size}` +
      ` (${Math.round((enriched / merged.size) * 100)}%)` +
      (categories.length > 0
        ? ` · category specialists ${specialists - categoryGated} admitted / ${categoryGated} gated out`
        : ""),
  );
  return { seeded: merged.size, enriched, globalSeeded };
}

const STALE_AFTER_SEC = 30 * 86_400;

const SEED_DAY_KEY = "smart_seed_last_day";

const utcDay = (nowSec: number) =>
  new Date(nowSec * 1000).toISOString().slice(0, 10);

// Failed seeds retry WITHIN the day (bounded): a transient data-api outage at
// the daily trigger must not leave the whitelist stale — or EMPTY on a fresh
// install, where every consensus cycle then no-ops until the next UTC day.
const SEED_RETRY_DELAY_SEC = 15 * 60;
const SEED_MAX_ATTEMPTS_PER_DAY = 4; // initial try + 3 retries

// Marker stored under SEED_DAY_KEY. A plain "YYYY-MM-DD" value (also the
// legacy format) means the day's seed is claimed/succeeded; the JSON form
// records a failure and when a retry becomes allowed.
type SeedMarker = { day: string; failedAttempts: number; nextRetryTs: number };

function parseSeedMarker(value: string | null | undefined): SeedMarker | null {
  if (!value) return null;
  if (!value.startsWith("{")) {
    return { day: value, failedAttempts: 0, nextRetryTs: 0 };
  }
  try {
    const p = JSON.parse(value) as Partial<SeedMarker>;
    if (typeof p.day !== "string") return null;
    return {
      day: p.day,
      failedAttempts:
        typeof p.failedAttempts === "number" ? p.failedAttempts : 0,
      nextRetryTs: typeof p.nextRetryTs === "number" ? p.nextRetryTs : 0,
    };
  } catch {
    return null; // unparseable marker — treat as absent and re-seed
  }
}

// In-process guard so a retry-eligible marker (or a UTC day rollover) can't
// start a second seed while one is still running.
let seedInFlight = false;

// The engine serializes the daily discovery run behind the seed (both fire on
// the same UTC-midnight tick otherwise, stacking two enrichment fan-outs plus
// the settled-market sweep against data-api's rate budget while the 4s alert
// loop shares it).
export function isSeedInFlight(): boolean {
  return seedInFlight;
}

/**
 * Day-gated seeding: returns the seeding promise when a seed should run now,
 * null otherwise. The day marker is written BEFORE the async work starts —
 * this ordering is deliberate and must NOT move into a .then(): seeding takes
 * minutes (per-wallet /closed-positions enrichment) while the poll loop calls
 * this every ~4s, so a post-hoc marker would re-trigger the seed dozens of
 * times in parallel. The failure path (thrown error, or all boards down →
 * seeded 0) rewrites the marker with a retry timestamp instead of consuming
 * the day: retries are allowed after SEED_RETRY_DELAY_SEC, capped at
 * SEED_MAX_ATTEMPTS_PER_DAY per UTC day. Known tradeoff: a crash between
 * claim and failure-rewrite still consumes the day.
 */
export function maybeDailySeed(
  db: DB,
  opts: Parameters<typeof seedSmartWallets>[1] = {},
): Promise<SeedResult> | null {
  if (seedInFlight) return null;
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const today = utcDay(nowSec);
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(SEED_DAY_KEY) as { value: string | null } | undefined;
  const marker = parseSeedMarker(row?.value);
  let priorFailures = 0;
  if (marker?.day === today) {
    if (marker.failedAttempts === 0) return null; // claimed/succeeded today
    if (marker.failedAttempts >= SEED_MAX_ATTEMPTS_PER_DAY) return null;
    if (nowSec < marker.nextRetryTs) return null; // retry window not open yet
    priorFailures = marker.failedAttempts;
    console.log(
      `[smartWallets] retrying failed seed (attempt ${priorFailures + 1}/${SEED_MAX_ATTEMPTS_PER_DAY} today)`,
    );
  }
  const writeMarker = (value: string) =>
    db
      .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
      .run(SEED_DAY_KEY, value);
  // Claim first (see docstring); success keeps this plain-day marker.
  writeMarker(today);
  const recordFailure = (reason: string) => {
    const attempt = priorFailures + 1;
    writeMarker(
      JSON.stringify({
        day: today,
        failedAttempts: attempt,
        nextRetryTs: nowSec + SEED_RETRY_DELAY_SEC,
      } satisfies SeedMarker),
    );
    console.warn(
      `[smartWallets] seed failed (attempt ${attempt}/${SEED_MAX_ATTEMPTS_PER_DAY} today): ${reason} — ` +
        (attempt >= SEED_MAX_ATTEMPTS_PER_DAY
          ? "giving up until the next UTC day"
          : `retry allowed in ${SEED_RETRY_DELAY_SEC / 60} min`),
    );
  };
  seedInFlight = true;
  return seedSmartWallets(db, { ...opts, nowSec })
    .then((r) => {
      if (r.seeded === 0 || r.globalSeeded === 0) {
        // The GLOBAL boards all failed/empty (per-board warns already
        // logged). Checked on globalSeeded, not seeded: a surviving category
        // board must not mask a dead global backbone and consume the day.
        recordFailure("all global leaderboards empty or failed");
      }
      return r;
    })
    .catch((e) => {
      recordFailure(String(e));
      throw e; // callers keep their own failure logging
    })
    .finally(() => {
      seedInFlight = false;
    });
}

// Sync lookup for the alert engine / API routes: wallet(lowercased) -> tag.
export function getSmartTags(
  db: DB,
  wallets: string[],
): Record<string, SmartTag> {
  const distinct = [...new Set(wallets.map((w) => w.toLowerCase()))];
  if (distinct.length === 0) return {};
  const placeholders = distinct.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT address, score, win_rate, realized_pnl, is_whitelist
       FROM smart_wallets WHERE address IN (${placeholders})`,
    )
    .all(...distinct) as {
    address: string;
    score: number | null;
    win_rate: number | null;
    realized_pnl: number | null;
    is_whitelist: number;
  }[];
  const out: Record<string, SmartTag> = {};
  for (const r of rows) {
    out[r.address] = {
      score: r.score,
      winRate: r.win_rate,
      netPnl: r.realized_pnl,
      isWhitelist: !!r.is_whitelist,
    };
  }
  return out;
}

// Pool-status snapshot for the dashboard's smartOnly feedback: whitelist size
// plus the last-24h 🏆 alert count. Each count degrades to null INDEPENDENTLY
// (the alerts page opens a readonly db that may predate either table) so the
// alerts feed itself never breaks over a missing counter.
export interface SmartPoolStatus {
  smartWalletCount: number | null;
  smartAlerts24h: number | null;
}

export function getSmartPoolStatus(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
): SmartPoolStatus {
  let smartWalletCount: number | null = null;
  try {
    smartWalletCount = (
      db.prepare("SELECT COUNT(*) AS n FROM smart_wallets").get() as {
        n: number;
      }
    ).n;
  } catch (e) {
    console.warn("[smartWallets] pool-status wallet count failed:", e);
  }
  let smartAlerts24h: number | null = null;
  try {
    smartAlerts24h = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM alerts WHERE type = 'smart' AND created_at >= ?",
        )
        .get(nowSec - 86_400) as { n: number }
    ).n;
  } catch (e) {
    console.warn("[smartWallets] pool-status 24h alert count failed:", e);
  }
  return { smartWalletCount, smartAlerts24h };
}

// Full smart-wallet map (address -> tag) for consensus detection over a trade
// window. Table stays small (hundreds of rows), so loading it whole is cheap.
export function getAllSmartTags(db: DB): Map<string, SmartTag> {
  // LEFT JOIN: a pool wallet with no wallet_stats row (enrichment pending or
  // skipped) keeps full voting rights — disenfranchisement needs EVIDENCE of
  // market-making, not the absence of stats.
  // The all-in P/L joins on lower(address) (wallet_stats keys are lower case;
  // hand-added whitelist rows can be mixed case) so the pool table finds it
  // for every row. The markets_traded join is left exact on purpose: widening
  // it would change which members vote in consensus, a published signal.
  const rows = db
    .prepare(
      `SELECT sw.address, sw.score, sw.win_rate, sw.realized_pnl, sw.is_whitelist,
              ws.markets_traded, wsl.economic_pnl
       FROM smart_wallets sw
       LEFT JOIN wallet_stats ws ON ws.wallet = sw.address
       LEFT JOIN wallet_stats wsl ON wsl.wallet = lower(sw.address)`,
    )
    .all() as {
    address: string;
    score: number | null;
    win_rate: number | null;
    realized_pnl: number | null;
    is_whitelist: number;
    markets_traded: number | null;
    economic_pnl: number | null;
  }[];
  const out = new Map<string, SmartTag>();
  for (const r of rows) {
    out.set(r.address, {
      score: r.score,
      winRate: r.win_rate,
      netPnl: r.realized_pnl,
      isWhitelist: !!r.is_whitelist,
      isMarketMaker:
        r.markets_traded != null &&
        r.markets_traded >= MARKET_MAKER_MIN_MARKETS,
      economicPnl: r.economic_pnl,
    });
  }
  return out;
}
