#!/usr/bin/env node
// 首屏 JS 体积预算（Z12）。生产构建之后跑：每个页面首屏要下载的 JS（gzip 后的字节）对照
// docs/perf-budget.json，有一页超过预算 10% 就失败（退出码 1）。不进 vitest：它读的是构建产物。
//
// 一页的首屏 JS 怎么算：
//   - .next/build-manifest.json 的 rootMainFiles（webpack 运行时、React、Next 的客户端入口），每页都要；
//   - 加上这一页的 page_client-reference-manifest.js 里、这一页用得到的客户端组件所在的块（布局、加载态、
//     错误页和页面本身）。webpack 的清单把全站的客户端组件都列出来，这一页用不到的 chunks 是空的；
//     Turbopack 的清单直接给 entryJSFiles。
//   - polyfills 是 nomodule 的，现代浏览器不下载，不算；之后按需加载的块（动态 import）也不算。
//   - 每个文件按 gzip 9 级压缩后的字节相加（和 Next 15 以前构建表里的 First Load JS 同一种算法）。
// webpack（`npm run build:webpack`，CI 用的）和 Turbopack（`npm run build`，Dockerfile 用的）切块不同，
// 预算分开记，按这次构建是哪一种对照哪一份。
//
// 用法：
//   node scripts/perf-budget.mjs            对照预算；超 10%、或者有页面没有预算，退出码 1
//   node scripts/perf-budget.mjs --update   按这次构建重写这个构建器的那份预算（新页加上，没了的页删掉）
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { gzipSync } from "node:zlib";

export const BUDGET_FILE = "docs/perf-budget.json";
export const DEFAULT_TOLERANCE = 0.1;
const MANIFEST = "page_client-reference-manifest.js";

/** 一份客户端引用清单（运行那段赋值脚本，取出它写进 __RSC_MANIFEST 的那一项）。 */
export function readClientManifest(code) {
  const ctx = {};
  createContext(ctx);
  runInContext(code, ctx);
  const all = ctx.__RSC_MANIFEST ?? {};
  const keys = Object.keys(all);
  if (keys.length !== 1)
    throw new Error(`expected one manifest entry, got ${keys.length}`);
  return all[keys[0]];
}

/** 这一页首屏要下的 JS 文件（相对 .next/ 的路径），不含 rootMainFiles。 */
export function routeChunks(manifest) {
  const files = new Set();
  const add = (f) => {
    if (typeof f !== "string" || !f.endsWith(".js")) return;
    // 清单里的是 URL（动态段写成 %5Bslug%5D），磁盘上是 [slug]。
    files.add(decodeURIComponent(f.replace(/^\/?_next\//, "")));
  };
  if (manifest.entryJSFiles && typeof manifest.entryJSFiles === "object") {
    for (const list of Object.values(manifest.entryJSFiles))
      for (const f of list) add(f);
  } else {
    for (const mod of Object.values(manifest.clientModules ?? {})) {
      if (mod.async) continue; // 按需加载的，不在首屏
      for (const c of mod.chunks ?? []) add(c);
    }
  }
  return files;
}

/** 构建器：Turbopack 的清单带 entryJSFiles，webpack 的不带。 */
export function bundlerOf(manifest) {
  return manifest.entryJSFiles ? "turbopack" : "webpack";
}

/** app 目录下的路径 → 页面路由（"rewards" → "/rewards"，"" → "/"）。 */
export function routeOf(dir) {
  const parts = dir.split(sep).filter(Boolean);
  return "/" + parts.join("/");
}

/**
 * 对照预算。actual、budget 都是 路由 → 字节。超过 budget × (1 + tolerance) 的算超；
 * 构建里有、预算里没有的算缺预算；预算里有、构建里没了的只提醒。
 */
export function compareBudget(actual, budget, tolerance = DEFAULT_TOLERANCE) {
  const over = [];
  const missing = [];
  const rows = [];
  for (const [route, bytes] of Object.entries(actual)) {
    const limit = budget[route];
    if (limit == null) {
      missing.push(route);
      rows.push({ route, bytes, limit: null, ratio: null });
      continue;
    }
    const ratio = bytes / limit;
    rows.push({ route, bytes, limit, ratio });
    if (bytes > limit * (1 + tolerance))
      over.push({ route, bytes, limit, ratio });
  }
  const stale = Object.keys(budget).filter((r) => !(r in actual));
  rows.sort((a, b) => b.bytes - a.bytes);
  return {
    rows,
    over,
    missing,
    stale,
    ok: over.length === 0 && missing.length === 0,
  };
}

/** 读构建产物：每页首屏 JS 的 gzip 字节，加上每页都要的那一份。 */
export function measureBuild(nextDir) {
  const buildManifest = JSON.parse(
    readFileSync(join(nextDir, "build-manifest.json"), "utf8"),
  );
  const gz = new Map();
  const sizeOf = (f) => {
    if (!gz.has(f))
      gz.set(f, gzipSync(readFileSync(join(nextDir, f)), { level: 9 }).length);
    return gz.get(f);
  };
  const root = new Set(
    (buildManifest.rootMainFiles ?? []).map((f) =>
      f.replace(/^\/?_next\//, ""),
    ),
  );
  const appDir = join(nextDir, "server", "app");
  const pages = {};
  let bundler = null;
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(p);
      } else if (ent.name === MANIFEST) {
        const rel = relative(appDir, dir);
        // _not-found、_global-error 这类内部页和 /api 下面没有页面，不记。
        if (
          rel.split(sep).some((s) => s.startsWith("_")) ||
          rel.split(sep)[0] === "api"
        )
          continue;
        const manifest = readClientManifest(readFileSync(p, "utf8"));
        bundler ??= bundlerOf(manifest);
        const files = new Set([...root, ...routeChunks(manifest)]);
        pages[routeOf(rel)] = [...files].reduce((s, f) => s + sizeOf(f), 0);
      }
    }
  };
  walk(appDir);
  const shared = [...root].reduce((s, f) => s + sizeOf(f), 0);
  return { bundler: bundler ?? "webpack", pages, shared };
}

const kb = (n) => `${(n / 1024).toFixed(1)} kB`;

function main() {
  const update = process.argv.includes("--update");
  const nextDir = ".next";
  if (!existsSync(join(nextDir, "build-manifest.json"))) {
    console.error(
      "no production build in .next/ — run `npm run build:webpack` (or `npm run build`) first",
    );
    process.exit(2);
  }
  const { bundler, pages, shared } = measureBuild(nextDir);
  const file = existsSync(BUDGET_FILE)
    ? JSON.parse(readFileSync(BUDGET_FILE, "utf8"))
    : {};
  const tolerance =
    typeof file.tolerance === "number" ? file.tolerance : DEFAULT_TOLERANCE;

  if (update) {
    const sorted = Object.fromEntries(
      Object.entries(pages).sort(([a], [b]) => a.localeCompare(b)),
    );
    const next = {
      about:
        "First-load JS per page, gzip level 9 bytes: rootMainFiles plus the chunks of the page's client components (scripts/perf-budget.mjs). The check fails when a page grows past its budget by more than `tolerance`, or when a page has no budget. Rewrite one bundler's budget with `node scripts/perf-budget.mjs --update` after that bundler's build.",
      tolerance,
      ...file,
      [bundler]: {
        measuredAt: new Date().toISOString().slice(0, 10),
        shared,
        pages: sorted,
      },
    };
    next.tolerance = tolerance;
    writeFileSync(BUDGET_FILE, JSON.stringify(next, null, 2) + "\n");
    console.log(
      `${BUDGET_FILE}: ${bundler} budget for ${Object.keys(pages).length} pages (shared ${kb(shared)})`,
    );
    return;
  }

  const budget = file[bundler]?.pages;
  if (!budget) {
    console.error(
      `${BUDGET_FILE} has no ${bundler} budget — run \`node scripts/perf-budget.mjs --update\` after this build`,
    );
    process.exit(1);
  }
  const res = compareBudget(pages, budget, tolerance);
  console.log(
    `${bundler} build: ${Object.keys(pages).length} pages, shared first-load JS ${kb(shared)} (gzip)`,
  );
  for (const r of res.rows.slice(0, 12)) {
    console.log(
      `  ${r.route.padEnd(36)} ${kb(r.bytes).padStart(10)}  ${r.limit == null ? "no budget" : `budget ${kb(r.limit)} (${(r.ratio * 100).toFixed(0)}%)`}`,
    );
  }
  if (res.rows.length > 12) console.log(`  … ${res.rows.length - 12} more`);
  for (const o of res.over) {
    console.error(
      `OVER  ${o.route}: ${kb(o.bytes)} > budget ${kb(o.limit)} + ${tolerance * 100}% (${(o.ratio * 100).toFixed(0)}%)`,
    );
  }
  for (const m of res.missing)
    console.error(
      `NO BUDGET  ${m}: run \`node scripts/perf-budget.mjs --update\` and commit ${BUDGET_FILE}`,
    );
  if (res.stale.length)
    console.log(
      `(budget lists ${res.stale.length} pages the build no longer has: ${res.stale.join(", ")})`,
    );
  console.log(
    res.ok ? "first-load JS within budget" : "first-load JS budget FAILED",
  );
  process.exit(res.ok ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main();
