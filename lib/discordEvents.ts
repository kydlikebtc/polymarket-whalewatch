import { categoryListed } from "./categoryTaxonomy";
import type { DB } from "./db";
import { discordPublicUrl, type DiscordKind, type DiscordRoute } from "./discordConfig";
import { buildPulse } from "./marketPulse";
import { buildWeeklyReport } from "./xWeekly";
import { composePulseMessage, composeScorecardMessage, composeWeeklyMessage, pickTgScorecardRows } from "./tgContent";
import { SIGNAL_DISCLAIMER } from "./signalPush";
import { verdictLinesFor } from "./followVerdict";
import { composeDiscordAlert, composeDiscordDiscovery, composeDiscordStrategy, composeDiscordPulse, composeDiscordScorecard, composeDiscordWeekly, composeDiscordMoves, composeDiscordOverview, type DiscordMessageContext } from "./discordMessages";
import { RESEARCH_FOOTER, RESEARCH_LABEL } from "./researchCopy";
import { buildDailyDigest, composeMovesPlain, digestHasContent, digestView, spanNote } from "./smartMoneyDigest";
import { composeOverviewPlain, currentOverviewDigest, OVERVIEW_TITLE_MAX, overviewSubline, overviewView } from "./overviewDigest";
import { readGamePhases } from "./gamePhaseRead";
import { inRanges, readPushAlertIds } from "./orders/config";
import { listDelayedOrderCards, listLiveOrderEvents, orderDelayedSince } from "./orders/discord";
import { maySendStrategyEvent, settleableSql } from "./shadowStrategy";
import { perpsWhaleDiscordEvents } from "./perps/whaleChannel";
import { perpsLiqDiscordEvents } from "./perps/liqChannel";
export interface DiscordEvent {
    eventKey: string;
    kind: DiscordKind;
    emittedAt: number;
    title: string;
    content: string;
    /** Discord-only rendering; optional so pre-upgrade queued events remain deliverable. */
    discordContent?: string;
    url: string | null;
    conditionId: string | null;
    wallets: string[];
    category: string | null;
    usd: number | null;
    walletCount: number | null;
    strategyId: number | null;
    signalId?: number;
    signalEvent?: "entry" | "settle";
    /** 名单内钱包的逐笔大额（alerts.type = 'smart'）；只给提醒延迟分类用，频道和路由不分这一层。 */
    smart?: true;
    /** 合单事件（拆单聚合 S11）：投递时按这条链此刻的样子渲染，投递后登记消息编号、之后原地编辑。 */
    order?: {
        rootId: number;
        eventId: number;
        /**
         * 有延迟的路由的合单卡片（S16）：eventId 是那张合单的 final 事件，emittedAt 是收单时刻，firedAt 是它
         * 触发的时刻（到期时间取 firedAt 加延迟和收单时刻里较晚的一个）。不登记、不编辑、不回复。
         */
        delayed?: { firedAt: number };
    };
    /**
     * 只给哪一类路由（S16）：live 只给没有延迟的，delayed 只给有延迟的；没有是都给（逐笔事件、起算之前
     * 开的链的合单事件，和改动前一样）。
     */
    routes?: "live" | "delayed";
    /**
     * 个人规则的两个事件流（拆单聚合 S22，只在 fillStream 选项下有）：fill 只给按成交的规则（合单推送开着的
     * 那些轮里逐笔规则记下的大额行），order 只给按合单的规则（合单事件）；没有是两边都给。
     */
    stream?: "fill" | "order";
    /** 逐笔大额事件的那一笔（S22 的最大追价和单注换算用，只在 fillStream 选项下有，不进库）。 */
    trade?: {
        side: "BUY" | "SELL" | null;
        price: number | null;
        asset: string | null;
    };
}
const str = (v: unknown): string | null => typeof v === "string" && v.length > 0 ? v : null;
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const money = (v: number | null) => v == null ? "未知" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const clean = (v: string) => v.replace(/[\\*_`~|<>]/g, "").slice(0, 240);
const parse = (v: string): Record<string, unknown> => { try {
    const p = JSON.parse(v);
    return p && typeof p === "object" && !Array.isArray(p) ? p : {};
}
catch {
    return {};
} };
const labels: Record<DiscordKind, string> = { large: "大额成交", consensus: "聪明钱共识", cohort: "同批新钱包", discovery: "聪明钱发现", strategy_entry: "策略模拟入场", strategy_settle: "策略模拟结算", pulse: "市场脉搏日榜", scorecard: "每日战报", weekly: "周报成绩单", moves: "聪明钱动向", overview: "全站总览", perps_whale: "永续大户动作", perps_liquidation: "永续爆仓" };
function event(db: DB, data: Partial<DiscordEvent> & Pick<DiscordEvent, "eventKey" | "kind" | "emittedAt">, eventSlug?: string | null, render?: (ctx: DiscordMessageContext) => string, disclaimer = SIGNAL_DISCLAIMER): DiscordEvent {
    const category = data.category ?? (eventSlug ? (db.prepare("SELECT category FROM event_category WHERE event_slug=?").get(eventSlug) as {
        category: string | null;
    } | undefined)?.category ?? null : null);
    const conditionId = data.conditionId ?? null;
    const url = data.url ?? (conditionId && discordPublicUrl() ? `${discordPublicUrl()}/market/${encodeURIComponent(conditionId)}` : null);
    const title = data.title || labels[data.kind];
    const out: DiscordEvent = { conditionId, wallets: [], usd: null, walletCount: null, strategyId: null, ...data, title, category, url, content: data.content ?? "" };
    if (!out.content)
        out.content = [`**${labels[out.kind]}** · ${clean(title)}`, out.usd == null ? null : `金额 ${money(out.usd)}${out.walletCount == null ? "" : ` · 钱包 ${out.walletCount}`}`, url, SIGNAL_DISCLAIMER].filter(Boolean).join("\n");
    // Preserve the as-of time, canonical link and disclaimer even for a long report.
    out.content = noticeContent(out.content, out.emittedAt, url, disclaimer);
    if (render) out.discordContent = render({ emittedAt: out.emittedAt, url, publicUrl: discordPublicUrl() });
    return out;
}
/**
 * 通知正文收尾：正文（最多 1,400 字）、事件时间、链接、免责那句。频道事件都这么收尾，个人规则的合单通知
 * （拆单聚合 S22，lib/orders/personal.ts）也是。
 */
export function noticeContent(content: string, emittedAt: number, url: string | null, disclaimer = SIGNAL_DISCLAIMER): string {
    const core = content.replaceAll(disclaimer, "").trim();
    return [core.slice(0, 1400), `事件时间 ${new Date(emittedAt * 1000).toISOString()}`, url, disclaimer].filter(Boolean).join("\n");
}
/**
 * Shared local projections. Facts honor the time window; today's reports stay eligible until ready.
 * delayedCards：连有延迟的路由的合单卡片一起列（S16，只有 Discord 的投递循环要；站内通知和个人规则不收）。
 * fillStream：个人规则的两个事件流（S22，只有通知循环要）：合单推送开着的那些轮里逐笔规则记下的大额行也列，
 * 标成 fill；合单事件标成 order；逐笔大额事件带上那一笔（trade）。别的事件和不带这个选项时一样。
 */
export function listDiscordEvents(db: DB, sinceSec: number, nowSec: number, opts: { delayedCards?: boolean; fillStream?: boolean } = {}): DiscordEvent[] {
    const since = Math.max(Math.floor(sinceSec), nowSec - 7 * 86400);
    if (since > nowSec)
        return [];
    const out = new Map<string, DiscordEvent>();
    const add = (e: DiscordEvent) => { if (e.emittedAt >= since && e.emittedAt <= nowSec && !out.has(e.eventKey))
        out.set(e.eventKey, e); };
    const alerts = db.prepare("SELECT id,type,dedup_key,payload,created_at FROM alerts WHERE created_at>=? AND created_at<=? AND type IN ('large','smart','consensus','cohort') ORDER BY id").all(since, nowSec) as {
        id: number;
        type: string;
        dedup_key: string;
        payload: string;
        created_at: number;
    }[];
    // 合单推送（拆单聚合 S11）开着的那些轮里逐笔规则记下的大额行（编号落在 order_push_alert_ids
    // 的范围里）不再出事件，改出下面的合单事件：和 Telegram 是同一个判断（那一轮逐笔推没推），开关
    // 翻动那几秒的成交不丢也不重复。之前已经入队的逐笔事件照常发完。
    const pushAlertIds = readPushAlertIds(db);
    const parsed = alerts.map(a => parse(a.payload));
    // 体育相位(U13):一批只读本地缓存,按告警入库时刻判。
    const phases = readGamePhases(db, alerts.map((a, i) => ({ conditionId: str(parsed[i].conditionId), eventSlug: str(parsed[i].eventSlug), ts: a.created_at })));
    // 结论进推送(Y21 T10):开关开着时,大额 / 聪明钱行已有的结论加一行「🧭 跟单参考」。开关关着什么都不读。
    const verdicts = verdictLinesFor(db, alerts.filter(a => a.type === "large" || a.type === "smart").map(a => a.id));
    for (const [i, a] of alerts.entries()) {
        const p = parsed[i];
        // 个人规则按成交的那一路（S22）照收这些行：标成 fill，按合单的规则不收（它们收合单事件）。
        const pushed = (a.type === "large" || a.type === "smart") && inRanges(pushAlertIds, a.id);
        if (pushed && !opts.fillStream)
            continue;
        const kind = a.type === "smart" ? "large" : a.type as DiscordKind;
        const size = num(p.size), price = num(p.price);
        const usd = num(p.totalNetUsd) ?? num(p.usd) ?? (size != null && price != null ? size * price : null);
        const wallets = [str(p.proxyWallet), ...(Array.isArray(p.wallets) ? p.wallets.map(w => typeof w === "string" ? w : w && typeof w === "object" ? str((w as Record<string, unknown>).wallet) : null) : [])].filter((w): w is string => Boolean(w));
        const side = p.side === "SELL" ? "卖出" : p.side === "BUY" ? "买入" : kind === "large" ? "方向未知" : "净买入";
        const quote = num(p.avgBuyPrice) ?? price;
        const count = num(p.walletCount) ?? (kind === "large" ? 1 : wallets.length || null);
        const content = [
            `**${labels[kind]}** · ${clean(str(p.title) ?? "未知市场")}`,
            `${side} ${clean(str(p.outcome) ?? "结果未知")}${quote == null ? "" : ` · ${kind === "large" ? "成交价" : "均价"} ${(quote * 100).toFixed(1)}¢`}`,
            `金额 ${money(usd)}${count == null ? "" : ` · 钱包 ${count}`}`,
            ...wallets.slice(0, 3).map(wallet => `钱包 ${clean(wallet)}`),
            wallets.length > 3 ? `另有 ${wallets.length - 3} 个钱包，完整明细见网站。` : null,
        ].filter(Boolean).join("\n");
        // 个人规则（S22）：哪一路、那一笔的方向成交价和代币（最大追价、单注换算用）。不带 fillStream 时没有。
        const personal = opts.fillStream && kind === "large" ? { ...(pushed ? { stream: "fill" as const } : {}), trade: { side: p.side === "SELL" ? "SELL" as const : p.side === "BUY" ? "BUY" as const : null, price, asset: str(p.asset) } } : {};
        // Consensus/cohort producers may delete and reinsert a row after a TG failure.
        // The source identity survives that retry; the SQLite row id does not.
        add(event(db, { eventKey: `${kind}:${a.dedup_key || a.id}`, kind, emittedAt: a.created_at, title: str(p.title) ?? "", conditionId: str(p.conditionId), wallets, usd, walletCount: count, content, ...(a.type === "smart" ? { smart: true as const } : {}), ...personal }, str(p.eventSlug), ctx => composeDiscordAlert(p, { kind: kind as "large" | "consensus" | "cohort", smart: a.type === "smart", usd, walletCount: count, wallets, gamePhase: phases[i], ...(verdicts.has(a.id) ? { verdictLine: verdicts.get(a.id) } : {}) }, ctx)));
    }
    // 合单事件：类别仍是 large，路由的最小金额按事件发生时的链累计比。正文在投递时按链此刻的样子
    // 渲染（lib/orders/discord.ts），这里的 content 只是渲染不出来时的后备。有延迟的路由（S16）不收
    // 根合单在 order_delayed_since 之后触发的链的过程事件，改收下面的合单卡片（一张合单收单后最多一张）；
    // 之前开的链整条照老办法。
    const delayedSince = orderDelayedSince(db);
    const orderContent = (o: { title: string | null; side: string; outcome: string | null; usd: number; wallet: string }) => [
        `**${labels.large}** · ${clean(o.title ?? "未知市场")}`,
        `${o.side === "SELL" ? "卖出" : "买入"} ${clean(o.outcome ?? "结果未知")}`,
        `金额 ${money(o.usd)} · 钱包 1`,
        `钱包 ${clean(o.wallet)}`,
    ].join("\n");
    for (const o of listLiveOrderEvents(db, since, nowSec)) {
        const routes = delayedSince > 0 && o.rootFiredAt >= delayedSince ? "live" as const : undefined;
        add(event(db, { eventKey: `order:${o.rootId}:${o.kind}:${o.seq}`, kind: "large", emittedAt: o.createdAt, title: o.title ?? "", conditionId: o.conditionId, wallets: [o.wallet], usd: o.usd, walletCount: 1, content: orderContent(o), order: { rootId: o.rootId, eventId: o.id }, ...(routes ? { routes } : {}), ...(opts.fillStream ? { stream: "order" as const } : {}) }, o.eventSlug));
    }
    if (opts.delayedCards && delayedSince > 0) {
        for (const c of listDelayedOrderCards(db, since, nowSec, delayedSince))
            add(event(db, { eventKey: `order:${c.rootId}:final:${c.seq}`, kind: "large", emittedAt: c.closedAt, title: c.title ?? "", conditionId: c.conditionId, wallets: [c.wallet], usd: c.usd, walletCount: 1, content: orderContent(c), order: { rootId: c.rootId, eventId: c.eventId, delayed: { firedAt: c.firedAt } }, routes: "delayed" }, c.eventSlug));
    }
    // Admission writes ordinary aging members (is_whitelist=0), tagged discovered:<channel>.
    // Manual whitelist additions remain supported; each wallet has one stable key per target.
    const wallets = db.prepare("SELECT address,source,updated_at FROM smart_wallets WHERE (is_whitelist=1 OR source LIKE 'discovered:%') AND updated_at>=? AND updated_at<=?").all(since, nowSec) as {
        address: string;
        source: string | null;
        updated_at: number;
    }[];
    for (const w of wallets)
        add(event(db, { eventKey: `discovery:${w.address.toLowerCase()}`, kind: "discovery", emittedAt: w.updated_at, title: `钱包 ${w.address}`, wallets: [w.address], url: discordPublicUrl() ? `${discordPublicUrl()}/wallet/${encodeURIComponent(w.address)}` : null, content: `**聪明钱发现**\n${clean(w.address)}\n来源 ${clean(w.source ?? "未知")}\n${discordPublicUrl()}/wallet/${encodeURIComponent(w.address)}\n${SIGNAL_DISCLAIMER}` }, null, ctx => composeDiscordDiscovery(w.address, w.source, ctx)));
    const signals = db.prepare(`SELECT s.*,st.name AS strategy_name,st.push_enabled,st.params_json,st.retired_at FROM strategy_signals s JOIN follow_strategies st ON st.id=s.strategy_id WHERE ${settleableSql("st")} AND (st.push_enabled=1 OR s.emitted_at<st.retired_at) AND ((s.emitted_at>=? AND s.emitted_at<=?) OR (s.settled=1 AND s.settled_ts>=? AND s.settled_ts<=?)) ORDER BY s.id`).all(since, nowSec, since, nowSec) as Array<Record<string, unknown>>;
    for (const s of signals)
        for (const ev of ["entry", "settle"] as const) {
            if (ev === "settle" && s.settled !== 1)
                continue;
            // 已退役的档(R7)只认撤下之前发出去的账:不再发开仓,结算照发。
            if (!maySendStrategyEvent(s as { push_enabled: number; params_json: string | null; retired_at: number | null }, ev))
                continue;
            const ts = num(ev === "entry" ? s.emitted_at : s.settled_ts);
            if (ts == null || ts < since || ts > nowSec)
                continue;
            const kind = ev === "entry" ? "strategy_entry" : "strategy_settle";
            const cid = str(s.condition_id);
            const url = cid && discordPublicUrl() ? `${discordPublicUrl()}/market/${encodeURIComponent(cid)}` : null;
            let walletList: string[] = [];
            try {
                const p = JSON.parse(String(s.wallets_json ?? "[]"));
                if (Array.isArray(p))
                    walletList = p.map(w => str(w.wallet)).filter((w): w is string => Boolean(w));
            }
            catch { }
            const content = [`**${labels[kind]}** · ${clean(str(s.strategy_name) ?? "")}`, clean(str(s.title) ?? "未知市场"), `方向 ${clean(str(s.outcome) ?? "未知")} · 模拟入场 ${num(s.entry_price) == null ? "未知" : `${(Number(s.entry_price) * 100).toFixed(1)}¢`}`, ev === "settle" ? `模拟盈亏 ${money(num(s.realized_pnl))} · ${s.won === 1 ? "命中" : s.won === 0 ? "未命中" : "结果未定"}` : `净买 ${money(num(s.total_net_usd))} · 钱包 ${num(s.wallet_count) ?? "未知"}`, url, SIGNAL_DISCLAIMER].filter(Boolean).join("\n");
            add(event(db, { eventKey: `strategy:${s.id}:${ev}`, kind, emittedAt: ts, title: str(s.title) ?? "", conditionId: cid, wallets: walletList, usd: num(s.total_net_usd), walletCount: num(s.wallet_count), strategyId: num(s.strategy_id), signalId: num(s.id)!, signalEvent: ev, content, url }, str(s.event_slug), ctx => composeDiscordStrategy(s, ev === "settle", ctx)));
        }
    // Content inputs may become ready after 14:00. Reoffer today's immutable key so a timestamp
    // cursor cannot lose a late daily aggregation; each consumer's durable event key deduplicates it.
    for (const e of discordContentEvents(db, since, nowSec))
        out.set(e.eventKey, e);
    // 永续大户动作(Y8 T30):开关 perps_whale_alerts 开着才有。
    for (const e of perpsWhaleDiscordEvents(db, since, nowSec))
        add(e);
    // 永续爆仓(Z7):开关 perps_liq_alerts 开着才有。
    for (const e of perpsLiqDiscordEvents(db, since, nowSec))
        add(e);
    return [...out.values()].sort((a, b) => a.emittedAt - b.emittedAt || a.eventKey.localeCompare(b.eventKey));
}
/**
 * 一条事件在一条路由上什么时候到期：事件时刻加延迟。有延迟的路由的合单卡片（S16）取「触发时刻加延迟」和
 * 「收单时刻」里较晚的一个。
 */
export function discordDueAt(e: DiscordEvent, route: DiscordRoute): number {
    const d = e.order?.delayed;
    return d ? Math.max(d.firedAt + route.delaySec, e.emittedAt) : e.emittedAt + route.delaySec;
}
export function discordRouteMatches(route: DiscordRoute, e: DiscordEvent): boolean {
    return route.enabled && route.kind === e.kind && (e.routes == null || (e.routes === "delayed") === route.delaySec > 0) && (route.minUsd == null || (e.usd != null && e.usd >= route.minUsd)) && (route.minWallets == null || (e.walletCount != null && e.walletCount >= route.minWallets)) && (route.categories.length === 0 || categoryListed(route.categories, e.category)) && (route.strategyIds.length === 0 || (e.strategyId != null && route.strategyIds.includes(e.strategyId)));
}
/** Convert our trusted TG formatter output, retaining links and denominators. */
export function discordFromHtml(html: string): string {
    return html.replace(/<a href="([^"]+)">([^<]*)<\/a>/g, "$2 ($1)").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}
function discordContentEvents(db: DB, since: number, now: number): DiscordEvent[] {
    const out: DiscordEvent[] = [];
    const dayStart = Math.floor(now / 86400) * 86400;
    const yesterday = new Date((dayStart - 86400) * 1000).toISOString().slice(0, 10);
    const scheduled = dayStart + 14 * 3600;
    const add = (kind: DiscordKind, key: string, ts: number, html: string, path: string, render: (ctx: DiscordMessageContext) => string) => out.push(event(db, { eventKey: `${kind}:${key}`, kind, emittedAt: ts, title: labels[kind], content: `${discordFromHtml(html)}\n${SIGNAL_DISCLAIMER}`, url: discordPublicUrl() ? `${discordPublicUrl()}${path}` : null }, null, render));
    if (scheduled <= now) {
        const pulse = buildPulse(db);
        if (pulse.latestDay === yesterday && pulse.top.length) {
            const input = { day: yesterday, top: pulse.top.slice(0, 5).map(m => ({ ...m, oneSidedPct: m.components.oneSided * 100 })), divergences: pulse.divergences.slice(0, 3), publicUrl: discordPublicUrl() };
            add("pulse", yesterday, scheduled, composePulseMessage(input), "/pulse", ctx => composeDiscordPulse(input, ctx));
        }
        const rows = db.prepare("SELECT a.payload,a.type,o.won FROM alerts a JOIN alert_outcomes o ON o.alert_id=a.id WHERE a.type IN ('smart','consensus') AND o.resolved=1 AND o.won IS NOT NULL AND o.checked_at>=? AND o.checked_at<? ORDER BY o.checked_at").all(dayStart - 86400, dayStart) as {
            payload: string;
            type: string;
            won: number;
        }[];
        if (rows.length) {
            const display = rows.flatMap(r => { const p = parse(r.payload); const title = str(p.title); const price = num(r.type === "consensus" ? p.avgBuyPrice : p.price); return title ? [{ title, won: r.won === 1, entryPrice: price != null && price > 0 && price < 1 ? price : null }] : []; });
            const input = { day: yesterday, settled: rows.length, wins: rows.filter(r => r.won === 1).length, rows: pickTgScorecardRows(display) };
            add("scorecard", yesterday, scheduled, composeScorecardMessage(input), "/record", ctx => composeDiscordScorecard(input, ctx));
        }
        // 每日聪明钱动向(第二轮 N2):研究读数,不是信号。纯文本那份不带行内链接(这一份进站内信和
        // 个人 Telegram 私信,1,400 字装不下十几条链接),尾巴换成研究读数那句免责。
        try {
            const digest = buildDailyDigest(db, now);
            if (digestHasContent(digest)) {
                const view = digestView(digest, discordPublicUrl(), { top: 2, links: false });
                out.push(event(db, { eventKey: `moves:${yesterday}`, kind: "moves", emittedAt: scheduled, title: labels.moves, content: composeMovesPlain(digest), url: discordPublicUrl() ? `${discordPublicUrl()}/holdings?view=moves` : null }, null, ctx => composeDiscordMoves(view, { span: spanNote(digest), label: RESEARCH_LABEL, disclaimer: RESEARCH_FOOTER }, ctx), RESEARCH_FOOTER));
            }
        }
        catch (e) {
            console.error("[discordEvents] 聪明钱动向读不出来(本轮跳过):", e instanceof Error ? e.message : String(e));
        }
    }
    // 全站总览(G29):每 4 小时一条,发送窗口里才有(过了 1 小时跳过这一段)。三个出口读同一份冻结的
    // 总览,事件键 overview:<时段起点>,事件时刻是该发的那一刻。纯文本那份不带行内链接。
    try {
        const overview = currentOverviewDigest(db, now);
        if (overview) {
            const view = overviewView(overview, discordPublicUrl(), { links: false, titleMax: OVERVIEW_TITLE_MAX.discord });
            out.push(event(db, { eventKey: `overview:${overview.slot}`, kind: "overview", emittedAt: overview.postAt, title: labels.overview, content: composeOverviewPlain(overview), url: discordPublicUrl() ? `${discordPublicUrl()}/` : null }, null, ctx => composeDiscordOverview(view, { subline: overviewSubline(overview), disclaimer: RESEARCH_FOOTER }, ctx), RESEARCH_FOOTER));
        }
    }
    catch (e) {
        console.error("[discordEvents] 全站总览读不出来(本轮跳过):", e instanceof Error ? e.message : String(e));
    }
    const weeklyAt = dayStart + 13 * 3600;
    if (new Date(now * 1000).getUTCDay() === 1 && weeklyAt <= now) {
        // Freeze the window at its scheduled publication time, so retries/restarts cannot change its meaning.
        const report = buildWeeklyReport(db, weeklyAt);
        if (report.settled > 0 && report.rows.length)
            add("weekly", String(dayStart), weeklyAt, composeWeeklyMessage({ ...report, publicUrl: discordPublicUrl() }), "/follow", ctx => composeDiscordWeekly({ ...report, publicUrl: discordPublicUrl() }, ctx));
    }
    return out;
}
