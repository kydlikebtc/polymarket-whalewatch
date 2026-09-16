// 站内 302 的唯一出口（2026-09-16）。
//
// **Location 刻意是相对引用，不拼绝对 URL —— 这是本模块存在的全部理由。**
//
// 事故原型：登录成功后回跳到 `https://localhost:3000/me`。原因是
// `new URL("/me", req.url)` 拿请求自身当基址，而反向代理后面 `req.url` 是
// 容器内部地址（http://localhost:3000/...）。`X-Forwarded-Proto` 让 Next 把
// 协议改对成 https，主机名却仍是 localhost —— 于是得到一个"半对半错"的地址，
// 比全错更难被发现（协议看着对，域名却把人送进虚空）。
//
// 服务端在代理后面**结构性地无法知道**用户输入的是哪个地址；浏览器知道。
// HTTP/1.1 起 Location 允许相对引用（RFC 7231 §7.1.2），浏览器按当前请求地址
// 解析。把这件事交还给唯一有信息的一方，就不再有任何拓扑能让它出错：
// 本地直连、nginx、Cloudflare、换域名，一律正确，且不依赖任何环境变量。
//
// 顺带消掉了开放重定向面：相对引用无法跨站（前提是挡住 `//` 见下）。
//
// 为什么不用 `Response.redirect()`：那是 WHATWG fetch 规范，强制要求绝对
// URL（传相对值直接抛 TypeError）。HTTP 本身没这个限制，所以手工构造 Response。
//
// ---------------------------------------------------------------------------
// 什么时候该用绝对 URL（`cfg.publicUrl` / `siteBase()`）而不是本模块？
//
// 判据只有一条：**这个 URL 要离开本次请求、交给别的系统吗？**
//
//   要 → 绝对。解析方那时早已不在我们的请求里，没有可参照的基址：
//        · bot 发的登录链接（贴进 Telegram 消息，由 TG 客户端打开）
//        · sitemap / canonical / llms.txt / embed 基址（交给爬虫）
//        · `${cfg.publicUrl}/api/x-callback`（要在 X 应用设置里逐字登记，
//          见 app/api/admin/x-accounts/route.ts —— 这才是真正的规格要求）
//        · X_OG_ORIGIN（worker 自己发 HTTP 请求取图卡，没有"当前页面"）
//
//   不要 → 相对，用本模块。我们自己发的 302，解析方是浏览器，它就在这次
//          请求里，有地址栏。
//
// 拿 `${publicUrl}` 去拼**站内** 302 和拿 `req.url` 拼是同一类错误：都把
// 正确性绑在"配置对不对"上。实测本地不配 PUBLIC_URL 时它拼出
// `https://whalewatch.wired.fund/me`，而 cookie 刚落在 localhost:3457 ——
// 人被送去线上、没有 cookie、又弹回 /login。x-callback 曾是这么写的，
// 2026-09-16 一并改了。

/**
 * 站内路径必须是**单个** `/` 开头的绝对路径。
 *
 * `//evil.com/x` 是协议相对 URL —— 浏览器会解析成 `https://evil.com/x`，
 * 一个相对引用就这样跳出了本站。这道断言是相对 Location 能被称作"无开放
 * 重定向面"的前提，去掉它整个理由就塌了。
 */
function assertLocalPath(path: string): void {
  if (!path.startsWith("/") || path.startsWith("//")) {
    // 抛而不是兜底到 "/"：非法路径只可能来自调用方写错（它永远是代码里的
    // 字面量，不是用户输入）。静默兜底会把一个部署期就该炸的 bug 变成线上
    // "点了没反应"。
    throw new Error(
      `redirectLocal: 路径必须以单个 "/" 开头（收到 ${JSON.stringify(path)}）`,
    );
  }
}

/** `/login` + `{e:"expired"}` → `/login?e=expired`（值会被正确转义）。 */
function withQuery(path: string, params?: Record<string, string>): string {
  const entries = Object.entries(params ?? {});
  if (entries.length === 0) return path;
  const q = new URLSearchParams(entries).toString();
  return `${path}${path.includes("?") ? "&" : "?"}${q}`;
}

/**
 * 302 到站内某个路径，可附带 Set-Cookie 等额外响应头。
 *
 * @param path   `/` 开头的站内路径（不接受绝对 URL）
 * @param params 追加到 query 的参数
 */
export function redirectLocal(
  path: string,
  params?: Record<string, string>,
  headers?: Record<string, string>,
): Response {
  assertLocalPath(path);
  return new Response(null, {
    status: 302,
    headers: { ...headers, Location: withQuery(path, params) },
  });
}
