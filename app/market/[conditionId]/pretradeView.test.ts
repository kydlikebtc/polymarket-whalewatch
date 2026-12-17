import { describe, expect, it } from "vitest";
import type { SitePretradeResponse } from "../../../lib/marketPretrade";
import { pretradeCells } from "./pretradeView";

// 筹码条每一格的文字:空值写横线或原因,不写 0;已结算、没写结束时间、没有 Kalshi 配对
// 的那几格不出现。

const t = (zh: string, p?: Record<string, string | number>): string =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(p?.[k] ?? `{${k}}`));

const base = (
  over: Partial<SitePretradeResponse> = {},
): SitePretradeResponse => ({
  conditionId: "0x1",
  closed: false,
  outcomes: ["Yes", "No"],
  smartMoney: null,
  whaleFlow24h: null,
  topHolders: null,
  underwater: null,
  depth: null,
  yieldToEnd: null,
  unavailable: [
    { reading: "smartMoney", reason: "no_snapshot" },
    { reading: "whaleFlow24h", reason: "not_tracked" },
    { reading: "topHolders", reason: "not_read" },
    { reading: "underwater", reason: "not_read" },
    { reading: "depth", reason: "not_read" },
    { reading: "yieldToEnd", reason: "not_tail" },
  ],
  kalshi: [],
  live: false,
  readAt: 1_900_000_000,
  ...over,
});

const cell = (r: SitePretradeResponse, key: string) =>
  pretradeCells(r, t).find((c) => c.key === key);

describe("筹码条的格子", () => {
  it("全空:本地几格是横线加原因,没有 0;没读的三格并成一格「还没读」", () => {
    const cells = pretradeCells(base(), t);
    expect(cells.map((c) => c.key)).toEqual([
      "smartMoney",
      "whaleFlow24h",
      "topHolders",
      "yieldToEnd",
    ]);
    for (const c of cells) {
      expect(c.muted).toBe(true);
      expect(c.sub).not.toBeNull();
      expect(c.hint.length).toBeGreaterThan(10);
    }
    expect(cells.map((c) => c.value)).toEqual(["—", "—", "还没读", "—"]);
    expect(cells[2].label).toBe("前十大 · 水下 · 盘口");
  });

  it("读过、失败:三格各自写原因", () => {
    const keys = pretradeCells(
      base({
        unavailable: [
          { reading: "topHolders", reason: "upstream_failed" },
          { reading: "underwater", reason: "upstream_failed" },
          { reading: "depth", reason: "upstream_failed" },
        ],
      }),
      t,
    ).map((c) => c.key);
    expect(keys).toEqual([
      "smartMoney",
      "whaleFlow24h",
      "topHolders",
      "underwater",
      "depth",
      "yieldToEnd",
    ]);
  });

  it("聪明钱:快照有、没人持有 → 「池内没人持有」;有人 → 按金额和按人数", () => {
    const sides = (a: number, b: number, wa: number, wb: number) => [
      { outcomeIndex: 0 as const, outcome: "Yes", wallets: wa, valueUsd: a },
      { outcomeIndex: 1 as const, outcome: "No", wallets: wb, valueUsd: b },
    ];
    const none = cell(
      base({
        smartMoney: {
          snapshotAt: 1_900_000_000,
          stale: true,
          sides: sides(0, 0, 0, 0),
          valueShare0: null,
          walletShare0: null,
          hedged: 0,
        },
      }),
      "smartMoney",
    )!;
    expect(none.value).toBe("池内没人持有");
    expect(none.sub).toContain("超过 3 小时没更新");
    const some = cell(
      base({
        smartMoney: {
          snapshotAt: 1_900_000_000,
          stale: false,
          sides: sides(8000, 2000, 2, 1),
          valueShare0: 0.8,
          walletShare0: 2 / 3,
          hedged: 1,
        },
      }),
      "smartMoney",
    )!;
    expect(some.value).toBe("Yes 80% · No 20%");
    expect(some.sub).toMatch(/^按人数 2 : 1 · 快照 /);
  });

  it("鲸鱼净买入:净额写押哪边;没有大单写「没有大单」;记录不满 24 小时写明", () => {
    const flow = (t0: number, t1: number, fills: number, hours = 24) => ({
      minUsd: 10_000,
      hours,
      toward0Usd: t0,
      toward1Usd: t1,
      netUsd: t0 - t1,
      fills,
    });
    expect(
      cell(base({ whaleFlow24h: flow(25_000, 60_000, 2) }), "whaleFlow24h")!
        .value,
    ).toBe("押 No $35K");
    const quiet = cell(
      base({ whaleFlow24h: flow(0, 0, 0, 5) }),
      "whaleFlow24h",
    )!;
    expect(quiet.value).toBe("没有大单");
    expect(quiet.sub).toBe("只有 5 小时的记录");
    expect(
      cell(base({ whaleFlow24h: flow(10_000, 10_000, 2) }), "whaleFlow24h")!
        .value,
    ).toBe("两边持平");
  });

  it("盘口读失败写「盘口读不到」", () => {
    const r = base({
      unavailable: [{ reading: "depth", reason: "upstream_failed" }],
    });
    const d = cell(r, "depth")!;
    expect(d.value).toBe("盘口读不到");
    expect(d.sub).toBe("这次没读到，稍后再读");
  });

  it("已结算:不出水下、盘口、年化", () => {
    const keys = pretradeCells(base({ closed: true, unavailable: [] }), t).map(
      (c) => c.key,
    );
    expect(keys).toEqual(["smartMoney", "whaleFlow24h", "topHolders"]);
  });

  it("没写结束时间:不出年化格", () => {
    const r = base({
      unavailable: [{ reading: "yieldToEnd", reason: "no_end_time" }],
    });
    expect(cell(r, "yieldToEnd")).toBeUndefined();
  });

  it("年化:费率读不懂时主读数是横线", () => {
    const y = cell(
      base({
        yieldToEnd: {
          outcomeIndex: 0,
          outcome: "Yes",
          entry: 0.96,
          feePerShare: null,
          ret: null,
          apr: null,
          endTs: 1,
        },
      }),
      "yieldToEnd",
    )!;
    expect(y.value).toBe("—");
    expect(y.sub).toBe("手续费费率读不懂");
  });

  it("有 Kalshi 配对才出价差格", () => {
    expect(cell(base(), "kalshi")).toBeUndefined();
    const k = cell(
      base({
        kalshi: [
          {
            outcomeIndex: 0,
            label: "Q?",
            ticker: "KX",
            pmPrice: 0.95,
            kalshiPrice: 0.91,
            gap: -0.04,
            quotedAt: 1,
          },
        ],
      }),
      "kalshi",
    )!;
    expect(k.value).toBe("−4.0¢");
    expect(k.sub).toBe("Q?：Kalshi 91.0¢ · 本站 95.0¢");
  });
});

describe("结算风险格(T12)", () => {
  it("响应里没有 settleRisk(开关关着)→ 不出这一格", () => {
    expect(cell(base(), "settleRisk")).toBeUndefined();
  });

  it("有 → 档位加得分的因素;正在被质疑不写分", () => {
    const c = cell(
      base({
        settleRisk: {
          tier: "high",
          score: 2,
          factors: [
            { factor: "dispute", points: 0 },
            { factor: "clarify", points: 2 },
          ],
          computedAt: 1_900_000_000,
        },
      }),
      "settleRisk",
    );
    expect(c).toMatchObject({
      label: "结算风险",
      value: "高",
      muted: false,
      sub: "正在被质疑 · 规则澄清过 +2",
    });
  });

  it("低档、没有因素得分 → 写「五个因素都没得分」", () => {
    const c = cell(
      base({
        settleRisk: { tier: "low", score: 0, factors: [], computedAt: 1 },
      }),
      "settleRisk",
    );
    expect(c?.value).toBe("低");
    expect(c?.sub).toBe("五个因素都没得分");
  });
});
