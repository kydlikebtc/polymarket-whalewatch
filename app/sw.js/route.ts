// 浏览器推送的服务工作线程(下一轮脑暴 W14,lib/webPush.ts)。镜像里不带 public/(Dockerfile 只拷 .next、
// app、lib…),所以用路由给出来:/sw.js,作用域是整个站。
// 源码在 lib/webPushWorker.ts。

import { SW_SOURCE } from "../../lib/webPushWorker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(SW_SOURCE, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      // 改了能尽快生效:浏览器本来就每 24 小时以内重新检查一次服务工作线程。
      "cache-control": "no-cache",
      "service-worker-allowed": "/",
    },
  });
}
