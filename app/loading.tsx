"use client";

// 全站默认加载态。
//
// 这不只是"好看一点":没有 loading 边界时,Next 的客户端导航是**阻塞式**的
// —— 点击链接后浏览器停在旧页面不动,直到新路由的服务端 payload 就绪才
// 整屏切换。页面越重、服务器越远,这段"点了没反应"的空窗越长(用户实测
// 「点击顶部 tab 跳转很慢,还不算跳转后的页面加载」说的就是它)。
// 有了这个文件,路由切换立即发生并渲染骨架,真实内容随后填充。
//
// 骨架本身在 ./PageSkeleton(宽页面的路由用它的 wide 版,见 app/markets/loading.tsx)。
// 首页(仪表盘)也是宽页面,但它没法有自己的 loading.tsx:app/loading.tsx 就是 `/` 这
// 一段的加载态,同时也是所有没有自己加载态的路由的兜底。所以这里看一眼要去的地址,
// 去首页就给宽的、六格指标条的骨架。

import { usePathname } from "next/navigation";
import { PageSkeleton } from "./PageSkeleton";

export default function Loading() {
  const home = usePathname() === "/";
  return <PageSkeleton wide={home} kpi={home ? 6 : 4} />;
}
