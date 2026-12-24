"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "../Link";
import { useRouter } from "next/navigation";
import { useLang } from "../i18n";
import PlatformIcon from "../PlatformIcon";
import WebPushCard from "./WebPushCard";
import EmailCodeForm from "../login/EmailCodeForm";
import { accountErrorMessage } from "../../lib/accountMessages";
import "./connections.css";

type Connections = {
  account: { id: number; plan: string; planUntil: number | null };
  telegram: { connected: boolean; username?: string | null; providerUserId?: string };
  discord: { connected: boolean; username?: string | null; providerUserId?: string; canDisconnect?: boolean; roleSync?: { status: string; lastSyncedAt: number | null } };
  email: { available: boolean; address: string | null; canDisconnect: boolean };
  discordOAuth: { configured: boolean };
  telegramConnectUrl: string | null;
  communityUrl: string | null;
};

async function request<T>(body?: unknown): Promise<T> {
  const response = await fetch("/api/me/connections", body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : { cache: "no-store" });
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : "unavailable");
  return value;
}

export default function ConnectionsPanel() {
  const { lang } = useLang();
  const router = useRouter();
  const text = (zh: string, en: string) => lang === "zh" ? zh : en;
  const [connections, setConnections] = useState<Connections | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);
  const requestVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    try {
      const next = await request<Connections>();
      if (version === requestVersion.current) setConnections(next);
    } finally { if (version === requestVersion.current) setLoading(false); }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setError(params.get("connection_error") ?? "");
    setNotice(params.get("connection") === "discord_linked" ? "discord_linked" : "");
    void load().catch(e => setError(e instanceof Error ? e.message : "unavailable"));
    return () => { requestVersion.current++; };
  }, [load]);

  async function act(action: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : "unavailable"); }
    finally { setBusy(false); }
  }
  async function bindTelegram(event: FormEvent) {
    event.preventDefault();
    await act(async () => {
      const result = await request<{ telegram: Connections["telegram"] }>({ provider: "telegram", action: "link", code: code.trim() });
      setConnections(current => current ? { ...current, telegram: result.telegram, discord: { ...current.discord, canDisconnect: true }, email: { ...current.email, canDisconnect: current.email.address != null } } : current);
      setCode("");
      setNotice("telegram_linked");
      router.refresh();
    });
  }
  async function disconnectDiscord() {
    await act(async () => {
      await request({ provider: "discord", action: "disconnect" });
      setConnections(current => current ? { ...current, discord: { connected: false } } : current);
      setConfirmDisconnect(false);
      setNotice("disconnected");
      router.refresh();
    });
  }
  // 绑定和解绑都会改变另外几种方式能不能解绑,所以整份重读,不在本地拼。
  async function emailLinked() {
    await act(load);
    setNotice("email_linked");
    router.refresh();
  }
  async function disconnectEmail() {
    await act(async () => {
      await request({ provider: "email", action: "disconnect" });
      setConfirmEmail(false);
      await load();
      setNotice("email_removed");
      router.refresh();
    });
  }
  const date = (seconds: number) => new Date(seconds * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US");
  const roleStatus = connections?.discord.roleSync?.status;
  const roleMessage = roleStatus === "synced"
    ? text("频道权限已与当前会员同步。", "Channel access matches your current membership.")
    : roleStatus === "not_in_guild"
      ? text("尚未加入官方服务器。加入后会自动同步会员频道权限。", "Join the official server to sync your member channel access.")
      : roleStatus === "failed"
        ? text("频道权限同步暂未完成，系统会自动重试。网站会员权益仍然有效。", "Channel access sync is pending a retry. Your website membership remains valid.")
        : text("频道权限等待同步。加入服务器后通常在一分钟内更新。", "Channel access is waiting to sync, usually within a minute after joining the server.");

  return <section className="connections-panel" aria-label={text("账号连接", "Account connections")}>
    <header className="connections-heading">
      <div><h2>{text("账号连接", "Account connections")}</h2><p>{text("为同一个 WhaleWatch 账户添加登录方式，共用会员、订阅和使用额度。", "Add sign-in methods to the same WhaleWatch account and share your membership, subscriptions and usage.")}</p></div>
      <button className="ds-btn ds-btn--sm" disabled={busy || loading} onClick={() => void act(load)}>{loading ? text("读取中…", "Loading…") : text("刷新连接状态", "Refresh connections")}</button>
    </header>

    {error && <div className="connection-feedback connection-feedback--error" role="alert"><p>{accountErrorMessage(error, lang)}</p>{["未登录", "session_changed", "login_required"].includes(error) && <Link href="/login">{text("重新登录", "Sign in again")}</Link>}</div>}
    {((notice === "discord_linked" && connections?.discord.connected) || (notice === "telegram_linked" && connections?.telegram.connected)) && <div className="connection-feedback" role="status">{text("绑定成功。之后用哪种方式登录都是同一个账户，原有会员与订阅保持不变。", "Account linked. Any of your sign-in methods now opens this account. Your membership and subscriptions stay with it.")}</div>}
    {notice === "disconnected" && <div className="connection-feedback" role="status">{text("Discord 已解除绑定，频道会员角色已撤回。网站会员仍保留，可继续用别的方式登录。", "Discord is disconnected and member roles were removed. Your website membership is retained; sign in with your other method.")}</div>}

    {notice === "email_linked" && connections?.email.address && <div className="connection-feedback" role="status">{text("邮箱绑定成功。之后可以用它收验证码登录同一账户。", "Email linked. You can now sign in to this account with a code sent to it.")}</div>}
    {notice === "email_removed" && <div className="connection-feedback" role="status">{text("邮箱已解除绑定。", "The email was removed from this account.")}</div>}

    {!connections && loading && <div className="connection-loading" role="status">{text("正在读取账户与会员信息…", "Loading your account and membership…")}</div>}
    {connections && <>
      <div className="connection-membership">
        <div><span className="connection-caption">WhaleWatch #{connections.account.id}</span><h3>{connections.account.plan === "paid" ? text("会员", "Member") : connections.account.plan === "dev" ? text("开发者会员", "Developer") : text("免费账户", "Free account")}</h3><p>{connections.account.plan === "free" ? text("绑定平台不会改变当前套餐。", "Linking a platform does not change your plan.") : connections.account.planUntil ? text("有效至 ", "Valid until ") + date(connections.account.planUntil) : text("长期有效", "No expiry")}</p></div>
        <div className="connection-membership__scope"><strong>{text("一份会员，跨平台使用", "One membership across platforms")}</strong><p>{text("网站权益、Telegram 服务与 Discord 会员角色均以此账户为准。", "Website access, Telegram services and Discord roles all follow this account.")}</p><Link href="/me?tab=membership">{text("查看会员与订单", "View membership and orders")} →</Link></div>
      </div>

      <div className="connection-grid">
        <article className="connection-card" aria-labelledby="telegram-connection">
          <header><span className="connection-icon connection-icon--telegram"><PlatformIcon provider="telegram" /></span><h3 id="telegram-connection">Telegram</h3><span className={`connection-badge${connections.telegram.connected ? " connection-badge--linked" : ""}`}>{connections.telegram.connected ? text("已绑定", "Linked") : text("未绑定", "Not linked")}</span></header>
          {connections.telegram.connected ? <>
            <p className="connection-identity">{connections.telegram.username ? `@${connections.telegram.username}` : connections.telegram.providerUserId}</p>
            <p className="connection-copy">{text("可用于登录和接收已订阅的 Telegram 通知。", "Use Telegram to sign in and receive the notifications you subscribe to.")}</p>
            <div className="connection-note">{text("会员和订阅保存在当前 WhaleWatch 账户中。", "Your membership and subscriptions belong to this WhaleWatch account.")}</div>
          </> : <form className="connection-form" onSubmit={bindTelegram}>
            <p className="connection-copy">{text("从 Bot 获取连接码，在当前页面完成绑定。", "Get a connection code from the bot and enter it here.")}</p>
            <div className="connection-step"><span aria-hidden="true">1</span><div><strong>{text("打开 Telegram Bot", "Open the Telegram bot")}</strong><p>{text("点击「开始」获取连接码，也可发送 /connect。", "Tap Start to get a code, or send /connect.")}</p>{connections.telegramConnectUrl ? <a className="ds-btn ds-btn--sm" href={connections.telegramConnectUrl} target="_blank" rel="noreferrer">{text("获取 Telegram 连接码", "Get a Telegram connection code")} ↗</a> : <p>{text("Bot 入口暂不可用，请联系管理员。", "The bot link is unavailable. Contact an administrator.")}</p>}</div></div>
            <div className="connection-step"><span aria-hidden="true">2</span><div><label htmlFor="telegram-connection-code">{text("填写一次性连接码", "Enter the one-time code")}</label><input id="telegram-connection-code" className="ds-input" value={code} onChange={e => setCode(e.target.value)} maxLength={128} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="wwtg_…" required disabled={busy} aria-describedby="telegram-code-help" /><p id="telegram-code-help">{text("10 分钟内有效，请勿转发给他人。", "Valid for 10 minutes. Do not share it.")}</p></div></div>
            <button className="ds-btn ds-btn--primary" disabled={busy || !code.trim()}>{busy ? text("处理中…", "Working…") : text("验证并绑定 Telegram", "Verify and link Telegram")}</button>
          </form>}
        </article>

        <article className="connection-card" aria-labelledby="discord-connection">
          <header><span className="connection-icon connection-icon--discord"><PlatformIcon provider="discord" /></span><h3 id="discord-connection">Discord</h3><span className={`connection-badge${connections.discord.connected ? " connection-badge--linked" : ""}`}>{connections.discord.connected ? text("已绑定", "Linked") : text("未绑定", "Not linked")}</span></header>
          {connections.discord.connected ? <>
            <p className="connection-identity">{connections.discord.username || connections.discord.providerUserId}</p>
            <p className="connection-copy">{text("可用于登录，会员频道权限按当前账户自动同步。", "Use Discord to sign in. Member channel access follows this account.")}</p>
            <div className="connection-note"><strong>{text("社区访问", "Community access")}</strong><p>{roleMessage}</p>{connections.discord.roleSync?.lastSyncedAt && <p>{text("最近同步：", "Last synced: ")}{date(connections.discord.roleSync.lastSyncedAt)}</p>}{connections.communityUrl && <a href={connections.communityUrl} target="_blank" rel="noreferrer">{text("打开官方 Discord", "Open the official Discord")} ↗</a>}</div>
            {confirmDisconnect ? <div className="connection-confirm"><p>{text("解除后将撤回 Discord 会员角色。网站会员保留，你仍可用别的方式登录。", "Disconnecting removes Discord member roles. Your website membership remains, and you can sign in with your other method.")}</p><div className="connection-actions"><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void disconnectDiscord()}>{text("确认解除绑定", "Confirm disconnect")}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => setConfirmDisconnect(false)}>{text("取消", "Cancel")}</button></div></div>
              : <button className="connection-disconnect" disabled={busy || !connections.discord.canDisconnect} onClick={() => setConfirmDisconnect(true)}>{text("解除 Discord 绑定", "Disconnect Discord")}</button>}
            {!connections.discord.canDisconnect && <p className="connection-copy">{text("这是你唯一的登录方式。先绑定另一种，才可解除 Discord。", "This is your only sign-in method. Link another one before disconnecting Discord.")}</p>}
          </> : <>
            <p className="connection-copy">{text("绑定后可使用 Discord 登录，并在加入服务器后同步会员频道权限。", "Link Discord to sign in and sync member channel access after joining the server.")}</p>
            <button className="ds-btn ds-btn--primary" disabled={busy || !connections.discordOAuth.configured} onClick={() => void act(async () => { const result = await request<{ authorizationUrl: string }>({ provider: "discord", action: "link" }); window.location.assign(result.authorizationUrl); })}>{busy ? text("处理中…", "Working…") : connections.discordOAuth.configured ? text("授权并绑定 Discord", "Authorize and link Discord") : text("Discord 绑定暂未开放", "Discord linking coming soon")}</button>
            <p className="connection-copy">{text("授权完成后自动返回。仅读取 Discord 账号身份。", "You will return here after authorization. Only your Discord account identity is requested.")}</p>
          </>}
        </article>
        {(connections.email.available || connections.email.address) && <article className="connection-card" aria-labelledby="email-connection">
          <header><span className="connection-icon connection-icon--email"><PlatformIcon provider="email" /></span><h3 id="email-connection">{text("邮箱", "Email")}</h3><span className={`connection-badge${connections.email.address ? " connection-badge--linked" : ""}`}>{connections.email.address ? text("已绑定", "Linked") : text("未绑定", "Not linked")}</span></header>
          {connections.email.address ? <>
            <p className="connection-identity">{connections.email.address}</p>
            <p className="connection-copy">{connections.email.available ? text("可用验证码登录。提醒不会发到邮箱，请在上面的平台或浏览器推送里接收。", "Sign in with a code sent to this address. Alerts are not sent by email; receive them on the platforms above or as browser push.") : text("邮箱登录暂未开放，请用别的方式登录。", "Email sign-in is not available right now. Use your other method.")}</p>
            {confirmEmail ? <div className="connection-confirm"><p>{text("解除后不能再用这个邮箱登录。会员和订阅不受影响。", "You will no longer be able to sign in with this email. Your membership and subscriptions are not affected.")}</p><div className="connection-actions"><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void disconnectEmail()}>{text("确认解除绑定", "Confirm removal")}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => setConfirmEmail(false)}>{text("取消", "Cancel")}</button></div></div>
              : <button className="connection-disconnect" disabled={busy || !connections.email.canDisconnect} onClick={() => setConfirmEmail(true)}>{text("解除邮箱绑定", "Remove this email")}</button>}
            {!connections.email.canDisconnect && <p className="connection-copy">{text("这是你唯一的登录方式。先绑定另一种，才可解除邮箱。", "This is your only sign-in method. Link another one before removing the email.")}</p>}
          </> : <>
            <p className="connection-copy">{text("绑定后可以用验证码登录，Telegram 或 Discord 用不了的时候也进得来。", "Link an email to sign in with a code, also when Telegram or Discord is unavailable.")}</p>
            <EmailCodeForm mode="link" onDone={() => void emailLinked()} />
          </>}
        </article>}
        <WebPushCard />
      </div>
      <p className="connection-footnote">{text("同一个平台账号只能绑定一个 WhaleWatch 账户。若你已经分别注册了两个账户，请先联系管理员核对归属，再处理合并。", "Each platform identity can belong to one WhaleWatch account. If you already have two separate accounts, contact an administrator to verify ownership before merging.")}</p>
    </>}
  </section>;
}
