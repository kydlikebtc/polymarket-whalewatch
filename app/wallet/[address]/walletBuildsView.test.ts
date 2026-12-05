import { describe, expect, it } from "vitest";
import type { WalletBuildRow } from "../../../lib/orders/builds";
import type { TFn } from "../../markets/marketColumns";
import {
  buildsCappedNote,
  buildsRuleNote,
  buildSizeCell,
  buildState,
  moreMembersText,
  spanText,
} from "./walletBuildsView";

const t: TFn = (s, vars) =>
  vars
    ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`))
    : s;

const row = (p: Partial<WalletBuildRow> = {}): WalletBuildRow => ({
  key: "build:order:1",
  title: "Kings vs. Suns",
  outcome: "Suns",
  conditionId: "0xc",
  slug: null,
  eventSlug: null,
  firstTs: 0,
  lastTs: 3_600,
  usd: 211_140,
  shares: 278_920,
  vwap: 0.757,
  orders: 3,
  soldShares: 0,
  soldUsd: 0,
  exited: false,
  adding: true,
  atLeast: false,
  members: [],
  moreMembers: 0,
  ...p,
});

describe("钱包页按建仓", () => {
  it("规模格：金额、均价、次数；现切的带「≥」", () => {
    expect(buildSizeCell(row(), t)).toMatchObject({
      amount: "$211,140",
      orders: "3 次",
      expandable: true,
    });
    expect(buildSizeCell(row({ atLeast: true }), t).amount).toBe("≥$211,140");
    expect(buildSizeCell(row({ vwap: null }), t).avg).toBe("—");
    expect(buildSizeCell(row({ orders: 1 }), t).expandable).toBe(false);
  });

  it("时长", () => {
    expect(spanText(0, t)).toBe("1 分钟");
    expect(spanText(12 * 60, t)).toBe("12 分钟");
    expect(spanText(5 * 3600 + 59, t)).toBe("5 小时");
    expect(spanText(3 * 86_400, t)).toBe("3 天");
    expect(spanText(3 * 86_400 + 4 * 3600, t)).toBe("3 天 4 小时");
  });

  it("状态：撤退、还在加、停了；卖出写占比", () => {
    expect(buildState(row(), t)).toEqual({
      label: "还在加",
      variant: "up",
      detail: null,
    });
    expect(
      buildState(row({ exited: true, adding: false, soldShares: 167_352 }), t),
    ).toEqual({ label: "撤退", variant: "down", detail: "卖出 60% 的份额" });
    expect(buildState(row({ adding: false }), t).label).toBe("停了");
  });

  it("没列出的、列满了、口径", () => {
    expect(moreMembersText(0, t)).toBeNull();
    expect(moreMembersText(4, t)).toBe("还有 4 张更早的合单没列出");
    expect(buildsCappedNote(100, t)).toBe("只列最近的 100 次建仓。");
    expect(
      buildsRuleNote(
        { gapSec: 172_800, maxSpanSec: 1_209_600, exitPct: 50 },
        t,
      ),
    ).toContain("不超过 48 小时、从首笔起不超过 14 天");
  });
});
