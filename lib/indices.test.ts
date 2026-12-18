import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  computeFreshLongshotBets,
  computeSmartBuyShare,
  computeWhaleNetInflow,
  computeWipeoutCost,
  dayStartSec,
  freezeIndices,
  getIndexFreshPublic,
  indexIsPublic,
  lastFreezableDay,
  readIndexSeries,
  readIndexStatus,
  setIndexFreshPublic,
} from "./indices";
import { INDEX_BY_ID, INDEX_DEFS } from "./indexLabels";

// 指数引擎（Y27 / T16）。

const DAY = 86_400;
const D1 = "2026-12-10";
const T1 = dayStartSec(D1);
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

/** 一整天 24 个完整、定稿的小时；hourOverrides 改某几个小时。 */
function flowDay(
  start: number,
  row: (h: number) => Partial<Record<string, number | null>> = () => ({}),
) {
  const ins = db.prepare(
    `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at, smart_usd, smart_buy, usd_10k, buy_10k)
     VALUES (@ts, @through, 10, 50000, @updated_at, @smart_usd, @smart_buy, @usd_10k, @buy_10k)`,
  );
  for (let h = 0; h < 24; h++) {
    const ts = start + h * 3600;
    ins.run({
      ts,
      through: ts + 3600,
      updated_at: ts + 4200,
      smart_usd: 1000,
      smart_buy: 600,
      usd_10k: 30_000,
      buy_10k: 20_000,
      ...row(h),
    });
  }
}

function market(id: number, cid: string, event: string, cat: string | null) {
  db.prepare(
    "INSERT INTO series_market (id, condition_id, event_slug, first_seen, updated_at) VALUES (?, ?, ?, 0, 0)",
  ).run(id, cid, event);
  if (cat)
    db.prepare(
      "INSERT INTO event_category (event_slug, category) VALUES (?, ?)",
    ).run(event, cat);
}

function flow1h(
  ts: number,
  marketId: number,
  bucket: number,
  buy: number,
  sell: number,
) {
  db.prepare(
    "INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, ?, ?, ?, ?, 0, 0, 1)",
  ).run(ts, marketId, bucket, buy, sell);
}

describe("聪明钱买入占比", () => {
  it("全站 = 买入 ÷ 合计；品类从 4 档按市场汇总，0 / −1 和没有品类的市场不进品类", () => {
    flowDay(T1);
    market(1, "0xa", "ev-a", "Sports");
    market(2, "0xb", "ev-b", "Politics");
    market(3, "0xc", "ev-c", null);
    flow1h(T1 + 3600, 1, 4, 300, 100);
    flow1h(T1 + 7200, 1, 4, 100, 100);
    flow1h(T1 + 3600, 2, 4, 50, 150);
    flow1h(T1 + 3600, 3, 4, 999, 0);
    flow1h(T1 + 3600, 0, 4, 999, 0);
    flow1h(T1 + 3600, 1, 3, 999, 0); // 别的档不算
    const rows = computeSmartBuyShare(db, D1);
    expect(rows[0]).toEqual({
      scope: "site",
      value: 0.6,
      parts: { buy: 14_400, total: 24_000, hours: 24 },
    });
    expect(rows.slice(1)).toEqual([
      {
        scope: "cat:Politics",
        value: 0.25,
        parts: { buy: 50, total: 200, markets: 1 },
      },
      {
        scope: "cat:Sports",
        value: 0.6667,
        parts: { buy: 400, total: 600, markets: 1 },
      },
    ]);
  });
  it("缺一个小时、有一个小时没定稿、聪明钱列是 NULL、合计 0：都不出数", () => {
    flowDay(T1, (h) => (h === 5 ? { through: T1 + 5 * 3600 + 1800 } : {}));
    expect(computeSmartBuyShare(db, D1)).toEqual([]);
    db.exec("DELETE FROM series_flow_hour");
    flowDay(T1, (h) => (h === 23 ? { updated_at: T1 + 23 * 3600 + 4000 } : {}));
    expect(computeSmartBuyShare(db, D1)).toEqual([]);
    db.exec("DELETE FROM series_flow_hour");
    flowDay(T1, (h) => (h === 0 ? { smart_buy: null } : {}));
    expect(computeSmartBuyShare(db, D1)).toEqual([]);
    db.exec("DELETE FROM series_flow_hour");
    flowDay(T1, () => ({ smart_usd: 0, smart_buy: 0 }));
    expect(computeSmartBuyShare(db, D1)).toEqual([]);
    db.exec("DELETE FROM series_flow_hour WHERE ts = " + (T1 + 3600));
    expect(computeSmartBuyShare(db, D1)).toEqual([]);
  });
});

describe("鲸鱼净流入", () => {
  it("买入 − 卖出（卖出 = 合计 − 买入）", () => {
    flowDay(T1, (h) => (h === 0 ? { buy_10k: 5_000 } : {}));
    expect(computeWhaleNetInflow(db, D1)).toEqual([
      {
        scope: "site",
        value: 20_000 * 23 + 5_000 - (10_000 * 23 + 25_000),
        parts: { buy: 465_000, sell: 255_000, hours: 24 },
      },
    ]);
  });
  it("一万美元线有 NULL 的小时：不出数", () => {
    flowDay(T1, (h) => (h === 3 ? { usd_10k: null } : {}));
    expect(computeWhaleNetInflow(db, D1)).toEqual([]);
  });
});

describe("结算清零额", () => {
  const wipe = (
    cid: string,
    at: number,
    cost: number | null,
    capped = 0,
    holders: number | null = 10,
  ) =>
    db
      .prepare(
        "INSERT INTO settle_wipeout (condition_id, closed_at, read_at, loser, capped, holders, cost, cost_holders) VALUES (?, ?, ?, 1, ?, ?, ?, ?)",
      )
      .run(cid, at, at + 60, capped, holders, cost, holders == null ? null : 8);
  it("当天结算的成本合计，标下限和覆盖", () => {
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('wipeout_since', ?)",
    ).run(String(T1 - DAY));
    wipe("0x1", T1 + 100, 1_000);
    wipe("0x2", T1 + 200, 2_500, 1);
    wipe("0x3", T1 + 300, null, 0, null);
    wipe("0x4", T1 + DAY + 5, 9_999); // 第二天
    expect(computeWipeoutCost(db, D1)).toEqual([
      {
        scope: "site",
        value: 3_500,
        parts: {
          markets: 3,
          capped: 1,
          unread: 1,
          costHolders: 16,
          lowerBound: true,
        },
      },
    ]);
  });
  it("记录开始以前、缺口碰到这一天、一个市场都没有：不出数", () => {
    wipe("0x1", T1 + 100, 1_000);
    expect(computeWipeoutCost(db, D1)).toEqual([]);
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('wipeout_since', ?)",
    ).run(String(T1 + 10));
    expect(computeWipeoutCost(db, D1)).toEqual([]);
    db.prepare("UPDATE config SET value = ? WHERE key = 'wipeout_since'").run(
      String(T1 - DAY),
    );
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('wipeout_gaps', ?)",
    ).run(JSON.stringify([[T1 + DAY - 60, T1 + DAY + 600]]));
    expect(computeWipeoutCost(db, D1)).toEqual([]);
    db.prepare("DELETE FROM config WHERE key = 'wipeout_gaps'").run();
    expect(computeWipeoutCost(db, D1)).toHaveLength(1);
    expect(computeWipeoutCost(db, "2026-12-11")).toEqual([]);
  });
});

describe("新钱包押冷门数", () => {
  const alert = (
    id: number,
    at: number,
    wallet: string,
    price: number,
    type = "large",
    side = "BUY",
  ) =>
    db
      .prepare(
        "INSERT INTO alerts (id, type, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        id,
        type,
        JSON.stringify({
          side,
          price,
          size: 50_000,
          proxyWallet: wallet,
          conditionId: `0xc${id}`,
          timestamp: at,
        }),
        at,
      );
  const W = (n: number) => `0x${String(n).repeat(40)}`;
  it("当天 ≤ 20¢ 的大额、聪明钱买入里新钱包或短历史的笔数", () => {
    db.prepare("INSERT INTO wallet_age (wallet, first_ts) VALUES (?, ?)").run(
      W(1),
      T1 - 2 * DAY,
    );
    db.prepare("INSERT INTO wallet_age (wallet, first_ts) VALUES (?, ?)").run(
      W(2),
      T1 - 200 * DAY,
    );
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded) VALUES (?, ?)",
    ).run(W(3), 3);
    alert(1, T1 + 100, W(1), 0.1); // 新
    alert(2, T1 + 200, W(2), 0.1); // 老
    alert(3, T1 + 300, W(3), 0.15, "smart"); // 短历史
    alert(4, T1 + 400, W(4), 0.12); // 不知道
    alert(5, T1 + 500, W(1), 0.5); // 不是冷门
    alert(6, T1 + 600, W(1), 0.1, "large", "SELL"); // 卖出
    alert(7, T1 + DAY + 1, W(1), 0.1); // 第二天
    expect(computeFreshLongshotBets(db, D1)).toEqual([
      {
        scope: "site",
        value: 2,
        parts: { bets: 2, wallets: 2, markets: 2, longshots: 4, unknown: 1 },
      },
    ]);
    expect(
      computeFreshLongshotBets(db, D1, { backfilled: true })[0].parts
        .backfilled,
    ).toBe(true);
  });
  it("当天一条大额、聪明钱告警都没有：不出数；有告警没有冷门：0", () => {
    expect(computeFreshLongshotBets(db, D1)).toEqual([]);
    alert(1, T1 + 100, W(1), 0.6);
    expect(computeFreshLongshotBets(db, D1)[0].value).toBe(0);
  });
});

describe("定稿", () => {
  const seedFlow = (days: number) => {
    for (let i = 0; i < days; i++) flowDay(T1 + i * DAY);
  };
  it("首次运行从数据最早的那天回填到最晚能定稿的那天；重跑不改写；空数据日没有行", () => {
    seedFlow(5);
    // 第 3 天缺一个小时 → 两个资金流指数这天没有行。
    db.prepare("DELETE FROM series_flow_hour WHERE ts = ?").run(
      T1 + 2 * DAY + 7200,
    );
    const now = T1 + 5 * DAY + 30 * 60; // 第 6 天 00:30：第 5 天能定稿
    const r = freezeIndices(db, now);
    expect(r.more).toBe(false);
    expect(r.byIndex.smart_buy_share_v1).toEqual({
      days: 5,
      rows: 4,
      cursor: "2026-12-14",
    });
    expect(r.byIndex.whale_net_inflow_v1.rows).toBe(4);
    expect(readIndexSeries(db, "smart_buy_share_v1").map((p) => p.day)).toEqual(
      ["2026-12-10", "2026-12-11", "2026-12-13", "2026-12-14"],
    );
    // 结算清零额没有记录起点，不回填；新钱包押冷门数 90 天都没有告警，没有行但游标走到最后。
    expect(r.byIndex.wipeout_cost_v1).toEqual({
      days: 0,
      rows: 0,
      cursor: null,
    });
    expect(r.byIndex.fresh_longshot_bets_v1.rows).toBe(0);
    expect(r.byIndex.fresh_longshot_bets_v1.cursor).toBe("2026-12-14");

    // 把定稿过的一天的源数据改掉，再跑：不改写，也不回头。
    db.prepare("UPDATE series_flow_hour SET smart_buy = 0").run();
    const before = readIndexSeries(db, "smart_buy_share_v1");
    const again = freezeIndices(db, now + 600);
    expect(again.rows).toBe(0);
    expect(readIndexSeries(db, "smart_buy_share_v1")).toEqual(before);
  });
  it("没到定稿时刻的那天不处理；结算清零额晚到 08:10", () => {
    seedFlow(2);
    const smart = INDEX_BY_ID.get("smart_buy_share_v1")!;
    const wipe = INDEX_BY_ID.get("wipeout_cost_v1")!;
    expect(lastFreezableDay(smart, T1 + 2 * DAY + 19 * 60)).toBe("2026-12-10");
    expect(lastFreezableDay(smart, T1 + 2 * DAY + 20 * 60)).toBe("2026-12-11");
    expect(lastFreezableDay(wipe, T1 + 2 * DAY + 8 * 3600)).toBe("2026-12-10");
    expect(lastFreezableDay(wipe, T1 + 2 * DAY + 8 * 3600 + 600)).toBe(
      "2026-12-11",
    );
    freezeIndices(db, T1 + DAY + 600);
    expect(readIndexSeries(db, "smart_buy_share_v1")).toEqual([]);
    freezeIndices(db, T1 + DAY + 1200);
    expect(readIndexSeries(db, "smart_buy_share_v1").map((p) => p.day)).toEqual(
      ["2026-12-10"],
    );
  });
  it("一轮最多补几天，没补完下一轮接着补；限时到了也停", () => {
    seedFlow(6);
    const now = T1 + 6 * DAY + 3600;
    const r = freezeIndices(db, now, { maxDays: 4 });
    expect(r.more).toBe(true);
    expect(r.byIndex.smart_buy_share_v1.days).toBe(4);
    const r2 = freezeIndices(db, now, { maxDays: 4 });
    expect(r2.byIndex.smart_buy_share_v1.days).toBe(2);
    expect(readIndexSeries(db, "smart_buy_share_v1")).toHaveLength(6);
    let t = 0;
    const r3 = freezeIndices(openDbWithFlow(), now, {
      budgetMs: 5,
      clock: () => (t += 10),
    });
    expect(r3.more).toBe(true);
  });
});

function openDbWithFlow(): DB {
  const d = openDb(":memory:");
  d.prepare(
    "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 1, 1, ?)",
  ).run(T1, T1 + 3600, T1 + 4200);
  return d;
}

describe("公开开关和管理页", () => {
  it("新钱包押冷门数默认不公开；翻开记一行开关记录", () => {
    expect(getIndexFreshPublic(db)).toBe(false);
    expect(indexIsPublic(db, "fresh_longshot_bets_v1")).toBe(false);
    expect(indexIsPublic(db, "smart_buy_share_v1")).toBe(true);
    setIndexFreshPublic(db, true);
    expect(indexIsPublic(db, "fresh_longshot_bets_v1")).toBe(true);
    const log = db
      .prepare("SELECT key, from_value, to_value FROM switch_log")
      .all();
    expect(log).toEqual([
      { key: "index_fresh_public", from_value: "关", to_value: "开" },
    ]);
  });
  it("状态：四个指数各一行，最近 14 天没有行的给 null", () => {
    flowDay(T1);
    freezeIndices(db, T1 + DAY + 3600);
    const s = readIndexStatus(db, T1 + DAY + 3600);
    expect(s.lines.map((l) => l.id)).toEqual(INDEX_DEFS.map((d) => d.id));
    const smart = s.lines[0];
    expect(smart.recent).toHaveLength(14);
    expect(smart.recent.at(-1)).toEqual({ day: "2026-12-10", value: 0.6 });
    expect(smart.recent[0].value).toBeNull();
    expect(smart.rows).toBe(1);
    expect(s.freshPublic).toBe(false);
  });
});
