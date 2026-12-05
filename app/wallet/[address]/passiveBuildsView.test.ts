import { describe, expect, it } from "vitest";
import {
  POSITION_BUILD_RULES,
  type PassiveBuildCard,
  type PositionBuild,
} from "../../../lib/passiveBuilds";
import {
  isEmptyPassiveCard,
  passiveEmptyText,
  passiveLedger,
  passiveRow,
} from "../../manage/passiveBuildCardView";
import type { TFn } from "../../markets/marketColumns";
import { buildLine, makerNote, passiveRuleNote } from "./passiveBuildsView";

// 被动建仓（拆单聚合 S32，P30）两处展示的文案。

const t: TFn = (s, vars) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? `{${k}}`));

const T0 = 1_800_000_000;
const b = (over: Partial<PositionBuild> = {}): PositionBuild => ({
  wallet: "0xfa4e000000000000000000000000000000000301",
  conditionId: `0x${"c".repeat(64)}`,
  outcomeIndex: 0,
  outcome: "Yes",
  title: "Market A",
  eventSlug: "e-a",
  prevAt: T0,
  at: T0 + 3 * 3600,
  dSize: 80_000,
  dCost: 40_000,
  takerUsd: 5_000,
  makerUsd: 0,
  passive: true,
  ...over,
});

describe("钱包页那一块", () => {
  it("主句、挂单（有才写）、口径", () => {
    expect(buildLine(b(), t)).toContain("成本增加 $40,000");
    expect(buildLine(b(), t)).toContain("看得到的吃单 $5,000");
    expect(makerNote(b(), t)).toBeNull();
    expect(makerNote(b({ makerUsd: 25_000 }), t)).toBe(
      "点名补读读到的挂单 $25,000",
    );
    expect(passiveRuleNote(3, t)).toMatch(/^按持仓快照，最多晚 3 小时/);
  });
});

describe("管理页卡片", () => {
  const card = (over: Partial<PassiveBuildCard> = {}): PassiveBuildCard => ({
    since: T0,
    builds: 3,
    passive: 2,
    rows: [b(), b({ makerUsd: 25_000, outcome: null, title: null })],
    capped: false,
    rules: POSITION_BUILD_RULES,
    ...over,
  });

  it("口径一行：次数、被动占比、起始日", () => {
    expect(passiveLedger(card())).toBe(
      "近 7 天（2027-01-15 起）· 成本涨过 $10,000 3 次 · 被动 2 次（67%）· 按持仓快照，最多晚 3 小时",
    );
    expect(passiveLedger(card({ builds: 0, passive: 0, rows: [] }))).toContain(
      "被动 0 次（—）",
    );
  });

  it("空卡片的文案；一行的各栏", () => {
    expect(isEmptyPassiveCard(card({ builds: 0 }))).toBe(true);
    expect(isEmptyPassiveCard(card())).toBe(false);
    expect(passiveEmptyText(card())).toBe(
      "近 7 天没有持仓成本涨过 $10,000 的。按持仓快照，最多晚 3 小时。",
    );
    const [r1, r2] = card().rows.map(passiveRow);
    expect(r1).toMatchObject({
      wallet: "0xfa4e…0301",
      market: "Market A · Yes",
      window: "01-15 08:00 → 01-15 11:00 UTC",
      text: "成本增加 $40,000，其中看得到的吃单 $5,000",
      maker: "—",
    });
    expect(r2.market).toBe(`0x${"c".repeat(64)}`);
    expect(r2.maker).toBe("$25,000");
  });
});
