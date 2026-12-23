// README 截图:打开站点(默认官网),按下面的 SHOTS 表截图,中英文各一套,存进 docs/screenshots/<语言>/。
// 换了版面、要更新 README 里的图时跑它。只读公开页面,不登录。
//
// 用法(Playwright 不是本仓库的依赖,装在别处,把脚本拷过去跑):
//   mkdir -p /tmp/ww-shots && cd /tmp/ww-shots && npm init -y >/dev/null && npm i playwright@1
//   cp <仓库>/scripts/readme-screenshots.mjs . && OUT_DIR=<仓库>/docs/screenshots node readme-screenshots.mjs
// 可选:
//   第一个参数 / SITE       站点地址,默认 https://whalewatch.wired.fund(自己部署的填自己的)
//   CHROME_CHANNEL=chrome   用本机装的 Google Chrome,不用另下浏览器(否则先 npx playwright install chromium)
//   ONLY=dashboard,trades   只截这几张
//   LANGS=zh                只截一种语言
//   WALLET=0x… MARKET=0x…   钱包档案、市场卡截哪一个;不填就取鲸鱼排行、全市场总表里的第一个
// 截完建议压成 256 色 PNG 再提交(pngquant 256),文件小三分之二,看不出差别。
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const BASE = (
  process.argv[2] ??
  process.env.SITE ??
  "https://whalewatch.wired.fund"
).replace(/\/+$/, "");
const HOST = new URL(BASE).hostname;
const OUT =
  process.env.OUT_DIR ??
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "docs",
    "screenshots",
  );
const LANGS = (process.env.LANGS ?? "en,zh").split(",").filter(Boolean);
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;

// 首图是整个窗口(带顶栏),深浅各一张。功能图从 focus 那一块开始截,1120×700,README 里两列并排,
// 所以每张只留那一页最值得看的一块,不带顶栏和筛选条。focusText 用来在同类卡片里认出要的那张。
// link:先在 path 页找第一个匹配的链接,再打开它。
const SHOTS = [
  { name: "dashboard", path: "/", hero: true, themes: ["light", "dark"] },
  { name: "trades", path: "/trades", focus: ".scan-bubbles" },
  { name: "whales", path: "/whales", focus: ".wh-scatter" },
  { name: "holdings", path: "/holdings", focus: ".hold-map" },
  { name: "flow", path: "/flow", focus: ".kpi--four" },
  { name: "heatmap", path: "/heatmap", focus: ".hm-panel--map" },
  { name: "record", path: "/record", focus: ".rec-curve" },
  { name: "perps", path: "/perps", focus: ".kpi--four" },
  { name: "developers", path: "/developers", focus: "main h1" },
  {
    name: "wallet",
    path: process.env.WALLET ? `/wallet/${process.env.WALLET}` : "/whales",
    link: process.env.WALLET ? null : 'a[href^="/wallet/0x"]',
    focus: "main h1",
  },
  {
    name: "market",
    path: process.env.MARKET ? `/market/${process.env.MARKET}` : "/markets",
    link: process.env.MARKET ? null : 'a[href^="/market/0x"]',
    focus: "main .ds-card",
    focusText: /^01/,
  },
];
const HERO = { width: 1440, height: 900 };
const FRAME = { width: 1120, height: 700 };
const PAD = 14;

// 滚动条、闪烁的光标不进图。
const CLEAN_CSS = `
  ::-webkit-scrollbar { display: none !important; }
  html { scrollbar-width: none !important; }
  * { caret-color: transparent !important; }
`;

async function settle(page) {
  // 页面先给骨架,数据在浏览器里取;轮询和实时流会让 networkidle 等不到,所以只等一会儿。
  await page
    .waitForLoadState("networkidle", { timeout: 15000 })
    .catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector(".skeleton"), null, {
      timeout: 20000,
    })
    .catch(() => {});
  await page.addStyleTag({ content: CLEAN_CSS });
  await page.waitForTimeout(2500);
}

async function frameOf(page, shot) {
  let el = page.locator(shot.focus);
  if (shot.focusText) el = el.filter({ hasText: shot.focusText });
  const box = await el.first().boundingBox({ timeout: 15000 });
  if (!box) throw new Error(`${shot.focus} is not on the page`);
  const scrollY = await page.evaluate(() => window.scrollY);
  return { x: 0, y: Math.max(0, box.y + scrollY - PAD), ...FRAME };
}

async function shoot(browser, shot, lang, theme) {
  const ctx = await browser.newContext({
    viewport: shot.hero ? HERO : FRAME,
    deviceScaleFactor: 2,
    locale: lang === "en" ? "en-US" : "zh-CN",
    timezoneId: lang === "en" ? "UTC" : "Asia/Shanghai",
  });
  await ctx.addCookies(
    [
      { name: "ww_lang", value: lang },
      { name: "ww_theme", value: theme },
    ].map((c) => ({ ...c, domain: HOST, path: "/" })),
  );
  // 首页「三步上手」引导只给第一次来的人看,截图里不要。
  await ctx.addInitScript(() =>
    localStorage.setItem("ww.onboarding", JSON.stringify({ dismissed: true })),
  );
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + shot.path, { waitUntil: "load", timeout: 60000 });
    await settle(page);
    if (shot.link) {
      const href = await page
        .locator(shot.link)
        .first()
        .getAttribute("href", { timeout: 15000 });
      await page.goto(BASE + href, { waitUntil: "load", timeout: 60000 });
      await settle(page);
    }
    const file = path.join(
      OUT,
      lang,
      `${shot.name}${theme === "dark" ? "-dark" : ""}.png`,
    );
    await mkdir(path.dirname(file), { recursive: true });
    await page.screenshot(
      shot.hero
        ? { path: file }
        : { path: file, fullPage: true, clip: await frameOf(page, shot) },
    );
    console.log("saved", path.relative(process.cwd(), file), page.url());
  } catch (err) {
    console.error("FAILED", shot.name, lang, theme, String(err).split("\n")[0]);
    process.exitCode = 1;
  } finally {
    await ctx.close();
  }
}

const browser = await chromium.launch(
  process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {},
);
for (const lang of LANGS) {
  for (const shot of SHOTS) {
    if (ONLY && !ONLY.has(shot.name)) continue;
    for (const theme of shot.themes ?? ["light"])
      await shoot(browser, shot, lang, theme);
  }
}
await browser.close();
