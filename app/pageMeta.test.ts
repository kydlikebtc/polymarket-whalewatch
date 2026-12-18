import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { PAGE_META, TITLE_TEMPLATE, pageMetadata } from "./pageMeta";
import { STATIC_PAGES } from "./sitemap";

// 各页标题和 canonical 的防漏闸(2026-11-10)。
//
// 要防的是这件事:新加一个页面,本体是客户端组件,没人想起来给它标题 —— 它就沿用根布局
// 的标题和 canonical「/」,搜索引擎把它当成首页的副本,而且哪里都不会报错。所以这里把
// app/ 下的页面一个个数过去:要么页面自己导出 metadata(并且自己写了 canonical),
// 要么目录里有一层 layout.tsx 从 app/pageMeta.ts 取。

const APP_DIR = join(process.cwd(), "app");

/** app/ 下每个 page.tsx 所在的目录,换成地址(动态段原样留着,如 /market/[conditionId])。 */
function pageRoutes(
  dir = APP_DIR,
  route = "",
): { route: string; dir: string }[] {
  const out: { route: string; dir: string }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      // 路由分组「(名字)」不进地址;以下划线开头的是私有目录,不是路由。
      if (entry.name.startsWith("_")) continue;
      const seg = /^\(.*\)$/.test(entry.name) ? "" : `/${entry.name}`;
      out.push(...pageRoutes(join(dir, entry.name), route + seg));
    } else if (entry.name === "page.tsx") {
      out.push({ route: route || "/", dir });
    }
  }
  return out;
}

const OWN_METADATA_RE =
  /export\s+(?:const\s+metadata\b|(?:async\s+)?function\s+generateMetadata\b)/;
const LAYOUT_CALL_RE = /pageMetadata\(\s*"([^"]+)"\s*\)/g;

const routes = pageRoutes();
const ownMetadata = routes.filter(({ dir }) =>
  OWN_METADATA_RE.test(readFileSync(join(dir, "page.tsx"), "utf8")),
);
const ownRoutes = new Set(ownMetadata.map((r) => r.route));
/** 靠 layout.tsx 给标题的页面:不是首页,自己也没导出 metadata。 */
const layoutBacked = routes.filter(
  ({ route }) => route !== "/" && !ownRoutes.has(route),
);

describe("每个页面都有自己的标题和 canonical", () => {
  it("扫得到页面(目录结构变了的话,这个闸不能悄悄变成空的)", () => {
    expect(routes.length).toBeGreaterThan(20);
    expect(routes.map((r) => r.route)).toContain("/");
    expect(routes.map((r) => r.route)).toContain("/market/[conditionId]");
  });

  it("没有自己 metadata 的页面,目录里有一层 layout.tsx 用自己的地址取 pageMetadata", () => {
    const problems: string[] = [];
    for (const { route, dir } of layoutBacked) {
      const file = join(dir, "layout.tsx");
      if (!existsSync(file)) {
        problems.push(`${route}: 没有 layout.tsx`);
        continue;
      }
      const calls = [
        ...readFileSync(file, "utf8").matchAll(LAYOUT_CALL_RE),
      ].map((m) => m[1]);
      if (calls.length !== 1 || calls[0] !== route)
        problems.push(
          `${route}: layout.tsx 里是 pageMetadata(${JSON.stringify(calls)})`,
        );
    }
    expect(problems).toEqual([]);
  });

  it("这样的页面都是固定地址(动态页的标题要按内容算,得自己写 generateMetadata)", () => {
    expect(layoutBacked.filter((r) => r.route.includes("["))).toEqual([]);
  });

  it("自己导出 metadata 的页面,自己写了 canonical(不写就沿用根布局的「/」)", () => {
    const missing = ownMetadata
      .filter(
        ({ dir }) =>
          !/\bcanonical\s*:/.test(readFileSync(join(dir, "page.tsx"), "utf8")),
      )
      .map((r) => r.route);
    expect(missing).toEqual([]);
  });

  it("PAGE_META 里没有多出来没人用的条目,也没有页面两头都给", () => {
    expect(Object.keys(PAGE_META).sort()).toEqual(
      layoutBacked.map((r) => r.route).sort(),
    );
  });

  it("站点地图里的每个静态页都有自己的标题,而且没有标成不收录", () => {
    const problems: string[] = [];
    for (const { path } of STATIC_PAGES) {
      if (path === "/" || ownRoutes.has(path)) continue;
      const meta = PAGE_META[path];
      if (!meta) problems.push(`${path}: 没有标题`);
      else if (meta.noindex)
        problems.push(`${path}: 进了站点地图却标了 noindex`);
    }
    expect(problems).toEqual([]);
  });
});

describe("PAGE_META 的写法", () => {
  const entries = Object.entries(PAGE_META);

  it("标题是「英文名 — 中文名」,不带站名(根布局的模板会接上)", () => {
    for (const [path, meta] of entries) {
      expect(meta.title, path).toMatch(/^[A-Z][\x20-\x7e]+ — \S.*$/);
      expect(meta.title, path).toMatch(/[一-鿿]/);
      expect(meta.title, path).not.toMatch(/WhaleWatch/i);
      // 接上「 | WhaleWatch」以后还放得进搜索结果的一行标题。
      expect(meta.title.length, path).toBeLessThanOrEqual(48);
    }
  });

  it("描述先英文、后中文,长度在搜索结果摘要用得上的范围里", () => {
    for (const [path, meta] of entries) {
      expect(meta.description, path).toMatch(/^[A-Z0-9]/);
      expect(meta.description, path).toMatch(/[一-鿿]/);
      expect(meta.description.length, path).toBeGreaterThanOrEqual(60);
      expect(meta.description.length, path).toBeLessThanOrEqual(320);
      // 描述会进 HTML 属性和别人的摘要卡片:不放换行和成对的空格。
      expect(meta.description, path).not.toMatch(/\n| {2}/);
    }
  });

  it("标题和描述各不相同(两页同名,标签页上就又分不出来了)", () => {
    const titles = entries.map(([, m]) => m.title);
    const descriptions = entries.map(([, m]) => m.description);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  // 子页(/perps/funding,T28)也可以从这里取:每一段都是小写。
  it("地址是一段或几段小写路径", () => {
    for (const [path] of entries)
      expect(path).toMatch(/^(\/[a-z][a-z0-9-]*)+$/);
  });
});

describe("pageMetadata", () => {
  it("给出带模板的标题、描述和指向自己的 canonical", () => {
    expect(pageMetadata("/markets")).toEqual({
      title: { default: PAGE_META["/markets"].title, template: TITLE_TEMPLATE },
      description: PAGE_META["/markets"].description,
      alternates: { canonical: "/markets" },
    });
  });

  it("只有标了 noindex 的页面带 robots", () => {
    for (const [path, meta] of Object.entries(PAGE_META)) {
      const robots = pageMetadata(path).robots;
      if (meta.noindex)
        expect(robots, path).toEqual({ index: false, follow: false });
      else expect(robots, path).toBeUndefined();
    }
  });

  it("不带 openGraph:布局给了的话,下面自己没写 openGraph 的子页面会跟着用", () => {
    for (const path of Object.keys(PAGE_META))
      expect(pageMetadata(path)).not.toHaveProperty("openGraph");
  });

  it("没有登记的地址直接报错", () => {
    expect(() => pageMetadata("/nope")).toThrow(/no entry for \/nope/);
  });

  it("根布局的 openGraph 不写 url(每一页都沿用它,写了就是每一页都自称首页)", () => {
    const root = readFileSync(join(APP_DIR, "layout.tsx"), "utf8");
    const block = /openGraph:\s*\{([^}]*)\}/.exec(root);
    expect(block).not.toBeNull();
    expect(block![1]).not.toMatch(/\burl\s*:/);
  });

  it("模板和根布局里的是同一个字符串", () => {
    const root = readFileSync(join(APP_DIR, "layout.tsx"), "utf8");
    expect(root).toContain(`template: ${JSON.stringify(TITLE_TEMPLATE)}`);
  });
});
