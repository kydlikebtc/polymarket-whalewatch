import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  aggregateHourFlows,
  FLOW_BUCKET,
  FLOW_FLOOR_USD,
  FLOW_HOUR_LINES,
  FLOW_KEEP_DAYS,
  FLOW_MARKET_OTHER,
  FLOW_MARKET_SHORT,
  FLOW_SETTLE_SEC,
  flowLogLine,
  marketResolver,
  pruneFlows,
  runFlowBuckets,
  sizeBucket,
  type FlowContext,
  type FlowRunDeps,
} from "./flowBuckets";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import type { SmartTag } from "./smartWallets";
import type { Trade } from "./types";

// 2026-11-10 03:00:00 UTC。
const H3 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;
const H2 = H3 - HOUR_SEC;
const H1 = H3 - 2 * HOUR_SEC;
const noPause = async () => {};

const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;
const W1 = "0x1111111111111111111111111111111111111111";
const W2 = "0x2222222222222222222222222222222222222222";
const W3 = "0x3333333333333333333333333333333333333333";

let seq = 0;
/** 一笔成交:usd = size × price,这里 price 固定 0.5。 */
function trade(o: {
  ts: number;
  usd: number;
  side?: "BUY" | "SELL";
  outcome?: number;
  market?: number;
  wallet?: string;
  slug?: string;
  eventSlug?: string;
  conditionId?: string;
}): Trade {
  const market = o.market ?? 1;
  return {
    proxyWallet: o.wallet ?? W1,
    side: o.side ?? "BUY",
    asset: `asset-${market}-${o.outcome ?? 0}`,
    conditionId: o.conditionId ?? cid(market),
    size: o.usd * 2,
    price: 0.5,
    timestamp: o.ts,
    title: `market ${market}`,
    slug: o.slug ?? `market-${market}`,
    eventSlug: o.eventSlug ?? `event-${market}`,
    outcome: (o.outcome ?? 0) === 0 ? "Yes" : "No",
    outcomeIndex: o.outcome ?? 0,
    transactionHash: `0xtx${++seq}`,
  };
}

const plainCtx: FlowContext = {
  marketIdOf: (t) => Number(BigInt(t.conditionId)),
  isSmart: () => false,
  firstTsOf: () => undefined,
};

interface FlowRow {
  ts: number;
  market_id: number;
  bucket: number;
  buy0: number;
  sell0: number;
  buy1: number;
  sell1: number;
  n: number;
}
const flows = (db: DB): FlowRow[] =>
  db
    .prepare("SELECT * FROM series_flow_1h ORDER BY ts, market_id, bucket")
    .all() as FlowRow[];
interface HourRow {
  ts: number;
  through: number;
  fills: number;
  usd: number;
  updated_at: number;
}
const hours = (db: DB): HourRow[] =>
  db
    .prepare(
      "SELECT ts, through, fills, usd, updated_at FROM series_flow_hour ORDER BY ts",
    )
    .all() as HourRow[];
/** 每小时那四条线:[笔数, 金额] × FLOW_HOUR_LINES。 */
const lines = (db: DB): { ts: number; lines: (number | null)[] }[] =>
  (
    db
      .prepare(
        `SELECT ts, ${FLOW_HOUR_LINES.map((l) => `fills_${l.key}, usd_${l.key}`).join(", ")}
           FROM series_flow_hour ORDER BY ts`,
      )
      .all() as Record<string, number | null>[]
  ).map((r) => ({
    ts: r.ts as number,
    lines: FLOW_HOUR_LINES.flatMap((l) => [
      r[`fills_${l.key}`],
      r[`usd_${l.key}`],
    ]),
  }));

function dictMarket(db: DB, id: number): void {
  db.prepare(
    "INSERT INTO series_market (id, condition_id, first_seen, updated_at) VALUES (?, ?, 0, 0)",
  ).run(id, cid(id));
}

function latestMarket(
  db: DB,
  n: number,
  o: { marketId: number | null; short?: boolean },
): void {
  db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, short_window)
     VALUES (?, ?, 1, 0, ?)`,
  ).run(cid(n), o.marketId, o.short ? 1 : 0);
}

function run(
  db: DB,
  trades: Trade[],
  windowAtSec: number,
  over: Partial<FlowRunDeps> = {},
) {
  return runFlowBuckets({
    db,
    trades,
    effectiveSinceSec: windowAtSec - 6 * HOUR_SEC,
    sideFailed: false,
    floorUsd: FLOW_FLOOR_USD,
    windowAtSec,
    smart: new Map<string, SmartTag>(),
    pause: noPause,
    ...over,
  });
}

describe("sizeBucket", () => {
  it("两条线都算在上面那一档", () => {
    expect(sizeBucket(2_000)).toBe(1);
    expect(sizeBucket(9_999.99)).toBe(1);
    expect(sizeBucket(10_000)).toBe(2);
    expect(sizeBucket(49_999.99)).toBe(2);
    expect(sizeBucket(50_000)).toBe(3);
    expect(sizeBucket(2_500_000)).toBe(3);
  });
});

describe("aggregateHourFlows", () => {
  it("按市场和档位汇总,四个金额各归各的列", () => {
    const r = aggregateHourFlows(
      [
        trade({ ts: H3 + 10, usd: 3_000 }),
        trade({ ts: H3 + 20, usd: 4_000 }),
        trade({ ts: H3 + 30, usd: 12_000, side: "SELL" }),
        trade({ ts: H3 + 40, usd: 60_000, outcome: 1 }),
        trade({ ts: H3 + 50, usd: 5_000, outcome: 1, side: "SELL" }),
        trade({ ts: H3 + 60, usd: 2_500, market: 2 }),
      ],
      H3,
      H3 + HOUR_SEC,
      plainCtx,
    );
    expect(r.cells).toEqual([
      {
        marketId: 1,
        bucket: 1,
        buy0: 7_000,
        sell0: 0,
        buy1: 0,
        sell1: 5_000,
        n: 3,
      },
      {
        marketId: 1,
        bucket: 2,
        buy0: 0,
        sell0: 12_000,
        buy1: 0,
        sell1: 0,
        n: 1,
      },
      {
        marketId: 1,
        bucket: 3,
        buy0: 0,
        sell0: 0,
        buy1: 60_000,
        sell1: 0,
        n: 1,
      },
      {
        marketId: 2,
        bucket: 1,
        buy0: 2_500,
        sell0: 0,
        buy1: 0,
        sell1: 0,
        n: 1,
      },
    ]);
    expect(r.fills).toBe(6);
    expect(r.usd).toBe(86_500);
    expect(r.skipped).toBe(0);
  });

  it("这一小时之外的成交不算,也不算跳过", () => {
    const r = aggregateHourFlows(
      [
        trade({ ts: H3 - 1, usd: 3_000 }),
        trade({ ts: H3, usd: 3_000 }),
        trade({ ts: H3 + 1_799, usd: 3_000 }),
        // through 是「读到这一刻之前」:正好落在这一刻上的留给下一轮。
        trade({ ts: H3 + 1_800, usd: 3_000 }),
      ],
      H3,
      H3 + 1_800,
      plainCtx,
    );
    expect(r.fills).toBe(2);
    expect(r.skipped).toBe(0);
  });

  it("结果序号不是 0 / 1、金额不是正数的成交跳过并计数", () => {
    const zero = trade({ ts: H3 + 5, usd: 0 });
    const broken = { ...trade({ ts: H3 + 6, usd: 3_000 }), size: Number.NaN };
    const r = aggregateHourFlows(
      [
        trade({ ts: H3 + 1, usd: 3_000, outcome: 2 }),
        zero,
        broken,
        trade({ ts: H3 + 7, usd: 3_000 }),
      ],
      H3,
      H3 + HOUR_SEC,
      plainCtx,
    );
    expect(r.fills).toBe(1);
    expect(r.skipped).toBe(3);
  });

  it("四条线:单笔不小于这条线的都算(正好压线也算),和分档是同一批成交", () => {
    const flows = aggregateHourFlows(
      [
        trade({ ts: H2 + 1, usd: 2_000 }),
        trade({ ts: H2 + 2, usd: 10_000, side: "SELL" }),
        trade({ ts: H2 + 3, usd: 60_000, market: 2 }),
        trade({ ts: H2 + 4, usd: 100_000, outcome: 1 }),
        trade({ ts: H2 + 5, usd: 1_250_000.5, market: 3 }),
        // 跳过的和窗口外的不算。
        trade({ ts: H2 + 6, usd: 2_000_000, outcome: 2 }),
        trade({ ts: H3, usd: 5_000_000 }),
      ],
      H2,
      H3,
      plainCtx,
    );
    expect(flows.fills).toBe(5);
    // 买入是各条线里主动买的那几笔:$10,000 那笔是卖。
    expect(flows.buy).toBe(1_412_000.5);
    expect(flows.lines).toEqual([
      { fills: 4, usd: 1_420_000.5, buy: 1_410_000.5 },
      { fills: 3, usd: 1_410_000.5, buy: 1_410_000.5 },
      { fills: 2, usd: 1_350_000.5, buy: 1_350_000.5 },
      { fills: 1, usd: 1_250_000.5, buy: 1_250_000.5 },
    ]);
    // 前两条线就是 2、3 档的下限。
    const inBuckets = (min: number) =>
      flows.cells
        .filter((c) => c.bucket >= min && c.bucket <= FLOW_BUCKET.large)
        .reduce((a, c) => a + c.n, 0);
    expect(inBuckets(FLOW_BUCKET.mid)).toBe(flows.lines[0].fills);
    expect(inBuckets(FLOW_BUCKET.large)).toBe(flows.lines[1].fills);
  });

  it("聪明钱是叠在金额档上面的一层,同一笔在两档里各出现一次", () => {
    const r = aggregateHourFlows(
      [
        trade({ ts: H3 + 1, usd: 12_000, wallet: W1 }),
        trade({ ts: H3 + 2, usd: 3_000, wallet: W2 }),
      ],
      H3,
      H3 + HOUR_SEC,
      { ...plainCtx, isSmart: (w) => w === W1 },
    );
    expect(r.cells.map((c) => [c.bucket, c.buy0, c.n])).toEqual([
      [FLOW_BUCKET.small, 3_000, 1],
      [FLOW_BUCKET.mid, 12_000, 1],
      [FLOW_BUCKET.smart, 12_000, 1],
    ]);
    // 合计只数 1–3 档。
    expect(r.fills).toBe(2);
    expect(r.usd).toBe(15_000);
    // 聪明钱那一层另有一份全站合计。
    expect(r.smart).toEqual({ fills: 1, usd: 12_000, buy: 12_000 });
    expect(r.fresh).toEqual({ fills: 0, usd: 0, buy: 0 });
  });

  it("两层的全站合计:买入只加主动买的,卖出不算进买入", () => {
    const at = H3 + 100;
    const r = aggregateHourFlows(
      [
        trade({ ts: at, usd: 3_000, wallet: W1 }),
        trade({ ts: at, usd: 20_000, wallet: W1, side: "SELL", outcome: 1 }),
        trade({ ts: at, usd: 5_000, wallet: W2, market: 2 }),
        trade({ ts: at, usd: 7_000, wallet: W2, side: "SELL" }),
        trade({ ts: at, usd: 9_000, wallet: W3 }),
      ],
      H3,
      H3 + HOUR_SEC,
      {
        ...plainCtx,
        isSmart: (w) => w === W1 || w === W3,
        firstTsOf: (w) => (w === W2 || w === W3 ? at - DAY_SEC : undefined),
      },
    );
    expect(r.smart).toEqual({ fills: 3, usd: 32_000, buy: 12_000 });
    expect(r.fresh).toEqual({ fills: 3, usd: 21_000, buy: 14_000 });
    expect(r.buy).toBe(17_000);
    expect(r.usd).toBe(44_000);
  });

  it("新钱包:第一笔活动在这笔成交之前 7 天以内才算;不知道的不算", () => {
    const at = H3 + 100;
    const first: Record<string, number> = {
      [W1]: at - 3 * DAY_SEC,
      [W2]: at - 7 * DAY_SEC - 1,
      // 缓存里的出生时刻比成交还晚:读数对不上,不算。
      [W3]: at + 50,
    };
    const r = aggregateHourFlows(
      [
        trade({ ts: at, usd: 3_000, wallet: W1 }),
        trade({ ts: at, usd: 3_000, wallet: W2 }),
        trade({ ts: at, usd: 3_000, wallet: W3 }),
        trade({ ts: at, usd: 3_000, wallet: "0xunknown" }),
      ],
      H3,
      H3 + HOUR_SEC,
      { ...plainCtx, firstTsOf: (w) => first[w] },
    );
    const fresh = r.cells.filter((c) => c.bucket === FLOW_BUCKET.fresh);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ buy0: 3_000, n: 1 });
  });

  it("正好第 7 天也算", () => {
    const at = H3 + 100;
    const r = aggregateHourFlows(
      [trade({ ts: at, usd: 3_000, wallet: W1 })],
      H3,
      H3 + HOUR_SEC,
      { ...plainCtx, firstTsOf: () => at - 7 * DAY_SEC },
    );
    expect(r.cells.some((c) => c.bucket === FLOW_BUCKET.fresh)).toBe(true);
  });

  it("钱包地址转成小写再查", () => {
    const seen: string[] = [];
    aggregateHourFlows(
      [trade({ ts: H3 + 1, usd: 3_000, wallet: "0xABCDEF" })],
      H3,
      H3 + HOUR_SEC,
      {
        ...plainCtx,
        isSmart: (w) => {
          seen.push(w);
          return false;
        },
        firstTsOf: (w) => {
          seen.push(w);
          return undefined;
        },
      },
    );
    expect(seen).toEqual(["0xabcdef", "0xabcdef"]);
  });
});

describe("marketResolver", () => {
  it("短周期盘归到 -1,不在字典里的归到 0,其余用字典 id", () => {
    const db = openDb(":memory:");
    latestMarket(db, 10, { marketId: 7 });
    latestMarket(db, 11, { marketId: null, short: true });
    dictMarket(db, 5);
    const idOf = marketResolver(db);

    expect(idOf(trade({ ts: 0, usd: 1, market: 10 }))).toBe(7);
    expect(idOf(trade({ ts: 0, usd: 1, market: 11 }))).toBe(FLOW_MARKET_SHORT);
    // 掉出总表、但登记过的市场:从字典里认。
    expect(idOf(trade({ ts: 0, usd: 1, market: 5 }))).toBe(5);
    expect(idOf(trade({ ts: 0, usd: 1, market: 99 }))).toBe(FLOW_MARKET_OTHER);
    // 5 分钟、15 分钟涨跌盘靠 slug 认,不用查表(市场 slug 或事件 slug 都行)。
    expect(
      idOf(
        trade({ ts: 0, usd: 1, market: 50, slug: "btc-updown-5m-1780000200" }),
      ),
    ).toBe(FLOW_MARKET_SHORT);
    expect(
      idOf(
        trade({
          ts: 0,
          usd: 1,
          market: 51,
          eventSlug: "eth-updown-15m-1780000200",
        }),
      ),
    ).toBe(FLOW_MARKET_SHORT);
    db.close();
  });

  it("condition id 大小写不敏感", () => {
    const db = openDb(":memory:");
    dictMarket(db, 0xab);
    const idOf = marketResolver(db);
    expect(
      idOf(trade({ ts: 0, usd: 1, conditionId: cid(0xab).toUpperCase() })),
    ).toBe(0xab);
    db.close();
  });
});

describe("runFlowBuckets", () => {
  it("把窗口完整覆盖的每个小时写下来,每小时记一行流水", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    dictMarket(db, 2);
    const now = H3 + 20 * 60;
    const r = await run(
      db,
      [
        trade({ ts: H1 + 60, usd: 3_000 }),
        trade({ ts: H2 + 60, usd: 20_000, side: "SELL" }),
        trade({ ts: H2 + 90, usd: 2_400.4, market: 2, outcome: 1 }),
        trade({ ts: H3 + 60, usd: 70_000, market: 2 }),
      ],
      now,
      { effectiveSinceSec: H1 },
    );
    expect(r.hours).toEqual([H1, H2, H3]);
    // 前两个小时已经过了定稿的时刻,当前这一小时还没有。
    expect(r.settled).toEqual([H1, H2]);
    expect(r.rows).toBe(4);
    expect(r.fills).toBe(4);
    expect(r.skipped).toBe(false);

    expect(flows(db)).toEqual([
      {
        ts: H1,
        market_id: 1,
        bucket: 1,
        buy0: 3_000,
        sell0: 0,
        buy1: 0,
        sell1: 0,
        n: 1,
      },
      {
        ts: H2,
        market_id: 1,
        bucket: 2,
        buy0: 0,
        sell0: 20_000,
        buy1: 0,
        sell1: 0,
        n: 1,
      },
      // 金额存整美元。
      {
        ts: H2,
        market_id: 2,
        bucket: 1,
        buy0: 0,
        sell0: 0,
        buy1: 2_400,
        sell1: 0,
        n: 1,
      },
      {
        ts: H3,
        market_id: 2,
        bucket: 3,
        buy0: 70_000,
        sell0: 0,
        buy1: 0,
        sell1: 0,
        n: 1,
      },
    ]);
    expect(hours(db)).toEqual([
      { ts: H1, through: H2, fills: 1, usd: 3_000, updated_at: now },
      { ts: H2, through: H3, fills: 2, usd: 22_400, updated_at: now },
      // 当前这一小时只读到窗口开始抓的那一刻。
      { ts: H3, through: now, fills: 1, usd: 70_000, updated_at: now },
    ]);
    db.close();
  });

  it("每小时的流水带上四条线(整美元),没有这么大的成交写 0", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    const now = H3 + 20 * 60;
    await run(
      db,
      [
        trade({ ts: H1 + 60, usd: 3_000 }),
        trade({ ts: H2 + 60, usd: 20_000.4, side: "SELL" }),
        trade({ ts: H2 + 90, usd: 150_000.4 }),
        trade({ ts: H3 + 60, usd: 1_000_000 }),
      ],
      now,
      { effectiveSinceSec: H1 },
    );
    expect(lines(db)).toEqual([
      { ts: H1, lines: [0, 0, 0, 0, 0, 0, 0, 0] },
      {
        ts: H2,
        lines: [2, 170_001, 1, 150_000, 1, 150_000, 0, 0],
      },
      {
        ts: H3,
        lines: [1, 1_000_000, 1, 1_000_000, 1, 1_000_000, 1, 1_000_000],
      },
    ]);
    db.close();
  });

  it("每小时的流水带上三条线的买入和两层的合计(整美元)", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    const now = H3 + 20 * 60;
    await run(
      db,
      [
        trade({ ts: H1 + 60, usd: 3_000.4 }),
        trade({ ts: H1 + 70, usd: 12_000, side: "SELL" }),
        trade({ ts: H1 + 80, usd: 60_000.6, wallet: W2 }),
        trade({ ts: H1 + 90, usd: 4_000, wallet: W2, side: "SELL" }),
        trade({ ts: H1 + 95, usd: 2_500, wallet: W3 }),
      ],
      now,
      {
        effectiveSinceSec: H1,
        smart: new Map([
          [W2, { score: 80, isMarketMaker: false } as unknown as SmartTag],
          // 做市商不算聪明钱。
          [W3, { score: 90, isMarketMaker: true } as unknown as SmartTag],
        ]),
      },
    );
    const row = db
      .prepare(
        `SELECT usd, buy, buy_10k, buy_50k, smart_fills, smart_usd, smart_buy,
                fresh_fills, fresh_usd, fresh_buy
           FROM series_flow_hour WHERE ts = ?`,
      )
      .get(H1);
    expect(row).toEqual({
      usd: 81_501,
      buy: 65_501,
      buy_10k: 60_001,
      buy_50k: 60_001,
      smart_fills: 2,
      smart_usd: 64_001,
      smart_buy: 60_001,
      // wallet_age 里没有这几个钱包:新钱包一笔都认不出来,是 0。
      fresh_fills: 0,
      fresh_usd: 0,
      fresh_buy: 0,
    });
    // 没有成交的小时也是读全了的:全是 0,不是 NULL。
    expect(
      db
        .prepare("SELECT buy, smart_fills FROM series_flow_hour WHERE ts = ?")
        .get(H2),
    ).toEqual({ buy: 0, smart_fills: 0 });
    db.close();
  });

  it("窗口没盖住开头的小时不写", async () => {
    const db = openDb(":memory:");
    const now = H3 + 20 * 60;
    const r = await run(
      db,
      [
        trade({ ts: H2 + 1_900, usd: 3_000 }),
        trade({ ts: H3 + 60, usd: 3_000 }),
      ],
      now,
      // 窗口被截短,只从 02:30 起是全的。
      { effectiveSinceSec: H2 + 1_800 },
    );
    expect(r.hours).toEqual([H3]);
    expect(hours(db).map((h) => h.ts)).toEqual([H3]);
    expect(flows(db).map((f) => f.ts)).toEqual([H3]);
    db.close();
  });

  it("正好从整点起是全的,那一小时算盖住了", async () => {
    const db = openDb(":memory:");
    const r = await run(db, [], H3 + 60, { effectiveSinceSec: H2 });
    expect(r.hours).toEqual([H2, H3]);
    db.close();
  });

  it("窗口连当前这一小时的开头都没盖住:什么都不写", async () => {
    const db = openDb(":memory:");
    const now = H3 + 20 * 60;
    const r = await run(db, [trade({ ts: now - 30, usd: 3_000 })], now, {
      effectiveSinceSec: H3 + 600,
    });
    expect(r.hours).toEqual([]);
    expect(hours(db)).toEqual([]);
    db.close();
  });

  it("当前这一小时每轮整个重算,覆盖写,不会记两遍", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    const first = trade({ ts: H3 + 60, usd: 3_000 });
    await run(db, [first], H3 + 5 * 60, { effectiveSinceSec: H3 });
    expect(flows(db)).toHaveLength(1);
    expect(flows(db)[0]).toMatchObject({ buy0: 3_000, n: 1 });

    await run(db, [trade({ ts: H3 + 400, usd: 4_000 }), first], H3 + 10 * 60, {
      effectiveSinceSec: H3,
    });
    expect(flows(db)).toHaveLength(1);
    expect(flows(db)[0]).toMatchObject({ buy0: 7_000, n: 2 });
    expect(hours(db)).toEqual([
      {
        ts: H3,
        through: H3 + 10 * 60,
        fills: 2,
        usd: 7_000,
        updated_at: H3 + 10 * 60,
      },
    ]);
    db.close();
  });

  it("一小时过完再等 10 分钟才定稿,晚到的成交算得进去;定稿之后不再碰", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    const early = trade({ ts: H2 + 60, usd: 3_000 });
    // 03:05:过完了,还没到定稿的时刻。
    const a = await run(db, [early], H3 + 5 * 60, { effectiveSinceSec: H2 });
    expect(a.hours).toEqual([H2, H3]);
    expect(a.settled).toEqual([]);
    expect(hours(db)[0]).toMatchObject({ ts: H2, through: H3, fills: 1 });

    // 03:10:02:59 成交的一笔这时才出现在上游,最后一次重算把它算进去并定稿。
    const late = trade({ ts: H3 - 30, usd: 9_000 });
    const b = await run(db, [late, early], H3 + FLOW_SETTLE_SEC, {
      effectiveSinceSec: H2,
    });
    expect(b.settled).toEqual([H2]);
    expect(hours(db)[0]).toMatchObject({
      ts: H2,
      fills: 2,
      usd: 12_000,
      updated_at: H3 + FLOW_SETTLE_SEC,
    });

    // 03:15:窗口里再多出什么,定稿的那一小时也不动了。
    const c = await run(
      db,
      [trade({ ts: H2 + 120, usd: 50_000 }), late, early],
      H3 + 15 * 60,
      { effectiveSinceSec: H2 },
    );
    expect(c.hours).toEqual([H3]);
    expect(hours(db)[0]).toMatchObject({ ts: H2, fills: 2, usd: 12_000 });
    db.close();
  });

  it("没到定稿时刻的那一轮不算定稿", async () => {
    const db = openDb(":memory:");
    const r = await run(db, [], H3 + FLOW_SETTLE_SEC - 1, {
      effectiveSinceSec: H2,
    });
    expect(r.hours).toEqual([H2, H3]);
    expect(r.settled).toEqual([]);
    db.close();
  });

  it("重算之后没有成交了,原来的行要删掉;流水记 0 笔", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    await run(db, [trade({ ts: H3 + 60, usd: 3_000 })], H3 + 5 * 60, {
      effectiveSinceSec: H3,
    });
    expect(flows(db)).toHaveLength(1);
    await run(db, [], H3 + 10 * 60, { effectiveSinceSec: H3 });
    expect(flows(db)).toEqual([]);
    expect(hours(db)).toEqual([
      {
        ts: H3,
        through: H3 + 10 * 60,
        fills: 0,
        usd: 0,
        updated_at: H3 + 10 * 60,
      },
    ]);
    db.close();
  });

  it("买卖有一边没抓到:这一轮不写,原来写下的留着", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    await run(db, [trade({ ts: H3 + 60, usd: 3_000 })], H3 + 5 * 60, {
      effectiveSinceSec: H3,
    });
    const before = { flows: flows(db), hours: hours(db) };

    const r = await run(
      db,
      [trade({ ts: H3 + 60, usd: 3_000 }), trade({ ts: H3 + 90, usd: 5_000 })],
      H3 + 10 * 60,
      { effectiveSinceSec: H3, sideFailed: true },
    );
    expect(r.skipped).toBe(true);
    expect(r.hours).toEqual([]);
    expect({ flows: flows(db), hours: hours(db) }).toEqual(before);
    db.close();
  });

  it("窗口的单笔下限对不上就抛,不拿别的口径写进 1 档", async () => {
    const db = openDb(":memory:");
    await expect(run(db, [], H3 + 60, { floorUsd: 5_000 })).rejects.toThrow(
      /2000 USD window floor/,
    );
    expect(hours(db)).toEqual([]);
    db.close();
  });

  it("不在字典里的市场合成一行(0),短周期盘合成一行(-1)", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    await run(
      db,
      [
        trade({ ts: H3 + 10, usd: 3_000, market: 1 }),
        trade({ ts: H3 + 20, usd: 3_000, market: 70 }),
        trade({ ts: H3 + 30, usd: 4_000, market: 71, side: "SELL" }),
        trade({
          ts: H3 + 40,
          usd: 2_000,
          market: 80,
          slug: "btc-updown-5m-1780000200",
        }),
        trade({
          ts: H3 + 50,
          usd: 2_100,
          market: 81,
          slug: "eth-updown-5m-1780000500",
          outcome: 1,
        }),
      ],
      H3 + 5 * 60,
      { effectiveSinceSec: H3 },
    );
    expect(flows(db).map((f) => [f.market_id, f.buy0, f.sell0, f.buy1, f.n]))
      // 按 (ts, market_id, bucket) 聚,-1 排在最前。
      .toEqual([
        [FLOW_MARKET_SHORT, 2_000, 0, 2_100, 2],
        [FLOW_MARKET_OTHER, 3_000, 4_000, 0, 2],
        [1, 3_000, 0, 0, 1],
      ]);
    db.close();
  });

  it("聪明钱只认池里不是做市商的钱包,新钱包只认本地缓存里的出生时刻", async () => {
    const db = openDb(":memory:");
    dictMarket(db, 1);
    const at = H3 + 60;
    db.prepare(
      "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, 0), (?, NULL, 0)",
    ).run(W3, at - 2 * DAY_SEC, W2);
    const tag = (isMarketMaker: boolean): SmartTag => ({
      score: 80,
      winRate: 0.6,
      netPnl: 1,
      isWhitelist: false,
      isMarketMaker,
    });
    await run(
      db,
      [
        // 上游给的地址偶尔带大写:查之前转小写。
        trade({
          ts: at,
          usd: 3_000,
          wallet: W1.toUpperCase().replace("0X", "0x"),
        }),
        trade({ ts: at, usd: 4_000, wallet: W2 }),
        trade({ ts: at, usd: 5_000, wallet: W3 }),
      ],
      H3 + 5 * 60,
      {
        effectiveSinceSec: H3,
        smart: new Map([
          [W1, tag(false)],
          [W2, tag(true)],
        ]),
      },
    );
    expect(flows(db).map((f) => [f.bucket, f.buy0, f.n])).toEqual([
      [FLOW_BUCKET.small, 12_000, 3],
      [FLOW_BUCKET.smart, 3_000, 1],
      [FLOW_BUCKET.fresh, 5_000, 1],
    ]);
    db.close();
  });

  it("定稿了小时的那一轮顺手清理一次", async () => {
    const db = openDb(":memory:");
    const old = H3 - (FLOW_KEEP_DAYS + 3) * DAY_SEC;
    db.prepare(
      "INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, 1, 1, 1, 0, 0, 0, 1)",
    ).run(old);
    db.prepare(
      "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 1, 1, ?)",
    ).run(old, old + HOUR_SEC, old + 2 * HOUR_SEC);

    // 没有小时定稿的一轮不清理。
    const quiet = await run(db, [], H3 + 5 * 60, { effectiveSinceSec: H3 });
    expect(quiet.pruned).toBe(0);
    expect(flows(db)).toHaveLength(1);

    const r = await run(db, [], H3 + HOUR_SEC + FLOW_SETTLE_SEC, {
      effectiveSinceSec: H3,
    });
    expect(r.settled).toEqual([H3]);
    expect(r.pruned).toBe(1);
    expect(flows(db)).toEqual([]);
    expect(hours(db).map((h) => h.ts)).toEqual([H3, H3 + HOUR_SEC]);
    db.close();
  });
});

describe("pruneFlows", () => {
  function seed(db: DB, ts: number): void {
    db.prepare(
      "INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, 1, 1, 1, 0, 0, 0, 1)",
    ).run(ts);
    db.prepare(
      "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 1, 1, ?)",
    ).run(ts, ts + HOUR_SEC, ts + 2 * HOUR_SEC);
  }

  it("比 400 天还旧的从头上删,一次最多一天的量", () => {
    const db = openDb(":memory:");
    const cutoff = H3 - FLOW_KEEP_DAYS * DAY_SEC;
    const oldest = cutoff - 3 * DAY_SEC;
    seed(db, oldest);
    seed(db, oldest + DAY_SEC - HOUR_SEC);
    seed(db, oldest + DAY_SEC);
    seed(db, cutoff - HOUR_SEC);
    seed(db, cutoff);
    seed(db, H2);

    expect(pruneFlows(db, H3)).toBe(2);
    expect(flows(db).map((f) => f.ts)).toEqual([
      oldest + DAY_SEC,
      cutoff - HOUR_SEC,
      cutoff,
      H2,
    ]);
    expect(hours(db).map((h) => h.ts)).toEqual([
      oldest + DAY_SEC,
      cutoff - HOUR_SEC,
      cutoff,
      H2,
    ]);

    expect(pruneFlows(db, H3)).toBe(1);
    expect(pruneFlows(db, H3)).toBe(1);
    // 正好 400 天的留着。
    expect(pruneFlows(db, H3)).toBe(0);
    expect(flows(db).map((f) => f.ts)).toEqual([cutoff, H2]);
    db.close();
  });

  it("只有流水、没有成交行的旧小时也删掉", () => {
    const db = openDb(":memory:");
    const old = H3 - (FLOW_KEEP_DAYS + 1) * DAY_SEC;
    db.prepare(
      "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 0, 0, ?)",
    ).run(old, old + HOUR_SEC, old + 2 * HOUR_SEC);
    expect(pruneFlows(db, H3)).toBe(0);
    expect(hours(db)).toEqual([]);
    db.close();
  });

  it("没有数据就什么都不做", () => {
    const db = openDb(":memory:");
    expect(pruneFlows(db, H3)).toBe(0);
    db.close();
  });
});

describe("flowLogLine", () => {
  const base = {
    hours: [H3],
    settled: [] as number[],
    rows: 3,
    fills: 4,
    pruned: 0,
    skipped: false,
  };

  it("没有小时定稿的轮次不出日志", () => {
    expect(flowLogLine(base)).toBeNull();
  });

  it("定稿了一个小时出一行", () => {
    expect(flowLogLine({ ...base, hours: [H2, H3], settled: [H2] })).toBe(
      "[flow] settled 2026-11-10T02h · 2 hour(s) recomputed · 3 rows · 4 fills",
    );
  });

  it("补了好几个小时写成一段,清理了多少行带在后面", () => {
    expect(
      flowLogLine({
        ...base,
        hours: [H1, H2, H3],
        settled: [H1, H2],
        pruned: 120,
      }),
    ).toBe(
      "[flow] settled 2026-11-10T01h … 2026-11-10T02h · 3 hour(s) recomputed · 3 rows · 4 fills · pruned 120",
    );
  });
});
