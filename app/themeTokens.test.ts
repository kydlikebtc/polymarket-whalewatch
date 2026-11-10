import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// 深色主题靠的是一件事:页面上的每个颜色都走 globals.css 的令牌,令牌在深色下
// 换一套取值。这份测试守三条线:
//   1. 两块深色取值(跟随系统的媒体查询那块、data-theme="dark" 那块)一字不差;
//   2. 浅色表里的每个颜色令牌在深色里都有取值(或者明确登记为两套主题共用);
//   3. 令牌表之外不再有写死的颜色 —— 样式表里没有,页面的 tsx 里也没有。
// 第 3 条是最容易被悄悄破坏的:一行 `color: #333` 在浅色下看着没事,到了深色
// 就是深底上的深字。

const APP = join(__dirname);
const CSS_PATH = join(APP, "globals.css");
const css = readFileSync(CSS_PATH, "utf8");

const stripCssComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "");

/** 从 `open` 这个「选择器 {」起,取到配对的右花括号,返回花括号里面的内容。 */
function blockAfter(source: string, open: string, from = 0): string {
  const at = source.indexOf(open, from);
  if (at < 0) throw new Error(`找不到规则: ${open}`);
  let depth = 0;
  for (let i = at + open.length - 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(at + open.length, i);
    }
  }
  throw new Error(`规则没有闭合: ${open}`);
}

/** 声明块 → [名字, 取值] 列表(保留顺序;取值里的换行和多余空白压成一个空格)。 */
function declarations(block: string): Array<[string, string]> {
  return stripCssComments(block)
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const i = d.indexOf(":");
      return [
        d.slice(0, i).trim(),
        d
          .slice(i + 1)
          .trim()
          .replace(/\s+/g, " "),
      ];
    });
}

const clean = stripCssComments(css);
const LIGHT_OPEN = ":root {";
const DARK_MEDIA_OPEN = "@media (prefers-color-scheme: dark) {";
const DARK_SYSTEM_OPEN = ':root:not([data-theme="light"]) {';
const DARK_CHOSEN_OPEN = ':root[data-theme="dark"] {';

const light = declarations(blockAfter(clean, LIGHT_OPEN));
const darkSystem = declarations(
  blockAfter(blockAfter(clean, DARK_MEDIA_OPEN), DARK_SYSTEM_OPEN),
);
const darkChosen = declarations(blockAfter(clean, DARK_CHOSEN_OPEN));

const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

// 别家的品牌色:Discord 和 Telegram 的登录钮、账号页的图标。它们不是本站的语义色,
// 两套主题下都照原样用(Discord 钮是实心底压白字,图标压在本站的面上,深浅都看得清)。
const BRAND_COLORS = ["#5865f2", "#4752c4", "#2481b5"];

// 两套主题共用、所以深色里不重写的颜色令牌。每一条都要说得出为什么不变。
const SHARED = new Set([
  "--ww-text-on-dark", // 只压在代码面板和轻点提示上,那两块在两套主题下都是深底
  "--ww-on-solid", // 只压在实心按钮底上,实心底两套主题下都是深色
  "--ww-navy", // 留给页脚和营销页的品牌色,页面 chrome 不用
  "--ww-code-str", // 代码面板里的字色:面板在两套主题下都是深底
  "--ww-code-num",
  "--ww-code-comment",
  "--ww-code-line",
  "--ww-code-tab",
  "--ww-code-tab-idle",
]);

describe("深色取值的两块", () => {
  it("找得到三块,而且都不是空的", () => {
    expect(light.length).toBeGreaterThan(100);
    expect(darkSystem.length).toBeGreaterThan(30);
    expect(darkChosen.length).toBeGreaterThan(30);
  });

  it("跟随系统那块和选了深色那块一字不差", () => {
    expect(darkChosen).toEqual(darkSystem);
  });

  it("没有重复声明的名字", () => {
    const names = darkSystem.map(([n]) => n);
    expect(new Set(names).size).toBe(names.length);
  });

  it("浅色是 color-scheme: light 和 --ww-is-dark: 0,深色是 dark 和 1", () => {
    const l = new Map(light);
    const d = new Map(darkSystem);
    expect(l.get("color-scheme")).toBe("light");
    expect(d.get("color-scheme")).toBe("dark");
    expect(l.get("--ww-is-dark")).toBe("0");
    expect(d.get("--ww-is-dark")).toBe("1");
  });

  it("深色里的每个名字浅色表里都有(防写错名字)", () => {
    const lightNames = new Set(light.map(([n]) => n));
    const unknown = darkSystem
      .map(([n]) => n)
      .filter((n) => !lightNames.has(n));
    expect(unknown).toEqual([]);
  });

  it("浅色表里的每个颜色令牌,深色里要么有取值,要么登记为共用", () => {
    const darkNames = new Set(darkSystem.map(([n]) => n));
    const missing = light
      .filter(([, v]) => COLOR_LITERAL.test(v))
      .map(([n]) => n)
      .filter((n) => !darkNames.has(n) && !SHARED.has(n));
    expect(missing).toEqual([]);
  });

  it("共用名单里没有过期的条目", () => {
    const lightNames = new Set(light.map(([n]) => n));
    const darkNames = new Set(darkSystem.map(([n]) => n));
    for (const n of SHARED) {
      expect(lightNames.has(n), `${n} 不在浅色表里`).toBe(true);
      expect(darkNames.has(n), `${n} 在深色里已经重写了,不该还登记为共用`).toBe(
        false,
      );
    }
  });

  it("深色里的颜色取值都是字面量,不引用别的令牌", () => {
    // 引用(var(--x))在两块里各自解析,不会错;但取值表是给人查的,
    // 一眼要能看到实际颜色。
    for (const [name, value] of darkSystem) {
      if (name === "color-scheme" || name === "--ww-is-dark") continue;
      expect(COLOR_LITERAL.test(value), `${name}: ${value}`).toBe(true);
      expect(value.includes("var("), `${name}: ${value}`).toBe(false);
    }
  });
});

describe("令牌表之外没有写死的颜色", () => {
  /** 去掉三块令牌表之后的样式表正文。 */
  function withoutTokenBlocks(source: string): string {
    let s = source;
    for (const open of [LIGHT_OPEN, DARK_MEDIA_OPEN, DARK_CHOSEN_OPEN]) {
      s = s.replace(open + blockAfter(s, open), open);
    }
    return s;
  }

  function offenders(source: string): string[] {
    return source
      .split("\n")
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      .filter(({ line }) =>
        COLOR_LITERAL.test(
          BRAND_COLORS.reduce((l, c) => l.split(c).join(""), line),
        ),
      )
      .map(({ line, n }) => `${n}: ${line}`);
  }

  it("globals.css 的规则里只用令牌", () => {
    expect(offenders(withoutTokenBlocks(clean))).toEqual([]);
  });

  it("其余样式表里只用令牌", () => {
    const sheets = walk(APP).filter(
      (f) => f.endsWith(".css") && f !== CSS_PATH,
    );
    expect(sheets.length).toBeGreaterThan(0);
    const found = sheets.flatMap((f) =>
      offenders(stripCssComments(readFileSync(f, "utf8"))).map(
        (hit) => `${relative(APP, f)}:${hit}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it("品牌色只出现在登录页和账号页的样式表里", () => {
    const sheets = walk(APP).filter((f) => f.endsWith(".css"));
    const users = sheets
      .filter((f) => {
        const text = stripCssComments(readFileSync(f, "utf8"));
        return BRAND_COLORS.some((c) => text.includes(c));
      })
      .map((f) => relative(APP, f))
      .sort();
    expect(users).toEqual(["login/login.css", "me/connections.css"]);
  });

  it("页面和组件的 tsx / ts 里没有颜色字面量", () => {
    // 不查的地方:
    //   - app/api/**:分享图(OG)和接口,自带一套写死的配色,不吃 globals.css;
    //   - 测试文件。
    // 注释里可以写颜色值(解释某个令牌为什么取这个值),所以先去掉注释。
    const files = walk(APP).filter(
      (f) =>
        /\.(tsx|ts)$/.test(f) &&
        !/\.test\.tsx?$/.test(f) &&
        !relative(APP, f).startsWith("api/"),
    );
    expect(files.length).toBeGreaterThan(100);
    const found: string[] = [];
    for (const f of files) {
      const source = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const hit of offenders(source)) {
        found.push(`${relative(APP, f)}:${hit}`);
      }
    }
    expect(found).toEqual([]);
  });
});

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}
