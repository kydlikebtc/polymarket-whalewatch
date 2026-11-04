import { describe, it, expect, vi } from "vitest";
import { openDb } from "./db";
import type { Trade } from "./types";
import type { SmartTag } from "./smartWallets";
import {
  backfillEvidenceMarketContext,
  detectEchoEvidence,
  detectSplitterEvidence,
  detectInsiderPending,
  recordEvidence,
  collectFirehoseEvidence,
  type CandidateEvidence,
} from "./discovery";

let txSeq = 0;
const trade = (over: Partial<Trade> = {}): Trade => ({
  proxyWallet: "0xwallet",
  side: "BUY",
  asset: "tok1",
  conditionId: "0xc1",
  size: 10_000,
  price: 0.5,
  timestamp: 1_000,
  title: "Test Market",
  slug: "test-market",
  eventSlug: "test-event",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0xtx${txSeq++}`,
  ...over,
});

const tag = (): SmartTag => ({
  score: 80,
  winRate: 0.7,
  netPnl: 100_000,
  isWhitelist: false,
});

// Two whitelist wallets forming a consensus on (0xc1, Yes), which the
// detectors receive as the group context.
const smartTags = new Map<string, SmartTag>([
  ["0xsmart1", tag()],
  ["0xsmart2", tag()],
]);
const consensusTrades = [
  trade({ proxyWallet: "0xsmart1", size: 12_000, price: 0.5, timestamp: 100 }),
  trade({ proxyWallet: "0xsmart2", size: 12_000, price: 0.5, timestamp: 200 }),
];

describe("detectEchoEvidence", () => {
  it("等股买卖的假净买不构成 echo 证据（P0.6 验收）", () => {
    // 买 12000 股 @75¢（$9k）后全部卖出 @25¢（$3k）：USD 净买 $6k ≥ 阈值,
    // 但真实仓位 = 0 股 —— 不是跟随建仓,不产生证据。
    const trades = [
      ...consensusTrades,
      trade({
        proxyWallet: "0xFlat",
        size: 12_000,
        price: 0.75,
        timestamp: 300,
      }),
      trade({
        proxyWallet: "0xFlat",
        size: 12_000,
        price: 0.25,
        side: "SELL",
        timestamp: 400,
      }),
    ];
    const out = detectEchoEvidence(trades, smartTags, {
      groups: [{ conditionId: "0xc1", outcome: "Yes" }],
    });
    expect(out).toHaveLength(0);
  });

  it("surfaces a non-pool wallet net-buying the same outcome as a consensus group", () => {
    const trades = [
      ...consensusTrades,
      // echoer: $6k net buy on the consensus outcome
      trade({
        proxyWallet: "0xEcho",
        size: 12_000,
        price: 0.5,
        timestamp: 300,
      }),
    ];
    const out = detectEchoEvidence(trades, smartTags, {
      groups: [{ conditionId: "0xc1", outcome: "Yes" }],
    });
    expect(out).toHaveLength(1);
    expect(out[0].address).toBe("0xecho");
    expect(out[0].channel).toBe("echo");
    expect(out[0].conditionId).toBe("0xc1");
    expect(out[0].usd).toBe(6_000);
    expect(out[0].ts).toBe(300);
  });

  it("ignores pool wallets, sub-floor echoers, and non-consensus outcomes", () => {
    const trades = [
      ...consensusTrades,
      // pool wallet — not a discovery
      trade({ proxyWallet: "0xsmart1", size: 20_000, timestamp: 300 }),
      // $1k net buy — under the echo floor
      trade({ proxyWallet: "0xtiny", size: 2_000, price: 0.5, timestamp: 300 }),
      // big buy on the OTHER outcome — not echoing the consensus
      trade({
        proxyWallet: "0xother",
        size: 20_000,
        price: 0.5,
        outcome: "No",
        outcomeIndex: 1,
        timestamp: 300,
      }),
    ];
    const out = detectEchoEvidence(trades, smartTags, {
      groups: [{ conditionId: "0xc1", outcome: "Yes" }],
    });
    expect(out).toHaveLength(0);
  });

  it("nets sells against buys and drops hedgers who net-buy both outcomes", () => {
    const trades = [
      ...consensusTrades,
      // seller-heavy echoer: 6k buy − 4.5k sell = 1.5k net < the $2k floor
      trade({
        proxyWallet: "0xnetted",
        size: 12_000,
        price: 0.5,
        timestamp: 300,
      }),
      trade({
        proxyWallet: "0xnetted",
        side: "SELL",
        size: 9_000,
        price: 0.5,
        timestamp: 310,
      }),
      // hedger: net-buys BOTH outcomes of the market
      trade({
        proxyWallet: "0xhedge",
        size: 12_000,
        price: 0.5,
        timestamp: 300,
      }),
      trade({
        proxyWallet: "0xhedge",
        size: 12_000,
        price: 0.5,
        outcome: "No",
        outcomeIndex: 1,
        timestamp: 310,
      }),
    ];
    const out = detectEchoEvidence(trades, smartTags, {
      groups: [{ conditionId: "0xc1", outcome: "Yes" }],
    });
    expect(out).toHaveLength(0);
  });
});

describe("detectSplitterEvidence", () => {
  it("records split accumulation for outsiders AND pool members (behavior tag)", () => {
    const splits = (wallet: string) =>
      [0, 1, 2].map((i) =>
        trade({
          proxyWallet: wallet,
          size: 4_000, // $2k per fill at 0.5 → under the split ceiling
          price: 0.5,
          timestamp: 100 + i,
        }),
      );
    // Pool membership does NOT suppress the record: split-buying is a
    // behavior label on a whitelist whale, a candidacy signal on an unknown.
    // The funnel/admission filter pool members downstream instead.
    const out = detectSplitterEvidence(
      [...splits("0xsplit"), ...splits("0xsmart1")],
      smartTags,
    );
    expect(out.map((e) => e.address).sort()).toEqual(["0xsmart1", "0xsplit"]);
    expect(out[0].channel).toBe("splitter");
    expect(out[0].usd).toBe(6_000);
  });

  it("drops near-certainty accumulation (99¢ parking is not conviction)", () => {
    // Observed live: dozens of wallets split-buying the same market at 99.8¢
    // in identical clips — farming, not a directional bet.
    const parked = [0, 1, 2].map((i) =>
      trade({
        proxyWallet: "0xpark",
        size: 5_100,
        price: 0.998,
        timestamp: 100 + i,
      }),
    );
    expect(detectSplitterEvidence(parked, smartTags)).toHaveLength(0);
  });

  it("drops hedge/mm-suspect groups (no directional conviction)", () => {
    // Qualifies on every split threshold (4 buys × $4k, net $14k) but the
    // B/S/B/S/B/B sequence flips 4/5 times → mmSuspect → dropped.
    const sides: Array<"BUY" | "SELL"> = [
      "BUY",
      "SELL",
      "BUY",
      "SELL",
      "BUY",
      "BUY",
    ];
    const pingPong = sides.map((side, i) =>
      trade({
        proxyWallet: "0xmm",
        side,
        size: side === "BUY" ? 8_000 : 2_000,
        price: 0.5,
        timestamp: 100 + i,
      }),
    );
    expect(detectSplitterEvidence(pingPong, smartTags)).toHaveLength(0);
  });
});

describe("detectInsiderPending", () => {
  it("flags big favorite-odds buys from non-pool wallets for the age check", () => {
    const trades = [
      // $7k BUY at 0.7 — insider-shaped, pending age verification
      trade({ proxyWallet: "0xNew", size: 10_000, price: 0.7, timestamp: 500 }),
      // price outside the 0.5–0.9 band
      trade({ proxyWallet: "0xcheap", size: 20_000, price: 0.3 }),
      // under the notional floor
      trade({ proxyWallet: "0xsmall", size: 2_000, price: 0.7 }),
      // pool wallet
      trade({ proxyWallet: "0xsmart1", size: 10_000, price: 0.7 }),
      // SELL side — not a conviction entry
      trade({
        proxyWallet: "0xseller",
        side: "SELL",
        size: 10_000,
        price: 0.7,
      }),
    ];
    const out = detectInsiderPending(trades, smartTags);
    expect(out).toHaveLength(1);
    expect(out[0].address).toBe("0xnew");
    expect(out[0].usd).toBe(7_000);
  });

  it("keeps one row per (wallet, market) — the largest fill", () => {
    const trades = [
      trade({ proxyWallet: "0xnew", size: 10_000, price: 0.7, timestamp: 500 }),
      trade({ proxyWallet: "0xnew", size: 16_000, price: 0.6, timestamp: 600 }),
    ];
    const out = detectInsiderPending(trades, smartTags);
    expect(out).toHaveLength(1);
    expect(out[0].usd).toBeCloseTo(9_600);
    expect(out[0].ts).toBe(600);
  });
});

describe("recordEvidence", () => {
  it("dedups on the (address, channel, market) key but refreshes on newer evidence", () => {
    const db = openDb(":memory:");
    const ev: CandidateEvidence = {
      address: "0xa",
      channel: "echo",
      conditionId: "0xc1",
      ts: 100,
      usd: 6000,
      price: 0.5,
      note: "n",
      title: "Test Market",
      slug: "test-market",
      eventSlug: "test-event",
      outcome: "Yes",
    };
    expect(recordEvidence(db, [ev], 1000)).toBe(1);
    expect(recordEvidence(db, [ev], 2000)).toBe(0); // same observation — no-op
    // A strictly newer observation refreshes evidence_ts (keeps the wallet
    // inside the 30-day recurrence window) without minting a second row;
    // created_at stays frozen at first discovery.
    expect(recordEvidence(db, [{ ...ev, ts: 500, usd: 9000 }], 3000)).toBe(1);
    const row = db
      .prepare(
        "SELECT COUNT(*) AS c, MAX(evidence_ts) AS ts, MAX(created_at) AS created FROM wallet_candidates",
      )
      .get() as { c: number; ts: number; created: number };
    expect(row.c).toBe(1);
    expect(row.ts).toBe(500);
    expect(row.created).toBe(1000);
  });

  it("backfills market context onto a legacy row on a same-ts re-observation", () => {
    const db = openDb(":memory:");
    // A row written before the market-context columns existed: title/slug/
    // event_slug/outcome are NULL, exactly what a pre-migration DB holds.
    db.prepare(
      `INSERT INTO wallet_candidates
       (address, channel, condition_id, evidence_ts, usd, price, note, created_at)
       VALUES ('0xa', 'insider', '0xc1', 100, 6000, 0.5, 'legacy', 500)`,
    ).run();
    const ev: CandidateEvidence = {
      address: "0xa",
      channel: "insider",
      conditionId: "0xc1",
      ts: 100, // SAME ts — an insider fill's signature never moves
      usd: 6000,
      price: 0.5,
      note: "n",
      title: "Test Market",
      slug: "test-market",
      eventSlug: "test-event",
      outcome: "Yes",
    };
    expect(recordEvidence(db, [ev], 1000)).toBe(1); // backfill path fires
    const row = db
      .prepare(
        "SELECT title, slug, event_slug, outcome, evidence_ts FROM wallet_candidates",
      )
      .get() as {
      title: string;
      slug: string;
      event_slug: string;
      outcome: string;
      evidence_ts: number;
    };
    expect(row.title).toBe("Test Market");
    expect(row.slug).toBe("test-market");
    expect(row.event_slug).toBe("test-event");
    expect(row.outcome).toBe("Yes");
    expect(row.evidence_ts).toBe(100); // unchanged — no fake freshness
    // Once healed, the same observation is a no-op again (evidence_ts not
    // newer, title no longer NULL) — the backfill path can't loop.
    expect(recordEvidence(db, [ev], 2000)).toBe(0);
    // A sliding-window recomputation with an OLDER lastTs must never regress
    // evidence_ts (MAX guard) once a newer observation has been recorded.
    expect(recordEvidence(db, [{ ...ev, ts: 900 }], 3000)).toBe(1);
    expect(recordEvidence(db, [{ ...ev, ts: 800 }], 4000)).toBe(0);
    const ts = (
      db.prepare("SELECT evidence_ts AS t FROM wallet_candidates").get() as {
        t: number;
      }
    ).t;
    expect(ts).toBe(900);
  });
});

describe("backfillEvidenceMarketContext", () => {
  const legacyRow = (
    db: ReturnType<typeof openDb>,
    address: string,
    channel: string,
    conditionId: string,
    ts: number,
  ) =>
    db
      .prepare(
        `INSERT INTO wallet_candidates
         (address, channel, condition_id, evidence_ts, usd, price, note, created_at)
         VALUES (?, ?, ?, ?, 500, 0.3, 'legacy', ?)`,
      )
      .run(address, channel, conditionId, ts, ts);

  it("heals NULL-title rows from gamma; unknown markets stay NULL for retry", async () => {
    const db = openDb(":memory:");
    // Two legacy rows share market 0xc1 (both must heal from ONE fetch);
    // 0xdead is a market gamma no longer serves; the stale row is outside
    // the evidence window and must not be queried at all.
    legacyRow(db, "0xa", "early_winner", "0xc1", 1_000);
    legacyRow(db, "0xb", "splitter", "0xc1", 1_100);
    legacyRow(db, "0xc", "insider", "0xdead", 1_200);
    legacyRow(db, "0xd", "insider", "0xstale", 10);
    const fetcher = vi.fn(async (url: string) => {
      expect(url).not.toContain("0xstale");
      const body = url.includes("condition_ids=0xc1")
        ? [
            {
              conditionId: "0xc1",
              question: "Full Market Title",
              slug: "mkt-slug",
              events: [{ slug: "ev-slug" }],
            },
          ]
        : [];
      // keyset 版的形状(取数先走 /markets/keyset)
      expect(url).toContain("/markets/keyset?");
      return new Response(JSON.stringify({ markets: body }));
    });
    const healed = await backfillEvidenceMarketContext(db, {
      nowSec: 2_000,
      windowSec: 1_500,
      fetcher,
    });
    expect(healed).toBe(2);
    const rows = db
      .prepare(
        "SELECT condition_id AS cid, title, slug, event_slug AS es FROM wallet_candidates ORDER BY address",
      )
      .all() as {
      cid: string;
      title: string | null;
      slug: string | null;
      es: string | null;
    }[];
    expect(rows[0]).toEqual({
      cid: "0xc1",
      title: "Full Market Title",
      slug: "mkt-slug",
      es: "ev-slug",
    });
    expect(rows[1].title).toBe("Full Market Title");
    expect(rows[2].title).toBeNull(); // gamma-unknown — retried next pass
    expect(rows[3].title).toBeNull(); // outside the window — never queried

    // Second pass only re-queries the still-NULL in-window market.
    fetcher.mockClear();
    const healed2 = await backfillEvidenceMarketContext(db, {
      nowSec: 2_000,
      windowSec: 1_500,
      fetcher,
    });
    expect(healed2).toBe(0);
    for (const call of fetcher.mock.calls) {
      expect(call[0]).toContain("0xdead");
      expect(call[0]).not.toContain("0xc1");
    }
  });

  it("is a free no-op when every row already has context", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn();
    expect(
      await backfillEvidenceMarketContext(db, { nowSec: 2_000, fetcher }),
    ).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("collectFirehoseEvidence", () => {
  it("contested 市场的单边伪共识不产出 echo 证据（分歧互斥与推送/follow 同口径）", async () => {
    // 聪明钱两边都买(0xc1 分歧)时,Yes 侧的单边"共识"是假象 —— 跟着它买的
    // 池外钱包不是"与共识同向",不该进候选漏斗。
    const db = openDb(":memory:");
    const contested = new Map<string, SmartTag>([
      ["0xsmart1", tag()],
      ["0xsmart2", tag()],
      ["0xsmart3", tag()],
    ]);
    const trades = [
      ...consensusTrades, // smart1+smart2 各 $6k 买 (0xc1, Yes)
      trade({
        proxyWallet: "0xsmart3",
        size: 12_000,
        price: 0.5,
        outcome: "No",
        asset: "tokNo",
        outcomeIndex: 1,
        timestamp: 250,
      }),
      trade({
        proxyWallet: "0xecho",
        size: 12_000,
        price: 0.5,
        timestamp: 300,
      }),
    ];
    const r = await collectFirehoseEvidence(db, trades, contested, {
      nowSec: 10_000,
      agesFetcher: async () => ({}),
    });
    // splitter/insider 在此窗口本就无产出（单笔成交、无年龄数据）——
    // evidence=0 意味着 echo 也被互斥归零。
    expect(r.evidence).toBe(0);
    const rows = db
      .prepare("SELECT address FROM wallet_candidates WHERE channel = 'echo'")
      .all();
    expect(rows).toHaveLength(0);
  });

  it("runs all three detectors over the window and persists evidence", async () => {
    const db = openDb(":memory:");
    const nowSec = 10_000;
    const trades = [
      ...consensusTrades,
      // echoer
      trade({
        proxyWallet: "0xecho",
        size: 12_000,
        price: 0.5,
        timestamp: 300,
      }),
      // insider-shaped fill in ANOTHER market, wallet aged 2 days
      trade({
        proxyWallet: "0xinsider",
        conditionId: "0xc2",
        asset: "tok2",
        size: 10_000,
        price: 0.7,
        timestamp: 400,
      }),
    ];
    const getAges = vi.fn(async (_db: unknown, wallets: string[]) =>
      Object.fromEntries(
        wallets.map((w) => [w, nowSec - 2 * 86_400]), // first activity 2d ago
      ),
    );
    const r = await collectFirehoseEvidence(db, trades, smartTags, {
      nowSec,
      agesFetcher: getAges as never,
    });
    expect(r.inserted).toBeGreaterThanOrEqual(2);
    const rows = db
      .prepare(
        "SELECT address, channel FROM wallet_candidates ORDER BY address",
      )
      .all() as { address: string; channel: string }[];
    expect(rows).toContainEqual({ address: "0xecho", channel: "echo" });
    expect(rows).toContainEqual({ address: "0xinsider", channel: "insider" });
  });

  it("drops insider-pending wallets that are older than the age cap or unresolved", async () => {
    const db = openDb(":memory:");
    const nowSec = 10_000;
    const trades = [
      trade({ proxyWallet: "0xold", size: 10_000, price: 0.7, timestamp: 400 }),
      trade({
        proxyWallet: "0xunknown",
        conditionId: "0xc2",
        size: 10_000,
        price: 0.7,
        timestamp: 400,
      }),
    ];
    const getAges = vi.fn(async () => ({
      "0xold": nowSec - 400 * 86_400, // 400 days old — not a fresh wallet
      // 0xunknown ABSENT — lookup failed; retried next cycle via the PK no-op
    }));
    const r = await collectFirehoseEvidence(db, trades, smartTags, {
      nowSec,
      agesFetcher: getAges as never,
    });
    expect(r.inserted).toBe(0);
  });
});
