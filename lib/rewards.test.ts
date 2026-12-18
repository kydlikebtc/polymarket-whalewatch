import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  fetchRewardMarkets,
  parseRewardMarket,
  parseRewardsPage,
  parseRewardTime,
  pruneRewardDays,
  readMarketReward,
  readRewardDays,
  readRewardsLatest,
  readRewardsRun,
  rewardDayOf,
  rewardsLogLine,
  rewardsNeedWarn,
  rewardsPageUrl,
  REWARDS_DAY_KEEP_DAYS,
  REWARDS_STEP_SEC,
  runRewardsPass,
  type RewardsFetcher,
} from "./rewards";

const T0 = Date.UTC(2026, 11, 18, 17, 9, 20) / 1000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

type Row = Record<string, unknown>;
/** 12-18 实测的行形状。 */
const row = (n: number, rate: number, over: Row = {}): Row => ({
  condition_id: cid(n),
  market_id: String(7_000_000 + n),
  event_id: String(1_500_000 + n),
  event_slug: `event-${n}`,
  market_slug: `market-${n}`,
  question: `Market ${n}?`,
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
  market_competitiveness: 1.78172,
  spread: 0.01,
  tokens: [
    { token_id: `${n}01`, outcome: "Yes", price: 0.885 },
    { token_id: `${n}02`, outcome: "No", price: 0.115 },
  ],
  volume_24hr: 125494.825025,
  created_at: "2026-12-07T23:01:08.207344Z",
  one_day_price_change: 0.36,
  end_date: "2026-12-18 16:00:00+00",
  ...over,
});

const b64 = (n: number) => Buffer.from(String(n)).toString("base64");
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** 假上游：按偏移切列表，游标是偏移量的 base64（和 12-18 实测一样），翻到头给 LTE=。 */
function upstream(list: () => Row[], opts: { failAt?: number } = {}) {
  const asked: string[] = [];
  const fetcher: RewardsFetcher = async (url) => {
    asked.push(url);
    const u = new URL(url);
    const size = Number(u.searchParams.get("page_size"));
    const c = u.searchParams.get("next_cursor");
    const offset = c ? Number(Buffer.from(c, "base64").toString()) : 0;
    if (opts.failAt != null && asked.length === opts.failAt) {
      return json({ error: "boom" }, 500);
    }
    const all = list();
    const data = all.slice(offset, offset + size);
    const next = offset + size >= all.length ? "LTE=" : b64(offset + size);
    return json({ data, next_cursor: next, limit: size, count: data.length });
  };
  return { asked, fetcher };
}

/** 从高到低的一串：rates[i] 是第 i+1 个市场的每日奖励。 */
const listOf = (rates: number[], base = 0) =>
  rates.map((r, i) => row(base + i + 1, r));

describe("parseRewardTime", () => {
  it("reads ISO with microseconds and the CLOB form with a two-digit offset", () => {
    expect(parseRewardTime("2026-12-07T23:01:08.207344Z")).toBe(
      Date.UTC(2026, 11, 7, 23, 1, 8) / 1000,
    );
    expect(parseRewardTime("2026-12-18 16:00:00+00")).toBe(
      Date.UTC(2026, 11, 18, 16) / 1000,
    );
    expect(parseRewardTime("2026-12-18 16:00:00.5+00")).toBe(
      Date.UTC(2026, 11, 18, 16) / 1000,
    );
    expect(parseRewardTime("")).toBeNull();
    expect(parseRewardTime("soon")).toBeNull();
    expect(parseRewardTime(null)).toBeNull();
  });
});

describe("parseRewardMarket", () => {
  it("reads a live row", () => {
    expect(parseRewardMarket(row(1, 4114.285714))).toEqual({
      conditionId: cid(1),
      marketId: 7_000_001,
      eventId: 1_500_001,
      eventSlug: "event-1",
      marketSlug: "market-1",
      question: "Market 1?",
      groupItemTitle: null,
      rate: 4114.285714,
      maxSpread: 4.5,
      minSize: 20,
      competitiveness: 1.78172,
      spread: 0.01,
      volume24h: 125494.825025,
      priceChange24h: 0.36,
      tokens: [
        { tokenId: "101", outcome: "Yes", price: 0.885 },
        { tokenId: "102", outcome: "No", price: 0.115 },
      ],
      rewardStart: "2026-12-18",
      rewardEnd: null,
      marketEnd: Date.UTC(2026, 11, 18, 16) / 1000,
      createdAt: Date.UTC(2026, 11, 7, 23, 1, 8) / 1000,
      asset: "0x2791bca1f2de4661ed88a30c99a7a9449aa84174",
    });
  });

  it("adds up several configs: earliest start, latest end (a real end date stays)", () => {
    const m = parseRewardMarket(
      row(2, 0, {
        condition_id: cid(2).toUpperCase().replace("0X", "0x"),
        rewards_config: [
          {
            rate_per_day: 10,
            start_date: "2026-12-10",
            end_date: "2026-12-31",
          },
          {
            rate_per_day: 2.5,
            start_date: "2026-12-01",
            end_date: "2027-01-15",
          },
        ],
      }),
    )!;
    expect(m.conditionId).toBe(cid(2));
    expect(m.rate).toBe(12.5);
    expect(m.rewardStart).toBe("2026-12-01");
    expect(m.rewardEnd).toBe("2027-01-15");
    expect(m.asset).toBeNull();
  });

  it("drops rows the loop cannot use", () => {
    expect(parseRewardMarket(row(3, 5, { condition_id: "0x123" }))).toBeNull();
    expect(parseRewardMarket(row(3, 5, { rewards_config: [] }))).toBeNull();
    expect(
      parseRewardMarket(
        row(3, 5, {
          tokens: [{ token_id: "1" }, { token_id: "2" }, { token_id: "3" }],
        }),
      ),
    ).toBeNull();
    expect(
      parseRewardMarket(
        row(3, 5, { tokens: [{ token_id: "1" }, { token_id: "abc" }] }),
      ),
    ).toBeNull();
    expect(
      parseRewardMarket(row(3, 5, { rewards_max_spread: "4.5" })),
    ).toBeNull();
    expect(parseRewardMarket(null)).toBeNull();
    // 可有可无的字段坏了不丢行。
    const m = parseRewardMarket(
      row(3, 5, { spread: "x", market_competitiveness: null, end_date: "" }),
    )!;
    expect([m.spread, m.competitiveness, m.marketEnd]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("parseRewardsPage / rewardsPageUrl", () => {
  it("reads rows and the cursor; LTE= and empty mean the end", () => {
    expect(parseRewardsPage({ data: [1], next_cursor: "NTAw" })).toEqual({
      rows: [1],
      nextCursor: "NTAw",
    });
    expect(
      parseRewardsPage({ data: [], next_cursor: "LTE=" })?.nextCursor,
    ).toBeNull();
    expect(parseRewardsPage({ data: [] })?.nextCursor).toBeNull();
    expect(parseRewardsPage({ next_cursor: "NTAw" })).toBeNull();
    expect(parseRewardsPage([])).toBeNull();
  });

  it("asks by rate, highest first, 500 a page", () => {
    expect(rewardsPageUrl(null)).toBe(
      "https://clob.polymarket.com/rewards/markets/multi?page_size=500&order_by=rate_per_day&position=DESC",
    );
    expect(rewardsPageUrl("NTAw", 50)).toBe(
      "https://clob.polymarket.com/rewards/markets/multi?page_size=50&order_by=rate_per_day&position=DESC&next_cursor=NTAw",
    );
  });
});

describe("fetchRewardMarkets", () => {
  it("stops after the page whose last row is under $1/day and keeps only ≥ $1", async () => {
    const rates = [900, 50, 9, 3, 1, 1, 0.7, 0.5, 0.2, 0.1, 0.05];
    const up = upstream(() => listOf(rates));
    const r = await fetchRewardMarkets({ fetcher: up.fetcher, pageSize: 3 });
    expect(up.asked).toHaveLength(3);
    expect(r.markets.map((m) => m.rate)).toEqual([900, 50, 9, 3, 1, 1]);
    expect(r).toMatchObject({
      pages: 3,
      raw: 9,
      complete: true,
      capped: false,
      error: null,
    });
  });

  it("drops rows repeated across pages and counts unreadable ones", async () => {
    const list = listOf([500, 400, 300, 200, 100, 0.5]);
    // 第二页开头是第一页最后一行（上游在两页之间插进了一个市场）。
    const shifted = [
      list[0],
      list[1],
      list[2],
      list[2],
      list[3],
      { bad: true },
      list[4],
      list[5],
    ];
    const up = upstream(() => shifted);
    const r = await fetchRewardMarkets({ fetcher: up.fetcher, pageSize: 3 });
    expect(r.markets.map((m) => m.conditionId)).toEqual(
      [1, 2, 3, 4, 5].map(cid),
    );
    expect(r).toMatchObject({ duplicates: 1, unreadable: 1, complete: true });
  });

  it("treats rows with no reward config (the list's tail) as the end", async () => {
    const list = [...listOf([20, 10]), row(9, 0, { rewards_config: [] })];
    const up = upstream(() => [...list, ...listOf([5, 4], 20)]);
    const r = await fetchRewardMarkets({ fetcher: up.fetcher, pageSize: 3 });
    expect(r.markets).toHaveLength(2);
    expect(r).toMatchObject({ pages: 1, unreadable: 0, complete: true });
  });

  it("ends at LTE=, and marks a read that hit the page cap", async () => {
    const short = upstream(() => listOf([30, 20]));
    expect(
      await fetchRewardMarkets({ fetcher: short.fetcher, pageSize: 5 }),
    ).toMatchObject({
      pages: 1,
      complete: true,
    });
    const long = upstream(() =>
      listOf(Array.from({ length: 30 }, (_, i) => 100 - i)),
    );
    const r = await fetchRewardMarkets({
      fetcher: long.fetcher,
      pageSize: 5,
      maxPages: 3,
    });
    expect(r).toMatchObject({ pages: 3, complete: false, capped: true });
    expect(r.markets).toHaveLength(15);
  });

  it("keeps what it read when a page fails", async () => {
    const up = upstream(() => listOf([50, 40, 30, 20, 10, 5, 0.1]), {
      failAt: 2,
    });
    const r = await fetchRewardMarkets({ fetcher: up.fetcher, pageSize: 3 });
    expect(r.markets).toHaveLength(3);
    expect(r).toMatchObject({ pages: 1, complete: false, capped: false });
    expect(r.error).toContain("500");
  });
});

describe("runRewardsPass", () => {
  const fresh = (): DB => openDb(":memory:");
  const at = (sec: number) => ({ nowSec: () => sec, nowMs: () => sec * 1000 });
  const ids = (db: DB) => readRewardsLatest(db).map((r) => r.conditionId);

  it("writes every market ≥ $1/day in rate order, with the day's reading", async () => {
    const db = fresh();
    const up = upstream(() => listOf([4114.285714, 950, 12, 1, 0.5]));
    const run = await runRewardsPass(db, {
      ...at(T0),
      fetcher: up.fetcher,
      pageSize: 500,
    });
    expect(run).toMatchObject({
      pages: 1,
      kept: 4,
      added: 4,
      dropped: 0,
      missing: 0,
      complete: true,
      lastOkAt: T0,
      lastCompleteAt: T0,
    });
    expect(run.totalRate).toBeCloseTo(5077.285714, 6);
    expect(ids(db)).toEqual([1, 2, 3, 4].map(cid));
    const top = readMarketReward(db, cid(1).toUpperCase().replace("0X", "0x"))!;
    expect(top).toMatchObject({
      rate: 4114.285714,
      maxSpread: 4.5,
      minSize: 20,
      rank: 1,
      firstSeen: T0,
      seenAt: T0,
      missed: false,
    });
    expect(top.tokens.map((t) => t.tokenId)).toEqual(["101", "102"]);
    expect(readRewardDays(db, cid(1))).toEqual([
      { day: rewardDayOf(T0), rate: 4114.29, maxSpread: 4.5, minSize: 20 },
    ]);
    expect(readRewardsRun(db)).toEqual(run);
    expect(readMarketReward(db, cid(5))).toBeNull();
    db.close();
  });

  it("adds a day row the next day and rewrites today's only when it changed", async () => {
    const db = fresh();
    let rates = [100, 50];
    const up = upstream(() => listOf(rates));
    await runRewardsPass(db, { ...at(T0), fetcher: up.fetcher });
    rates = [120, 50];
    await runRewardsPass(db, {
      ...at(T0 + REWARDS_STEP_SEC),
      fetcher: up.fetcher,
    });
    expect(readRewardDays(db, cid(1)).map((d) => d.rate)).toEqual([120]);
    await runRewardsPass(db, { ...at(T0 + 86_400), fetcher: up.fetcher });
    expect(readRewardDays(db, cid(1)).map((d) => [d.day, d.rate])).toEqual([
      [rewardDayOf(T0), 120],
      [rewardDayOf(T0) + 86_400, 120],
    ]);
    expect(readRewardDays(db, cid(1), rewardDayOf(T0) + 1)).toHaveLength(1);
    expect(readMarketReward(db, cid(1))?.firstSeen).toBe(T0);
    db.close();
  });

  it("drops a market only after two complete rounds without it", async () => {
    const db = fresh();
    let list = listOf([100, 50, 20]);
    const up = upstream(() => list);
    await runRewardsPass(db, { ...at(T0), fetcher: up.fetcher });
    // 2 号漏了一轮（跨页挪走、或奖励结束了）：先留着。
    list = [list[0], list[2]];
    const second = await runRewardsPass(db, {
      ...at(T0 + 1800),
      fetcher: up.fetcher,
    });
    expect(second).toMatchObject({ kept: 2, missing: 1, dropped: 0 });
    expect(readMarketReward(db, cid(2))?.missed).toBe(true);
    const third = await runRewardsPass(db, {
      ...at(T0 + 3600),
      fetcher: up.fetcher,
    });
    expect(third).toMatchObject({ missing: 0, dropped: 1 });
    expect(ids(db)).toEqual([cid(1), cid(3)]);
    // 又出现了：当新的，missed 归零。
    list = listOf([100, 50, 20]);
    const fourth = await runRewardsPass(db, {
      ...at(T0 + 5400),
      fetcher: up.fetcher,
    });
    expect(fourth).toMatchObject({ added: 1, missing: 0 });
    expect(readMarketReward(db, cid(2))).toMatchObject({
      missed: false,
      firstSeen: T0 + 5400,
    });
    db.close();
  });

  it("a failed or partial round keeps the table and counts no misses", async () => {
    const db = fresh();
    const good = upstream(() => listOf([50, 40, 30, 20, 10, 5]));
    await runRewardsPass(db, { ...at(T0), fetcher: good.fetcher, pageSize: 3 });
    expect(ids(db)).toHaveLength(6);

    const down = upstream(() => listOf([50, 40, 30, 20, 10, 5]), { failAt: 1 });
    const failed = await runRewardsPass(db, {
      ...at(T0 + 1800),
      fetcher: down.fetcher,
      pageSize: 3,
    });
    expect(failed).toMatchObject({
      pages: 0,
      kept: 0,
      complete: false,
      lastOkAt: T0,
      lastCompleteAt: T0,
    });
    expect(rewardsNeedWarn(failed)).toBe(true);
    expect(ids(db)).toHaveLength(6);

    // 第二页没读到：第一页照样写，后面三个不记「没出现」。
    const half = upstream(() => listOf([50, 40, 30, 20, 10, 5]), { failAt: 2 });
    for (const t of [T0 + 3600, T0 + 5400]) {
      const r = await runRewardsPass(db, {
        ...at(t),
        fetcher: half.fetcher,
        pageSize: 3,
      });
      expect(r).toMatchObject({
        pages: 1,
        kept: 3,
        complete: false,
        lastOkAt: t,
        lastCompleteAt: T0,
      });
      half.asked.length = 0;
    }
    expect(readRewardsLatest(db).map((r) => r.missed)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    db.close();
  });

  it("prunes day rows past 400 days, one hex slice of condition ids per round", () => {
    const db = fresh();
    const day = rewardDayOf(T0);
    const old = day - (REWARDS_DAY_KEEP_DAYS + 1) * 86_400;
    const ins = db.prepare(
      "INSERT INTO rewards_day (condition_id, day, rate_c, max_spread_t, min_size) VALUES (?, ?, 100, 45, 20)",
    );
    const lead = (h: string) => `0x${h}${"0".repeat(63)}`;
    for (const h of ["0", "5", "f"]) {
      ins.run(lead(h), old);
      ins.run(lead(h), day);
    }
    // 第 5 段：只清 0x5… 那一段里 400 天以前的。
    const slot5 =
      (Math.floor(T0 / REWARDS_STEP_SEC) -
        (Math.floor(T0 / REWARDS_STEP_SEC) % 16) +
        5) *
      REWARDS_STEP_SEC;
    expect(pruneRewardDays(db, slot5)).toBe(1);
    const slot15 = slot5 + 10 * REWARDS_STEP_SEC;
    expect(pruneRewardDays(db, slot15)).toBe(1);
    const left = db
      .prepare(
        "SELECT substr(condition_id, 3, 1) AS h, COUNT(*) AS n FROM rewards_day GROUP BY h ORDER BY h",
      )
      .all();
    expect(left).toEqual([
      { h: "0", n: 2 },
      { h: "5", n: 1 },
      { h: "f", n: 1 },
    ]);
    db.close();
  });
});

describe("rewardsLogLine / rewardsNeedWarn", () => {
  const base = {
    startedAt: T0,
    ms: 16_000,
    pages: 15,
    raw: 7_500,
    kept: 7_258,
    added: 40,
    dropped: 12,
    missing: 3,
    duplicates: 9,
    unreadable: 0,
    complete: true,
    capped: false,
    totalRate: 93_956.4,
    pruned: 0,
    error: null,
    lastOkAt: T0,
    lastCompleteAt: T0,
  };

  it("one line per round; warns on errors, the page cap or nothing read", () => {
    expect(rewardsLogLine(base)).toBe(
      "[rewards] 7258 markets ≥ $1/day ($93956/day) from 15 pages in 16000 ms; +40 new, 12 dropped, 3 missing once; 9 duplicates",
    );
    expect(rewardsNeedWarn(base)).toBe(false);
    expect(rewardsNeedWarn({ ...base, capped: true })).toBe(true);
    expect(rewardsNeedWarn({ ...base, error: "rewards page 500" })).toBe(true);
    expect(rewardsNeedWarn({ ...base, pages: 0 })).toBe(true);
    expect(rewardsLogLine({ ...base, duplicates: 0, capped: true })).toContain(
      "stopped at the 20-page cap",
    );
  });
});
