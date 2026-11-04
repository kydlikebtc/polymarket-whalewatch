import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { MarketMeta } from "./gamma";
import {
  archiveCoverage,
  buildHoldingsValidationReport,
  contribution,
  entryFromSeries,
  extractEvents,
  feeRateOf,
  loadEvents,
  loadHoldingsValidationReport,
  markFromSeries,
  MIN_MARKETS_FOR_VERDICT,
  readValidationRun,
  runHoldingsValidation,
  START_KEY,
  type HoldingsEvent,
  type PricePoint,
} from "./holdingsValidation";

const H = 3600;
const DAY = 86_400;
const at = (iso: string) => Date.parse(iso) / 1000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

// 存档:11-03 是第一天;11-05 整天没有(引擎停了);11-07 是「今天」,还没过完。
const S1 = at("2026-11-03T23:10:00Z");
const S2 = at("2026-11-04T23:10:00Z");
const S4 = at("2026-11-06T23:10:00Z");
const S5 = at("2026-11-07T09:10:00Z");

const A = cid(1); // 第一天就有 → 不算事件
const B = cid(2); // 正常:开着、有费
const C = cid(3); // 今天才出现 → 明天才算
const D = cid(4); // 取价格史失败
const E = cid(5); // 前一天没有存档;已经结算,价格史早早断了
const F = cid(6); // gamma 第一次查不到
const G = cid(7); // 快照前 6 小时内没有价格点 → 用快照价

function archive(
  db: DB,
  day: string,
  snapshotTs: number,
  conditionId: string,
  over: {
    outcomeIndex?: number;
    wallets?: number;
    curPrice?: number | null;
    firstEntryMax?: number | null;
  } = {},
) {
  db.prepare(
    `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, cur_price, first_entry_min, first_entry_max, hedged, snapshot_ts)
     VALUES (?, ?, ?, 'Yes', ?, ?, 25000, 20000, 50000, ?, ?, ?, 0, ?)`,
  ).run(
    day,
    conditionId,
    over.outcomeIndex ?? 0,
    `Market ${conditionId.slice(-2)}`,
    over.wallets ?? 2,
    over.curPrice === undefined ? 0.5 : over.curPrice,
    snapshotTs - 30 * DAY,
    over.firstEntryMax === undefined ? snapshotTs - 3600 : over.firstEntryMax,
    snapshotTs,
  );
}

function seedArchive(db: DB) {
  archive(db, "2026-11-03", S1, A);
  archive(db, "2026-11-04", S2, A);
  archive(db, "2026-11-04", S2, B, { wallets: 3, curPrice: 0.41 });
  archive(db, "2026-11-04", S2, D);
  archive(db, "2026-11-04", S2, F);
  archive(db, "2026-11-04", S2, G, { curPrice: 0.33 });
  archive(db, "2026-11-06", S4, E, { curPrice: 0.69 });
  archive(db, "2026-11-07", S5, C);
}

const meta = (over: Partial<MarketMeta> = {}): MarketMeta => ({
  conditionId: "0x",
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
  clobTokenIds: ["tok-yes", "tok-no"],
  outcomePrices: [0.5, 0.5],
  gameStartTime: null,
  eventStartTime: null,
  ...over,
});

const fee = (rate: number) => ({
  feesEnabled: true,
  feeSchedule: { exponent: 1, rate, takerOnly: true, rebateRate: null },
});

/** 每 10 分钟一个点,[start, end] 内。 */
function series(
  start: number,
  end: number,
  priceAt: (t: number) => number,
): PricePoint[] {
  const out: PricePoint[] = [];
  for (let t = Math.ceil(start / 600) * 600; t <= end; t += 600) {
    out.push({ t, p: priceAt(t) });
  }
  return out;
}

describe("纯函数:费率、入场、标记、贡献", () => {
  it("费率走 lib/fees 的判据:关着是确知的 0,费率表缺失或指数不是 1 是不知道", () => {
    expect(feeRateOf({ feesEnabled: false, feeSchedule: null })).toBe(0);
    expect(feeRateOf(fee(0.04))).toBeCloseTo(0.04, 12);
    expect(feeRateOf({ feesEnabled: true, feeSchedule: null })).toBeNull();
    expect(
      feeRateOf({
        feesEnabled: true,
        feeSchedule: {
          exponent: 2,
          rate: 0.04,
          takerOnly: true,
          rebateRate: null,
        },
      }),
    ).toBeNull();
  });

  it("入场价:快照那一刻之前最后一个点,往前最多 6 小时,绝不往后看", () => {
    const pts = [
      { t: S2 - 7 * H, p: 0.1 },
      { t: S2 - 2 * H, p: 0.38 },
      { t: S2 - 600, p: 0.4 },
      { t: S2 + 600, p: 0.9 },
    ];
    expect(entryFromSeries(pts, S2)).toBe(0.4);
    expect(entryFromSeries(pts.slice(0, 1), S2)).toBeNull(); // 7 小时前的不算
    expect(entryFromSeries(pts.slice(3), S2)).toBeNull(); // 之后的不算
    expect(entryFromSeries([{ t: S2, p: 1 }], S2)).toBeNull(); // 1 买不了
  });

  it("标记:标记前最后一个点;价格史早断了且已结算 → 结算价;没结算就用最后一个价", () => {
    const mark = S2 + DAY;
    const live = series(S2 - H, mark + H, (t) =>
      t < mark - 1800 ? 0.4 : 0.45,
    );
    expect(markFromSeries(live, mark, null)).toBe(0.45);
    // 一直在交易到标记之后:即使后来结算了,也用标记那一刻的价
    expect(markFromSeries(live, mark, 1)).toBe(0.45);
    const stopped = series(S2 - H, S2 + 12 * H, () => 0.7);
    expect(markFromSeries(stopped, mark, 1)).toBe(1);
    expect(markFromSeries(stopped, mark, null)).toBe(0.7);
    expect(markFromSeries([], mark, null)).toBeNull();
    expect(markFromSeries([], mark, 0)).toBe(0);
  });

  it("贡献:买入都扣费;按标记卖出再扣一笔,持有到结算不扣", () => {
    // 0.5 买、0.6 卖、费率 0.04:0.1 − 0.04×0.25 − 0.04×0.24
    expect(contribution(0.5, 0.6, 0.04, true)).toBeCloseTo(0.0804, 12);
    expect(contribution(0.5, 1, 0.04, false)).toBeCloseTo(0.49, 12);
    expect(contribution(0.5, 0, 0, false)).toBe(-0.5);
  });
});

describe("事件提取", () => {
  it("只看过完的日子;第一天就有的边不算;前一天没有存档的照算并标出", () => {
    const db = openDb(":memory:");
    seedArchive(db);
    expect(extractEvents(db, S5 + H)).toEqual([5, 1]);
    const byCid = new Map(loadEvents(db).map((e) => [e.conditionId, e]));
    expect([...byCid.keys()].sort()).toEqual([A, B, D, E, F, G].sort());
    expect(byCid.get(A)).toMatchObject({ censored: true, day: "2026-11-03" });
    expect(byCid.get(B)).toMatchObject({
      censored: false,
      gapBefore: false,
      day: "2026-11-04",
      snapshotTs: S2,
      wallets: 3,
      snapshotPrice: 0.41,
      entrySource: null,
    });
    expect(byCid.get(E)).toMatchObject({ gapBefore: true, day: "2026-11-06" });
    expect(
      db.prepare("SELECT value FROM config WHERE key = ?").get(START_KEY),
    ).toEqual({ value: "2026-11-03" });

    // 再跑一次什么都不加;过了 11-07,C 才算进来
    expect(extractEvents(db, S5 + 2 * H)).toEqual([0, 0]);
    expect(extractEvents(db, at("2026-11-08T00:30:00Z"))).toEqual([1, 0]);
    expect(loadEvents(db).find((e) => e.conditionId === C)?.day).toBe(
      "2026-11-07",
    );
  });

  it("存档滚动删旧以后,老边不会重新「第一次出现」,起始日也不变", () => {
    const db = openDb(":memory:");
    seedArchive(db);
    extractEvents(db, S5 + H);
    db.prepare(
      "DELETE FROM smart_positions_daily WHERE day = '2026-11-03'",
    ).run();
    // A 现在最早的一天是 11-04,但它已经在表里(不算事件),不再重判
    archive(db, "2026-11-08", at("2026-11-08T23:10:00Z"), A);
    expect(extractEvents(db, at("2026-11-09T01:00:00Z"))).toEqual([1, 0]); // 只有 C
    expect(loadEvents(db).find((e) => e.conditionId === A)?.censored).toBe(
      true,
    );
    expect(
      db.prepare("SELECT value FROM config WHERE key = ?").get(START_KEY),
    ).toEqual({ value: "2026-11-03" });
  });

  it("存档还是空的:什么都不做,也不记起始日", () => {
    const db = openDb(":memory:");
    expect(extractEvents(db, S5)).toEqual([0, 0]);
    expect(
      db.prepare("SELECT value FROM config WHERE key = ?").get(START_KEY),
    ).toBeUndefined();
  });
});

describe("补数:gamma 与价格史", () => {
  it("一轮里查 token / 费率 / 结算,取到期的价格史;失败、查不到的隔 6 小时再试;入场价只写一次", async () => {
    const db = openDb(":memory:");
    seedArchive(db);
    let early = 0.4; // 快照前的价;第二次取故意换掉,入场价不能跟着变
    let dFails = true;
    let fFound = false;
    const calls: string[] = [];
    const metas = () => ({
      [B]: meta({ ...fee(0.04), clobTokenIds: ["tok-b", "tok-b-no"] }),
      [D]: meta({ clobTokenIds: ["tok-d", "tok-d-no"] }),
      [G]: meta({ clobTokenIds: ["tok-g", "tok-g-no"] }),
      [E]: meta({
        closed: true,
        outcomePrices: [1, 0],
        clobTokenIds: ["tok-e", "tok-e-no"],
      }),
      ...(fFound ? { [F]: meta({ clobTokenIds: ["tok-f", "tok-f-no"] }) } : {}),
    });
    const deps = (nowSec: number) => ({
      nowSec,
      getMeta: async (cids: string[]) => {
        const all = metas() as Record<string, MarketMeta>;
        return Object.fromEntries(
          cids.filter((c) => all[c]).map((c) => [c, all[c]]),
        );
      },
      fetchSeries: async (token: string, start: number, end: number) => {
        calls.push(token);
        if (token === "tok-d" && dFails)
          throw new Error("fetchPriceSeries 500");
        if (token === "tok-e")
          return series(start, Math.min(end, S4 + 12 * H), () => 0.7);
        if (token === "tok-g") return series(S2 + H, end, () => 0.35);
        return series(start, end, (t) =>
          t < S2 + DAY - 1800
            ? t <= S2
              ? early
              : 0.42
            : t < S2 + 3 * DAY - 1800
              ? 0.45
              : t < S2 + 7 * DAY - 1800
                ? 0.5
                : 0.6,
        );
      },
    });

    const now1 = S2 + 3 * DAY + H;
    const r1 = await runHoldingsValidation(db, deps(now1));
    // now1 已经过了 11-07,C 也算进来了(gamma 一直查不到它)
    expect(r1).toMatchObject({
      newEvents: 6,
      newCensored: 1,
      metaAsked: 6,
      metaFound: 4,
      newlyResolved: 1,
      seriesFetched: 3,
      seriesFailed: 1,
      seriesBacklog: 1, // D 到期没取到
    });
    expect(r1.firstError).toContain("500");
    expect(calls.sort()).toEqual(["tok-b", "tok-d", "tok-e", "tok-g"]);
    let ev = new Map(loadEvents(db).map((e) => [e.conditionId, e]));
    expect(ev.get(B)).toMatchObject({
      tokenId: "tok-b",
      feeRate: expect.closeTo(0.04, 12),
      entryPrice: 0.4,
      entrySource: "clob",
      price1d: 0.45,
      price3d: 0.5,
      price7d: null,
      seriesAt: now1,
    });
    expect(ev.get(G)).toMatchObject({
      entryPrice: 0.33,
      entrySource: "snapshot",
    });
    // E:结算了,价格史在入场后 12 小时就断了 → 1 天标记用结算价;3 天还没到
    expect(ev.get(E)).toMatchObject({
      resolved: true,
      resolutionPrice: 1,
      entryPrice: 0.7,
      price1d: 1,
      price3d: null,
      feeRate: 0,
    });
    expect(ev.get(D)).toMatchObject({ entrySource: null, tokenId: "tok-d" });
    expect(ev.get(F)).toMatchObject({ metaFound: false, tokenId: null });
    expect(readValidationRun(db)).toMatchObject({
      startedAt: now1,
      seriesFetched: 3,
    });

    // 一小时后:失败的、查不到的都还在 6 小时冷却里,什么都不做
    calls.length = 0;
    dFails = false;
    fFound = true;
    const r2 = await runHoldingsValidation(db, deps(now1 + H));
    expect(r2).toMatchObject({
      metaAsked: 0,
      seriesFetched: 0,
      seriesFailed: 0,
    });
    expect(calls).toEqual([]);

    // 7 天以后:F 查到了,D 取到了,三档一次补齐;B 补 7 天,入场价不变
    early = 0.3;
    const now2 = S2 + 7 * DAY + H;
    const r3 = await runHoldingsValidation(db, deps(now2));
    expect(r3).toMatchObject({ metaAsked: 5, metaFound: 4, seriesFailed: 0 });
    expect(calls.sort()).toEqual(["tok-b", "tok-d", "tok-e", "tok-f", "tok-g"]);
    ev = new Map(loadEvents(db).map((e) => [e.conditionId, e]));
    expect(ev.get(B)).toMatchObject({ entryPrice: 0.4, price7d: 0.6 });
    expect(ev.get(D)).toMatchObject({
      entryPrice: 0.3,
      price1d: 0.45,
      price3d: 0.5,
      price7d: 0.6,
    });
    expect(ev.get(F)).toMatchObject({ metaFound: true, entrySource: "clob" });
    expect(ev.get(E)).toMatchObject({ price3d: 1, price7d: null });
    expect(r3.seriesBacklog).toBe(0);
  });

  it("每轮的上限:积压的按最早到期的先取", async () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 5; i++) {
      archive(db, "2026-11-03", S1, cid(100 + i));
      archive(db, "2026-11-04", S2 + i * 60, cid(200 + i));
    }
    const fetched: string[] = [];
    const r = await runHoldingsValidation(db, {
      nowSec: S2 + 2 * DAY,
      maxSeries: 2,
      getMeta: async (cids) =>
        Object.fromEntries(
          cids.map((c) => [
            c,
            meta({ clobTokenIds: [`tok-${c.slice(-3)}`, "x"] }),
          ]),
        ),
      fetchSeries: async (token, start, end) => {
        fetched.push(token);
        return series(start, end, () => 0.5);
      },
    });
    expect(r).toMatchObject({
      newEvents: 5,
      seriesFetched: 2,
      seriesBacklog: 3,
    });
    expect(fetched.sort()).toEqual(["tok-0c8", "tok-0c9"]);
  });
});

// ---------------------------------------------------------------------------
// 报告

const ev = (n: number, over: Partial<HoldingsEvent> = {}): HoldingsEvent => ({
  conditionId: cid(n),
  outcomeIndex: 0,
  day: "2026-11-04",
  snapshotTs: S2,
  censored: false,
  gapBefore: false,
  title: `Market ${n}`,
  outcome: "Yes",
  wallets: 2,
  valueUsd: 20_000,
  snapshotPrice: 0.5,
  firstEntryMax: S2 - H,
  metaFound: true,
  tokenId: `tok-${n}`,
  feeRate: 0,
  entryPrice: 0.5,
  entrySource: "clob",
  price1d: 0.5,
  price3d: 0.5,
  price7d: 0.5,
  seriesAt: S2 + 8 * DAY,
  resolved: true,
  resolutionPrice: 1,
  ...over,
});

const report = (events: HoldingsEvent[]) =>
  buildHoldingsValidationReport({
    events,
    archiveDays: ["2026-11-03", "2026-11-04"],
    startDay: "2026-11-03",
    run: null,
    nowSec: S2 + 9 * DAY,
  });

describe("报告", () => {
  it("判定只看持有到结算的 95% 区间:整个在 0 以上 → above", () => {
    const events = Array.from({ length: 40 }, (_, i) =>
      ev(i, { resolutionPrice: i < 30 ? 1 : 0 }),
    );
    const r = report(events);
    expect(r.primary).toMatchObject({
      key: "settle",
      primary: true,
      n: 40,
      markets: 40,
      verdict: "above",
    });
    expect(r.primary.point).toBeCloseTo(0.25, 12);
    expect(r.primary.lo!).toBeGreaterThan(0);
    expect(r.rules.zPrimary).toBeCloseTo(1.96, 2);
    // 佐证档按三档做 Bonferroni:z 比 1.96 大
    expect(r.rules.zSupport).toBeCloseTo(2.39, 1);
    expect(r.horizons.map((h) => [h.key, h.primary])).toEqual([
      ["1d", false],
      ["3d", false],
      ["7d", false],
      ["settle", true],
    ]);
  });

  it("区间含 0 → includes;市场不到 30 个 → insufficient;同一市场的两边算一个市场", () => {
    const close = Array.from({ length: 40 }, (_, i) =>
      ev(i, { resolutionPrice: i < 21 ? 1 : 0 }),
    );
    expect(report(close).primary.verdict).toBe("includes");
    const few = Array.from({ length: MIN_MARKETS_FOR_VERDICT - 1 }, (_, i) =>
      ev(i),
    );
    expect(report(few).primary.verdict).toBe("insufficient");
    const twoSides = [
      ev(1),
      ev(1, { outcomeIndex: 1, resolutionPrice: 0 }),
      ev(2),
    ];
    expect(report(twoSides).primary).toMatchObject({ n: 3, markets: 2 });
  });

  it("费率不知道的不进统计、单独计数;1/3/7 天按卖出再扣一笔费", () => {
    const r = report([
      ev(1, { feeRate: 0.04, price7d: 0.6 }),
      ev(2, { feeRate: null }),
      ev(3, { resolved: false, resolutionPrice: null }),
      ev(4, { entrySource: "none", entryPrice: null }),
      ev(5, { seriesAt: S2 + 2 * DAY, price3d: null, price7d: null }),
      ev(6, { price7d: null }), // 到时间了,没有价格
    ]);
    const d7 = r.horizons.find((h) => h.key === "7d")!;
    expect(d7).toMatchObject({ n: 2, waiting: 1, noPrice: 1, feeUnknown: 1 });
    expect(d7.point).toBeCloseTo((0.0804 + 0) / 2, 12);
    expect(d7.rawPoint).toBeCloseTo(0.05, 12);
    expect(r.primary).toMatchObject({ n: 3, waiting: 1, feeUnknown: 1 });
    expect(r.counts).toMatchObject({
      sides: 6,
      events: 6,
      entryClob: 5,
      entryNone: 1,
      feeKnown: 1,
      feeUnknown: 1,
      feeOff: 4,
      resolved: 5,
    });
  });

  it("不算事件的边只计数;分组只描述;最近的事件带持有到结算的贡献", () => {
    const r = report([
      ev(1, { censored: true }),
      ev(2, { wallets: 4, entryPrice: 0.9, firstEntryMax: S2 - 10 * DAY }),
      ev(3, { firstEntryMax: null, snapshotTs: S2 + H }),
    ]);
    expect(r.counts).toMatchObject({ sides: 3, censored: 1, events: 2 });
    const wallets = r.breakdowns.find((b) => b.key === "wallets")!;
    expect(wallets.rows.map((g) => [g.key, g.settle.n])).toEqual([
      ["2", 1],
      ["3", 0],
      ["4+", 1],
    ]);
    const formation = r.breakdowns.find((b) => b.key === "formation")!;
    expect(formation.rows.map((g) => [g.key, g.settle.n])).toEqual([
      ["fresh", 0],
      ["old", 1],
      ["unknown", 1],
    ]);
    const price = r.breakdowns.find((b) => b.key === "price")!;
    expect(price.rows.map((g) => g.settle.n)).toEqual([0, 0, 1, 1]);
    expect(r.recent.map((e) => e.conditionId)).toEqual([cid(3), cid(2)]);
    expect(r.recent[1].settleContrib).toBeCloseTo(0.1, 12);
  });

  it("存档覆盖:列出起止之间整天没有存档的日子", () => {
    expect(archiveCoverage(["2026-11-06", "2026-11-03", "2026-11-04"])).toEqual(
      {
        firstDay: "2026-11-03",
        lastDay: "2026-11-06",
        days: 3,
        missingDays: ["2026-11-05"],
        missingCount: 1,
      },
    );
    expect(archiveCoverage([])).toMatchObject({ firstDay: null, days: 0 });
  });

  it("从库里读:空库给一份空报告,判定是 insufficient", () => {
    const db = openDb(":memory:");
    const r = loadHoldingsValidationReport(db, S2);
    expect(r).toMatchObject({
      startDay: null,
      run: null,
      counts: { sides: 0, events: 0 },
      primary: { n: 0, point: null, verdict: "insufficient" },
    });
    expect(r.declarations.length).toBeGreaterThan(3);
  });
});
