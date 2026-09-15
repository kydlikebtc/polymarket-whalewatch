// 会话 cookie 名的唯一事实源。
//
// 单独成文件是为了 middleware.ts：它运行在请求管线最前端，若从 lib/sessions.ts
// 取这个常量，会把 better-sqlite3（原生模块）一起拖进 middleware 的 bundle 而
// 构建失败。这里零依赖，两边都能安全引用。
export const SESSION_COOKIE = "ww_session";
