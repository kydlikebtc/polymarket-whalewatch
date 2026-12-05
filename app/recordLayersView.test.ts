import { describe, expect, it } from "vitest";
import { interpolate } from "../lib/i18n/core";
import type { LayerSet } from "../lib/orders/recordLayers";
import { formatRecordLine, type SignalRecord } from "../lib/signalRecord";
import {
  isEmptyLayers,
  LAYER_KEYS,
  layerCells,
  layerLabel,
  layerVerdict,
} from "./recordLayersView";

// 三层战绩表每一格写什么（拆单聚合 S23，P21）。判词只认推送战绩行的那一个实现（formatRecordLine）。
const t = (zh: string, p?: Record<string, string | number>) =>
  interpolate(zh, p);

const rec = (
  settled: number,
  wins: number,
  implied: number,
  sd: number,
): SignalRecord => ({ settled, wins, implied, excess: wins - implied, sd });

describe("判词和推送里的战绩行同一套写法", () => {
  it("没有样本、样本不足、仍在运气范围内、已超运气范围", () => {
    const none = rec(0, 0, 0, 0);
    const small = rec(4, 4, 2.2, 1);
    const within = rec(10, 6, 5, 1.5);
    const beyond = rec(10, 9, 5, 1.5);
    expect(layerVerdict(none)).toBe("none");
    expect(layerVerdict(small)).toBe("small");
    expect(layerVerdict(within)).toBe("within");
    expect(layerVerdict(beyond)).toBe("beyond");
    // 和 formatRecordLine 逐个对得上。
    expect(formatRecordLine("x", none)).toBeNull();
    expect(formatRecordLine("x", small)).toContain("样本不足");
    expect(formatRecordLine("x", within)).toContain("仍在运气范围内");
    expect(formatRecordLine("x", beyond)).toContain("已超运气范围");
  });

  it("样本不足时和推送一样只给计数，不给市场预期和超额", () => {
    expect(layerCells(rec(4, 3, 2.2, 1), t)).toEqual({
      samples: "4",
      wins: "3",
      implied: null,
      excess: null,
      verdict: "样本不足",
      tone: "warn",
    });
  });

  it("样本够了：预期一位小数，超额带正负号（负号是真减号）", () => {
    expect(layerCells(rec(1234, 600, 640.25, 17), t)).toEqual({
      samples: "1,234",
      wins: "600",
      implied: "640.3",
      excess: "−40.3",
      verdict: "已超运气范围",
      tone: "strong",
    });
    expect(layerCells(rec(10, 6, 5, 1.5), t)).toMatchObject({
      excess: "+1.0",
      verdict: "仍在运气范围内",
      tone: "plain",
    });
    expect(layerCells(rec(0, 0, 0, 0), t)).toMatchObject({
      samples: "0",
      implied: null,
      verdict: "还没有结算的样本",
      tone: "muted",
    });
  });
});

describe("三行的名字和顺序", () => {
  it("逐笔、合单、市场；逐笔那一行注明推送里用的就是这个数", () => {
    expect(LAYER_KEYS).toEqual(["fill", "order", "market"]);
    expect(layerLabel("fill", t).hint).toContain("推送里用的就是这个数");
    expect(layerLabel("order", t).name).toBe("合单");
    expect(layerLabel("market", t).hint).toContain("最早那张合单");
  });

  it("主口径切到合单：「推送里用的就是这个数」挪到合单那一行；默认和原来一字不差", () => {
    expect(layerLabel("fill", t, "fill")).toEqual(layerLabel("fill", t));
    expect(layerLabel("order", t, "fill")).toEqual(layerLabel("order", t));
    expect(layerLabel("fill", t, "order").hint).not.toContain("推送");
    expect(layerLabel("order", t, "order").hint).toContain(
      "推送里用的就是这个数",
    );
    expect(layerLabel("market", t, "order")).toEqual(layerLabel("market", t));
  });

  it("三层都没有样本才算空", () => {
    const z = rec(0, 0, 0, 0);
    const set: LayerSet = { fill: z, order: z, market: z };
    expect(isEmptyLayers(set)).toBe(true);
    expect(isEmptyLayers({ ...set, fill: rec(1, 1, 0.5, 0.5) })).toBe(false);
  });
});
