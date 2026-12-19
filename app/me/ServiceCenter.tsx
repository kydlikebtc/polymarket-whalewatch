"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLang } from "../i18n";
import { ruleDraftFromSearch } from "../../lib/savedScreensRules";

type Section = "membership" | "monitoring" | "inbox";
type Product = { id: string; name: string; amountMinor: number; currency: string; currencyDecimals: number; durationDays: number; plan: string; manualEnabled: boolean; stripeEnabled: boolean };
type Order = Product & { productId: string; productName: string; status: string; provider: string; createdAt: number; expiresAt: number; cancelable: boolean; manualInstructions: string | null };
type Billing = { membership: { effectivePlan: string; planUntil: number | null }; products: Product[]; orders: Order[]; subscriptions: {id:string;orderId:string;status:string;cancelAtPeriodEnd:boolean;paidUntil:number|null}[] };
type Direction = "up" | "down" | "either";
type Rule = { id: number; name: string; kinds: string[]; categories: string[]; minUsd: number; minWallets: number; conditionId?: string | null; wallet?: string | null; strategyIds: number[]; channels: string[]; active: boolean; crossCents: number | null; crossOutcome: number; crossDirection: Direction; movePp: number; moveDirection: Direction; surgeRatio: number; oiHours: 1 | 4 | 24; oiPct: number; oiDirection: Direction; matchOn: MatchOn; maxChaseCents: number | null; stakeUsd: number | null; followableOnly: boolean; verdictFollowOnly?: boolean; webPush?: boolean; walletGroupId?: number | null };
type MatchOn = "fill" | "order";
type Notice = { id: number; title: string; content: string; url: string | null; kind: string; emittedAt: number; readAt: number | null };
type Monitoring = { rules: Rule[]; notifications: Notice[]; limits: { rules: number; hourlyMessages: number; delaySec: number; privateChannels: boolean }; kinds: string[]; strategies: { id: number; name: string }[]; delivery: { channel: string; status: string; count: number }[] };
const KIND_LABELS: Record<string, [string, string]> = { large: ["大额成交", "Large trades"], consensus: ["聪明钱共识", "Smart consensus"], cohort: ["同批新钱包", "New wallet cohorts"], discovery: ["聪明钱发现", "Smart discovery"], strategy_entry: ["策略进场", "Strategy entries"], strategy_settle: ["策略结算", "Strategy settlements"], pulse: ["市场日榜", "Market pulse"], scorecard: ["每日战报", "Daily scorecard"], weekly: ["每周报告", "Weekly report"], moves: ["聪明钱动向", "Smart money digest"], overview: ["全站总览", "Market overview"], holding_move: ["持仓变动", "Holding moves"], settlement: ["结算进度", "Resolution progress"], combo: ["组合单", "Combos"], big_winner: ["大赢家", "Big winners"], accumulation: ["拆单累计", "Split-buy accumulation"], clarification: ["结算说明", "Resolution clarifications"], price_cross: ["价格穿越", "Price crosses"], price_move: ["1 小时异动", "1h moves"], volume_surge: ["成交放量", "Volume surges"], oi_change: ["未平仓量变化", "OI changes"], my_position_exit: ["聪明钱减仓", "Smart-money exits"], perps_funding: ["永续资金费率", "Perps funding rates"], perps_whale: ["永续大户动作", "Perps whale moves"], perps_liquidation: ["永续爆仓", "Perps liquidations"], ladder_inversion: ["阶梯倒挂", "Ladder inversions"], new_market_whale: ["新盘首批大单", "First big trades on new markets"], holder_comment: ["持仓者发言", "Holder comments"] };
// 研究读数(第二轮 N1):只展示的那几页的数据,推送里每条都标「研究读数，不是信号」,不进战绩。
const RESEARCH_KINDS = ["holding_move", "settlement", "combo", "big_winner", "accumulation", "clarification"];
// 从钱包 / 市场页点「关注」进来时默认勾上的事件:钱包看它自己的动作,市场看市场上发生的事。
const WALLET_KINDS = ["large", "consensus", "discovery", "holding_move", "big_winner", "accumulation"];
const MARKET_KINDS = ["large", "consensus", "holding_move", "settlement", "clarification", "combo", "accumulation"];
// 行情提醒(第四期 G27,未平仓量变化是 G28):门槛是规则自己填的,每 5 分钟一轮行情快照之后算(lib/marketAlerts.ts)。
const ALERT_KINDS = ["price_cross", "price_move", "volume_surge", "oi_change"];
// 新建的规则默认按合单(拆单聚合 S22);已有的规则不改,老规则没有这一项时服务端按「按成交」读。
const freshRule = (): Omit<Rule, "id"> & { id?: number } => ({ name: "", kinds: ["consensus"], categories: [], minUsd: 0, minWallets: 0, conditionId: null, wallet: null, strategyIds: [], channels: ["inbox"], active: true, crossCents: null, crossOutcome: 0, crossDirection: "either", movePp: 10, moveDirection: "either", surgeRatio: 3, oiHours: 24, oiPct: 20, oiDirection: "either", matchOn: "order", maxChaseCents: null, stakeUsd: null, followableOnly: false, verdictFollowOnly: false, webPush: false, walletGroupId: null });
/** 输入框里的数:空着是 null(价格线没填),别的照原样交给服务端去校验。 */
const numberOrNull = (v: string) => v.trim() === "" ? null : Number(v);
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
  const [monitoring, setMonitoring] = useState<Monitoring | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [draft, setDraft] = useState(freshRule);
  const orderAttempts = useRef(new Map<string, { requestId: string; orderId?: string }>());
  // 钱包分组(T40,个人页下面的「钱包分组」):规则可以指向一组,组里任何一个钱包命中就通知。
  const [groups, setGroups] = useState<{ id: number; name: string; wallets: string[] }[]>([]);
  useEffect(() => {
    if (section !== "monitoring") return;
    const read = () => { fetch("/api/me/groups", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => { if (j && Array.isArray(j.groups)) setGroups(j.groups); }).catch(() => {}); };
    read();
    window.addEventListener("wallet-groups-updated", read);
    return () => window.removeEventListener("wallet-groups-updated", read);
  }, [section]);
  const groupName = (id: number | null | undefined) => id == null ? null : groups.find(g => g.id === id)?.name ?? text(`分组 #${id}`, `group #${id}`);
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
      else setMonitoring(await request<Monitoring>("/api/me/notifications"));
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
  }, [section]);
  useEffect(() => { setMessage(""); void load(); }, [load]);
  useEffect(() => {
    if (section !== "monitoring") return;
    const params = new URLSearchParams(window.location.search);
    // 从个人页「保存的筛选」点「变成提醒」进来(Y23 / T14):按那条筛选预填,用户检查后自己点保存。
    const fromScreen = ruleDraftFromSearch(params, Object.keys(KIND_LABELS).filter(k => k !== "my_position_exit" && k !== "perps_funding" && k !== "perps_whale" && k !== "perps_liquidation" && k !== "ladder_inversion" && k !== "new_market_whale" && k !== "holder_comment"));
    if (fromScreen) { setDraft({ ...freshRule(), name: fromScreen.name, kinds: fromScreen.kinds, categories: fromScreen.categories, minUsd: fromScreen.minUsd, ...(fromScreen.moveDirection ? { moveDirection: fromScreen.moveDirection } : {}) }); setMessage(text("已按保存的筛选预填下面的规则：检查后点「保存」才生效。", "The rule below is prefilled from your saved screen. It takes effect only after you review it and press Save.")); return; }
    const kind = params.get("kind"); const wallet = params.get("wallet"); const market = params.get("market");
    if (kind || wallet || market) setDraft({ ...freshRule(), name: kind === "price_cross" ? "价格提醒" : kind === "oi_change" ? "未平仓量提醒" : wallet ? "钱包关注" : market ? "市场关注" : "信号订阅", kinds: kind && KIND_LABELS[kind] ? [kind] : wallet ? WALLET_KINDS : market ? MARKET_KINDS : ["large", "consensus", "discovery"], wallet, conditionId: market });
  }, [section]);
  async function act(fn: () => Promise<void>) { setBusy(true); setError(""); setMessage(""); try { await fn(); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); } finally { setBusy(false); } }
  const date = (sec: number) => new Date(sec * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US");
  // 大额成交带上按合单还是按成交、最大追价和单注(S22)。
  const largeSummary = (r: Rule) => [r.matchOn === "order" ? text("按合单", "by order") : text("按成交", "by fill"), r.maxChaseCents != null ? text(`追价 ≤${r.maxChaseCents}¢`, `chase ≤${r.maxChaseCents}¢`) : "", r.stakeUsd != null ? text(`单注 $${r.stakeUsd.toLocaleString("en-US")}`, `stake $${r.stakeUsd.toLocaleString("en-US")}`) : "", r.followableOnly ? text("只推跟得上的钱包", "followable wallets only") : "", r.verdictFollowOnly ? text("只收可跟", "followable calls only") : ""].filter(Boolean).join(text("，", ", "));
  // 规则列表里一类的说明:行情提醒带上门槛(价格线前的 ↑ / ↓ 是只推涨破 / 跌破;未平仓量写和几小时前比),一眼分得清是哪一条。
  const kindSummary = (r: Rule, k: string) => k === "price_cross" && r.crossCents != null ? `${kindLabel(k)} ${r.crossDirection === "up" ? "↑" : r.crossDirection === "down" ? "↓" : ""}${r.crossCents}¢${r.crossOutcome === 1 ? text("（第二个结果）", " (outcome 2)") : ""}` : k === "price_move" ? `${kindLabel(k)} ${r.moveDirection === "up" ? "+" : r.moveDirection === "down" ? "−" : "±"}${r.movePp}pp` : k === "volume_surge" ? `${kindLabel(k)} ${r.surgeRatio}×` : k === "oi_change" ? `${kindLabel(k)} ${r.oiHours}h ${r.oiDirection === "up" ? "+" : r.oiDirection === "down" ? "−" : "±"}${r.oiPct}%` : k === "large" ? `${kindLabel(k)}${text("（", " (")}${largeSummary(r)}${text("）", ")")}` : kindLabel(k);
  const alertKinds = draft.kinds.filter(k => ALERT_KINDS.includes(k));
  const toggle = (field: "kinds" | "channels", value: string) => setDraft(r => ({ ...r, [field]: r[field].includes(value) ? r[field].filter(v => v !== value) : [...r[field], value] }));

  return <section style={{ display: "grid", gap: "var(--s-4)" }} aria-label={section}>
    {error && <div className="ds-callout ds-callout--warn" role="alert">{error}</div>}
    {message && <div className="ds-callout" role="status">{message}</div>}
    {section === "membership" && billing && <>
      <div className="ds-card" style={{ padding: "var(--s-4)" }}>
        <h2>{text("一份会员，连接所有服务", "One membership across your services")}</h2>
        <p className="ds-hint">{text("网站分析、Discord 社区、个人通知、API 和 Webhook 共用当前账户的权益。", "Website analysis, Discord, notifications, API keys and webhooks share this account’s membership.")}</p>
        <div className="service-links">{[["/", "总览", "Overview"], ["/trades", "大单流", "Large trades"], ["/consensus", "共识监控", "Consensus"], ["/discovery", "聪明钱发现", "Discovery"], ["/follow", "策略中心", "Strategies"], ["/record", "公开战绩", "Track record"]].map(([url,zh,en]) => <Link className="ds-btn ds-btn--sm" key={url} href={url}>{text(zh,en)}</Link>)}</div>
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
    {section === "monitoring" && monitoring && <>
      <div className="ds-callout">{text(`已保存 ${monitoring.rules.length} / ${monitoring.limits.rules} 条规则。站内通知延迟 ${monitoring.limits.delaySec / 60} 分钟；外部推送每小时最多 ${monitoring.limits.hourlyMessages} 条。`, `${monitoring.rules.length} / ${monitoring.limits.rules} rules. Inbox delay: ${monitoring.limits.delaySec / 60} min; up to ${monitoring.limits.hourlyMessages} external messages per hour.`)}<br />{text("筛选条件同时生效；没有金额或钱包数据的简报不会匹配对应门槛。修改规则后只接收新事件。", "Filters apply together. Reports without amounts or wallet data cannot meet those thresholds. Changes apply to new events.")}</div>
      <form className="ds-card service-form" onSubmit={e => { e.preventDefault(); void act(async () => { await request("/api/me/notifications", { action: "save", rule: {...draft,categories:draft.categories.map(s=>s.trim()).filter(Boolean)} }); setDraft(freshRule()); setMessage(text("监控规则已保存", "Monitoring rule saved")); }); }}>
        <h3>{draft.id ? text("编辑监控", "Edit monitor") : text("新建监控", "New monitor")}</h3>
        <label>{text("名称", "Name")}<input className="ds-input" required maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <fieldset><legend>{text("接收事件", "Events")}</legend><div className="service-checks">{monitoring.kinds.map(k => <label key={k}><input type="checkbox" checked={draft.kinds.includes(k)} onChange={() => toggle("kinds", k)} /> {kindLabel(k)}</label>)}</div>
          {monitoring.kinds.some(k => RESEARCH_KINDS.includes(k)) && <p className="ds-hint">{text("持仓变动、结算进度、组合单、大赢家、拆单累计是研究读数，不是信号：每条消息都会注明，也不进战绩。持仓变动里的清仓要等下一张快照确认没有漏读才推，所以会晚一小时左右；组合单碰到任何一条腿的市场都算命中「市场 ID」；结算进度只看持仓榜前 50 个市场；拆单累计是一个钱包近 6 小时拆成多笔不到 $10k 的买入、留存成本过了 $25k / $50k / $100k / $250k 一档，24 小时内只在升档时再推；结算说明是 Polymarket 在市场开盘以后贴的「这个市场按什么结算」，只推本站关注的市场（行情快照里成交最大的 1,000 个、持仓榜上的、或者有规则填了它的市场 ID），每 10 分钟查一次。", "Holding moves, resolution progress, combos, big winners and split-buy accumulation are research readings, not signals: every message says so, and none of them count toward the record. An exit waits for the next snapshot to confirm it was not a missed read, so it arrives about an hour later; a combo matches the market ID if any of its legs is that market; resolution progress covers the top 50 markets on the holdings board; split-buy accumulation fires when one wallet's buys under $10k each over the last 6 hours add up to a retained cost past the $25k / $50k / $100k / $250k tiers, and within 24 hours only a higher tier fires again; a resolution clarification is a note Polymarket posts on a market after trading starts on how it will settle, pushed only for markets this site follows (the 1,000 busiest in the market snapshot, markets on the holdings board, or a market a rule names by ID), checked every 10 minutes.")}</p>}
          {monitoring.kinds.includes("moves") && <p className="ds-hint">{text("聪明钱动向是每天一条的汇总（14:00 UTC 后）：前一天的持仓变动、未平仓量新钱、最大的组合单和大赢家回溯，同样是研究读数，不进战绩。", "The smart money digest is one summary a day (after 14:00 UTC): the previous day's holding moves, new money in open interest, the largest combo and the big-winner backtrack. It is a research reading too and does not count toward the record.")}</p>}
          {draft.kinds.includes("overview") && <p className="ds-hint">{text("全站总览每 4 小时一条（UTC 00、04、08、12、16、20 点过 10 分钟）：全站指标、4 小时异动前五、大单净流向前五。是行情读数，不是信号，不进战绩。它不按品类、金额、市场或钱包筛：规则里填了这些筛选就收不到它。", "The market overview arrives every 4 hours (10 minutes past 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00 UTC): site-wide figures, the five biggest 4-hour movers and the five biggest net large-trade flows. It is a market reading, not a signal, and does not count toward the record. It has no category, amount, market or wallet, so a rule with any of those filters never receives it.")}</p>}
        </fieldset>
        {draft.kinds.includes("large") && <fieldset><legend>{text("大额成交按合单还是按成交", "Large trades: by order or by fill")}</legend>
          <div className="service-grid">
            <label>{text("匹配方式", "Match on")}<select className="ds-input" value={draft.matchOn} onChange={e => setDraft({ ...draft, matchOn: e.target.value as MatchOn })}><option value="order">{text("按合单：一个钱包拆成的几笔算一单", "Orders: a wallet's split fills as one order")}</option><option value="fill">{text("按成交：每一笔大额成交各推一条", "Fills: every large fill on its own")}</option></select></label>
            <label>{text("最大追价（¢，可留空）", "Max chase (¢, optional)")}<input className="ds-input" type="number" min="1" max="99" step="1" value={draft.maxChaseCents ?? ""} onChange={e => setDraft({ ...draft, maxChaseCents: numberOrNull(e.target.value) })} /></label>
            <label>{text("单注（美元，可留空）", "Stake (USD, optional)")}<input className="ds-input" type="number" min="1" max="1000000" value={draft.stakeUsd ?? ""} onChange={e => setDraft({ ...draft, stakeUsd: numberOrNull(e.target.value) })} /></label>
          </div>
          <label><input type="checkbox" checked={draft.followableOnly ?? false} onChange={e => setDraft({ ...draft, followableOnly: e.target.checked })} /> {text("只推跟得上的钱包", "Only followable wallets")}</label>
          <label title={text("只收跟单参考是「可跟」的大额：提醒入库后读到的卖一价比鲸鱼均价贵得不多、钱包或同类提醒跟了还赚。结论还没下的先不收。", "Only large trades whose follow check is Followable: the ask read after the alert was not much dearer than the whale's average, and the wallet or similar alerts still paid when followed. Trades without a call yet are not sent.")}><input type="checkbox" checked={draft.verdictFollowOnly ?? false} onChange={e => setDraft({ ...draft, verdictFollowOnly: e.target.checked })} /> {text("只收可跟", "Only followable calls")}</label>
          <p className="ds-hint">{text("跟得上：看到这个钱包的大额买入晚几分钟再跟进去、扣掉吃单手续费，近 90 天平均还是赚的（鲸鱼页和钱包页有这一列）。勾上以后，结论不是「跟得上」的钱包（跟不上、本身不赚、样本不够、还没算过）的大额成交都不推。结论每 6 小时重算一次。", "Followable: buying a few minutes after this wallet's large buys, after taker fees, still made money on average over the last 90 days (shown on the whales page and the wallet page). With this ticked, large trades from wallets without that verdict (runs away, not profitable, too few samples, not yet scored) are not sent. Verdicts are recomputed every 6 hours.")}</p>
          <p className="ds-hint">{text("按合单：同一个钱包在同一个结果上同方向接连成交的几笔合成一单，最低金额比这条链到那一刻的累计；合单推送打开之前按成交匹配。同一条链（首发和之后的加码、撤退、反手）你第一次收到的是完整的一条，之后每次只发一行简短跟进，几条规则合起来算。按成交：每一笔够门槛的大额成交各推一条，和以前一样。最大追价和单注只看买入：现价（卖一价）比均价贵出超过这个美分数就不推，读不到现价照推，写明「现价未读到」；单注按现价（没读到用均价）换算若中净赚多少，取不到费率时注明未计手续费。站内通知有延迟时，按合单的规则一条链只发一条，到点按链那时的样子写，最大追价也在那时判，超了就不发。", "By order: a wallet's back-to-back fills on the same outcome and side count as one order, and Minimum USD is compared with the chain's running total at that moment; until order pushes are switched on, order rules match fill by fill. The first notice you get for a chain (the opening order and its later adds, exits and flips) is a full one; after that each move arrives as one short line, counted across all your rules. By fill: every large fill that meets the rule arrives on its own, as before. Max chase and stake apply to buys only: when the ask is more than that many cents above the average price, the notice is skipped; when the price cannot be read, it still arrives and says so. The stake line converts your stake at the current price (or the average price when it was not read) into the net profit if it wins, and notes when fees are not included. With an inbox delay, an order rule gets one notice per chain, written as the chain stands when the delay ends; max chase is checked at that point and a notice past it is not sent.")}</p>
        </fieldset>}
        {alertKinds.length > 0 && <fieldset><legend>{text("行情提醒的门槛", "Market alert thresholds")}</legend>
          <div className="service-grid">
            {alertKinds.includes("price_cross") && <>
              <label>{text("价格线（¢）", "Price line (¢)")}<input className="ds-input" type="number" min="0.5" max="99.5" step="0.1" required value={draft.crossCents ?? ""} onChange={e => setDraft({ ...draft, crossCents: numberOrNull(e.target.value) })} /></label>
              <label>{text("看哪个结果的价格", "Outcome price")}<select className="ds-input" value={draft.crossOutcome} onChange={e => setDraft({ ...draft, crossOutcome: Number(e.target.value) })}><option value={0}>{text("第一个结果（通常是 Yes）", "Outcome 1 (often Yes)")}</option><option value={1}>{text("第二个结果（通常是 No）", "Outcome 2 (often No)")}</option></select></label>
              <label>{text("穿越方向", "Cross direction")}<select className="ds-input" value={draft.crossDirection} onChange={e => setDraft({ ...draft, crossDirection: e.target.value as Direction })}><option value="either">{text("涨破、跌破都提醒", "Up or down")}</option><option value="up">{text("只提醒涨破", "Up only")}</option><option value="down">{text("只提醒跌破", "Down only")}</option></select></label>
            </>}
            {alertKinds.includes("price_move") && <>
              <label>{text("1 小时变动（个百分点）", "1h move (percentage points)")}<input className="ds-input" type="number" min="1" max="50" step="0.5" required value={draft.movePp} onChange={e => setDraft({ ...draft, movePp: Number(e.target.value) })} /></label>
              <label>{text("变动方向", "Move direction")}<select className="ds-input" value={draft.moveDirection} onChange={e => setDraft({ ...draft, moveDirection: e.target.value as Direction })}><option value="either">{text("涨跌都提醒", "Up or down")}</option><option value="up">{text("只提醒上涨", "Up only")}</option><option value="down">{text("只提醒下跌", "Down only")}</option></select></label>
            </>}
            {alertKinds.includes("volume_surge") && <label>{text("放量倍数（24h 成交是 7 日日均的几倍）", "Surge multiple (24h volume vs the 7-day daily average)")}<input className="ds-input" type="number" min="1.5" max="7" step="0.5" required value={draft.surgeRatio} onChange={e => setDraft({ ...draft, surgeRatio: Number(e.target.value) })} /></label>}
            {alertKinds.includes("oi_change") && <>
              <label>{text("未平仓量和多久以前比", "Compare OI with")}<select className="ds-input" value={draft.oiHours} onChange={e => setDraft({ ...draft, oiHours: Number(e.target.value) as 1 | 4 | 24 })}><option value={1}>{text("1 小时前", "1 hour ago")}</option><option value={4}>{text("4 小时前", "4 hours ago")}</option><option value={24}>{text("24 小时前", "24 hours ago")}</option></select></label>
              <label>{text("未平仓量变动（%）", "OI change (%)")}<input className="ds-input" type="number" min="5" max="100" step="1" required value={draft.oiPct} onChange={e => setDraft({ ...draft, oiPct: Number(e.target.value) })} /></label>
              <label>{text("增减方向", "OI direction")}<select className="ds-input" value={draft.oiDirection} onChange={e => setDraft({ ...draft, oiDirection: e.target.value as Direction })}><option value="either">{text("增加、减少都提醒", "Up or down")}</option><option value="up">{text("只提醒增加", "Increase only")}</option><option value="down">{text("只提醒减少", "Decrease only")}</option></select></label>
            </>}
          </div>
          <p className="ds-hint">{text("价格穿越、1 小时异动、成交放量、未平仓量变化是行情提醒，不是信号：每条消息都会注明，也不进战绩。每 5 分钟一轮行情快照之后按你填的门槛算，状态翻过来才推：价格从线下到线上（或反过来），变动、放量或未平仓量的增减从不够到够。规则刚存、改过或恢复之后的第一轮只记下现在的样子，不推；同一个市场推过之后一小时内不再推。不填市场 ID 时，扫按 24h 成交排的前 1,000 个市场里 24h 成交够 $10k 的（5 分钟、15 分钟涨跌盘不看），一轮的结果合成一条消息；价格穿越必须填市场 ID，不在前 1,000 里的市场每轮按 ID 补查。这几类的「最低金额」按市场的 24h 成交算，「最少钱包数」不管它们，钱包地址和策略不能和它们一起填。1 小时变动是第一个结果价格的 1 小时差（总表的 1h 列）；放量是 24h 成交比 7 日日均，和首页放量榜同一个倍数，上线不满 7 天的不算。", "Price crosses, 1h moves, volume surges and OI changes are market alerts, not signals: every message says so, and none count toward the record. They are checked after every 5-minute market snapshot against your thresholds and fire only when the state flips: the price goes from below the line to above it (or back), or a move, surge or OI change goes from short of the threshold to past it. The first snapshot after you save, edit or resume a rule only records where things stand; after an alert, the same market stays quiet for an hour. Without a market ID, the rule scans the top 1,000 markets by 24h volume that traded at least $10k in 24 hours (5- and 15-minute up/down markets are skipped) and puts one snapshot's hits in one message. A price cross needs a market ID; a market outside the top 1,000 is looked up by ID every snapshot. For these kinds, Minimum USD is the market's 24h volume, Minimum wallets does not apply, and a wallet address or strategy cannot be combined with them. A 1h move is the first outcome's price change over an hour (the board's 1h column); a surge is 24h volume against the 7-day daily average, the same multiple as the home page's surge list, leaving out markets listed under 7 days.")}</p>
          {alertKinds.includes("oi_change") && <p className="ds-hint">{text("未平仓量变化：本站每小时给按 24h 成交排前 500 的市场各读一次未平仓量，最新读数和 1、4 或 24 小时前那一小时的读数比，和总表的未平仓量 1h / 4h / 24h 列同一个算法，所以一个市场一小时最多变一次。增减不到 $10,000 的不算（小市场几千美元的进出就能变几十个百分点）。负风险市场的读数跟着价格动，短周期盘不读，都不看；填了市场 ID、它又不在前 500 里的时候读不到，也就不会提醒。本站记录不满 1 小时、4 小时或 1 天时，还没有可比的读数。", "OI changes: the site reads open interest once an hour for the top 500 markets by 24h volume and compares the newest reading with the one from 1, 4 or 24 hours earlier, the same arithmetic as the board's OI 1h / 4h / 24h columns, so a market's reading changes at most once an hour. A change under $10,000 does not count (a few thousand dollars can move a small market by tens of percent). Neg-risk markets (their readings move with price) and short-window markets (never read) are skipped; a named market outside the top 500 has no reading and will not alert. Until the site has 1 hour, 4 hours or a day of readings, there is nothing to compare with.")}</p>}
        </fieldset>}
        <div className="service-grid">
          <label>{text("最低金额（美元）", "Minimum USD")}<input className="ds-input" type="number" min="0" value={draft.minUsd} onChange={e => setDraft({ ...draft, minUsd: Number(e.target.value) })} /></label>
          <label>{text("最少钱包数", "Minimum wallets")}<input className="ds-input" type="number" min="0" value={draft.minWallets} onChange={e => setDraft({ ...draft, minWallets: Number(e.target.value) })} /></label>
          <label>{text("分类（逗号分隔，可留空）", "Categories (comma-separated, optional)")}<input className="ds-input" value={draft.categories.join(",")} placeholder="politics,sports" onChange={e => setDraft({ ...draft, categories: e.target.value.split(",") })} /></label>
          <label>{alertKinds.includes("price_cross") ? text("市场 ID（价格穿越必填）", "Market ID (required for a price cross)") : text("市场 ID（可留空）", "Market ID (optional)")}<input className="ds-input" required={alertKinds.includes("price_cross")} placeholder={alertKinds.includes("price_cross") ? "0x…" : undefined} value={draft.conditionId || ""} onChange={e => setDraft({ ...draft, conditionId: e.target.value || null })} /></label>
          <label>{text("钱包地址（可留空）", "Wallet address (optional)")}<input className="ds-input" value={draft.wallet || ""} placeholder="0x…" onChange={e => setDraft({ ...draft, wallet: e.target.value || null })} /></label>
          {(groups.length > 0 || draft.walletGroupId != null) && <label title={text("组里任何一个钱包命中就通知；分组在下面的「钱包分组」里建。", "Any wallet in the group triggers the rule; create groups under Wallet groups below.")}>{text("钱包分组（可留空）", "Wallet group (optional)")}<select className="ds-input" value={draft.walletGroupId ?? ""} onChange={e => setDraft({ ...draft, walletGroupId: e.target.value === "" ? null : Number(e.target.value) })}><option value="">{text("不限", "Any")}</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}（{g.wallets.length}）</option>)}{draft.walletGroupId != null && !groups.some(g => g.id === draft.walletGroupId) && <option value={draft.walletGroupId}>{groupName(draft.walletGroupId)}</option>}</select></label>}
          <label>{text("策略", "Strategy")}<select className="ds-input" value={draft.strategyIds[0] ?? ""} onChange={e => setDraft({ ...draft, strategyIds: e.target.value ? [Number(e.target.value)] : [] })}><option value="">{text("全部开放策略", "All published strategies")}</option>{monitoring.strategies.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        </div>
        <fieldset><legend>{text("通知渠道", "Notification channels")}</legend><div className="service-checks">{["inbox", "telegram", "discord"].map(c => <label key={c}><input type="checkbox" checked={draft.channels.includes(c)} disabled={c !== "inbox" && !monitoring.limits.privateChannels} onChange={() => toggle("channels", c)} /> {c === "inbox" ? text("站内通知", "Inbox") : c === "telegram" ? "Telegram" : "Discord DM"}</label>)}<label><input type="checkbox" checked={draft.webPush ?? false} disabled={!monitoring.limits.privateChannels} onChange={e => setDraft({ ...draft, webPush: e.target.checked })} /> {text("浏览器推送", "Browser push")}</label></div><p className="ds-hint">{text("浏览器推送发到你在「账号连接」里开过推送的每台浏览器（手机上加到主屏幕的也算）；先去那里开启再勾。", "Browser push goes to every browser where you turned push on under Connections (a phone with the site on its home screen counts too); turn it on there first.")}</p></fieldset>
        <div className="service-links"><button className="ds-btn ds-btn--primary" disabled={busy || !draft.kinds.length || !draft.channels.length}>{text("保存规则", "Save rule")}</button>{draft.id && <button className="ds-btn" type="button" onClick={() => setDraft(freshRule())}>{text("取消编辑", "Cancel")}</button>}</div>
      </form>
      <div className="ds-card" style={{ padding: "var(--s-4)" }}>{!monitoring.rules.length && <p className="ds-empty">{text("创建第一条规则，开始接收你关注的信号。", "Create your first rule to receive signals you care about.")}</p>}{monitoring.rules.map(r => <article key={r.id} className="service-row"><div><strong>{r.name}</strong><p className="ds-hint">{r.kinds.map(k => kindSummary(r, k)).join(" · ")}{r.walletGroupId != null ? text(` · 分组「${groupName(r.walletGroupId)}」`, ` · group “${groupName(r.walletGroupId)}”`) : ""} → {[...r.channels, ...(r.webPush ? [text("浏览器推送", "browser push")] : [])].join(" / ")}{r.active ? "" : text(" · 已暂停", " · Paused")}</p></div><div className="service-links">{r.kinds.includes("large") && <div className="ds-segmented" role="group" aria-label={text("大额成交按合单还是按成交", "Large trades: by order or by fill")}>{(["order", "fill"] as const).map(m => <button key={m} type="button" aria-pressed={r.matchOn === m} disabled={busy} onClick={() => { if (r.matchOn !== m) void act(async () => { await request("/api/me/notifications", { action: "save", rule: { ...r, matchOn: m } }); }); }}>{m === "order" ? text("按合单", "By order") : text("按成交", "By fill")}</button>)}</div>}<button className="ds-btn ds-btn--sm" onClick={() => setDraft(r)}>{text("编辑", "Edit")}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/notifications", { action: "save", rule: { ...r, active: !r.active } }); })}>{r.active ? text("暂停", "Pause") : text("恢复", "Resume")}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/notifications", { action: "delete", id: r.id }); })}>{text("删除", "Delete")}</button></div></article>)}{monitoring.rules.some(r => r.kinds.includes("large") && r.matchOn === "order") && <p className="ds-hint">{text("按合单的规则在合单推送打开之前按成交匹配；切换按合单、按成交和编辑一样，只对之后的新事件生效。", "Order rules match fill by fill until order pushes are switched on. Switching between by order and by fill works like an edit: it applies to new events only.")}</p>}</div>
    </>}
    {section === "inbox" && monitoring && <>
      <div className="service-row"><h2>{text("我的通知", "My notifications")}</h2><button className="ds-btn ds-btn--sm" onClick={() => void load()}>{text("刷新", "Refresh")}</button></div>
      {monitoring.delivery.length > 0 && <p className="ds-hint">{monitoring.delivery.map(d => `${d.channel} · ${d.status}: ${d.count}`).join(" / ")}</p>}
      {!monitoring.notifications.length && <p className="ds-callout">{text("暂无通知。在监控规则中选择事件后，新匹配结果会出现在这里。", "No notifications yet. Create a monitoring rule to receive new matching events.")}</p>}
      {monitoring.notifications.map(n => <article className="ds-card" key={n.id} style={{ padding: "var(--s-4)", opacity: n.readAt ? .72 : 1 }}><p className="ds-hint">{kindLabel(n.kind)} · {date(n.emittedAt)}</p><h3>{n.title}</h3><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.content}</p><div className="service-links">{n.url && /^(https?:\/\/|\/(?!\/))/.test(n.url) && <a className="ds-btn ds-btn--sm" href={n.url} rel="noreferrer">{text("查看详情", "View details")}</a>}{!n.readAt && <button className="ds-btn ds-btn--sm" disabled={busy} onClick={() => void act(async () => { await request("/api/me/notifications", { action: "read", id: n.id }); })}>{text("标为已读", "Mark read")}</button>}</div></article>)}
    </>}
    {!error && ((section === "membership" && !billing) || ((section === "monitoring" || section === "inbox") && !monitoring)) && <p className="ds-empty">{text("加载中…", "Loading…")}</p>}
  </section>;
}
