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
// 既有的 app/api/x-callback/route.ts 用 `${publicUrl}/manage` 是另一回事：
// 那条回调的地址必须与在 X 平台登记的 callback 逐字一致，绝对 URL 是**规格
// 要求**而非选择。站内跳转没有这个约束。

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
