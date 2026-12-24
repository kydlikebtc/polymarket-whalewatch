import { expect, it } from "vitest";
import { PINNED_RULE, SEGMENT_RULES } from "../../lib/segmentEdge";
import type { SegmentReport } from "../../lib/segmentPass";
import { edgeText, segmentLedger, segmentLines, wonText } from "./segmentView";

const stat = (n: number, wins: number, implied: number) => ({
  n,
  events: n,
  wins,
  implied,
  edge: n ? (wins - implied) / n : 0,
  z: 1,
  p: 0.1,
});

const row = (key: string, trainPass: boolean, pass: boolean) => ({
  key,
  rule: PINNED_RULE,
  train: stat(120, 100, 90),
  valid: stat(40, 30, 30.4),
  trainPass,
  pass,
});

const report = (run: Partial<NonNullable<SegmentReport["run"]>> | null) =>
  ({
    rules: SEGMENT_RULES,
    everyDays: 7,
    live: [],
    run: run && {
      at: Math.floor(Date.now() / 1000) - 3600,
      samples: 1234,
      events: 900,
      tried: 80,
      trainPassed: 3,
      passed: 1,
      rows: [],
      ...run,
    },
  }) as unknown as SegmentReport;

it("数字带正负号，没有样本写破折号", () => {
  expect(edgeText(stat(120, 100, 90))).toBe("+8.3¢");
  expect(edgeText(stat(40, 30, 30.4))).toBe("−1.0¢");
  expect(edgeText(stat(0, 0, 0))).toBe("—");
  expect(wonText(stat(0, 0, 0))).toBe("没有样本");
  expect(wonText(stat(1200, 1000, 900))).toBe(
    "1,200 注赢 1,000，按价该赢 900.0",
  );
});

it("固定那一行在最前，不重复；结论三种写法", () => {
  const lines = segmentLines(
    report({
      pinned: row("pin", false, false),
      rows: [
        row("a", true, true),
        row("pin", false, false),
        row("b", true, false),
      ],
    }),
  );
  expect(lines.map((l) => [l.key, l.verdict, l.good])).toEqual([
    ["pin", "前 35 天没过线", false],
    ["a", "两段都成立", true],
    ["b", "后 15 天没站住", false],
  ]);
});

it("没跑过时说什么时候跑", () => {
  expect(segmentLines(report(null))).toEqual([]);
  expect(segmentLedger(report(null))).toContain("还没重推过");
  expect(segmentLedger(report({}))).toContain("试了 80 条");
});
