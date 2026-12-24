// Pure view helper for the scanner tables (24h 扫描 / 拆单累计), extracted so the
// first-screen branching is unit-testable without rendering React. How many rows
// are drawn is ./table/rowPager.ts.

export type TableViewState = "loading" | "empty" | "rows" | "idle";

/**
 * Decide what the table area shows. "loading" only covers the FIRST fetch
 * (no data yet) — a deep 24h pull can take 5–15s and a blank screen reads as
 * "the tool is broken". Later refetches keep the stale table visible instead
 * of flashing a spinner (matches the pre-existing behavior).
 */
export function tableViewState(
  hasData: boolean,
  rowCount: number,
  loading: boolean,
): TableViewState {
  if (!hasData) return loading ? "loading" : "idle";
  if (rowCount === 0) return loading ? "idle" : "empty";
  return "rows";
}
