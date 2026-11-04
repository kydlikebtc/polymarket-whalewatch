import { describe, expect, it } from "vitest";
import {
  buildHoldingsValidationReport,
  type HoldingsEvent,
  type ValidationRun,
} from "../../lib/holdingsValidation";
import {
  countsLine,
  coverageLine,
  headline,
  intervalText,
  priceText,
  pts,
  runLine,
  runStale,
} from "./holdingsValidationView";

const S = Date.parse("2026-11-04T23:10:00Z") / 1000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const ev = (n: number, over: Partial<HoldingsEvent> = {}): HoldingsEvent => ({
  conditionId: cid(n),
  outcomeIndex: 0,
  day: "2026-11-04",
  snapshotTs: S,
  censored: false,
  gapBefore: false,
  title: `Market ${n}`,
  outcome: "Yes",
  wallets: 2,
  valueUsd: 20_000,
  snapshotPrice: 0.5,
  firstEntryMax: S - 3600,
  metaFound: true,
  tokenId: `tok-${n}`,
  feeRate: 0,
  entryPrice: 0.5,
  entrySource: "clob",
  price1d: 0.5,
  price3d: 0.5,
  price7d: 0.5,
  seriesAt: S + 8 * 86_400,
  resolved: true,
  resolutionPrice: 1,
  ...over,
});
const report = (events: HoldingsEvent[], archiveDays = ["2026-11-03"]) =>
  buildHoldingsValidationReport({
    events,
    archiveDays,
    startDay: "2026-11-03",
    run: null,
    nowSec: S + 9 * 86_400,
  });
const run: ValidationRun = {
  startedAt: S,
  finishedAt: S + 30,
  newEvents: 4,
  newCensored: 0,
  metaAsked: 6,
  metaFound: 5,
  newlyResolved: 1,
  seriesFetched: 12,
  seriesFailed: 2,
  seriesBacklog: 7,
  firstError: "series: fetchPriceSeries 500",
};

describe("持仓信号验证卡文案", () => {
  it("概率点带真减号;区间缺一端就说估不出;没有读数交给调用方画 —", () => {
    expect(pts(0.0123)).toBe("+1.23");
    expect(pts(-0.004)).toBe("−0.40");
    expect(intervalText({ point: 0.01, lo: -0.002, hi: 0.022 })).toBe(
      "+1.00 [−0.20, +2.20]",
    );
    expect(intervalText({ point: 0.01, lo: null, hi: null })).toBe(
      "+1.00（区间估不出）",
    );
    expect(intervalText({ point: null, lo: null, hi: null })).toBeNull();
    expect(priceText(0.43219)).toBe("0.432");
    expect(priceText(null)).toBeNull();
  });

  it("一句话结论照事先定的规则说:样本不足 / 在 0 以上 / 含 0", () => {
    expect(
      headline(
        report([ev(1), ev(2, { resolved: false, resolutionPrice: null })]),
      ),
    ).toBe(
      "持有到结算：已结算、能算的 1 个事件，1 个市场，不到 30 个市场，先不下结论。还有 1 个事件在等结算。",
    );
    const up = Array.from({ length: 40 }, (_, i) =>
      ev(i, { resolutionPrice: i < 30 ? 1 : 0 }),
    );
    expect(headline(report(up))).toMatch(
      /^持有到结算：扣费后平均 \+25\.00 点，95% 区间 \[\+\d+\.\d\d, \+\d+\.\d\d\]，40 个事件、40 个市场。区间在 0 以上：按事先定的规则，可以考虑让持仓榜发信号。$/,
    );
    const flat = Array.from({ length: 40 }, (_, i) =>
      ev(i, { resolutionPrice: i < 20 ? 1 : 0 }),
    );
    expect(headline(report(flat))).toContain(
      "区间含 0：继续只展示，存档照攒。",
    );
  });

  it("上一轮:失败和积压才出现;超过 3 小时算停了", () => {
    expect(runLine(null, S)).toContain("还没跑过");
    expect(runLine(run, S + 600)).toBe(
      "上一轮 10 分钟前：新事件 4 个，查市场 5/6，取价格史 12 条，失败 2 条，还有 7 条到期没取。",
    );
    expect(
      runLine({ ...run, seriesFailed: 0, seriesBacklog: 0 }, S + 7200),
    ).toBe("上一轮 2 小时前：新事件 4 个，查市场 5/6，取价格史 12 条。");
    expect(runStale(run, S + 3 * 3600)).toBe(false);
    expect(runStale(run, S + 3 * 3600 + 31)).toBe(true);
    expect(runStale(null, S)).toBe(false);
  });

  it("存档覆盖与计数", () => {
    const r = report(
      [ev(1, { censored: true }), ev(2, { gapBefore: true })],
      ["2026-11-03", "2026-11-04", "2026-11-06"],
    );
    expect(coverageLine(r)).toBe(
      "存档 2026-11-03 至 2026-11-06，共 3 天，中间整天没有存档的 1 天（2026-11-05）。起始日 2026-11-03 就有的 1 个边不算事件（不知道它们哪天凑齐的）。",
    );
    expect(countsLine(r)).toBe(
      "事件 1 个（前一天没有存档的 1 个），已结算 1 个。入场价：价格史 1、快照现价 0、没有价格 0、还没取 0。费率：免费 1、已知 0、不知道 0、市场还没查到 0。",
    );
    expect(coverageLine(report([], []))).toContain("按天存档还是空的");
  });
});
