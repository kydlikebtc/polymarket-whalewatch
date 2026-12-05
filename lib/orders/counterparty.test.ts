import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import type { MarketTradesResult } from "../polymarket";
import type { Trade } from "../types";
import {
  COUNTERPARTY_RULES,
  loadOrderCounterparty,
  pickCounterparties,
  readOrderCounterparty,
  summarizeCounterparties,
  UpstreamBudget,
  type MarketTradesReader,
} from "./counterparty";
import { maybePruneOrderFills } from "./store";

// 合单的对手盘（拆单聚合 S28，P26）。验收：
//   2. 夹具：一张三笔的合单，挂单方两个钱包加一个做市商，占比和标签对；交易哈希对不上的行不算；
//   3. 读过的合单再点不调上游；限速超了答 429（这里是 "rate_limited"，路由另测）。

const T0 = 1_796_000_000;
const CID = `0x${"a".repeat(64)}`;
const ME = `0x${"1".repeat(40)}`;
const A = `0x${"a".repeat(40)}`;
const B = `0x${"b".repeat(40)}`;
const MM = `0x${"c".repeat(40)}`;
const STRANGER = `0x${"d".repeat(40)}`;

function trade(over: Partial<Trade>): Trade {
  return {
    proxyWallet: ME,
    side: "BUY",
    asset: "111",
    conditionId: CID,
    size: 1_000,
    price: 0.5,
    timestamp: T0,
    title: "Will it rain?",
    slug: "rain",
    eventSlug: "rain",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: "0xt1",
    ...over,
  };
}

let seq = 0;
/** 一张收了单的合单，三笔吃单（0xt1、0xt2、0xt3），外加一笔挂单成交（0xm，taker = 0）。 */
function seedOrder(
  db: DB,
  over: { state?: string; firstTs?: number } = {},
): number {
  seq++;
  const id = Number(
    db
      .prepare(
        `INSERT INTO orders (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome, outcome_index,
           title, first_ts, last_ts, fills, usd, shares, vwap, fired_at, mode, rule_version, state)
         VALUES (?, NULL, 0, 'root', ?, '111', 'BUY', ?, 'Yes', 0, 'Will it rain?', ?, ?, 3, 6000, 12000, 0.5, ?, 'shadow', 1, ?)`,
      )
      .run(
        `k${seq}`,
        ME,
        CID,
        over.firstTs ?? T0,
        (over.firstTs ?? T0) + 120,
        (over.firstTs ?? T0) + 120,
        over.state ?? "closed",
      ).lastInsertRowid,
  );
  const fill = db.prepare(
    "INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, taker) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const t = over.firstTs ?? T0;
  fill.run(`f${seq}:1`, id, id, t, 3000, 6000, 0.5, "0xT1", 1);
  fill.run(`f${seq}:2`, id, id, t + 60, 2000, 4000, 0.5, "0xt2", 1);
  fill.run(`f${seq}:3`, id, id, t + 120, 1000, 2000, 0.5, "0xt3", 1);
  fill.run(`f${seq}:m`, id, id, t + 90, 500, 1000, 0.5, "0xm", 0);
  return id;
}

/** 市场成交（连挂单方）：A 在两笔里、B 一笔、做市商一笔；交易哈希对不上的、别的市场的、自己的行不算。 */
const MARKET_ROWS: Trade[] = [
  trade({
    timestamp: T0 + 600,
    transactionHash: "0xlater",
    proxyWallet: STRANGER,
  }),
  // 0xt3：我吃 2000 份，MM 卖 2000 份。
  trade({ timestamp: T0 + 120, transactionHash: "0xt3", size: 2_000 }),
  trade({
    timestamp: T0 + 120,
    transactionHash: "0xt3",
    proxyWallet: MM,
    side: "SELL",
    size: 2_000,
  }),
  // 0xm 是我自己挂单成交的那笔：对面不算对手（不是我吃的）。
  trade({
    timestamp: T0 + 90,
    transactionHash: "0xm",
    proxyWallet: STRANGER,
    size: 1_000,
  }),
  // 0xt2：B 卖 4000 份。
  trade({ timestamp: T0 + 60, transactionHash: "0xt2", size: 4_000 }),
  trade({
    timestamp: T0 + 60,
    transactionHash: "0xt2",
    proxyWallet: B,
    side: "SELL",
    size: 4_000,
  }),
  // 0xt1：A 卖 5000 份、对立代币上 A 再买 1000 份（铸造，同一笔交易）；别的市场的同哈希行不算。
  trade({ timestamp: T0, transactionHash: "0xt1", size: 6_000 }),
  trade({
    timestamp: T0,
    transactionHash: "0xt1",
    proxyWallet: A,
    side: "SELL",
    size: 5_000,
  }),
  trade({
    timestamp: T0,
    transactionHash: "0xt1",
    proxyWallet: A,
    asset: "222",
    outcome: "No",
    outcomeIndex: 1,
    size: 1_000,
  }),
  trade({
    timestamp: T0,
    transactionHash: "0xt1",
    proxyWallet: STRANGER,
    conditionId: `0x${"e".repeat(64)}`,
  }),
  // 首笔以前的一行：上游翻到这里就停。
  trade({
    timestamp: T0 - 30,
    transactionHash: "0xold",
    proxyWallet: STRANGER,
  }),
];

function fixtureDb(): DB {
  const db = openDb(":memory:");
  // A 在聪明钱名单上（全局榜），MM 交易过 1,500 个市场。
  db.prepare(
    "INSERT INTO smart_wallets (address, score, is_whitelist, source) VALUES (?, 80, 0, 'leaderboard')",
  ).run(A);
  db.prepare(
    "INSERT INTO wallet_stats (wallet, settled_count, markets_traded, fetched_at) VALUES (?, 10, 1500, ?)",
  ).run(MM, T0);
  return db;
}

const reader = (rows: Trade[], over: Partial<MarketTradesResult> = {}) =>
  vi.fn<MarketTradesReader>(async () => ({
    rows,
    pages: 1,
    oldestTs: Math.min(...rows.map((r) => r.timestamp)),
    truncated: false,
    ...over,
  }));

describe("对手盘：挑对手和汇总", () => {
  it("同一笔交易里别的钱包、同一个市场；按钱包合计，按金额排", () => {
    const { parties, matched } = pickCounterparties(
      ["0xT1", "0xt2", "0xt3"],
      ME,
      CID,
      MARKET_ROWS,
    );
    expect(matched).toBe(3);
    expect(parties.map((p) => [p.wallet, p.usd, p.shares, p.rows])).toEqual([
      [A, 3_000, 6_000, 2],
      [B, 2_000, 4_000, 1],
      [MM, 1_000, 2_000, 1],
    ]);
    // 翻页时重复出现的同一行只算一次。
    expect(
      pickCounterparties(["0xt2"], ME, CID, [...MARKET_ROWS, MARKET_ROWS[5]])
        .parties[0].usd,
    ).toBe(2_000);
  });

  it("前三写占比，其余合成一行，集中度是前三的占比", () => {
    const p = (w: string, usd: number) => ({
      wallet: w,
      usd,
      shares: usd * 2,
      rows: 1,
    });
    const s = summarizeCounterparties([
      p("a", 50),
      p("b", 20),
      p("c", 10),
      p("d", 10),
      p("e", 10),
    ]);
    expect(s.totalUsd).toBe(100);
    expect(s.top.map((x) => x.wallet)).toEqual(["a", "b", "c"]);
    expect(s.others).toEqual({ wallets: 2, usd: 20, share: 0.2 });
    expect(s.concentration).toBe(0.8);
    expect(summarizeCounterparties([])).toMatchObject({
      totalUsd: 0,
      others: null,
      concentration: null,
    });
  });

  it("限速：一分钟里最多 perMinute 次，一次预留不够就一次也不留；用不上的还回去", () => {
    let now = 0;
    const b = new UpstreamBudget(10, () => now);
    expect(b.take(6)).toBe(true);
    expect(b.take(6)).toBe(false);
    b.give(5);
    expect(b.take(6)).toBe(true);
    expect(b.take(4)).toBe(false);
    now = 60_001;
    expect(b.take(10)).toBe(true);
  });
});

describe("对手盘：点开一张合单", () => {
  it("验收 2：三笔的合单，两个钱包加一个做市商，占比和标签对；落库", async () => {
    const db = fixtureDb();
    const id = seedOrder(db);
    const read = reader(MARKET_ROWS);
    const r = await loadOrderCounterparty(db, id, {
      read,
      budget: new UpstreamBudget(30),
      nowSec: T0 + 3600,
    });
    expect(r).toMatchObject({
      orderId: id,
      state: "ok",
      readAt: T0 + 3600,
      fills: 3,
      matchedFills: 3,
      totalUsd: 6_000,
      wallets: 3,
      others: null,
      concentration: 1,
    });
    if (typeof r === "string") throw new Error(r);
    expect(
      r.top.map((p) => [p.wallet, p.share, p.smartLabel, p.marketMaker]),
    ).toEqual([
      [A, 0.5, "🏛 全局榜", false],
      [B, 2_000 / 6_000, null, false],
      [MM, 1_000 / 6_000, null, true],
    ]);
    // 读的是这个市场、连挂单方，翻到首笔为止。
    expect(read).toHaveBeenCalledWith(
      { condition: CID, takerOnly: false },
      {
        untilTs: T0,
        maxPages: COUNTERPARTY_RULES.maxPages,
        limit: COUNTERPARTY_RULES.pageRows,
      },
    );
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM order_counterparties WHERE order_id = ?",
        )
        .get(id),
    ).toEqual({ n: 3 });
  });

  it("验收 3：读过的再点不调上游；限速不够答 rate_limited，什么都不写", async () => {
    const db = fixtureDb();
    const id = seedOrder(db);
    const first = reader(MARKET_ROWS);
    await loadOrderCounterparty(db, id, {
      read: first,
      budget: new UpstreamBudget(30),
      nowSec: T0 + 3600,
    });
    const again = reader(MARKET_ROWS);
    const r = await loadOrderCounterparty(db, id, {
      read: again,
      budget: new UpstreamBudget(30),
    });
    expect(again).not.toHaveBeenCalled();
    expect(r).toMatchObject({ state: "ok", readAt: T0 + 3600, wallets: 3 });

    const other = seedOrder(db);
    const tight = new UpstreamBudget(COUNTERPARTY_RULES.maxPages - 1);
    const read = reader(MARKET_ROWS);
    expect(
      await loadOrderCounterparty(db, other, { read, budget: tight }),
    ).toBe("rate_limited");
    expect(read).not.toHaveBeenCalled();
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM order_counterparty_reads WHERE order_id = ?",
        )
        .get(other),
    ).toEqual({ n: 0 });
  });

  it("上游翻不到首笔：记 out_of_reach，不再读；上游失败：抛错，什么都不写，预留还回去", async () => {
    const db = fixtureDb();
    const id = seedOrder(db);
    const shallow = reader(MARKET_ROWS.slice(0, 2), {
      pages: COUNTERPARTY_RULES.maxPages,
      truncated: true,
    });
    const r = await loadOrderCounterparty(db, id, {
      read: shallow,
      budget: new UpstreamBudget(30),
      nowSec: T0 + 99,
    });
    expect(r).toMatchObject({
      state: "out_of_reach",
      wallets: 0,
      oldestTs: T0 + 120,
      concentration: null,
    });
    expect(readOrderCounterparty(db, id)).toMatchObject({
      state: "out_of_reach",
    });

    const other = seedOrder(db);
    const budget = new UpstreamBudget(COUNTERPARTY_RULES.maxPages);
    const fail = vi.fn<MarketTradesReader>(async () => {
      throw new Error("getMarketTrades 500");
    });
    await expect(
      loadOrderCounterparty(db, other, { read: fail, budget }),
    ).rejects.toThrow("500");
    expect(readOrderCounterparty(db, other)).toBeNull();
    expect(budget.take(COUNTERPARTY_RULES.maxPages)).toBe(true);
  });

  it("没有这张合单、还在成交、成交明细已清理、没有自己吃单的成交：不调上游", async () => {
    const db = fixtureDb();
    expect(await loadOrderCounterparty(db, 999, { read: reader([]) })).toBe(
      "not_found",
    );
    const open = seedOrder(db, { state: "open" });
    expect(readOrderCounterparty(db, open)).toMatchObject({
      state: "open",
      fills: 3,
    });
    const old = seedOrder(db, { firstTs: T0 - 100 * 86_400 });
    maybePruneOrderFills(db, T0);
    expect(readOrderCounterparty(db, old)).toMatchObject({ state: "pruned" });
    const makerOnly = seedOrder(db);
    db.prepare("UPDATE order_fills SET taker = 0 WHERE order_id = ?").run(
      makerOnly,
    );
    expect(readOrderCounterparty(db, makerOnly)).toMatchObject({
      state: "no_taker_fills",
    });
  });

  it("读过的结果和成交明细一起留 90 天", async () => {
    const db = fixtureDb();
    const id = seedOrder(db);
    await loadOrderCounterparty(db, id, {
      read: reader(MARKET_ROWS),
      budget: new UpstreamBudget(30),
      nowSec: T0,
    });
    maybePruneOrderFills(db, T0 + 91 * 86_400);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM order_counterparty_reads").get(),
    ).toEqual({ n: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM order_counterparties").get(),
    ).toEqual({ n: 0 });
  });
});
