// 保存的机会榜筛选(Y23 / T14,2026-12-17)里浏览器和服务端都要用的纯规则:有哪几个预设、筛选参数
// 怎么读写、打开一条保存的筛选去哪个地址、哪几个预设能变成提醒规则以及预填什么。
// 这个文件不引服务端代码(机会榜页面和个人页都在浏览器里用它)。预设列表和 lib/opportunities.ts 的
// OPP_PRESETS 一致,测试守着。

import {
  DEFAULT_FILTER_MIN_USD,
  FILTER_CAT_ALL,
  FILTER_CAT_MAX_LEN,
  FILTER_CAT_OTHER,
  FILTER_MIN_USD_CHOICES,
  type FilterMinUsd,
} from "./siteFilterRules";

export const SCREEN_PRESETS = [
  "smartBuying",
  "smartVsOutside",
  "tailYield",
  "follow",
] as const;
export type ScreenPreset = (typeof SCREEN_PRESETS)[number];

/** 每人最多保存几条。 */
export const SCREEN_LIMIT = 10;
/** 名字最长几个字。 */
export const SCREEN_NAME_MAX = 60;

/** 地址栏里预设的写法(机会榜页面的 ?p=)。 */
export const PRESET_URL_PARAM: Record<ScreenPreset, string> = {
  smartBuying: "smart-buying",
  smartVsOutside: "smart-vs-outside",
  tailYield: "tail-yield",
  follow: "follow",
};

/** 一条保存的筛选记下的参数:机会榜顶上全局筛选条的三样。 */
export interface ScreenParams {
  /** gamma 品类名、FILTER_CAT_OTHER,或 null = 全部品类。 */
  cat: string | null;
  min: FilterMinUsd;
  watch: boolean;
}

export interface SavedScreen {
  id: number;
  name: string;
  preset: ScreenPreset;
  params: ScreenParams;
  createdAt: number;
  updatedAt: number;
}

export const isScreenPreset = (v: unknown): v is ScreenPreset =>
  typeof v === "string" && (SCREEN_PRESETS as readonly string[]).includes(v);

/**
 * 把存进库里的 / 请求里带来的参数读成 ScreenParams。认不出来的一样按默认读,不报错:
 * 参数只是「打开时的样子」,读错一样不该让整条保存的筛选打不开。
 */
export function parseScreenParams(raw: unknown): ScreenParams {
  const o =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const cat =
    typeof o.cat === "string" &&
    o.cat.trim() !== "" &&
    o.cat.trim() !== FILTER_CAT_ALL &&
    o.cat.trim().length <= FILTER_CAT_MAX_LEN
      ? o.cat.trim()
      : null;
  const min = (FILTER_MIN_USD_CHOICES as readonly number[]).includes(
    o.min as number,
  )
    ? (o.min as FilterMinUsd)
    : DEFAULT_FILTER_MIN_USD;
  return { cat, min, watch: o.watch === true };
}

/** 打开一条保存的筛选:机会榜的地址。品类写全(cat=all),免得本机记着的筛选盖掉它。 */
export function screenHref(preset: ScreenPreset, p: ScreenParams): string {
  const q = new URLSearchParams();
  q.set("p", PRESET_URL_PARAM[preset]);
  q.set("cat", p.cat ?? FILTER_CAT_ALL);
  q.set("min", String(p.min));
  if (p.watch) q.set("watch", "1");
  return `/opportunities?${q.toString()}`;
}

/**
 * 变成规则:哪几个预设能映射到现有的规则类型。
 * - 聪明钱在买 → 大额成交 + 聪明钱共识(品类、最低金额照筛选填)。
 * - 临近结算的高年化 → 1 小时异动,只提醒下跌(品类照筛选填,最低金额按市场 24h 成交算)。
 *   这条规则扫的是按成交排的前 1,000 个市场,不只是机会榜上的那几个:预填表单上写明。
 * - 聪明钱和外面反着、可跟的单子:还没有对应的规则类型,按钮置灰。
 */
export const SCREEN_RULE_BLOCKED: Partial<
  Record<ScreenPreset, [zh: string, en: string]>
> = {
  smartVsOutside: [
    "还没有「聪明钱和外面反着」的提醒类型：这一栏的读数每 30 分钟才算一次，只覆盖结算风险范围里的市场。",
    "There is no alert type for smart money against the rest yet: this reading is computed every 30 minutes and covers only the markets in the settlement-risk scope.",
  ],
  follow: [
    "可跟的单子已经能在「大额成交」规则里勾「只收可跟」订阅，不用再存成另一条。",
    'Followable calls can already be subscribed to with "Only followable calls" on a large-trade rule.',
  ],
};

export interface ScreenRuleDraft {
  name: string;
  kinds: string[];
  categories: string[];
  minUsd: number;
  moveDirection?: "down";
}

export function screenRuleDraft(
  s: Pick<SavedScreen, "name" | "preset" | "params">,
): ScreenRuleDraft | null {
  const categories =
    s.params.cat && s.params.cat !== FILTER_CAT_OTHER ? [s.params.cat] : [];
  if (s.preset === "smartBuying") {
    return {
      name: s.name,
      kinds: ["large", "consensus"],
      categories,
      minUsd: s.params.min,
    };
  }
  if (s.preset === "tailYield") {
    return {
      name: s.name,
      kinds: ["price_move"],
      categories,
      minUsd: s.params.min,
      moveDirection: "down",
    };
  }
  return null;
}

/** 预填规则表单的地址(个人页 → 监控规则)。不能映射的预设给 null。 */
export function screenRuleHref(
  s: Pick<SavedScreen, "name" | "preset" | "params">,
): string | null {
  const d = screenRuleDraft(s);
  if (!d) return null;
  const q = new URLSearchParams({
    tab: "monitoring",
    from: "screen",
    name: d.name,
    kinds: d.kinds.join(","),
  });
  if (d.categories.length) q.set("cats", d.categories.join(","));
  q.set("min", String(d.minUsd));
  if (d.moveDirection) q.set("dir", d.moveDirection);
  return `/me?${q.toString()}`;
}

/**
 * 监控规则表单读预填(screenRuleHref 写的那几样)。不是从保存的筛选来的地址给 null,
 * 表单照旧按 kind / wallet / market 预填。种类只认 allowedKinds 里的。
 */
export function ruleDraftFromSearch(
  search: URLSearchParams,
  allowedKinds: readonly string[],
): ScreenRuleDraft | null {
  if (search.get("from") !== "screen") return null;
  const kinds = (search.get("kinds") ?? "")
    .split(",")
    .filter((k) => allowedKinds.includes(k));
  if (!kinds.length) return null;
  const name = (search.get("name") ?? "").trim().slice(0, 80);
  const categories = (search.get("cats") ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c !== "" && c.length <= 80)
    .slice(0, 20);
  const min = Number(search.get("min"));
  const out: ScreenRuleDraft = {
    name: name || "机会榜筛选",
    kinds,
    categories,
    minUsd: Number.isFinite(min) && min >= 0 && min <= 1e12 ? min : 0,
  };
  if (search.get("dir") === "down") out.moveDirection = "down";
  return out;
}

/** 预设的名字(和机会榜页面上的一样),个人页列表用。 */
export const SCREEN_PRESET_LABEL: Record<
  ScreenPreset,
  [zh: string, en: string]
> = {
  smartBuying: [
    "聪明钱在买，价格还没走远",
    "Smart money buying, price hasn't run",
  ],
  smartVsOutside: [
    "聪明钱和池外持有人方向相反",
    "Smart money vs holders outside the pool",
  ],
  tailYield: ["临近结算的高年化", "High yield near resolution"],
  follow: ["可跟的提醒最多", "Most followable alerts"],
};
