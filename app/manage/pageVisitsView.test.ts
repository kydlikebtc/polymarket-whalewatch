import { describe, expect, it } from "vitest";
import { sharePct, visitsConclusion } from "./pageVisitsView";

const base = { days: 3, since: "2026-12-24", total: 9, rows: [], quiet: null };

describe("visitsConclusion", () => {
  it("没记录、没满两周、满了", () => {
    expect(visitsConclusion({ ...base, since: null })).toContain("还没有记录");
    expect(visitsConclusion(base)).toContain("已经记满 3 天，满 14 天");
    expect(visitsConclusion({ ...base, days: 14, quiet: [] })).toContain(
      "没有该合并的",
    );
    expect(
      visitsConclusion({ ...base, days: 14, quiet: ["/voices", "/pulse"] }),
    ).toContain("有 2 页不到全部访问的 1%");
  });
});

describe("sharePct", () => {
  it("没有总数是横杠,很小的不写成 0", () => {
    expect(sharePct(null)).toBe("—");
    expect(sharePct(0)).toBe("0.0%");
    expect(sharePct(0.0004)).toBe("<0.1%");
    expect(sharePct(0.234)).toBe("23.4%");
  });
});
