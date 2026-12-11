import { describe, expect, it } from "vitest";
import {
  cardNote,
  cohortLabel,
  funnelCells,
  shareText,
} from "./activationView";

describe("激活率卡片的文字", () => {
  it("占比:分母 0 写 —,四舍五入到整数", () => {
    expect(shareText(0, 0)).toBe("—");
    expect(shareText(1, 3)).toBe("1 / 3(33%)");
    expect(cohortLabel(7)).toBe("最近 7 天注册");
    expect(cohortLabel(null)).toBe("全部账户");
    expect(
      funnelCells({
        accounts: 4,
        rule: 3,
        channel: 2,
        activated: 2,
        pushing: 1,
      }),
    ).toEqual({
      accounts: "4",
      rule: "3 / 4(75%)",
      channel: "2 / 4(50%)",
      activated: "2 / 4(50%)",
      pushing: "1 / 4(25%)",
    });
  });

  it("首页卡片的说明:没人看到过 / 从哪天开始记", () => {
    const base = { nowSec: 0, cohorts: [] };
    const empty = {
      accounts: 0,
      rule: 0,
      channel: 0,
      activated: 0,
      pushing: 0,
      watch: 0,
      dismissed: 0,
    };
    expect(
      cardNote({ ...base, card: { ...empty, since: null } }, String),
    ).toContain("还没有");
    expect(
      cardNote(
        {
          ...base,
          card: { ...empty, accounts: 4, watch: 1, dismissed: 2, since: 5 },
        },
        () => "12-11",
      ),
    ).toContain(
      "从 12-11 开始记。本机有自选的 1 / 4(25%)，点了「不再显示」的 2 / 4(50%)",
    );
  });
});
