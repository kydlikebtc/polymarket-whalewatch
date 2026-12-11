// 网页应用(PWA)的配色(下一轮脑暴 W14):清单(app/manifest.ts)和图标(app/api/pwa-icon)共用。
// 不走 globals.css 的令牌:清单和图标在页面之外,系统读的是写死的颜色值。

export const PWA_COLORS = {
  /** 图标底色和浏览器标题栏的颜色(深蓝,就是浅色主题的主文字色 --ww-text)。 */
  ink: "#081d35",
  /** 图标上那道浪。 */
  accent: "#00a186",
  /** 图标上的字。 */
  text: "#ffffff",
  /** 从主屏幕打开时,页面画出来之前的底色。 */
  background: "#ffffff",
} as const;
