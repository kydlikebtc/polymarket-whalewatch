import { describe, expect, it } from "vitest";
import { DAY_SEC, type TailRow } from "../../lib/yieldRules";
import { aprTick, daysText, needsAttention, yieldCurve } from "./yieldCurve";

const tail = (over: Partial<TailRow> = {}): TailRow => ({
  side: 0,
  lead: 0.95,
  entry: 0.96,
  fee: 0,
  ret: 0.04 / 0.96,
  secs: 10 * DAY_SEC,
  apr: 1.52,
  conditionId: "0x1",
  title: "Market",
  eventSlug: "event",
  eventTitle: "Event",
  category: "Politics",
  subcategory: null,
  outcome: "Yes",
  endTs: 1_800_000_000,
  negRisk: false,
  vol24: 1000,
  liq: 5000,
  settle: null,
  book: null,
  holdingRewards: null,
  reward: null,
  ...over,
});

describe("yieldCurve", () => {
  it("只画没过截止、年化是正数的;按年化从高到低,超过上限的数出来", () => {
    const m = yieldCurve(
      [
        tail({ conditionId: "0xa", apr: 0.2 }),
        tail({ conditionId: "0xb", apr: 3 }),
        tail({ conditionId: "0xc", secs: -60, apr: null }),
        tail({ conditionId: "0xd", apr: null, fee: null, ret: null }),
        tail({ conditionId: "0xe", apr: -0.01 }),
        tail({ conditionId: "0xf", apr: 0.5 }),
      ],
      2,
    );
    expect(m.drawn.map((d) => d.row.conditionId)).toEqual(["0xb", "0xf"]);
    expect(m.over).toBe(1);
    expect(m.past).toBe(1);
    expect(m.flat).toBe(2);
    expect(m.drawn[0].days).toBe(10);
  });

  it("面积是卖一往上 1¢ 以内的钱;没读到盘口、或者读到 0 的画最小的点", () => {
    const book = { at: 0, ask: 0.96, askUsd: 100, depthUsd: 2500 };
    const m = yieldCurve([
      tail({ conditionId: "0xa", book }),
      tail({ conditionId: "0xb", apr: 1, book: { ...book, depthUsd: 0 } }),
      tail({ conditionId: "0xc", apr: 0.5 }),
    ]);
    expect(m.drawn.map((d) => d.depth)).toEqual([2500, undefined, undefined]);
  });

  it("名字只写在挂着至少 $1,000 的点里年化最高的 4 个旁边", () => {
    const book = (depthUsd: number) => ({
      at: 0,
      ask: 0.96,
      askUsd: 100,
      depthUsd,
    });
    const rows = [5, 4, 3, 2, 1.5, 1, 0.5].map((apr, k) =>
      tail({
        conditionId: `0x${k}`,
        apr,
        book: book(k === 0 ? 50 : 2000),
      }),
    );
    const m = yieldCurve(rows);
    expect(
      m.drawn.filter((d) => d.label).map((d) => d.row.conditionId),
    ).toEqual(["0x1", "0x2", "0x3", "0x4"]);
  });
});

describe("needsAttention", () => {
  it("被质疑、UMA 投票、提议的是另一边要多看一眼;挑战期里提议领先这一边、五五开不算", () => {
    const settle = (
      phase: "proposed" | "challenged" | "disputed",
      verdict: 0 | 1 | "split" | null,
    ) => ({ phase, verdict, source: "resolutions" as const });
    expect(needsAttention(tail())).toBe(false);
    expect(needsAttention(tail({ settle: settle("proposed", 0) }))).toBe(false);
    expect(needsAttention(tail({ settle: settle("proposed", null) }))).toBe(
      false,
    );
    expect(needsAttention(tail({ settle: settle("proposed", "split") }))).toBe(
      false,
    );
    expect(needsAttention(tail({ settle: settle("proposed", 1) }))).toBe(true);
    expect(needsAttention(tail({ settle: settle("challenged", 0) }))).toBe(
      true,
    );
    expect(needsAttention(tail({ settle: settle("disputed", null) }))).toBe(
      true,
    );
  });
});

describe("刻度的字", () => {
  it("天数和年化", () => {
    expect(daysText(0.5)).toBe("12h");
    expect(daysText(2)).toBe("2d");
    expect(daysText(100)).toBe("100d");
    expect(aprTick(0.001)).toBe("0.1%");
    expect(aprTick(0.1)).toBe("10%");
    expect(aprTick(10)).toBe("1,000%");
  });
});
