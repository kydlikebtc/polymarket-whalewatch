// 榜单上「还没有结果」的市场和「一场只列一行」(下一轮优化 R4,2026-12-24)。只有常数和纯函数,
// 没有依赖:服务端(lib/boardLists.ts、lib/opportunities.ts)和页面(浏览器)共用。
//
// 2026-12-24 线上的情况:异动榜 24 小时那一档前十名全部停在 0.05¢ 或 99.95¢,是打完了的比赛从
// 五五开走到结果,其中四行是同一场;机会榜「聪明钱在买,价格还没走远」40 行里 19 行的现价比聪明钱
// 均价低 10¢ 以上,多半是快输掉的一边。榜上的行是给人看「现在还能做什么」的,所以只列价格在
// 5¢ 到 95¢ 之间的市场,同一场比赛、同一个事件只留最靠前的一行。

/** 价格在这两头之外的市场当作差不多有结果了,异动榜、放量榜和机会榜不列。 */
export const LIVE_PRICE_MIN = 0.05;
export const LIVE_PRICE_MAX = 0.95;

const EPS = 1e-9;

/** 价格(任何一边的,0–1)在 5¢ 到 95¢ 之间。没有价格的不算。 */
export const inLivePriceBand = (price: number | null | undefined): boolean =>
  price != null &&
  price >= LIVE_PRICE_MIN - EPS &&
  price <= LIVE_PRICE_MAX + EPS;

interface EventRow {
  conditionId: string;
  eventSlug: string | null;
}

/**
 * 这一行属于哪一场、哪个事件。体育比赛的副盘在 Polymarket 是另一个事件,slug 是主盘的后面
 * 加一截(「elc-bbr-bir-2026-12-26-exact-score」「…-more-markets」),日期后面的那一截去掉。
 * 没有事件的市场自己算一个。
 */
export function matchKey(r: EventRow): string {
  return r.eventSlug
    ? r.eventSlug.replace(/(-\d{4}-\d{2}-\d{2})-[a-z-]+$/, "$1")
    : r.conditionId;
}

/**
 * 一场比赛、一个事件只留最靠前的一行。rows 已经排好了;`more` 是同一场里另外还有几行也够得上
 * 这张榜。顺序不变。
 */
export function onePerEvent<T extends EventRow>(
  rows: readonly T[],
): (T & { more: number })[] {
  const by = new Map<string, T & { more: number }>();
  for (const r of rows) {
    const key = matchKey(r);
    const lead = by.get(key);
    if (lead) lead.more += 1;
    else by.set(key, { ...r, more: 0 });
  }
  return [...by.values()];
}
