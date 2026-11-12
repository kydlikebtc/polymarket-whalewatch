import { describe, expect, it } from "vitest";
import {
  crossAbove,
  inAnyMarketPool,
  keepState,
  MARKET_ALERT_COOLDOWN_SEC,
  MARKET_ALERT_MIN_VOL24_USD,
  MARKET_ALERT_STATE_KEEP_SEC,
  marketAlertProblem,
  moveHit,
  OI_ALERT_MIN_CHANGE_USD,
  oiChangeOf,
  oiHit,
  passesFilters,
  stepAlert,
  surgeHit,
  surgeOf,
  type AlertReading,
  type MarketAlertParams,
} from "./marketAlertRules";
import { SURGE_MIN_VOL24_USD } from "./overviewRules";

const reading = (o: Partial<AlertReading> = {}): AlertReading => ({
  conditionId: "0x" + "a".repeat(64),
  title: "Will it rain?",
  slug: "rain",
  eventSlug: "weather",
  outcome0: "Yes",
  outcome1: "No",
  category: "Weather",
  price: 0.6,
  price1: 0.4,
  ch1h: 0.05,
  vol24: 50_000,
  vol1w: 140_000,
  volTotal: 2_000_000,
  shortWindow: false,
  rank: 10,
  oi: null,
  oiAt: null,
  oiRefs: [null, null, null],
  ...o,
});

const params = (o: Partial<MarketAlertParams> = {}): MarketAlertParams => ({
  kinds: ["price_move"],
  conditionId: null,
  categories: [],
  minUsd: 0,
  crossCents: null,
  crossOutcome: 0,
  crossDirection: "either",
  movePp: 10,
  moveDirection: "either",
  surgeRatio: 3,
  oiHours: 24,
  oiPct: 20,
  oiDirection: "either",
  ...o,
});

describe("行情提醒的读数", () => {
  it("价格穿越按选的那一边比,线上含等于,浮点误差不算", () => {
    expect(crossAbove(reading({ price: 0.6 }), 0, 60)).toBe(true);
    expect(crossAbove(reading({ price: 0.599 }), 0, 60)).toBe(false);
    // 0.58 × 100 = 57.99999999999999:不能因为这个说没到 58¢。
    expect(crossAbove(reading({ price: 0.58 }), 0, 58)).toBe(true);
    expect(crossAbove(reading({ price1: 0.45 }), 1, 45)).toBe(true);
    expect(crossAbove(reading({ price1: 0.45 }), 1, 46)).toBe(false);
    expect(crossAbove(reading({ price: null }), 0, 50)).toBeNull();
  });

  it("1 小时异动分方向;读不到是 null,不是 0", () => {
    const up = reading({ ch1h: 0.12 });
    const down = reading({ ch1h: -0.12 });
    expect(moveHit(up, 10, "up")).toBe(true);
    expect(moveHit(down, 10, "up")).toBe(false);
    expect(moveHit(down, 10, "down")).toBe(true);
    expect(moveHit(up, 10, "down")).toBe(false);
    expect(moveHit(down, 10, "either")).toBe(true);
    expect(moveHit(reading({ ch1h: 0.1 }), 10, "either")).toBe(true);
    expect(moveHit(reading({ ch1h: 0.0999 }), 10, "either")).toBe(false);
    expect(moveHit(reading({ ch1h: null }), 10, "either")).toBeNull();
  });

  it("放量和首页放量榜同一个倍数:成交太小、上线不满 7 天的读不到", () => {
    // 50k ÷ (140k / 7) = 2.5 倍。
    expect(surgeOf(reading())).toBeCloseTo(2.5, 9);
    expect(surgeHit(reading(), 2.5)).toBe(true);
    expect(surgeHit(reading(), 3)).toBe(false);
    expect(
      surgeHit(reading({ vol24: SURGE_MIN_VOL24_USD - 1, vol1w: 7_000 }), 1.5),
    ).toBeNull();
    // 7 日成交就是全部成交:新上的市场。
    expect(
      surgeHit(reading({ vol1w: 140_000, volTotal: 140_000 }), 1.5),
    ).toBeNull();
    expect(surgeHit(reading({ vol1w: null }), 1.5)).toBeNull();
  });

  it("未平仓量和 1、4、24 小时前那根小时线比;没读数或那根是 0 的读不到", () => {
    // 1 小时前 $1M、4 小时前 $800k、24 小时前没读数。
    const r = reading({
      oi: 1_250_000,
      oiAt: 1_800_000_000,
      oiRefs: [1_000_000, 800_000, null],
    });
    expect(oiChangeOf(r, 1)).toEqual({
      now: 1_250_000,
      ref: 1_000_000,
      delta: 250_000,
      pct: 25,
    });
    expect(oiChangeOf(r, 4)?.pct).toBeCloseTo(56.25, 9);
    expect(oiChangeOf(r, 24)).toBeNull();
    expect(oiChangeOf(reading({ oi: 1_000, oiRefs: [0, 0, 0] }), 1)).toBeNull();
    expect(
      oiChangeOf(reading({ oiRefs: [1_000, 1_000, 1_000] }), 1),
    ).toBeNull();
  });

  it("未平仓量变化分方向,门槛含等于;增减不到 $10k 的算不够", () => {
    const up = reading({ oi: 1_200_000, oiRefs: [1_000_000, null, null] });
    const down = reading({ oi: 800_000, oiRefs: [1_000_000, null, null] });
    expect(oiHit(up, 1, 20, "up")).toBe(true);
    expect(oiHit(up, 1, 20, "down")).toBe(false);
    expect(oiHit(down, 1, 20, "down")).toBe(true);
    expect(oiHit(down, 1, 20, "up")).toBe(false);
    expect(oiHit(down, 1, 20, "either")).toBe(true);
    expect(oiHit(up, 1, 20.5, "either")).toBe(false);
    // $5k → $8k 是 +60%,但只差 $3k:读到了,不够。
    const small = reading({ oi: 8_000, oiRefs: [5_000, null, null] });
    expect(oiHit(small, 1, 20, "either")).toBe(false);
    const edge = reading({
      oi: 50_000 + OI_ALERT_MIN_CHANGE_USD,
      oiRefs: [50_000, null, null],
    });
    expect(oiHit(edge, 1, 20, "up")).toBe(true);
    expect(oiHit(up, 24, 20, "either")).toBeNull();
  });

  it("品类和最低金额(按 24h 成交)缺读数时不过", () => {
    expect(passesFilters(reading(), params({ categories: ["Weather"] }))).toBe(
      true,
    );
    expect(passesFilters(reading(), params({ categories: ["Sports"] }))).toBe(
      false,
    );
    expect(
      passesFilters(
        reading({ category: null }),
        params({ categories: ["Weather"] }),
      ),
    ).toBe(false);
    expect(passesFilters(reading(), params({ minUsd: 60_000 }))).toBe(false);
    expect(passesFilters(reading({ vol24: null }), params({ minUsd: 1 }))).toBe(
      false,
    );
    expect(passesFilters(reading({ vol24: null }), params())).toBe(true);
  });

  it("扫整张总表只看前 1,000 里、不是短周期盘、24h 成交够 $10k 的", () => {
    expect(inAnyMarketPool(reading(), params())).toBe(true);
    expect(inAnyMarketPool(reading({ rank: null }), params())).toBe(false);
    expect(inAnyMarketPool(reading({ shortWindow: true }), params())).toBe(
      false,
    );
    expect(
      inAnyMarketPool(
        reading({ vol24: MARKET_ALERT_MIN_VOL24_USD - 1 }),
        params(),
      ),
    ).toBe(false);
    expect(inAnyMarketPool(reading({ vol24: null }), params())).toBe(false);
    expect(inAnyMarketPool(reading(), params({ categories: ["Sports"] }))).toBe(
      false,
    );
  });
});

describe("行情提醒的状态", () => {
  const R = 1_800_000_000;
  const base = {
    round: R,
    crossDirection: "either" as const,
    priming: false,
    value: 1,
  };

  it("第一轮只记状态;价格穿越要有上一轮才知道穿没穿", () => {
    const primed = stepAlert({
      ...base,
      kind: "price_move",
      prev: undefined,
      on: true,
      priming: true,
    });
    expect(primed.fire).toBeNull();
    expect(primed.next).toEqual({ on: true, firedAt: null, value: 1, at: R });
    const firstRead = stepAlert({
      ...base,
      kind: "price_cross",
      prev: undefined,
      on: true,
    });
    expect(firstRead.fire).toBeNull();
    // 另外几类没有状态当作不够:头一回进到范围里就够了,推。
    expect(
      stepAlert({ ...base, kind: "volume_surge", prev: undefined, on: true })
        .fire,
    ).toBe("on");
    expect(
      stepAlert({ ...base, kind: "oi_change", prev: undefined, on: true }).fire,
    ).toBe("on");
  });

  it("价格穿越:翻转才推,按方向;同一个状态不再推", () => {
    const below = { on: false, firedAt: null, value: 58, at: R - 300 };
    const above = { ...below, on: true, value: 61 };
    expect(
      stepAlert({ ...base, kind: "price_cross", prev: below, on: true }).fire,
    ).toBe("up");
    expect(
      stepAlert({ ...base, kind: "price_cross", prev: above, on: false }).fire,
    ).toBe("down");
    expect(
      stepAlert({ ...base, kind: "price_cross", prev: above, on: true }).fire,
    ).toBeNull();
    expect(
      stepAlert({
        ...base,
        kind: "price_cross",
        prev: above,
        on: false,
        crossDirection: "up",
      }).fire,
    ).toBeNull();
    expect(
      stepAlert({
        ...base,
        kind: "price_cross",
        prev: below,
        on: true,
        crossDirection: "down",
      }).fire,
    ).toBeNull();
  });

  it("推过之后一小时内翻回来只记状态;过了冷却再推", () => {
    const justFired = { on: false, firedAt: R - 600, value: 58, at: R - 300 };
    const quiet = stepAlert({
      ...base,
      kind: "price_cross",
      prev: justFired,
      on: true,
    });
    expect(quiet.fire).toBeNull();
    expect(quiet.next).toEqual({ on: true, firedAt: R - 600, value: 1, at: R });
    const later = { ...justFired, firedAt: R - MARKET_ALERT_COOLDOWN_SEC };
    const loud = stepAlert({
      ...base,
      kind: "price_cross",
      prev: later,
      on: true,
    });
    expect(loud.fire).toBe("up");
    expect(loud.next.firedAt).toBe(R);
    // 变动类:够了 → 不够 → 一小时内又够了,不推。
    const moveFired = { on: false, firedAt: R - 900, value: 3, at: R - 300 };
    expect(
      stepAlert({ ...base, kind: "price_move", prev: moveFired, on: true })
        .fire,
    ).toBeNull();
    expect(
      stepAlert({
        ...base,
        kind: "price_move",
        prev: { on: true, firedAt: null, value: 12, at: R - 300 },
        on: true,
      }).fire,
    ).toBeNull();
  });

  it("价格穿越的状态一直留;另外几类不够门槛又过了冷却的就删", () => {
    expect(
      keepState(
        "price_cross",
        { on: false, firedAt: null, value: 50, at: R },
        R,
      ),
    ).toBe(true);
    expect(
      keepState("price_move", { on: true, firedAt: null, value: 12, at: R }, R),
    ).toBe(true);
    expect(
      keepState(
        "price_move",
        { on: false, firedAt: R - 60, value: 2, at: R },
        R,
      ),
    ).toBe(true);
    expect(
      keepState(
        "price_move",
        { on: false, firedAt: R - MARKET_ALERT_COOLDOWN_SEC, value: 2, at: R },
        R,
      ),
    ).toBe(false);
    expect(
      keepState(
        "volume_surge",
        { on: false, firedAt: null, value: 1, at: R },
        R,
      ),
    ).toBe(false);
    expect(
      keepState("oi_change", { on: true, firedAt: R, value: 25, at: R }, R),
    ).toBe(true);
    expect(
      keepState("oi_change", { on: false, firedAt: null, value: 3, at: R }, R),
    ).toBe(false);
    expect(
      keepState(
        "price_cross",
        {
          on: true,
          firedAt: null,
          value: 61,
          at: R - MARKET_ALERT_STATE_KEEP_SEC - 1,
        },
        R,
      ),
    ).toBe(false);
  });
});

describe("存规则时的检查", () => {
  const cid = "0x" + "b".repeat(64);
  const rule = (o: Partial<Parameters<typeof marketAlertProblem>[0]> = {}) =>
    marketAlertProblem({ ...params(), wallet: null, strategyIds: [], ...o });

  it("没有行情提醒的规则不查", () => {
    expect(
      rule({ kinds: ["large"], wallet: "0x" + "1".repeat(40) }),
    ).toBeNull();
  });

  it("价格穿越要有合法的市场 ID 和价格线", () => {
    expect(rule({ kinds: ["price_cross"], crossCents: 60 })).toMatch(/市场 ID/);
    expect(
      rule({ kinds: ["price_cross"], conditionId: "abc", crossCents: 60 }),
    ).toMatch(/市场 ID/);
    expect(rule({ kinds: ["price_cross"], conditionId: cid })).toMatch(
      /价格线/,
    );
    expect(
      rule({ kinds: ["price_cross"], conditionId: cid, crossCents: 60 }),
    ).toBeNull();
    expect(
      rule({
        kinds: ["price_cross"],
        conditionId: cid.toUpperCase().replace("0X", "0x"),
        crossCents: 60,
      }),
    ).toBeNull();
  });

  it("行情提醒按市场算,不和钱包、策略一起用", () => {
    expect(
      rule({ kinds: ["price_move", "large"], wallet: "0x" + "1".repeat(40) }),
    ).toMatch(/钱包/);
    expect(rule({ kinds: ["volume_surge"], strategyIds: [3] })).toMatch(/策略/);
    expect(rule({ kinds: ["oi_change"], wallet: "0x" + "1".repeat(40) })).toBe(
      "行情提醒按市场算，不能同时填钱包地址",
    );
    expect(rule({ kinds: ["price_move"] })).toBeNull();
    // 未平仓量变化可以不填市场 ID(扫前 500),也可以填。
    expect(rule({ kinds: ["oi_change"] })).toBeNull();
    expect(rule({ kinds: ["oi_change"], conditionId: cid })).toBeNull();
  });
});
