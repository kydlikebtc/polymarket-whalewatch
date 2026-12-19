// 无障碍体检（Z12，scripts/a11y/axe-pages.mjs）查的页面和主题。单独一个文件，测试能读它而不启动浏览器。

/** 15 个主要页面：导航里每组的头几个，加首页、文档和开发者页。 */
export const PAGES = [
  "/",
  "/markets",
  "/events",
  "/rewards",
  "/heatmap",
  "/oi",
  "/flow",
  "/trades",
  "/whales",
  "/holdings",
  "/record",
  "/perps",
  "/perps/liquidations",
  "/docs",
  "/developers",
];

/** 中英文 × 亮暗主题（站点读 ww_lang、ww_theme 两个 cookie，服务端渲染就按它出）。 */
export const VARIANTS = [
  { name: "zh-light", lang: "zh", theme: "light" },
  { name: "zh-dark", lang: "zh", theme: "dark" },
  { name: "en-light", lang: "en", theme: "light" },
  { name: "en-dark", lang: "en", theme: "dark" },
];
