import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  FLOW_BUCKET,
  FLOW_FLOOR_USD,
  FLOW_MARKET_OTHER,
  FLOW_MARKET_SHORT,
} from "./flowBuckets";
import {
  FLOW_PAGE_HOURLY_DAYS,
  FLOW_PAGE_STALE_SEC,
  readFlowBoard,
  readFlowMarkets,
  readFlowSite,
} from "./flowBoard";
import { FLOW_LAYER_FLOOR_USD } from "./flowRules";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

// 2026-11-11 14:23:20 UTC:14 点这一小时过了 23 分钟。13 点那一小时已经读全。
const NOW = Date.UTC(2026, 10, 11, 14, 23, 20) / 1000;
const H14 = Date.UTC(2026, 10, 11, 14, 0, 0) / 1000;
const H13 = H14 - HOUR_SEC;
const END = H14; // 最近一个读全了的整点小时(13 点)的结束时刻

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

interface HourOpts {
  whole?: boolean;
  /** 单笔 ≥ $2,000 / $10,000 / $50,000 三条线:[笔数, 金额, 买入]。 */
  l2?: [number, number, number];
  l10?: [number, number, number];
  l50?: [number, number, number];
  smart?: [number, number, number];
  fresh?: [number, number, number];
  /** 这一小时没分买卖(老的写入端写的):买入那几列是 NULL。 */
  unsplit?: boolean;
}

function hour(db: DB, ts: number, o: HourOpts = {}): void {
  const whole = o.whole ?? true;
  const l2 = o.l2 ?? [0, 0, 0];
  const l10 = o.l10 ?? [0, 0, 0];
  const l50 = o.l50 ?? [0, 0, 0];
  const sm = o.smart ?? [0, 0, 0];
  const fr = o.fresh ?? [0, 0, 0];
  const split = (v: number) => (o.unsplit ? null : v);
  db.prepare(
    `INSERT INTO series_flow_hour
       (ts, through, fills, usd, updated_at, fills_10k, usd_10k, fills_50k, usd_50k,
        fills_100k, usd_100k, fills_1m, usd_1m, buy, buy_10k, buy_50k,
        smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ts,
    whole ? ts + HOUR_SEC : ts + 1800,
    l2[0],
    l2[1],
    ts + HOUR_SEC + 600,
    l10[0],
    l10[1],
    l50[0],
    l50[1],
    split(l2[2]),
    split(l10[2]),
    split(l50[2]),
    split(sm[0]),
    split(sm[1]),
    split(sm[2]),
    split(fr[0]),
    split(fr[1]),
    split(fr[2]),
  );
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

interface MarketOpts {
  marketId?: number | null;
  rank?: number;
  seenAt?: number;
  shortWindow?: boolean;
  negRisk?: boolean;
  category?: string | null;
  firstSeen?: number;
}

/** 字典行加 market_latest 的一行。 */
function market(db: DB, n: number, o: MarketOpts = {}): void {
  const marketId = o.marketId === undefined ? n : o.marketId;
  if (marketId != null) {
    db.prepare(
      `INSERT OR IGNORE INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      marketId,
      cid(n),
      `m-${n}`,
      `Market ${n}?`,
      o.firstSeen ?? NOW - 30 * DAY_SEC,
      NOW,
    );
  }
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title, category,
        subcategory, outcome0, outcome1, price, neg_risk, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Yes', 'No', 0.623456, ?, ?)`,
  ).run(
    cid(n),
    marketId,
    o.rank ?? n,
    o.seenAt ?? NOW - 60,
    `m-${n}`,
    `Market ${n}?`,
    `event-${n}`,
    `Event ${n}`,
    o.category === undefined ? "Sports" : o.category,
    o.negRisk ? 1 : 0,
    o.shortWindow ? 1 : 0,
  );
}

/** 字典里有、这一轮不在总表里的市场。 */
function dictOnly(db: DB, id: number): void {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, first_seen, updated_at) VALUES (?, ?, 0, 0)`,
  ).run(id, cid(id));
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

const W24 = { windowHours: 24, minUsd: 2_000 };

describe("readFlowSite", () => {
  it("一小时都没有:什么都是空的", () => {
    const db = openDb(":memory:");
    expect(readFlowSite(db, NOW, W24)).toEqual({
      end: null,
      stale: false,
      since: null,
      site: null,
      hourly: null,
      daily: null,
    });
  });

  it("时间窗到最近一个读全了的整点小时为止;没读全的小时分成开始记录以前和以后", () => {
    const db = openDb(":memory:");
    // 14 点这一小时还在读(不全),13 点读全。
    hour(db, H14, { whole: false, l2: [9, 90_000, 90_000] });
    hour(db, H13, {
      l2: [3, 30_000, 20_000],
      smart: [1, 5_000, 5_000],
      fresh: [1, 2_500, 0],
    });
    // 12 点没读全,11 点没有行,10 点读全;本站从 10 点开始记录。
    hour(db, H13 - HOUR_SEC, { whole: false, l2: [1, 4_000, 4_000] });
    hour(db, H13 - 3 * HOUR_SEC, { l2: [2, 8_000, 1_000] });
    const out = readFlowSite(db, NOW, W24);
    expect(out.end).toBe(END);
    expect(out.stale).toBe(false);
    expect(out.since).toBe(H13 - 3 * HOUR_SEC);
    expect(out.site).toEqual({
      hours: 24,
      read: 2,
      before: 20,
      missing: 2,
      whale: { buy: 21_000, sell: 17_000, fills: 5 },
      smart: { buy: 5_000, sell: 0, fills: 1 },
      fresh: { buy: 0, sell: 2_500, fills: 1 },
    });
  });

  it("最小金额换成那条线的三列;聪明钱、新钱包不跟", () => {
    const db = openDb(":memory:");
    hour(db, H13, {
      l2: [5, 100_000, 60_000],
      l10: [3, 90_000, 55_000],
      l50: [1, 50_000, 50_000],
      smart: [2, 12_000, 2_000],
    });
    const at = (minUsd: number) =>
      readFlowSite(db, NOW, { windowHours: 1, minUsd }).site;
    expect(at(2_000)?.whale).toEqual({ buy: 60_000, sell: 40_000, fills: 5 });
    expect(at(10_000)?.whale).toEqual({ buy: 55_000, sell: 35_000, fills: 3 });
    expect(at(50_000)?.whale).toEqual({ buy: 50_000, sell: 0, fills: 1 });
    expect(at(50_000)?.smart).toEqual({ buy: 2_000, sell: 10_000, fills: 2 });
  });

  it("没分买卖的小时不算读全;补列逐行四舍五入多出来的一两美元不让卖出变成负数", () => {
    const db = openDb(":memory:");
    hour(db, H13, { l2: [1, 2_500, 2_501] });
    hour(db, H13 - HOUR_SEC, { l2: [4, 40_000, 0], unsplit: true });
    const out = readFlowSite(db, NOW, { windowHours: 4, minUsd: 2_000 });
    expect(out.site?.whale).toEqual({ buy: 2_501, sell: 0, fills: 1 });
    expect(out.site?.read).toBe(1);
    expect(out.site?.missing).toBe(1);
    expect(out.site?.before).toBe(2);
  });

  it("最近一个读全的小时离现在超过 90 分钟:停了", () => {
    const db = openDb(":memory:");
    hour(db, H13 - 2 * HOUR_SEC);
    const out = readFlowSite(db, NOW, W24);
    expect(out.end).toBe(H13 - HOUR_SEC);
    expect(NOW - (out.end ?? 0)).toBeGreaterThan(FLOW_PAGE_STALE_SEC);
    expect(out.stale).toBe(true);
  });

  it("按小时的走势:往前 30 天,本站开始记录以前的格子不给;没读全的格 read 是 0", () => {
    const db = openDb(":memory:");
    const first = H13 - 5 * HOUR_SEC;
    hour(db, first, { l2: [1, 3_000, 3_000] });
    hour(db, H13 - 2 * HOUR_SEC, { whole: false, l2: [1, 9_000, 9_000] });
    hour(db, H13, { l2: [2, 7_000, 2_000], fresh: [1, 2_000, 2_000] });
    const s = readFlowSite(db, NOW, W24).hourly;
    expect(s?.t0).toBe(first);
    expect(s?.step).toBe(HOUR_SEC);
    expect(s?.read).toEqual([1, 0, 0, 0, 0, 1]);
    expect(s?.whaleBuy).toEqual([3_000, 0, 0, 0, 0, 2_000]);
    expect(s?.whaleSell).toEqual([0, 0, 0, 0, 0, 5_000]);
    expect(s?.whaleFills).toEqual([1, 0, 0, 0, 0, 2]);
    expect(s?.freshBuy).toEqual([0, 0, 0, 0, 0, 2_000]);
  });

  it("记录超过 30 天:按小时的那一份只给最后 30 天,按天的那一份从第一天起", () => {
    const db = openDb(":memory:");
    const first = END - 40 * DAY_SEC;
    hour(db, first, { l2: [1, 5_000, 5_000] });
    hour(db, H13, { l2: [1, 4_000, 0] });
    const out = readFlowSite(db, NOW, W24);
    expect(out.hourly?.t0).toBe(END - FLOW_PAGE_HOURLY_DAYS * DAY_SEC);
    expect(out.hourly?.read).toHaveLength(FLOW_PAGE_HOURLY_DAYS * 24);
    const d = out.daily;
    expect(d?.t0).toBe(Math.floor(first / DAY_SEC) * DAY_SEC);
    expect(d?.step).toBe(DAY_SEC);
    // 第一天到今天(UTC),一天一格。
    expect(d?.read).toHaveLength(41);
    expect(d?.read[0]).toBe(1);
    expect(d?.whaleBuy[0]).toBe(5_000);
    expect(d?.read[40]).toBe(1);
    expect(d?.whaleSell[40]).toBe(4_000);
    expect(d?.read.slice(1, 40).every((v) => v === 0)).toBe(true);
  });

  it("按天的那一份把同一个 UTC 日里读全了的小时加起来", () => {
    const db = openDb(":memory:");
    const day = Math.floor(H13 / DAY_SEC) * DAY_SEC;
    hour(db, day, { l2: [1, 3_000, 3_000], smart: [1, 3_000, 3_000] });
    hour(db, day + HOUR_SEC, { whole: false, l2: [1, 7_000, 7_000] });
    hour(db, H13, { l2: [2, 10_000, 4_000], smart: [1, 6_000, 0] });
    const d = readFlowSite(db, NOW, W24).daily;
    expect(d?.read).toEqual([2]);
    expect(d?.whaleBuy).toEqual([7_000]);
    expect(d?.whaleSell).toEqual([6_000]);
    expect(d?.whaleFills).toEqual([3]);
    expect(d?.smartBuy).toEqual([3_000]);
    expect(d?.smartSell).toEqual([6_000]);
  });
});

describe("readFlowMarkets", () => {
  it("没有快照、没有资金流:一行都没有,没列的那几份是 0", () => {
    const db = openDb(":memory:");
    const out = readFlowMarkets(db, NOW, null, W24);
    expect(out.asOf).toBeNull();
    expect(out.smartAt).toBeNull();
    expect(out.markets).toEqual([]);
    expect(out.others.unlisted.whale).toEqual({ buy: 0, sell: 0, fills: 0 });
    expect(out.others.unlisted.markets).toBe(0);
    expect(out.others.outside.markets).toBeNull();
  });

  it("一行:三层各自买卖两个结果的金额;只加读全了的小时", () => {
    const db = openDb(":memory:");
    market(db, 1);
    hour(db, H13);
    hour(db, H13 - HOUR_SEC, { whole: false });
    hour(db, H13 - 2 * HOUR_SEC);
    flow(db, H13, 1, FLOW_BUCKET.small, [3_000, 0, 0, 2_500], 2);
    flow(db, H13, 1, FLOW_BUCKET.mid, [0, 12_000, 0, 0]);
    flow(db, H13, 1, FLOW_BUCKET.smart, [0, 12_000, 0, 0]);
    flow(db, H13 - 2 * HOUR_SEC, 1, FLOW_BUCKET.large, [0, 0, 80_000, 0]);
    flow(db, H13 - 2 * HOUR_SEC, 1, FLOW_BUCKET.fresh, [0, 0, 80_000, 0]);
    // 没读全的那一小时不算。
    flow(db, H13 - HOUR_SEC, 1, FLOW_BUCKET.small, [9_999, 0, 0, 0]);
    const out = readFlowMarkets(db, NOW, END, W24);
    expect(out.asOf).toBe(NOW - 60);
    expect(out.markets).toHaveLength(1);
    expect(out.markets[0]).toEqual({
      conditionId: cid(1),
      slug: "m-1",
      title: "Market 1?",
      eventSlug: "event-1",
      eventTitle: "Event 1",
      category: "Sports",
      subcategory: null,
      outcome0: "Yes",
      outcome1: "No",
      price: 0.6235,
      rank: 1,
      negRisk: false,
      hours: 2,
      whale: [3_000, 12_000, 80_000, 2_500, 4],
      smart: [0, 12_000, 0, 0, 1],
      fresh: [0, 0, 80_000, 0, 1],
      holdings: null,
    });
  });

  it("最小金额:大单那一层只加从那一档起的", () => {
    const db = openDb(":memory:");
    market(db, 1);
    hour(db, H13);
    flow(db, H13, 1, FLOW_BUCKET.small, [3_000, 0, 0, 0]);
    flow(db, H13, 1, FLOW_BUCKET.mid, [0, 12_000, 0, 0]);
    flow(db, H13, 1, FLOW_BUCKET.large, [60_000, 0, 0, 0]);
    flow(db, H13, 1, FLOW_BUCKET.smart, [3_000, 0, 0, 0]);
    const whaleAt = (minUsd: number) =>
      readFlowMarkets(db, NOW, END, { windowHours: 1, minUsd }).markets[0];
    expect(whaleAt(2_000).whale).toEqual([63_000, 12_000, 0, 0, 3]);
    expect(whaleAt(10_000).whale).toEqual([60_000, 12_000, 0, 0, 2]);
    expect(whaleAt(50_000).whale).toEqual([60_000, 0, 0, 0, 1]);
    // 聪明钱不分金额。
    expect(whaleAt(50_000).smart).toEqual([3_000, 0, 0, 0, 1]);
  });

  it("列哪些:这一轮快照里的、不是短周期盘的;这一段没成交也没聪明钱持仓的不列", () => {
    const db = openDb(":memory:");
    market(db, 1, { rank: 3 });
    market(db, 2, { rank: 1 });
    market(db, 3, { rank: 2 }); // 没成交
    market(db, 4, { rank: 4, seenAt: NOW - 60 - LATEST_FRESH_SEC - 1 }); // 一轮以前的
    market(db, 5, { rank: 5, marketId: null, shortWindow: true });
    market(db, 6, { rank: 6, negRisk: true });
    hour(db, H13);
    for (const id of [1, 2, 4, 6]) {
      flow(db, H13, id, FLOW_BUCKET.small, [2_000, 0, 0, 0]);
    }
    const out = readFlowMarkets(db, NOW, END, W24);
    expect(out.markets.map((r) => r.conditionId)).toEqual([
      cid(2),
      cid(1),
      cid(6),
    ]);
    expect(out.markets[2].negRisk).toBe(true);
    // 一轮以前的那个市场算在「没列的」里。
    expect(out.others.unlisted.whale.buy).toBe(2_000);
    expect(out.others.unlisted.markets).toBe(1);
  });

  it("市场进字典以前的小时分不出来:hours 只数它进字典那一小时起的;一个都没有是 null", () => {
    const db = openDb(":memory:");
    market(db, 1, { firstSeen: H13 + 10 * 60 });
    market(db, 2, { firstSeen: H14 + 60 });
    for (let h = H13 - 3 * HOUR_SEC; h <= H13; h += HOUR_SEC) hour(db, h);
    flow(db, H13, 1, FLOW_BUCKET.small, [2_000, 0, 0, 0]);
    position(db, 1, 2, 0, 9_000, NOW - 600);
    const out = readFlowMarkets(db, NOW, END, W24);
    const by = new Map(out.markets.map((r) => [r.conditionId, r]));
    expect(by.get(cid(1))?.hours).toBe(1);
    expect(by.get(cid(2))?.hours).toBe(0);
    expect(by.get(cid(2))?.whale).toBeNull();
    expect(by.get(cid(2))?.holdings).toEqual({
      w0: 1,
      usd0: 9_000,
      w1: 0,
      usd1: 0,
    });
  });

  it("聪明钱持仓:快照新鲜时两边各几个人、多少市值,没人拿是 0;太旧整列不给", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2);
    hour(db, H13);
    flow(db, H13, 2, FLOW_BUCKET.small, [2_000, 0, 0, 0]);
    const at = NOW - 1800;
    position(db, 1, 1, 0, 40_000, at);
    position(db, 2, 1, 1, 7_000, at);
    const out = readFlowMarkets(db, NOW, END, W24);
    expect(out.smartAt).toBe(at);
    const by = new Map(out.markets.map((r) => [r.conditionId, r]));
    expect(by.get(cid(1))?.holdings).toEqual({
      w0: 1,
      usd0: 40_000,
      w1: 1,
      usd1: 7_000,
    });
    expect(by.get(cid(2))?.holdings).toEqual({
      w0: 0,
      usd0: 0,
      w1: 0,
      usd1: 0,
    });

    const old = openDb(":memory:");
    market(old, 1);
    hour(old, H13);
    flow(old, H13, 1, FLOW_BUCKET.small, [2_000, 0, 0, 0]);
    position(old, 1, 1, 0, 40_000, NOW - HOLDINGS_STALE_SEC - 5);
    const stale = readFlowMarkets(old, NOW, END, W24);
    expect(stale.smartAt).toBeNull();
    expect(stale.markets[0].holdings).toBeNull();
  });

  it("没列的三份:字典外合计、短周期盘合计、掉出总表的市场", () => {
    const db = openDb(":memory:");
    market(db, 1);
    dictOnly(db, 7);
    hour(db, H13);
    flow(db, H13, 1, FLOW_BUCKET.small, [2_000, 0, 0, 0]);
    flow(db, H13, 7, FLOW_BUCKET.mid, [0, 0, 0, 15_000]);
    flow(db, H13, 7, FLOW_BUCKET.smart, [0, 0, 0, 15_000]);
    flow(
      db,
      H13,
      FLOW_MARKET_OTHER,
      FLOW_BUCKET.small,
      [4_000, 1_000, 0, 0],
      2,
    );
    flow(db, H13, FLOW_MARKET_SHORT, FLOW_BUCKET.small, [0, 0, 6_000, 0], 3);
    flow(db, H13, FLOW_MARKET_SHORT, FLOW_BUCKET.fresh, [0, 0, 2_000, 0]);
    const o = readFlowMarkets(db, NOW, END, W24).others;
    expect(o.unlisted).toEqual({
      whale: { buy: 0, sell: 15_000, fills: 1 },
      smart: { buy: 0, sell: 15_000, fills: 1 },
      fresh: { buy: 0, sell: 0, fills: 0 },
      markets: 1,
    });
    expect(o.outside.whale).toEqual({ buy: 4_000, sell: 1_000, fills: 2 });
    expect(o.short.whale).toEqual({ buy: 6_000, sell: 0, fills: 3 });
    expect(o.short.fresh).toEqual({ buy: 2_000, sell: 0, fills: 1 });
  });
});

describe("readFlowBoard", () => {
  it("把两块拼起来,带着时间窗和最小金额", () => {
    const db = openDb(":memory:");
    market(db, 1);
    hour(db, H13, { l10: [1, 12_000, 12_000] });
    flow(db, H13, 1, FLOW_BUCKET.mid, [12_000, 0, 0, 0]);
    const b = readFlowBoard(db, NOW, { win: "4h", min: 10_000 });
    expect(b.nowSec).toBe(NOW);
    expect(b.windowHours).toBe(4);
    expect(b.minUsd).toBe(10_000);
    expect(b.end).toBe(END);
    expect(b.site?.whale).toEqual({ buy: 12_000, sell: 0, fills: 1 });
    expect(b.markets[0].whale).toEqual([12_000, 0, 0, 0, 1]);
  });

  it("默认是 24 小时、$2,000 起", () => {
    const db = openDb(":memory:");
    const b = readFlowBoard(db, NOW);
    expect(b.windowHours).toBe(24);
    expect(b.minUsd).toBe(2_000);
    expect(b.site).toBeNull();
    expect(b.markets).toEqual([]);
  });
});

describe("flowRules", () => {
  it("聪明钱、新钱包两层的下限就是成交窗口的下限", () => {
    expect(FLOW_LAYER_FLOOR_USD).toBe(FLOW_FLOOR_USD);
  });
});
