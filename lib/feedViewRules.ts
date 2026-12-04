// 「按成交、按订单」两种视图的规则（拆单聚合 S18，P16）。
//
// 成交页（/trades）和鲸鱼动态（首页、品类页共用的那一栏）各有一个切换，默认按成交：一行一笔，和
// 改动之前一样。按订单时一行一张合单（同一钱包、同一结果、同一方向的连续成交，见
// lib/orders/sessionize.ts）。
//
// 选择写在地址栏里（?view=order，默认的不写），也记在这台设备上，做法和全站筛选相同：地址栏里
// 带了就听地址栏的并且记下来，没带就用记着的；地址栏和记着的值认不出来都按默认。两个接口的
// view 参数认不出来答 400，不悄悄换成默认值。
//
// 这个文件不依赖任何别的模块：页面（浏览器）和接口（服务端验参数）读同一份。

export const FEED_VIEWS = ["fill", "order"] as const;
export type FeedView = (typeof FEED_VIEWS)[number];
export const DEFAULT_FEED_VIEW: FeedView = "fill";

/** 地址栏和接口里的参数名。 */
export const FEED_VIEW_PARAM = "view";
/** 本机记选择的那个键。 */
export const FEED_VIEW_STORE_KEY = "ww.view";

/** 接口的 view 参数：不带是默认；带了认不出来是 null（接口答 400）。 */
export function parseViewParam(raw: string | null): FeedView | null {
  if (raw == null) return DEFAULT_FEED_VIEW;
  return (FEED_VIEWS as readonly string[]).includes(raw)
    ? (raw as FeedView)
    : null;
}

/** 地址栏：没带返回 null（用记着的）；带了认不出来按默认。 */
export function viewFromSearch(search: URLSearchParams): FeedView | null {
  if (!search.has(FEED_VIEW_PARAM)) return null;
  return parseViewParam(search.get(FEED_VIEW_PARAM)) ?? DEFAULT_FEED_VIEW;
}

/** 本机记着的：没有、读坏了都按默认。 */
export function parseStoredView(raw: string | null | undefined): FeedView {
  return raw == null
    ? DEFAULT_FEED_VIEW
    : (parseViewParam(raw) ?? DEFAULT_FEED_VIEW);
}

/** 写回地址栏的那一项：默认的不写。 */
export function viewEntry(view: FeedView): [key: string, value: string | null] {
  return [FEED_VIEW_PARAM, view === DEFAULT_FEED_VIEW ? null : view];
}
