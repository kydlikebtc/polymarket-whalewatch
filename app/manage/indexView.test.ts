import { describe, expect, it } from "vitest";
import { indexCursorText, indexValueText } from "./indexView";

describe("指数卡的格子", () => {
  it("按单位写值", () => {
    expect(indexValueText({ unit: "share" }, 0.6125)).toBe("61.3%");
    const net = { unit: "usd" as const, signed: true };
    expect(indexValueText(net, 1234567.4)).toBe("+$1,234,567");
    expect(indexValueText(net, -5000)).toBe("−$5,000");
    expect(indexValueText(net, 0)).toBe("$0");
    expect(indexValueText({ ...net, compact: true }, -1_250_000)).toBe(
      "−$1.3M",
    );
    expect(indexValueText({ unit: "usd" }, 1_570_000)).toBe("$1,570,000");
    expect(indexValueText({ unit: "usd", compact: true }, 433_892)).toBe(
      "$434K",
    );
    expect(indexValueText({ unit: "count" }, 7)).toBe("7");
    expect(indexValueText({ unit: "count" }, null)).toBe("—");
  });
  it("定稿到哪天", () => {
    expect(indexCursorText(null, "2026-12-16")).toBe("还没开始（等数据）");
    expect(indexCursorText("2026-12-16", "2026-12-16")).toBe(
      "2026-12-16（最新）",
    );
    expect(indexCursorText("2026-12-13", "2026-12-16")).toBe(
      "2026-12-13（还差 3 天）",
    );
  });
});
