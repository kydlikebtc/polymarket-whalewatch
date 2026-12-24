// 双语化核心(同构零依赖):中文原文即字典键。
//
// 机制(设计文档 2026-08-17-i18n-design.md):t("已结算胜率") 在 zh 下原样
// 返回,在 en 下查字典,**缺译回退中文** —— 永不空串,覆盖率可增量补齐。
// 带变量模板走占位符:t("共 {n} 笔", { n }),中英模板都做插值。
import { LANG_HEADER } from "./paths";

export type Lang = "zh" | "en";

export const LANG_COOKIE = "ww_lang";

export type TParams = Record<string, string | number>;

export function interpolate(tpl: string, params?: TParams): string {
  if (!params) return tpl;
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m,
  );
}

export function translate(
  dict: Record<string, string>,
  lang: Lang,
  zh: string,
  params?: TParams,
): string {
  const tpl = lang === "en" ? (dict[zh] ?? zh) : zh;
  return interpolate(tpl, params);
}

/**
 * 语言判定:cookie 显式值优先;首访无 cookie 按 Accept-Language —— 列了中文而且排在英文前面
 * (或没列英文)给中文;没列中文的一律英文,法文、德文浏览器也是(2026-12-24 之前给中文)。
 * 什么都没说的(爬虫、curl)给中文:不带 /en 的网址是中文版的正本。
 */
export function pickLang(
  cookieVal: string | undefined,
  acceptLanguage: string | null | undefined,
): Lang {
  if (cookieVal === "en" || cookieVal === "zh") return cookieVal;
  const al = (acceptLanguage ?? "").toLowerCase();
  const iEn = al.indexOf("en");
  const iZh = al.indexOf("zh");
  if (iZh < 0) return /[a-z]{2}/.test(al) ? "en" : "zh";
  return iEn >= 0 && iEn < iZh ? "en" : "zh";
}

/** 一次请求的语言:英文网址(proxy.ts 写的请求头)一律英文,其余按 pickLang。 */
export function requestLang(
  cookieVal: string | undefined,
  headers: { get(name: string): string | null },
): Lang {
  return headers.get(LANG_HEADER) === "en"
    ? "en"
    : pickLang(cookieVal, headers.get("accept-language"));
}
