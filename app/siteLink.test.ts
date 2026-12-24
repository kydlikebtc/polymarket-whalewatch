import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 站内链接的闸(下一轮优化 R15):英文网址(/en/…)下,站内链接要跟着带 /en。用 app/Link.tsx 的
// Link、SiteA 就会自己带上;直接写 next/link 或 <a href="/…"> 会把读英文的人(和爬虫)送回中文版,
// 而且哪里都不报错。登录、我的、管理页没有英文网址,不查。

const SKIP = /^app\/(manage|me|login|updown|api)\//;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return e.name.endsWith(".tsx") && !SKIP.test(p) && p !== "app/Link.tsx"
      ? [p]
      : [];
  });
}

const sources = files("app").map((f) => [f, readFileSync(f, "utf8")] as const);

describe("站内链接", () => {
  it("扫得到页面", () => {
    expect(sources.length).toBeGreaterThan(150);
  });

  it("不直接用 next/link", () => {
    expect(
      sources.filter(([, s]) => s.includes('from "next/link"')).map(([f]) => f),
    ).toEqual([]);
  });

  it('不写 <a href="/…">(接口、嵌入、文件下载除外)', () => {
    const bad: string[] = [];
    for (const [f, s] of sources) {
      for (const m of s.matchAll(/<a\b[^>]*?\bhref=\{?["`](\/[^"`]*)/g)) {
        if (!/^\/(api|embed)\/|openapi\.json/.test(m[1]))
          bad.push(`${f}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("跳转和新窗口也过 localPath", () => {
    const bad: string[] = [];
    for (const [f, s] of sources) {
      for (const m of s.matchAll(
        /(?:router\.push|router\.replace|window\.open)\(\s*[`"](\/[^"`]*)/g,
      )) {
        bad.push(`${f}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
