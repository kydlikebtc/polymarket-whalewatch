import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { NAV } from "./nav";
import { STATIC_PAGES } from "./sitemap";
import { GUIDE_SECTIONS } from "./guide";
import {
  DOCS_GROUPS,
  DOCS_SECTIONS,
  TG_CHANNEL_URL,
  type DocsSection,
} from "./docs";
import { DICT } from "../lib/i18n/dict";

// 使用指南防漏闸(2026-11-05)。和 /guide 同一个风险:最大的问题不是写错,
// 而是**漏写** —— 新页面进了导航或站点地图,指南还停在旧版图;页面改了路由,
// 指南里的链接还指着旧地址。下面几条断言让这些情况直接红。

const navHrefs = NAV.flatMap((e) =>
  "items" in e ? e.items.map((i) => i.href) : [e.href],
);
const sectionHrefs = DOCS_SECTIONS.map((s) => s.href).filter(
  (h): h is string => h != null,
);
const ids = new Set(DOCS_SECTIONS.map((s) => s.id));

/** 一节里所有要过 t() 的中文段落。 */
function textsOf(s: DocsSection): string[] {
  return [
    s.title,
    s.lead,
    ...(s.what ?? []),
    ...(s.steps ?? []),
    ...(s.tips ?? []),
    ...(s.goals ?? []).flatMap((g) => [g.want, g.label]),
    ...(s.faq ?? []).flatMap((x) => [x.q, x.a]),
    ...(s.links ?? []).map((l) => l.label),
  ];
}

/** 一节里所有可点的去处。 */
function hrefsOf(s: DocsSection): string[] {
  return [
    ...(s.href ? [s.href] : []),
    ...(s.goals ?? []).map((g) => g.href),
    ...(s.links ?? []).map((l) => l.href),
  ];
}

/** 站内路由 → app/ 下对应的 page.tsx 是否存在(查询串不算路由)。 */
function routeExists(href: string): boolean {
  const path = href.split("?")[0];
  const rel = path === "/" ? "./page.tsx" : `.${path}/page.tsx`;
  return existsSync(fileURLToPath(new URL(rel, import.meta.url)));
}

describe("docs 覆盖闸", () => {
  it("NAV 每个页面都有一节(新页面进导航必须同步使用指南)", () => {
    const missing = navHrefs.filter(
      (h) => h !== "/docs" && !sectionHrefs.includes(h),
    );
    expect(missing).toEqual([]);
  });

  it("sitemap 静态页每个都有一节(公开页必须讲怎么用)", () => {
    const missing = STATIC_PAGES.map((p) => p.path).filter(
      (p) => p !== "/docs" && !sectionHrefs.includes(p),
    );
    expect(missing).toEqual([]);
  });

  it("使用指南自己进了 NAV 和 sitemap(访客找得到这一页)", () => {
    expect(navHrefs).toContain("/docs");
    expect(STATIC_PAGES.map((p) => p.path)).toContain("/docs");
  });
});

describe("docs 结构卫生", () => {
  it("id 唯一且是合法锚点(kebab-case)", () => {
    expect(ids.size).toBe(DOCS_SECTIONS.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("href 非 null 时唯一(一个页面一节,不许拆双)", () => {
    expect(new Set(sectionHrefs).size).toBe(sectionHrefs.length);
  });

  it("分组:每节的 group 都在 DOCS_GROUPS 里,每组至少一节,数据按组序连续排列", () => {
    const groupIds = DOCS_GROUPS.map((g) => g.id);
    expect(new Set(groupIds).size).toBe(groupIds.length);
    for (const s of DOCS_SECTIONS) expect(groupIds, s.id).toContain(s.group);
    for (const g of groupIds) {
      expect(
        DOCS_SECTIONS.some((s) => s.group === g),
        `${g} 组是空的`,
      ).toBe(true);
    }
    // 页面按组渲染;数据文件也按组序排,读 app/docs.ts 就是读页面。
    const seq = DOCS_SECTIONS.map((s) => groupIds.indexOf(s.group));
    expect([...seq].sort((a, b) => a - b)).toEqual(seq);
  });

  it("每节有标题和一句话,且至少一块正文;没有空串", () => {
    for (const s of DOCS_SECTIONS) {
      const blocks = [s.what, s.steps, s.goals, s.faq].filter(
        (b) => b != null && b.length > 0,
      );
      expect(blocks.length, `${s.id} 没有正文`).toBeGreaterThan(0);
      for (const text of textsOf(s)) expect(text.trim(), s.id).not.toBe("");
    }
  });

  it("guideId 指向 /guide 里真实存在的板块", () => {
    const guideIds = new Set(GUIDE_SECTIONS.map((g) => g.id));
    for (const s of DOCS_SECTIONS) {
      if (s.guideId) expect(guideIds.has(s.guideId), s.id).toBe(true);
    }
  });
});

describe("docs 链接闸", () => {
  it("站内链接指向真实存在的页面,锚点指向本页真实存在的一节", () => {
    const broken: string[] = [];
    for (const s of DOCS_SECTIONS) {
      for (const href of hrefsOf(s)) {
        if (href.startsWith("#")) {
          if (!ids.has(href.slice(1))) broken.push(`${s.id}: ${href}`);
        } else if (href.startsWith("/")) {
          if (!routeExists(href)) broken.push(`${s.id}: ${href}`);
        } else if (!href.startsWith("https://")) {
          broken.push(`${s.id}: ${href}(站外链接必须是 https)`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it("TG 频道地址与顶栏「TG 频道」按钮同一个(防一边改了另一边没跟)", () => {
    const ui = readFileSync(
      fileURLToPath(new URL("./ui.tsx", import.meta.url)),
      "utf8",
    );
    expect(ui).toContain(TG_CHANNEL_URL);
  });
});

describe("docs 译文闸", () => {
  it("数据层每段中文都有英文译文(页面 t(动态值) 逃过 coverage 闸,这里补上)", () => {
    const missing: string[] = [];
    const texts = [
      ...DOCS_GROUPS.map((g) => g.title),
      ...DOCS_SECTIONS.flatMap(textsOf),
    ];
    for (const text of texts) {
      if (/[一-鿿]/.test(text) && !(text in DICT)) {
        missing.push(`${text.slice(0, 30)}…`);
      }
    }
    expect(missing).toEqual([]);
  });
});
