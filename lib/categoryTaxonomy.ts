// 事件标签 → 本站的品类(一级 + 二级)。纯函数,没有依赖。
//
// 一级品类只有 PRIMARY_CATEGORIES 这十几个。gamma 的 `category` 字段多半是空的,真正的分类在
// 事件的标签里,标签是开放集合:有的事件一个一级标签都没有,只有「Iran」「putin」「Oil」这样的
// 主题。2026-12-24 之前这种事件拿第一个标签当品类,品类页上就多出「Iran」「Iran Regime」
// 「putin」「Cuba」这样只有一两个市场的品类(下一轮优化 R4)。现在按 LABEL_ALIASES 归到一级品类,
// 主题放进二级;对照表里也没有的标签归「其他」,原来的标签记在 event_category.category_raw,
// 补了对照表以后可以重新归(lib/categoryMigration.ts)。

export const PRIMARY_CATEGORIES = [
  "Politics",
  "Elections",
  "Sports",
  "Esports",
  "Crypto",
  "Economy",
  "Finance",
  "Business",
  "Tech",
  "Science",
  "Pop Culture",
  "Culture",
  "World",
  "Weather",
] as const;

// 二级分类白名单(2026-08-13,设计见 docs/plans/2026-08-13-event-
// subcategory-design.md §1)。为什么是白名单而不是「取第一个非主类标签」:
// 真机实测 tags 顺序不可靠(MLB 是 ['Sports','Games','MLB','baseball'] 主类
// 反而在前)且噪音标签是开放集合('Games'/'Weekly'/'Recurring'/'Earn 4%'…),
// 黑名单挡不完 —— 只有精选白名单能保证二级永远是「读者认识的联盟/资产/
// 主题」。联赛级标签(UCL/FA Cup/Leagues Cup)刻意不进:让它落到
// 'Soccer',三级粒度在当前样本量下没有胜率解释力。派生规则:按 tags 原始
// 顺序扫描、跳过与一级同名的标签、命中白名单的第一个即二级;无命中 = ''
// (known-none,诚实置空,绝不落噪音)。税法随数据增长,补条目即可。
const SUBCATEGORIES = new Set([
  // 体育联盟/项目(用户点名的重灾区:NBA 与足球的胜率分布差异巨大)
  "NBA",
  "WNBA",
  "NFL",
  "MLB",
  "NHL",
  "Soccer",
  "Tennis",
  "Golf",
  "Boxing",
  "MMA",
  "UFC",
  "F1",
  "Formula 1",
  "Cricket",
  "Rugby",
  "College Football",
  "College Basketball",
  // 电竞(CS2 类事件的 primary 是 Sports —— PRIMARY_CATEGORIES 里 Sports
  // 先于 Esports;专名标签实测排在 Esports 前,单遍扫描自然取到最细的)
  "Esports",
  "CS2",
  "League of Legends",
  "Dota 2",
  "Valorant",
  // 加密资产
  "Bitcoin",
  "Ethereum",
  "Solana",
  "XRP",
  "Dogecoin",
  // 政治
  "Geopolitics",
]);

type Alias = readonly [category: string, subcategory: string];

/** 一组标签归到同一个一级品类、同一个二级(没有二级写 "")。标签一律小写。 */
const group = (
  category: (typeof PRIMARY_CATEGORIES)[number],
  subcategory: string,
  labels: readonly string[],
): [string, Alias][] => labels.map((l) => [l, [category, subcategory]]);

/** 没有一级标签的事件:认得的主题标签归哪里。键是小写的标签名。 */
const LABEL_ALIASES: ReadonlyMap<string, Alias> = new Map<string, Alias>([
  // ---- 国际
  ...group("World", "Geopolitics", ["geopolitics", "foreign policy"]),
  ...group("World", "Iran", ["iran", "iran regime", "khamenei"]),
  ...group("World", "Israel", [
    "israel",
    "gaza",
    "hamas",
    "hezbollah",
    "netanyahu",
  ]),
  ...group("World", "Ukraine", [
    "ukraine",
    "ukraine & russia",
    "ukraine peace deal",
    "zelensky",
    "zelenskyy",
  ]),
  ...group("World", "Russia", ["russia", "putin"]),
  ...group("World", "China", ["china", "xi jinping"]),
  ...group("World", "Cuba", ["cuba"]),
  ...group("World", "Venezuela", ["venezuela", "maduro"]),
  ...group("World", "Middle East", [
    "middle east",
    "syria",
    "yemen",
    "houthis",
    "lebanon",
    "iraq",
    "saudi arabia",
    "turkey",
    "qatar",
  ]),
  ...group("World", "", [
    "world affairs",
    "taiwan",
    "north korea",
    "south korea",
    "japan",
    "india",
    "pakistan",
    "europe",
    "eu",
    "uk",
    "france",
    "germany",
    "canada",
    "mexico",
    "brazil",
    "argentina",
    "greenland",
    "nato",
    "un",
    "war",
    "military",
    "ceasefire",
  ]),
  // ---- 政治、选举
  ...group("Politics", "Trump", [
    "trump",
    "donald trump",
    "trump presidency",
    "trump cabinet",
  ]),
  ...group("Politics", "", [
    "us politics",
    "u.s. politics",
    "us government",
    "government shutdown",
    "white house",
    "congress",
    "senate",
    "house",
    "supreme court",
    "scotus",
    "courts",
    "immigration",
    "epstein",
    "biden",
    "vance",
    "jd vance",
    "newsom",
    "mamdani",
  ]),
  ...group("Elections", "", [
    "us election",
    "us elections",
    "primaries",
    "midterms",
    "global elections",
    "world elections",
  ]),
  // ---- 金融、经济、商业
  ...group("Finance", "Oil", ["oil", "crude oil"]),
  ...group("Finance", "Gold", ["gold"]),
  ...group("Finance", "Stocks", [
    "stocks",
    "equities",
    "stock market",
    "earnings",
    "ipo",
    "ipos",
  ]),
  ...group("Finance", "", [
    "commodities",
    "silver",
    "indices",
    "indicies",
    "s&p 500",
    "spx",
    "nasdaq",
    "forex",
  ]),
  ...group("Economy", "Fed", [
    "fed",
    "fed rates",
    "federal reserve",
    "jerome powell",
    "interest rates",
  ]),
  ...group("Economy", "", [
    "inflation",
    "cpi",
    "gdp",
    "jobs report",
    "unemployment",
    "recession",
    "tariffs",
    "trade war",
    "macro indicators",
    "economic policy",
    "treasuries",
  ]),
  ...group("Business", "", ["companies", "ceos", "acquisitions", "mergers"]),
  // ---- 科技、科学、天气
  ...group("Tech", "AI", [
    "ai",
    "artificial intelligence",
    "openai",
    "chatgpt",
    "deepseek",
    "xai",
    "grok",
  ]),
  ...group("Tech", "", [
    "technology",
    "big tech",
    "apple",
    "google",
    "microsoft",
    "tesla",
    "nvidia",
  ]),
  ...group("Science", "", [
    "climate & science",
    "climate",
    "space",
    "spacex",
    "nasa",
    "health",
    "pandemics",
    "medicine",
    "math",
    "earthquakes",
  ]),
  ...group("Weather", "", [
    "hurricane",
    "hurricanes",
    "temperature",
    "daily temperature",
    "highest temperature",
    "global temp",
  ]),
  // ---- 文娱
  ...group("Culture", "", [
    "entertainment",
    "movies",
    "film",
    "box office",
    "music",
    "tv",
    "netflix",
    "awards",
    "oscars",
    "grammys",
    "emmys",
    "golden globes",
    "celebrities",
    "youtube",
    "mrbeast",
    "taylor swift",
    "elon musk",
    "elon tweets",
    "tweet markets",
    "mentions",
    "mention markets",
    "eurovision",
    "reality tv",
    "video games",
    "gta vi",
  ]),
  // ---- 体育、电竞。「Games」是体育赛事盘自带的标签(['Sports','Games','MLB',…])
  ...group("Sports", "", [
    "games",
    "olympics",
    "motorsports",
    "nascar",
    "chess",
    "football",
    "basketball",
    "baseball",
    "hockey",
  ]),
  ...group("Sports", "Soccer", [
    "epl",
    "premier league",
    "la liga",
    "serie a",
    "bundesliga",
    "ligue 1",
    "ucl",
    "champions league",
    "fifa world cup",
    "world cup",
  ]),
  ...[
    "NBA",
    "WNBA",
    "NFL",
    "MLB",
    "NHL",
    "Soccer",
    "Tennis",
    "Golf",
    "Boxing",
    "MMA",
    "UFC",
    "F1",
    "Formula 1",
    "Cricket",
    "Rugby",
    "College Football",
    "College Basketball",
  ].flatMap((l) => group("Sports", l, [l.toLowerCase()])),
  ...group("Esports", "CS2", ["cs2", "counter-strike", "counter strike 2"]),
  ...["League of Legends", "Dota 2", "Valorant"].flatMap((l) =>
    group("Esports", l, [l.toLowerCase()]),
  ),
  // ---- 加密
  ...["Bitcoin", "Ethereum", "Solana", "XRP", "Dogecoin"].flatMap((l) =>
    group("Crypto", l, [l.toLowerCase()]),
  ),
  ...group("Crypto", "", [
    "crypto prices",
    "up or down",
    "airdrops",
    "memecoins",
    "defi",
    "stablecoins",
    "nft",
    "pre-market",
    "microstrategy",
    "binance",
    "coinbase",
    "hyperliquid",
  ]),
]);

const PRIMARY_BY_LOWER = new Map(
  PRIMARY_CATEGORIES.map((c) => [c.toLowerCase(), c as string]),
);

const aliasOf = (label: string): Alias | undefined =>
  LABEL_ALIASES.get(label.trim().toLowerCase());

export interface TagTaxonomy {
  /** 一级品类;"" 是标签里没有一个认得的(页面上写「其他」)。 */
  category: string;
  /** 二级;没有是 ""。 */
  subcategory: string;
  /** 决定了这个品类的原始标签(不认得的写第一个):标签里没有一级品类时才有。 */
  raw?: string;
}

/**
 * 标签名 → 一级 + 二级(二级没有为 "")。一个标签都没有 → null(调用方按
 * known-none 处理)。批量分类(fetchEventCategories)与事件页(lib/eventView.ts)
 * 共用这一条派生,同一个事件在两处不会分到两个类。
 *
 * 标签里有一级品类的,按 PRIMARY_CATEGORIES 的先后取第一个(2026-08-13 起没变过);没有的,
 * 按标签顺序取第一个在 LABEL_ALIASES 里的;一个都不认得的品类是 ""。
 */
export function taxonomyFromLabels(labels: string[]): TagTaxonomy | null {
  const first = labels.find((l) => l !== "");
  if (first === undefined) return null;
  const primary = PRIMARY_CATEGORIES.find((c) => labels.includes(c));
  const listed = labels.find((l) => l !== primary && SUBCATEGORIES.has(l));
  if (primary) {
    return { category: primary, subcategory: listed ?? "" };
  }
  for (const l of labels) {
    const alias = aliasOf(l);
    if (alias) {
      return { category: alias[0], subcategory: listed ?? alias[1], raw: l };
    }
  }
  return { category: "", subcategory: listed ?? "", raw: first };
}

/**
 * 一个品类名写成本站的一级品类:不分大小写(「politics」→「Politics」),旧的原始标签按对照表
 * 换过来(「Iran」→「World」);不认得的原样返回。
 */
export function canonicalCategory(name: string): string {
  const key = name.trim().toLowerCase();
  return PRIMARY_BY_LOWER.get(key) ?? aliasOf(key)?.[0] ?? name;
}

/**
 * 规则里写的品类(手打的,逗号分隔)里有没有这个事件的品类。没有品类的事件碰到写了品类的
 * 规则一律不算。两边都先归到一级品类:以前存下的「Iran」对得上现在的「World」,小写的
 * 「politics」对得上「Politics」。
 */
export function categoryListed(
  list: readonly string[],
  category: string | null | undefined,
): boolean {
  if (!category) return false;
  const want = canonicalCategory(category).toLowerCase();
  return list.some((c) => canonicalCategory(c).toLowerCase() === want);
}
