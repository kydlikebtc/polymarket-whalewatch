import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { HoldersResult } from "./holdersService";
import {
  composePretrade,
  depthWithin,
  readKalshiGap,
  readLatestRow,
  readSmartMoney,
  readWhaleFlow,
  underwaterReading,
  yieldReading,
} from "./marketPretrade";

// 市场筹码条(T11)的读数:每一格的空值分支各钉一条。

const CID = `0x${"1".repeat(64)}`;
const H = 3600;
const NOW = 1_900_000_000 - (1_900_000_000 % H) + 1800; // 某个整点过半小时
const META = { outcomes: ["Yes", "No"], closed: false };

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function position(
  wallet: string,
  outcomeIndex: 0 | 1,
  valueUsd: number,
  fetchedAt = NOW - 600,
) {
  db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title,
       size, cost_usd, cur_price, value_usd, fetched_at)
     VALUES (?, ?, ?, ?, 'Q?', ?, ?, 0.5, ?, ?)`,
  ).run(
    wallet,
    CID,
    outcomeIndex,
    outcomeIndex === 0 ? "Yes" : "No",
    valueUsd * 2,
    valueUsd,
    valueUsd,
    fetchedAt,
  );
}

function latest(over: Record<string, unknown> = {}) {
  const row = {
    condition_id: CID,
    rank: 1,
    seen_at: NOW - 60,
    outcome0: "Yes",
    outcome1: "No",
    price: 0.95,
    price1: 0.05,
    bid: 0.94,
    ask: 0.96,
    last_trade: 0.95,
    end_ts: NOW + 10 * 86_400,
    accepting: 1,
    fees_enabled: 0,
    ...over,
  };
  const cols = Object.keys(row);
  db.prepare(
    `INSERT INTO market_latest (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
  ).run(...Object.values(row));
}

describe("聪明钱两边", () => {
  it("从没拍过快照 → null", () => {
    expect(readSmartMoney(db, CID, NOW)).toBeNull();
  });

  it("有快照、这个市场没人持有 → 两边 0,比例 null", () => {
    db.prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, size, cost_usd,
         value_usd, fetched_at) VALUES ('0xw', '0xother', 0, 10, 5000, 5000, ?)`,
    ).run(NOW - 600);
    const s = readSmartMoney(db, CID, NOW)!;
    expect(s.sides.map((x) => x.wallets)).toEqual([0, 0]);
    expect(s.valueShare0).toBeNull();
    expect(s.walletShare0).toBeNull();
    expect(s.stale).toBe(false);
  });

  it("按钱包、按金额两种比例;对冲的钱包两边都不算;旧快照标 stale", () => {
    position("0xa", 0, 3000);
    position("0xb", 0, 5000);
    position("0xc", 1, 2000);
    position("0xd", 0, 2000); // 0xd 两边差不到 2 倍:对冲
    position("0xd", 1, 1500);
    const s = readSmartMoney(db, CID, NOW)!;
    expect(s.sides).toEqual([
      { outcomeIndex: 0, outcome: "Yes", wallets: 2, valueUsd: 8000 },
      { outcomeIndex: 1, outcome: "No", wallets: 1, valueUsd: 2000 },
    ]);
    expect(s.valueShare0).toBeCloseTo(0.8);
    expect(s.walletShare0).toBeCloseTo(2 / 3);
    expect(s.hedged).toBe(1);
    expect(readSmartMoney(db, CID, NOW + 4 * H)!.stale).toBe(true);
  });
});

describe("鲸鱼 24 小时净买入", () => {
  const market = (firstSeen = NOW - 30 * H) =>
    db
      .prepare(
        "INSERT INTO series_market (id, condition_id, first_seen, updated_at) VALUES (7, ?, ?, ?)",
      )
      .run(CID, firstSeen, NOW);
  const hour = (ts: number, through = ts + H) =>
    db
      .prepare(
        "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 0, 0, ?)",
      )
      .run(ts, through, NOW);
  const flow = (
    ts: number,
    bucket: number,
    b0: number,
    s0: number,
    b1: number,
    s1: number,
  ) =>
    db
      .prepare(
        "INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, 7, ?, ?, ?, ?, ?, 1)",
      )
      .run(ts, bucket, b0, s0, b1, s1);
  const top = NOW - (NOW % H);

  it("不在字典里 → not_tracked", () => {
    expect(readWhaleFlow(db, CID, NOW)).toEqual({
      flow: null,
      reason: "not_tracked",
    });
  });

  it("一个读全了的小时都没有 → no_whole_hours", () => {
    market();
    hour(top - H, top - H + 1200); // 没读全
    expect(readWhaleFlow(db, CID, NOW).reason).toBe("no_whole_hours");
  });

  it("只数 ≥ $10k 的两档、只数读全的小时;卖第二个结果算押第一个", () => {
    market();
    hour(top - H);
    hour(top - 2 * H);
    hour(top - 3 * H, top - 3 * H + 100); // 没读全:不算
    flow(top - H, 2, 20_000, 0, 0, 5_000); // 押 Yes 25k
    flow(top - H, 1, 9_000, 0, 0, 0); // < $10k:不算
    flow(top - 2 * H, 3, 0, 60_000, 0, 0); // 卖 Yes 60k = 押 No
    flow(top - 3 * H, 3, 99_000, 0, 0, 0); // 不完整的小时
    flow(top, 3, 99_000, 0, 0, 0); // 当前这一小时还没过完
    const f = readWhaleFlow(db, CID, NOW).flow!;
    expect(f).toEqual({
      minUsd: 10_000,
      hours: 2,
      toward0Usd: 25_000,
      toward1Usd: 60_000,
      netUsd: -35_000,
      fills: 2,
    });
  });

  it("市场进字典之前的小时不算", () => {
    market(top - H + 10);
    hour(top - H);
    hour(top - 2 * H);
    flow(top - 2 * H, 3, 50_000, 0, 0, 0);
    expect(readWhaleFlow(db, CID, NOW).flow).toMatchObject({
      hours: 1,
      toward0Usd: 0,
    });
  });
});

describe("到期年化", () => {
  it("不在行情快照里 → not_in_snapshot", () => {
    expect(yieldReading(readLatestRow(db, CID), NOW).reason).toBe(
      "not_in_snapshot",
    );
  });
  it("快照里那一行太旧 → not_in_snapshot", () => {
    latest({ seen_at: NOW - 3 * H });
    latest({ condition_id: "0xother", seen_at: NOW });
    expect(readLatestRow(db, CID)).toBeNull();
  });
  it("没写结束时间 → no_end_time", () => {
    latest({ end_ts: null });
    expect(yieldReading(readLatestRow(db, CID), NOW).reason).toBe(
      "no_end_time",
    );
  });
  it("两边都不到 90¢ → not_tail", () => {
    latest({ price: 0.6, price1: 0.4, bid: 0.59, ask: 0.61 });
    expect(yieldReading(readLatestRow(db, CID), NOW).reason).toBe("not_tail");
  });
  it("过了结束时间 → past_end;领先一边没有卖一 → no_entry", () => {
    latest({ end_ts: NOW - 60 });
    expect(yieldReading(readLatestRow(db, CID), NOW).reason).toBe("past_end");
    db.prepare("DELETE FROM market_latest").run();
    latest({ ask: null });
    expect(yieldReading(readLatestRow(db, CID), NOW).reason).toBe("no_entry");
  });
  it("和 /yield 同一个算法:96¢ 买进 10 天,无手续费", () => {
    latest();
    const y = yieldReading(readLatestRow(db, CID), NOW).y!;
    expect(y.outcomeIndex).toBe(0);
    expect(y.entry).toBe(0.96);
    expect(y.ret).toBeCloseTo(0.04 / 0.96);
    expect(y.apr).toBeCloseTo(((0.04 / 0.96) * 365) / 10);
  });
  it("第二个结果领先:买进价 = 1 − 第一个结果的买一", () => {
    latest({ price: 0.04, price1: 0.96, bid: 0.03, ask: 0.05 });
    const y = yieldReading(readLatestRow(db, CID), NOW).y!;
    expect(y.outcomeIndex).toBe(1);
    expect(y.outcome).toBe("No");
    expect(y.entry).toBe(0.97);
  });
});

describe("盘口深度", () => {
  it("中点上下 2¢:边界上的档算进去,远处的不算", () => {
    const d = depthWithin({
      bids: [
        { price: 0.5, size: 100 },
        { price: 0.49, size: 100 },
        { price: 0.47, size: 100 },
      ],
      asks: [
        { price: 0.52, size: 100 },
        { price: 0.53, size: 100 },
        { price: 0.6, size: 100 },
      ],
    });
    expect(d.mid).toBe(0.51);
    expect(d.bidUsd).toBe(99); // 50 + 49
    expect(d.askUsd).toBe(105); // 52 + 53
  });
  it("两边都空 → mid null,金额 0(读到了盘口,只是没人挂)", () => {
    expect(depthWithin({ bids: [], asks: [] })).toEqual({
      mid: null,
      bestBid: null,
      bestAsk: null,
      bidUsd: 0,
      askUsd: 0,
    });
  });
  it("只有一边 → 以那一边的最优价为准", () => {
    const d = depthWithin({ bids: [{ price: 0.3, size: 10 }], asks: [] });
    expect(d.mid).toBe(0.3);
    expect(d.bidUsd).toBe(3);
  });
});

const holders = (over: Partial<HoldersResult> = {}): HoldersResult =>
  ({
    conditionId: CID,
    limitPerSide: 100,
    sides: [
      {
        tokenId: "T0",
        outcomeIndex: 0,
        outcome: "Yes",
        capped: false,
        price: 0.5,
        listedCount: 3,
        listedValueUsd: 0,
        smartCount: 0,
        smartValueUsd: 0,
        holders: [
          { shares: 100, avgPrice: 0.6 },
          { shares: 300, avgPrice: 0.4 },
          { shares: 50, avgPrice: null },
        ],
      },
      {
        tokenId: "T1",
        outcomeIndex: 1,
        outcome: "No",
        capped: true,
        price: null,
        listedCount: 1,
        listedValueUsd: 0,
        smartCount: 0,
        smartValueUsd: 0,
        holders: [{ shares: 10, avgPrice: 0.5 }],
      },
    ],
    bothSidesWallets: 0,
    burnAddressExcluded: false,
    openInterestUsd: 10_000,
    topN: 10,
    topShareOfOi: 0.42,
    closed: false,
    fetchedAt: NOW,
    ...over,
  }) as unknown as HoldersResult;

describe("水下占比", () => {
  it("只数有成本价的;没有现价的一边是 null", () => {
    const u = underwaterReading(holders());
    expect(u[0]).toMatchObject({ share: 0.25, holders: 1, capped: false });
    expect(u[1]).toMatchObject({ share: null, holders: 0, capped: true });
  });
});

describe("拼起来", () => {
  it("站内默认不读上游:三格写 not_read,其余照常", () => {
    const p = composePretrade(db, CID, META, {}, NOW);
    expect(p.topHolders).toBeNull();
    expect(p.depth).toBeNull();
    expect(p.unavailable).toEqual([
      { reading: "smartMoney", reason: "no_snapshot" },
      { reading: "whaleFlow24h", reason: "not_tracked" },
      { reading: "topHolders", reason: "not_read" },
      { reading: "underwater", reason: "not_read" },
      { reading: "depth", reason: "not_read" },
      { reading: "yieldToEnd", reason: "not_in_snapshot" },
    ]);
  });

  it("上游读失败只空那两格", () => {
    const p = composePretrade(
      db,
      CID,
      META,
      { holders: null, book: null },
      NOW,
    );
    expect(p.unavailable.filter((m) => m.reason === "upstream_failed")).toEqual(
      [
        { reading: "topHolders", reason: "upstream_failed" },
        { reading: "underwater", reason: "upstream_failed" },
        { reading: "depth", reason: "upstream_failed" },
      ],
    );
  });

  it("未平仓量对不上 → no_open_interest", () => {
    const p = composePretrade(
      db,
      CID,
      META,
      { holders: holders({ topShareOfOi: null }) },
      NOW,
    );
    expect(p.topHolders).toBeNull();
    expect(p.underwater).not.toBeNull();
    expect(p.unavailable).toContainEqual({
      reading: "topHolders",
      reason: "no_open_interest",
    });
  });

  it("已结算:水下、深度、年化不出,写 settled;前十大照给", () => {
    latest();
    const p = composePretrade(
      db,
      CID,
      { ...META, closed: true },
      { holders: holders() },
      NOW,
    );
    expect(p.topHolders).toEqual({
      topN: 10,
      shareOfOi: 0.42,
      openInterestUsd: 10_000,
    });
    expect(p.underwater).toBeNull();
    expect(p.depth).toBeNull();
    expect(p.yieldToEnd).toBeNull();
    expect(
      p.unavailable.filter((m) => m.reason === "settled").map((m) => m.reading),
    ).toEqual(["underwater", "depth", "yieldToEnd"]);
  });

  it("读到盘口:深度带上是哪个结果、什么时候读的", () => {
    const p = composePretrade(
      db,
      CID,
      META,
      {
        book: {
          outcomeIndex: 0,
          outcome: "Yes",
          fetchedAt: NOW,
          bids: [{ price: 0.49, size: 100 }],
          asks: [{ price: 0.51, size: 100 }],
          tickSize: 0.01,
          lastTradePrice: null,
        },
      },
      NOW,
    );
    expect(p.depth).toMatchObject({
      outcomeIndex: 0,
      mid: 0.5,
      bidUsd: 49,
      askUsd: 51,
      range: 0.02,
      fetchedAt: NOW,
    });
  });
});

describe("和 Kalshi 的价差(站内)", () => {
  const pair = (quotedAt: number) =>
    db
      .prepare(
        `INSERT INTO cross_pair (condition_id, side, pm_event, pm_label, kind, ticker,
           event_ticker, kalshi_title, event_score, leg_score, yes_bid, yes_ask, quoted_at)
         VALUES (?, 0, 'e', 'Q?', 'question', 'KX-1', 'KX', 'K', 1, 1, 0.9, 0.92, ?)`,
      )
      .run(CID, quotedAt);

  it("没配对、或报价超过 30 分钟 → 空", () => {
    latest();
    expect(readKalshiGap(db, CID, readLatestRow(db, CID), NOW)).toEqual([]);
    pair(NOW - 31 * 60);
    expect(readKalshiGap(db, CID, readLatestRow(db, CID), NOW)).toEqual([]);
  });

  it("有配对:Kalshi 中点 − Polymarket 中点", () => {
    latest();
    pair(NOW - 60);
    const [k] = readKalshiGap(db, CID, readLatestRow(db, CID), NOW);
    expect(k.pmPrice).toBeCloseTo(0.95);
    expect(k.kalshiPrice).toBeCloseTo(0.91);
    expect(k.gap).toBeCloseTo(-0.04);
  });
});
