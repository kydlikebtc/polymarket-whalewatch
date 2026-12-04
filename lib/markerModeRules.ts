// 市场卡复盘图和 K 线上大额标记的两种画法（拆单聚合 S19，P17）。
//
// 按合单（order）：大额和聪明钱的标记一张合单一个（同一钱包、同一结果、同一方向的连续成交，见
// lib/orders/sessionize.ts），画在首笔成交的时刻，价格是均价，大小按合计。逐笔（fill）：每笔告警
// 一个，和改动之前一样。共识、同批新钱包和拆单累计的标记两种画法都不变。
//
// 接口的 markers 参数不带是逐笔，响应和改动之前逐字节相同。站内两个接口（复盘、K 线）认不出来答
// 400；对外的复盘照这个端点 view 参数一直以来的做法，非法值回落默认。
//
// 页面默认按合单画（S19 的本意）。访客切回逐笔后记在这台设备上（ww.markers），不写进地址栏。
//
// 这个文件不依赖任何别的模块：页面（浏览器）和接口（服务端验参数）读同一份。

export const MARKER_MODES = ["fill", "order"] as const;
export type MarkerMode = (typeof MARKER_MODES)[number];

/** 接口不带参数时：逐笔（和改动之前一样）。 */
export const DEFAULT_MARKER_MODE: MarkerMode = "fill";
/** 页面上没选过时：按合单。 */
export const PAGE_MARKER_MODE: MarkerMode = "order";

/** 接口参数名。 */
export const MARKERS_PARAM = "markers";
/** 本机记选择的那个键。 */
export const MARKERS_STORE_KEY = "ww.markers";

/**
 * 按合单画时，读提醒行的上限是标记上限的几倍：先归并再截断，同样的标记上限能覆盖更长的时间。
 * 读满了照旧标 capped。
 */
export const MARKER_READ_FACTOR = 10;

/** 接口的 markers 参数：不带是默认（逐笔）；带了认不出来是 null。 */
export function parseMarkersParam(raw: string | null): MarkerMode | null {
  if (raw == null) return DEFAULT_MARKER_MODE;
  return (MARKER_MODES as readonly string[]).includes(raw)
    ? (raw as MarkerMode)
    : null;
}

/** 本机记着的：没有、读坏了都按页面的默认（按合单）。 */
export function parseStoredMarkers(raw: string | null | undefined): MarkerMode {
  return raw === "fill" || raw === "order" ? raw : PAGE_MARKER_MODE;
}
