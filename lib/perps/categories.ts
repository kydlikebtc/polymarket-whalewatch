// 永续品种的品类（Y6，T27）。客户端可用：不读库。
//
// 上游的品种信息（info/instruments）自带品类：crypto / equity / commodity / index（docs.polymarket.com，
// 2026-12-17 读）。原计划的五类比上游多一个 Pre-IPO（未上市公司）：上游把它们归在 equity 里，所以这里只存
// 一份 Pre-IPO 名单（按 base_asset，大写），其余照上游。上游给了新的品类、或者还没读到品种信息的，归「其他」，
// 管理页「行情快照」卡上提示有几个没分类的品种。
//
// Pre-IPO 名单目前是空的：开发容器连不上永续接口、运行机停着，没有一份真实的品种清单可以核对，不凭记忆填。
// 拿到真实清单后在这里加，加的时候同步改测试。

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

/** 未上市公司的 base_asset（大写）。见文件头：拿到真实清单之前是空的。 */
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
