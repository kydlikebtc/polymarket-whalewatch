import Link from "next/link";
import { cookies, headers } from "next/headers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LANG_COOKIE,
  pickLang,
  translate,
  type Lang,
  type TParams,
} from "../../lib/i18n/core";
import { DICT } from "../../lib/i18n/dict";
import { parseInline } from "../../lib/markdownDoc";

// API 介绍页(Y30,T23;Z11 加试用台)几页共用:语言(服务端按 cookie / Accept-Language 挑,和 /api-docs 一样)、
// 页内导航、行内 markdown 渲染(更新日志、示例说明用)。中文是字典键,英文在 lib/i18n/dict/developers.ts。

export type DevT = (zh: string, params?: TParams) => string;

export async function devLang(): Promise<{ lang: Lang; t: DevT }> {
  const c = await cookies();
  const h = await headers();
  const lang = pickLang(c.get(LANG_COOKIE)?.value, h.get("accept-language"));
  return { lang, t: (zh, params) => translate(DICT, lang, zh, params) };
}

const TABS = [
  ["/developers", "概览"],
  ["/developers/playground", "试用台"],
  ["/developers/pricing", "价格与套餐"],
  ["/developers/changelog", "更新日志"],
  ["/developers/terms", "条款"],
  ["/developers/migrate", "从 Nansen 迁移"],
  ["/api-docs", "完整文档"],
] as const;

export function DevNav({ t, active }: { t: DevT; active: string }) {
  return (
    <nav className="dev-nav" aria-label={t("API 介绍页")}>
      {TABS.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          className={`ds-btn ds-btn--sm${href === active ? " ds-btn--primary" : ""}`}
          aria-current={href === active ? "page" : undefined}
        >
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}

/** 行内 markdown(反引号、粗体、链接)→ React 元素。只构造元素,不注入 HTML。 */
export function InlineMd({ text }: { text: string }) {
  const render = (nodes: ReturnType<typeof parseInline>, key: string) =>
    nodes.map((n, i): React.ReactNode => {
      const k = `${key}-${i}`;
      if (n.kind === "code")
        return (
          <code key={k} className="doc-code">
            {n.text}
          </code>
        );
      if (n.kind === "strong")
        return <strong key={k}>{render(n.children, k)}</strong>;
      if (n.kind === "link") {
        const safe = /^(https?:\/\/|\/|#)/.test(n.href) ? n.href : "#";
        return (
          <a key={k} href={safe}>
            {n.text}
          </a>
        );
      }
      return <span key={k}>{n.text}</span>;
    });
  return <>{render(parseInline(text), "md")}</>;
}

/** 读仓库里的一个文件(示例代码、接口文档);读不到是 null,页面上写「读不到」。 */
/** /developers 上的三段示例:名字、TypeScript 文件、Python 文件(docs/examples/ 下)。 */
export const EXAMPLES: [string, string, string][] = [
  ["拉信号", "typescript/signals.ts", "python/signals.py"],
  ["按地址查钱包情报", "typescript/wallet-intel.ts", "python/wallet_intel.py"],
  ["拉每日指数", "typescript/index.ts", "python/index.py"],
];

export function readRepoFile(...parts: string[]): string | null {
  try {
    return readFileSync(join(process.cwd(), ...parts), "utf8");
  } catch {
    return null;
  }
}

const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;

/** docs/api-access.md §16 变更记录的条目:每条是「- **日期** 正文」,正文里的折行并成一行。 */
export function changelogEntries(md: string): { date: string; body: string }[] {
  const start = md.indexOf("\n## 16. ");
  if (start < 0) return [];
  const rest = md.slice(start + 1);
  const end = rest.indexOf("\n## ", 4);
  const section = end < 0 ? rest : rest.slice(0, end);
  const out: { date: string; body: string }[] = [];
  for (const chunk of section.split(/\n- (?=\*\*)/).slice(1)) {
    // 折行并成一行:中文和中文之间不加空格(原文按宽度折行,折在词中间),其余加一个空格。
    const text = chunk
      .replace(/(\S)\n\s+(\S)/g, (_m, a: string, b: string) =>
        CJK.test(a) || CJK.test(b) ? a + b : `${a} ${b}`,
      )
      .trim();
    const m = /^\*\*([^*]+)\*\*\s*(.*)$/s.exec(text);
    if (m) out.push({ date: m[1].trim(), body: m[2].trim() });
  }
  return out;
}
