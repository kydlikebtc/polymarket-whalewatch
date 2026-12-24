import { describe, expect, it } from "vitest";
import { categoryPageOf, readCategorySource } from "./categoryBoard";
import {
  CATEGORY_SETTLED_DAYS,
  CATEGORY_SETTLED_ROWS,
  CATEGORY_SMART_ROWS,
} from "./categoryRules";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import { WIPEOUT_GAPS_KEY, WIPEOUT_SINCE_KEY } from "./settleWipeout";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

// 2026-11-10 12:20:00 UTC。最近一轮写完的快照是 12:15 那一格,行是 12:15:20 写下的。
const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;
const H12 = NOW - 20 * 60;
const SLOT = H12 + 900;
const SEEN = SLOT + 20;
/** 24 小时前那个整点:「较 24 小时前」和它比。 */
const REF_HOUR = Math.round((SEEN - DAY_SEC) / HOUR_SEC) * HOUR_SEC;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

interface Over {
  title?: string;
  price?: number | null;
  ch24h?: number | null;
  vol24?: number | null;
  shortWindow?: boolean;
  category?: string | null;
  subcategory?: string | null;
  event?: string | null;
  eventOi?: number | null;
}

/** 字典行(短周期盘没有)加 market_latest 的一行。 */
function market(db: DB, n: number, over: Over = {}): void {
  const marketId = over.shortWindow ? null : n;
  if (marketId != null) {
    db.prepare(
      `INSERT OR IGNORE INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(marketId, cid(n), `m-${n}`, `Market ${n}?`, NOW - 30 * DAY_SEC, NOW);
  }
  const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title, category,
        subcategory, outcome0, outcome1, price, spread, ch1h, ch24h, vol24, liq, event_oi,
        event_vol24, end_ts, start_ts, short_window, fee_type, uma_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'Yes', 'No', ?, 0.01, 0, ?, ?, 10000, ?, NULL, ?, NULL, ?, NULL, '')`,
  ).run(
    cid(n),
    marketId,
    n,
    SEEN,
    `m-${n}`,
    over.title ?? `Market ${n}?`,
    pick(over.event, `event-${n}`),
    pick(over.category, "Politics"),
    pick(over.subcategory, null),
    pick(over.price, 0.5),
    pick(over.ch24h, 0),
    pick(over.vol24, 100_000),
    pick(over.eventOi, null),
    NOW + 30 * DAY_SEC,
    over.shortWindow ? 1 : 0,
  );
}

function sweep(db: DB, ts: number, complete = true): void {
  db.prepare(
    `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 4000, 10, 1000, 990, ?, NULL)`,
  ).run(ts, ts + 2, complete ? 1 : 0);
}

function catRef(
  db: DB,
  category: string,
  subcategory: string,
  vol24: number | null,
  oi: number | null = null,
): void {
  db.prepare(
    `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, ?, 1, 1, ?, NULL, ?)`,
  ).run(REF_HOUR, category, subcategory, vol24, oi);
}

/** 11 点那个小时读全了,12 点读到了快照那一刻。 */
function flowCovered(db: DB): void {
  const hour = db.prepare(
    "INSERT OR REPLACE INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 0, 0, ?)",
  );
  hour.run(H12 - HOUR_SEC, H12, H12 + 600);
  hour.run(H12, SEEN, SEEN);
}

/** 11 点那个小时这个市场的一笔大单:买第一个结果 usd 美元。 */
function flow(db: DB, marketId: number, usd: number, n = 1): void {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, 0, 0, 0, ?)`,
  ).run(H12 - HOUR_SEC, marketId, FLOW_BUCKET.small, usd, n);
}

function eventCategory(
  db: DB,
  slug: string,
  category: string | null,
  subcategory: string | null = null,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
  ).run(slug, category, subcategory, NOW - DAY_SEC);
}

/** 持仓快照里的一个仓:钱包 w 在市场 n 的第 outcomeIndex 个结果上,市值 usd。 */
function position(
  db: DB,
  w: number,
  n: number,
  outcomeIndex: 0 | 1,
  usd: number,
  fetchedAt: number,
  event: string = `event-${n}`,
): void {
  db.prepare(
    `INSERT INTO smart_positions
       (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, size, cost_usd, value_usd, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1000, ?, ?, ?)`,
  ).run(
    wallet(w),
    cid(n),
    outcomeIndex,
    outcomeIndex === 0 ? "Yes" : "No",
    `Market ${n}?`,
    `m-${n}`,
    event,
    usd * 0.8,
    usd,
    fetchedAt,
  );
}

let settledId = 0;
function settled(
  db: DB,
  n: number,
  closedAt: number,
  over: {
    event?: string | null;
    holders?: number | null;
    capped?: boolean;
    cost?: number | null;
    costHolders?: number | null;
  } = {},
): void {
  const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  db.prepare(
    `INSERT INTO settle_wipeout
       (id, condition_id, closed_at, read_at, market_id, slug, title, event_slug, event_title,
        loser, loser_name, winner_name, neg_risk, vol, holders, capped, shares, cost,
        cost_holders, cost_shares)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, NULL, 1, 'No', 'Yes', 0, 250000, ?, ?, 5000, ?, ?, 4000)`,
  ).run(
    ++settledId,
    cid(n),
    closedAt,
    closedAt + 600,
    `m-${n}`,
    `Settled ${n}?`,
    pick(over.event, `event-${n}`),
    pick(over.holders, 12),
    over.capped ? 1 : 0,
    pick(over.cost, 3000),
    pick(over.costHolders, 12),
  );
}

function config(db: DB, key: string, value: string): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    value,
  );
}

const keys = (rows: { key: string }[]): string[] => rows.map((r) => r.key);

describe("readCategorySource:空的时候", () => {
  it("新库:一个品类都没有,没有读数就是 null", () => {
    const { board, details } = readCategorySource(openDb(":memory:"), NOW);
    expect(board.asOf).toBeNull();
    expect(board.rows).toEqual([]);
    expect(board.markets).toBe(0);
    expect(board.vol24).toBeNull();
    expect(board.refAt).toBeNull();
    expect(board.smartAt).toBeNull();
    expect(details.size).toBe(0);
  });
});

describe("readCategorySource:每个品类一行", () => {
  function seeded(): DB {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    // 政治:同一个事件的两个市场,事件未平仓量只算一次;一个涨、一个跌。
    market(db, 1, { vol24: 300_000, event: "election", eventOi: 900_000, ch24h: 0.03 });
    market(db, 2, { vol24: 100_000, event: "election", eventOi: 900_000, ch24h: -0.02 });
    // 体育:两个二级品类,还有一个短周期盘、一个成交太小的(都算进市场数,不算进默认显示)。
    market(db, 3, { category: "Sports", subcategory: "NBA", vol24: 80_000, eventOi: 50_000, ch24h: 0.001 });
    market(db, 4, { category: "Sports", subcategory: "Soccer", vol24: 120_000, eventOi: 70_000, ch24h: null });
    market(db, 5, { category: "Sports", subcategory: "NBA", vol24: 400, ch24h: 0.2 });
    market(db, 6, { category: "Sports", subcategory: null, vol24: 9_000, shortWindow: true });
    // 上游没给品类的。
    market(db, 7, { category: null, title: "Uncategorized?", vol24: 5_000, eventOi: null });
    return db;
  }

  it("市场数、事件数、成交、事件未平仓量(同一个事件只算一次)、按 24h 成交排", () => {
    const { board } = readCategorySource(seeded(), NOW);
    expect(board.asOf).toBe(SEEN);
    expect(board.markets).toBe(7);
    expect(board.vol24).toBe(614_400);
    expect(keys(board.rows)).toEqual(["Politics", "Sports", "other"]);
    const [pol, sports, other] = board.rows;
    expect(pol).toMatchObject({
      slug: "politics",
      markets: 2,
      events: 1,
      shown: 2,
      vol24: 400_000,
      oi: 900_000,
      breadth: { up: 1, down: 1, flat: 0 },
    });
    expect(pol.top?.conditionId).toBe(cid(1));
    // 体育:默认显示的只有 3、4(5 成交不到 $1k,6 是短周期盘);4 没有涨跌,不计。
    expect(sports).toMatchObject({
      markets: 4,
      events: 4,
      shown: 2,
      vol24: 209_400,
      oi: 120_000,
      breadth: { up: 0, down: 0, flat: 1 },
    });
    expect(sports.top?.conditionId).toBe(cid(4));
    expect(other).toMatchObject({ slug: "other", markets: 1, oi: null });
  });

  it("二级品类按 24h 成交排,没给二级的是空名字", () => {
    const { board } = readCategorySource(seeded(), NOW);
    const sports = board.rows.find((r) => r.key === "Sports");
    expect(sports?.subs.map((s) => [s.name, s.markets, s.vol24])).toEqual([
      ["Soccer", 1, 120_000],
      ["NBA", 2, 80_400],
      ["", 1, 9_000],
    ]);
  });

  it("和 24 小时前那个整点比:成交和未平仓量按二级品类加起来;那时没有的品类是 null", () => {
    const db = seeded();
    catRef(db, "Politics", "", 200_000, 600_000);
    catRef(db, "Sports", "NBA", 50_000, 20_000);
    catRef(db, "Sports", "Soccer", 100_000, null);
    const { board } = readCategorySource(db, NOW);
    expect(board.refAt).toBe(REF_HOUR);
    const [pol, sports, other] = board.rows;
    expect([pol.vol24Ref, pol.oiRef]).toEqual([200_000, 600_000]);
    expect([sports.vol24Ref, sports.oiRef]).toEqual([150_000, 20_000]);
    expect(sports.subs.map((s) => s.vol24Ref)).toEqual([100_000, 50_000, null]);
    expect([other.vol24Ref, other.oiRef]).toEqual([null, null]);
  });

  it("最近一轮快照没读完:不和 24 小时前比", () => {
    const db = seeded();
    sweep(db, SLOT, false);
    catRef(db, "Politics", "", 200_000, 600_000);
    const { board } = readCategorySource(db, NOW);
    expect(board.partial).toBe(true);
    expect(board.refAt).toBeNull();
    expect(board.rows[0].vol24Ref).toBeNull();
  });

  it("大单:这个品类的市场的买卖合计和笔数加起来;没有读数的品类是 null", () => {
    const db = seeded();
    flowCovered(db);
    flow(db, 1, 20_000, 2);
    flow(db, 2, 5_000);
    flow(db, 3, 3_000);
    const { board } = readCategorySource(db, NOW);
    expect(board.flowHours).toBe(1);
    const [pol, sports] = board.rows;
    expect(pol.whale).toEqual({ usd: 25_000, fills: 3 });
    expect(sports.whale).toEqual({ usd: 3_000, fills: 1 });

    const none = readCategorySource(seeded(), NOW);
    expect(none.board.rows[0].whale).toBeNull();
  });
});

describe("readCategorySource:指标条下面的小走势", () => {
  /** 横轴起点:现在所在的整点往前 24 小时(就是 24 小时前那个整点)。 */
  const FROM = H12 - DAY_SEC;

  function seeded(): DB {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { vol24: 300_000, event: "election", eventOi: 900_000 });
    market(db, 2, { vol24: 100_000, event: "election", eventOi: 900_000 });
    market(db, 3, { category: "Sports", subcategory: "NBA", vol24: 80_000 });
    market(db, 7, { category: null, vol24: 5_000 });
    return db;
  }

  function catAt(
    db: DB,
    ts: number,
    category: string,
    subcategory: string,
    vol24: number | null,
    oi: number | null,
  ): void {
    db.prepare(
      `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
       VALUES (?, ?, ?, 1, 1, ?, NULL, ?)`,
    ).run(ts, category, subcategory, vol24, oi);
  }

  it("24h 成交和未平仓量:每个整点把二级品类加起来,没拍到的整点是 null", () => {
    const db = seeded();
    catAt(db, FROM, "Sports", "NBA", 50_000, 20_000);
    catAt(db, FROM, "Sports", "Soccer", 100_000, null);
    catAt(db, H12, "Sports", "NBA", 70_000.4, 30_000);
    catAt(db, H12, "", "", 4_000, null);
    catAt(db, FROM - HOUR_SEC, "Sports", "NBA", 1, 1); // 横轴以前
    const { details } = readCategorySource(db, NOW);
    const sports = details.get("Sports")!.trend;
    expect(sports.from).toBe(FROM);
    expect(sports.vol24[0]).toBe(150_000);
    expect(sports.oi[0]).toBe(20_000);
    expect(sports.vol24[1]).toBeNull();
    expect(sports.vol24[24]).toBe(70_000);
    expect(details.get("other")!.trend.vol24[24]).toBe(4_000);
    expect(details.get("other")!.trend.oi[24]).toBeNull();
    // 没有任何整点读数的品类:横轴照给,全是 null。
    const pol = details.get("Politics")!.trend;
    expect(pol.from).toBe(FROM);
    expect(pol.vol24.every((v) => v === null)).toBe(true);
  });

  it("大单:读全的小时 whole,读到一半的不是;读了没有大单是 0,没读是 null;读全的加起来就是指标条上的数", () => {
    const db = seeded();
    flowCovered(db);
    flow(db, 1, 20_000, 2);
    flow(db, 2, 5_000);
    flow(db, 3, 3_000);
    flow(db, 99, 7_000); // 不在这一轮快照里的市场不算
    const { board, details } = readCategorySource(db, NOW);
    const pol = details.get("Politics")!.trend.whale;
    expect(pol[23]).toEqual({ usd: 25_000, fills: 3, whole: true });
    expect(pol[24]).toEqual({ usd: 0, fills: 0, whole: false });
    expect(pol[22]).toBeNull();
    expect(details.get("Sports")!.trend.whale[23]).toMatchObject({
      usd: 3_000,
    });
    expect(details.get("other")!.trend.whale[23]).toEqual({
      usd: 0,
      fills: 0,
      whole: true,
    });
    const whole = pol.reduce((a, h) => a + (h?.whole ? h.usd : 0), 0);
    expect(whole).toBe(board.rows[0].whale!.usd);
  });
});

describe("readCategorySource:聪明钱持仓", () => {
  it("按事件分类归到品类:市值两边都算,钱包去重;查不到分类的哪个品类都不算", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { event: "election" });
    market(db, 2, { category: "Sports", event: "game" });
    const at = NOW - 600;
    eventCategory(db, "election", "Politics");
    eventCategory(db, "game", "Sports");
    eventCategory(db, "quiet", "Politics");
    eventCategory(db, "untagged", null);
    position(db, 1, 1, 0, 50_000, at, "election");
    position(db, 2, 1, 0, 20_000, at, "election");
    position(db, 3, 1, 1, 10_000, at, "election");
    // 同一个钱包在政治的另一个市场(不在快照里):钱包只算一次,市场算两个。
    position(db, 1, 9, 1, 8_000, at, "quiet");
    position(db, 4, 2, 0, 30_000, at, "game");
    // 没查过分类的事件,和上游没给品类的事件。
    position(db, 5, 3, 0, 99_000, at, "never-seen");
    position(db, 6, 4, 0, 7_000, at, "untagged");

    const { board, details } = readCategorySource(db, NOW);
    expect(board.smartAt).toBe(at);
    const pol = board.rows.find((r) => r.key === "Politics");
    expect(pol?.smart).toEqual({ usd: 88_000, wallets: 3, markets: 2 });
    expect(board.rows.find((r) => r.key === "Sports")?.smart).toEqual({
      usd: 30_000,
      wallets: 1,
      markets: 1,
    });

    const list = details.get("Politics")?.smart;
    expect(list?.total).toBe(2);
    expect(list?.markets[0]).toMatchObject({
      conditionId: cid(1),
      lead: { outcome: "Yes", wallets: 2, usd: 70_000 },
      other: { outcome: "No", wallets: 1, usd: 10_000 },
      hedged: 0,
    });
    expect(list?.markets[1]).toMatchObject({
      conditionId: cid(9),
      lead: { outcome: "No", wallets: 1 },
      other: null,
    });
    // 没给品类的事件归「其他」;从没查过分类的哪儿都不在。
    expect(details.get("other")?.smart?.total).toBe(1);
    expect(details.get("other")?.stat.smart?.usd).toBe(7_000);
    const everywhere = [...details.values()].flatMap(
      (d) => d.smart?.markets.map((m) => m.conditionId) ?? [],
    );
    expect(everywhere).not.toContain(cid(3));
  });

  it("每个品类只列前几个市场,total 是全部", () => {
    const db = openDb(":memory:");
    const at = NOW - 700;
    eventCategory(db, "election", "Politics");
    for (let n = 1; n <= CATEGORY_SMART_ROWS + 2; n++) {
      position(db, n, n, 0, 5_000 + n, at, "election");
    }
    const { details } = readCategorySource(db, NOW);
    const smart = details.get("Politics")?.smart;
    expect(smart?.total).toBe(CATEGORY_SMART_ROWS + 2);
    expect(smart?.markets).toHaveLength(CATEGORY_SMART_ROWS);
  });

  it("持仓快照超过 3 小时没更新:不给", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { event: "election" });
    eventCategory(db, "election", "Politics");
    position(db, 1, 1, 0, 50_000, NOW - HOLDINGS_STALE_SEC - 60, "election");
    const { board, details } = readCategorySource(db, NOW);
    expect(board.smartAt).toBeNull();
    expect(board.rows[0].smart).toBeNull();
    expect(details.get("Politics")?.smart).toBeNull();
  });

  it("快照新鲜、品类里一个聪明钱都没有:是 0,不是没有读数", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { event: "election" });
    market(db, 2, { category: "Sports", event: "game" });
    eventCategory(db, "election", "Politics");
    position(db, 1, 1, 0, 50_000, NOW - 800, "election");
    const { board } = readCategorySource(db, NOW);
    expect(board.rows.find((r) => r.key === "Sports")?.smart).toEqual({
      usd: 0,
      wallets: 0,
      markets: 0,
    });
  });
});

describe("readCategorySource:近期结算", () => {
  it("近 7 天的按品类分,最新的在前;近 24 小时、近 7 天各几个;查不到分类的不算", () => {
    const db = openDb(":memory:");
    eventCategory(db, "e-pol", "Politics");
    eventCategory(db, "e-sports", "Sports", "NBA");
    settled(db, 1, NOW - 2 * HOUR_SEC, { event: "e-pol" });
    settled(db, 2, NOW - 3 * DAY_SEC, { event: "e-pol" });
    settled(db, 3, NOW - HOUR_SEC, { event: "e-sports" });
    // 太早的、还没到的、事件分类没查过的。
    settled(db, 4, NOW - CATEGORY_SETTLED_DAYS * DAY_SEC - 60, { event: "e-pol" });
    settled(db, 5, NOW + 60, { event: "e-pol" });
    settled(db, 6, NOW - HOUR_SEC, { event: "never-seen" });

    const { board, details } = readCategorySource(db, NOW);
    // 快照里没有市场:品类表是空的,品类页照样有近期结算。
    expect(board.rows).toEqual([]);
    const pol = details.get("Politics")?.settled;
    expect(pol?.rows.map((r) => r.conditionId)).toEqual([cid(1), cid(2)]);
    expect([pol?.day, pol?.week]).toEqual([1, 2]);
    expect(details.get("Sports")?.settled.rows.map((r) => r.conditionId)).toEqual([cid(3)]);
    expect(details.get("Politics")?.stat.markets).toBe(0);
  });

  it("只列最新的几个;成本全不全看名单满没满、每个人有没有成本", () => {
    const db = openDb(":memory:");
    eventCategory(db, "e", "Politics");
    for (let n = 1; n <= CATEGORY_SETTLED_ROWS + 3; n++) {
      settled(db, n, NOW - n * 600, { event: "e" });
    }
    settled(db, 100, NOW - 10, { event: "e", capped: true, holders: 100, costHolders: 100 });
    settled(db, 101, NOW - 20, { event: "e", holders: 12, costHolders: 9 });
    settled(db, 102, NOW - 30, { event: "e", holders: null, cost: null, costHolders: null });
    const s = readCategorySource(db, NOW).details.get("Politics")?.settled;
    expect(s?.week).toBe(CATEGORY_SETTLED_ROWS + 6);
    expect(s?.rows).toHaveLength(CATEGORY_SETTLED_ROWS);
    expect(s?.rows.slice(0, 4).map((r) => [r.capped, r.holders, r.costComplete])).toEqual([
      [true, 100, false],
      [false, 12, false],
      [false, null, false],
      [false, 12, true],
    ]);
  });

  it("记录从哪一刻开始、近 7 天里缺了哪几段", () => {
    const db = openDb(":memory:");
    eventCategory(db, "e", "Politics");
    settled(db, 1, NOW - HOUR_SEC, { event: "e" });
    config(db, WIPEOUT_SINCE_KEY, String(NOW - 2 * DAY_SEC));
    const old = [NOW - 20 * DAY_SEC, NOW - 19 * DAY_SEC];
    const recent = [NOW - DAY_SEC, NOW - DAY_SEC + 3 * HOUR_SEC];
    config(db, WIPEOUT_GAPS_KEY, JSON.stringify([old, recent]));
    const s = readCategorySource(db, NOW).details.get("Politics")?.settled;
    expect(s?.since).toBe(NOW - 2 * DAY_SEC);
    expect(s?.gaps).toEqual([{ from: recent[0], to: recent[1] }]);
  });
});

describe("categoryPageOf", () => {
  it("按地址里的名字找品类;没给品类的叫 other;找不到是 null", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { category: "Pop Culture" });
    market(db, 2, { category: null });
    const src = readCategorySource(db, NOW);
    expect(categoryPageOf(src, "pop-culture").detail?.key).toBe("Pop Culture");
    expect(categoryPageOf(src, "other").detail?.key).toBe("other");
    expect(categoryPageOf(src, "weather").detail).toBeNull();
    // 归并之前的旧地址:打开它现在归到的品类;那个品类也没有就还是 null。
    market(db, 3, { category: "World" });
    const later = readCategorySource(db, NOW);
    expect(categoryPageOf(later, "iran-regime").detail?.key).toBe("World");
    expect(categoryPageOf(src, "iran-regime").detail).toBeNull();
    // 品类表照样带着。
    expect(keys(categoryPageOf(src, "weather").rows)).toEqual([
      "Pop Culture",
      "other",
    ]);
  });
});
