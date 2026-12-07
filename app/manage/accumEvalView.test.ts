import { describe, expect, it } from "vitest";
import {
  buildAccumEvalReport,
  DEFAULT_ACCUM_EVAL_RULES,
  type AccumEvalRow,
} from "../../lib/orders/accumEval";
import {
  accumConclusion,
  buildAccumEvalLine,
  accumEmptyText,
  accumExcessLines,
  accumExpectedLines,
  accumHitLines,
  accumLedgerText,
  accumRetText,
  accumRowsLines,
  accumSettledLines,
  accumTierLabel,
  excessCountText,
  isEmptyAccumEval,
} from "./accumEvalView";

// 拆单累计评估卡片的文案：结论那一句（验收 3）、样本不足（验收 2）、各格子。

const NOW = Date.UTC(2026, 11, 3, 9, 0) / 1000;
let seq = 0;

function mk(over: Partial<AccumEvalRow> = {}): AccumEvalRow {
  seq++;
  return {
    id: seq,
    conditionId: `0xm${seq}`,
    outcomeIndex: 0,
    tierUsd: 25_000,
    ruleVersion: 1,
    avgBuyPrice: 0.5,
    priceAt: 0.5,
    createdAt: NOW - 86_400,
    resolved: false,
    resolutionPrice: null,
    won: null,
    checkedAt: NOW - 600,
    ...over,
  };
}
const settled = (won: boolean, over: Partial<AccumEvalRow> = {}) =>
  mk({ resolved: true, resolutionPrice: won ? 1 : 0, won, ...over });
const many = (n: number, f: (i: number) => AccumEvalRow) =>
  Array.from({ length: n }, (_, i) => f(i));
const report = (rows: AccumEvalRow[], rules = DEFAULT_ACCUM_EVAL_RULES) =>
  buildAccumEvalReport({ rows, nowSec: NOW, rules, elapsedMs: 12 });
const total = (r: ReturnType<typeof report>) =>
  r.groups.find((g) => g.tierUsd == null)!;

describe("结论（验收 3：有没有超额、样本够不够）", () => {
  it("没有提醒、没有分出输赢的、样本不足：都说下不了结论", () => {
    expect(accumConclusion(report([]))).toBe(
      "还下不了结论：当前规则还没有拆单累计的提醒。",
    );
    expect(accumConclusion(report([mk(), mk()]))).toBe(
      "还下不了结论：还没有分出输赢的提醒，还在等 2 条结算；建仓层怎么并先不定。",
    );
    expect(
      accumConclusion(report([...many(12, (i) => settled(i < 8)), mk()])),
    ).toBe(
      "样本不足，还下不了结论：分出输赢的只有 12 条，还在等 1 条结算，至少要 30 条；建仓层怎么并先不定。",
    );
  });

  it("超出运气范围、多中：有超额，建仓层并进拆单累计", () => {
    // 30 条各在一个市场，提醒时 50¢，中了 23 条：预期 15，多中 8，2.9 个标准差
    expect(accumConclusion(report(many(30, (i) => settled(i < 23))))).toBe(
      "有超额：分出输赢的 30 条（30 个市场）中了 23 条，按提醒时的价格市场预期中 15.0 条，多中 8.0 条（+26.7 个百分点，2.9 个标准差），超出运气范围，样本够下结论；按计划，建仓层并进拆单累计。",
    );
  });

  it("超出运气范围、少中：没有超额，跑输市场预期，建仓层只做展示", () => {
    expect(accumConclusion(report(many(30, (i) => settled(i < 7))))).toBe(
      "没有超额，跑输市场预期：分出输赢的 30 条（30 个市场）中了 7 条，按提醒时的价格市场预期中 15.0 条，少中 8.0 条（−26.7 个百分点，2.9 个标准差），超出运气范围，样本够下结论；按计划，建仓层只做展示。",
    );
  });

  it("在运气范围内：看不出超额，写出要多中几条才算超出", () => {
    expect(accumConclusion(report(many(30, (i) => settled(i < 18))))).toBe(
      "看不出超额：分出输赢的 30 条（30 个市场）中了 18 条，按提醒时的价格市场预期中 15.0 条，多中 3.0 条（+10.0 个百分点，1.1 个标准差），还在运气范围内，要多中 5.5 条以上才算超出；按计划，建仓层先只做展示，样本再多些可以再看。",
    );
  });

  it("有几个规则版本时，结论只说当前版本，并写明是第几版", () => {
    const rules = { ...DEFAULT_ACCUM_EVAL_RULES, currentVersion: 2 };
    const rows = [
      ...many(30, (i) => settled(i < 23, { ruleVersion: 1 })),
      settled(true, { ruleVersion: 2 }),
    ];
    expect(accumConclusion(report(rows, rules))).toBe(
      "样本不足，还下不了结论：当前规则（第 2 版）分出输赢的只有 1 条，至少要 30 条；建仓层怎么并先不定。",
    );
  });
});

describe("格子", () => {
  it("验收 2：样本不足时命中率写「样本不足」，市场预期、超额、回报是空的（画成「—」）", () => {
    const r = report([...many(29, (i) => settled(i < 20)), mk()]);
    const g = total(r);
    expect(accumHitLines(g, r.rules.minSample)).toEqual({
      main: "样本不足",
      lines: ["分出输赢的 29 条", "29 个市场"],
    });
    expect(accumExpectedLines(g)).toBeNull();
    expect(accumExcessLines(g)).toBeNull();
    expect(accumRetText(g.retAvg.mean)).toBeNull();
    expect(accumRetText(g.retAt.mean)).toBeNull();
    expect(accumRowsLines(g)).toEqual(["30 条", "30 个市场"]);
    expect(accumSettledLines(g)).toEqual(["29 条", "还在等 1 条"]);
  });

  it("没有提醒的档、没有结算的档各有自己的说法", () => {
    const r = report([mk()]);
    const empty = r.groups.find((g) => g.tierUsd === 250_000)!;
    expect(accumHitLines(empty, 30)).toEqual({ main: "还没有提醒", lines: [] });
    expect(accumSettledLines(empty)).toEqual(["0 条"]);
    expect(accumHitLines(total(r), 30)).toEqual({
      main: "还没有结算的",
      lines: [],
    });
  });

  it("样本够时：命中率带区间，市场预期带条数，超额带多中几条和几个标准差", () => {
    const r = report(many(30, (i) => settled(i < 23)));
    const g = total(r);
    const hit = accumHitLines(g, r.rules.minSample);
    expect(hit.main).toBe("76.7%");
    expect(hit.lines[0]).toBe("30 条 · 30 个市场");
    expect(hit.lines[1]).toMatch(/^区间 \d+\.\d%–\d+\.\d%$/);
    expect(accumExpectedLines(g)).toEqual(["50.0%", "预期中 15.0 条"]);
    expect(accumExcessLines(g)).toEqual([
      "+26.7 个百分点",
      "多中 8.0 条",
      "2.9 个标准差",
      "超出运气范围",
    ]);
    expect(accumRetText(g.retAt.mean)).toBe("+53.3%");
  });

  it("刚部署、回填还没查过的：已结算那一格和结论都写出来", () => {
    const r = report([mk({ checkedAt: null }), mk({ checkedAt: null }), mk()]);
    expect(accumSettledLines(total(r))).toEqual([
      "0 条",
      "还在等 3 条",
      "其中没查过 2 条",
    ]);
    expect(accumConclusion(r)).toBe(
      "还下不了结论：还没有分出输赢的提醒，还在等 3 条结算（其中 2 条还没查过）；建仓层怎么并先不定。",
    );
    // 刚部署：等着的一条都没查过，不写「还在等 2 条，其中没查过 2 条」。
    const fresh = report([mk({ checkedAt: null }), mk({ checkedAt: null })]);
    expect(accumSettledLines(total(fresh))).toEqual([
      "0 条",
      "还在等 2 条",
      "都还没查过",
    ]);
    expect(accumConclusion(fresh)).toBe(
      "还下不了结论：还没有分出输赢的提醒，还在等 2 条结算（都还没查过）；建仓层怎么并先不定。",
    );
  });

  it("多中、少中、持平", () => {
    expect(excessCountText(3.04)).toBe("多中 3.0 条");
    expect(excessCountText(-1.25)).toBe("少中 1.3 条");
    expect(excessCountText(0.04)).toBe("和预期持平");
  });

  it("档位：一个版本时只写档；几个版本时带版本", () => {
    const one = { versions: [1] };
    expect(accumTierLabel({ tierUsd: 25_000, ruleVersion: 1 }, one)).toBe(
      "过 $25K",
    );
    expect(accumTierLabel({ tierUsd: null, ruleVersion: 1 }, one)).toBe(
      "全部档",
    );
    expect(
      accumTierLabel(
        { tierUsd: 250_000, ruleVersion: 1 },
        { versions: [2, 1] },
      ),
    ).toBe("过 $250K · 第 1 版");
  });
});

describe("概况和空表", () => {
  it("概况：条数、时间段、已结算、市场数；还没查过结算的和没价格的单写", () => {
    const rows = [
      settled(true, { createdAt: NOW - 28 * 86_400 }),
      mk({ checkedAt: null, createdAt: NOW - 3_600 }),
      mk({ priceAt: null }),
    ];
    expect(accumLedgerText(report(rows))).toBe(
      "上线以来的拆单累计提醒 3 条（11-05 09:00 到 12-03 08:00 UTC，28 天），已结算 1 条，落在 3 个市场。还有 1 条没查过结算，结果回填循环每 10 分钟补一轮。另有 1 条没有可用的买入均价或提醒时价格，没算进来。这次算了 12 毫秒。",
    );
  });

  it("空表只写一句话", () => {
    const r = report([]);
    expect(isEmptyAccumEval(r)).toBe(true);
    expect(accumEmptyText()).toContain("还没有拆单累计的提醒");
    expect(isEmptyAccumEval(report([mk()]))).toBe(false);
  });
});

describe("建仓层并进来的那一句", () => {
  it("没有、样本不足、够了：只说有没有超额，不下并不并的结论", () => {
    expect(buildAccumEvalLine(report([]))).toBe("建仓层并进来的：还没有。");
    expect(buildAccumEvalLine(report([settled(true), mk()]))).toBe(
      "建仓层并进来的 2 条：分出输赢的 1 条，样本不足（至少 30 条），还看不出超额。",
    );
    expect(buildAccumEvalLine(report(many(30, (i) => settled(i < 23))))).toBe(
      "建仓层并进来的 30 条：分出输赢的 30 条中了 23 条，按提醒时的价格市场预期中 15.0 条，多中 8.0 条（+26.7 个百分点，2.9 个标准差），超出运气范围。",
    );
  });
});
