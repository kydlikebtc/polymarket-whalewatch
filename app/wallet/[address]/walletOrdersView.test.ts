import { describe, expect, it } from "vitest";
import { translate } from "../../../lib/i18n/core";
import { DICT } from "../../../lib/i18n/dict";
import type {
  WalletOrderRow,
  WalletOrders,
} from "../../../lib/orders/walletOrders";
import {
  cappedNote,
  moreStepsText,
  processChips,
  resultCell,
  signedUsdExact,
  sinceNote,
  sizeCell,
  stepLines,
  summaryItems,
  usdExact,
} from "./walletOrdersView";

// 钱包页「出手记录」（拆单聚合 S20，P18）每一格写什么。读法和数在 lib/orders/walletOrders.test.ts。

const zh = (s: string, v?: Record<string, string | number>) =>
  translate({}, "zh", s, v);
const en = (s: string, v?: Record<string, string | number>) =>
  translate(DICT, "en", s, v);

// 案例 C 的那条链（数取自 12 月 3 日的夹具）。
const chain: WalletOrderRow = {
  key: "chain:7",
  source: "chain",
  ts: 1_796_261_030,
  firstTs: 1_796_261_017,
  lastTs: 1_796_262_570,
  title: "Kings vs. Suns",
  outcome: "Suns",
  conditionId: "0xd321511a",
  slug: null,
  eventSlug: null,
  side: "BUY",
  usd: 211_140,
  shares: 278_953.4,
  vwap: 0.7569,
  orders: 3,
  fills: 4,
  multiOrders: 1,
  atLeast: false,
  adds: 1,
  exit: null,
  exitUsd: 0,
  exitShares: 0,
  flipTo: null,
  steps: [
    {
      role: "root",
      side: "BUY",
      firstTs: 1_796_261_017,
      lastTs: 1_796_261_017,
      usd: 58_500,
      fills: 1,
      vwap: 0.75,
      alerted: false,
    },
    {
      role: "add",
      side: "BUY",
      firstTs: 1_796_261_188,
      lastTs: 1_796_261_188,
      usd: 9_000,
      fills: 1,
      vwap: 0.75,
      alerted: false,
    },
    {
      role: "add",
      side: "BUY",
      firstTs: 1_796_262_568,
      lastTs: 1_796_262_568,
      usd: 143_640,
      fills: 2,
      vwap: 0.76,
      alerted: true,
    },
  ],
  moreSteps: 0,
  result: "open",
  resolutionPrice: null,
  pnl: 67_813.4,
};

const loose: WalletOrderRow = {
  ...chain,
  key: "alerts:k1",
  source: "alerts",
  usd: 58_500,
  orders: 1,
  fills: 2,
  multiOrders: 1,
  atLeast: true,
  adds: 0,
  steps: [],
};

describe("金额的写法", () => {
  it("写到美元、千分位；带符号的用 U+2212 的负号，四舍五入是 0 的写 $0", () => {
    expect(usdExact(211_140.4)).toBe("$211,140");
    expect(usdExact(-40_000)).toBe("$40,000");
    expect(signedUsdExact(67_813.4)).toBe("+$67,813");
    expect(signedUsdExact(-40_000)).toBe("−$40,000");
    expect(signedUsdExact(0.4)).toBe("$0");
  });
});

describe("规模", () => {
  it("验收 1 · 案例 C：$211,140、均价 75.7¢、三次出手 4 笔，能点开", () => {
    expect(sizeCell(chain, zh)).toEqual({
      amount: "$211,140",
      avg: "均价 75.7¢",
      count: "3 次出手 · 4 笔",
      expandable: true,
    });
    expect(sizeCell(chain, en)).toEqual({
      amount: "$211,140",
      avg: "avg 75.7¢",
      count: "Entries 3 · fills 4",
      expandable: true,
    });
  });

  it("现切的：金额前带「≥」，笔数是看得到的，没有每次出手可点", () => {
    expect(sizeCell(loose, zh)).toEqual({
      amount: "≥$58,500",
      avg: "均价 75.7¢",
      count: "1 次出手 · 看得到 2 笔",
      expandable: false,
    });
    expect(sizeCell(loose, en).count).toBe("Entries 1 · fills seen 2");
  });

  it("只有一次出手的链不用点开", () => {
    expect(
      sizeCell({ ...chain, steps: chain.steps.slice(0, 1) }, zh),
    ).toMatchObject({
      expandable: false,
    });
  });
});

describe("过程", () => {
  it("验收 1 · 案例 C 标出加码", () => {
    expect(processChips(chain, zh)).toEqual([
      { label: "加码 1 次", variant: "up" },
    ]);
    expect(processChips(chain, en)).toEqual([
      { label: "Added ×1", variant: "up" },
    ]);
  });

  it("撤退、清仓、反手到对立结果；反手但不知道结果名时只写反手", () => {
    const r = { ...chain, adds: 2, exit: "retreat" as const, flipTo: "No" };
    expect(processChips(r, zh).map((c) => c.label)).toEqual([
      "加码 2 次",
      "撤退",
      "反手到 No",
    ]);
    expect(processChips(r, en).map((c) => c.label)).toEqual([
      "Added ×2",
      "Retreat",
      "Flipped to No",
    ]);
    expect(
      processChips({ ...chain, adds: 0, exit: "closeout", flipTo: "" }, zh),
    ).toEqual([
      { label: "清仓", variant: "down" },
      { label: "反手", variant: "default" },
    ]);
  });

  it("卖出链的加码是接着卖（红）；现切的没有过程", () => {
    expect(processChips({ ...chain, side: "SELL" }, zh)).toEqual([
      { label: "加码 1 次", variant: "down" },
    ]);
    expect(processChips(loose, zh)).toEqual([]);
  });
});

describe("结算", () => {
  it("买入没结算：未结算，若中净赚", () => {
    expect(resultCell(chain, zh)).toEqual({
      state: "未结算",
      variant: "default",
      detail: "若中 +$67,813",
      detailTone: "muted",
    });
    expect(resultCell(chain, en).detail).toBe("If right +$67,813");
  });

  it("命中、失手、平局写已实现，颜色跟盈亏走", () => {
    expect(resultCell({ ...chain, result: "hit", pnl: 80_000 }, zh)).toEqual({
      state: "命中",
      variant: "up",
      detail: "已实现 +$80,000",
      detailTone: "up",
    });
    expect(resultCell({ ...chain, result: "miss", pnl: -40_000 }, zh)).toEqual({
      state: "失手",
      variant: "down",
      detail: "已实现 −$40,000",
      detailTone: "down",
    });
    expect(resultCell({ ...chain, result: "push", pnl: -2_000 }, zh)).toEqual({
      state: "平局",
      variant: "default",
      detail: "已实现 −$2,000",
      detailTone: "down",
    });
    expect(
      resultCell({ ...chain, result: "miss", pnl: -40_000 }, en),
    ).toMatchObject({ state: "Miss", detail: "Realized −$40,000" });
  });

  it("卖出链只写卖出金额，不写盈亏", () => {
    const sell = { ...chain, side: "SELL" as const, usd: 30_000, pnl: null };
    expect(resultCell(sell, zh)).toEqual({
      state: "未结算",
      variant: "default",
      detail: "卖出 $30,000",
      detailTone: "muted",
    });
    expect(resultCell({ ...sell, result: "settled" }, zh)).toMatchObject({
      state: "已结算",
      detail: "卖出 $30,000",
    });
    expect(resultCell(sell, en).detail).toBe("Sold $30,000");
  });

  it("现切的只算看得到的成交：若中、命中写「≥」，失手写「≤」，平局不给数", () => {
    expect(resultCell({ ...loose, pnl: 19_500 }, zh).detail).toBe(
      "若中 ≥+$19,500",
    );
    expect(
      resultCell({ ...loose, result: "hit", pnl: 19_500 }, zh).detail,
    ).toBe("已实现 ≥+$19,500");
    expect(
      resultCell({ ...loose, result: "miss", pnl: -58_500 }, zh).detail,
    ).toBe("已实现 ≤−$58,500");
    expect(
      resultCell({ ...loose, result: "push", pnl: null }, zh),
    ).toMatchObject({ state: "平局", detail: null });
    expect(resultCell({ ...loose, side: "SELL", pnl: null }, zh).detail).toBe(
      "卖出 ≥$58,500",
    );
  });
});

describe("每一次出手", () => {
  const clock = (sec: number) => `t${sec - 1_796_261_000}`;

  it("首发、加单、卖出，各写时刻、金额、笔数和均价；发出加码提醒的那一次标「加码」", () => {
    const r = {
      ...chain,
      steps: [
        ...chain.steps,
        {
          role: "exit" as const,
          side: "SELL" as const,
          firstTs: 1_796_263_000,
          lastTs: 1_796_263_000,
          usd: 20_000,
          fills: 1,
          vwap: 0.8,
          alerted: false,
        },
      ],
    };
    // 身份一格只写这张合单是什么（首发、加单、卖出），宽度一样，金额那一列对得齐；加码提醒发在第三次
    // 出手上，标在那一行后面，和过程列的「加码 1 次」对得上。
    expect(stepLines(r, zh, clock)).toEqual([
      {
        role: "首发",
        when: "t17",
        amount: "$58,500",
        fills: "1 笔",
        avg: "75.0¢",
        mark: null,
      },
      {
        role: "加单",
        when: "t188",
        amount: "$9,000",
        fills: "1 笔",
        avg: "75.0¢",
        mark: null,
      },
      {
        role: "加单",
        when: "t1568",
        amount: "$143,640",
        fills: "2 笔",
        avg: "76.0¢",
        mark: { label: "加码", variant: "up" },
      },
      {
        role: "卖出",
        when: "t2000",
        amount: "$20,000",
        fills: "1 笔",
        avg: "80.0¢",
        mark: null,
      },
    ]);
    const enLines = stepLines(r, en, clock);
    expect(enLines.map((s) => s.role)).toEqual([
      "Opening",
      "Add-on",
      "Add-on",
      "Sell",
    ]);
    expect(enLines.map((s) => s.mark?.label ?? null)).toEqual([
      null,
      null,
      "Adding",
      null,
    ]);
    // 英文没有复数规则：一笔单独写成「1 fill」（截图验收时发现的「1 fills」）。
    expect(enLines.map((s) => s.fills)).toEqual([
      "1 fill",
      "1 fill",
      "2 fills",
      "1 fill",
    ]);
  });

  // 验收第一轮 F1：加码提醒发在首发那一张上（首发还在成交时累计就大出一截），首发那一次也标出来。
  // 标记不并进身份那一格：写成「首发 · 加码」那一格就变宽，英文那一行的金额会往右错开（验收复查）。
  it("加码提醒发在首发上：首发那一行标「加码」，卖出链的标记是红的", () => {
    const r = {
      ...chain,
      steps: [{ ...chain.steps[0], alerted: true }, chain.steps[1]],
    };
    const zhLines = stepLines(r, zh, clock);
    expect(zhLines.map((s) => s.role)).toEqual(["首发", "加单"]);
    expect(zhLines.map((s) => s.mark)).toEqual([
      { label: "加码", variant: "up" },
      null,
    ]);
    expect(stepLines({ ...r, side: "SELL" }, zh, clock)[0].mark).toEqual({
      label: "加码",
      variant: "down",
    });
  });

  it("没列出来的给个数", () => {
    expect(moreStepsText(0, zh)).toBeNull();
    expect(moreStepsText(1, zh)).toBe("另有 1 次出手");
    expect(moreStepsText(3, zh)).toBe("另有 3 次出手");
    expect(moreStepsText(1, en)).toBe("1 more entry");
    expect(moreStepsText(3, en)).toBe("3 more entries");
  });
});

const orders = (o: Partial<WalletOrders["summary"]>): WalletOrders => ({
  rows: [chain],
  summary: {
    orders: 8,
    usd: 292_000,
    avgUsd: 36_500,
    multiOrders: 3,
    multiShare: 0.375,
    samples: 6,
    hits: 4,
    hitRate: 4 / 6,
    atLeast: true,
    ...o,
  },
  since: 1_796_260_000,
  capped: false,
  rules: {
    windowDays: 90,
    maxRows: 100,
    minSamples: 10,
    gapSec: 120,
    maxSpanSec: 600,
  },
});

describe("验收 2 · 汇总行的四个数", () => {
  it("出手次数、合单命中率（不到 10 张写样本不足，注明并排口径）、平均每次出手、多笔合单占比", () => {
    expect(summaryItems(orders({}), zh)).toEqual([
      { key: "orders", label: "出手次数", value: "8", note: null },
      {
        key: "hitRate",
        label: "合单命中率",
        value: "样本不足（6 张）",
        note: "并排口径，不进战绩",
      },
      { key: "avg", label: "平均每次出手", value: "≥$36,500", note: null },
      { key: "multi", label: "多笔合单占比", value: "≥38%", note: null },
    ]);
  });

  it("够 10 张给百分比和张数；没有现切的行时不带「≥」", () => {
    const s = summaryItems(
      orders({ samples: 12, hits: 8, hitRate: 8 / 12, atLeast: false }),
      zh,
    );
    expect(s.map((i) => i.value)).toEqual([
      "8",
      "67%（12 张）",
      "$36,500",
      "38%",
    ]);
    expect(
      summaryItems(
        orders({ samples: 12, hits: 8, hitRate: 8 / 12, atLeast: false }),
        en,
      ).map((i) => [i.label, i.value, i.note]),
    ).toEqual([
      ["Entries", "8", null],
      [
        "Order hit rate",
        "67% (12 orders)",
        "Side-by-side measure, not part of the track record",
      ],
      ["Avg per entry", "$36,500", null],
      ["Multi-fill share", "38%", null],
    ]);
  });

  it("没有出手：平均和占比写「—」", () => {
    const s = summaryItems(
      orders({
        orders: 0,
        usd: 0,
        avgUsd: null,
        multiOrders: 0,
        multiShare: null,
        samples: 0,
        hits: 0,
        hitRate: null,
        atLeast: false,
      }),
      zh,
    );
    expect(s.map((i) => i.value)).toEqual(["0", "样本不足（0 张）", "—", "—"]);
  });
});

describe("验收 3 · 完整记录的起点", () => {
  const date = (sec: number) => `D${sec}`;

  it("引擎在跑：写完整记录从哪一天起，和引擎没记过的那些怎么切", () => {
    expect(sinceNote(1_796_260_000, zh, date)).toBe(
      "完整记录从 D1796260000 起，那一刻合单引擎开始记。引擎没记过的大额成交（引擎上线之前、关着或出错的时段）按本站告警现切：只看得到过门槛的成交，只有规模和结算，金额前带「≥」。",
    );
    expect(sinceNote(1_796_260_000, en, date)).toBe(
      "Complete records start D1796260000, when the order engine began recording. Large fills the engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from this site's alerts: only fills above the threshold are visible, only size and settlement are shown, and amounts carry a ≥.",
    );
  });

  it("引擎关着：照样说明现切", () => {
    expect(sinceNote(null, zh, date)).toBe(
      "合单引擎现在关着。引擎没记过的大额成交（引擎上线之前、关着或出错的时段）按本站告警现切：只看得到过门槛的成交，只有规模和结算，金额前带「≥」。",
    );
  });
});

// 验收第一轮 F2：列满了只列最近的几行，汇总四个数也只算这些行，提示里说清楚。
describe("列满了的提示", () => {
  it("说只列最近的 N 行，汇总也只算这些", () => {
    expect(cappedNote(100, zh)).toBe("只列最近的 100 行，汇总也只算这些。");
    expect(cappedNote(100, en)).toBe(
      "Only the latest 100 rows are listed, and the summary covers only those.",
    );
  });
});
