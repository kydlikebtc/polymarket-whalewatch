import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import type { getEventCategories } from "./gamma";
import {
  resetGammaFallbackLog,
  type GammaFetcher,
  type GammaRow,
} from "./gammaClient";
import {
  fillSweepCategories,
  isShortWindow,
  LATEST_KEEP_SEC,
  parseSnapshotRow,
  resetSeriesCategoryCache,
  runMarketSweep,
  SWEEP_STEP_SEC,
  sweepLogLine,
  sweepSlot,
  toDollars,
  toPriceInt,
  umaStatusOf,
} from "./marketSnapshot";

// 2026-11-10 03:00:00 UTC,正好在 5 分钟格上。
const T0 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;

const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

/** 一行 gamma 市场(2026-11-10 探到的形状);over 里给 undefined 就是上游没带这个键。 */
function gammaRow(n: number, over: Record<string, unknown> = {}): GammaRow {
  const row: GammaRow = {
    id: String(1000 + n),
    conditionId: cid(n),
    slug: `market-${n}`,
    question: `Market ${n}?`,
    outcomes: '["Yes", "No"]',
    outcomePrices: '["0.62", "0.38"]',
    lastTradePrice: 0.61,
    bestBid: 0.61,
    bestAsk: 0.63,
    spread: 0.02,
    oneHourPriceChange: 0.01,
    oneDayPriceChange: -0.05,
    oneWeekPriceChange: 0.2,
    volume24hr: 150000.4,
    volume1wk: 900000,
    volume1mo: 2500000,
    volumeNum: 5000000.6,
    volume: "5000000.6",
    liquidityNum: 80000.5,
    liquidity: "80000.5",
    endDate: "2026-11-20T00:00:00Z",
    active: true,
    closed: false,
    acceptingOrders: true,
    negRisk: false,
    feesEnabled: true,
    feeType: "politics_fees",
    feeSchedule: { exponent: 1, rate: 0.05, takerOnly: true, rebateRate: 0.2 },
    umaResolutionStatuses: "[]",
    clobTokenIds: `["${7000 + n}1", "${7000 + n}2"]`,
    events: [
      {
        id: `e${n}`,
        slug: `event-${n}`,
        title: `Event ${n}`,
        openInterest: 1200000.7,
        volume24hr: 300000,
        liquidity: 160000,
        negRisk: false,
      },
    ],
    ...over,
  };
  for (const k of Object.keys(row)) {
    if (row[k] === undefined) delete row[k];
  }
  return row;
}

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
const fail = (code: number) =>
  ({ ok: false, status: code, json: async () => ({}) }) as unknown as Response;

/**
 * 假的 /markets/keyset:pages[i] 是第 i 页;是数字就答这个状态码。最后一页不给游标,
 * 除非 endless(列表比我们要读的长)。
 */
function fakeList(pages: (GammaRow[] | number)[], endless = true) {
  const urls: string[] = [];
  const fetcher = vi.fn(async (raw: string) => {
    urls.push(raw);
    const cursor = new URL(raw).searchParams.get("after_cursor");
    const i = cursor == null ? 0 : Number(cursor.slice(1));
    const page = pages[i];
    if (page === undefined) throw new Error(`unexpected page ${i}`);
    if (typeof page === "number") return fail(page);
    return ok({
      markets: page,
      next_cursor: endless || i < pages.length - 1 ? `c${i + 1}` : null,
    });
  });
  return { fetcher: fetcher as unknown as GammaFetcher, urls, mock: fetcher };
}

const noPause = async () => {};

function sweep(
  db: DB,
  list: ReturnType<typeof fakeList>,
  nowSec: number,
  over: Parameters<typeof runMarketSweep>[1] = {},
) {
  return runMarketSweep(db, {
    nowSec: () => nowSec,
    nowMs: () => nowSec * 1000,
    fetcher: list.fetcher,
    pause: noPause,
    maxPages: 3,
    ...over,
  });
}

const all = <T>(db: DB, sql: string, ...args: unknown[]): T[] =>
  db.prepare(sql).all(...args) as T[];
const one = <T>(db: DB, sql: string, ...args: unknown[]): T =>
  db.prepare(sql).get(...args) as T;

beforeEach(() => {
  resetGammaFallbackLog();
  resetSeriesCategoryCache();
});

describe("parseSnapshotRow", () => {
  it("一行完整的市场:数字、字符串化的数组、嵌套的事件都读出来", () => {
    expect(parseSnapshotRow(gammaRow(1))).toEqual({
      conditionId: cid(1),
      slug: "market-1",
      title: "Market 1?",
      eventSlug: "event-1",
      eventTitle: "Event 1",
      seriesSlug: null,
      outcome0: "Yes",
      outcome1: "No",
      price: 0.62,
      price1: 0.38,
      lastTrade: 0.61,
      bid: 0.61,
      ask: 0.63,
      spread: 0.02,
      ch1h: 0.01,
      ch24h: -0.05,
      ch7d: 0.2,
      vol24: 150000.4,
      vol1w: 900000,
      vol1m: 2500000,
      volTotal: 5000000.6,
      liq: 80000.5,
      eventOi: 1200000.7,
      eventVol24: 300000,
      eventLiq: 160000,
      endTs: Date.UTC(2026, 10, 20) / 1000,
      startTs: null,
      negRisk: false,
      accepting: true,
      shortWindow: false,
      feesEnabled: true,
      feeRate: 0.05,
      feeExponent: 1,
      feeType: "politics_fees",
      umaStatus: "",
      token0: "70011",
      token1: "70012",
      holdingRewards: null,
      gammaId: 1001,
    });
  });

  it("gamma 自己的 id:数字或数字串都认,别的是 null", () => {
    const id = (v: unknown) =>
      parseSnapshotRow(gammaRow(1, { id: v }))!.gammaId;
    expect(id("7668809")).toBe(7668809);
    expect(id(" 42 ")).toBe(42);
    expect(id(512)).toBe(512);
    expect(id("0")).toBeNull();
    expect(id("12a")).toBeNull();
    expect(id(-3)).toBeNull();
    expect(id(1.5)).toBeNull();
    expect(id(undefined)).toBeNull();
  });

  it("两个结果的 token id:字符串化的数组、真数组都读;不是两个、不是数字串的不认", () => {
    const tokens = (clobTokenIds: unknown) => {
      const r = parseSnapshotRow(gammaRow(4, { clobTokenIds }))!;
      return [r.token0, r.token1];
    };
    expect(tokens(["111", "222"])).toEqual(["111", "222"]);
    expect(tokens('["111", "0x22"]')).toEqual(["111", null]);
    expect(tokens('["111", "222", "333"]')).toEqual([null, null]);
    expect(tokens(undefined)).toEqual([null, null]);
    expect(tokens("not json")).toEqual([null, null]);
  });

  it("上游没带的键是 null,不是 0(涨跌字段、买一都见过缺的)", () => {
    const r = parseSnapshotRow(
      gammaRow(2, {
        oneHourPriceChange: undefined,
        oneWeekPriceChange: undefined,
        bestBid: undefined,
        liquidityNum: undefined,
        liquidity: undefined,
        feeSchedule: undefined,
        umaResolutionStatuses: undefined,
        events: undefined,
      }),
    )!;
    expect(r.ch1h).toBeNull();
    expect(r.ch24h).toBe(-0.05);
    expect(r.ch7d).toBeNull();
    expect(r.bid).toBeNull();
    expect(r.liq).toBeNull();
    expect(r.feeRate).toBeNull();
    expect(r.feesEnabled).toBe(true);
    expect(r.umaStatus).toBeNull();
    expect(r.eventSlug).toBeNull();
    expect(r.eventOi).toBeNull();
  });

  it("持仓奖励:只认布尔值,别的写法和没有都是 null", () => {
    const of = (v: unknown) =>
      parseSnapshotRow(gammaRow(1, { holdingRewardsEnabled: v }))!
        .holdingRewards;
    expect(of(true)).toBe(true);
    expect(of(false)).toBe(false);
    expect(of(undefined)).toBeNull();
    expect(of("true")).toBeNull();
  });

  it("价格取 outcomePrices 的第一个;没有就退到最近成交价;出了 0–1 不认", () => {
    expect(
      parseSnapshotRow(gammaRow(3, { outcomePrices: undefined }))!.price,
    ).toBe(0.61);
    expect(
      parseSnapshotRow(
        gammaRow(3, { outcomePrices: '["1.4", "0.38"]', lastTradePrice: 7 }),
      )!.price,
    ).toBeNull();
    expect(
      parseSnapshotRow(gammaRow(3, { outcomePrices: ["0.9995", "0.0005"] }))!
        .price,
    ).toBe(0.9995);
  });

  it("累计成交、流动性只有字符串那一份时也读", () => {
    const r = parseSnapshotRow(
      gammaRow(4, { volumeNum: undefined, liquidityNum: undefined }),
    )!;
    expect(r.volTotal).toBe(5000000.6);
    expect(r.liq).toBe(80000.5);
  });

  it("conditionId 统一成小写;没有或不合法的行不要", () => {
    expect(
      parseSnapshotRow(gammaRow(5, { conditionId: cid(255).toUpperCase() }))!
        .conditionId,
    ).toBe(cid(255).replace(/^0X/, "0x"));
    expect(parseSnapshotRow(gammaRow(5, { conditionId: "0x12" }))).toBeNull();
    expect(
      parseSnapshotRow(gammaRow(5, { conditionId: undefined })),
    ).toBeNull();
  });

  it("比赛盘:开赛时刻取 gameStartTime(带空格和 +00 的那种格式)", () => {
    const r = parseSnapshotRow(
      gammaRow(6, {
        gameStartTime: "2026-11-10 23:30:00+00",
        endDate: "2026-11-10T23:30:00Z",
        eventStartTime: "2026-11-10T23:30:00Z",
        feeType: "sports_fees_v3",
      }),
    )!;
    expect(r.startTs).toBe(Date.UTC(2026, 10, 10, 23, 30) / 1000);
    expect(r.shortWindow).toBe(false);
  });
});

describe("umaStatusOf", () => {
  it("单数字段优先;没有就取数组最后一项;空数组是还没人提交", () => {
    expect(
      umaStatusOf({
        umaResolutionStatus: "disputed",
        umaResolutionStatuses: '["proposed"]',
      }),
    ).toBe("disputed");
    expect(
      umaStatusOf({ umaResolutionStatuses: '["proposed", "disputed"]' }),
    ).toBe("disputed");
    expect(umaStatusOf({ umaResolutionStatuses: ["proposed"] })).toBe(
      "proposed",
    );
    expect(umaStatusOf({ umaResolutionStatuses: "[]" })).toBe("");
  });

  it("看不出来的一律 null", () => {
    expect(umaStatusOf({})).toBeNull();
    expect(umaStatusOf({ umaResolutionStatuses: "not json" })).toBeNull();
    expect(umaStatusOf({ umaResolutionStatuses: "[1, 2]" })).toBeNull();
    expect(umaStatusOf({ umaResolutionStatuses: '{"a":1}' })).toBeNull();
  });
});

describe("isShortWindow", () => {
  const base = {
    slug: "will-x-happen",
    eventSlug: "x-event",
    hasGameStart: false,
    eventStartTs: null as number | null,
    endTs: (T0 + 86_400) as number | null,
  };
  it("5 分钟、15 分钟涨跌盘按 slug 认(市场或事件的 slug 都行)", () => {
    expect(isShortWindow({ ...base, slug: "btc-updown-5m-1794279300" })).toBe(
      true,
    );
    expect(
      isShortWindow({ ...base, eventSlug: "eth-updown-15m-1794279600" }),
    ).toBe(true);
  });

  it("整点盘:带 eventStartTime、没有 gameStartTime、窗口不超过 2 小时", () => {
    expect(isShortWindow({ ...base, eventStartTs: T0, endTs: T0 + 3600 })).toBe(
      true,
    );
    expect(
      isShortWindow({ ...base, eventStartTs: T0, endTs: T0 + 2 * 3600 }),
    ).toBe(true);
    expect(
      isShortWindow({ ...base, eventStartTs: T0, endTs: T0 + 2 * 3600 + 1 }),
    ).toBe(false);
  });

  it("比赛盘(有 gameStartTime,或截止时刻就是开始时刻)不算", () => {
    expect(
      isShortWindow({
        ...base,
        hasGameStart: true,
        eventStartTs: T0,
        endTs: T0 + 3600,
      }),
    ).toBe(false);
    expect(isShortWindow({ ...base, eventStartTs: T0, endTs: T0 })).toBe(false);
    expect(isShortWindow({ ...base, eventStartTs: T0, endTs: null })).toBe(
      false,
    );
    expect(isShortWindow(base)).toBe(false);
  });
});

describe("紧凑编码", () => {
  it("价格 → 万分之一的整数,金额 → 整美元,null 原样", () => {
    expect(toPriceInt(0.62)).toBe(6200);
    expect(toPriceInt(0.9995)).toBe(9995);
    expect(toPriceInt(0.00004)).toBe(0);
    expect(toPriceInt(null)).toBeNull();
    expect(toDollars(80000.5)).toBe(80001);
    expect(toDollars(null)).toBeNull();
  });

  it("格子对齐到 5 分钟", () => {
    expect(sweepSlot(T0 + 299)).toBe(T0);
    expect(sweepSlot(T0 + 300)).toBe(T0 + SWEEP_STEP_SEC);
  });
});

describe("runMarketSweep", () => {
  it("读三页、存一轮:字典、5 分钟读数、总表、这一轮的流水", async () => {
    const db = openDb(":memory:");
    const list = fakeList([
      [gammaRow(1), gammaRow(2, { outcomePrices: '["0.9995", "0.0005"]' })],
      [
        gammaRow(3, {
          slug: "btc-updown-5m-1794279300",
          events: [
            {
              slug: "btc-updown-5m-1794279300",
              title: "BTC up or down",
              seriesSlug: "btc-up-or-down-5m",
              openInterest: 5000,
            },
          ],
        }),
        // 两页之间成交额在变,同一个市场又出现一次:只留前面那次。
        gammaRow(1, { question: "duplicate" }),
        // 已经关闭的、没有 conditionId 的:丢。
        gammaRow(8, { closed: true }),
        gammaRow(9, { conditionId: undefined }),
      ],
      [
        gammaRow(4, {
          spread: undefined,
          liquidityNum: undefined,
          liquidity: undefined,
        }),
      ],
    ]);
    const r = await sweep(db, list, T0 + 25);
    expect(r).toMatchObject({
      slot: T0,
      skipped: false,
      pages: 3,
      listed: 4,
      stored: 3,
      shortWindow: 1,
      unreadable: 2,
      newMarkets: 3,
      complete: true,
      error: null,
    });
    // 请求:按 24h 成交从大到小、每页 100 个,不带 closed(默认只回开着的)。
    const first = new URL(list.urls[0]);
    expect(first.pathname).toBe("/markets/keyset");
    expect(Object.fromEntries(first.searchParams)).toEqual({
      order: "volume24hr",
      ascending: "false",
      limit: "100",
    });
    expect(list.urls).toHaveLength(3);

    expect(
      all(
        db,
        "SELECT id, condition_id, slug, title, event_slug, outcome0, outcome1, end_ts, first_seen FROM series_market ORDER BY id",
      ),
    ).toEqual([
      {
        id: 1,
        condition_id: cid(1),
        slug: "market-1",
        title: "Market 1?",
        event_slug: "event-1",
        outcome0: "Yes",
        outcome1: "No",
        end_ts: Date.UTC(2026, 10, 20) / 1000,
        first_seen: T0 + 25,
      },
      expect.objectContaining({ id: 2, condition_id: cid(2) }),
      expect.objectContaining({ id: 3, condition_id: cid(4) }),
    ]);
    expect(
      all(db, "SELECT * FROM series_market_5m ORDER BY market_id"),
    ).toEqual([
      {
        ts: T0,
        market_id: 1,
        price: 6200,
        spread: 200,
        liq: 80001,
        vol: 5000001,
      },
      {
        ts: T0,
        market_id: 2,
        price: 9995,
        spread: 200,
        liq: 80001,
        vol: 5000001,
      },
      {
        ts: T0,
        market_id: 3,
        price: 6200,
        spread: null,
        liq: null,
        vol: 5000001,
      },
    ]);
    expect(
      all(
        db,
        "SELECT condition_id, market_id, rank, seen_at, short_window, price, vol24, event_oi, series_slug FROM market_latest ORDER BY rank",
      ),
    ).toEqual([
      {
        condition_id: cid(1),
        market_id: 1,
        rank: 1,
        seen_at: T0 + 25,
        short_window: 0,
        price: 0.62,
        vol24: 150000.4,
        event_oi: 1200000.7,
        series_slug: null,
      },
      {
        condition_id: cid(2),
        market_id: 2,
        rank: 2,
        seen_at: T0 + 25,
        short_window: 0,
        price: 0.9995,
        vol24: 150000.4,
        event_oi: 1200000.7,
        series_slug: null,
      },
      // 短周期盘:进总表,没有字典 id,也没有历史行。
      {
        condition_id: cid(3),
        market_id: null,
        rank: 3,
        seen_at: T0 + 25,
        short_window: 1,
        price: 0.62,
        vol24: 150000.4,
        event_oi: 5000,
        series_slug: "btc-up-or-down-5m",
      },
      {
        condition_id: cid(4),
        market_id: 3,
        rank: 4,
        seen_at: T0 + 25,
        short_window: 0,
        price: 0.62,
        vol24: 150000.4,
        event_oi: 1200000.7,
        series_slug: null,
      },
    ]);
    expect(
      one(db, "SELECT title FROM market_latest WHERE condition_id = ?", cid(1)),
    ).toEqual({ title: "Market 1?" });
    expect(
      all(
        db,
        "SELECT ts, started_at, pages, listed, stored, complete, error FROM series_sweep",
      ),
    ).toEqual([
      {
        ts: T0,
        started_at: T0 + 25,
        pages: 3,
        listed: 4,
        stored: 3,
        complete: 1,
        error: null,
      },
    ]);
    db.close();
  });

  it("同一个格子已经有完整的一轮:不再问上游", async () => {
    const db = openDb(":memory:");
    const list = fakeList([[gammaRow(1)], [gammaRow(2)], [gammaRow(3)]]);
    await sweep(db, list, T0 + 25);
    const again = await sweep(db, list, T0 + 200);
    expect(again).toMatchObject({ skipped: true, complete: true, pages: 0 });
    expect(list.urls).toHaveLength(3);
    db.close();
  });

  it("下一轮:字典 id 沿用,名字变了才更新,总表按主键覆盖", async () => {
    const db = openDb(":memory:");
    await sweep(db, fakeList([[gammaRow(1), gammaRow(2)]], false), T0 + 25);
    const second = fakeList(
      [
        [
          gammaRow(2, { volumeNum: 5200000, outcomePrices: '["0.7", "0.3"]' }),
          gammaRow(1, { question: "Market 1 (renamed)?" }),
          gammaRow(5),
        ],
      ],
      false,
    );
    const r = await sweep(db, second, T0 + 325);
    expect(r).toMatchObject({ slot: T0 + 300, complete: true, newMarkets: 1 });
    expect(
      all(
        db,
        "SELECT id, condition_id, title, first_seen, updated_at FROM series_market ORDER BY id",
      ),
    ).toEqual([
      {
        id: 1,
        condition_id: cid(1),
        title: "Market 1 (renamed)?",
        first_seen: T0 + 25,
        updated_at: T0 + 325,
      },
      {
        id: 2,
        condition_id: cid(2),
        title: "Market 2?",
        first_seen: T0 + 25,
        updated_at: T0 + 25,
      },
      {
        id: 3,
        condition_id: cid(5),
        title: "Market 5?",
        first_seen: T0 + 325,
        updated_at: T0 + 325,
      },
    ]);
    expect(
      all(
        db,
        "SELECT ts, market_id, price, vol FROM series_market_5m ORDER BY ts, market_id",
      ),
    ).toEqual([
      { ts: T0, market_id: 1, price: 6200, vol: 5000001 },
      { ts: T0, market_id: 2, price: 6200, vol: 5000001 },
      { ts: T0 + 300, market_id: 1, price: 6200, vol: 5000001 },
      { ts: T0 + 300, market_id: 2, price: 7000, vol: 5200000 },
      { ts: T0 + 300, market_id: 3, price: 6200, vol: 5000001 },
    ]);
    expect(
      all(
        db,
        "SELECT condition_id, rank, price, seen_at FROM market_latest ORDER BY rank",
      ),
    ).toEqual([
      { condition_id: cid(2), rank: 1, price: 0.7, seen_at: T0 + 325 },
      { condition_id: cid(1), rank: 2, price: 0.62, seen_at: T0 + 325 },
      { condition_id: cid(5), rank: 3, price: 0.62, seen_at: T0 + 325 },
    ]);
    db.close();
  });

  it("翻到一半上游出错:读到的那几页照样存,这一轮记成不完整;重跑会补齐", async () => {
    const db = openDb(":memory:");
    const broken = fakeList([[gammaRow(1), gammaRow(2)], 500]);
    const r = await sweep(db, broken, T0 + 25);
    expect(r).toMatchObject({
      pages: 1,
      listed: 2,
      stored: 2,
      complete: false,
    });
    expect(r.error).toContain("HTTP 500");
    expect(
      one(db, "SELECT complete, error FROM series_sweep WHERE ts = ?", T0),
    ).toMatchObject({ complete: 0 });
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM series_market_5m").n,
    ).toBe(2);
    expect(sweepLogLine(r)).toMatch(
      /^\[snapshot\] 03:00 INCOMPLETE \(.*HTTP 500.*\): 2 markets in 1 page/,
    );

    // 同一格里重跑(比如引擎重启):这次完整,同一批行按主键覆盖,不出两份。
    const healed = fakeList([
      [gammaRow(1), gammaRow(2)],
      [gammaRow(3)],
      [gammaRow(4)],
    ]);
    const again = await sweep(db, healed, T0 + 120);
    expect(again).toMatchObject({ skipped: false, complete: true, listed: 4 });
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM series_market_5m").n,
    ).toBe(4);
    expect(all(db, "SELECT ts, complete, error FROM series_sweep")).toEqual([
      { ts: T0, complete: 1, error: null },
    ]);
    db.close();
  });

  it("第一页就没答上来(连旧路由也不行):什么都没存,记一轮失败", async () => {
    const db = openDb(":memory:");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = fakeList([503]);
    // 旧路由(/markets?...offset=0)在假上游里走同一个处理函数,也答 503。
    const r = await sweep(db, down, T0 + 25);
    warn.mockRestore();
    expect(r).toMatchObject({
      pages: 0,
      listed: 0,
      stored: 0,
      complete: false,
    });
    expect(r.error).toMatch(/503/);
    expect(all(db, "SELECT ts, complete FROM series_sweep")).toEqual([
      { ts: T0, complete: 0 },
    ]);
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM market_latest").n,
    ).toBe(0);
    db.close();
  });

  it("上游的列表先到了头(没有下一页游标):也算完整", async () => {
    const db = openDb(":memory:");
    const r = await sweep(
      db,
      fakeList([[gammaRow(1)], [gammaRow(2)]], false),
      T0 + 25,
    );
    expect(r).toMatchObject({ pages: 2, listed: 2, complete: true });
    db.close();
  });

  it("列表是空的:不算完整(不拿「0 个市场」当一轮读数)", async () => {
    const db = openDb(":memory:");
    const r = await sweep(db, fakeList([[]], false), T0 + 25);
    expect(r).toMatchObject({
      listed: 0,
      complete: false,
      error: "the list came back empty",
    });
    db.close();
  });

  it("读上游超过时间预算:停在读到的那几页,记成不完整", async () => {
    const db = openDb(":memory:");
    let ms = T0 * 1000;
    const list = fakeList([[gammaRow(1)], [gammaRow(2)], [gammaRow(3)]]);
    const r = await runMarketSweep(db, {
      nowSec: () => T0 + 25,
      // 每读一次表,过去一分钟。
      nowMs: () => (ms += 60_000),
      fetcher: list.fetcher,
      pause: noPause,
      maxPages: 3,
      budgetMs: 90_000,
    });
    // 第一页读完过去了 60 秒(没超),第二页读完 120 秒(超了 90 秒的预算):不再读第三页。
    expect(r.complete).toBe(false);
    expect(r.error).toBe("ran out of time after 2 page(s)");
    expect(r.listed).toBe(2);
    expect(list.urls).toHaveLength(2);
    db.close();
  });

  it("分类读本地缓存;缓存没有时不盖掉上一轮写下的;未平仓量两列从不碰", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("event-1", "Sports", "NBA", T0);
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("event-2", "", "", T0);
    await sweep(
      db,
      fakeList([[gammaRow(1), gammaRow(2), gammaRow(3)]], false),
      T0 + 25,
    );
    const cats = () =>
      all(
        db,
        "SELECT condition_id, category, subcategory, oi, oi_at FROM market_latest ORDER BY rank",
      );
    expect(cats()).toEqual([
      {
        condition_id: cid(1),
        category: "Sports",
        subcategory: "NBA",
        oi: null,
        oi_at: null,
      },
      // 查过、没有分类('' 哨兵):null。
      {
        condition_id: cid(2),
        category: null,
        subcategory: null,
        oi: null,
        oi_at: null,
      },
      {
        condition_id: cid(3),
        category: null,
        subcategory: null,
        oi: null,
        oi_at: null,
      },
    ]);
    // 别的循环写下的:补查到的分类、逐小时的未平仓量。
    db.prepare(
      "UPDATE market_latest SET category = 'Politics', subcategory = NULL WHERE condition_id = ?",
    ).run(cid(3));
    db.prepare(
      "UPDATE market_latest SET oi = 123456, oi_at = ? WHERE condition_id = ?",
    ).run(T0 + 100, cid(1));
    db.prepare("DELETE FROM event_category WHERE event_slug = 'event-1'").run();
    await sweep(
      db,
      fakeList([[gammaRow(1), gammaRow(2), gammaRow(3)]], false),
      T0 + 325,
    );
    expect(cats()).toEqual([
      {
        condition_id: cid(1),
        category: "Sports",
        subcategory: "NBA",
        oi: 123456,
        oi_at: T0 + 100,
      },
      {
        condition_id: cid(2),
        category: null,
        subcategory: null,
        oi: null,
        oi_at: null,
      },
      {
        condition_id: cid(3),
        category: "Politics",
        subcategory: null,
        oi: null,
        oi_at: null,
      },
    ]);
    db.close();
  });

  it("token 两列跟着每一轮写;盘口那几列(尾盘那条循环写的)从不碰", async () => {
    const db = openDb(":memory:");
    await sweep(db, fakeList([[gammaRow(1)]], false), T0 + 25);
    db.prepare(
      `UPDATE market_latest SET book_at = ?, book_side = 0, book_ask = 0.97,
              book_ask_usd = 1200, book_depth_usd = 5400 WHERE condition_id = ?`,
    ).run(T0 + 200, cid(1));
    await sweep(
      db,
      fakeList([[gammaRow(1, { clobTokenIds: '["91", "92"]' })]], false),
      T0 + 325,
    );
    expect(
      all(
        db,
        `SELECT token0, token1, book_at, book_side, book_ask, book_ask_usd, book_depth_usd
           FROM market_latest`,
      ),
    ).toEqual([
      {
        token0: "91",
        token1: "92",
        book_at: T0 + 200,
        book_side: 0,
        book_ask: 0.97,
        book_ask_usd: 1200,
        book_depth_usd: 5400,
      },
    ]);
    db.close();
  });

  it("持仓奖励的标记跟着每一轮写:true / false 存 1 / 0,行里没有存 NULL", async () => {
    const db = openDb(":memory:");
    await sweep(
      db,
      fakeList(
        [
          [
            gammaRow(1, { holdingRewardsEnabled: true }),
            gammaRow(2, { holdingRewardsEnabled: false }),
            gammaRow(3),
          ],
        ],
        false,
      ),
      T0 + 25,
    );
    const read = () =>
      all(
        db,
        "SELECT condition_id, holding_rewards FROM market_latest ORDER BY rank",
      );
    expect(read()).toEqual([
      { condition_id: cid(1), holding_rewards: 1 },
      { condition_id: cid(2), holding_rewards: 0 },
      { condition_id: cid(3), holding_rewards: null },
    ]);
    // 下一轮上游不给了:跟着变成 NULL(看不出来),不留旧值。
    await sweep(db, fakeList([[gammaRow(1)]], false), T0 + 325);
    expect(read()[0]).toEqual({ condition_id: cid(1), holding_rewards: null });
    db.close();
  });

  it("gamma 的 id 写进 gamma_id,和本站字典的 market_id 分开", async () => {
    const db = openDb(":memory:");
    await sweep(db, fakeList([[gammaRow(1), gammaRow(2)]], false), T0 + 25);
    expect(
      all(
        db,
        "SELECT condition_id, gamma_id, market_id = gamma_id AS same FROM market_latest ORDER BY rank",
      ),
    ).toEqual([
      { condition_id: cid(1), gamma_id: 1001, same: 0 },
      { condition_id: cid(2), gamma_id: 1002, same: 0 },
    ]);
    db.close();
  });

  it("一天没再进前 1,000 的市场从总表里删掉;字典和历史不动", async () => {
    const db = openDb(":memory:");
    await sweep(db, fakeList([[gammaRow(1), gammaRow(2)]], false), T0 + 25);
    const later = T0 + LATEST_KEEP_SEC + 300;
    await sweep(db, fakeList([[gammaRow(2)]], false), later + 25);
    expect(all(db, "SELECT condition_id FROM market_latest")).toEqual([
      { condition_id: cid(2) },
    ]);
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM series_market").n,
    ).toBe(2);
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM series_market_5m").n,
    ).toBe(3);
    db.close();
  });

  it("日志行:完整的一轮写清读了几个、存了几个、跳过几个短周期盘", async () => {
    expect(
      sweepLogLine({
        slot: T0,
        skipped: false,
        pages: 10,
        listed: 1000,
        stored: 982,
        shortWindow: 18,
        unreadable: 0,
        newMarkets: 7,
        complete: true,
        error: null,
        ms: 4321,
      }),
    ).toBe(
      "[snapshot] 03:00: 1000 markets in 10 page(s) · 982 stored · 18 short-window skipped · 7 new · 4321 ms",
    );
  });
});

describe("fillSweepCategories", () => {
  /** 假的分类查询:像 getEventCategories 一样把查到的写进缓存,没答上来的不写。 */
  function fakeLookup(
    known: Record<string, { category: string; subcategory: string }>,
    failing: string[] = [],
  ) {
    const asked: string[][] = [];
    const lookup = vi.fn(async (db: DB, slugs: string[]) => {
      asked.push(slugs);
      const out: Record<
        string,
        { category: string | null; subcategory: string | null }
      > = {};
      for (const s of slugs) {
        if (failing.includes(s)) {
          out[s] = { category: null, subcategory: null };
          continue;
        }
        const hit = known[s] ?? { category: "", subcategory: "" };
        db.prepare(
          "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
        ).run(s, hit.category, hit.subcategory, T0);
        out[s] = {
          category: hit.category || null,
          subcategory: hit.subcategory || null,
        };
      }
      return out;
    });
    return { lookup: lookup as unknown as typeof getEventCategories, asked };
  }

  it("只问缓存里没有的事件,按成交排名从前往后,最多 limit 个;查到的写回总表", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES ('event-2', '', '', ?)",
    ).run(T0);
    await sweep(
      db,
      fakeList([[gammaRow(1), gammaRow(2), gammaRow(3), gammaRow(4)]], false),
      T0 + 25,
    );
    const { lookup, asked } = fakeLookup({
      "event-1": { category: "Sports", subcategory: "NBA" },
      "event-3": { category: "Politics", subcategory: "" },
    });
    const r = await fillSweepCategories(db, {
      nowSec: () => T0 + 30,
      limit: 2,
      lookup,
    });
    // event-2 查过(没有分类),不再问;limit 2 → 排名靠前的 event-1、event-3。
    expect(asked).toEqual([["event-1", "event-3"]]);
    expect(r).toEqual({ asked: 2, learned: 2 });
    expect(
      all(
        db,
        "SELECT condition_id, category, subcategory FROM market_latest ORDER BY rank",
      ),
    ).toEqual([
      { condition_id: cid(1), category: "Sports", subcategory: "NBA" },
      { condition_id: cid(2), category: null, subcategory: null },
      { condition_id: cid(3), category: "Politics", subcategory: null },
      { condition_id: cid(4), category: null, subcategory: null },
    ]);
    // 下一轮:只剩 event-4。
    const next = await fillSweepCategories(db, {
      nowSec: () => T0 + 40,
      lookup,
    });
    expect(asked[1]).toEqual(["event-4"]);
    expect(next).toEqual({ asked: 1, learned: 0 });
    // 再下一轮:没有要问的了。
    expect(
      await fillSweepCategories(db, { nowSec: () => T0 + 50, lookup }),
    ).toEqual({ asked: 0, learned: 0 });
    expect(asked).toHaveLength(2);
    db.close();
  });

  const updown = (n: number, start: number) =>
    gammaRow(n, {
      slug: `btc-updown-5m-${start}`,
      events: [
        {
          slug: `btc-updown-5m-${start}`,
          title: "BTC up or down",
          seriesSlug: "btc-up-or-down-5m",
        },
      ],
    });

  it("短周期盘按系列查一次,同一个系列的新窗口直接套用", async () => {
    const db = openDb(":memory:");
    await sweep(
      db,
      fakeList([[updown(1, 1794279300), updown(2, 1794279600)]], false),
      T0 + 25,
    );
    const { lookup, asked } = fakeLookup({
      "btc-updown-5m-1794279300": {
        category: "Crypto",
        subcategory: "Bitcoin",
      },
    });
    const r = await fillSweepCategories(db, { nowSec: () => T0 + 30, lookup });
    expect(asked).toEqual([["btc-updown-5m-1794279300"]]);
    expect(r).toEqual({ asked: 1, learned: 1 });
    expect(all(db, "SELECT category, subcategory FROM market_latest")).toEqual([
      { category: "Crypto", subcategory: "Bitcoin" },
      { category: "Crypto", subcategory: "Bitcoin" },
    ]);
    // 下一个窗口是新的一行:不问上游,直接套用这个系列的分类。
    await sweep(db, fakeList([[updown(3, 1794279900)]], false), T0 + 325);
    const next = await fillSweepCategories(db, {
      nowSec: () => T0 + 330,
      lookup,
    });
    expect(asked).toHaveLength(1);
    expect(next).toEqual({ asked: 0, learned: 1 });
    expect(
      one(
        db,
        "SELECT category FROM market_latest WHERE condition_id = ?",
        cid(3),
      ),
    ).toEqual({ category: "Crypto" });
    db.close();
  });

  it("系列那一次没答上来:不记成「没有分类」,下一轮再问", async () => {
    const db = openDb(":memory:");
    await sweep(db, fakeList([[updown(1, 1794279300)]], false), T0 + 25);
    const down = fakeLookup({}, ["btc-updown-5m-1794279300"]);
    expect(
      await fillSweepCategories(db, {
        nowSec: () => T0 + 30,
        lookup: down.lookup,
      }),
    ).toEqual({ asked: 1, learned: 0 });
    const up = fakeLookup({
      "btc-updown-5m-1794279300": { category: "Crypto", subcategory: "" },
    });
    expect(
      await fillSweepCategories(db, {
        nowSec: () => T0 + 40,
        lookup: up.lookup,
      }),
    ).toEqual({ asked: 1, learned: 1 });
    expect(all(db, "SELECT category, subcategory FROM market_latest")).toEqual([
      { category: "Crypto", subcategory: null },
    ]);
    db.close();
  });
});
