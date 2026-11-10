import { describe, expect, it } from "vitest";
import type { SweepWindow } from "../../lib/seriesStatus";
import {
  agoText,
  durationText,
  gateView,
  ratioText,
  sweepLine,
  upstreamLine,
  usdCompact,
  utcStamp,
  windowLine,
  windowName,
} from "./seriesView";

const win = (over: Partial<SweepWindow>): SweepWindow => ({
  hours: 24,
  expected: 288,
  complete: 288,
  partial: 0,
  missed: 0,
  ratio: 1,
  avgMs: 4000,
  maxMs: 9000,
  ...over,
});

describe("usdCompact", () => {
  it("按量级缩写;没有读数是「—」,不是 $0", () => {
    expect(usdCompact(323_549_729)).toBe("$323.5M");
    expect(usdCompact(512_000_000)).toBe("$512M");
    expect(usdCompact(1_234_000_000)).toBe("$1.23B");
    expect(usdCompact(2_000_000_000)).toBe("$2B");
    expect(usdCompact(84_400)).toBe("$84K");
    expect(usdCompact(512.4)).toBe("$512");
    expect(usdCompact(0)).toBe("$0");
    expect(usdCompact(null)).toBe("—");
    expect(usdCompact(undefined)).toBe("—");
  });
});

describe("ratioText", () => {
  it("99% 以上留两位,以下留一位,一律往下取", () => {
    expect(ratioText(1)).toBe("100%");
    expect(ratioText(856 / 864)).toBe("99.07%");
    expect(ratioText(0.99)).toBe("99.00%");
    // 855 / 864 = 98.958…%:不能写成 99.0%。
    expect(ratioText(855 / 864)).toBe("98.9%");
    expect(ratioText(10 / 12)).toBe("83.3%");
    expect(ratioText(0)).toBe("0.0%");
    expect(ratioText(null)).toBe("—");
  });
});

describe("时间和耗时", () => {
  it("utcStamp 是 UTC 的月-日 时:分", () => {
    expect(utcStamp(Date.UTC(2026, 10, 10, 3, 5, 59) / 1000)).toBe(
      "11-10 03:05",
    );
    expect(utcStamp(Date.UTC(2027, 0, 2, 23, 0) / 1000)).toBe("01-02 23:00");
  });

  it("durationText / agoText", () => {
    expect(durationText(850)).toBe("850 毫秒");
    expect(durationText(4321)).toBe("4.3 秒");
    expect(durationText(4000)).toBe("4 秒");
    expect(durationText(null)).toBe("—");
    expect(agoText(40)).toBe("刚刚");
    expect(agoText(7 * 60)).toBe("7 分钟前");
    expect(agoText(3.5 * 3600)).toBe("3.5 小时前");
    expect(agoText(3 * 86_400)).toBe("3 天前");
  });
});

describe("轮次", () => {
  it("sweepLine", () => {
    expect(
      sweepLine({
        ts: 0,
        startedAt: 20,
        ms: 4321,
        pages: 10,
        listed: 1000,
        stored: 982,
        complete: true,
        error: null,
      }),
    ).toBe("1,000 个市场 · 10 页 · 4.3 秒");
  });

  it("windowLine:完整的写在前面,没读完的和没跑的跟在括号里", () => {
    expect(windowLine(win({}))).toBe("288 / 288 轮完整");
    expect(windowLine(win({ complete: 285, partial: 1, missed: 2 }))).toBe(
      "285 / 288 轮完整（1 轮没读完，2 轮没跑）",
    );
    expect(windowLine(win({ complete: 280, missed: 8 }))).toBe(
      "280 / 288 轮完整（8 轮没跑）",
    );
    expect(windowLine(win({ expected: 0, complete: 0, ratio: null }))).toBe(
      "还没有过完的一轮",
    );
  });

  it("windowName", () => {
    expect(windowName(24)).toBe("近 24 小时");
    expect(windowName(72)).toBe("近 3 天");
  });
});

describe("gateView", () => {
  it("四种结论各有一句话", () => {
    expect(gateView({ days: 0, ratio: null, verdict: "none" }, 3)).toEqual({
      tone: "idle",
      label: "还没开始",
      text: "还没有过完的一轮。",
    });
    expect(
      gateView({ days: 3.04, ratio: 856 / 864, verdict: "ok" }, 3),
    ).toEqual({
      tone: "ok",
      label: "已达标",
      text: "已连续记录 3 天，近 3 天完整率 99.07%。",
    });
    expect(gateView({ days: 1.24, ratio: 1, verdict: "short" }, 3)).toEqual({
      tone: "wait",
      label: "还在攒",
      text: "已记录 1.2 天，完整率 100%，还差 1.8 天。",
    });
    expect(
      gateView({ days: 2.5, ratio: 0.972, verdict: "incomplete" }, 3),
    ).toEqual({
      tone: "warn",
      label: "完整率不够",
      text: "已记录 2.5 天，完整率 97.2%，低于 99%。看一下不完整的轮次报的是什么错。",
    });
  });
});

describe("upstreamLine", () => {
  it("两个标签合计,限流和出错单独数", () => {
    expect(
      upstreamLine([
        { label: "globalOi", calls: 144, rateLimited: 0, errors: 1 },
        { label: "marketSnapshot", calls: 2880, rateLimited: 2, errors: 0 },
      ]),
    ).toBe(
      "近 24 小时问了上游 3,024 次（globalOi 144 次，marketSnapshot 2,880 次），被限流 2 次，出错 1 次。",
    );
    expect(upstreamLine([])).toBe("近 24 小时还没有这条循环的上游调用记录。");
  });
});
