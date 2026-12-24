"use client";

import Link from "../Link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useLang } from "../i18n";
import PlatformIcon from "../PlatformIcon";
import { accountErrorMessage } from "../../lib/accountMessages";
import { telegramBotLink } from "../../lib/telegramBotLinks";
import EmailCodeForm from "./EmailCodeForm";
import "./login.css";

type Props = { botUsername: string; discordConfigured?: boolean; emailConfigured?: boolean };

function LoginBody({ botUsername, discordConfigured = false, emailConfigured = false }: Props) {
  const { lang } = useLang();
  const text = (zh: string, en: string) => lang === "zh" ? zh : en;
  const error = useSearchParams().get("e");
  const telegramUrl = telegramBotLink(botUsername, "login");

  return <main className="ds-main login-page">
    <Link className="login-back" href="/">← {text("返回首页", "Back to the home page")}</Link>
    <div className="login-layout">
      <header className="login-intro">
        <p className="login-eyebrow">WhaleWatch · {text("统一账户", "Your account")}</p>
        <h1>{text("登录 WhaleWatch", "Sign in to WhaleWatch")}</h1>
        <p className="login-lead">{text("把你的研究、信号与社区，放在同一个账户里。", "Keep your research, signals and community in one account.")}</p>
        <dl className="login-benefits">
          <div><dt>{text("会员权益共用", "One membership")}</dt><dd>{text("套餐和到期时间跟随账户，网站、Telegram 与 Discord 共用。", "Your plan and expiry apply across the website, Telegram and Discord.")}</dd></div>
          <div><dt>{text("登录方式可绑定", "Linked sign-in options")}</dt><dd>{text("登录后绑定别的登录方式，之后用任一方式进入同一账户。", "Link another method after signing in, then use any of them to access the same account.")}</dd></div>
          <div><dt>{text("订阅与用量保留", "Keep your preferences")}</dt><dd>{text("监控规则、通知偏好和使用额度集中管理。", "Manage your monitors, notification preferences and usage in one place.")}</dd></div>
        </dl>
      </header>
      <section className="login-panel" aria-labelledby="login-options">
        <p className="login-eyebrow">{text("欢迎回来", "Welcome back")}</p>
        <h2 id="login-options">{text("选择登录方式", "Choose how to sign in")}</h2>
        <p className="login-panel__intro">{text("无需设置密码。首次登录将创建免费账户。", "No password to create. Your first sign-in creates a free account.")}</p>
        {error && <div className="login-feedback" role="alert">{accountErrorMessage(error, lang)}</div>}
        <div className="login-provider">
          {discordConfigured
            ? <a className="login-provider__button login-provider__button--discord" href="/api/auth/discord"><PlatformIcon provider="discord" /><span>{text("使用 Discord 登录", "Continue with Discord")}</span><span aria-hidden="true">→</span></a>
            : <button className="login-provider__button" disabled><PlatformIcon provider="discord" /><span>{text("Discord 登录暂未开放", "Discord sign-in coming soon")}</span></button>}
          <p>{discordConfigured ? text("在 Discord 完成授权，自动返回网站。", "Authorize on Discord and return to WhaleWatch.") : text("开通后可在这里登录，也可在账号连接中绑定。", "Once available, sign in here or link it from your account.")}</p>
        </div>
        <div className="login-provider">
          {telegramUrl
            ? <a className="login-provider__button login-provider__button--telegram" href={telegramUrl} rel="noreferrer"><PlatformIcon provider="telegram" /><span>{text("使用 Telegram 登录", "Continue with Telegram")}</span><span aria-hidden="true">→</span></a>
            : <button className="login-provider__button" disabled><PlatformIcon provider="telegram" /><span>{text("Telegram 登录暂不可用", "Telegram sign-in unavailable")}</span></button>}
          <p>{telegramUrl ? text("打开 Bot，点击「开始」，再打开它发送的登录链接。", "Open the bot, tap Start, then open the sign-in link it sends.") : text("请使用另一种登录方式，或联系管理员。", "Use another sign-in method or contact an administrator.")}</p>
        </div>
        {emailConfigured && <div className="login-provider login-email">
          <h3><PlatformIcon provider="email" /><span>{text("或者用邮箱登录", "Or use your email")}</span></h3>
          {/* 整页跳转:顶栏的登录状态要跟着刷新。 */}
          <EmailCodeForm mode="login" onDone={() => window.location.assign("/me")} />
        </div>}
        <aside className="login-existing">
          <h3>{text("已有会员或订阅？", "Already a member?")}</h3>
          <p>{text("请先使用原来的方式登录，再到「账号连接」绑定新的方式，即可保留原有会员与订阅。", "Sign in with your original method, then link the new one in Account connections to retain your membership and subscriptions.")}</p>
        </aside>
        {telegramUrl && <details className="login-help"><summary>{text("Telegram 没有返回登录链接？", "No sign-in link from Telegram?")}</summary><p>{text("在 Bot 私聊中发送 /login 获取新链接。链接有效期为 10 分钟，仅使用一次，请勿转发。", "Send /login in a private chat with the bot. The link is valid for 10 minutes and one use. Do not forward it.")}</p></details>}
      </section>
    </div>
  </main>;
}

export default function LoginView(props: Props) {
  return <Suspense><LoginBody {...props} /></Suspense>;
}
