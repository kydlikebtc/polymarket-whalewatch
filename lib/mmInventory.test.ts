import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { NEG_RISK_NO_BURN_ADDRESS, parseHoldersBody } from "./marketHolders";
import {
  MM_INV_KEEP_DAYS,
  MM_INV_RUN_KEY,
  MM_LEAD_MIN_MARKETS,
  inventoryFromHolders,
  marketMakersAmong,
  mmLeadReport,
  netOf,
  readMmInventoryRun,
  readMmSkew,
  resetMmInventoryState,
  runMmInventoryPass,
} from "./mmInventory";

// 假钱包、假市场。
const MM1 = "0x" + "a1".repeat(20);
const MM2 = "0x" + "b2".repeat(20);
const RETAIL = "0x" + "c3".repeat(20);
const UNKNOWN = "0x" + "d4".repeat(20);
const cid = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const HOUR = 1_800_000_000 - (1_800_000_000 % 3600);

function stats(db: DB, wallet: string, markets: number) {
  db.prepare(
    "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, ?, ?)",
  ).run(wallet, markets, HOUR);
}

function market(
  db: DB,
  c: string,
  rank: number,
  extra: Partial<{ short: number; seen: number }> = {},
) {
  db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, title, outcome0, outcome1, price, price1, short_window)
     VALUES (?, ?, ?, ?, 'Yes', 'No', 0.4, 0.6, ?)`,
  ).run(c, rank, extra.seen ?? HOUR + 60, `Market ${rank}`, extra.short ?? 0);
}

const holder = (
  wallet: string,
  amount: number,
  idx: number,
  price: number,
) => ({
  proxy_wallet: wallet,
  amount,
  outcome_index: idx,
  current_value: amount * price,
  entry_cost_usdc: amount * price,
});

function body(yes: unknown[], no: unknown[]) {
  return {
    data: [
      { token_id: "t0", holders: yes },
      { token_id: "t1", holders: no },
    ],
  };
}

beforeEach(() => resetMmInventoryState());

describe("netOf", () => {
  it("净多哪一边、多少股、折成美元;不到 $1,000 算持平", () => {
    expect(netOf(10_000, 2_000, 0.4, 0.6)).toEqual({
      longIdx: 0,
      shares: 8_000,
      usd: 3_200,
    });
    expect(netOf(1_000, 6_000, 0.4, 0.6)).toEqual({
      longIdx: 1,
      shares: 5_000,
      usd: 3_000,
    });
    expect(netOf(1_000, 6_000, 0.4, null).usd).toBeCloseTo(3_000);
    expect(netOf(3_000, 1_000, 0.4, 0.6).longIdx).toBeNull();
    expect(netOf(0, 0, null, null)).toEqual({
      longIdx: null,
      shares: 0,
      usd: null,
    });
  });
});

describe("inventoryFromHolders", () => {
  it("只数已识别做市商,销毁地址不数,两边都拿的按股数相减", () => {
    const db = openDb(":memory:");
    stats(db, MM1, 4_000);
    stats(db, MM2, 1_000);
    stats(db, RETAIL, 30);
    const makers = marketMakersAmong(db, [
      MM1,
      MM2,
      RETAIL,
      UNKNOWN,
      NEG_RISK_NO_BURN_ADDRESS,
    ]);
    expect([...makers].sort()).toEqual([MM1, MM2]);
    const groups = parseHoldersBody(
      body(
        [
          holder(MM1, 50_000, 0, 0.4),
          holder(RETAIL, 90_000, 0, 0.4),
          holder(MM2, 5_000, 0, 0.4),
        ],
        [
          holder(NEG_RISK_NO_BURN_ADDRESS, 9_000_000, 1, 0.6),
          holder(MM1, 10_000, 1, 0.6),
          holder(UNKNOWN, 70_000, 1, 0.6),
          holder(MM2, 25_000, 1, 0.6),
        ],
      ),
    );
    const row = inventoryFromHolders(cid(1), groups, makers, {
      hour: HOUR,
      readAt: HOUR + 30,
      outcome0: "Yes",
      outcome1: "No",
      price0: 0.5,
      price1: 0.5,
    });
    expect(row).toMatchObject({
      mmWallets: 2,
      shares0: 55_000,
      shares1: 35_000,
      holders0: 3,
      holders1: 4,
      price0: 0.4,
      price1: 0.6,
    });
    expect(row.top).toEqual([
      { wallet: MM1, net: 40_000 },
      { wallet: MM2, net: -20_000 },
    ]);
    db.close();
  });
});

describe("runMmInventoryPass", () => {
  it("读前 50 名里这一小时没读的市场,存一行(没有做市商也存),记运行记录,清掉 90 天前的", async () => {
    const db = openDb(":memory:");
    stats(db, MM1, 4_000);
    market(db, cid(1), 1);
    market(db, cid(2), 2);
    market(db, cid(3), 3, { short: 1 }); // 短周期盘不读
    market(db, cid(4), 60); // 名次太后不读
    market(db, cid(5), 4, { seen: HOUR - 3_600 }); // 快照里旧了不读
    db.prepare(
      `INSERT INTO mm_inventory (condition_id, ts, read_at, holders0, holders1, mm_wallets, shares0, shares1)
       VALUES (?, ?, ?, 0, 0, 0, 0, 0)`,
    ).run(
      cid(9),
      HOUR - (MM_INV_KEEP_DAYS + 1) * 86_400,
      HOUR - (MM_INV_KEEP_DAYS + 1) * 86_400,
    );
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      const c = new URL(url).searchParams.get("condition")!;
      asked.push(c);
      expect(new URL(url).searchParams.get("include_pnl")).toBe("true");
      const json =
        c === cid(1)
          ? body([holder(MM1, 20_000, 0, 0.4)], [holder(RETAIL, 1_000, 1, 0.6)])
          : body([holder(RETAIL, 500, 0, 0.4)], []);
      return new Response(JSON.stringify(json), { status: 200 });
    };
    const run = await runMmInventoryPass(db, {
      nowSec: () => HOUR + 120,
      nowMs: () => 0,
      fetcher,
    });
    expect(asked.sort()).toEqual([cid(1), cid(2)]);
    expect(run).toMatchObject({
      scope: 2,
      due: 2,
      asked: 2,
      stored: 2,
      withMm: 1,
      failed: 0,
      pruned: 1,
    });
    expect(run.lastOkAt).toBe(HOUR + 120);
    expect(readMmInventoryRun(db)).toMatchObject({ stored: 2, withMm: 1 });
    expect(
      db.prepare("SELECT value FROM config WHERE key = ?").get(MM_INV_RUN_KEY),
    ).toBeTruthy();
    const rows = db
      .prepare(
        "SELECT condition_id, ts, mm_wallets, shares0 FROM mm_inventory ORDER BY condition_id",
      )
      .all();
    expect(rows).toEqual([
      { condition_id: cid(1), ts: HOUR, mm_wallets: 1, shares0: 20_000 },
      { condition_id: cid(2), ts: HOUR, mm_wallets: 0, shares0: 0 },
    ]);
    // 同一小时再跑一轮:都读过了,不再问。
    const again = await runMmInventoryPass(db, {
      nowSec: () => HOUR + 720,
      nowMs: () => 0,
      fetcher,
    });
    expect(again).toMatchObject({ due: 0, asked: 0, stored: 0 });
    expect(asked).toHaveLength(2);
    db.close();
  });

  it("失败的记下来、一小时最多问 2 次;失败满 4 次收手", async () => {
    const db = openDb(":memory:");
    for (let i = 1; i <= 8; i++) market(db, cid(i), i);
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response("busy", { status: 429 });
    };
    const r1 = await runMmInventoryPass(db, {
      nowSec: () => HOUR + 60,
      nowMs: () => 0,
      fetcher,
    });
    expect(r1.failed).toBe(4);
    expect(r1.aborted).toBe(true);
    expect(r1.stored).toBe(0);
    expect(r1.error).toBe("holders 429");
    expect(r1.lastOkAt).toBeNull();
    // 同一小时再跑几轮(快照还新鲜):每个市场最多问 2 次,8 个市场一共 16 次。
    for (let i = 0; i < 6; i++) {
      await runMmInventoryPass(db, {
        nowSec: () => HOUR + 120 + i * 30,
        nowMs: () => 0,
        fetcher,
      });
    }
    expect(calls).toBe(16);
    db.close();
  });
});

function seedRow(
  db: DB,
  c: string,
  ts: number,
  s0: number,
  s1: number,
  p0: number,
  wallets = 1,
) {
  db.prepare(
    `INSERT INTO mm_inventory (condition_id, ts, read_at, outcome0, outcome1, price0, price1, holders0, holders1, mm_wallets, shares0, shares1, top_json)
     VALUES (?, ?, ?, 'Yes', 'No', ?, ?, 40, 100, ?, ?, ?, ?)`,
  ).run(
    c,
    ts,
    ts + 90,
    p0,
    1 - p0,
    wallets,
    s0,
    s1,
    JSON.stringify([{ wallet: MM1, net: s0 - s1 }]),
  );
}

describe("readMmSkew", () => {
  it("最近 3 小时里的最新读数,和 24 小时前那一小时比;旧了是 null", () => {
    const db = openDb(":memory:");
    seedRow(db, cid(1), HOUR - 86_400, 1_000, 20_000, 0.5);
    seedRow(db, cid(1), HOUR - 3_600, 30_000, 5_000, 0.4);
    seedRow(db, cid(1), HOUR, 40_000, 5_000, 0.4);
    const s = readMmSkew(db, cid(1), HOUR + 600)!;
    expect(s).toMatchObject({
      wallets: 1,
      truncated: true,
      net: { longIdx: 0, shares: 35_000, usd: 14_000 },
      top: [{ wallet: MM1, net: 35_000, usd: 14_000 }],
      dayAgo: { net: { longIdx: 1, shares: 19_000 } },
    });
    expect(readMmSkew(db, cid(1), HOUR + 4 * 3_600)).toBeNull();
    expect(readMmSkew(db, cid(2), HOUR)).toBeNull();
    db.close();
  });
});

describe("mmLeadReport", () => {
  it("一个市场一天一个读数,24 小时后往做市商多的那边走算领先,反方向算被吃,0.5¢ 以内算没动", () => {
    const db = openDb(":memory:");
    const now = HOUR + 40 * 86_400;
    const day0 = HOUR + 30 * 86_400;
    // 市场 1:净多 Yes $8,000,24 小时后 Yes 涨 3¢ → 领先。同一天后面一小时不再取。
    seedRow(db, cid(1), day0, 30_000, 10_000, 0.4);
    seedRow(db, cid(1), day0 + 3_600, 30_000, 10_000, 0.41);
    seedRow(db, cid(1), day0 + 86_400, 30_000, 10_000, 0.43);
    // 市场 2:净多 No,Yes 涨 5¢ → 反方向。
    seedRow(db, cid(2), day0, 1_000, 30_000, 0.6);
    seedRow(db, cid(2), day0 + 86_400, 1_000, 30_000, 0.65);
    // 市场 3:没动。
    seedRow(db, cid(3), day0, 30_000, 0, 0.5);
    seedRow(db, cid(3), day0 + 86_400, 30_000, 0, 0.502);
    // 不取的:净持仓不够 $5,000、价格快到头了、24 小时后没读、没有做市商。
    seedRow(db, cid(4), day0, 10_000, 0, 0.4);
    seedRow(db, cid(4), day0 + 86_400, 10_000, 0, 0.6);
    seedRow(db, cid(5), day0, 900_000, 0, 0.98);
    seedRow(db, cid(5), day0 + 86_400, 900_000, 0, 0.99);
    seedRow(db, cid(6), day0, 90_000, 0, 0.4);
    seedRow(db, cid(7), day0, 90_000, 0, 0.4, 0);
    seedRow(db, cid(7), day0 + 86_400, 90_000, 0, 0.6, 0);
    const r = mmLeadReport(db, now);
    expect(r).toMatchObject({
      readings: 3,
      markets: 3,
      same: 1,
      against: 1,
      flat: 1,
      hitRate: 0.5,
      enough: false,
    });
    expect(r.minMarkets).toBe(MM_LEAD_MIN_MARKETS);
    expect(r.avgTowardCents).toBeCloseTo((3 - 5 + 0.2) / 3);
    expect(r.recorded).toMatchObject({ rows: 14, markets: 7 });
    expect(r.interval!.lo).toBeLessThan(0.5);
    db.close();
  });

  it("空表:没有读数,结论是 null", () => {
    const db = openDb(":memory:");
    const r = mmLeadReport(db, HOUR);
    expect(r).toMatchObject({
      readings: 0,
      hitRate: null,
      interval: null,
      avgTowardCents: null,
      enough: false,
    });
    expect(r.recorded).toEqual({ rows: 0, markets: 0, firstAt: null });
    db.close();
  });
});
