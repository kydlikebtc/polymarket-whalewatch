import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCUM_OUTCOME_RULES,
  accumMetaReader,
  accumResolution,
  runAccumOutcomeCycle,
} from "./accumOutcomes";
import { openDb, type DB } from "./db";
import { getMarketMeta, type MarketMeta } from "./gamma";
import { fakeWallet } from "./orders/fixtures/dec03";

// 拆单累计提醒的结算结果（拆单聚合 P7）：结果回填循环里的一步，每轮有市场数预算。

const NOW = 1_764_700_000;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

function insertAccum(
  over: {
    wallet?: string;
    conditionId?: string;
    outcomeIndex?: number;
    avgBuyPrice?: number;
    tierUsd?: number;
    createdAt?: number;
  } = {},
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, tier_usd, exposure_usd,
           buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts,
           window_sec, floor_usd, rule_version, created_at)
         VALUES (?, ?, ?, 'Yes', ?, 30000, 30000, 0, 4, 9000, ?, 0.45, ?, ?, 21600, 2000, 1, ?)`,
      )
      .run(
        (over.wallet ?? fakeWallet(1)).toLowerCase(),
        over.conditionId ?? "0xc1",
        over.outcomeIndex ?? 0,
        over.tierUsd ?? 25_000,
        over.avgBuyPrice ?? 0.4,
        (over.createdAt ?? NOW - 86_400) - 3_600,
        over.createdAt ?? NOW - 86_400,
        over.createdAt ?? NOW - 86_400,
      ).lastInsertRowid,
  );
}

const row = (id: number) =>
  db
    .prepare(
      "SELECT resolved, resolution_price, won, checked_at FROM accum_alerts WHERE id = ?",
    )
    .get(id) as {
    resolved: number;
    resolution_price: number | null;
    won: number | null;
    checked_at: number | null;
  };

const meta = (over: Partial<MarketMeta> = {}): MarketMeta => ({
  conditionId: "0xc1",
  volume24hr: 100_000,
  liquidity: 50_000,
  endDate: null,
  closed: false,
  category: null,
  feesEnabled: false,
  feeType: null,
  feeSchedule: null,
  umaDisputed: false,
  outcomes: ["Yes", "No"],
  clobTokenIds: ["tok-a", "tok-b"],
  outcomePrices: [0.5, 0.5],
  gameStartTime: null,
  eventStartTime: null,
  ...over,
});

/** 按 conditionId 给市场信息的假 getMeta；记下每次问了哪些市场。 */
function fakeMeta(metas: Record<string, MarketMeta>) {
  return vi.fn(async (cids: string[]) => {
    const out: Record<string, MarketMeta> = {};
    for (const c of cids) if (metas[c]) out[c] = metas[c];
    return out;
  });
}

describe("迁移", () => {
  it("accum_alerts 多了四列；老行 resolved 是 0，其余三列是空值", () => {
    const cols = (
      db.prepare("PRAGMA table_info(accum_alerts)").all() as {
        name: string;
        dflt_value: string | null;
        notnull: number;
      }[]
    ).filter((c) =>
      ["resolved", "resolution_price", "won", "checked_at"].includes(c.name),
    );
    expect(cols.map((c) => c.name)).toEqual([
      "resolved",
      "resolution_price",
      "won",
      "checked_at",
    ]);
    const id = insertAccum();
    expect(row(id)).toEqual({
      resolved: 0,
      resolution_price: null,
      won: null,
      checked_at: null,
    });
  });
});

describe("accumResolution", () => {
  it("已关闭、没有争议才有结算价；按结果取；没有这个结果的价是 null", () => {
    expect(accumResolution(undefined, 0)).toBeNull();
    expect(accumResolution(meta({ outcomePrices: [1, 0] }), 0)).toBeNull(); // 还开着
    expect(
      accumResolution(meta({ closed: true, outcomePrices: [1, 0] }), 0),
    ).toBe(1);
    expect(
      accumResolution(meta({ closed: true, outcomePrices: [1, 0] }), 1),
    ).toBe(0);
    expect(
      accumResolution(
        meta({ closed: true, umaDisputed: true, outcomePrices: [1, 0] }),
        0,
      ),
    ).toBeNull();
    // 争议状态不知道（null）照常结，和大额提醒一样
    expect(
      accumResolution(
        meta({ closed: true, umaDisputed: null, outcomePrices: [0, 1] }),
        1,
      ),
    ).toBe(1);
    expect(
      accumResolution(meta({ closed: true, outcomePrices: [NaN, 1] }), 0),
    ).toBeNull();
    expect(
      accumResolution(meta({ closed: true, outcomePrices: [1, 0] }), 2),
    ).toBeNull();
  });
});

describe("runAccumOutcomeCycle", () => {
  it("验收 1：已结算的行写入结算价和输赢，未结算的保持空值（只记查的时刻）", async () => {
    const won = insertAccum({ conditionId: "0xc1", avgBuyPrice: 0.4 });
    const lost = insertAccum({
      conditionId: "0xc1",
      outcomeIndex: 1,
      wallet: fakeWallet(2),
      avgBuyPrice: 0.3,
    });
    const open = insertAccum({ conditionId: "0xc2", wallet: fakeWallet(3) });
    const missing = insertAccum({ conditionId: "0xc3", wallet: fakeWallet(4) });
    const getMeta = fakeMeta({
      "0xc1": meta({ closed: true, outcomePrices: [1, 0] }),
      "0xc2": meta({ conditionId: "0xc2", outcomePrices: [0.7, 0.3] }),
    });
    const r = await runAccumOutcomeCycle(db, { getMeta, nowSec: NOW });
    expect(r).toEqual({ markets: 3, settled: 2, pending: 2, unchecked: 0 });
    expect(getMeta).toHaveBeenCalledTimes(1);
    expect([...getMeta.mock.calls[0][0]].sort()).toEqual([
      "0xc1",
      "0xc2",
      "0xc3",
    ]);
    expect(row(won)).toEqual({
      resolved: 1,
      resolution_price: 1,
      won: 1,
      checked_at: NOW,
    });
    expect(row(lost)).toEqual({
      resolved: 1,
      resolution_price: 0,
      won: 0,
      checked_at: NOW,
    });
    for (const id of [open, missing]) {
      expect(row(id)).toEqual({
        resolved: 0,
        resolution_price: null,
        won: null,
        checked_at: NOW,
      });
    }
  });

  it("平局（50¢ 附近）记成已结算、输赢是空值；争议中的市场不结", async () => {
    const push = insertAccum({ conditionId: "0xc1" });
    const disputed = insertAccum({
      conditionId: "0xc2",
      wallet: fakeWallet(2),
    });
    const r = await runAccumOutcomeCycle(db, {
      getMeta: fakeMeta({
        "0xc1": meta({ closed: true, outcomePrices: [0.5, 0.5] }),
        "0xc2": meta({
          conditionId: "0xc2",
          closed: true,
          umaDisputed: true,
          outcomePrices: [1, 0],
        }),
      }),
      nowSec: NOW,
    });
    expect(r.settled).toBe(1);
    expect(row(push)).toEqual({
      resolved: 1,
      resolution_price: 0.5,
      won: null,
      checked_at: NOW,
    });
    expect(row(disputed)).toMatchObject({
      resolved: 0,
      resolution_price: null,
      won: null,
    });
  });

  it("输赢按买入均价判：分数结算低于均价算输", async () => {
    const id = insertAccum({ avgBuyPrice: 0.9 });
    await runAccumOutcomeCycle(db, {
      getMeta: fakeMeta({
        "0xc1": meta({ closed: true, outcomePrices: [0.6, 0.4] }),
      }),
      nowSec: NOW,
    });
    expect(row(id)).toMatchObject({
      resolved: 1,
      resolution_price: 0.6,
      won: 0,
    });
  });

  it("没结算的隔 1 小时再查；已结算的不再查、不再改", async () => {
    const a = insertAccum({ conditionId: "0xc1" });
    const getMeta = fakeMeta({
      "0xc1": meta({ outcomePrices: [0.7, 0.3] }),
    });
    await runAccumOutcomeCycle(db, { getMeta, nowSec: NOW });
    expect(getMeta).toHaveBeenCalledTimes(1);
    // 10 分钟后的下一轮：还没到再查的时候，一个市场都不问
    const r2 = await runAccumOutcomeCycle(db, { getMeta, nowSec: NOW + 600 });
    expect(r2).toEqual({ markets: 0, settled: 0, pending: 1, unchecked: 0 });
    expect(getMeta).toHaveBeenCalledTimes(1);
    // 1 小时后再查，这次结算了
    const settled = fakeMeta({
      "0xc1": meta({ closed: true, outcomePrices: [0, 1] }),
    });
    const later = NOW + ACCUM_OUTCOME_RULES.recheckSec;
    const r3 = await runAccumOutcomeCycle(db, {
      getMeta: settled,
      nowSec: later,
    });
    expect(r3.settled).toBe(1);
    expect(row(a)).toEqual({
      resolved: 1,
      resolution_price: 0,
      won: 0,
      checked_at: later,
    });
    // 之后就不再查了，换一个说法的市场信息也改不了它
    const flipped = fakeMeta({
      "0xc1": meta({ closed: true, outcomePrices: [1, 0] }),
    });
    const r4 = await runAccumOutcomeCycle(db, {
      getMeta: flipped,
      nowSec: later + 86_400,
    });
    expect(r4.markets).toBe(0);
    expect(flipped).not.toHaveBeenCalled();
    expect(row(a).resolution_price).toBe(0);
  });

  it("每轮最多查 maxMarkets 个市场：从没查过的先查，其余按上次查的时刻轮，每个市场都轮得到", async () => {
    for (let i = 1; i <= 5; i++) {
      insertAccum({ conditionId: `0xc${i}`, wallet: fakeWallet(i) });
    }
    // 同一个市场两条，算一个市场
    insertAccum({ conditionId: "0xc1", wallet: fakeWallet(9) });
    const getMeta = fakeMeta({});
    const asked = () =>
      getMeta.mock.calls.map((c) => [...c[0]].sort().join(","));
    const r1 = await runAccumOutcomeCycle(db, {
      getMeta,
      nowSec: NOW,
      maxMarkets: 2,
    });
    expect(r1).toEqual({ markets: 2, settled: 0, pending: 6, unchecked: 3 });
    await runAccumOutcomeCycle(db, {
      getMeta,
      nowSec: NOW + 600,
      maxMarkets: 2,
    });
    await runAccumOutcomeCycle(db, {
      getMeta,
      nowSec: NOW + 1_200,
      maxMarkets: 2,
    });
    // 记录早的先查（同为没查过时按最早一条的 id），三轮把五个市场都查到
    expect(asked()).toEqual(["0xc1,0xc2", "0xc3,0xc4", "0xc5"]);
    // 五个都到了再查的时候：上次查得最早的那两个市场先轮到
    await runAccumOutcomeCycle(db, {
      getMeta,
      nowSec: NOW + 1_200 + ACCUM_OUTCOME_RULES.recheckSec,
      maxMarkets: 2,
    });
    expect(asked()[3]).toBe("0xc1,0xc2");
  });

  it("getMeta 抛错：什么都不写，下一轮再来", async () => {
    const id = insertAccum();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await runAccumOutcomeCycle(db, {
      getMeta: async () => {
        throw new Error("gamma down");
      },
      nowSec: NOW,
    });
    expect(r).toEqual({ markets: 0, settled: 0, pending: 1, unchecked: 1 });
    expect(row(id).checked_at).toBeNull();
    const again = fakeMeta({
      "0xc1": meta({ closed: true, outcomePrices: [1, 0] }),
    });
    await runAccumOutcomeCycle(db, { getMeta: again, nowSec: NOW + 600 });
    expect(row(id)).toMatchObject({ resolved: 1, won: 1 });
  });

  it("上游回来的键大小写不同也对得上；表空时不问上游", async () => {
    const getMeta = vi.fn(async () => ({}));
    expect(await runAccumOutcomeCycle(db, { getMeta, nowSec: NOW })).toEqual({
      markets: 0,
      settled: 0,
      pending: 0,
      unchecked: 0,
    });
    expect(getMeta).not.toHaveBeenCalled();
    const id = insertAccum({ conditionId: "0xabc" });
    await runAccumOutcomeCycle(db, {
      getMeta: async () => ({
        "0xABC": meta({
          conditionId: "0xABC",
          closed: true,
          outcomePrices: [1, 0],
        }),
      }),
      nowSec: NOW,
    });
    expect(row(id)).toMatchObject({ resolved: 1, resolution_price: 1, won: 1 });
  });
});

describe("accumMetaReader（真的 getMarketMeta，假的上游）", () => {
  const closedYes = (cid: string) =>
    meta({ conditionId: cid, closed: true, outcomePrices: [1, 0] });

  it("上游抛错：getMarketMeta 只降级成「没回来」，这里认出来，这一轮什么都不写，下一轮再来", async () => {
    const id = insertAccum();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = vi.fn(async () => {
      throw new Error("gamma 503");
    });
    const r = await runAccumOutcomeCycle(db, {
      getMeta: accumMetaReader(db, down),
      nowSec: NOW,
    });
    expect(down).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ markets: 0, settled: 0, pending: 1, unchecked: 1 });
    expect(row(id).checked_at).toBeNull();
    // 下一轮上游好了：同一个市场照常查到、结算
    const up = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((c) => [c, closedYes(c)])),
    );
    const r2 = await runAccumOutcomeCycle(db, {
      getMeta: accumMetaReader(db, up),
      nowSec: NOW + 600,
    });
    expect(up).toHaveBeenCalledWith(["0xc1"]);
    expect(r2).toMatchObject({ markets: 1, settled: 1 });
    expect(row(id)).toMatchObject({
      resolved: 1,
      won: 1,
      checked_at: NOW + 600,
    });
  });

  it("上游一个都不回（每一批都失败了）：同样什么都不写", async () => {
    const a = insertAccum({ conditionId: "0xc1" });
    const b = insertAccum({ conditionId: "0xc2", wallet: fakeWallet(2) });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const empty = vi.fn(async () => ({}));
    const r = await runAccumOutcomeCycle(db, {
      getMeta: accumMetaReader(db, empty),
      nowSec: NOW,
    });
    expect(r).toEqual({ markets: 0, settled: 0, pending: 2, unchecked: 2 });
    expect(row(a).checked_at).toBeNull();
    expect(row(b).checked_at).toBeNull();
  });

  it("只回一部分：回来的照常结算，没回来的按开着的记下查的时刻，一小时内不再占名额", async () => {
    const a = insertAccum({ conditionId: "0xc1" });
    const b = insertAccum({ conditionId: "0xc2", wallet: fakeWallet(2) });
    const partial = vi.fn(async (ids: string[]) =>
      Object.fromEntries(
        ids.filter((c) => c === "0xc1").map((c) => [c, closedYes(c)]),
      ),
    );
    const r = await runAccumOutcomeCycle(db, {
      getMeta: accumMetaReader(db, partial),
      nowSec: NOW,
    });
    expect(r).toEqual({ markets: 2, settled: 1, pending: 1, unchecked: 0 });
    expect(row(a)).toMatchObject({ resolved: 1, won: 1 });
    expect(row(b)).toEqual({
      resolved: 0,
      resolution_price: null,
      won: null,
      checked_at: NOW,
    });
    const r2 = await runAccumOutcomeCycle(db, {
      getMeta: accumMetaReader(db, partial),
      nowSec: NOW + 600,
    });
    expect(r2.markets).toBe(0);
    expect(partial).toHaveBeenCalledTimes(1);
  });

  it("全在缓存里：不问上游，照常结算", async () => {
    const id = insertAccum();
    // 大额提醒那一步先把这个市场读进了缓存（已结算的永久缓存）
    await getMarketMeta(db, ["0xc1"], {
      fetcher: async () => ({ "0xc1": closedYes("0xc1") }),
    });
    const never = vi.fn(async () => ({}));
    const r = await runAccumOutcomeCycle(db, {
      getMeta: accumMetaReader(db, never),
      nowSec: NOW,
    });
    expect(never).not.toHaveBeenCalled();
    expect(r).toMatchObject({ markets: 1, settled: 1 });
    expect(row(id)).toMatchObject({ resolved: 1, resolution_price: 1, won: 1 });
  });
});
