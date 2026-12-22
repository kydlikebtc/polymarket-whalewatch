import type { DB } from "./db";
import { mapLimit } from "./mapLimit";
import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

const SORTED_PAGE = 10;
const PROBE_PAGE = 500;
const MAX_VERIFY_PROBES = 8;
// Empty pages that still carry a cursor, followed while looking for the sorted
// candidate. v2 may legally serve one (see readV2Page); more than a few in a
// row is not a wallet with no activity, it is an upstream we cannot read.
const MAX_EMPTY_PAGES = 3;

interface ActivityPage {
  timestamps: number[];
  nextCursor: string | null; // null = the walk is over
}

// One /v2/activity page. Two params carry the correctness:
//   - `start=1`: v2 floors an omitted `start` to three years back, which would
//     make every wallet older than that look exactly three years old and let
//     the end-probe below "prove" a wrong first timestamp. 1 = full history.
//   - `_cb` busts Cloudflare's per-URL cache: the v1 origin occasionally
//     returned MIS-SORTED responses and the CDN then served that bad payload
//     for the same URL indefinitely (verified live 2026-07-02). v2 ignores
//     unknown params, so the guard stays.
async function fetchActivityPage(
  wallet: string,
  filters: Record<string, string | number>,
  limit: number,
  cursor: string | null,
): Promise<ActivityPage> {
  const cb =
    Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  const url = dataApiV2PageUrl(
    "/activity",
    { user: wallet, start: 1, ...filters, _cb: cb },
    limit,
    cursor,
  );
  // Shared retry: /v2/activity is limited to 200 req/10s, and the scanner's
  // age badges fan out over many cold wallets at once (6 in flight). A 429
  // (with its Retry-After) is waited out instead of leaving the wallet
  // uncached for the next caller to pay for again.
  const res = await fetchWithRetry(url, {
    timeoutMs: 8000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "fetchFirstActivityTs",
  });
  if (!res.ok) throw new Error(`fetchActivityPage ${res.status}`);
  const page = readV2Page(await res.json());
  return {
    timestamps: page.rows
      .map((r) => (r as { timestamp?: unknown } | null)?.timestamp)
      .filter((t): t is number => typeof t === "number"),
    nextCursor: page.nextCursor,
  };
}

/**
 * First Polymarket activity timestamp (unix sec) for a wallet, or null if none.
 *
 * The API's sort has not always been trustworthy (on v1 the origin sometimes
 * ignored sortBy=TIMESTAMP and the CDN pinned the mis-sorted page), so the
 * sorted query only produces a CANDIDATE. The candidate is then VERIFIED with
 * the `end` filter: a finished, empty `end=candidate-1` walk proves nothing
 * older exists. If older rows do come back (the sort lied), we walk the
 * candidate down by min(timestamp) until the probe comes up empty.
 *
 * On v2 an EMPTY page that still carries a cursor is not proof of anything
 * (only `next_cursor: null` ends a walk), so both steps follow such a cursor
 * instead of reading the empty page as "nothing there".
 */
export async function fetchFirstActivityTs(
  wallet: string,
): Promise<number | null> {
  const sortedFilters = { sort_by: "TIMESTAMP", sort_direction: "ASC" };
  let sorted = await fetchActivityPage(
    wallet,
    sortedFilters,
    SORTED_PAGE,
    null,
  );
  for (
    let empty = 0;
    sorted.timestamps.length === 0 && sorted.nextCursor !== null;
    empty++
  ) {
    // Throwing keeps the wallet uncached (absent), rather than caching a
    // "verified empty" we never verified.
    if (empty >= MAX_EMPTY_PAGES) {
      throw new Error(
        `fetchFirstActivityTs ${MAX_EMPTY_PAGES} empty pages with a cursor`,
      );
    }
    sorted = await fetchActivityPage(
      wallet,
      sortedFilters,
      SORTED_PAGE,
      sorted.nextCursor,
    );
  }
  if (sorted.timestamps.length === 0) return null;
  let candidate = Math.min(...sorted.timestamps);
  let cursor: string | null = null;
  for (let i = 0; i < MAX_VERIFY_PROBES; i++) {
    // `end` is inclusive, hence candidate − 1. While a cursor is being
    // followed, `end` stays identical (a changed filter re-anchors the walk).
    const older = await fetchActivityPage(
      wallet,
      { end: candidate - 1 },
      PROBE_PAGE,
      cursor,
    );
    if (older.timestamps.length > 0) {
      candidate = Math.min(...older.timestamps);
      cursor = null; // re-anchor the probe below the new candidate
    } else if (older.nextCursor === null) {
      return candidate; // proven: nothing earlier exists
    } else {
      cursor = older.nextCursor; // empty mid-walk page: not proof yet
    }
  }
  // Hyperactive wallet + persistently lying sort: give the best (oldest seen)
  // candidate rather than nothing — an upper bound on the true age.
  console.warn(
    `[walletAge] first-ts unverified after ${MAX_VERIFY_PROBES} probes for ${wallet} — using best candidate`,
  );
  return candidate;
}

// Verified-empty cache TTL: a wallet with "no activity yet" can turn real any
// minute (it just traded — /activity may simply lag), so empty results are
// reused only briefly instead of being re-probed at FULL price (1 sorted page
// + up to MAX_VERIFY_PROBES) every single time the wallet appears.
const EMPTY_TTL_SEC = 3600;

// In-flight dedup across concurrent calls: the alert cycle's age filter and a
// wallet page opened at the same moment would otherwise EACH spend up to
// 1 + MAX_VERIFY_PROBES /activity requests on the same cold wallet. Keyed by
// lowercased wallet; entries drop once settled so failures retry next call.
const inFlightAges = new Map<string, Promise<number | null>>();

/**
 * Returns wallet(lowercased) -> firstTs with three distinct outcomes:
 *   number — verified first activity ts, persisted PERMANENTLY;
 *   null   — verified "no activity yet", persisted as a first_ts=NULL row and
 *            reused for EMPTY_TTL_SEC (then re-probed);
 *   ABSENT — the lookup THREW (timeout/5xx): never persisted and never
 *            reported as null, so callers can tell "fetch failed, retry later"
 *            from "verified empty" (the alert engine defers on absent).
 * Misses are fetched with a concurrency cap; concurrent calls share one
 * in-flight fetch per wallet. `fetcher`/`nowSec`/`inFlight` are injectable
 * for tests.
 */
export async function getWalletAges(
  db: DB,
  wallets: string[],
  opts: {
    concurrency?: number;
    fetcher?: (w: string) => Promise<number | null>;
    nowSec?: number;
    inFlight?: Map<string, Promise<number | null>>;
  } = {},
): Promise<Record<string, number | null>> {
  const {
    concurrency = 6,
    fetcher = fetchFirstActivityTs,
    nowSec = Math.floor(Date.now() / 1000),
    inFlight = inFlightAges,
  } = opts;
  const distinct = [...new Set(wallets.map((w) => w.toLowerCase()))];
  const sel = db.prepare(
    "SELECT first_ts, fetched_at FROM wallet_age WHERE wallet = ?",
  );
  const ins = db.prepare(
    "INSERT OR REPLACE INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
  );
  const result: Record<string, number | null> = {};
  const misses: string[] = [];
  for (const w of distinct) {
    const row = sel.get(w) as
      { first_ts: number | null; fetched_at: number | null } | undefined;
    if (row && row.first_ts !== null) {
      result[w] = row.first_ts; // a real first_ts never changes → permanent
    } else if (row && nowSec - (row.fetched_at ?? 0) < EMPTY_TTL_SEC) {
      result[w] = null; // verified-empty, still fresh
    } else {
      misses.push(w); // uncached, or a verified-empty row past its TTL
    }
  }
  // ok:false = the fetch THREW — kept apart from a successful "no activity"
  // (ok:true, ts:null) so only real failures stay uncached and absent.
  const fetched = await mapLimit(misses, concurrency, async (w) => {
    let p = inFlight.get(w);
    if (!p) {
      p = fetcher(w);
      inFlight.set(w, p);
      // Settle-time cleanup; the leading catch keeps a rejected fetch from
      // surfacing as unhandled here (every awaiter handles it below).
      p.catch(() => {}).finally(() => inFlight.delete(w));
    }
    try {
      return { ok: true as const, ts: await p };
    } catch (e) {
      console.warn(`[walletAge] first-ts lookup failed for ${w}:`, e);
      return { ok: false as const };
    }
  });
  misses.forEach((w, idx) => {
    const f = fetched[idx];
    if (!f.ok) return; // failed lookup: uncached AND absent from the result
    ins.run(w, f.ts, nowSec); // persists verified-empty (ts=null) rows too
    result[w] = f.ts;
  });
  return result;
}
