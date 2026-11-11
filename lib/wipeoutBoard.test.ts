import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import { WIPEOUT_STALE_AFTER_SEC } from "./seriesStatus";
import {
  WIPEOUT_CURSOR_KEY,
  WIPEOUT_GAPS_KEY,
  WIPEOUT_MIN_VOLUME_USD,
  WIPEOUT_RUN_KEY,
  WIPEOUT_SINCE_KEY,
  WIPEOUT_TOP_LOSERS,
} from "./settleWipeout";
import {
  readWipeoutBoard,
  readWipeoutDaily,
  readWipeoutHourly,
  readWipeoutLosers,
  readWipeoutMarkets,
  readWipeoutTotals,
  WIPEOUT_PAGE_HOURLY_DAYS,
  WIPEOUT_PAGE_LOSERS,
  WIPEOUT_PAGE_STALE_SEC,
} from "./wipeoutBoard";

// 2026-11-11 14:23:20 UTC。最近一轮记录在 14:20 跑过。
const NOW = Date.UTC(2026, 10, 11, 14, 23, 20) / 1000;
const RUN = Date.UTC(2026, 10, 11, 14, 20, 0) / 1000;
const H14 = Date.UTC(2026, 10, 11, 14, 0, 0) / 1000;
const D11 = Date.UTC(2026, 10, 11) / 1000;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

function config(db: DB, key: string, value: string | number): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    String(value),
  );
}

let nextId = 0;

interface WipeOpts {
  event?: string | null;
  holders?: number | null;
  capped?: boolean;
  shares?: number | null;
  cost?: number | null;
  costHolders?: number | null;
  vol?: number;
  loser?: 0 | 1;
  negRisk?: boolean;
  /** 清零最多的几个钱包:[钱包编号, 成本(null = 不知道), 份额, 两边都有]。 */
  losers?: [number, number | null, number, boolean?][];
}

/** 记一个结算了的市场;返回它的 id。 */
function wipe(db: DB, n: number, closedAt: number, o: WipeOpts = {}): number {
  const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  const holders = pick(o.holders, 12);
  const id = ++nextId;
  db.prepare(
    `INSERT INTO settle_wipeout
       (id, condition_id, closed_at, read_at, market_id, slug, title, event_slug, event_title,
        loser, loser_name, winner_name, neg_risk, vol, holders, capped, shares, cost,
        cost_holders, cost_shares)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    cid(n),
    closedAt,
    closedAt + 600,
    `m-${n}`,
    `Settled ${n}?`,
    pick(o.event, `event-${n}`),
    `Event ${n}`,
    pick(o.loser, 1),
    pick(o.loser, 1) === 1 ? "No" : "Yes",
    pick(o.loser, 1) === 1 ? "Yes" : "No",
    o.negRisk ? 1 : 0,
    pick(o.vol, 250_000),
    holders,
    o.capped ? 1 : 0,
    holders == null ? null : pick(o.shares, 5_000),
    holders == null ? null : pick(o.cost, 3_000),
    holders == null ? null : pick(o.costHolders, holders),
    holders == null ? null : 4_000,
  );
  (o.losers ?? []).forEach(([w, cost, shares, both], i) => {
    db.prepare(
      `INSERT INTO settle_wipeout_loser
         (closed_at, wipeout_id, rank, wallet, shares, cost, both_sides)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(closedAt, id, i + 1, wallet(w), shares, cost, both ? 1 : 0);
  });
  return id;
}

function category(db: DB, event: string, cat: string | null): void {
  db.prepare(
    "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, ?)",
  ).run(event, cat, NOW);
}

/** 跑过的库:记录从两天前开始,最近一轮 14:20,游标 14:00。 */
function ranDb(): DB {
  const db = openDb(":memory:");
  config(db, WIPEOUT_SINCE_KEY, NOW - 2 * DAY_SEC);
  config(db, WIPEOUT_RUN_KEY, RUN);
  config(db, WIPEOUT_CURSOR_KEY, H14);
  return db;
}

describe("readWipeoutBoard:还没有记录", () => {
  it("新库:到现在为止,什么都是 0 或空,走势是 null", () => {
    const b = readWipeoutBoard(openDb(":memory:"), NOW);
    expect(b.win).toBe("24h");
    expect(b.since).toBeNull();
    expect(b.runAt).toBeNull();
    expect(b.cursor).toBeNull();
    expect(b.stale).toBe(false);
    expect(b.end).toBe(NOW);
    expect(b.window).toMatchObject({
      from: NOW - DAY_SEC,
      to: NOW,
      before: true,
      gaps: [],
    });
    expect(b.window.totals).toEqual({
      markets: 0,
      unread: 0,
      capped: 0,
      costPartial: 0,
      holders: 0,
      shares: 0,
      cost: 0,
      costHolders: 0,
      vol: 0,
    });
    expect(b.markets).toEqual([]);
    expect(b.truncated).toBe(false);
    expect(b.losers).toEqual([]);
    expect(b.hourly).toBeNull();
    expect(b.daily).toBeNull();
  });

  it("口径常量原样给页面", () => {
    const b = readWipeoutBoard(openDb(":memory:"), NOW);
    expect(b.minVolume).toBe(WIPEOUT_MIN_VOLUME_USD);
    expect(b.listCap).toBe(100);
    expect(b.topPerMarket).toBe(WIPEOUT_TOP_LOSERS);
  });

  it("停了多久算停:和 /manage 行情快照卡同一条线", () => {
    expect(WIPEOUT_PAGE_STALE_SEC).toBe(WIPEOUT_STALE_AFTER_SEC);
  });
});

describe("readWipeoutBoard:时间窗", () => {
  it("到最近一轮为止往回数,(end − 窗口, end] 两头一开一闭", () => {
    const db = ranDb();
    wipe(db, 1, RUN - DAY_SEC); // 正好在窗口开头:不算
    wipe(db, 2, RUN - DAY_SEC + 1);
    wipe(db, 3, RUN);
    wipe(db, 4, RUN + 60); // 最近一轮以后(不该有,有也不算)
    const b = readWipeoutBoard(db, NOW);
    expect(b.end).toBe(RUN);
    expect(b.window.from).toBe(RUN - DAY_SEC);
    expect(b.window.to).toBe(RUN);
    expect(b.markets.map((m) => m.conditionId)).toEqual([cid(3), cid(2)]);
    expect(b.window.totals.markets).toBe(2);
    // 前一段:(end − 2 窗口, end − 窗口]
    expect(b.prev.from).toBe(RUN - 2 * DAY_SEC);
    expect(b.prev.to).toBe(RUN - DAY_SEC);
    expect(b.prev.totals.markets).toBe(1);
  });

  it("四档时间窗各数各的", () => {
    const db = ranDb();
    wipe(db, 1, RUN - 30 * 60);
    wipe(db, 2, RUN - 3 * HOUR_SEC);
    wipe(db, 3, RUN - 20 * HOUR_SEC);
    wipe(db, 4, RUN - 5 * DAY_SEC);
    const n = (w: "1h" | "4h" | "24h" | "7d") =>
      readWipeoutBoard(db, NOW, w).window.totals.markets;
    expect([n("1h"), n("4h"), n("24h"), n("7d")]).toEqual([1, 2, 3, 4]);
    expect(readWipeoutBoard(db, NOW, "7d").window.from).toBe(RUN - 7 * DAY_SEC);
  });

  it("超过 40 分钟没跑:stale,时间窗停在最近一轮", () => {
    const db = ranDb();
    const later = RUN + WIPEOUT_PAGE_STALE_SEC + 1;
    expect(readWipeoutBoard(db, RUN + WIPEOUT_PAGE_STALE_SEC).stale).toBe(
      false,
    );
    const b = readWipeoutBoard(db, later);
    expect(b.stale).toBe(true);
    expect(b.end).toBe(RUN);
    expect(b.nowSec).toBe(later);
  });

  it("最近一轮比现在还晚(时钟拨回):到现在为止", () => {
    const db = ranDb();
    expect(readWipeoutBoard(db, RUN - 100).end).toBe(RUN - 100);
  });

  it("记录的范围:since、缺口、游标原样给;时间窗标出开始记录以前的和碰到的缺口", () => {
    const db = ranDb();
    const old: [number, number] = [NOW - 20 * DAY_SEC, NOW - 19 * DAY_SEC];
    const recent: [number, number] = [RUN - 5 * HOUR_SEC, RUN - 4 * HOUR_SEC];
    config(db, WIPEOUT_GAPS_KEY, JSON.stringify([old, recent]));
    const b = readWipeoutBoard(db, NOW);
    expect(b.since).toBe(NOW - 2 * DAY_SEC);
    expect(b.cursor).toBe(H14);
    expect(b.runAt).toBe(RUN);
    expect(b.gaps).toEqual([
      { from: old[0], to: old[1] },
      { from: recent[0], to: recent[1] },
    ]);
    expect(b.window.before).toBe(false);
    expect(b.window.gaps).toEqual([{ from: recent[0], to: recent[1] }]);
    // 前一段从 RUN − 2 天开始,比 since(NOW − 2 天)早:有一截在开始记录以前。
    expect(b.prev.before).toBe(true);
    expect(b.prev.gaps).toEqual([]);
    expect(readWipeoutBoard(db, NOW, "7d").window.gaps).toEqual([
      { from: recent[0], to: recent[1] },
    ]);
  });
});

describe("readWipeoutTotals", () => {
  it("名单没读到的只算个数;名单满了、有人查不到成本的各数各的", () => {
    const db = ranDb();
    wipe(db, 1, RUN - 100, { holders: 100, capped: true, cost: 90_000 });
    wipe(db, 2, RUN - 200, { holders: 10, costHolders: 7, cost: 2_000 });
    wipe(db, 3, RUN - 300, { holders: null, capped: true });
    wipe(db, 4, RUN - 400, { holders: 0, shares: 0, cost: 0, vol: 120_000 });
    const t = readWipeoutTotals(db, RUN - DAY_SEC, RUN);
    expect(t).toEqual({
      markets: 4,
      unread: 1,
      // 没读到名单的那一行写着 capped = 1 也不算。
      capped: 1,
      costPartial: 1,
      holders: 110,
      shares: 10_000,
      cost: 92_000,
      costHolders: 107,
      vol: 3 * 250_000 + 120_000,
    });
  });
});

describe("readWipeoutMarkets", () => {
  it("一个市场一行,带品类和清零最多的那个钱包", () => {
    const db = ranDb();
    category(db, "e-pol", "Politics");
    category(db, "e-none", null);
    wipe(db, 1, RUN - 100, {
      event: "e-pol",
      negRisk: true,
      loser: 0,
      holders: 100,
      capped: true,
      losers: [
        [7, 40_000, 50_000, true],
        [8, 20_000, 30_000],
      ],
    });
    wipe(db, 2, RUN - 200, { event: "e-none", losers: [[9, null, 800]] });
    wipe(db, 3, RUN - 300, { event: "e-missing", holders: 0, shares: 0 });
    wipe(db, 4, RUN - 400, { holders: null });
    const { rows, truncated } = readWipeoutMarkets(db, RUN - DAY_SEC, RUN);
    expect(truncated).toBe(false);
    expect(rows.map((r) => r.conditionId)).toEqual([
      cid(1),
      cid(2),
      cid(3),
      cid(4),
    ]);
    expect(rows[0]).toEqual({
      conditionId: cid(1),
      closedAt: RUN - 100,
      slug: "m-1",
      title: "Settled 1?",
      eventSlug: "e-pol",
      eventTitle: "Event 1",
      loser: 0,
      loserName: "Yes",
      winnerName: "No",
      negRisk: true,
      vol: 250_000,
      holders: 100,
      capped: true,
      shares: 5_000,
      cost: 3_000,
      costHolders: 100,
      category: "Politics",
      subcategory: null,
      top: { wallet: wallet(7), cost: 40_000, shares: 50_000, bothSides: true },
    });
    // 品类行上没有品类、或者事件不在分类缓存里:都是 null。
    expect(rows[1].category).toBeNull();
    expect(rows[2].category).toBeNull();
    expect(rows[1].top).toEqual({
      wallet: wallet(9),
      cost: null,
      shares: 800,
      bothSides: false,
    });
    // 输的一侧没人:没有钱包;名单没读到:人数、份额、成本都是 null,不说名单满没满。
    expect(rows[2]).toMatchObject({ holders: 0, top: null });
    expect(rows[3]).toMatchObject({
      holders: null,
      shares: null,
      cost: null,
      costHolders: null,
      capped: false,
      top: null,
    });
  });

  it("同一时刻结算的按 id 从新到旧;多过上限只给最新的,标 truncated", () => {
    const db = ranDb();
    wipe(db, 1, RUN - 100);
    wipe(db, 2, RUN - 100);
    wipe(db, 3, RUN - 50);
    const all = readWipeoutMarkets(db, RUN - DAY_SEC, RUN);
    expect(all.rows.map((r) => r.conditionId)).toEqual([
      cid(3),
      cid(2),
      cid(1),
    ]);
    const cut = readWipeoutMarkets(db, RUN - DAY_SEC, RUN, 2);
    expect(cut.truncated).toBe(true);
    expect(cut.rows.map((r) => r.conditionId)).toEqual([cid(3), cid(2)]);
    expect(readWipeoutMarkets(db, RUN - DAY_SEC, RUN, 3).truncated).toBe(false);
  });
});

describe("readWipeoutLosers", () => {
  it("全站按成本从大到小,只列成本查得到的、时间窗里的", () => {
    const db = ranDb();
    wipe(db, 1, RUN - 100, {
      capped: true,
      holders: 100,
      losers: [
        [1, 50_000, 60_000, true],
        [2, 9_000, 10_000],
      ],
    });
    wipe(db, 2, RUN - 200, {
      losers: [
        [3, 70_000, 90_000],
        [4, null, 99_000],
      ],
    });
    wipe(db, 3, RUN - 2 * DAY_SEC, { losers: [[5, 999_999, 1_000_000]] });
    const rows = readWipeoutLosers(db, RUN - DAY_SEC, RUN);
    expect(rows.map((r) => [r.wallet, r.cost])).toEqual([
      [wallet(3), 70_000],
      [wallet(1), 50_000],
      [wallet(2), 9_000],
    ]);
    expect(rows[1]).toEqual({
      wallet: wallet(1),
      cost: 50_000,
      shares: 60_000,
      bothSides: true,
      rank: 1,
      conditionId: cid(1),
      closedAt: RUN - 100,
      title: "Settled 1?",
      slug: "m-1",
      eventSlug: "event-1",
      eventTitle: "Event 1",
      loserName: "No",
      capped: true,
    });
    expect(readWipeoutLosers(db, RUN - DAY_SEC, RUN, 1)).toHaveLength(1);
  });

  it("默认最多 20 行", () => {
    const db = ranDb();
    for (let i = 1; i <= 3; i++) {
      wipe(db, i, RUN - i * 100, {
        losers: Array.from({ length: 10 }, (_, k): [number, number, number] => [
          i * 100 + k,
          1_000 + k,
          10,
        ]),
      });
    }
    expect(readWipeoutBoard(db, NOW).losers).toHaveLength(WIPEOUT_PAGE_LOSERS);
  });
});

describe("走势", () => {
  it("近 30 天一小时一格,最后一格是 end 所在的那一小时;整点前后一秒分在两格", () => {
    const db = ranDb();
    wipe(db, 1, H14 - 1, { cost: 100 }); // 13:59:59
    wipe(db, 2, H14, { cost: 200 });
    wipe(db, 3, H14 + 60, { cost: 300, holders: null });
    wipe(db, 4, H14 - 30 * DAY_SEC, { cost: 400 }); // 第一格之前一小时
    wipe(db, 5, H14 - 29 * DAY_SEC - 23 * HOUR_SEC, { cost: 500 }); // 第一格
    const s = readWipeoutHourly(db, RUN);
    const n = WIPEOUT_PAGE_HOURLY_DAYS * 24;
    expect(s.step).toBe(HOUR_SEC);
    expect(s.markets).toHaveLength(n);
    expect(s.t0 + (n - 1) * HOUR_SEC).toBe(H14);
    expect(s.markets[n - 1]).toBe(2);
    expect(s.unread[n - 1]).toBe(1);
    expect(s.cost[n - 1]).toBe(200);
    expect(s.markets[n - 2]).toBe(1);
    expect(s.cost[n - 2]).toBe(100);
    expect(s.markets[0]).toBe(1);
    expect(s.cost[0]).toBe(500);
    expect(s.markets.reduce((a, b) => a + b, 0)).toBe(4);
  });

  it("按 UTC 日从第一条记录那一天起,到 end 那一天为止", () => {
    const db = ranDb();
    wipe(db, 1, D11 - 3 * DAY_SEC + 10, { capped: true, holders: 100 });
    wipe(db, 2, D11 + HOUR_SEC, { holders: 10, costHolders: 9 });
    wipe(db, 3, D11 + 2 * HOUR_SEC, { cost: 500 });
    const s = readWipeoutDaily(db, RUN);
    expect(s).not.toBeNull();
    expect(s?.t0).toBe(D11 - 3 * DAY_SEC);
    expect(s?.step).toBe(DAY_SEC);
    expect(s?.markets).toEqual([1, 0, 0, 2]);
    expect(s?.capped).toEqual([1, 0, 0, 0]);
    expect(s?.costPartial).toEqual([0, 0, 0, 1]);
    expect(s?.cost).toEqual([3_000, 0, 0, 3_500]);
    expect(s?.holders).toEqual([100, 0, 0, 22]);
  });

  it("有记录时一整页带两份走势", () => {
    const db = ranDb();
    wipe(db, 1, RUN - 100);
    const b = readWipeoutBoard(db, NOW);
    expect(b.hourly?.markets).toHaveLength(WIPEOUT_PAGE_HOURLY_DAYS * 24);
    expect(b.daily?.markets).toEqual([1]);
  });
});
