import { describe, expect, it } from "vitest";
import {
  execSharesLine,
  execStyleLabel,
  execStyleRulesText,
} from "./execStyleView";
import { execStyleRows, execStyleLedger } from "./manage/execStyleCardView";
import type { TFn } from "./markets/marketColumns";

const t: TFn = (s, vars) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? `{${k}}`));

describe("执行方式的文案", () => {
  it("四个标签、四行判法（带上现在的阈值）", () => {
    expect(
      (["maker", "sweep", "even", "mixed"] as const).map((s) =>
        execStyleLabel(s, t),
      ),
    ).toEqual(["挂单为主", "一口吃完", "均匀拆单", "混合"]);
    const rules = execStyleRulesText(t);
    expect(rules).toHaveLength(4);
    expect(rules[1]).toBe(
      "一口吃完：吃单成交不超过 2 笔，或者首末笔相隔不超过 5 秒。",
    );
    expect(rules[2]).toContain("至少 4 笔");
    expect(rules[2]).toContain("0.2");
  });

  it("钱包页那一行：只列有的几类；一张都没有是 null", () => {
    expect(
      execSharesLine(
        {
          orders: 4,
          counts: { maker: 0, sweep: 2, even: 1, mixed: 1 },
          shares: { maker: 0, sweep: 0.5, even: 0.25, mixed: 0.25 },
        },
        t,
      ),
    ).toBe(
      "执行方式（近 90 天 4 张合单）：一口吃完 50% · 均匀拆单 25% · 混合 25%",
    );
    expect(
      execSharesLine(
        {
          orders: 0,
          counts: { maker: 0, sweep: 0, even: 0, mixed: 0 },
          shares: { maker: null, sweep: null, even: null, mixed: null },
        },
        t,
      ),
    ).toBeNull();
  });

  it("管理页卡片：口径一行和四行", () => {
    const card = {
      since: Date.UTC(2026, 11, 1) / 1000,
      total: 7,
      unknown: 1,
      reread: 1,
      orders: 6,
      counts: { maker: 1, sweep: 2, even: 2, mixed: 1 },
      shares: { maker: 1 / 6, sweep: 2 / 6, even: 2 / 6, mixed: 1 / 6 },
      rules: {
        makerShare: 0.5,
        sweepMaxFills: 2,
        sweepMaxSpanSec: 5,
        evenMinFills: 4,
        evenMaxUsdCv: 0.2,
        evenMaxGapCv: 0.5,
        walletDays: 90,
        cardDays: 7,
      },
    } as const;
    expect(execStyleLedger(card)).toBe(
      "近 7 天（2026-12-01 起）· 合单 7 张 · 判出 6 张 · 判不出 1 张 · 有读完的补读 1 张",
    );
    expect(execStyleRows(card).map((r) => [r.label, r.value])).toEqual([
      ["挂单为主", "1 张 · 17%"],
      ["一口吃完", "2 张 · 33%"],
      ["均匀拆单", "2 张 · 33%"],
      ["混合", "1 张 · 17%"],
    ]);
  });
});
