// 钱包页「持仓日历」(下一轮脑暴 W2)每一格写什么。读数在 lib/positionSnapshot.ts。

import type {
  ChangeKind,
  JobState,
  PriceSource,
  SnapshotSummary,
} from "../lib/positionSnapshot";

type T = (s: string, vars?: Record<string, string | number>) => string;

/** 那一天这个仓按什么估的值。 */
export function sourceLabel(s: PriceSource | null, t: T): string {
  switch (s) {
    case "mark":
      return t("收盘价");
    case "settlement":
      return t("结算价");
    case "basis":
      return t("按成本");
    default:
      return "—";
  }
}

export function changeLabel(k: ChangeKind, t: T): string {
  switch (k) {
    case "opened":
      return t("新开");
    case "added":
      return t("加仓");
    case "reduced":
      return t("减仓");
    case "closed":
      return t("清仓");
  }
}

export function changeTag(k: ChangeKind): "up" | "down" {
  return k === "opened" || k === "added" ? "up" : "down";
}

/** 收盘市值减成本;两个都有才算。 */
export function summaryPnl(s: SnapshotSummary | null): number | null {
  if (!s || s.value == null || s.costBasis == null) return null;
  return s.value - s.costBasis;
}

/** 队里的状态写成一句话;idle(没排)是 null。 */
export function stateText(s: JobState | null, t: T): string | null {
  if (!s) return null;
  switch (s.state) {
    case "queued":
      return s.position <= 1
        ? t("排队中，下一个就是它")
        : t("排队中，前面还有 {n} 单", { n: s.position - 1 });
    case "running":
      return t("正在向 Polymarket 读这一天（一天要十几秒到半分钟）");
    case "failed":
      return s.status === 429
        ? t("Polymarket 这会儿限流，没读到；过几分钟再点一次。")
        : t("没读到：{e}", { e: s.error });
    default:
      return null;
  }
}

/** 盈亏的颜色:正绿负红,0 和没有读数不上色。 */
export function pnlClass(v: number | null): string {
  return v == null || v === 0 ? "" : v > 0 ? "up" : "down";
}

/** 还在等:排队或正在读。 */
export const isPending = (s: JobState | null): boolean =>
  s != null && (s.state === "queued" || s.state === "running");

/** 往前、往后挪一天,出了范围是 null。 */
export function shiftDay(
  date: string,
  days: number,
  first: string,
  last: string,
): string | null {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + days * 86_400_000).toISOString().slice(0, 10);
  return d < first || d > last ? null : d;
}

/** 份额:整数位加千分位,不到 10 的留两位小数。 */
export function sharesText(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "0";
  return Math.abs(n) < 10
    ? n.toFixed(2)
    : Math.round(n).toLocaleString("en-US");
}
