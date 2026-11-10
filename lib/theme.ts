// 主题偏好:跟随系统(默认)、浅色、深色。纯函数,服务端(layout 读 cookie)
// 和客户端(顶栏的切换)共用同一份,两边不会各认一套取值。
//
// 分工:
//   - 跟随系统时 <html> 上**不写** data-theme,由 globals.css 里的
//     `@media (prefers-color-scheme: dark)` 决定;系统在白天和夜里自动换,
//     页面跟着换,不需要任何脚本。
//   - 访客在顶栏选了浅色或深色,才写 cookie,服务端下次直接把
//     data-theme 渲染在 <html> 上 —— 首帧就是对的,不闪。
//   - 语言用的也是这个办法(lib/i18n/core.ts 的 LANG_COOKIE)。

export const THEME_COOKIE = "ww_theme";

export type ThemePref = "system" | "light" | "dark";

/** 菜单里的顺序:默认项在最前。 */
export const THEME_PREFS: readonly ThemePref[] = ["system", "light", "dark"];

/** cookie 值 → 偏好。只认 light / dark;没有、空串、乱写的值一律跟随系统。 */
export function pickTheme(cookieVal: string | null | undefined): ThemePref {
  return cookieVal === "light" || cookieVal === "dark" ? cookieVal : "system";
}

/** <html data-theme> 的取值。跟随系统时返回 undefined(不渲染这个属性)。 */
export function themeAttr(pref: ThemePref): "light" | "dark" | undefined {
  return pref === "system" ? undefined : pref;
}

/**
 * 写进 document.cookie 的那一串。跟随系统 = 把 cookie 删掉,而不是存一个
 * "system":这样没选过的访客和选回「跟随系统」的访客是同一种状态。
 */
export function themeCookie(pref: ThemePref): string {
  return pref === "system"
    ? `${THEME_COOKIE}=; path=/; max-age=0; samesite=lax`
    : `${THEME_COOKIE}=${pref}; path=/; max-age=31536000; samesite=lax`;
}

/** 从 document.cookie 那一整串里取一个 cookie 的值;没有这个 cookie 是 undefined。 */
export function cookieValue(
  cookieString: string,
  name: string,
): string | undefined {
  for (const part of cookieString.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
