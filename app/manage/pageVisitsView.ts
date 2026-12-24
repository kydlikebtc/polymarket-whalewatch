import {
  QUIET_SHARE,
  VISIT_WINDOW_DAYS,
  type PageVisitReport,
} from "../../lib/pageVisits";

// 「页面访问」卡片上写什么。纯函数,有测试。

export const sharePct = (s: number | null): string =>
  s == null ? "—" : s > 0 && s < 0.001 ? "<0.1%" : `${(s * 100).toFixed(1)}%`;

/** 表上面那句结论:还在攒、满两周了、还是一次都没有。 */
export function visitsConclusion(r: PageVisitReport): string {
  if (r.since == null) return "还没有记录：部署后有人打开页面就开始数。";
  if (r.quiet == null) {
    return `已经记满 ${r.days} 天，满 ${VISIT_WINDOW_DAYS} 天再看哪些页面该合并。`;
  }
  const pct = `${QUIET_SHARE * 100}%`;
  return r.quiet.length === 0
    ? `近 ${VISIT_WINDOW_DAYS} 天，菜单里每一页都超过全部访问的 ${pct}，没有该合并的。`
    : `近 ${VISIT_WINDOW_DAYS} 天，菜单里有 ${r.quiet.length} 页不到全部访问的 ${pct}，可以并进同一条线的别的页面。`;
}
