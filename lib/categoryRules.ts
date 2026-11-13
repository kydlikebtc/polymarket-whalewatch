import { FILTER_CAT_OTHER } from "./siteFilterRules";

// 品类看板(/category 和 /category/[slug],Coinglass 方向第三期 ② G23,2026-11-11)的规则:
// 品类在地址里叫什么、各块列几个。页面(浏览器)和接口共用;只依赖 lib/siteFilterRules.ts
// (它什么都不依赖),所以打进浏览器的包不会带上读库的代码。

/** 「近期结算」往回看几天。 */
export const CATEGORY_SETTLED_DAYS = 7;
/** 「近期结算」列几个(最新的在前)。 */
export const CATEGORY_SETTLED_ROWS = 8;
/** 「聪明钱持仓」列几个市场。 */
export const CATEGORY_SMART_ROWS = 8;
/** 品类小倍图(图表化 V14):每张小卡画近几个 UTC 日的成交、近几天每个整点的未平仓量。 */
export const CATEGORY_MULTIPLES_VOL_DAYS = 30;
export const CATEGORY_MULTIPLES_OI_DAYS = 7;
/** 地址里的品类名最长多少个字:再长的不是本站给的链接,直接当成没有这个品类。 */
export const CATEGORY_SLUG_MAX_LEN = 60;

/**
 * 品类在地址里叫什么:筛选里的品类名(gamma 的品类名,或 FILTER_CAT_OTHER)转成小写,
 * 字母和数字以外的连成一个「-」。「Pop Culture」→「pop-culture」,上游没给品类的 →
 * 「other」。gamma 的品类名都是英文词;万一整个名字没有一个字母或数字,用每个字的
 * 码位拼一个,保证还是一个固定的、能放进地址的名字。
 */
export function categorySlug(key: string): string {
  if (key === FILTER_CAT_OTHER) return FILTER_CAT_OTHER;
  const slug = key
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  if (slug !== "") return slug;
  return `c-${[...key].map((c) => (c.codePointAt(0) ?? 0).toString(16)).join("-")}`;
}

/** 一个品类的品类页。 */
export const categoryHref = (key: string): string =>
  `/category/${encodeURIComponent(categorySlug(key))}`;

/**
 * 地址里的品类名:去掉首尾空白,再照 categorySlug 的规矩写一遍(手敲的「Pop Culture」
 * 和「pop-culture」是同一页);空的、太长的是 null(不是本站给的链接)。
 */
export function parseCategorySlug(
  raw: string | null | undefined,
): string | null {
  const slug = (raw ?? "").trim();
  if (slug === "" || slug.length > CATEGORY_SLUG_MAX_LEN) return null;
  return categorySlug(slug.toLowerCase());
}

/**
 * 从一组品类里找地址对应的那一个。两个品类名转出同一个地址(「Pop Culture」和
 * 「Pop-Culture」)的时候要有个固定的说法:上游没给品类的那一组排第一,别的按名字排,
 * 先到先得。所以「other」永远是没给品类的那一组。
 */
export function findCategory<T extends { key: string }>(
  rows: readonly T[],
  slug: string,
): T | null {
  const ordered = [...rows].sort((a, b) =>
    a.key === FILTER_CAT_OTHER
      ? -1
      : b.key === FILTER_CAT_OTHER
        ? 1
        : a.key < b.key
          ? -1
          : a.key > b.key
            ? 1
            : 0,
  );
  return ordered.find((r) => categorySlug(r.key) === slug) ?? null;
}
