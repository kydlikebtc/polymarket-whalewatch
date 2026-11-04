import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ComboFillView, ComboLeg, ComboResult } from "./comboFills";
import {
  __resetComboRecordMemo,
  buildComboRecord,
  comboScope,
  loadComboRecord,
  RECORD_GROUP_KEYS,
  type ComboRecordGroup,
} from "./comboRecord";
import {
  COMBO_RECORD_GRACE_DAYS,
  COMBO_RECORD_MIN_DAYS,
  COMBO_REFRESH_WINDOW_DAYS,
} from "./comboRules";
import { openDb, type DB } from "./db";
import { clusteredInterval } from "./outcomeStats";

const NOW = 1_800_000_000; // 2027-01-15 08:00 UTC
const DAY = 86_400;
const HOUR = 3_600;
const T0 = NOW - 10 * DAY;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

function leg(over: Partial<ComboLeg> = {}): ComboLeg {
  return {
    index: 0,
    positionId: null,
    conditionId: null,
    marketId: null,
    outcomeIndex: 0,
    outcome: "Yes",
    question: "Q?",
    slug: "q",
    eventSlug: "",
    eventTitle: "",
    endDate: iso(T0 + DAY),
    status: "OPEN",
    resolvedAt: null,
    price: 0.5,
    ...over,
  };
}

/** n 条腿,各自一场(跨场),都在 end 结束、在 resolvedAt 结算。 */
function legs(
  n: number,
  opts: {
    end?: number;
    status?: (i: number) => string;
    resolvedAt?: number | null;
    events?: (i: number) => string;
  } = {},
): ComboLeg[] {
  return Array.from({ length: n }, (_, i) =>
    leg({
      index: i,
      endDate: iso(opts.end ?? T0 + DAY),
      status: opts.status?.(i) ?? "OPEN",
      resolvedAt: opts.resolvedAt === undefined ? null : opts.resolvedAt,
      eventSlug: opts.events?.(i) ?? `ev-${i}`,
    }),
  );
}

let seq = 0;
function fill(
  comboId: string,
  over: Partial<ComboFillView> & { legs: ComboLeg[] | null },
): ComboFillView {
  seq++;
  const size = over.size ?? 10_000;
  const price = over.price ?? 0.2;
  return {
    key: `k${seq}`,
    txHash: `0xtx${seq}`,
    wallet: `0xw${seq}`,
    name: null,
    side: "BUY",
    ts: T0,
    title: "A AND B",
    comboId,
    pick: "yes",
    legsResolved: null,
    result: "open",
    legsProduct: null,
    legsAt: T0 + 2 * DAY,
    ...over,
    size,
    price,
    usd: size * price,
  };
}

const won = (n = 2, at = T0 + DAY + 2 * HOUR) =>
  legs(n, { status: () => "RESOLVED_WIN", resolvedAt: at });

const group = (gs: ComboRecordGroup[], key: string) =>
  gs.find((g) => g.key === key) as ComboRecordGroup;

describe("comboScope", () => {
  it("全部同一个事件 = 同场;两两不同 = 跨场;其余 = 部分同场;没有事件的腿算单独一场", () => {
    const ev = (...slugs: string[]) =>
      slugs.map((eventSlug) => ({ eventSlug }));
    expect(comboScope(ev("nba-lal-bos", "nba-lal-bos"))).toBe("sameGame");
    expect(comboScope(ev("a", "b", "c"))).toBe("crossGame");
    expect(comboScope(ev("a", "a", "b"))).toBe("mixed");
    expect(comboScope(ev("", ""))).toBe("crossGame");
    expect(comboScope(ev("a", "", "a"))).toBe("mixed");
  });
});

describe("buildComboRecord", () => {
  it("分类:只有到期、买了全中那边、结了赢或输的才进统计,其余各记一笔", () => {
    const late = T0 + 20 * DAY; // 比「第一笔 + 刷新窗口」还晚
    const fills = [
      // A 赢、B 输:进统计
      fill("A", { legs: won(), result: "won" }),
      fill("B", {
        legs: legs(3, { status: (i) => (i === 0 ? "RESOLVED_LOSS" : "OPEN") }),
        result: "lost",
      }),
      // C:腿还没查到
      fill("C", { legs: null, result: null, legsAt: null }),
      // D:只有反方向的买入;E:不知道买的哪边
      fill("D", { legs: won(), pick: "no", result: "lost" }),
      fill("E", { legs: won(), pick: null, result: null }),
      // F:有腿没写结束时间;G:最晚那条腿结束得太晚(输了也不算)
      fill("F", {
        legs: [leg(), leg({ index: 1, endDate: null })],
        result: "open",
      }),
      fill("G", {
        legs: [
          leg({ status: "RESOLVED_LOSS", resolvedAt: T0 + DAY }),
          leg({ index: 1, endDate: iso(late) }),
        ],
        result: "lost",
      }),
      // H:已经输了,但最晚那条腿结束还不满宽限期 —— 等着,不先算进来
      fill("H", {
        ts: NOW - 3 * DAY,
        legs: [
          leg({
            endDate: iso(NOW - 2 * DAY),
            status: "RESOLVED_LOSS",
            resolvedAt: NOW - 2 * DAY,
          }),
          leg({ index: 1, endDate: iso(NOW - DAY) }),
        ],
        result: "lost",
      }),
      // I:过了宽限期还没结算完;J:部分赔付
      fill("I", { legs: legs(2), result: "open" }),
      fill("J", {
        legs: legs(2, {
          status: (i) => (i ? "RESOLVED_PARTIAL" : "RESOLVED_WIN"),
        }),
        result: "partial",
      }),
    ];
    const r = buildComboRecord(fills, NOW);
    expect(r.counts).toEqual({
      counted: 2,
      partial: 1,
      pending: 1,
      overdue: 1,
      unobservable: 2,
      noYesBuy: 2,
      noLegs: 1,
    });
    expect(group(r.groups, "all")).toMatchObject({
      combos: 2,
      hits: 1,
      hitRate: 0.5,
    });
  });

  it("宽限期和刷新窗口的边界:正好到期算,正好在窗口里算", () => {
    const end = NOW - COMBO_RECORD_GRACE_DAYS * DAY;
    const ontime = fill("A", {
      ts: end - DAY,
      legs: legs(2, { end }),
      result: "won",
    });
    expect(buildComboRecord([ontime], NOW).counts.counted).toBe(1);
    expect(buildComboRecord([ontime], NOW - 1).counts.pending).toBe(1);

    const first = T0 - 5 * DAY;
    const edge =
      first + COMBO_REFRESH_WINDOW_DAYS * DAY - COMBO_RECORD_GRACE_DAYS * DAY;
    expect(
      buildComboRecord(
        [
          fill("B", {
            ts: first,
            legs: legs(2, { end: edge }),
            result: "lost",
          }),
        ],
        NOW,
      ).counts.counted,
    ).toBe(1);
    expect(
      buildComboRecord(
        [
          fill("B", {
            ts: first,
            legs: legs(2, { end: edge + 1 }),
            result: "lost",
          }),
        ],
        NOW,
      ).counts.unobservable,
    ).toBe(1);
  });

  it("窗口从这个组合单的第一笔成交算(卖出、反方向的也算),后来接着买的不延长", () => {
    const L = legs(2, {
      end: T0 + 8 * DAY,
      status: () => "RESOLVED_WIN",
      resolvedAt: T0 + 8 * DAY,
    });
    // 只看全中那笔:T0 + 14 天 ≥ 到期(T0 + 10 天),算。
    expect(
      buildComboRecord([fill("A", { legs: L, result: "won" })], NOW).counts
        .counted,
    ).toBe(1);
    // 五天前还有一笔卖出:窗口到 T0 + 9 天,赢了未必看得到,不算。
    const r = buildComboRecord(
      [
        fill("A", { legs: L, result: "won" }),
        fill("A", { legs: L, side: "SELL", ts: T0 - 5 * DAY, result: null }),
      ],
      NOW,
    );
    expect(r.counts).toMatchObject({ counted: 0, unobservable: 1 });
  });

  it("成交价:全中那边买入按股数加权;卖出和反方向的不算;一个组合单算一次", () => {
    const L = won();
    const r = buildComboRecord(
      [
        fill("A", { legs: L, result: "won", size: 10_000, price: 0.1 }),
        fill("A", { legs: L, result: "won", size: 30_000, price: 0.2 }),
        fill("A", {
          legs: L,
          result: null,
          side: "SELL",
          size: 50_000,
          price: 0.5,
        }),
        fill("A", {
          legs: L,
          result: "lost",
          pick: "no",
          size: 5_000,
          price: 0.9,
        }),
        fill("B", { legs: L, result: "won", size: 1_000, price: 0.4 }),
      ],
      NOW,
    );
    const all = group(r.groups, "all");
    // A:(1,000 + 6,000) / 40,000 = 0.175;B:0.4;两个组合单各算一次。
    expect(all.combos).toBe(2);
    expect(all.avgPrice).toBeCloseTo((0.175 + 0.4) / 2, 10);
  });

  it("腿价乘积:只用成交后不久读到腿价的那几笔,跟这一批自己的全中率比", () => {
    const L = won();
    const r = buildComboRecord(
      [
        fill("A", {
          legs: L,
          result: "won",
          size: 10_000,
          price: 0.3,
          legsProduct: 0.2,
        }),
        fill("A", { legs: L, result: "won", size: 10_000, price: 0.5 }),
        fill("B", {
          legs: legs(2, {
            status: () => "RESOLVED_LOSS",
            resolvedAt: T0 + DAY,
          }),
          result: "lost",
          price: 0.25,
          legsProduct: 0.1,
        }),
        fill("C", { legs: L, result: "won", price: 0.6 }),
      ],
      NOW,
    );
    const all = group(r.groups, "all");
    expect(all).toMatchObject({ combos: 3, hits: 2 });
    expect(all.product).toMatchObject({
      combos: 2,
      hits: 1,
      hitRate: 0.5,
      days: 1,
    });
    // A 只算带腿价乘积的那笔(0.3),不是两笔的均价 0.4。
    expect(all.product!.avgPrice).toBeCloseTo((0.3 + 0.25) / 2, 10);
    expect(all.product!.avgProduct).toBeCloseTo((0.2 + 0.1) / 2, 10);
    // 一组里没有一个带腿价乘积的:product 为 null。
    expect(
      group(
        buildComboRecord([fill("C", { legs: L, result: "won" })], NOW).groups,
        "all",
      ).product,
    ).toBeNull();
  });

  it("按定输赢那天聚类:输了看最早输掉的腿,赢了看最后一条腿;没给结算时刻用读到的时刻", () => {
    const day = (n: number) => T0 - 20 * DAY + n * DAY + HOUR;
    const r = buildComboRecord(
      [
        // 两单都在第 1 天输掉(同一条腿),另一条腿第 3 天才结束 —— 算一天。
        fill("A", {
          ts: day(0),
          legs: [
            leg({
              endDate: iso(day(1)),
              status: "RESOLVED_LOSS",
              resolvedAt: day(1),
            }),
            leg({ index: 1, endDate: iso(day(3)) }),
          ],
          result: "lost",
        }),
        fill("B", {
          ts: day(0),
          legs: [
            leg({
              endDate: iso(day(1)),
              status: "RESOLVED_LOSS",
              resolvedAt: day(1),
            }),
            leg({
              index: 1,
              endDate: iso(day(2)),
              status: "RESOLVED_LOSS",
              resolvedAt: day(2),
            }),
          ],
          result: "lost",
        }),
        // C 赢:最后一条腿第 3 天结算 → 第 3 天。
        fill("C", {
          ts: day(0),
          legs: [
            leg({
              endDate: iso(day(1)),
              status: "RESOLVED_WIN",
              resolvedAt: day(1),
            }),
            leg({
              index: 1,
              endDate: iso(day(3)),
              status: "RESOLVED_WIN",
              resolvedAt: day(3),
            }),
          ],
          result: "won",
        }),
        // D 赢、腿没给结算时刻:用读到的时刻(第 3 天),和 C 同一天。
        fill("D", {
          ts: day(0),
          legs: legs(2, { end: day(1) }),
          result: "won",
          legsAt: day(3),
        }),
      ],
      NOW,
    );
    const all = group(r.groups, "all");
    expect(all).toMatchObject({ combos: 4, hits: 2, days: 2 });
    const ci = clusteredInterval(2, 4, 2);
    expect([all.lo, all.hi]).toEqual([ci.lo, ci.hi]);
  });

  it("分组:腿数 2 / 3 / 4 / 5+,同场 / 跨场 / 部分同场;八组都给,空组为样本不足", () => {
    const same = () => "g1";
    const r = buildComboRecord(
      [
        fill("A", {
          legs: legs(2, { events: same, status: () => "RESOLVED_WIN" }),
          result: "won",
        }),
        fill("B", {
          legs: legs(3, { status: () => "RESOLVED_WIN" }),
          result: "won",
        }),
        fill("C", {
          legs: legs(4, { events: (i) => (i < 2 ? "g1" : `x${i}`) }),
          result: "lost",
        }),
        fill("D", { legs: legs(6), result: "lost" }),
        fill("E", { legs: legs(7, { events: same }), result: "lost" }),
      ],
      NOW,
    );
    expect(r.groups.map((g) => g.key)).toEqual([...RECORD_GROUP_KEYS]);
    const combos = Object.fromEntries(r.groups.map((g) => [g.key, g.combos]));
    expect(combos).toEqual({
      all: 5,
      legs2: 1,
      legs3: 1,
      legs4: 1,
      legs5plus: 2,
      sameGame: 2,
      crossGame: 2,
      mixed: 1,
    });
    expect(group(r.groups, "sameGame").hits).toBe(1);

    const empty = buildComboRecord([], NOW);
    expect(empty.counts.counted).toBe(0);
    for (const g of empty.groups) {
      expect(g).toEqual({
        key: g.key,
        combos: 0,
        hits: 0,
        days: 0,
        hitRate: null,
        lo: null,
        hi: null,
        avgPrice: null,
        verdict: "thin",
        product: null,
      });
    }
  });

  it(`读数:定输赢不到 ${COMBO_RECORD_MIN_DAYS} 天只标样本不足;够了才比成交价、腿价乘积在区间的哪一边`, () => {
    // 40 个组合单,各在不同的一天定输赢,一半全中:区间约 35%–65%。
    const run = (days: number, price: number, product: number) =>
      buildComboRecord(
        Array.from({ length: days }, (_, i) => {
          const base = NOW - 60 * DAY + i * DAY;
          const hit = i % 2 === 0;
          return fill(`C${i}`, {
            ts: base,
            legs: legs(2, {
              end: base + HOUR,
              status: () => (hit ? "RESOLVED_WIN" : "RESOLVED_LOSS"),
              resolvedAt: base + 2 * HOUR,
            }),
            result: hit ? "won" : "lost",
            price,
            legsProduct: product,
          });
        }),
        NOW,
      );
    const all40 = group(run(40, 0.8, 0.25).groups, "all");
    expect(all40).toMatchObject({
      combos: 40,
      hits: 20,
      days: 40,
      verdict: "above",
    });
    expect(all40.lo!).toBeLessThan(0.4);
    expect(all40.hi!).toBeGreaterThan(0.6);
    // 腿价乘积 25% 低于区间:各腿常常一起中。
    expect(all40.product).toMatchObject({ combos: 40, verdict: "below" });
    expect(group(run(40, 0.5, 0.5).groups, "all")).toMatchObject({
      verdict: "inside",
      product: { verdict: "inside" },
    });
    expect(group(run(40, 0.2, 0.9).groups, "all")).toMatchObject({
      verdict: "below",
      product: { verdict: "above" },
    });
    // 只有 29 天:成交价偏得再多也只说样本不足。
    const thin = group(
      run(COMBO_RECORD_MIN_DAYS - 1, 0.95, 0.01).groups,
      "all",
    );
    expect(thin).toMatchObject({
      verdict: "thin",
      product: { verdict: "thin" },
    });
  });
});

describe("loadComboRecord", () => {
  let db: DB;
  beforeEach(() => {
    __resetComboRecordMemo();
    db = openDb(":memory:");
  });
  afterEach(() => db.close());

  const seed = (
    comboId: string,
    status: string,
    legStatus: string,
    ts: number,
  ) => {
    db.prepare(
      `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
       VALUES (?, 2, ?, NULL, 0.2, ?, ?, 2, ?, ?, 0)`,
    ).run(comboId, `${comboId}_YES`, ts + 60, status, ts + 60, ts + 2 * DAY);
    const legIns = db.prepare(
      `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
       VALUES (?, ?, NULL, NULL, ?, 0, 'Yes', 'Q?', 'q', 'nba-lal-bos', 'Lakers vs. Celtics', ?, ?, ?, 0.45)`,
    );
    for (const i of [0, 1]) {
      legIns.run(
        comboId,
        i,
        `m${i}`,
        iso(ts + DAY),
        legStatus,
        ts + DAY + HOUR,
      );
    }
    db.prepare(
      `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
       VALUES (?, ?, '0xw1', ?, ?, 'BUY', 10000, 0.25, 2500, ?, 'A AND B', NULL)`,
    ).run(`f-${comboId}`, `tx-${comboId}`, comboId, `${comboId}_YES`, ts);
  };

  it("从库里读:腿、方向、结果都按站内同一份;同场;库一变就重算", () => {
    seed("0x03a", "won", "RESOLVED_WIN", T0);
    const r = loadComboRecord(db, NOW);
    expect(r.counts.counted).toBe(1);
    expect(group(r.groups, "sameGame")).toMatchObject({
      combos: 1,
      hits: 1,
      avgPrice: 0.25,
    });
    // 成交后一分钟读到的腿价乘积(≤ 30 分钟):进子样本。
    expect(group(r.groups, "all").product).toMatchObject({
      combos: 1,
      avgProduct: 0.2,
    });
    expect(loadComboRecord(db, NOW)).toBe(r);

    seed("0x03b", "lost", "RESOLVED_LOSS", T0 + HOUR);
    const r2 = loadComboRecord(db, NOW);
    expect(r2).not.toBe(r);
    expect(group(r2.groups, "all")).toMatchObject({
      combos: 2,
      hits: 1,
      days: 1,
    });
  });

  it("90 天前的成交不读", () => {
    seed("0x03a", "won", "RESOLVED_WIN", NOW - 91 * DAY);
    expect(loadComboRecord(db, NOW).counts).toMatchObject({
      counted: 0,
      noLegs: 0,
    });
  });
});
