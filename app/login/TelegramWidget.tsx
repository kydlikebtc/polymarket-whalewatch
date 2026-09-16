"use client";

import { useEffect, useRef, useState } from "react";
import { useLang } from "../i18n";

// Telegram Login Widget 的挂载点。
//
// 两件事让它必须是个独立的客户端组件：
//
// 1. **widget 是 Telegram 注入的第三方 <script>**，只能在挂载后用命令式
//    appendChild 插入 —— React 不会渲染 <script src> 的副作用。
// 2. **localhost 下不能渲染**。Widget 要求 bot 在 BotFather 里 /setdomain
//    绑定了当前域名，localhost 绑不了；强行渲染的结果是用户点下去看到
//    "Bot domain invalid"，比不显示更糟。判断放在 useEffect 里（而不是
//    SSR 期）是因为服务端不知道浏览器地址栏里是什么。
//
// 未渲染时本组件什么都不画 —— 登录页的 bot 深链兜底始终在，不依赖它。
//
// ⚠️ botUsername 由服务端父组件注入，**不要**改成在这里读
// `process.env.NEXT_PUBLIC_*`：那是构建时内联的，而本项目 env 走 compose 的
// env_file（运行时），线上会恒为空串。详见 app/login/page.tsx 的注释。

/** Telegram 不接受 localhost / 私有地址作为 widget 域名。 */
function widgetUsable(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return false;
  if (h === "127.0.0.1" || h === "::1") return false;
  if (
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  ) {
    return false;
  }
  return h.includes(".");
}

export default function TelegramWidget({
  botUsername,
}: {
  botUsername: string;
}) {
  const { t } = useLang();
  const host = useRef<HTMLDivElement>(null);
  const [usable, setUsable] = useState<boolean | null>(null);

  useEffect(() => {
    setUsable(widgetUsable(window.location.hostname) && !!botUsername);
  }, [botUsername]);

  useEffect(() => {
    if (usable !== true || !host.current) return;
    // 已插入过就不再插一次（严格模式下 effect 会跑两遍）。
    if (host.current.childElementCount > 0) return;

    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-widget.js?22";
    s.async = true;
    s.setAttribute("data-telegram-login", botUsername);
    s.setAttribute("data-size", "large");
    s.setAttribute("data-radius", "6");
    // 服务端回调：Telegram 把签名参数拼进 query 重定向过来，那条路由验签后
    // 直接置 cookie。用 data-auth-url 而不是 data-onauth（JS 回调）——
    // 后者要再发一次 fetch 才能把结果交给服务端，多一跳且更容易被扩展干扰。
    s.setAttribute(
      "data-auth-url",
      `${window.location.origin}/api/auth/telegram`,
    );
    // 不申请写权限：本站从不代用户发消息。
    s.setAttribute("data-request-access", "");
    host.current.appendChild(s);
  }, [usable, botUsername]);

  if (usable !== true) return null;

  return (
    <div>
      <div ref={host} />
      <p className="ds-hint">{t("点上方按钮授权，完成后自动返回本页面。")}</p>
    </div>
  );
}
