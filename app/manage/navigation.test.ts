import { describe, expect, it } from "vitest";
import { DEFAULT_SUBS, SECTION_TAB, SUBS, TABS, hasSubs } from "./navigation";

// 管理页的子页签（2026-12-06 起「阈值重推」「健康度」也拆了子页签，合单引擎单独一个）。
describe("管理页导航", () => {
  it("子页签的 id 全站唯一，每个都能从区块 id 跳到它所在的大 tab", () => {
    const ids = Object.values(SUBS).flatMap((l) => l.map((x) => x.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const [tab, list] of Object.entries(SUBS)) {
      for (const { id } of list) expect(SECTION_TAB[id]).toBe(tab);
    }
    // 大 tab 的 id 不和子页签撞。
    for (const t of TABS) expect(ids).not.toContain(t.id);
  });

  it("默认子页签都在各自的列表里", () => {
    for (const [tab, id] of Object.entries(DEFAULT_SUBS)) {
      expect(
        SUBS[tab as keyof typeof SUBS].some((x) => x.id === id),
        tab,
      ).toBe(true);
    }
  });

  it("合单引擎单独一个子页签，在下游管线下面；阈值重推、健康度有子页签", () => {
    expect(SECTION_TAB["order-engine"]).toBe("pipes");
    expect(SUBS.pipes.map((x) => x.id)).toContain("order-engine");
    expect(hasSubs("wf")).toBe(true);
    expect(hasSubs("health")).toBe(true);
    expect(hasSubs("users")).toBe(false);
    expect(SUBS.wf.map((x) => x.id)).toEqual([
      "switches",
      "wf-backtest",
      "holdings-check",
      "settlement-check",
      "markout-check",
      "signal-health",
      "order-gates",
      "order-effect",
      "order-research",
    ]);
  });

  it("开关总表是阈值重推的第一个子页，也是默认打开的那个（Y2）", () => {
    expect(SUBS.wf[0].id).toBe("switches");
    expect(DEFAULT_SUBS.wf).toBe("switches");
    expect(SECTION_TAB.switches).toBe("wf");
  });
});
