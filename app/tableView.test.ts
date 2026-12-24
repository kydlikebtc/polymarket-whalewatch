import { describe, it, expect } from "vitest";
import { tableViewState } from "./tableView";

describe("tableViewState", () => {
  it("first fetch with no data yet shows the loading state", () => {
    expect(tableViewState(false, 0, true)).toBe("loading");
  });

  it("no data and not loading renders nothing (pre-first-response)", () => {
    expect(tableViewState(false, 0, false)).toBe("idle");
  });

  it("data present with zero rows shows the empty state only when settled", () => {
    expect(tableViewState(true, 0, false)).toBe("empty");
    // Mid-refetch with a stale empty result: keep rendering nothing, exactly
    // like the pre-existing `!loading` guard.
    expect(tableViewState(true, 0, true)).toBe("idle");
  });

  it("rows win regardless of loading (stale table stays visible on refetch)", () => {
    expect(tableViewState(true, 5, true)).toBe("rows");
    expect(tableViewState(true, 5, false)).toBe("rows");
  });
});
