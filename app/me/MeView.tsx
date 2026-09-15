"use client";

import { useState } from "react";
import { useLang } from "../i18n";
import type { Plan } from "../../lib/users";

// /me 的渲染层。服务端组件只喂三个字段进来(见 app/me/page.tsx),这里不碰库、
// 不认识 session —— 它只是把身份摆出来 + 提供登出。

const PLAN_LABEL: Record<Plan, string> = {
  free: "免费",
  paid: "付费",
  dev: "开发者",
};

export default function MeView({
  identity,
  chatId,
  plan,
}: {
  identity: string;
  chatId: string | null;
  plan: Plan;
}) {
  const { t } = useLang();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      // 硬跳转而不是 router.push:要让服务端重新读一次 cookie,
      // 否则客户端路由会拿着缓存的已登录态渲染。
      window.location.href = "/login";
    } catch (e) {
      console.error("[me] logout failed:", e);
      setLoggingOut(false);
    }
  }

  return (
    <main className="ds-main">
      <header className="page-head">
        <div>
          <div className="page-head__eyebrow">
            <span aria-hidden>👤</span>
            <span>{t("我的账号")}</span>
          </div>
          {/* 身份放标题位 —— 见 page.tsx 注释:这是钓鱼自查面,不是装饰。 */}
          <h1 className="page-head__title">{identity}</h1>
          {/* 整句进模板,冒号不留在 JSX 里 —— 硬编码的全角「：」在英文界面
              会变成「Current tier：Free」,标点跟着语言走才对。 */}
          <p className="page-head__desc">
            {t("当前档位：{plan}", { plan: t(PLAN_LABEL[plan]) })}
            {chatId ? ` · Telegram chat ${chatId}` : ""}
          </p>
        </div>
        <div className="page-head__actions">
          <button
            className="ds-btn ds-btn--sm"
            onClick={logout}
            disabled={loggingOut}
          >
            {loggingOut ? t("退出中…") : t("退出登录")}
          </button>
        </div>
      </header>

      <div className="ds-callout">
        {t("如果上面显示的不是你本人的 Telegram 账号，请立即退出登录。")}
      </div>

      <div className="ds-empty">{t("订阅设置即将开放。")}</div>
    </main>
  );
}
