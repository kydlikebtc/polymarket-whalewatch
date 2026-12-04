// 大单资金流「按单笔、按合单」两种口径的规则(拆单聚合 S24,P22)。
//
// 鲸鱼排行页的「大单金额分档」和资金流向页的大单读数(指标条前两张、走势图的大单那一层)
// 各有一个切换,默认按单笔:一笔成交算一笔,和改动之前一样。按合单时,同一钱包、同一结果、
// 同一方向、间隔不超过合单引擎配置的几笔并成一张(lib/orders/sessionize.ts),按合计分档,
// 整张归到首笔所在的小时(lib/flowBuckets.ts 写的 ord_* 列)。
//
// 选择写在地址栏里(?basis=order,默认的不写),也记在这台设备上,做法和全站筛选相同:地址栏
// 里带了就听地址栏的并且记下来,没带就用记着的;地址栏和记着的值认不出来都按默认。两个接口
// 的 basis 参数认不出来答 400,不悄悄换成默认值。
//
// 这个文件不依赖任何别的模块:页面(浏览器)和接口(服务端验参数)读同一份。

export const FLOW_BASES = ["fill", "order"] as const;
export type FlowBasis = (typeof FLOW_BASES)[number];
export const DEFAULT_FLOW_BASIS: FlowBasis = "fill";

/** 地址栏和接口里的参数名。 */
export const FLOW_BASIS_PARAM = "basis";
/** 本机记选择的那个键。 */
export const FLOW_BASIS_STORE_KEY = "ww.basis";

/** 接口的 basis 参数:不带是默认;带了认不出来是 null(接口答 400)。 */
export function parseBasisParam(raw: string | null): FlowBasis | null {
  if (raw == null) return DEFAULT_FLOW_BASIS;
  return (FLOW_BASES as readonly string[]).includes(raw)
    ? (raw as FlowBasis)
    : null;
}

/** 地址栏:没带返回 null(用记着的);带了认不出来按默认。 */
export function basisFromSearch(search: URLSearchParams): FlowBasis | null {
  if (!search.has(FLOW_BASIS_PARAM)) return null;
  return parseBasisParam(search.get(FLOW_BASIS_PARAM)) ?? DEFAULT_FLOW_BASIS;
}

/** 本机记着的:没有、读坏了都按默认。 */
export function parseStoredBasis(raw: string | null | undefined): FlowBasis {
  return raw == null
    ? DEFAULT_FLOW_BASIS
    : (parseBasisParam(raw) ?? DEFAULT_FLOW_BASIS);
}

/** 写回地址栏(和请求接口)的那一项:默认的不写。 */
export function basisEntry(
  basis: FlowBasis,
): [key: string, value: string | null] {
  return [FLOW_BASIS_PARAM, basis === DEFAULT_FLOW_BASIS ? null : basis];
}
