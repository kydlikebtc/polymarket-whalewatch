// 老的大单流链接(2026-11-10 首页改成仪表盘)。
//
// 首页还是扫描器的时候,筛选条件写在 `/` 的查询串里(`/?minUsd=50000&hours=6`),这样的链接
// 被收藏过、发过。扫描器搬到 `/trades` 之后,带着这些参数来的 `/` 原样转到 `/trades`,
// 打开的还是同一张表。不带参数的 `/` 是仪表盘。
//
// 只认扫描器自己的参数名;别的参数(比如推广链接上的 utm_*)不会触发跳转,但跳转时原样带上。
// 仪表盘以后要往地址栏里写状态,别用这几个名字。
//
// 跳转在 proxy.ts 里发(页面流式渲染开始之前,发得出真正的 307);这个文件只有规则,
// 不依赖任何别的模块,进得了 proxy 的包。

/** 扫描器写进地址栏的参数(app/trades/page.tsx 的 buildQueryString 那一段)。 */
export const SCAN_PARAM_KEYS = [
  "minUsd",
  "side",
  "hours",
  "minPrice",
  "maxPrice",
  "maxAgeDays",
  "sort",
  "dir",
] as const;

/** 带着扫描器参数的 `/` 该转去哪;不带的返回 null(留在仪表盘)。 */
export function legacyScanRedirect(search: URLSearchParams): string | null {
  if (!SCAN_PARAM_KEYS.some((k) => search.has(k))) return null;
  return `/trades?${search.toString()}`;
}
