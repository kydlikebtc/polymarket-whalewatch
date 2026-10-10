"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useLang } from "../i18n";

// 登录入口页(2026-09-15 用户体系批次 1)。
//
// 这一页**只负责把人送去 Telegram**,不签发也不消费任何登录码:
//
//   · 签发在 bot 侧(lib/botCommands.ts 的 /login 分支)—— 那一刻 chat_id
//     已经确定,不存在「码已签发但归属未定」的中间态,会话固定攻击因而无处
//     落脚(设计 §4.1)。
//   · 消费在 /api/auth/login —— Next 只允许 Route Handler 写 cookie。
//
// 所以本页没有状态机,也不需要轮询:点按钮 → Telegram → bot 回链接 → 点开
// 就登录好了。

/** URL 上的 ?e= 到人话。未知值兜底成空串,不把内部标识吐给用户。 */
function errorText(t: (zh: string) => string, code: string | null): string {
  switch (code) {
    case "expired":
      return t(
        "登录链接已过期（有效期 10 分钟）。回到 Telegram 重新发送 /login 即可。",
      );
    case "consumed":
      return t(
        "这个登录链接已经用过了。回到 Telegram 重新发送 /login 获取新的。",
      );
    case "unknown":
    case "missing":
      return t("登录链接无效。回到 Telegram 发送 /login 获取新的链接。");
    default:
      return "";
  }
}

function LoginBody({ botUsername, discordConfigured }: { botUsername: string; discordConfigured: boolean }) {
  const { t, lang } = useLang();
  const error = useSearchParams().get("e");
  const err = errorText(t, error) || (error ? (lang === "zh" ? "Discord 授权未完成，请重新登录。已有账号请先登录，再到平台连接中绑定。" : "Discord authorization was not completed. Sign in again; link existing accounts from Connections.") : "");

  return (
    <main className="ds-main">
      <header className="page-head">
        <div>
          <div className="page-head__eyebrow">
            <span aria-hidden>🔑</span>
            <span>{t("无需密码")}</span>
          </div>
          <h1 className="page-head__title">{t("登录 WhaleWatch")}</h1>
          <p className="page-head__desc">
            {lang === "zh" ? "登录后管理会员、网站服务、监控规则和跨平台推送。" : "Sign in to manage your membership, services, monitors and notifications."}
          </p>
        </div>
      </header>

      {err ? (
        <div className="ds-callout ds-callout--warn" role="alert">
          {err}
        </div>
      ) : null}

      <div className="ds-card" style={{ padding: "var(--s-4)", marginBottom: "var(--s-4)" }}>
        <p>{lang === "zh" ? "使用 Discord 登录" : "Sign in with Discord"}</p>
        {discordConfigured ? <a className="ds-btn ds-btn--primary" href="/api/auth/discord">{lang === "zh" ? "继续使用 Discord" : "Continue with Discord"}</a> : <p className="ds-hint">{lang === "zh" ? "Discord 登录正在准备中。" : "Discord sign-in is not available yet."}</p>}
        <p className="ds-hint">{lang === "zh" ? "已有 Telegram 账户？请先用 Telegram 登录，再在“平台连接”中绑定 Discord，保留原有会员与订阅。" : "Already use Telegram? Sign in with Telegram first, then link Discord in Connections to retain your membership and subscriptions."}</p>
      </div>
      <div className="ds-card">
        <p>{t("在 Telegram 里登录")}</p>
        {botUsername ? (
          <>
            <p style={{ marginTop: "var(--s-2)" }}>
              <a
                className="ds-btn ds-btn--primary"
                href={`https://t.me/${botUsername}?start=login`}
                rel="noreferrer"
              >
                {t("打开 Telegram")}
              </a>
            </p>
            <p className="ds-hint">
              {t(
                "也可以直接在 Telegram 里给机器人发送 /login，它会回你一条登录链接。",
              )}
            </p>
          </>
        ) : (
          /* 没配 TELEGRAM_BOT_USERNAME 时**说出来**,而不是少画一个按钮。
             这条路径现在是唯一的,静默失败会让整页变成一张没有出口的白卡 ——
             上一次 NEXT_PUBLIC_* 事故正是"按钮无声消失、无人知道为什么"
             (见 app/login/page.tsx 头注)。 */
          <div
            className="ds-callout ds-callout--warn"
            role="alert"
            style={{ marginTop: "var(--s-2)" }}
          >
            {t(
              "登录暂不可用：站点未配置机器人用户名。请联系管理员设置 TELEGRAM_BOT_USERNAME 后重试。",
            )}
          </div>
        )}
      </div>

      <div className="ds-callout">
        {t("⚠️ 机器人发来的登录链接请勿转发 —— 拿到它的人可以登入你的账号。")}
      </div>
    </main>
  );
}

// useSearchParams 要求包在 Suspense 里,否则整页被强制动态渲染。
export default function LoginView({ botUsername, discordConfigured = false }: { botUsername: string; discordConfigured?: boolean }) {
  return (
    <Suspense>
      <LoginBody botUsername={botUsername} discordConfigured={discordConfigured} />
    </Suspense>
  );
}
