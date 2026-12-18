#!/usr/bin/env node
// 无障碍体检（Z12）：用 axe-core 在 Chromium 里查 15 个主要页面，每页中英文 × 亮暗主题各一遍。
// axe 的默认规则全跑（WCAG 2.x A / AA 加最佳实践），影响等级 serious（严重）和 critical（关键）的问题
// 一条都不许有，有就退出码 1；moderate / minor 只列出来。
//
// 用法（先起一个服务，最好是有数据的库，空库很多表格不出，查不到）：
//   BASE=http://localhost:3100 node scripts/a11y/axe-pages.mjs [--page /markets] [--variant zh-dark] [--json out.json]
// 浏览器用 playwright（本仓库不装，开发机或容器里有全局的就行：npm i -g playwright && npx playwright install chromium）。
// 不进 CI：要一个带数据的服务，跑一遍要两三分钟。
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { PAGES, VARIANTS } from "./pages.mjs";

const require = createRequire(import.meta.url);

const BLOCKING = new Set(["serious", "critical"]);

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    console.error(
      "playwright not found: npm i -g playwright && npx playwright install chromium",
    );
    process.exit(2);
  }
  const axeSource = require("axe-core").source;
  const base = (process.env.BASE || "http://localhost:3100").replace(/\/$/, "");
  const only = arg("--page");
  const pages = only ? [only] : PAGES;
  const variantArg = arg("--variant");
  const variants = variantArg
    ? VARIANTS.filter((v) => v.name === variantArg)
    : VARIANTS;

  const browser = await chromium.launch();
  const results = [];
  for (const variant of variants) {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
    });
    await ctx.addCookies([
      { name: "ww_lang", value: variant.lang, url: base },
      { name: "ww_theme", value: variant.theme, url: base },
    ]);
    for (const path of pages) {
      const page = await ctx.newPage();
      // 字体走外网：断掉，免得等超时（不影响 axe 的判断，回退字体照样有对比度）。
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      const res = await page.goto(base + path, {
        waitUntil: "load",
        timeout: 60_000,
      });
      // 页面的数据是浏览器里取的：等网络空下来（有轮询的页不会真空，最多等 8 秒），再多等一会儿让图表画完。
      await page
        .waitForLoadState("networkidle", { timeout: 8_000 })
        .catch(() => {});
      await page.waitForTimeout(800);
      await page.addScriptTag({ content: axeSource });
      const violations = await page.evaluate(async () => {
        const r = await window.axe.run(document, {
          resultTypes: ["violations"],
        });
        return r.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.map((n) => ({
            target: n.target.join(" "),
            html: n.html.slice(0, 240),
            summary: (n.failureSummary || "").slice(0, 400),
          })),
        }));
      });
      results.push({
        variant: variant.name,
        path,
        status: res?.status() ?? 0,
        violations,
      });
      await page.close();
    }
    await ctx.close();
  }
  await browser.close();

  // 汇总：每页每个主题一行；再按规则合起来，列出最常见的几个节点。
  let blocking = 0;
  const byRule = new Map();
  for (const r of results) {
    const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
    for (const v of r.violations) {
      counts[v.impact] = (counts[v.impact] ?? 0) + v.nodes.length;
      if (BLOCKING.has(v.impact)) blocking += v.nodes.length;
      const agg = byRule.get(v.id) ?? {
        impact: v.impact,
        help: v.help,
        nodes: 0,
        where: new Set(),
        samples: [],
      };
      agg.nodes += v.nodes.length;
      agg.where.add(`${r.path} ${r.variant}`);
      for (const n of v.nodes) if (agg.samples.length < 4) agg.samples.push(n);
      byRule.set(v.id, agg);
    }
    console.log(
      `${r.status === 200 ? "   " : "!! "}${r.variant.padEnd(9)} ${r.path.padEnd(20)} critical ${counts.critical}  serious ${counts.serious}  moderate ${counts.moderate}  minor ${counts.minor}`,
    );
  }
  console.log("");
  for (const [id, a] of [...byRule].sort((x, y) => y[1].nodes - x[1].nodes)) {
    console.log(
      `${a.impact.padEnd(8)} ${id} — ${a.help} (${a.nodes} nodes on ${a.where.size} page views)`,
    );
    for (const s of a.samples)
      console.log(
        `           ${s.target}  ${s.html.replace(/\s+/g, " ").slice(0, 140)}`,
      );
  }
  const bad = results.filter((r) => r.status !== 200);
  console.log(
    `\n${results.length} page views (${pages.length} pages × ${variants.length} variants): ${blocking} serious/critical nodes` +
      (bad.length ? `, ${bad.length} page views did not answer 200` : ""),
  );
  const out = arg("--json");
  if (out) writeFileSync(out, JSON.stringify(results, null, 1));
  process.exit(blocking > 0 || bad.length > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
