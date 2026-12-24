import { describe, expect, it } from "vitest";
import { pickLine } from "./storiesView";

describe("pickLine", () => {
  const pick = { day: "2026-12-24", at: 0, done: true, note: "挑好了" };

  it("says when the last pick was, in Singapore time", () => {
    const at = Date.UTC(2026, 11, 24, 1, 5) / 1000;
    expect(pickLine({ daily: true, pick: { ...pick, at }, stories: [] })).toBe(
      "最近一次：12-24 09:05（新加坡），挑好了。",
    );
    expect(pickLine({ daily: true, pick: null, stories: [] })).toContain(
      "还没挑过",
    );
    expect(pickLine({ daily: false, pick, stories: [] })).toBe(
      "每天挑故事停着。",
    );
  });
});
