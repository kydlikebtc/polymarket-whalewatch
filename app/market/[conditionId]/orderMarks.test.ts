import { describe, expect, it } from "vitest";
import { translate } from "../../../lib/i18n/core";
import { DICT } from "../../../lib/i18n/dict";
import type { ReplayMarker } from "../../../lib/marketReplay";
import {
  markDrawOrder,
  markerModeOptions,
  markRadius,
  orderMarkLine,
  orderMarkLower,
  orderMarkRadius,
  orderMarksNote,
} from "./orderMarks";
import { MARKER_RADIUS } from "./replayMarks";

// 市场卡标记按合单画（拆单聚合 S19，P17）在页面这一侧的几样：悬停那一句、半径、先画哪个、开关两项。

const zh = (s: string, v?: Record<string, string | number>) =>
  translate({}, "zh", s, v);
const en = (s: string, v?: Record<string, string | number>) =>
  translate(DICT, "en", s, v);

const base: ReplayMarker = {
  ts: 1_796_264_212,
  type: "large",
  side: "BUY",
  price: 0.5701,
  usd: 259_307,
  outcome: "Knicks",
  mappedFromOtherSide: false,
};

describe("悬停多出来的那一句", () => {
  it("案例 A：4 笔 · 均价 57¢ · 42 秒（英文 4 fills · avg 57¢ · 42s）", () => {
    const m = { ...base, fills: 4, durationSec: 42, orderId: 7 };
    expect(orderMarkLine(m, zh)).toBe("4 笔 · 均价 57¢ · 42 秒");
    expect(orderMarkLine(m, en)).toBe("4 fills · avg 57¢ · 42s");
  });

  it("均价写到一位小数，整数不带小数点", () => {
    const m = { ...base, price: 0.5683, fills: 2, durationSec: 0, orderId: 1 };
    expect(orderMarkLine(m, zh)).toBe("2 笔 · 均价 56.8¢ · 同一秒");
  });

  it("换到第一个结果那一侧的标记：均价换回这张合单自己那一边", () => {
    const m: ReplayMarker = {
      ...base,
      side: "SELL",
      price: 1 - 0.4043,
      mappedFromOtherSide: true,
      fills: 2,
      durationSec: 50,
      orderId: 2,
    };
    expect(orderMarkLine(m, zh)).toBe("2 笔 · 均价 40.4¢ · 50 秒");
  });

  it("时长写法和按订单视图一样（分秒、整分、小时）", () => {
    const at = (durationSec: number) =>
      orderMarkLine({ ...base, fills: 3, durationSec, orderId: null }, zh);
    expect(at(185)).toBe("3 笔 · 均价 57¢ · 3 分 5 秒");
    expect(at(180)).toBe("3 笔 · 均价 57¢ · 3 分钟");
  });

  it("单笔合单、逐笔画法、不是合单的标记：没有这一句（悬停和改动之前一样）", () => {
    expect(
      orderMarkLine({ ...base, fills: 1, durationSec: 0, orderId: 3 }, zh),
    ).toBeNull();
    expect(orderMarkLine(base, zh)).toBeNull();
    expect(
      orderMarkLine(
        {
          ...base,
          type: "consensus",
          fills: null,
          durationSec: null,
          orderId: null,
        },
        zh,
      ),
    ).toBeNull();
  });
});

describe("合计是不是下限", () => {
  it("现切的多笔组是下限；引擎的合单、单笔、不是合单的都不是", () => {
    expect(orderMarkLower({ ...base, fills: 3, orderId: null })).toBe(true);
    expect(orderMarkLower({ ...base, fills: 3, orderId: 9 })).toBe(false);
    expect(orderMarkLower({ ...base, fills: 1, orderId: null })).toBe(false);
    expect(orderMarkLower({ ...base, fills: null, orderId: null })).toBe(false);
    expect(orderMarkLower(base)).toBe(false);
  });
});

describe("半径", () => {
  it("$10K 及以下 4，每翻十倍大 2，最大 9", () => {
    expect(orderMarkRadius(0)).toBe(4);
    expect(orderMarkRadius(10_000)).toBe(4);
    expect(orderMarkRadius(100_000)).toBeCloseTo(6, 9);
    expect(orderMarkRadius(1_000_000)).toBeCloseTo(8, 9);
    expect(orderMarkRadius(259_307)).toBeCloseTo(6.83, 2);
    expect(orderMarkRadius(10_000_000)).toBe(9);
    expect(orderMarkRadius(Number.NaN)).toBe(4);
  });

  it("按合单画的大额、聪明钱按合计；别的照类型（逐笔画法和改动之前一样）", () => {
    expect(markRadius({ ...base, fills: 4, durationSec: 42, orderId: 7 })).toBe(
      orderMarkRadius(259_307),
    );
    expect(markRadius({ ...base, fills: 1, durationSec: 0, orderId: 3 })).toBe(
      orderMarkRadius(259_307),
    );
    expect(markRadius(base)).toBe(MARKER_RADIUS.large);
    expect(markRadius({ ...base, type: "consensus", fills: null })).toBe(
      MARKER_RADIUS.consensus,
    );
    expect(markRadius({ ...base, type: "mystery" })).toBe(4);
  });
});

describe("先画哪个", () => {
  it("逐笔画法原样返回（同一个数组）", () => {
    const marks = [base, { ...base, ts: base.ts + 1, usd: 1_000_000 }];
    expect(markDrawOrder(marks)).toBe(marks);
  });

  it("按合单画：大的先画，同样大的照原来的先后", () => {
    const a = { ...base, ts: 1, usd: 12_000, fills: 1, orderId: null };
    const b = { ...base, ts: 2, usd: 500_000, fills: 3, orderId: 1 };
    const c = { ...base, ts: 3, type: "cohort", fills: null, orderId: null };
    const d = { ...base, ts: 4, usd: 9_000, fills: 1, orderId: null };
    expect(markDrawOrder([a, b, c, d]).map((m) => m.ts)).toEqual([2, 1, 3, 4]);
  });
});

describe("说明条里按合单画的那一段（K 线和价格曲线共用）", () => {
  const head =
    "大单和聪明钱按合单画：一张合单一个点，画在首笔成交的时刻，价格是均价，点的大小按合计金额；多笔的悬停时多一句笔数、均价和时长。";

  it("图上没有现切的组：只有读法那一句", () => {
    expect(orderMarksNote(zh, false)).toBe(head);
  });

  it("有现切的组：多一句「≥」的来由，说的是引擎上线之前、关着或出错的时段（提醒行和合单表同一轮写，最新的成交不会落在现切里）", () => {
    expect(orderMarksNote(zh, true)).toBe(
      `${head} 引擎没记过的成交（引擎上线之前、关着或出错的时段）按本站告警现切，只看得到过门槛的成交，合计前带「≥」。`,
    );
    expect(orderMarksNote(en, true)).toBe(
      "Large-trade and smart-money marks are drawn by order: one dot per order, at the time of its first fill and at its average price, sized by its total; hovering a multi-fill order adds its fill count, average price and duration. Fills the order engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from this site's alerts, which only see fills above the threshold, so those totals carry a ≥.",
    );
    expect(orderMarksNote(zh, true)).not.toContain("最新");
  });
});

describe("开关的两项", () => {
  it("和成交页、鲸鱼动态同一对词、同一个顺序", () => {
    expect(markerModeOptions(zh)).toEqual([
      { label: "按成交", value: "fill" },
      { label: "按订单", value: "order" },
    ]);
    expect(markerModeOptions(en).map((o) => o.label)).toEqual([
      "By fill",
      "By order",
    ]);
  });
});
