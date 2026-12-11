import { describe, expect, it } from "vitest";
import {
  changeLabel,
  changeTag,
  isPending,
  pnlClass,
  sharesText,
  shiftDay,
  sourceLabel,
  stateText,
  summaryPnl,
} from "./walletSnapshotView";

// 钱包页「持仓日历」(下一轮脑暴 W2)每一格写什么。
const t = (s: string, v?: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v?.[k] ?? `{${k}}`));

describe("walletSnapshotView", () => {
  it("估值来源、变化的名字和颜色", () => {
    expect(sourceLabel("mark", t)).toBe("收盘价");
    expect(sourceLabel("settlement", t)).toBe("结算价");
    expect(sourceLabel("basis", t)).toBe("按成本");
    expect(sourceLabel(null, t)).toBe("—");
    expect(changeLabel("opened", t)).toBe("新开");
    expect(changeLabel("closed", t)).toBe("清仓");
    expect(changeTag("added")).toBe("up");
    expect(changeTag("reduced")).toBe("down");
  });

  it("浮盈只在市值和成本都有时算", () => {
    const s = {
      date: "2026-12-10",
      cut: null,
      positions: 2,
      value: 150,
      costBasis: 120,
      bySource: { settlement: null, mark: 150, basis: null },
    };
    expect(summaryPnl(s)).toBe(30);
    expect(summaryPnl({ ...s, costBasis: null })).toBeNull();
    expect(summaryPnl(null)).toBeNull();
  });

  it("队里的状态写成一句话", () => {
    expect(stateText({ state: "queued", position: 1 }, t)).toBe(
      "排队中，下一个就是它",
    );
    expect(stateText({ state: "queued", position: 4 }, t)).toBe(
      "排队中，前面还有 3 单",
    );
    expect(stateText({ state: "running" }, t)).toContain(
      "正在向 Polymarket 读这一天",
    );
    expect(
      stateText({ state: "failed", error: "HTTP 429", status: 429 }, t),
    ).toContain("限流");
    expect(
      stateText({ state: "failed", error: "HTTP 500", status: 500 }, t),
    ).toBe("没读到：HTTP 500");
    expect(stateText({ state: "idle" }, t)).toBeNull();
    expect(stateText(null, t)).toBeNull();
    expect(isPending({ state: "running" })).toBe(true);
    expect(isPending({ state: "failed", error: "x", status: null })).toBe(
      false,
    );
  });

  it("挪一天不出范围;份额的写法", () => {
    expect(shiftDay("2026-12-10", -1, "2025-12-31", "2026-12-10")).toBe(
      "2026-12-09",
    );
    expect(shiftDay("2026-12-10", 1, "2025-12-31", "2026-12-10")).toBeNull();
    expect(shiftDay("2025-12-31", -1, "2025-12-31", "2026-12-10")).toBeNull();
    expect(sharesText(1234567.8)).toBe("1,234,568");
    expect(sharesText(3.456)).toBe("3.46");
    expect(sharesText(0)).toBe("0");
    expect(pnlClass(0)).toBe("");
    expect(pnlClass(null)).toBe("");
    expect(pnlClass(-1)).toBe("down");
    expect(pnlClass(2)).toBe("up");
  });
});
