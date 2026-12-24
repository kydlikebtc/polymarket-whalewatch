import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import type { MarketMeta } from "./gamma";
import {
  getStory,
  insertStory,
  listStories,
  maybeDailyStory,
  parseStoryDay,
  publishedStories,
  setStoryDaily,
  setStoryStatus,
  settleStories,
  storyCandidates,
  storyMessage,
  storyNumbers,
  storyPickState,
  storyScore,
  type StoryBody,
  type StoryDeps,
} from "./story";
import type { Trade } from "./types";

// 2026-12-24 01:30 UTC：新加坡上午 9 点半。
const NOW = Date.UTC(2026, 11, 24, 1, 30) / 1000;
const HOUR = 3_600;
const W1 = "0x" + "1".repeat(40);
const W2 = "0x" + "2".repeat(40);
const CID = "0x" + "c".repeat(64);

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});

let seq = 0;
function order(o: {
  wallet?: string;
  asset?: string;
  cid?: string;
  side?: "BUY" | "SELL";
  at?: number;
  usd: number;
  price?: number;
  fills?: number;
  slug?: string;
  event?: string;
}) {
  const at = o.at ?? NOW - 5 * HOUR;
  const price = o.price ?? 0.5;
  const id = ++seq;
  db.prepare(
    `INSERT INTO orders (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome, outcome_index,
       title, slug, event_slug, first_ts, last_ts, fills, usd, shares, vwap, fired_at, mode, smart, rule_version)
     VALUES (?, ?, 0, 'root', ?, ?, ?, ?, ?, ?, 'Alpha vs. Beta', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', 0, 1)`,
  ).run(
    `k${id}`,
    id,
    o.wallet ?? W1,
    o.asset ?? "yes",
    o.side ?? "BUY",
    o.cid ?? CID,
    o.asset === "no" ? "Beta" : "Alpha",
    o.asset === "no" ? 1 : 0,
    o.slug ?? "alpha-beta",
    o.event ?? "alpha-beta",
    at,
    at + 600,
    o.fills ?? 4,
    o.usd,
    o.usd / price,
    price,
    at + 10,
  );
}

const trade = (o: Partial<Trade> & { ts: number; usd: number }): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: W1,
    side: o.side ?? "BUY",
    asset: o.asset ?? "yes",
    conditionId: o.conditionId ?? CID,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: "Alpha vs. Beta",
    slug: "alpha-beta",
    eventSlug: "alpha-beta",
    outcome: "Alpha",
    outcomeIndex: 0,
    transactionHash: o.transactionHash ?? `0x${o.ts}-${o.usd}`,
  };
};

describe("storyCandidates", () => {
  it("joins buys less than an hour apart into one bet", () => {
    order({ usd: 40_000, at: NOW - 6 * HOUR, fills: 9 });
    order({ usd: 30_000, at: NOW - 6 * HOUR + 2_000, fills: 6 });
    const [c, ...rest] = storyCandidates(db, NOW);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ usd: 70_000, fills: 15, outcome: "Alpha" });
  });

  it("leaves out small, near-certain, hedged, sold and old bets", () => {
    order({ usd: 49_000 });
    expect(storyCandidates(db, NOW)).toEqual([]);
    order({ usd: 90_000, price: 0.97, asset: "a", cid: "0xa" });
    order({ usd: 90_000, asset: "b", cid: "0xb", at: NOW - 40 * HOUR });
    order({ usd: 90_000, asset: "yes", cid: "0xd", wallet: W2 });
    order({ usd: 60_000, asset: "no", cid: "0xd", wallet: W2 });
    order({ usd: 90_000, asset: "e", cid: "0xe" });
    order({
      usd: 60_000,
      asset: "e",
      cid: "0xe",
      side: "SELL",
      at: NOW - HOUR,
    });
    expect(storyCandidates(db, NOW)).toEqual([]);
  });

  it("leaves out market makers and five-minute crypto markets", () => {
    order({ usd: 90_000 });
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded) VALUES (?, 5000)",
    ).run(W1);
    order({
      usd: 90_000,
      wallet: W2,
      slug: "btc-updown-5m-1791878400",
      event: "btc-updown-5m-1791878400",
    });
    expect(storyCandidates(db, NOW)).toEqual([]);
  });

  it("does not tell the same wallet twice in a week or the same event twice in three days", () => {
    order({ usd: 90_000 });
    order({
      usd: 80_000,
      wallet: W2,
      asset: "z",
      cid: "0xf",
      event: "other",
      slug: "other",
    });
    const told = (wallet: string, ev: string, day: string, at: number) =>
      insertStory(db, day, { ...BODY, wallet, eventSlug: ev }, at);
    told(W1, "gone", "2026-12-20", NOW - 4 * 86_400);
    expect(storyCandidates(db, NOW).map((c) => c.wallet)).toEqual([W2]);
    told("0x9", "other", "2026-12-22", NOW - 2 * 86_400);
    expect(storyCandidates(db, NOW)).toEqual([]);
  });

  it("prefers bigger, more split and less likely bets, and never looks at who won", () => {
    const base = { usd: 100_000, vwap: 0.5, fills: 3 };
    expect(storyScore({ ...base, usd: 400_000 })).toBeGreaterThan(
      storyScore(base),
    );
    expect(storyScore({ ...base, fills: 36 })).toBeGreaterThan(
      storyScore(base),
    );
    expect(storyScore({ ...base, vwap: 0.2 })).toBeGreaterThan(
      storyScore(base),
    );
    order({ usd: 90_000 });
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(CID, JSON.stringify({ closed: true, outcomePrices: [0, 1] }), NOW);
    expect(storyCandidates(db, NOW)).toHaveLength(1);
  });
});

const C = {
  asset: "yes",
  conditionId: CID,
  firstTs: NOW - 5 * HOUR,
  lastTs: NOW - 5 * HOUR + 600,
};

describe("storyNumbers", () => {
  const at = C.firstTs;

  it("recounts the bet from the fills: one transaction is one buy", () => {
    const n = storyNumbers(C, [
      trade({ ts: at, usd: 30_000, transactionHash: "0xt1" }),
      trade({ ts: at, usd: 10_000, price: 0.4, transactionHash: "0xt1" }),
      trade({ ts: at + 1_800, usd: 25_000 }),
      // 三小时以前的另一次，不算进来。
      trade({ ts: at - 3 * HOUR, usd: 90_000 }),
      // 别的市场。
      trade({ ts: at, usd: 50_000, conditionId: "0xother" }),
    ]);
    expect(n).toMatchObject({
      usd: 65_000,
      fills: 2,
      firstTs: at,
      lastTs: at + 1_800,
      maxFillUsd: 40_000,
      minPrice: 40_000 / 85_000,
    });
    expect(n?.shares).toBeCloseTo(135_000);
    expect(n?.rows).toHaveLength(2);
  });

  it("drops a bet that turns out small, two-sided or mostly sold", () => {
    const buy = trade({ ts: at, usd: 60_000 });
    expect(storyNumbers(C, [buy])).not.toBeNull();
    expect(storyNumbers(C, [trade({ ts: at, usd: 45_000 })])).toBeNull();
    expect(
      storyNumbers(C, [buy, trade({ ts: at + 5, usd: 31_000, asset: "no" })]),
    ).toBeNull();
    expect(
      storyNumbers(C, [
        buy,
        trade({ ts: at + 5_000, usd: 31_000, side: "SELL" }),
      ]),
    ).toBeNull();
    // 买之前卖掉的是上一次的。
    expect(
      storyNumbers(C, [
        buy,
        trade({ ts: at - 5_000, usd: 31_000, side: "SELL" }),
      ]),
    ).not.toBeNull();
    expect(storyNumbers(C, [])).toBeNull();
  });
});

const BODY: StoryBody = {
  v: 1,
  wallet: W1,
  conditionId: CID,
  outcome: "Alpha",
  outcomeIndex: 0,
  title: "Alpha vs. Beta",
  slug: "alpha-beta",
  eventSlug: "alpha-beta",
  category: "Sports",
  subcategory: null,
  usd: 60_000,
  shares: 120_000,
  vwap: 0.5,
  fills: 2,
  firstTs: NOW - 5 * HOUR,
  lastTs: NOW - 4 * HOUR,
  maxFillUsd: 40_000,
  minPrice: 0.5,
  maxPrice: 0.5,
  smart: false,
  walletPnl: null,
  walletMarkets: null,
  rows: [
    [NOW - 5 * HOUR, 20_000, 0.5],
    [NOW - 4 * HOUR, 40_000, 0.5],
  ],
};

const meta = (over: Partial<MarketMeta>): Record<string, MarketMeta> => ({
  [CID]: { closed: false, outcomePrices: [0.5, 0.5], ...over } as MarketMeta,
});

const deps = (over: Partial<StoryDeps> = {}): StoryDeps => ({
  readTrades: async () => ({
    rows: [trade({ ts: C.firstTs, usd: 90_000 })],
    truncated: false,
  }),
  getMeta: async () => meta({}),
  base: "https://site.test",
  ...over,
});

describe("maybeDailyStory", () => {
  it("picks once a day, keeps it a draft and sends it to the operator", async () => {
    order({ usd: 90_000 });
    const send = vi.fn(async () => {});
    const readTrades = vi.fn(deps().readTrades);
    const d = deps({ send, readTrades });
    expect(await maybeDailyStory(db, d, NOW)).toBe("2026-12-24");
    expect(await maybeDailyStory(db, d, NOW + 7_200)).toBeNull();
    expect(readTrades).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(listStories(db, NOW)[0]).toMatchObject({
      status: "draft",
      body: { usd: 90_000, fills: 1 },
    });
    expect(publishedStories(db, NOW)).toEqual([]);
  });

  it("waits for its hour and respects the off switch", async () => {
    order({ usd: 90_000 });
    expect(await maybeDailyStory(db, deps(), NOW - 2 * HOUR)).toBeNull();
    expect(storyPickState(db)).toBeNull();
    setStoryDaily(db, false);
    expect(await maybeDailyStory(db, deps(), NOW)).toBeNull();
    setStoryDaily(db, true);
    expect(await maybeDailyStory(db, deps(), NOW)).toBe("2026-12-24");
  });

  it("tries again after half an hour when the fills could not be read, and not before", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    order({ usd: 90_000 });
    const readTrades = vi.fn(async () => {
      throw new Error("503");
    });
    expect(await maybeDailyStory(db, deps({ readTrades }), NOW)).toBeNull();
    expect(storyPickState(db)).toMatchObject({ done: false });
    expect(await maybeDailyStory(db, deps(), NOW + 60)).toBeNull();
    expect(await maybeDailyStory(db, deps(), NOW + 1_900)).toBe("2026-12-24");
  });

  it("has no story on a day when nothing holds up", async () => {
    order({ usd: 90_000 });
    const none = deps({
      readTrades: async () => ({ rows: [], truncated: false }),
    });
    expect(await maybeDailyStory(db, none, NOW)).toBeNull();
    expect(storyPickState(db)).toMatchObject({ done: true });
    expect(listStories(db, NOW)).toEqual([]);
  });

  it("scores again after the recount: small pieces only show up there", async () => {
    order({ usd: 120_000 });
    order({ usd: 90_000, wallet: W2, asset: "z", cid: "0xf", event: "other" });
    const pieces = Array.from({ length: 40 }, (_, i) =>
      trade({
        ts: C.firstTs + i * 30,
        usd: 2_400,
        asset: "z",
        conditionId: "0xf",
      }),
    );
    const readTrades = async (q: { wallet: string }) => ({
      rows: q.wallet === W2 ? pieces : [trade({ ts: C.firstTs, usd: 120_000 })],
      truncated: false,
    });
    await maybeDailyStory(db, deps({ readTrades }), NOW);
    expect(listStories(db, NOW)[0].body).toMatchObject({
      wallet: W2,
      fills: 40,
    });
  });

  it("skips a wallet whose fills came back cut short", async () => {
    order({ usd: 200_000 });
    order({ usd: 90_000, wallet: W2, asset: "z", cid: "0xf", event: "other" });
    const readTrades = vi.fn(async (q: { wallet: string }) =>
      q.wallet === W1
        ? { rows: [trade({ ts: C.firstTs, usd: 200_000 })], truncated: true }
        : {
            rows: [
              trade({
                ts: C.firstTs,
                usd: 90_000,
                asset: "z",
                conditionId: "0xf",
              }),
            ],
            truncated: false,
          },
    );
    await maybeDailyStory(db, deps({ readTrades }), NOW);
    expect(listStories(db, NOW)[0].body.wallet).toBe(W2);
  });
});

describe("who can read a story", () => {
  it("needs the preview key until it is published, and again after it is withdrawn", () => {
    const key = insertStory(db, "2026-12-24", BODY, NOW)!;
    const read = (k: string | null) => getStory(db, "2026-12-24", k, NOW);
    expect(read(null)).toBeNull();
    expect(read("wrong")).toBeNull();
    expect(read(key)?.status).toBe("draft");
    setStoryStatus(db, "2026-12-24", "published", NOW);
    expect(read(null)?.status).toBe("published");
    expect(publishedStories(db, NOW)).toHaveLength(1);
    setStoryStatus(db, "2026-12-24", "draft", NOW);
    expect(read(null)).toBeNull();
    expect(setStoryStatus(db, "2026-01-01", "published", NOW)).toBe(false);
  });

  it("takes only real dates from the address", () => {
    expect(parseStoryDay("2026-12-24")).toBe("2026-12-24");
    for (const bad of ["2026-13-01", "2026-02-30", "x", "2026-12-24/.."])
      expect(parseStoryDay(bad)).toBeNull();
  });
});

describe("settleStories", () => {
  const state = () => listStories(db, NOW)[0].outcome;

  it("writes the result once the market settles", async () => {
    insertStory(db, "2026-12-24", BODY, NOW);
    expect(state()).toEqual({ state: "unknown", price: null });
    expect(await settleStories(db, async () => meta({}), NOW)).toBe(0);
    const closed = vi.fn(async () =>
      meta({ closed: true, outcomePrices: [0, 1] }),
    );
    // 一小时内查过，先不查。
    expect(await settleStories(db, closed, NOW + 60)).toBe(0);
    expect(closed).not.toHaveBeenCalled();
    expect(await settleStories(db, closed, NOW + HOUR)).toBe(1);
    expect(state()).toEqual({ state: "lost", price: 0 });
    expect(await settleStories(db, closed, NOW + 9 * HOUR)).toBe(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("calls a 50-50 settlement a tie", async () => {
    insertStory(db, "2026-12-24", BODY, NOW);
    await settleStories(
      db,
      async () => meta({ closed: true, outcomePrices: [0.5, 0.5] }),
      NOW,
    );
    expect(state()).toEqual({ state: "split", price: 0.5 });
  });
});

describe("storyMessage", () => {
  it("carries the preview, both posts and the public link", () => {
    const key = insertStory(db, "2026-12-24", BODY, NOW)!;
    const story = getStory(db, "2026-12-24", key, NOW)!;
    const m = storyMessage(story, "https://site.test");
    expect(m.preview).toBe(`https://site.test/story/2026-12-24?key=${key}`);
    expect(m.html).toContain("https://site.test/en/story/2026-12-24\n");
    // 要发出去的文案里不能带预览码。
    expect(m.html).not.toContain(key);
    expect(m.html.length).toBeLessThan(4_096);
    expect(storyMessage(story, "").buttons).toEqual([]);
  });
});
