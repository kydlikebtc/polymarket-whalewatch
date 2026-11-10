import { NextResponse, type NextRequest } from "next/server";
import { legacyScanRedirect } from "./app/home/legacyScanLink";
import { SESSION_COOKIE } from "./lib/sessionCookie";

// 要在页面开始渲染之前发的两种跳转。Next 16 的 proxy 约定(旧名 middleware,16 起已弃用)。
//
// 为什么需要它:app/loading.tsx 让每个页面都被 Suspense 包住流式渲染,于是
// Server Component 里的 redirect() 只能降级成 <meta http-equiv="refresh"
// content="1;url=…">—— 人要盯着骨架屏一秒才跳走,爬虫和 curl 看到的是 200。proxy
// 跑在流式开始之前,能发真正的跳转。
//
// 一、登录态的**快速路径**(2026-09-15 用户体系批次 1),/me 下面的页面。
//
// **它只看 cookie 在不在,不查库**,分工是刻意的:
//
//   middleware(本文件) —— 零 DB 开销的快速路径。没有 cookie = 肯定没登录,
//     直接 302,这是未登录访问里的绝大多数。
//   页面(app/me/page.tsx) —— 权威校验。cookie 存在但已过期/已吊销/用户被封,
//     由 verifySession 判定。这类请求仍会走 meta refresh 降级,但它罕见。
//
// 反过来把校验搬进 middleware 是行不通的:它无法 import lib/sessions.ts
// (better-sqlite3 是原生模块,进不了 middleware 的 bundle),而且那会给每个
// 请求都加一次 DB 点查。
//
// 安全性不依赖本文件:middleware 只做体验优化,伪造一个 cookie 值也只是让人
// 走到页面那层被 verifySession 拒掉,拿不到任何数据。
//
// 二、老的大单流链接(2026-11-10 首页改成仪表盘),只看 `/`。
//
// 首页还是扫描器的时候,筛选条件写在 `/` 的查询串里。带着这些参数来的 `/` 转到 /trades,
// 参数原样带上;不带的照常是仪表盘。规则在 app/home/legacyScanLink.ts(有测试)。
// 用临时跳转(307),不用永久跳转:浏览器会把永久跳转按整条地址记死,以后仪表盘自己要往
// 地址栏里写状态的时候改不回来。
export default function proxy(req: NextRequest) {
  if (req.nextUrl.pathname === "/") {
    const target = legacyScanRedirect(req.nextUrl.searchParams);
    return target
      ? NextResponse.redirect(new URL(target, req.url), 307)
      : NextResponse.next();
  }
  if (!req.cookies.get(SESSION_COOKIE)?.value) {
    const url = new URL("/login", req.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

// 只拦首页和需要登录的页面。批次 3 加 /me 的子路由时,:path* 已经覆盖。
export const config = {
  matcher: ["/", "/me/:path*"],
};
