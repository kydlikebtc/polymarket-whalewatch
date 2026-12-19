import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUDGET_FILE,
  bundlerOf,
  compareBudget,
  readClientManifest,
  routeChunks,
  routeOf,
} from "./perf-budget.mjs";
import { PAGES, VARIANTS } from "./a11y/pages.mjs";

// 首屏 JS 预算（Z12）的算法部分。对照本身在构建之后跑（node scripts/perf-budget.mjs），不在这里。

const WEBPACK_MANIFEST = `globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST["/rewards/page"]=${JSON.stringify(
  {
    moduleLoading: { prefix: "/_next/" },
    clientModules: {
      "/repo/app/i18n.tsx": {
        id: 1,
        name: "*",
        chunks: [
          "9756",
          "static/chunks/9756-a.js",
          "7177",
          "static/chunks/app/layout-b.js",
        ],
        async: false,
      },
      "/repo/app/rewards/page.tsx": {
        id: 2,
        name: "*",
        chunks: [
          "9756",
          "static/chunks/9756-a.js",
          "3313",
          "static/chunks/app/rewards/page-c.js",
        ],
        async: false,
      },
      "/repo/app/heatmap/page.tsx": {
        id: 3,
        name: "*",
        chunks: [],
        async: false,
      },
      "/repo/app/charts/Lazy.tsx": {
        id: 4,
        name: "*",
        chunks: ["88", "static/chunks/88-lazy.js"],
        async: true,
      },
    },
  },
)};`;

describe("routeChunks", () => {
  it("webpack: the chunks of the client modules this page uses, without lazy ones", () => {
    const m = readClientManifest(WEBPACK_MANIFEST);
    expect(bundlerOf(m)).toBe("webpack");
    expect([...routeChunks(m)].sort()).toEqual([
      "static/chunks/9756-a.js",
      "static/chunks/app/layout-b.js",
      "static/chunks/app/rewards/page-c.js",
    ]);
  });

  it("turbopack: the entry files of every segment, /_next/ prefix dropped, URL escapes decoded", () => {
    const m = {
      clientModules: {},
      entryJSFiles: {
        "[project]/app/layout": [
          "static/chunks/a.js",
          "/_next/static/chunks/b.js",
        ],
        "[project]/app/rewards/page": [
          "static/chunks/b.js",
          "static/chunks/app/%5Bslug%5D/c.js",
        ],
      },
    };
    expect(bundlerOf(m)).toBe("turbopack");
    expect([...routeChunks(m)].sort()).toEqual([
      "static/chunks/a.js",
      "static/chunks/app/[slug]/c.js",
      "static/chunks/b.js",
    ]);
  });
});

describe("routeOf", () => {
  it("maps the app directory to the page route", () => {
    expect(routeOf("")).toBe("/");
    expect(routeOf("perps/liquidations")).toBe("/perps/liquidations");
    expect(routeOf("market/[conditionId]")).toBe("/market/[conditionId]");
  });
});

describe("compareBudget", () => {
  it("fails a page more than 10% over its budget, passes at exactly 10%", () => {
    const r = compareBudget(
      { "/": 110_000, "/a": 110_001 },
      { "/": 100_000, "/a": 100_000 },
    );
    expect(r.over.map((o) => o.route)).toEqual(["/a"]);
    expect(r.ok).toBe(false);
    expect(compareBudget({ "/": 110_000 }, { "/": 100_000 }).ok).toBe(true);
  });

  it("a page without a budget fails; a budgeted page the build no longer has only shows up as stale", () => {
    const r = compareBudget(
      { "/": 90_000, "/new": 1 },
      { "/": 100_000, "/gone": 5 },
    );
    expect(r.missing).toEqual(["/new"]);
    expect(r.stale).toEqual(["/gone"]);
    expect(r.ok).toBe(false);
  });

  it("honours another tolerance", () => {
    expect(compareBudget({ "/": 104_000 }, { "/": 100_000 }, 0.05).ok).toBe(
      true,
    );
    expect(compareBudget({ "/": 106_000 }, { "/": 100_000 }, 0.05).ok).toBe(
      false,
    );
  });
});

describe(BUDGET_FILE, () => {
  it("has a webpack budget (what CI builds) for every page of the axe list, all positive", () => {
    const file = JSON.parse(readFileSync(BUDGET_FILE, "utf8"));
    expect(file.tolerance).toBe(0.1);
    const pages = file.webpack.pages as Record<string, number>;
    for (const p of PAGES) expect(pages[p], p).toBeGreaterThan(0);
    for (const v of Object.values(pages)) expect(v).toBeGreaterThan(0);
  });
});

describe("a11y page list (scripts/a11y/pages.mjs)", () => {
  it("15 pages, each a real page of the app; four variants", () => {
    expect(PAGES).toHaveLength(15);
    for (const p of PAGES) {
      const dir = join("app", p);
      expect(
        existsSync(join(dir, "page.tsx")) || existsSync(join(dir, "page.ts")),
        p,
      ).toBe(true);
    }
    expect(VARIANTS.map((v) => v.name)).toEqual([
      "zh-light",
      "zh-dark",
      "en-light",
      "en-dark",
    ]);
  });
});
