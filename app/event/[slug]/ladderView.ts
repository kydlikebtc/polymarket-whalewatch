import type { LadderRungView, LadderView } from "../../../lib/ladderBoard";

// 事件页「隐含分布」（Y12，T35）的纯函数：门槛怎么写、中位数落在哪一格、永续现价落在哪一格。组件只管画。

/** 门槛：千以上不带小数、千分位；小的最多两位小数（3.5、3.75）。单位跟着档位名，这里不加。 */
export function ladderNumberText(x: number | null): string {
  if (x == null || !Number.isFinite(x)) return "—";
  if (Math.abs(x) >= 1000)
    return Math.round(x).toLocaleString("en-US", { maximumFractionDigits: 0 });
  return String(Number(x.toFixed(2)));
}

/** 隐含中位数的写法：落在开区间或全在一边时写「低于 / 高于」那一头。 */
export function medianText(
  median: number | null,
  edge: "below" | "above" | null,
  t: (zh: string, p?: Record<string, string | number>) => string,
): string {
  if (median == null) return "—";
  const x = ladderNumberText(median);
  if (edge === "below") return t("低于 {x}", { x });
  if (edge === "above") return t("高于 {x}", { x });
  return x;
}

/**
 * 一个数落在哪一格（给中位数、永续现价打标）。区间盘：[lo, hi) 里的那格，开区间那头算无穷。阈值盘：门槛离它最近的
 * 那格。没有格或者数是 null 给 null。
 */
export function rungFor(
  view: Pick<LadderView, "kind" | "rungs">,
  x: number | null,
): string | null {
  if (x == null || !Number.isFinite(x) || view.rungs.length === 0) return null;
  if (view.kind === "range") {
    const hit = view.rungs.find(
      (r) => (r.lo == null || x >= r.lo) && (r.hi == null || x < r.hi),
    );
    return hit?.conditionId ?? null;
  }
  let best: LadderRungView | null = null;
  let gap = Infinity;
  for (const r of view.rungs) {
    if (r.lo == null) continue;
    const d = Math.abs(r.lo - x);
    if (d < gap) {
      gap = d;
      best = r;
    }
  }
  return best?.conditionId ?? null;
}

/** 区间盘加总和 1 的偏离，写成百分点：+2.0、−1.5。 */
export function sumDevText(v: number | null): string {
  if (v == null) return "—";
  const pp = v * 100;
  return `${pp > 0 ? "+" : pp < 0 ? "−" : ""}${Math.abs(pp).toFixed(1)}`;
}

/** 永续现价能不能拿来比：只有门槛像价格（千以上）而且现价和门槛在同一个量级时才打标。 */
export function perpComparable(
  view: Pick<LadderView, "rungs">,
  mark: number | null,
): boolean {
  if (mark == null || !(mark > 0)) return false;
  const xs = view.rungs
    .flatMap((r) => [r.lo, r.hi])
    .filter((v): v is number => v != null && v > 0);
  if (xs.length === 0) return false;
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  return mark >= lo / 3 && mark <= hi * 3;
}
