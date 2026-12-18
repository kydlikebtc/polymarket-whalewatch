// 永续品种的品类（Y6，T27）。客户端可用：不读库。
//
// 上游的品种信息（info/instruments）自带品类。12-18 用网页读取工具读了一次真接口（89 个品种）：品类有
// index / commodity / crypto / equity / pre_ipo 五种，其中 pre_ipo 的 8 个（OpenAI、Stripe 这类未上市公司）
// 都是 isolated_only。T27 时只有文档里的四种，以为 Pre-IPO 归在 equity 里，所以留了一份按 base_asset 的名单；
// 现在上游自己给 pre_ipo，名单只作兜底（上游哪天把它们改回 equity 时用），仍是空的。
// 上游给了新的品类、或者还没读到品种信息的，归「其他」，管理页「行情快照」卡上提示有几个没分类的品种。

export const PERPS_CATEGORIES = [
  "crypto",
  "equity",
  "preipo",
  "commodity",
  "index",
  "other",
] as const;
export type PerpsCategory = (typeof PERPS_CATEGORIES)[number];

/** 中文是字典键；英文在 lib/i18n/dict/perps.ts。 */
export const PERPS_CATEGORY_LABEL: Record<PerpsCategory, string> = {
  crypto: "加密",
  equity: "美股",
  preipo: "Pre-IPO",
  commodity: "商品",
  index: "指数",
  other: "其他",
};

/** 未上市公司的 base_asset（大写）。兜底用，见文件头；上游的 pre_ipo 品类优先。 */
export const PRE_IPO_BASE_ASSETS: ReadonlySet<string> = new Set<string>([]);

const UPSTREAM: Record<string, PerpsCategory> = {
  crypto: "crypto",
  equity: "equity",
  equities: "equity",
  stock: "equity",
  commodity: "commodity",
  commodities: "commodity",
  index: "index",
  indices: "index",
  pre_ipo: "preipo",
  "pre-ipo": "preipo",
  preipo: "preipo",
};

/** 上游品类 + base_asset → 本站品类。 */
export function perpsCategoryOf(
  upstream: string | null | undefined,
  baseAsset: string | null | undefined,
): PerpsCategory {
  const base = (baseAsset ?? "").trim().toUpperCase();
  if (base && PRE_IPO_BASE_ASSETS.has(base)) return "preipo";
  const c = UPSTREAM[(upstream ?? "").trim().toLowerCase()];
  return c ?? "other";
}

/** 没分到四个上游品类里的（管理页提示用）：上游品类认不出来，或者还没读到品种信息。 */
export function isUncategorized(upstream: string | null | undefined): boolean {
  return UPSTREAM[(upstream ?? "").trim().toLowerCase()] == null;
}
