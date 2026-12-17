import { recordLatency } from "./alertLatency";
import { ALERT_MARKET_EXPR, type DB } from "./db";
import type { Trade } from "./types";
import type { AlertConditions } from "./alertConditions";
import type { MarketMeta } from "./gamma";
import { tradeMarketContext } from "./gamma";
import type { EventCategory } from "./eventCategory";
import { categoriesForChunked, gamePhaseFromMeta } from "./gamePhaseRead";
import { selectNewTrades } from "./poll";
import { dedupKey, notionalUsd } from "./trades";
import {
  buyReturn,
  formatAddAlert,
  formatLargeTradeAlert,
  type AddAlertInput,
  type SmartTagLabel,
  type WalletRecordLabel,
} from "./alert";
import { readWalletRecordLabel } from "./walletStats";
import { replayKnownUsd, shouldNotifyAdd } from "./orders/tiers";
import { esc, usd } from "./tgFormat";
import { isPermanentSendError } from "./telegram";
import { pushRecordLine } from "./orders/mainBasis";
import { detectHedgeLeg, getHedgeTagPush, hedgeNoteLine } from "./hedgeLegs";
import {
  verdictPushLine,
  type FollowVerdictPass,
  type GroupVerdict,
} from "./followVerdict";
import {
  markSeen,
  markSeenBatch,
  recordAlert,
  seenKeySet,
  unmarkSeen,
} from "./seen";

// A trade whose wallet-age lookup keeps FAILING is deferred (retried next
// cycle, not marked seen) for this many consecutive cycles before being given
// up with a warn — a persistent /activity outage must not pin the same trades
// in the retry path forever.
export const MAX_AGE_LOOKUP_CYCLES = 5;

// Telegram channel throttle: minimum gap between pushes inside one cycle
// (~18 msgs/min leaves margin under Telegram's ~20/min channel limit) and the
// per-cycle push cap. Pushes beyond the cap are folded into ONE summary
// message — every folded match is still recorded to `alerts`, so no detail is
// lost, only the individual push.
export const SEND_MIN_GAP_MS = 3200;
export const MAX_PUSHES_PER_CYCLE = 15;

// S2: how far back a cooldown-suppressed group looks for its key's earlier
// fills (same wallet, outcome token, side) when deciding on a 加码 push.
export const ADD_WINDOW_HOURS = 6;

// S5: the longest a push waits for its wallet's age (the 🆕 新钱包 line) when
// the age condition did not already look it up. The lookup starts before the
// throttle gap, so it mostly hides inside it; past the deadline the push goes
// out without the line.
export const NEW_WALLET_AGE_WAIT_MS = 1500;

// Cross-cycle retry ledger for the age-deferred path: dedupKey -> consecutive
// cycles the wallet-age lookup has failed. Module-level because runAlertCycle
// itself is stateless between cycles; injectable per-call for tests. Entries
// are removed on resolution or give-up, so the map stays tiny.
const defaultAgeRetries = new Map<string, number>();

export interface EngineDeps {
  db: DB;
  fetchTrades: () => Promise<Trade[]>;
  conditions: AlertConditions;
  // ageDays by lowercased wallet. Semantics: number = known age; null =
  // VERIFIED "no activity yet" (deterministic drop); ABSENT = the lookup
  // FAILED (trade is deferred and re-evaluated next cycle, see the age
  // filter). Only called when an age cap is set.
  getAges: (wallets: string[]) => Promise<Record<string, number | null>>;
  // Retry ledger for failed age lookups (see defaultAgeRetries above).
  ageRetries?: Map<string, number>;
  // Smart-wallet tags by lowercased wallet (sync SQLite lookup). Absent entries
  // mean "not smart". When the dep itself is undefined, no tagging happens and
  // smartOnly matches nothing (there is no whitelist to match against).
  // SmartTagLabel is the label-facing slice (score/winRate/netPnl) —
  // smartWallets.getSmartTags already returns a superset, zero extra queries.
  getSmart?: (wallets: string[]) => Record<string, SmartTagLabel | undefined>;
  // Batched, cached market metadata by conditionId (gamma). Powers the
  // maxHoursToEnd condition and the context line on fired alerts. Optional:
  // without it alerts fire un-enriched and maxHoursToEnd matches nothing.
  getMarketMeta?: (
    conditionIds: string[],
  ) => Promise<Record<string, MarketMeta>>;
  // Optional Telegram push; when undefined, matches are still recorded to SQLite.
  send?: (html: string) => Promise<void>;
  // Only consider trades with timestamp >= this (prevents replaying historical backlog).
  minTimestamp: number;
  // Injectable clock (unix sec) for hoursToEnd math; defaults to Date.now().
  nowSec?: number;
  // Deployed dashboard base URL, forwarded into the push's 🎯 card link.
  publicUrl?: string;
  // Push-throttle knobs (defaults SEND_MIN_GAP_MS / MAX_PUSHES_PER_CYCLE) and
  // an injectable sleep — tests override these to avoid real multi-second waits.
  sendMinGapMs?: number;
  maxPushesPerCycle?: number;
  sleep?: (ms: number) => Promise<void>;
  // Deadline for the per-push wallet-age lookup (default
  // NEW_WALLET_AGE_WAIT_MS).
  ageWaitMs?: number;
  // 拆单聚合 S10: told about every fill this cycle records to `alerts`, at
  // the recordAlert call itself, so the order engine can mark it as its
  // order's anchor. Optional; a throwing callback is logged and never
  // affects the cycle.
  onMatched?: (t: Trade, type: "large" | "smart") => void;
  // 结论进推送(Y21,T10):config verdict_push 开着时由 worker 给(lib/followVerdict.ts 的
  // FollowVerdictPass)。推送前给买入组下结论,消息多一行「🧭 跟单参考」,结论随提醒行落表;没给(开关关着)
  // 时这一步不存在,消息逐字节不变。
  verdicts?: Pick<FollowVerdictPass, "judgeGroup" | "recordGroup">;
}

/**
 * One conditional matching cycle. Returns the number of alerts fired.
 *
 * Pipeline (cheap filters first, then the network-bound age filter):
 *  1. disabled → 0.
 *  2. fetch → drop already-seen (batched IN(...) check) → seed pre-window
 *     backlog (< minTimestamp) as seen ONCE instead of re-checking it forever.
 *  3. amount / side / price-band filters (pure, no I/O).
 *  4. age filter (only if maxAgeDays set): fetch ages for survivor wallets, keep
 *     wallets with a finite ageDays <= cap. Verified-empty (null) and older
 *     wallets are dropped; FAILED lookups (absent) are DEFERRED — excluded from
 *     this cycle and the seen sweep, retried next cycle, given up with a warn
 *     after MAX_AGE_LOOKUP_CYCLES consecutive failures.
 *  5. group the matches by (wallet, outcome token, side) — one group per key
 *     per cycle, ordered by first fill (S1). For each group: CLAIM every fill
 *     via markSeen (cross-process lock; a lost claim leaves that fill to the
 *     other process), then push ONE message carrying the group's total,
 *     average price and fill count; each fill still records its own alerts
 *     row. A TRANSIENT send failure (5xx/network/429 exhausted) rolls back
 *     the whole group's claims and rethrows so it retries next cycle as one
 *     push (at-least-once), while a PERMANENT failure (non-429 4xx even after
 *     the plain-text downgrade) KEEPS the claims and records without a push so
 *     a poison message can't jam the pipeline. With a cooldown configured, a
 *     group for a (wallet, market) that already pushed inside the window is
 *     recorded WITHOUT a push; if the key's running total over the last
 *     ADD_WINDOW_HOURS crosses the next tier, a standalone 加码 goes out
 *     instead (S2, best effort). Pushes are throttled (SEND_MIN_GAP_MS apart,
 *     at most MAX_PUSHES_PER_CYCLE messages per cycle); over-cap groups fold
 *     into one summary push.
 *  6. mark EVERY evaluated `fresh` trade seen (one transaction) so it isn't
 *     re-evaluated next cycle.
 *
 * NOTE: condition changes apply only to trades arriving AFTER the change — trades
 * already marked seen are never re-evaluated against new conditions.
 */
export async function runAlertCycle(deps: EngineDeps): Promise<number> {
  const {
    db,
    fetchTrades,
    conditions,
    getAges,
    ageRetries = defaultAgeRetries,
    getSmart,
    getMarketMeta,
    send,
    minTimestamp,
    nowSec = Math.floor(Date.now() / 1000),
    publicUrl,
    sendMinGapMs = SEND_MIN_GAP_MS,
    maxPushesPerCycle = MAX_PUSHES_PER_CYCLE,
    sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    ageWaitMs = NEW_WALLET_AGE_WAIT_MS,
    onMatched,
    verdicts,
  } = deps;
  // The push moment on the cycle's clock: nowSec plus the real seconds spent
  // since the cycle began (upstream fetches, enrichment, throttle waits). Only
  // the 「成交于 N 前」 line (S3) reads it; every rule keeps the fixed nowSec.
  const cycleStartMs = Date.now();
  const sendNowSec = () =>
    nowSec + Math.max(0, Math.floor((Date.now() - cycleStartMs) / 1000));

  if (!conditions.enabled) return 0;

  const fetched = await fetchTrades();
  // 提醒延迟（Y25）：这一轮读完成交流的时刻 = 「读到」。
  const seenAtSec = sendNowSec();
  // Batched seen check (one IN(...) query per ~900 keys instead of a point
  // query per row); selectNewTrades then drops seen rows and sorts oldest-first.
  const seenKeys = seenKeySet(
    db,
    fetched.map((t) => dedupKey(t)),
  );
  let fresh = selectNewTrades(fetched, (k) => seenKeys.has(k));
  // Timestamp gate: trades older than minTimestamp are historical backlog —
  // never alerted, but seeded as seen ONCE. Without the seed the same backlog
  // rows would be re-fetched and re-checked every cycle until they age out of
  // the /trades page.
  const backlog = fresh.filter((t) => t.timestamp < minTimestamp);
  fresh = fresh.filter((t) => t.timestamp >= minTimestamp);
  if (backlog.length > 0) {
    markSeenBatch(
      db,
      backlog.map((t) => ({ key: dedupKey(t), ts: t.timestamp })),
    );
    console.log(
      `[alertEngine] seeded ${backlog.length} pre-window trade(s) as seen (minTimestamp=${minTimestamp})`,
    );
  }

  const minPrice = conditions.minPrice ?? 0;
  const maxPrice = conditions.maxPrice ?? 1;

  // Cheap, pure filters first.
  let survivors = fresh.filter((t) => {
    if (notionalUsd(t) < conditions.minUsd) return false;
    if (conditions.side !== "ALL" && t.side !== conditions.side) return false;
    if (t.price < minPrice || t.price > maxPrice) return false;
    return true;
  });

  // Smart-wallet tagging (cheap sync SQLite lookup) — used both for the
  // smartOnly filter and for the 🏆 tag / type='smart' on fired alerts.
  const smartTags = getSmart
    ? getSmart([...new Set(survivors.map((t) => t.proxyWallet.toLowerCase()))])
    : {};
  if (conditions.smartOnly) {
    const evaluated = survivors.length;
    survivors = survivors.filter((t) => smartTags[t.proxyWallet.toLowerCase()]);
    // smartOnly's failure mode is SILENCE (empty whitelist, or thresholds
    // starving the whitelist∩large-trade intersection to zero), which looks
    // exactly like "no signal". Log the hit ratio whenever there were
    // candidates so the two cases are tellable apart from the engine logs.
    if (evaluated > 0) {
      console.log(
        `[alertEngine] smartOnly: ${survivors.length}/${evaluated} candidate trade(s) from whitelist wallets` +
          ` (whitelist-tagged wallets in batch: ${Object.keys(smartTags).length})`,
      );
    }
  }

  // Address-age filter (network-bound) — only when a cap is set and survivors
  // remain. maxAgeDays exists to catch NEW wallets, exactly the ones that are
  // always a cold-cache live /activity fetch — so a wallet ABSENT from `ages`
  // (lookup FAILED: timeout/5xx, walletAge leaves failures uncached and
  // unreported) must not be a permanent drop. Those trades are DEFERRED like
  // missing market meta below: excluded from this cycle AND from the markSeen
  // sweep so they re-evaluate next cycle; after MAX_AGE_LOOKUP_CYCLES
  // consecutive failures the trade is given up (falls through to the sweep)
  // with a warn. `null` = VERIFIED no activity → deterministic drop.
  // The age filter's answers, kept for the 🆕 line (S5) so a push never looks
  // the same wallet up twice. null = the condition is off.
  let knownAges: Record<string, number | null> | null = null;
  if (conditions.maxAgeDays != null && survivors.length > 0) {
    const cap = conditions.maxAgeDays;
    const wallets = [
      ...new Set(survivors.map((t) => t.proxyWallet.toLowerCase())),
    ];
    const ages = await getAges(wallets);
    knownAges = ages;
    const ageDeferred = new Set<string>();
    survivors = survivors.filter((t) => {
      const w = t.proxyWallet.toLowerCase();
      const k = dedupKey(t);
      const age = ages[w];
      if (age === undefined) {
        const attempts = (ageRetries.get(k) ?? 0) + 1;
        if (attempts >= MAX_AGE_LOOKUP_CYCLES) {
          ageRetries.delete(k);
          console.warn(
            `[alertEngine] age lookup failed ${attempts} cycle(s) for ${k} (wallet=${w}) — giving up, trade dropped`,
          );
          return false; // stays in `fresh` → the sweep marks it seen for good
        }
        ageRetries.set(k, attempts);
        ageDeferred.add(k);
        return false;
      }
      ageRetries.delete(k); // resolved (real ts or verified-empty)
      // Drop verified-no-activity (null) and wallets older than the cap.
      return typeof age === "number" && Number.isFinite(age) && age <= cap;
    });
    if (ageDeferred.size > 0) {
      fresh = fresh.filter((t) => !ageDeferred.has(dedupKey(t)));
      console.log(
        `[alertEngine] age lookup failed for ${ageDeferred.size} trade(s) — deferred to next cycle (not marked seen)`,
      );
    }
  }

  // Market-context enrichment (batched + cached upstream). Fetched once for
  // the surviving conditionIds; failures degrade to an empty map so alerts
  // still fire un-enriched.
  let metaByCid: Record<string, MarketMeta> = {};
  if (getMarketMeta && survivors.length > 0) {
    try {
      metaByCid = await getMarketMeta([
        ...new Set(survivors.map((t) => t.conditionId)),
      ]);
    } catch (e) {
      console.warn("[alertEngine] market meta enrichment failed:", e);
    }
  }

  // Pre-settlement-rush condition: only fire within N hours of market end.
  // KNOWN meta with no usable end time (closed market / missing endDate) is a
  // deterministic drop. MISSING meta (cold cache + transient gamma failure) is
  // DEFERRED instead: the trade is excluded from this cycle AND from the
  // markSeen sweep below, so it re-evaluates next cycle once meta resolves —
  // a transient gamma blip must not permanently swallow a matching trade.
  if (conditions.maxHoursToEnd != null) {
    const cap = conditions.maxHoursToEnd;
    const deferred = new Set<string>();
    survivors = survivors.filter((t) => {
      const meta = metaByCid[t.conditionId];
      if (!meta) {
        deferred.add(dedupKey(t));
        return false;
      }
      const ctx = tradeMarketContext(notionalUsd(t), meta, nowSec);
      return ctx?.hoursToEnd != null && ctx.hoursToEnd <= cap;
    });
    if (deferred.size > 0) {
      fresh = fresh.filter((t) => !deferred.has(dedupKey(t)));
    }
  }

  // --- Per-(wallet, market) push cooldown --------------------------------
  // Production-measured noise: one wallet re-firing on one market was 14.2%
  // of all pushes. Inside the cooldown window only the FIRST push goes out;
  // later matches are still claimed + recorded (they ARE alerts), just not
  // sent. The recent-alert probe walks the created_at index over the small
  // window and matches wallet/market via json_extract — payload has no
  // dedicated columns, but the window keeps the scan tiny. Push-only concern:
  // without a `send` there is nothing to suppress.
  const cooldownSec = Math.max(0, conditions.cooldownMinutes ?? 0) * 60;
  const cooldownActive = cooldownSec > 0 && !!send;
  const cooldownKey = (t: Trade) =>
    `${t.proxyWallet.toLowerCase()}:${t.conditionId}`;
  // Matches per cooldown key among THIS cycle's survivors: a pushed group's
  // note counts the ones outside the group (other outcome or side on the same
  // market), which the cooldown records without a push.
  const burstCount = new Map<string, number>();
  if (cooldownActive) {
    for (const t of survivors) {
      const ck = cooldownKey(t);
      burstCount.set(ck, (burstCount.get(ck) ?? 0) + 1);
    }
  }
  const recentAlertStmt = cooldownActive
    ? db.prepare(
        `SELECT COUNT(*) AS n FROM alerts
          WHERE created_at >= ?
            AND type IN ('large','smart')
            AND lower(json_extract(payload, '$.proxyWallet')) = ?
            AND json_extract(payload, '$.conditionId') = ?`,
      )
    : null;
  // S2 (加码 inside the cooldown): the group key's ledger rows inside the add
  // window — same wallet, outcome token and side. Walks idx_alerts_market
  // (ALERT_MARKET_EXPR must match the index verbatim) for the one market and
  // filters on the payload; only read for suppressed groups.
  const addLedgerStmt = cooldownActive
    ? db.prepare(
        `SELECT created_at AS ts,
                json_extract(payload, '$.size') AS size,
                json_extract(payload, '$.price') AS price
           FROM alerts
          WHERE ${ALERT_MARKET_EXPR} = ?
            AND created_at >= ?
            AND type IN ('large','smart')
            AND lower(json_extract(payload, '$.proxyWallet')) = ?
            AND json_extract(payload, '$.asset') = ?
            AND json_extract(payload, '$.side') = ?`,
      )
    : null;
  const pushedThisCycle = new Set<string>();
  let suppressedCount = 0;

  // --- Push throttle state (one cycle's scope) ----------------------------
  // Attempts (not just successes) are what consume Telegram API budget, so the
  // cap counts every push try — one per message, however many fills a group
  // carries. The gap sleep sits between claim and send — the claim rollback on
  // transient failure still works; the documented crash-between-claim-and-send
  // tradeoff merely widens by the gap. The final markSeenBatch sweep runs
  // after the loop regardless (transient send errors rethrow, everything else
  // falls through).
  let lastPushAtMs = 0;
  let pushAttempts = 0;
  const overflow: { usd: number; title: string; fills: number }[] = [];
  // A message may be given as a builder, run after the gap wait, so copy that
  // depends on the send moment (S3's 「成交于 N 前」) counts the wait too and
  // a lookup started before the wait (S5's wallet age) can finish during it.
  const throttledSend = async (
    msg: string | (() => string | Promise<string>),
  ) => {
    if (!send) return;
    const wait =
      lastPushAtMs === 0 ? 0 : sendMinGapMs - (Date.now() - lastPushAtMs);
    if (wait > 0) await sleep(wait);
    try {
      await send(typeof msg === "function" ? await msg() : msg);
    } finally {
      lastPushAtMs = Date.now();
      pushAttempts++;
    }
  };

  // 体育相位(U13)要事件分类:只读本地 event_category,一轮查一次。读失败不挡告警,
  // 只是这一轮的卡上没有「赛前 / 赛中」那一行。
  let catsBySlug: Record<string, EventCategory> = {};
  if (survivors.length > 0) {
    try {
      catsBySlug = categoriesForChunked(
        db,
        survivors.map((t) => t.eventSlug),
      );
    } catch (e) {
      console.warn("[alertEngine] event category read failed:", e);
    }
  }
  // Market context for an amount on a fill's market; 赛前 / 赛中 judged at that
  // fill's own trade time, never the push time.
  const contextFor = (t: Trade, amountUsd: number) => {
    const meta = metaByCid[t.conditionId];
    const base = tradeMarketContext(amountUsd, meta, nowSec);
    return base
      ? {
          ...base,
          gamePhase: gamePhaseFromMeta(
            meta,
            catsBySlug[t.eventSlug],
            t.timestamp,
          ),
        }
      : null;
  };

  // S4 / S14: the pushing wallet's wallet_stats row, read from the table only
  // (never upstream), whatever its age, smart list or not: a smart tag's
  // sample, or an off-list wallet's 「钱包战绩 · …」 line, plus the
  // market-maker line for either. A failed read costs those lines, not the
  // push: the tag falls back to the list's win rate.
  const walletRecordFor = (wallet: string): WalletRecordLabel | null =>
    readWalletRecordLabel(db, wallet);

  // S5: the pushed wallet's age in days for the 🆕 line. The age condition's
  // answers are reused when it ran; otherwise each wallet that pushes is
  // looked up once per cycle, waiting at most ageWaitMs. undefined = unknown
  // (failed or late): the line is left out, the push is never held longer.
  const ageLookups = new Map<string, Promise<number | null | undefined>>();
  const ageFor = (wallet: string): Promise<number | null | undefined> => {
    if (knownAges) return Promise.resolve(knownAges[wallet]);
    let p = ageLookups.get(wallet);
    if (!p) {
      p = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(undefined), ageWaitMs);
        Promise.resolve()
          .then(() => getAges([wallet]))
          .then((r) => resolve(r?.[wallet]))
          .catch((e) => {
            console.warn(
              `[alertEngine] age lookup for the 🆕 line failed (${wallet}):`,
              e,
            );
            resolve(undefined);
          })
          .finally(() => clearTimeout(timer));
      });
      ageLookups.set(wallet, p);
    }
    return p;
  };

  // --- S1: one push per same-cycle group ----------------------------------
  // One decision is often split across transactions (the 12-03 sample: 35
  // alertable fills were 25 orders). Fills caught in the same cycle for the
  // same wallet, outcome token and side push as ONE message carrying the
  // total, the average price and the fill count. Each fill still claims and
  // records its own alerts row with an unchanged payload, so ledger readers
  // see no difference; only the push is shared. conditionId sits in the key
  // so a group can never span two cooldown keys (a token has one market).
  // survivors are oldest-first, so groups come out ordered by first fill.
  const groups = new Map<string, Trade[]>();
  for (const t of survivors) {
    const gk = `${t.proxyWallet.toLowerCase()}:${t.conditionId}:${t.asset}:${t.side}`;
    const members = groups.get(gk);
    if (members) members.push(t);
    else groups.set(gk, [t]);
  }

  let fired = 0;
  for (const members of groups.values()) {
    // Claim-then-send: markSeen's INSERT OR IGNORE is the cross-process
    // preemption lock — with the embedded engine AND the standalone worker on
    // one db, both pass their seen check for the same trade and would each
    // push without it. changes === 0 → the other process claimed first, and
    // that fill is its to push and record. Every fill is claimed before the
    // group's one push.
    const claimed: Trade[] = [];
    for (const t of members) {
      const k = dedupKey(t);
      if (markSeen(db, k, t.timestamp).changes === 0) {
        console.log(`[alertEngine] skip ${k}: claimed by another process`);
        continue;
      }
      claimed.push(t);
    }
    if (claimed.length === 0) continue;
    const first = claimed[0];
    const head = dedupKey(first);
    const wallet = first.proxyWallet.toLowerCase();
    const smart = smartTags[wallet];
    const ck = cooldownKey(first);
    let groupUsd = 0;
    let groupShares = 0;
    let lastTs = first.timestamp;
    for (const t of claimed) {
      groupUsd += notionalUsd(t);
      groupShares += t.size;
      if (t.timestamp > lastTs) lastTs = t.timestamp;
    }

    // Cooldown disposition BEFORE the push, once per group (every fill shares
    // the key): a suppressed group is recorded below exactly like a pushed
    // one — only the Telegram send is skipped.
    let suppress = false;
    // 这一组的提醒发出去的时刻（Y25 延迟量测）；没发（冷却、超上限、发送失败）是 null。
    let sentAtSec: number | null = null;
    // T10:推送前下的结论(开关关着、卖出、没读到都是 null),入库后跟着提醒行落表。
    let groupVerdict: GroupVerdict | null = null;
    if (recentAlertStmt) {
      if (pushedThisCycle.has(ck)) {
        suppress = true;
      } else {
        const { n } = recentAlertStmt.get(
          nowSec - cooldownSec,
          wallet,
          first.conditionId,
        ) as { n: number };
        suppress = n > 0;
      }
      if (suppress) {
        suppressedCount += claimed.length;
        console.log(
          `[alertEngine] cooldown: record-only for ${claimed.length} fill(s) from ${head} (wallet=${wallet} market=${first.conditionId} window=${conditions.cooldownMinutes}min)`,
        );
      }
    }
    if (send && !suppress) {
      if (pushAttempts >= maxPushesPerCycle) {
        // Cap hit: fold into the one summary push below. The group is still
        // claimed + recorded like every other — only its push is replaced.
        overflow.push({
          usd: groupUsd,
          title: first.title,
          fills: claimed.length,
        });
      } else {
        try {
          // Engine-composed extras (need db/cycle state), placed by the
          // formatter in their proper sections: the wallet's 📐 record joins
          // the credentials block, the cooldown note the context block. The
          // note counts only this wallet's other fills on the market.
          const others =
            (burstCount.get(ck) ?? members.length) - members.length;
          // S3: the return line over the group's fills with the market's fee
          // facts (missing meta → 「未计手续费」); buys only.
          const ret =
            first.side === "SELL"
              ? null
              : buyReturn(claimed, metaByCid[first.conditionId]);
          // S4 / S5 / S14: the wallet's wallet_stats row (smart tag sample,
          // off-list record and market-maker lines) and the 🆕 line. The age
          // lookup starts now and runs through the throttle gap.
          const walletRecord = walletRecordFor(wallet);
          const age = ageFor(wallet);
          // W20:/manage 打开「对冲腿」开关时,买入前已经押了反向腿的加一行(默认关)。
          const hedgeNote = hedgeNoteFor(db, first);
          // T10:读盘口和钱包年龄一样在节流间隔里并行跑;出错当没读到。
          const verdictP =
            verdicts && first.side === "BUY" && groupShares > 0
              ? verdicts
                  .judgeGroup(
                    {
                      kind: smart ? "smart" : "large",
                      conditionId: first.conditionId,
                      asset: first.asset,
                      wallet: wallet.toLowerCase(),
                      outcomeIndex: first.outcomeIndex,
                      ts: lastTs,
                      vwap: groupUsd / groupShares,
                    },
                    nowSec,
                  )
                  .catch((e: unknown) => {
                    console.warn(
                      "[alertEngine] verdict failed:",
                      e instanceof Error ? e.message : e,
                    );
                    return null;
                  })
              : null;
          await throttledSend(async () => {
            const walletAgeDays = await age;
            groupVerdict = verdictP ? await verdictP : null;
            const verdictLine = groupVerdict
              ? (verdictPushLine(groupVerdict.result) ?? undefined)
              : undefined;
            return formatLargeTradeAlert(
              first,
              smart,
              contextFor(first, groupUsd),
              {
                publicUrl,
                recordLine:
                  pushRecordLine(db, first.proxyWallet, nowSec) ?? undefined,
                burstNote:
                  others > 0
                    ? `⏳ 该钱包本轮在此市场另有 ${others} 笔，冷却 ${conditions.cooldownMinutes} 分钟内仅入库`
                    : undefined,
                group: {
                  fills: claimed.length,
                  usd: groupUsd,
                  shares: groupShares,
                },
                ret,
                lagSec: sendNowSec() - lastTs,
                walletRecord,
                walletAgeDays,
                hedgeNote,
                verdictLine,
              },
            );
          });
          sentAtSec = sendNowSec();
          pushedThisCycle.add(ck);
        } catch (e) {
          if (isPermanentSendError(e)) {
            // Poison message (Telegram 4xx after the plain-text downgrade):
            // retrying can never succeed, so KEEP the claims, record the
            // group below and keep the pipeline moving — rolling back would
            // pin this oldest-first head group in front of every later alert.
            console.error(
              `[alertEngine] permanent send failure for ${head} (${claimed.length} fill(s)) — keeping claims, recorded without push:`,
              e,
            );
          } else {
            // Transient (5xx/network/429 exhausted): roll back the whole
            // group's claims so it retries next cycle as one push
            // (at-least-once). Known tradeoff: a crash BETWEEN claim and send
            // loses that one push.
            for (const t of claimed) unmarkSeen(db, dedupKey(t));
            throw e;
          }
        }
      }
    }

    // S2: a suppressed group whose key's running total crossed the next tier
    // gets a standalone 加码. Decided BEFORE the group's own rows land, so
    // the replay sees only earlier fills. The group is already claimed here,
    // so a failed ledger read must not abort the cycle before its rows are
    // recorded: best effort, like the add push itself.
    let add: AddAlertInput | null = null;
    if (suppress) {
      try {
        add = addAlertFor(first, groupUsd, groupShares, !!smart);
      } catch (e) {
        console.error(
          `[alertEngine] 加码 check failed for ${head} (skipped, group still recorded):`,
          e,
        );
      }
    }

    for (const t of claimed) {
      // Each fill's row keeps its own amount in marketCtx: the ledger is per
      // fill, exactly as before the grouping.
      const ctx = contextFor(t, notionalUsd(t));
      recordAlert(
        db,
        smart ? "smart" : "large",
        dedupKey(t),
        // params (P0.3): freeze the conditions that produced this alert —
        // without the snapshot, every threshold tweak silently
        // re-contextualizes the whole alert history and hit-rate stats become
        // unattributable.
        JSON.stringify({
          ...(ctx ? { ...t, marketCtx: ctx } : t),
          params: conditions,
        }),
        t.timestamp,
      );
      fired++;
      if (onMatched) {
        try {
          onMatched(t, smart ? "smart" : "large");
        } catch (e) {
          console.error(
            `[alertEngine] onMatched failed for ${dedupKey(t)} (alert recorded, order engine only):`,
            e,
          );
        }
      }
    }

    if (groupVerdict && verdicts) {
      try {
        const idOf = db.prepare(
          "SELECT id FROM alerts WHERE type = ? AND dedup_key = ?",
        );
        const fills: { alertId: number; price: number }[] = [];
        for (const t of claimed) {
          const row = idOf.get(smart ? "smart" : "large", dedupKey(t)) as
            | { id: number }
            | undefined;
          if (row) fills.push({ alertId: row.id, price: t.price });
        }
        verdicts.recordGroup(groupVerdict, fills, nowSec);
      } catch (e) {
        console.warn(
          "[alertEngine] verdict record failed:",
          e instanceof Error ? e.message : e,
        );
      }
    }

    if (sentAtSec != null) {
      const row = db
        .prepare(
          "SELECT id FROM alerts WHERE dedup_key = ? ORDER BY id DESC LIMIT 1",
        )
        .get(head) as { id: number } | undefined;
      recordLatency(db, {
        alertId: row?.id ?? null,
        alertKey: head,
        kind: smart ? "smart" : "large",
        outlet: "telegram",
        tradeTs: lastTs,
        seenAt: seenAtSec,
        sentAt: sentAtSec,
      });
    }

    if (add) {
      // Best effort: the group is claimed + recorded above, so a failed add is
      // logged and dropped — never rolled back, never retried. It takes a
      // slot of the push cap; with the cap used up it is dropped, not folded.
      if (pushAttempts >= maxPushesPerCycle) {
        console.log(
          `[alertEngine] push cap ${maxPushesPerCycle} used up — 加码 for ${head} dropped (all recorded)`,
        );
      } else {
        try {
          await throttledSend(formatAddAlert(add, { publicUrl }));
        } catch (e) {
          console.error(
            `[alertEngine] 加码 send failed for ${head} (best effort, nothing rolled back):`,
            e,
          );
        }
      }
    }
  }

  // The standalone 加码 for a cooldown-suppressed group (S2), or null. The
  // per-fill path keeps no record of which rows were pushed, so what the
  // reader already knows is replayed from the key's ledger rows (see
  // replayKnownUsd); the printed amounts come straight from the ledger. No
  // rows for the key in the window → no add, the group is only recorded.
  function addAlertFor(
    first: Trade,
    groupUsd: number,
    groupShares: number,
    isSmart: boolean,
  ): AddAlertInput | null {
    if (!addLedgerStmt) return null;
    const rows = (
      addLedgerStmt.all(
        first.conditionId.toLowerCase(),
        nowSec - ADD_WINDOW_HOURS * 3600,
        first.proxyWallet.toLowerCase(),
        first.asset,
        first.side,
      ) as { ts: number; size: unknown; price: unknown }[]
    ).flatMap((r) =>
      typeof r.size === "number" &&
      typeof r.price === "number" &&
      Number.isFinite(r.size * r.price)
        ? [{ ts: r.ts, size: r.size, usd: r.size * r.price }]
        : [],
    );
    const replay = replayKnownUsd(rows);
    if (!replay || !shouldNotifyAdd(replay.known, replay.cum + groupUsd)) {
      return null;
    }
    let ledgerShares = 0;
    let prevTs: number | null = null;
    for (const r of rows) {
      ledgerShares += r.size;
      if (r.ts <= first.timestamp && (prevTs == null || r.ts > prevTs)) {
        prevTs = r.ts;
      }
    }
    return {
      t: first,
      addUsd: groupUsd,
      cumUsd: replay.cum + groupUsd,
      cumShares: ledgerShares + groupShares,
      sincePrevSec: prevTs == null ? 0 : first.timestamp - prevTs,
      windowHours: ADD_WINDOW_HOURS,
      smart: isSmart,
    };
  }

  if (suppressedCount > 0) {
    console.log(
      `[alertEngine] cooldown suppressed ${suppressedCount}/${survivors.length} fill(s) this cycle (window=${conditions.cooldownMinutes}min) — all recorded to alerts`,
    );
  }

  // Over-cap groups collapse into ONE summary push (details are all in the
  // alerts table already): the count is fills, the max is a group's total.
  // Best-effort: every folded fill is claimed + recorded above, so a failed
  // summary is logged and dropped — it must never roll anything back or block
  // the seen sweep below.
  if (overflow.length > 0) {
    const top = overflow.reduce((a, b) => (b.usd > a.usd ? b : a));
    const foldedFills = overflow.reduce((sum, o) => sum + o.fills, 0);
    console.log(
      `[alertEngine] push cap ${maxPushesPerCycle} hit — folding ${overflow.length} push(es) (${foldedFills} fill(s)) into one summary (max ${Math.round(top.usd)})`,
    );
    try {
      await throttledSend(
        `📦 本轮另有 ${foldedFills} 笔 ≥${usd(conditions.minUsd)} 成交，最大 ${usd(top.usd)}（${esc(top.title)}），明细已全部入库`,
      );
    } catch (e) {
      console.error(
        `[alertEngine] overflow summary send failed (${foldedFills} folded, all recorded):`,
        e,
      );
    }
  }

  // Mark every evaluated fresh trade seen in one transaction (matches were
  // claimed above; OR IGNORE makes re-marking them a no-op) so condition-
  // failing trades aren't re-evaluated next cycle.
  markSeenBatch(
    db,
    fresh.map((t) => ({ key: dedupKey(t), ts: t.timestamp })),
  );

  return fired;
}

/**
 * 大额推送里的「可能是对冲腿」一行(下一轮脑暴 W20,lib/hedgeLegs.ts):开关关着、卖出、没找到反向腿
 * 都是 undefined。查失败只打日志,推送照发。
 */
export function hedgeNoteFor(db: DB, t: Trade): string | undefined {
  if (t.side !== "BUY") return undefined;
  try {
    if (!getHedgeTagPush(db)) return undefined;
    const leg = detectHedgeLeg(db, {
      wallet: t.proxyWallet,
      conditionId: t.conditionId,
      outcomeIndex: t.outcomeIndex,
      ts: t.timestamp,
    });
    return leg ? hedgeNoteLine(leg, t.timestamp) : undefined;
  } catch (e) {
    console.warn(
      "[alertEngine] hedge lookup failed:",
      e instanceof Error ? e.message : e,
    );
    return undefined;
  }
}
