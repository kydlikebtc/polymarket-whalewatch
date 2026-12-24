"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { routeOf } from "../lib/pageRoutes";

// 打开一页就给这一种页面加一次(下一轮优化 R14)。发出去的只有页面的样子,比如 /wallet/[address],
// 看的是哪个钱包留在浏览器里。不写 cookie,不编访客号。自动化浏览器、存过管理令牌的浏览器(站长自己)
// 不数。
export function VisitCounter() {
  const pathname = usePathname();
  const route = pathname ? routeOf(pathname) : null;
  useEffect(() => {
    if (route == null || navigator.webdriver) return;
    try {
      if (window.localStorage.getItem("adminToken")) return;
    } catch {
      // 读不了本机存储(隐私模式)照样数
    }
    // 晚一点发:让给页面自己的请求;一秒之内又走了的不算看过。
    const id = setTimeout(() => {
      void fetch("/api/visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ route }),
        keepalive: true,
      }).catch(() => {});
    }, 1_000);
    return () => clearTimeout(id);
    // 同一种页面换一个(从一个钱包到另一个钱包)也算一次,所以跟着 pathname 走。
  }, [route, pathname]);
  return null;
}
