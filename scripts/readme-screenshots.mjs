// README 截图:打开站点(默认官网),按下面的 SHOTS 表截图,中英文各一套,存进 docs/screenshots/<语言>/。
// 换了版面、要更新 README 里的图时跑它。
//
// 用法(Playwright 不是本仓库的依赖,装在别处,把脚本拷过去跑):
//   mkdir -p /tmp/ww-shots && cd /tmp/ww-shots && npm init -y >/dev/null && npm i playwright@1
//   cp <仓库>/scripts/readme-screenshots.mjs . && OUT_DIR=<仓库>/docs/screenshots node readme-screenshots.mjs
// 可选:
//   第一个参数 / SITE   站点地址,默认 https://whalewatch.wired.fund(自己部署的填自己的)
//   CHROME_CHANNEL=chrome  用本机装的 Google Chrome,不用另下浏览器(否则先 npx playwright install chromium)
//   ONLY=dashboard,trades  只截这几张
//   LANGS=zh            只截一种语言
import { chromium, devices } from "playwright";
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
const LANGS = (process.env.LANGS ?? "zh,en").split(",").filter(Boolean);
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;

// 首图 1440 宽、2 倍像素(README 里整宽显示,要清楚);功能图 1280×800、1 倍(README 里两列并排,够用,
// 文件也小);手机图按 iPhone 13。from + link:先打开 from 页,点进第一个匹配 link 的链接再截。
const SHOTS = [
  {
    name: "dashboard",
    path: "/",
    w: 1440,
    h: 900,
    scale: 2,
    themes: ["light", "dark"],
  },
  { name: "trades", path: "/trades" },
  { name: "whales", path: "/whales" },
  { name: "heatmap", path: "/heatmap" },
  { name: "flow", path: "/flow" },
  { name: "holdings", path: "/holdings" },
  { name: "record", path: "/record" },
  { name: "perps-liquidations", path: "/perps/liquidations" },
  { name: "developers", path: "/developers" },
  { name: "wallet", from: "/whales", link: 'a[href^="/wallet/0x"]' },
  { name: "market", from: "/markets", link: 'a[href^="/market/0x"]' },
  { name: "mobile", path: "/", device: "iPhone 13" },
];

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

async function shoot(browser, shot, lang, theme) {
  const opts = shot.device
    ? { ...devices[shot.device] }
    : {
        viewport: { width: shot.w ?? 1280, height: shot.h ?? 800 },
        deviceScaleFactor: shot.scale ?? 1,
      };
  const ctx = await browser.newContext({
    ...opts,
    locale: lang === "en" ? "en-US" : "zh-CN",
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
    await page.goto(BASE + (shot.from ?? shot.path), {
      waitUntil: "load",
      timeout: 60000,
    });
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
    await page.screenshot({ path: file });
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
