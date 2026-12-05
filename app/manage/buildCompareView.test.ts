import { describe, expect, it } from "vitest";
import type { BuildCompareReport } from "../../lib/orders/builds";
import {
  buildCompareEmptyText,
  buildCompareLedger,
  buildCompareNote,
  buildCompareRows,
  isEmptyBuildCompare,
} from "./buildCompareView";

const RULES: BuildCompareReport["rules"] = {
  days: 30,
  gapSec: 172_800,
  maxSpanSec: 1_209_600,
  exitPct: 50,
  bigFillUsd: 10_000,
  compareTierUsd: 25_000,
};

const report = (p: Partial<BuildCompareReport> = {}): BuildCompareReport => ({
  since: Date.UTC(2026, 10, 5) / 1000,
  accumAlerts: 5,
  mixed: 1,
  smallOnly: 2,
  unmatched: 2,
  builds: 3,
  buildOnly: 1,
  rules: RULES,
  ...p,
});

const ZERO = {
  accumAlerts: 0,
  mixed: 0,
  smallOnly: 0,
  unmatched: 0,
};

describe("建仓层和拆单累计卡片", () => {
  it("空：一句话，不画一表的 0", () => {
    const r = report({ ...ZERO, builds: 0, buildOnly: 0 });
    expect(isEmptyBuildCompare(r)).toBe(true);
    expect(buildCompareEmptyText(r)).toBe(
      "近 30 天没有拆单累计的提醒，也没有累计过 $25k 的建仓。",
    );
    expect(isEmptyBuildCompare(report())).toBe(false);
  });

  it("口径行和四行计数", () => {
    expect(buildCompareLedger(report())).toBe(
      "近 30 天（2026-11-05 起）· 拆单累计 5 条 · 过 $25k 的建仓 3 次",
    );
    expect(buildCompareRows(report()).map((r) => r.value)).toEqual([
      "1 条 · 20%",
      "2 条 · 40%",
      "2 条 · 40%",
      "1 次 / 3 次",
    ]);
    expect(buildCompareRows(report(ZERO))[0].value).toBe("0 条 · —");
  });

  it("说明里读规则常量", () => {
    const n = buildCompareNote(report());
    expect(n).toContain("48 小时");
    expect(n).toContain("14 天");
    expect(n).toContain("50%");
  });
});
