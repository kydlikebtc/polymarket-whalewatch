"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLang } from "../i18n";

type Section = "membership" | "connections" | "monitoring" | "inbox";
type Product = { id: string; name: string; amountMinor: number; currency: string; currencyDecimals: number; durationDays: number; plan: string; manualEnabled: boolean; stripeEnabled: boolean };
type Order = Product & { productId: string; productName: string; status: string; provider: string; createdAt: number; expiresAt: number; cancelable: boolean; manualInstructions: string | null };
type Billing = { membership: { effectivePlan: string; planUntil: number | null }; products: Product[]; orders: Order[]; subscriptions: {id:string;orderId:string;status:string;cancelAtPeriodEnd:boolean;paidUntil:number|null}[] };
type Connections = { telegram: { connected: boolean; username?: string }; discord: { connected: boolean; username?: string; providerUserId?: string; roleSync?: { status: string; lastSyncedAt: number|null } | null }; discordOAuth: { configured: boolean }; linkUrl: string; communityUrl?: string | null };
type Rule = { id: number; name: string; kinds: string[]; categories: string[]; minUsd: number; minWallets: number; conditionId?: string | null; wallet?: string | null; strategyIds: number[]; channels: string[]; active: boolean };
type Notice = { id: number; title: string; content: string; url: string | null; kind: string; emittedAt: number; readAt: number | null };
type Monitoring = { rules: Rule[]; notifications: Notice[]; limits: { rules: number; hourlyMessages: number; delaySec: number; privateChannels: boolean }; kinds: string[]; strategies: { id: number; name: string }[]; delivery: { channel: string; status: string; count: number }[] };
const KIND_LABELS: Record<string, [string, string]> = { large: ["大额成交", "Large trades"], consensus: ["聪明钱共识", "Smart consensus"], cohort: ["同批新钱包", "New wallet cohorts"], discovery: ["聪明钱发现", "Smart discovery"], strategy_entry: ["策略进场", "Strategy entries"], strategy_settle: ["策略结算", "Strategy settlements"], pulse: ["市场日榜", "Market pulse"], scorecard: ["每日战报", "Daily scorecard"], weekly: ["每周报告", "Weekly report"] };
const freshRule = (): Omit<Rule, "id"> & { id?: number } => ({ name: "", kinds: ["consensus"], categories: [], minUsd: 0, minWallets: 0, conditionId: null, wallet: null, strategyIds: [], channels: ["inbox"], active: true });
export function displayMoney(p: Pick<Product, "amountMinor" | "currency" | "currencyDecimals">) { return `${(p.amountMinor / 10 ** p.currencyDecimals).toLocaleString(undefined, { maximumFractionDigits: p.currencyDecimals })} ${p.currency.toUpperCase()}`; }
async function request<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const value = await r.json();
  if (!r.ok) throw new Error(typeof value.error === "string" ? value.error : "Request failed");
  return value;
}

export default function ServiceCenter({ section }: { section: Section }) {
  const { lang } = useLang();
  const text = (zh: string, en: string) => lang === "zh" ? zh : en;
  const kindLabel = (k: string) => KIND_LABELS[k]?.[lang === "zh" ? 0 : 1] ?? k;
  const [billing, setBilling] = useState<Billing | null>(null);
  const [connections, setConnections] = useState<Connections | null>(null);
  const [monitoring, setMonitoring] = useState<Monitoring | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [telegramCode, setTelegramCode] = useState("");
  const [draft, setDraft] = useState(freshRule);
  const orderAttempts = useRef(new Map<string, { requestId: string; orderId?: string }>());
  const load = useCallback(async () => {
    try {
      setError("");
      if (section === "membership") {
        const next = await request<Billing>("/api/me/billing");
        setBilling(next);
        for (const [key, attempt] of orderAttempts.current) {
          if (next.orders.some(order => order.id === attempt.orderId && order.status !== "pending")) orderAttempts.current.delete(key);
        }
      }
      else if (section === "connections") setConnections(await request<Connections>("/api/me/connections"));
      else setMonitoring(await request<Monitoring>("/api/me/notifications"));
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
  }, [section]);
  useEffect(() => { setMessage(""); void load(); }, [load]);
  useEffect(() => {
    if (section !== "monitoring") return;
    const params = new URLSearchParams(window.location.search);
    const kind = params.get("kind"); const wallet = params.get("wallet"); const market = params.get("market");
    if (kind || wallet || market) setDraft({ ...freshRule(), name: wallet ? "钱包关注" : market ? "市场关注" : "信号订阅", kinds: kind && KIND_LABELS[kind] ? [kind] : ["large", "consensus", "discovery"], wallet, conditionId: market });
  }, [section]);
  async function act(fn: () => Promise<void>) { setBusy(true); setError(""); setMessage(""); try { await fn(); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); } finally { setBusy(false); } }
  const date = (sec: number) => new Date(sec * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US");
  const toggle = (field: "kinds" | "channels", value: string) => setDraft(r => ({ ...r, [field]: r[field].includes(value) ? r[field].filter(v => v !== value) : [...r[field], value] }));

  return <section style={{ display: "grid", gap: "var(--s-4)" }} aria-label={section}>
    {error && <div className="ds-callout ds-callout--warn" role="alert">{error}</div>}
    {message && <div className="ds-callout" role="status">{message}</div>}
    {section === "membership" && billing && <>
      <div className="ds-card" style={{ padding: "var(--s-4)" }}>
        <h2>{text("一份会员，连接所有服务", "One membership across your services")}</h2>
        <p className="ds-hint">{text("网站分析、Discord 社区、个人通知、API 和 Webhook 共用当前账户的权益。", "Website analysis, Discord, notifications, API keys and webhooks share this account’s membership.")}</p>
        <div className="service-links">{[["/", "市场扫描", "Scanner"], ["/consensus", "共识监控", "Consensus"], ["/discovery", "聪明钱发现", "Discovery"], ["/follow", "策略中心", "Strategies"], ["/record", "公开战绩", "Track record"]].map(([url,zh,en]) => <Link className="ds-btn ds-btn--sm" key={url} href={url}>{text(zh,en)}</Link>)}</div>
      </div>
      <div className="service-grid">{billing.products.map(p => <article className="ds-card" key={p.id} style={{ padding: "var(--s-4)" }}>
        <h3>{p.name}</h3><p>{displayMoney(p)} · {p.durationDays} {text("天", "days")}</p>
        <div className="service-links">{(["manual", "stripe"] as const).filter(provider => provider === "manual" ? p.manualEnabled : p.stripeEnabled).map(provider => <button className="ds-btn ds-btn--primary" disabled={busy} key={provider} onClick={() => void act(async () => {
          const key = `${p.id}:${provider}`;
          const attempt = orderAttempts.current.get(key) ?? { requestId: crypto.randomUUID() };
          orderAttempts.current.set(key, attempt);
          const r = await request<{ order: Order; checkoutUrl?: string }>("/api/me/billing", { action: "order", productId: p.id, provider, requestId: attempt.requestId });
          attempt.orderId = r.order.id;
          if (r.order.status !== "pending") { orderAttempts.current.delete(key); setMessage(text("这笔订单已处理，请查看下方订单状态。", "This order has already been processed. Check its status below.")); return; }
          if (r.checkoutUrl) window.location.assign(r.checkoutUrl); else setMessage(text("订单已创建，请按订单中的说明付款。确认到账后开通会员。", "Order created. Follow its payment instructions; membership starts after payment confirmation."));
        })}>{text(provider === "manual" ? "创建付款订单" : "在线付款", provider === "manual" ? "Create payment order" : "Pay online")}</button>)}</div>
      </article>)}</div>
      {!billing.products.length && <p className="ds-callout">{text("会员商品尚未上架。已有会员权益继续有效，也可以使用兑换码开通。", "Membership products are not listed yet. Existing memberships remain valid; redemption codes are supported.")}</p>}
      {billing.subscriptions?.length > 0 && <div className="ds-card" style={{padding:"var(--s-4)"}}><h3>{text("自动续费订阅", "Recurring subscriptions")}</h3>{billing.subscriptions.map(s=><div className="service-row" key={s.id}><div>{s.status} · {s.cancelAtPeriodEnd ? text("已关闭到期续费", "Cancels at period end") : text("在账单门户管理续费", "Manage renewal in the billing portal")}<p className="ds-hint">{s.paidUntil ? text("已付款服务有效至：", "Paid service through: ")+date(s.paidUntil) : ""}</p></div><button className="ds-btn" disabled={busy} onClick={()=>void act(async()=>{const r=await request<{portalUrl:string}>("/api/me/billing",{action:"portal",orderId:s.orderId});window.location.assign(r.portalUrl);})}>{text("管理订阅 / 取消续费", "Manage / cancel renewal")}</button></div>)}</div>}
      <form className="ds-card service-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void act(async () => { await request("/api/me/billing", { action: "redeem", code }); setCode(""); setMessage(text("兑换成功，权益已更新。", "Code redeemed. Membership updated.")); window.dispatchEvent(new Event("membership-updated")); }); }}>
        <label>{text("兑换会员", "Redeem membership")}<input className="ds-input" value={code} onChange={e => setCode(e.target.value)} autoComplete="off" placeholder={text("输入兑换码", "Redemption code")} required /></label>
        <button className="ds-btn" disabled={busy || !code}>{text("兑换", "Redeem")}</button>
      </form>
      <div className="ds-card" style={{ padding: "var(--s-4)" }}><h3>{text("我的订单", "My orders")}</h3>{!billing.orders.length && <p className="ds-empty">{text("还没有订单", "No orders yet")}</p>}{billing.orders.map(o => <article key={o.id} className="service-row"><div><strong>{o.productName}</strong> · {displayMoney(o)}<p className="ds-hint">{date(o.createdAt)} · {o.status} · {o.id}</p>{o.status === "pending" && <p className="ds-hint">{text("付款期限：", "Payment deadline: ")}{date(o.expiresAt)}</p>}{o.status === "pending" && o.manualInstructions && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{o.manualInstructions}</p>}</div>{o.cancelable && <button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/billing", { action: "cancelOrder", orderId: o.id }); orderAttempts.current.delete(`${o.productId}:${o.provider}`); setMessage(text("未付款订单已取消", "Unpaid order canceled")); })}>{text("取消未付款订单", "Cancel unpaid order")}</button>}</article>)}</div>
    </>}
    {section === "connections" && connections && <>
      <div className="ds-card" style={{ padding: "var(--s-4)" }}><h2>{text("连接你的平台账户", "Connect your accounts")}</h2><p className="ds-hint">{text("请在当前账户内绑定，让网站会员、Bot 查询和推送使用同一份权益。", "Link accounts here to share your membership with bot queries and notifications.")}</p>
        <div className="service-row"><div><strong>Telegram</strong><p>{connections.telegram.connected ? connections.telegram.username || text("已连接", "Connected") : text("尚未连接", "Not connected")}</p></div></div>
        {!connections.telegram.connected && <form className="service-form" onSubmit={e=>{e.preventDefault();void act(async()=>{await request("/api/me/connections",{provider:"telegram",action:"link",code:telegramCode});setTelegramCode("");setMessage(text("Telegram 已绑定，订阅和会员可共用。","Telegram connected. Your membership and subscriptions are shared."));});}}>
          <p className="ds-hint">{text("先在网站的 Telegram Bot 私聊中发送 /connect，再将它返回的一次性连接码填在这里。连接码仅用于绑定，有效期 10 分钟，请勿转发。", "Send /connect in a private chat with this website’s Telegram bot, then enter its one-time connection code here. The code only links accounts, expires in 10 minutes, and should not be shared.")}</p>
          <label>{text("Telegram 连接码", "Telegram connection code")}<input className="ds-input" value={telegramCode} onChange={e=>setTelegramCode(e.target.value)} required autoComplete="off" /></label>
          <button className="ds-btn" disabled={busy||!telegramCode}>{text("绑定 Telegram", "Connect Telegram")}</button>
          <p className="ds-hint">{text("如果 Telegram 已经属于另一个网站账户，请登录原账户后绑定 Discord；已有账户不会自动合并。", "If Telegram belongs to another website account, sign in to that account and link Discord there. Existing accounts are not merged automatically.")}</p>
        </form>}
        <div className="service-row"><div><strong>Discord</strong><p>{connections.discord.connected ? connections.discord.username || connections.discord.providerUserId : text("尚未连接", "Not connected")}</p>{connections.discord.roleSync && <p className="ds-hint">{text("频道权限同步", "Channel access sync")}: {connections.discord.roleSync.status}</p>}</div>
          {connections.discord.connected ? <button className="ds-btn" disabled={busy || !connections.telegram.connected} onClick={() => void act(async () => { await request("/api/me/connections", { provider: "discord", action: "disconnect" }); setMessage(text("已解除连接并撤回会员角色。", "Disconnected and membership roles removed.")); })}>{text("解除连接", "Disconnect")}</button> : connections.discordOAuth.configured ? <a className="ds-btn ds-btn--primary" href={connections.linkUrl}>{text("连接 Discord", "Connect Discord")}</a> : <p className="ds-hint">{text("Discord 登录正在准备中", "Discord sign-in is not available yet")}</p>}
        </div>
        {connections.communityUrl && <a className="ds-btn" href={connections.communityUrl} target="_blank" rel="noreferrer">{text("加入官方 Discord", "Join our Discord")}</a>}
        <p className="ds-hint">{text("加入服务器后会自动同步会员角色。个人私信需在“监控规则”中主动开启，并允许接收 Bot 私信。", "Member roles sync after you join the server. Enable personal messages in monitoring rules and allow bot DMs.")}</p>
      </div>
    </>}
    {section === "monitoring" && monitoring && <>
      <div className="ds-callout">{text(`已保存 ${monitoring.rules.length} / ${monitoring.limits.rules} 条规则。站内通知延迟 ${monitoring.limits.delaySec / 60} 分钟；外部推送每小时最多 ${monitoring.limits.hourlyMessages} 条。`, `${monitoring.rules.length} / ${monitoring.limits.rules} rules. Inbox delay: ${monitoring.limits.delaySec / 60} min; up to ${monitoring.limits.hourlyMessages} external messages per hour.`)}<br />{text("筛选条件同时生效；没有金额或钱包数据的简报不会匹配对应门槛。修改规则后只接收新事件。", "Filters apply together. Reports without amounts or wallet data cannot meet those thresholds. Changes apply to new events.")}</div>
      <form className="ds-card service-form" onSubmit={e => { e.preventDefault(); void act(async () => { await request("/api/me/notifications", { action: "save", rule: {...draft,categories:draft.categories.map(s=>s.trim()).filter(Boolean)} }); setDraft(freshRule()); setMessage(text("监控规则已保存", "Monitoring rule saved")); }); }}>
        <h3>{draft.id ? text("编辑监控", "Edit monitor") : text("新建监控", "New monitor")}</h3>
        <label>{text("名称", "Name")}<input className="ds-input" required maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <fieldset><legend>{text("接收事件", "Events")}</legend><div className="service-checks">{monitoring.kinds.map(k => <label key={k}><input type="checkbox" checked={draft.kinds.includes(k)} onChange={() => toggle("kinds", k)} /> {kindLabel(k)}</label>)}</div></fieldset>
        <div className="service-grid">
          <label>{text("最低金额（美元）", "Minimum USD")}<input className="ds-input" type="number" min="0" value={draft.minUsd} onChange={e => setDraft({ ...draft, minUsd: Number(e.target.value) })} /></label>
          <label>{text("最少钱包数", "Minimum wallets")}<input className="ds-input" type="number" min="0" value={draft.minWallets} onChange={e => setDraft({ ...draft, minWallets: Number(e.target.value) })} /></label>
          <label>{text("分类（逗号分隔，可留空）", "Categories (comma-separated, optional)")}<input className="ds-input" value={draft.categories.join(",")} placeholder="politics,sports" onChange={e => setDraft({ ...draft, categories: e.target.value.split(",") })} /></label>
          <label>{text("市场 ID（可留空）", "Market ID (optional)")}<input className="ds-input" value={draft.conditionId || ""} onChange={e => setDraft({ ...draft, conditionId: e.target.value || null })} /></label>
          <label>{text("钱包地址（可留空）", "Wallet address (optional)")}<input className="ds-input" value={draft.wallet || ""} placeholder="0x…" onChange={e => setDraft({ ...draft, wallet: e.target.value || null })} /></label>
          <label>{text("策略", "Strategy")}<select className="ds-input" value={draft.strategyIds[0] ?? ""} onChange={e => setDraft({ ...draft, strategyIds: e.target.value ? [Number(e.target.value)] : [] })}><option value="">{text("全部开放策略", "All published strategies")}</option>{monitoring.strategies.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        </div>
        <fieldset><legend>{text("通知渠道", "Notification channels")}</legend><div className="service-checks">{["inbox", "telegram", "discord"].map(c => <label key={c}><input type="checkbox" checked={draft.channels.includes(c)} disabled={c !== "inbox" && !monitoring.limits.privateChannels} onChange={() => toggle("channels", c)} /> {c === "inbox" ? text("站内通知", "Inbox") : c === "telegram" ? "Telegram" : "Discord DM"}</label>)}</div></fieldset>
        <div className="service-links"><button className="ds-btn ds-btn--primary" disabled={busy || !draft.kinds.length || !draft.channels.length}>{text("保存规则", "Save rule")}</button>{draft.id && <button className="ds-btn" type="button" onClick={() => setDraft(freshRule())}>{text("取消编辑", "Cancel")}</button>}</div>
      </form>
      <div className="ds-card" style={{ padding: "var(--s-4)" }}>{!monitoring.rules.length && <p className="ds-empty">{text("创建第一条规则，开始接收你关注的信号。", "Create your first rule to receive signals you care about.")}</p>}{monitoring.rules.map(r => <article key={r.id} className="service-row"><div><strong>{r.name}</strong><p className="ds-hint">{r.kinds.map(kindLabel).join(" · ")} → {r.channels.join(" / ")}{r.active ? "" : text(" · 已暂停", " · Paused")}</p></div><div className="service-links"><button className="ds-btn ds-btn--sm" onClick={() => setDraft(r)}>{text("编辑", "Edit")}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/notifications", { action: "save", rule: { ...r, active: !r.active } }); })}>{r.active ? text("暂停", "Pause") : text("恢复", "Resume")}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/notifications", { action: "delete", id: r.id }); })}>{text("删除", "Delete")}</button></div></article>)}</div>
    </>}
    {section === "inbox" && monitoring && <>
      <div className="service-row"><h2>{text("我的通知", "My notifications")}</h2><button className="ds-btn ds-btn--sm" onClick={() => void load()}>{text("刷新", "Refresh")}</button></div>
      {monitoring.delivery.length > 0 && <p className="ds-hint">{monitoring.delivery.map(d => `${d.channel} · ${d.status}: ${d.count}`).join(" / ")}</p>}
      {!monitoring.notifications.length && <p className="ds-callout">{text("暂无通知。在监控规则中选择事件后，新匹配结果会出现在这里。", "No notifications yet. Create a monitoring rule to receive new matching events.")}</p>}
      {monitoring.notifications.map(n => <article className="ds-card" key={n.id} style={{ padding: "var(--s-4)", opacity: n.readAt ? .72 : 1 }}><p className="ds-hint">{kindLabel(n.kind)} · {date(n.emittedAt)}</p><h3>{n.title}</h3><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.content}</p><div className="service-links">{n.url && /^(https?:\/\/|\/(?!\/))/.test(n.url) && <a className="ds-btn ds-btn--sm" href={n.url} rel="noreferrer">{text("查看详情", "View details")}</a>}{!n.readAt && <button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/notifications", { action: "read", id: n.id }); })}>{text("标为已读", "Mark read")}</button>}</div></article>)}
    </>}
    {!error && ((section === "membership" && !billing) || (section === "connections" && !connections) || ((section === "monitoring" || section === "inbox") && !monitoring)) && <p className="ds-empty">{text("加载中…", "Loading…")}</p>}
  </section>;
}
