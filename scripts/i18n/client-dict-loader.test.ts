import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DICT } from "../../lib/i18n/dict";

// 浏览器那一份代码只带自己用到的译文:装载器认得出哪些句子、怎么登记。

interface Loader {
  ROOT: string;
  loadDict(): Record<string, string>;
  entriesOf(
    source: string,
    file: string,
    dict: Record<string, string>,
  ): Record<string, string>;
  includedFiles(source: string, file: string): string[];
  transform(source: string, file: string, dict: Record<string, string>): string;
}

const loader = createRequire(import.meta.url)(
  "./client-dict-loader.cjs",
) as Loader;
const { ROOT } = loader;
const dict = {
  大额: "Large",
  "买入 {n}": "Bought {n}",
  前半后半: "Both halves",
};
const at = (p: string) => join(ROOT, p);

describe("client-dict-loader", () => {
  it("读出来的字典和页面用的是同一本", () => {
    expect(loader.loadDict()).toEqual(DICT);
  });

  it("认字面量、不带引号的键、JSX 属性和用 + 接起来的整句", () => {
    const src = `
      const A = { 大额: 1 };
      const B = t("买入 {n}", { n });
      const C = "前半" + "后半";
    `;
    expect(loader.entriesOf(src, "x.tsx", dict)).toEqual(dict);
    expect(
      loader.entriesOf(`const X = <Tag label="大额" />;`, "x.tsx", dict),
    ).toEqual({ 大额: "Large" });
  });

  it("注释里的、字典里没有的、接了变量的都不登记", () => {
    const src = `// 大额\nconst A = "没有译文"; const B = "前半" + x + "后半"; const C = \`买入 \${n}\`;`;
    expect(loader.entriesOf(src, "x.ts", dict)).toEqual({});
  });

  it("在末尾加登记,原来的内容和「use client」一个字不动", () => {
    const src = `"use client";\nexport const A = "大额";\n`;
    const out = loader.transform(src, at("app/home/x.tsx"), dict);
    expect(out.startsWith(src)).toBe(true);
    expect(out).toContain('from "../../lib/i18n/registry"');
    expect(out).toContain('__wwRegisterText({"大额":"Large"})');
    expect(loader.transform(src, at("lib/x.ts"), dict)).toContain(
      'from "./i18n/registry"',
    );
  });

  it("@i18n-prefix:拼出来的句子按开头登记", () => {
    const src = `// @i18n-prefix 买入\nexport const A = 1;\n`;
    expect(loader.transform(src, at("app/x.ts"), dict)).toContain(
      '__wwRegisterText({"买入 {n}":"Bought {n}"})',
    );
  });

  it("没有要登记的、不在 app 和 lib 里的、字典自己:原样", () => {
    const src = `export const A = "大额";`;
    for (const f of ["lib/i18n/dict/x.ts", "worker/x.ts", "node_modules/x.ts"])
      expect(loader.transform(src, at(f), dict)).toBe(src);
    expect(loader.transform("export const A = 1;", at("app/x.ts"), dict)).toBe(
      "export const A = 1;",
    );
  });

  it("浏览器里没有整本字典", () => {
    const src = readFileSync(at("lib/i18n/fullDict.ts"), "utf8");
    expect(loader.transform(src, at("lib/i18n/fullDict.ts"), dict)).toBe(
      "export const FULL_DICT = null;\n",
    );
  });

  it("@i18n-from 指到的文件都在,而且里面真有字典里的句子", () => {
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)],
      );
    let seen = 0;
    for (const f of [...walk(at("app")), ...walk(at("lib"))]) {
      if (!/\.tsx?$/.test(f)) continue;
      for (const from of loader.includedFiles(readFileSync(f, "utf8"), f)) {
        seen += 1;
        expect(existsSync(from), `${f} -> ${from}`).toBe(true);
        expect(
          Object.keys(loader.entriesOf(readFileSync(from, "utf8"), from, DICT))
            .length,
          from,
        ).toBeGreaterThan(0);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});
