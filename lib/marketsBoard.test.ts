import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import {
  BOARD_FLOW_HOUR_CHOICES,
  BOARD_FLOW_HOURS,
  BOARD_OI_FRESH_SEC,
  BOARD_SPARK_SLOTS,
  BOARD_SPARK_STEP_SEC,
  buildMarketsBoard,
  sparkOf,
} from "./marketsBoard";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { MOVER_REF_TOLERANCE_SEC } from "./overviewRules";
import { FILTER_WINDOW_HOURS, FILTER_WINDOWS } from "./siteFilterRules";
import { FIRST_HOUR_KEY, HOUR_SEC } from "./seriesRollup";
import { SNAPSHOT_STALE_AFTER_SEC } from "./seriesStatus";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

// 2026-11-10 12:20:00 UTC:12 点这一小时过了 20 分钟。
const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;
const H12 = Date.UTC(2026, 10, 10, 12, 0, 0) / 1000;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

interface LatestOver {
  marketId?: number | null;
  rank?: number;
  seenAt?: number;
  price?: number | null;
  ch1h?: number | null;
  vol24?: number | null;
  oi?: number | null;
  oiAt?: number | null;
  shortWindow?: boolean;
  category?: string | null;
  firstSeen?: number;
}

/** 字典行(短周期盘没有)加 market_latest 的一行。 */
function market(db: DB, n: number, over: LatestOver = {}): void {
  const marketId = over.marketId === undefined ? n : over.marketId;
  if (marketId != null) {
    db.prepare(
      `INSERT OR IGNORE INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      marketId,
      cid(n),
      `m-${n}`,
      `Market ${n}?`,
      over.firstSeen ?? NOW - 30 * 86_400,
      NOW,
    );
  }
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title, category,
        subcategory, outcome0, outcome1, price, spread, ch1h, ch24h, ch7d, vol24, vol1w,
        vol_total, liq, event_oi, event_vol24, oi, oi_at, end_ts, start_ts, neg_risk,
        short_window, uma_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Yes', 'No', ?, 0.01, ?, 0.031234, NULL, ?, 700000.4,
             9000000.6, 120000.5, 5000000, 800000, ?, ?, ?, NULL, 0, ?, '')`,
  ).run(
    cid(n),
    marketId,
    over.rank ?? n,
    over.seenAt ?? NOW - 60,
    `m-${n}`,
    `Market ${n}?`,
    `event-${Math.ceil(n / 2)}`,
    `Event ${Math.ceil(n / 2)}`,
    over.category === undefined ? "Sports" : over.category,
    over.price === undefined ? 0.62 : over.price,
    over.ch1h === undefined ? 0.0123456 : over.ch1h,
    over.vol24 === undefined ? 250_000.7 : over.vol24,
    over.oi ?? null,
    over.oiAt ?? null,
    NOW + 3 * 86_400,
    over.shortWindow ? 1 : 0,
  );
}

function bar(
  db: DB,
  marketId: number,
  ts: number,
  c: number | null,
  oi: number | null = null,
): void {
  db.prepare(
    `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
  ).run(marketId, ts, c, c, c, c, oi, c == null ? 0 : 12);
}

/** 一个小时的资金流:whole = 这一小时读全了。 */
function flowHour(db: DB, ts: number, whole = true): void {
  db.prepare(
    "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 0, 0, ?)",
  ).run(ts, whole ? ts + HOUR_SEC + 600 : ts + 1800, ts + HOUR_SEC + 600);
}
function flow(
  db: DB,
  ts: number,
  marketId: number,
  bucket: number,
  amounts: [buy0: number, sell0: number, buy1: number, sell1: number],
  n = 1,
): void {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(ts, marketId, bucket, ...amounts, n);
}

function position(
  db: DB,
  w: number,
  market: number,
  outcomeIndex: 0 | 1,
  valueUsd: number,
  fetchedAt: number,
): void {
  db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, size, cost_usd, value_usd, fetched_at)
     VALUES (?, ?, ?, ?, 't', 1000, ?, ?, ?)`,
  ).run(
    wallet(w),
    cid(market),
    outcomeIndex,
    outcomeIndex === 0 ? "Yes" : "No",
    valueUsd * 0.8,
    valueUsd,
    fetchedAt,
  );
}

const rowOf = (db: DB, n: number, now = NOW) => {
  const row = buildMarketsBoard(db, now).rows.find(
    (r) => r.conditionId === cid(n),
  );
  if (!row) throw new Error(`market ${n} not on the board`);
  return row;
};

describe("buildMarketsBoard:表本身", () => {
  it("新库:什么都没有,不算过期", () => {
    const db = openDb(":memory:");
    expect(buildMarketsBoard(db, NOW)).toMatchObject({
      nowSec: NOW,
      asOf: null,
      stale: false,
      partial: false,
      historyFrom: null,
      flowHours: 0,
      smartAt: null,
      rows: [],
    });
  });

  it("只给最新一轮前后的行,按排名排;一天前见到的行不算", () => {
    const db = openDb(":memory:");
    market(db, 1, { rank: 2 });
    market(db, 2, { rank: 1, seenAt: NOW - 60 - 300 }); // 上一轮见到的:还算
    market(db, 3, { rank: 3, seenAt: NOW - 60 - LATEST_FRESH_SEC - 1 }); // 再早:不算
    const board = buildMarketsBoard(db, NOW);
    expect(board.asOf).toBe(NOW - 60);
    expect(board.rows.map((r) => r.conditionId)).toEqual([cid(2), cid(1)]);
  });

  it("行里的字段照快照来:数字收到合理的位数,上游没给的仍是 null", () => {
    const db = openDb(":memory:");
    market(db, 1, { ch1h: null });
    expect(rowOf(db, 1)).toMatchObject({
      marketId: 1,
      rank: 1,
      slug: "m-1",
      title: "Market 1?",
      eventSlug: "event-1",
      eventTitle: "Event 1",
      category: "Sports",
      subcategory: null,
      outcome0: "Yes",
      outcome1: "No",
      price: 0.62,
      spread: 0.01,
      ch1h: null,
      ch24h: 0.0312,
      ch7d: null,
      vol24: 250_001,
      vol1w: 700_000,
      volTotal: 9_000_001,
      liq: 120_001,
      eventOi: 5_000_000,
      eventVol24: 800_000,
      endTs: NOW + 3 * 86_400,
      startTs: null,
      negRisk: false,
      shortWindow: false,
      umaStatus: "",
    });
  });

  it("最新一轮太旧就标 stale;刚好在线上不算", () => {
    const db = openDb(":memory:");
    market(db, 1);
    const asOf = NOW - 60;
    expect(buildMarketsBoard(db, asOf + SNAPSHOT_STALE_AFTER_SEC).stale).toBe(
      false,
    );
    const late = buildMarketsBoard(db, asOf + SNAPSHOT_STALE_AFTER_SEC + 1);
    expect(late.stale).toBe(true);
    // 旧了也照样把最后那一轮给出来,由页面说明数据停在哪一刻。
    expect(late.rows).toHaveLength(1);
  });

  it("最近一轮没读完就标 partial", () => {
    const db = openDb(":memory:");
    market(db, 1);
    const sweep = db.prepare(
      `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
       VALUES (?, ?, 4000, 10, 1000, 990, ?, ?)`,
    );
    sweep.run(NOW - 600, NOW - 590, 0, "HTTP 502");
    sweep.run(NOW - 300, NOW - 290, 1, null);
    expect(buildMarketsBoard(db, NOW).partial).toBe(false);
    sweep.run(NOW, NOW + 5, 0, "timeout");
    expect(buildMarketsBoard(db, NOW).partial).toBe(true);
  });

  it("historyFrom 读的是小时线开始的那个小时", () => {
    const db = openDb(":memory:");
    market(db, 1);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      FIRST_HOUR_KEY,
      String(H12 - 5 * HOUR_SEC),
    );
    expect(buildMarketsBoard(db, NOW).historyFrom).toBe(H12 - 5 * HOUR_SEC);
  });
});

describe("buildMarketsBoard:未平仓量", () => {
  it("新鲜的读数照给,变化和 1、4、24 小时前那根小时线比", () => {
    const db = openDb(":memory:");
    market(db, 1, { oi: 1_100_000.4, oiAt: H12 + 300 });
    bar(db, 1, H12 - HOUR_SEC, 6100, 1_000_000);
    bar(db, 1, H12 - 4 * HOUR_SEC, 6000, 2_200_000);
    // 24 小时前那根有价格没有未平仓量:不知道,不是 0。
    bar(db, 1, H12 - 24 * HOUR_SEC, 5900, null);
    expect(rowOf(db, 1)).toMatchObject({
      oi: 1_100_000,
      oiAt: H12 + 300,
      oiCh1h: 0.1,
      oiCh4h: -0.5,
      oiCh24h: null,
    });
  });

  it("读数太旧(市场掉出了前 500)就不给,变化也不给", () => {
    const db = openDb(":memory:");
    const at = NOW - BOARD_OI_FRESH_SEC - 1;
    market(db, 1, { oi: 1_100_000, oiAt: at });
    market(db, 2, { oi: 500_000, oiAt: NOW - BOARD_OI_FRESH_SEC });
    bar(
      db,
      1,
      Math.floor(at / HOUR_SEC) * HOUR_SEC - HOUR_SEC,
      6100,
      1_000_000,
    );
    expect(rowOf(db, 1)).toMatchObject({
      oi: null,
      oiAt: null,
      oiCh1h: null,
      oiCh4h: null,
      oiCh24h: null,
    });
    expect(rowOf(db, 2)).toMatchObject({ oi: 500_000 });
  });

  it("没有读数的市场、几小时前是 0 的市场:变化都是 null", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2, { oi: 80_000, oiAt: H12 + 60 });
    bar(db, 2, H12 - HOUR_SEC, 5000, 0);
    expect(rowOf(db, 1)).toMatchObject({ oi: null, oiCh1h: null });
    expect(rowOf(db, 2)).toMatchObject({ oi: 80_000, oiCh1h: null });
  });
});

describe("buildMarketsBoard:大单净流", () => {
  it("只加读全了的整点小时;买第一个结果和卖第二个结果算流向第一个结果", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2);
    const h1 = H12 - HOUR_SEC;
    const h2 = H12 - 2 * HOUR_SEC;
    flowHour(db, h1);
    flowHour(db, h2);
    flowHour(db, H12 - 3 * HOUR_SEC, false); // 没读全:不算
    flowHour(db, H12, true); // 当前这一小时:不在窗口里
    flow(db, h1, 1, FLOW_BUCKET.small, [5000, 1000, 2000, 500], 4);
    flow(db, h1, 1, FLOW_BUCKET.large, [60_000, 0, 0, 0], 1);
    flow(db, h2, 1, FLOW_BUCKET.mid, [0, 0, 20_000, 0], 2);
    // 聪明钱、新钱包两档是叠加层,不能再加一遍。
    flow(db, h1, 1, FLOW_BUCKET.smart, [60_000, 0, 0, 0], 1);
    flow(db, h1, 1, FLOW_BUCKET.fresh, [5000, 0, 0, 0], 1);
    flow(db, H12 - 3 * HOUR_SEC, 1, FLOW_BUCKET.small, [9000, 0, 0, 0], 1);
    flow(db, H12, 1, FLOW_BUCKET.small, [7000, 0, 0, 0], 1);

    const board = buildMarketsBoard(db, NOW);
    expect(board.flowHours).toBe(2);
    const row = board.rows.find((r) => r.conditionId === cid(1));
    // 净:(5000 + 500 − 1000 − 2000) + 60000 − 20000 = 42500
    expect(row).toMatchObject({
      flowNet: 42_500,
      flowGross: 5000 + 1000 + 2000 + 500 + 60_000 + 20_000,
      flowN: 7,
      flowHours: 2,
    });
    // 窗口里读全了两个小时、这个市场没有大单:是真的 0。
    expect(board.rows.find((r) => r.conditionId === cid(2))).toMatchObject({
      flowNet: 0,
      flowGross: 0,
      flowN: 0,
      flowHours: 2,
    });
  });

  it("窗口是近 24 个整点小时:更早的不算", () => {
    const db = openDb(":memory:");
    market(db, 1);
    const inside = H12 - BOARD_FLOW_HOURS * HOUR_SEC;
    const outside = inside - HOUR_SEC;
    flowHour(db, inside);
    flowHour(db, outside);
    flow(db, inside, 1, FLOW_BUCKET.small, [3000, 0, 0, 0]);
    flow(db, outside, 1, FLOW_BUCKET.small, [8000, 0, 0, 0]);
    expect(rowOf(db, 1)).toMatchObject({ flowNet: 3000, flowHours: 1 });
  });

  it("一个小时都没读全:不知道,不是 0", () => {
    const db = openDb(":memory:");
    market(db, 1);
    flowHour(db, H12 - HOUR_SEC, false);
    const board = buildMarketsBoard(db, NOW);
    expect(board.flowHours).toBe(0);
    expect(board.rows[0]).toMatchObject({
      flowNet: null,
      flowGross: null,
      flowN: null,
      flowHours: 0,
    });
  });

  it("市场进字典之前的小时不算在它头上:只数进字典那一小时起的", () => {
    const db = openDb(":memory:");
    const h1 = H12 - HOUR_SEC;
    const h2 = H12 - 2 * HOUR_SEC;
    const h3 = H12 - 3 * HOUR_SEC;
    market(db, 1, { firstSeen: h2 + 1200 });
    market(db, 2, { firstSeen: NOW - 30 });
    for (const h of [h1, h2, h3]) flowHour(db, h);
    flow(db, h1, 1, FLOW_BUCKET.small, [4000, 0, 0, 0]);
    flow(db, h2, 1, FLOW_BUCKET.small, [0, 3000, 0, 0]);
    expect(rowOf(db, 1)).toMatchObject({ flowNet: 1000, flowHours: 2 });
    // 这一小时才进字典:一个整点小时都还没有。
    expect(rowOf(db, 2)).toMatchObject({ flowNet: null, flowHours: 0 });
  });

  it("短周期盘没有字典 id:没有净流", () => {
    const db = openDb(":memory:");
    market(db, 1, { marketId: null, shortWindow: true });
    flowHour(db, H12 - HOUR_SEC);
    expect(rowOf(db, 1)).toMatchObject({
      marketId: null,
      shortWindow: true,
      flowNet: null,
      flowHours: 0,
      spark: null,
    });
  });
});

describe("buildMarketsBoard:大单净流看多久、多少钱起(全局筛选)", () => {
  /** 四个读全了的小时:1、3、20、100 小时前;每个小时里一笔,档位和方向各不相同。 */
  function seedFlows(db: DB): void {
    market(db, 1, { firstSeen: NOW - 30 * 86_400 });
    const h = (back: number): number => H12 - back * HOUR_SEC;
    for (const back of [1, 3, 20, 100]) flowHour(db, h(back));
    flow(db, h(1), 1, FLOW_BUCKET.small, [3000, 0, 0, 0]);
    flow(db, h(1), 1, FLOW_BUCKET.mid, [20_000, 0, 0, 0]);
    flow(db, h(3), 1, FLOW_BUCKET.large, [0, 60_000, 0, 0]);
    flow(db, h(20), 1, FLOW_BUCKET.small, [0, 0, 5000, 0]);
    flow(db, h(100), 1, FLOW_BUCKET.mid, [15_000, 0, 0, 0]);
  }
  const flowOf = (
    db: DB,
    opts: { flowHours?: number; flowMinUsd?: number },
  ) => {
    const board = buildMarketsBoard(db, NOW, opts);
    const r = board.rows[0];
    return {
      win: board.flowWindowHours,
      min: board.flowMinUsd,
      whole: board.flowHours,
      net: r.flowNet,
      gross: r.flowGross,
      n: r.flowN,
      hours: r.flowHours,
    };
  };

  it("能选的小时数就是全局筛选的四个时间窗", () => {
    expect([...BOARD_FLOW_HOUR_CHOICES]).toEqual(
      FILTER_WINDOWS.map((w) => FILTER_WINDOW_HOURS[w]),
    );
    expect(BOARD_FLOW_HOUR_CHOICES).toContain(BOARD_FLOW_HOURS);
  });

  it("不给:近 24 个整点小时、单笔 $2,000 起;表头写着这一次看的是什么", () => {
    const db = openDb(":memory:");
    seedFlows(db);
    expect(flowOf(db, {})).toEqual({
      win: 24,
      min: 2000,
      whole: 3,
      net: 3000 + 20_000 - 60_000 - 5000,
      gross: 88_000,
      n: 4,
      hours: 3,
    });
  });

  it("时间窗:1、4、168 个整点小时,只加窗口里的", () => {
    const db = openDb(":memory:");
    seedFlows(db);
    expect(flowOf(db, { flowHours: 1 })).toEqual({
      win: 1,
      min: 2000,
      whole: 1,
      net: 23_000,
      gross: 23_000,
      n: 2,
      hours: 1,
    });
    expect(flowOf(db, { flowHours: 4 })).toMatchObject({
      win: 4,
      whole: 2,
      net: 23_000 - 60_000,
      gross: 83_000,
      n: 3,
      hours: 2,
    });
    expect(flowOf(db, { flowHours: 168 })).toMatchObject({
      win: 168,
      whole: 4,
      net: 23_000 - 60_000 - 5000 + 15_000,
      gross: 103_000,
      n: 5,
      hours: 4,
    });
  });

  it("最小金额:$10,000 起只加中档和大档,$50,000 起只加大档", () => {
    const db = openDb(":memory:");
    seedFlows(db);
    expect(flowOf(db, { flowMinUsd: 10_000 })).toMatchObject({
      win: 24,
      min: 10_000,
      net: 20_000 - 60_000,
      gross: 80_000,
      n: 2,
      // 覆盖了几个小时不跟金额走:那几个小时都读全了,只是里面没有够大的成交。
      hours: 3,
    });
    expect(flowOf(db, { flowMinUsd: 50_000 })).toMatchObject({
      min: 50_000,
      net: -60_000,
      gross: 60_000,
      n: 1,
      hours: 3,
    });
    expect(flowOf(db, { flowHours: 168, flowMinUsd: 10_000 })).toMatchObject({
      win: 168,
      min: 10_000,
      net: 20_000 - 60_000 + 15_000,
      n: 3,
      hours: 4,
    });
    // 窗口里读全了、但没有够大的成交:是真的 0,不是「不知道」。
    expect(flowOf(db, { flowHours: 1, flowMinUsd: 50_000 })).toMatchObject({
      net: 0,
      gross: 0,
      n: 0,
      hours: 1,
    });
  });

  it("认不出来的小时数回到 24;金额落在哪一档的线上就按哪一档,表头照实写", () => {
    const db = openDb(":memory:");
    seedFlows(db);
    expect(flowOf(db, { flowHours: 2 })).toMatchObject({ win: 24, hours: 3 });
    expect(flowOf(db, { flowHours: 0 })).toMatchObject({ win: 24 });
    expect(flowOf(db, { flowMinUsd: 30_000 })).toMatchObject({
      min: 10_000,
      n: 2,
    });
    expect(flowOf(db, { flowMinUsd: 500 })).toMatchObject({ min: 2000, n: 4 });
    expect(flowOf(db, { flowMinUsd: 9_000_000 })).toMatchObject({
      min: 50_000,
      n: 1,
    });
  });

  it("7 日的窗口:市场进字典之前的小时照样不算在它头上", () => {
    const db = openDb(":memory:");
    const h = (back: number): number => H12 - back * HOUR_SEC;
    market(db, 1, { firstSeen: h(50) + 600 });
    for (const back of [10, 50, 51, 120]) flowHour(db, h(back));
    flow(db, h(10), 1, FLOW_BUCKET.small, [4000, 0, 0, 0]);
    flow(db, h(50), 1, FLOW_BUCKET.small, [0, 1000, 0, 0]);
    expect(flowOf(db, { flowHours: 168 })).toMatchObject({
      whole: 4,
      net: 3000,
      hours: 2,
    });
  });
});

describe("buildMarketsBoard:本站自己算的涨跌(5 分钟、30 分钟、4 小时)", () => {
  // 最近一轮写完的快照是 12:15 那一格。
  const SLOT = H12 + 900;
  function sweep(db: DB, ts: number): void {
    db.prepare(
      `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
       VALUES (?, ?, 4000, 10, 1000, 990, 1, NULL)`,
    ).run(ts, ts + 2);
  }
  function point(db: DB, ts: number, marketId: number, price: number): void {
    db.prepare(
      "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 100, 0, 0)",
    ).run(ts, marketId, Math.round(price * 10_000));
  }

  it("4 小时:和四小时前那一轮比;每一行带着价格差,表头带着参照的是哪一轮", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2);
    market(db, 3);
    for (const ts of [SLOT - 14_400, SLOT - 1800, SLOT - 300, SLOT]) {
      sweep(db, ts);
    }
    point(db, SLOT, 1, 0.62);
    point(db, SLOT, 2, 0.4);
    point(db, SLOT, 3, 0.5);
    point(db, SLOT - 300, 1, 0.61);
    point(db, SLOT - 1800, 1, 0.6);
    point(db, SLOT - 14_400, 1, 0.5);
    point(db, SLOT - 14_400, 2, 0.47);
    // 3 那一轮还不在表里:这一行没有数。
    const board = buildMarketsBoard(db, NOW);
    expect(board.priceRefs).toEqual({
      "5m": SLOT - 300,
      "30m": SLOT - 1800,
      "4h": SLOT - 14_400,
    });
    const by = new Map(board.rows.map((r) => [r.conditionId, r]));
    expect(by.get(cid(1))).toMatchObject({
      ch5m: 0.01,
      ch30m: 0.02,
      ch4h: 0.12,
    });
    expect(by.get(cid(2))).toMatchObject({
      ch5m: null,
      ch30m: null,
      ch4h: -0.07,
    });
    expect(by.get(cid(3))).toMatchObject({
      ch5m: null,
      ch30m: null,
      ch4h: null,
    });
  });

  it("4 小时前正好那一轮漏了:前后差两轮之内的那一轮也算,取最近的", () => {
    const tol = MOVER_REF_TOLERANCE_SEC["4h"];
    expect(tol).toBe(600);
    const db = openDb(":memory:");
    market(db, 1);
    sweep(db, SLOT);
    point(db, SLOT, 1, 0.62);
    // 四小时前那一格没有;早 10 分钟和晚 5 分钟的各有一轮:取晚 5 分钟的那一轮。
    sweep(db, SLOT - 14_400 - tol);
    point(db, SLOT - 14_400 - tol, 1, 0.3);
    sweep(db, SLOT - 14_400 + 300);
    point(db, SLOT - 14_400 + 300, 1, 0.52);
    const board = buildMarketsBoard(db, NOW);
    expect(board.priceRefs["4h"]).toBe(SLOT - 14_400 + 300);
    expect(board.rows[0].ch4h).toBe(0.1);
    // 5 分钟和 30 分钟要正好那一轮:没有就是没有。
    expect(board.priceRefs["5m"]).toBeNull();
    expect(board.priceRefs["30m"]).toBeNull();
  });

  it("四小时前后两轮之外才有快照:这个窗口整列没有数", () => {
    const db = openDb(":memory:");
    market(db, 1);
    sweep(db, SLOT);
    point(db, SLOT, 1, 0.62);
    sweep(db, SLOT - 14_400 - 900);
    point(db, SLOT - 14_400 - 900, 1, 0.3);
    sweep(db, SLOT - 14_400 + 900);
    point(db, SLOT - 14_400 + 900, 1, 0.3);
    const board = buildMarketsBoard(db, NOW);
    expect(board.priceRefs["4h"]).toBeNull();
    expect(board.rows[0].ch4h).toBeNull();
  });

  it("没有写完的快照轮次、短周期盘:都没有这三样", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2, { marketId: null, shortWindow: true });
    const board = buildMarketsBoard(db, NOW);
    expect(board.priceRefs).toEqual({ "5m": null, "30m": null, "4h": null });
    for (const r of board.rows) {
      expect(r).toMatchObject({ ch5m: null, ch30m: null, ch4h: null });
    }
  });
});

describe("buildMarketsBoard:「期间没有大单」和体育市场", () => {
  it("只按单笔 $2,000 以上判断,不跟所选的时间窗和最小金额走", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2);
    // 近 24 个整点小时全读全了,12 点这一小时读到了行情快照之后。
    for (let back = 1; back <= 24; back++) flowHour(db, H12 - back * HOUR_SEC);
    db.prepare(
      "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 0, 0, ?)",
    ).run(H12, NOW - 30, NOW - 30);
    // 市场 1:20 小时前有一笔 $2,000 档的小单。
    flow(db, H12 - 20 * HOUR_SEC, 1, FLOW_BUCKET.small, [3000, 0, 0, 0]);
    const pick = (opts: { flowHours?: number; flowMinUsd?: number }) =>
      buildMarketsBoard(db, NOW, opts).rows.map((r) => [
        r.quiet1h,
        r.quiet24h,
        r.flowN,
      ]);
    // 默认:市场 1 近 1 小时没有、近 24 小时有;市场 2 都没有。
    expect(pick({})).toEqual([
      [true, false, 1],
      [true, true, 0],
    ]);
    // 调到 $50,000 起、只看 1 小时:净流里那一笔不算了,「有没有大单」的判断不变。
    expect(pick({ flowHours: 1, flowMinUsd: 50_000 })).toEqual([
      [true, false, 0],
      [true, true, 0],
    ]);
    expect(pick({ flowHours: 168, flowMinUsd: 10_000 })).toEqual([
      [true, false, 0],
      [true, true, 0],
    ]);
  });

  it("sports:体育和电竞的市场(日历上看开赛时刻)", () => {
    const db = openDb(":memory:");
    market(db, 1, { category: "Sports" });
    market(db, 2, { category: "Politics" });
    market(db, 3, { category: null });
    const rows = buildMarketsBoard(db, NOW).rows;
    expect(rows.map((r) => r.sports)).toEqual([true, false, false]);
  });
});

describe("buildMarketsBoard:聪明钱", () => {
  it("快照新鲜:两边各几个人、多少市值;没人拿的市场是 0", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2);
    const at = NOW - 1800;
    position(db, 1, 1, 0, 40_000, at);
    position(db, 2, 1, 0, 10_000.4, at);
    position(db, 3, 1, 1, 7000, at);
    const board = buildMarketsBoard(db, NOW);
    expect(board.smartAt).toBe(at);
    expect(board.rows.find((r) => r.conditionId === cid(1))?.smart).toEqual({
      w0: 2,
      usd0: 50_000,
      w1: 1,
      usd1: 7000,
    });
    expect(board.rows.find((r) => r.conditionId === cid(2))?.smart).toEqual({
      w0: 0,
      usd0: 0,
      w1: 0,
      usd1: 0,
    });
  });

  it("快照太旧:整列不给", () => {
    const db = openDb(":memory:");
    market(db, 1);
    position(db, 1, 1, 0, 40_000, NOW - HOLDINGS_STALE_SEC - 5);
    const board = buildMarketsBoard(db, NOW);
    expect(board.smartAt).toBeNull();
    expect(board.rows[0].smart).toBeNull();
  });

  it("没有快照:整列不给", () => {
    const db = openDb(":memory:");
    market(db, 1);
    expect(buildMarketsBoard(db, NOW).rows[0].smart).toBeNull();
  });
});

describe("迷你走势", () => {
  const START = H12 + HOUR_SEC - BOARD_SPARK_SLOTS * BOARD_SPARK_STEP_SEC;

  it("每 4 小时取格子里最后一根的收盘价,最后补上现价", () => {
    const db = openDb(":memory:");
    market(db, 1, { price: 0.655 });
    // 最后一格是 [09:00, 13:00):放两根,取后一根。
    bar(db, 1, H12 - 2 * HOUR_SEC, 6300);
    bar(db, 1, H12 - HOUR_SEC, 6400);
    // 往前两格 [01:00, 05:00) 有一根,中间一格空着。
    bar(db, 1, H12 - 9 * HOUR_SEC, 6000);
    const board = buildMarketsBoard(db, NOW);
    expect(board.sparkStart).toBe(START);
    expect(board.sparkStep).toBe(BOARD_SPARK_STEP_SEC);
    expect(board.sparkSlots).toBe(BOARD_SPARK_SLOTS);
    const row = board.rows[0];
    expect(row.sparkFrom).toBe(BOARD_SPARK_SLOTS - 3);
    expect(row.spark).toEqual([6000, null, 6400, 6550]);
  });

  it("不到两个点画不成线:null", () => {
    const db = openDb(":memory:");
    market(db, 1, { price: null });
    bar(db, 1, H12 - HOUR_SEC, 6400);
    market(db, 2);
    expect(rowOf(db, 1).spark).toBeNull();
    // 一根小时线都没有:只有现价,同样不画。
    expect(rowOf(db, 2).spark).toBeNull();
  });

  it("只有收盘价为空的小时线(未平仓量循环先插的空行)不算点", () => {
    const db = openDb(":memory:");
    market(db, 1);
    bar(db, 1, H12 - HOUR_SEC, null, 900_000);
    expect(rowOf(db, 1).spark).toBeNull();
  });

  it("窗口之外的小时线不进走势", () => {
    expect(
      sparkOf(
        [
          { ts: START - HOUR_SEC, c: 1000 },
          { ts: START, c: 2000 },
          { ts: START + BOARD_SPARK_SLOTS * BOARD_SPARK_STEP_SEC, c: 9000 },
        ],
        START,
        0.3,
      ),
    ).toEqual({
      from: 0,
      points: [2000, ...new Array(BOARD_SPARK_SLOTS - 1).fill(null), 3000],
    });
  });

  it("spark: false 时不读小时线", () => {
    const db = openDb(":memory:");
    market(db, 1);
    bar(db, 1, H12 - 2 * HOUR_SEC, 6300);
    bar(db, 1, H12 - HOUR_SEC, 6400);
    const board = buildMarketsBoard(db, NOW, { spark: false });
    expect(board.rows[0]).toMatchObject({ spark: null, sparkFrom: 0 });
  });
});
