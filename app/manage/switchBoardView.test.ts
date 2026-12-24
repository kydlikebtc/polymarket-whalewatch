import { describe, expect, it } from "vitest";
import { GATES } from "../../lib/gateDaily";
import {
  autoText,
  boardLines,
  changeText,
  freshnessText,
  type GateDailyResponse,
} from "./switchBoardView";

const gates = GATES.map(({ read: _read, ...g }) => g);

const base = (over: Partial<GateDailyResponse> = {}): GateDailyResponse => ({
  day: "2026-12-17",
  computedAt: Date.UTC(2026, 11, 17, 0, 10) / 1000,
  rows: [
    {
      id: "order_push",
      verdict: "ready",
      state: "off",
      text: "第 1 条 过",
      waitDays: null,
      reading: {},
      ms: 3,
      word: "可以开",
    },
    {
      id: "holdings_signal",
      verdict: "thin",
      state: null,
      text: "12 个市场",
      waitDays: null,
      reading: {},
      ms: 3,
      word: "样本不够",
    },
  ],
  gates,
  history: [
    { day: "2026-12-17", verdicts: { order_push: "ready" } },
    { day: "2026-12-16", verdicts: { order_push: "wait" } },
  ],
  lastChanges: {
    hedge_tag: {
      key: "hedge_tag",
      from: "关",
      to: "开",
      at: Date.UTC(2026, 11, 16, 8, 0) / 1000,
      actor: "管理员",
    },
  },
  ...over,
});

describe("开关总表的行", () => {
  it("清单里每个编号一行；28 个开关和决定 + 研究读数", () => {
    const lines = boardLines(base());
    expect(lines).toHaveLength(29);
    expect(lines.filter((l) => l.kind !== "research")).toHaveLength(28);
  });

  it("开关写开 / 关，决定写待定；读数、结论、走势（旧的在前）", () => {
    const by = new Map(boardLines(base()).map((l) => [l.id, l]));
    expect(by.get("order_push")).toMatchObject({
      now: "关",
      reading: "第 1 条 过",
      word: "可以开",
      trend: ["wait", "ready"],
    });
    expect(by.get("holdings_signal")).toMatchObject({
      now: "待定",
      lastChange: "—",
    });
    expect(by.get("small_only_push")?.reading).toBeNull();
  });

  it("上次改动：有记录写时间、前后、谁；没有写「没有记录」", () => {
    const by = new Map(boardLines(base()).map((l) => [l.id, l]));
    expect(by.get("hedge_tag")?.lastChange).toBe(
      "2026-12-16 08:00 UTC · 关 → 开 · 管理员",
    );
    expect(by.get("order_push")?.lastChange).toBe("没有记录");
    expect(changeText(undefined)).toBe("没有记录");
  });

  it("读数哪天算的；没有读数时说为什么", () => {
    expect(freshnessText(base())).toContain(
      "2026-12-17 算的（2026-12-17 00:10 UTC）",
    );
    expect(freshnessText(base({ day: null, computedAt: null }))).toMatch(
      /^还没有读数/,
    );
  });

  it("自动那一列：归自动管的写下一步和能点的按钮，开没开看实时的；别的写为什么只能手动", () => {
    const auto = {
      paused: false,
      outlet: true,
      rows: [
        {
          id: "order_push" as const,
          on: true,
          mode: "auto" as const,
          byAuto: true,
          note: "异常会自动关",
        },
        {
          id: "ladder_alerts" as const,
          on: false,
          mode: "held" as const,
          byAuto: false,
          note: "你手动关过，不再自动开",
        },
      ],
    };
    const by = new Map(boardLines(base({ auto })).map((l) => [l.id, l]));
    expect(by.get("order_push")).toMatchObject({
      now: "开",
      auto: { note: "异常会自动关", action: "manual" },
    });
    expect(by.get("ladder_alerts")?.auto?.action).toBe("auto");
    expect(by.get("api_business_open")?.auto).toEqual({
      note: "只能手动：涉及收费",
      action: null,
    });
    expect(by.get("holdings_signal")?.auto).toBeNull();
    expect(autoText(auto)).toContain("连续 3 天达标");
    expect(autoText({ ...auto, outlet: false })).toContain("新的先不开");
    expect(autoText({ ...auto, paused: true })).toContain("已暂停");
  });
});
