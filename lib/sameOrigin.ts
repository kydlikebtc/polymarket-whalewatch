/**
 * 这个写请求是不是从本站自己的页面发出来的(带会话 cookie 的 JSON 接口用)。
 *
 * 没带 Origin 的放行:这些接口只收 application/json,跨站的 HTML 表单发不出这种请求。
 */
export function sameOrigin(req: Request): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return origin === new URL(process.env.PUBLIC_URL || req.url).origin;
  } catch {
    return false;
  }
}
