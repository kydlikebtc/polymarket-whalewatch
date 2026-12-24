// 英文网址(下一轮优化 R15,2026-12-24)。
//
// 每个公开页面有两个地址:/markets 和 /en/markets。/en 下面的一律是英文,谁来看都一样,搜索引擎
// 收的是这个;不带 /en 的照旧按访客的选择和浏览器语言给。页面文件只有一份:proxy.ts 把 /en/markets
// 改写到 /markets,把语言写进请求头,app/layout.tsx 照着渲染。
//
// 站内链接写不带 /en 的地址,由 app/Link.tsx 在英文网址下补上。

export const EN_PREFIX = "/en";

/** proxy.ts 写、app/layout.tsx 读的两个请求头:这个地址定下的语言、去掉 /en 以后的路径。 */
export const LANG_HEADER = "x-ww-lang";
export const PATH_HEADER = "x-ww-path";

// 没有英文网址的:接口和静态文件不分语言;登录、我的、管理页不给搜索引擎看。
const NO_ENGLISH = [
  "/api",
  "/_next",
  "/embed",
  "/login",
  "/me",
  "/manage",
  "/updown",
  "/groups",
  "/sw.js",
  "/llms.txt",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/api-docs/openapi.json",
];

/** 这个路径(不带 /en)有没有英文网址。 */
export function hasEnglishUrl(path: string): boolean {
  return !NO_ENGLISH.some((p) => path === p || path.startsWith(`${p}/`));
}

/** 去掉 /en。english 说这个地址是不是英文网址。 */
export function splitLangPath(pathname: string): {
  english: boolean;
  path: string;
} {
  if (pathname === EN_PREFIX || pathname === `${EN_PREFIX}/`) {
    return { english: true, path: "/" };
  }
  return pathname.startsWith(`${EN_PREFIX}/`)
    ? { english: true, path: pathname.slice(EN_PREFIX.length) }
    : { english: false, path: pathname };
}

/** 不带 /en 的路径换成英文网址;本来就没有英文网址的原样返回。 */
export function englishPath(path: string): string {
  if (!hasEnglishUrl(path)) return path;
  return path === "/" ? EN_PREFIX : `${EN_PREFIX}${path}`;
}

/**
 * 站内链接在当前网址下该写成什么。english = 现在开着的是英文网址。站外地址、页内锚点、已经带 /en 的
 * 都不动;查询串和锚点跟着走。
 */
export function localHref(href: string, english: boolean): string {
  if (!english || !href.startsWith("/") || href.startsWith("//")) return href;
  const cut = href.search(/[?#]/);
  const path = cut < 0 ? href : href.slice(0, cut);
  if (splitLangPath(path).english) return href;
  return englishPath(path) + (cut < 0 ? "" : href.slice(cut));
}

/** 同一页的两个地址(hreflang 用);没有英文网址的返回 null。地址里的十六进制统一小写,和正本一致。 */
export function langAlternates(
  path: string,
): { zh: string; en: string } | null {
  if (!hasEnglishUrl(path)) return null;
  const zh = path.replace(/0x[0-9a-f]+/gi, (m) => m.toLowerCase());
  return { zh, en: englishPath(zh) };
}

export const CJK_TEXT = /[一-鿿㐀-䶿]/;

/**
 * 标题和描述里只留英文的部分。写法统一是「英文在前、中文在后」(app/pageMeta.ts),所以从第一个汉字
 * 起截掉,再去掉末尾剩下的连接符;正文里引了一个中文市场名这种情况不会出现(市场名是英文)。
 */
export function englishPart(text: string): string {
  const at = text.search(CJK_TEXT);
  if (at < 0) return text;
  // 中文那一句前面可能还有一段数字或引号(「前 500 个市场」「26 档」),一起去掉:退到上一个句末或破折号。
  const head = text.slice(0, at);
  const end = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("? "),
    head.lastIndexOf("! "),
    head.lastIndexOf(" — "),
    head.lastIndexOf(" / "),
  );
  if (end < 0) return head.trim();
  return head.slice(0, /[.?!]/.test(head[end]) ? end + 1 : end).trim();
}
