import { latencyKindOf, recordLatency } from "./alertLatency";
import type { DB } from "./db";
import { discordCredentials, discordPublicDelaySec, discordPublicUrl, DiscordSnowflake, getDiscordSettings, listDiscordRoutes, listDiscordTargets, type DiscordTarget } from "./discordConfig";
import { discordDueAt, discordRouteMatches, listDiscordEvents, type DiscordEvent } from "./discordEvents";
import { DiscordApiError, safeDiscordError, sendDiscordMessage, type DiscordClientDeps } from "./discordClient";
import { assertDiscordTargetAccess } from "./discordSetup";
import { syncDiscordRoles } from "./discordRoles";
import { processDiscordQueries } from "./discordQueries";
import { getEngineStart, getHeartbeats } from "./heartbeat";
import { evaluateHealth } from "./health";
import { markOrderDelayedSince, planDelayedOrderDiscord, planOrderDiscord, processDiscordOrderEdits, registerDiscordOrderMessage, type DiscordOrderPlan } from "./orders/discord";
import type { OrderQuoteReader } from "./orders/quotes";
import { maySendStrategyEvent } from "./shadowStrategy";
import { getPerpsWhaleAlerts } from "./perps/whaleChannel";
import { getPerpsLiqAlerts } from "./perps/liqSwitch";
function state(db: DB, key: string): number { return Number((db.prepare("SELECT value FROM discord_state WHERE key=?").get(key) as {
    value: string;
} | undefined)?.value ?? 0); }
function setState(db: DB, key: string, value: number) { db.prepare("INSERT INTO discord_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value)); }
export function enqueueDiscordEvents(db: DB, events: DiscordEvent[], nowSec = Math.floor(Date.now() / 1000)): number {
    const routes = listDiscordRoutes(db), targets = new Map(listDiscordTargets(db).map(t => [t.id, t]));
    let inserted = 0;
    return db.transaction(() => {
        const stmt = db.prepare("INSERT OR IGNORE INTO discord_jobs(target_id,route_id,kind,event_key,event_json,due_at,created_at) VALUES(?,?,?,?,?,?,?)");
        for (const route of routes) {
            const target = targets.get(route.targetId);
            if (!target || target.paused || target.guildId !== discordCredentials().guildId)
                continue;
            for (const event of events) {
                if (event.emittedAt < Math.max(target.createdAt, route.createdAt) || !discordRouteMatches(route, event))
                    continue;
                inserted += stmt.run(target.id, route.id, event.kind, event.eventKey, JSON.stringify(event), discordDueAt(event, route), nowSec).changes;
            }
        }
        return inserted;
    })();
}
type Job = {
    id: number;
    target_id: number;
    route_id: number | null;
    kind: string;
    event_key: string;
    event_json: string;
    attempts: number;
    created_at: number;
};
function authorized(db: DB, job: Job, event: DiscordEvent, now: number): DiscordTarget | null {
    if (!getDiscordSettings(db).enabled)
        return null;
    const target = listDiscordTargets(db).find(t => t.id === job.target_id);
    const route = listDiscordRoutes(db).find(r => r.id === job.route_id);
    if (!target || target.paused || target.guildId !== discordCredentials().guildId || !route || !discordRouteMatches(route, event) || event.emittedAt < Math.max(target.createdAt, route.createdAt))
        return null;
    if (target.audience === "public" && !["pulse", "scorecard", "weekly", "strategy_settle"].includes(event.kind) && route.delaySec < discordPublicDelaySec())
        return null;
    // 永续大户动作(Y8 T30):开关关掉以后,已经排进队的也不发。
    if (event.kind === "perps_whale" && !getPerpsWhaleAlerts(db))
        return null;
    // 永续爆仓(Z7):同上。
    if (event.kind === "perps_liquidation" && !getPerpsLiqAlerts(db))
        return null;
    if (event.strategyId) {
        const strategy = db.prepare("SELECT push_enabled, params_json, retired_at FROM follow_strategies WHERE id=?").get(event.strategyId) as {
            push_enabled: number;
            params_json: string | null;
            retired_at: number | null;
        } | undefined;
        // 影子档(拆单聚合 P23)开关被手工改成 1 也不发;已退役的档(R7)只发结算。
        if (!maySendStrategyEvent(strategy, event.signalEvent))
            return null;
    }
    if (discordDueAt(event, route) > now) {
        db.prepare("UPDATE discord_jobs SET due_at=? WHERE id=?").run(discordDueAt(event, route), job.id);
        return null;
    }
    return target;
}
/** Known refusals retry; ambiguous POST outcomes wait for reconciliation instead of silently duplicating. */
export async function processDiscordDeliveries(db: DB, deps: DiscordClientDeps & {
    nowSec?: number;
    clock?: () => number;
    /** 有延迟的路由的合单卡片（S16）渲染之前读盘口；没给就不读（卡片上只有「成交于」那一行）。 */
    quotes?: OrderQuoteReader | null;
    quoteWaitMs?: number;
} = {}): Promise<number> {
    const time = deps.clock ?? (() => deps.nowSec ?? Math.floor(Date.now() / 1000));
    const now = time();
    let sent = 0;
    if (!getDiscordSettings(db).enabled || state(db, "global_retry_at") > now)
        return 0;
    db.prepare("UPDATE discord_jobs SET status='uncertain',last_error='Worker stopped during delivery; inspect channel before any manual resend' WHERE status='sending' AND locked_at<?").run(now - 120);
    db.prepare("UPDATE discord_jobs SET status='cancelled',last_error='Delivery aged out after seven days' WHERE status='pending' AND created_at<?").run(now - 7 * 86400);
    const healthy = evaluateHealth(getHeartbeats(db), now, getEngineStart(db)).ok;
    // Filter temporarily blocked lanes before LIMIT so other channels/reports can progress.
    const jobs = db.prepare(`SELECT j.* FROM discord_jobs j
        WHERE j.status='pending' AND j.due_at<=?
          AND COALESCE((SELECT CAST(value AS INTEGER) FROM discord_state WHERE key='channel_retry:' || j.target_id),0)<=?
          AND (?=1 OR j.kind IN ('pulse','scorecard','weekly','strategy_settle'))
        ORDER BY j.due_at,j.id LIMIT 10`).all(now, now, Number(healthy)) as Job[];
    for (const job of jobs) {
        let now = time();
        if (state(db, "global_retry_at") > now)
            break;
        if (state(db, `channel_retry:${job.target_id}`) > now)
            continue;
        let attemptedPost = false;
        try {
            const event = JSON.parse(job.event_json) as DiscordEvent;
            if (!["pulse", "scorecard", "weekly", "strategy_settle"].includes(event.kind) && !evaluateHealth(getHeartbeats(db), now, getEngineStart(db)).ok) {
                db.prepare("UPDATE discord_jobs SET last_error='Awaiting healthy collection engine' WHERE id=? AND status='pending'").run(job.id);
                continue;
            }
            let target = authorized(db, job, event, now);
            if (!target) {
                const due = (db.prepare("SELECT due_at FROM discord_jobs WHERE id=?").get(job.id) as {
                    due_at: number;
                }).due_at;
                if (due <= now)
                    db.prepare("UPDATE discord_jobs SET status='cancelled',last_error='Current route or target no longer permits delivery' WHERE id=? AND status='pending'").run(job.id);
                continue;
            }
            if (!db.prepare("UPDATE discord_jobs SET status='sending',locked_at=?,attempts=attempts+1 WHERE id=? AND status='pending'").run(now, job.id).changes)
                continue;
            await assertDiscordTargetAccess(db, target, deps);
            now = time();
            if (!["pulse", "scorecard", "weekly", "strategy_settle"].includes(event.kind) && !evaluateHealth(getHeartbeats(db), now, getEngineStart(db)).ok) {
                db.prepare("UPDATE discord_jobs SET status='pending',last_error='Awaiting healthy collection engine' WHERE id=?").run(job.id);
                continue;
            }
            target = authorized(db, job, event, now);
            if (!target) {
                db.prepare("UPDATE discord_jobs SET status='cancelled',last_error='Permission changed during delivery' WHERE id=?").run(job.id);
                continue;
            }
            // 合单事件（拆单聚合 S11、S12）按链此刻的样子渲染：有延迟的路由拿到的是投递时的数字。跟进
            // 按频道定：这个频道还没有这条链的根消息时发全貌，有了发成回复，被根消息盖过去的不发
            // （lib/orders/discord.ts）。渲染不出来（链不在库里、读库出错）时退回入队时的正文。
            // 有延迟的路由的合单卡片（S16）：按那张合单收单时的定稿渲染，渲染之前读盘口（等这一轮读数预算的，
            // 任务退回排队，下一轮再来）；不登记、不编辑、不回复。
            let order: DiscordOrderPlan | null = null;
            if (event.order) {
                try {
                    const route = listDiscordRoutes(db).find(r => r.id === job.route_id);
                    order = event.order.delayed
                        ? await planDelayedOrderDiscord(db, event.order, { nowSec: now, dueAt: route ? discordDueAt(event, route) : now, quotes: deps.quotes, quoteWaitMs: deps.quoteWaitMs, ctx: { emittedAt: event.order.delayed.firedAt, url: event.url, publicUrl: discordPublicUrl() } })
                        : planOrderDiscord(db, event.order, target.id, { nowSec: now, ctx: { emittedAt: event.emittedAt, url: event.url, publicUrl: discordPublicUrl() } });
                }
                catch (e) {
                    console.error("[discord] order render failed, sending the queued text:", e instanceof Error ? e.message : String(e));
                }
                now = time();
                if (order && !order.send) {
                    if (order.retry)
                        db.prepare("UPDATE discord_jobs SET status='pending',attempts=MAX(0,attempts-1),last_error=? WHERE id=? AND status='sending'").run(order.reason, job.id);
                    else
                        db.prepare("UPDATE discord_jobs SET status='cancelled',last_error=? WHERE id=? AND status='sending'").run(order.reason, job.id);
                    continue;
                }
            }
            const plan = order?.send ? order : null;
            attemptedPost = true;
            const msg = await sendDiscordMessage(target.channelId, plan?.content ?? event.discordContent ?? event.content, { ...deps, eventKey: event.eventKey, ...(plan?.replyTo ? { replyTo: plan.replyTo } : {}) });
            now = time();
            db.transaction(() => {
                db.prepare("UPDATE discord_jobs SET status='sent',delivered_at=?,message_id=?,last_error=NULL WHERE id=?").run(now, msg.id, job.id);
                // 提醒延迟（Y25）：大额、聪明钱、合单三类记一行；到期时间晚于入队的是有意延后的路由。
                const latencyKind = latencyKindOf(event);
                if (latencyKind) {
                    const due = (db.prepare("SELECT due_at, created_at FROM discord_jobs WHERE id=?").get(job.id) as { due_at: number; created_at: number } | undefined);
                    recordLatency(db, { alertKey: `${event.eventKey}|${job.target_id}`, kind: latencyKind, outlet: "discord", tradeTs: event.order?.delayed ? event.order.delayed.firedAt : event.emittedAt, seenAt: due?.created_at ?? null, sentAt: now, delayed: due ? due.due_at > due.created_at + 1 : false });
                }
                if (event.order && plan && !event.order.delayed)
                    registerDiscordOrderMessage(db, { rootId: event.order.rootId, eventId: event.order.eventId, targetId: target!.id, channelId: target!.channelId, messageId: msg.id, rev: plan.rev, hash: plan.hash, role: plan.role, nowSec: now });
                db.prepare("UPDATE discord_targets SET last_ok_at=?,last_error=NULL WHERE id=?").run(now, target!.id);
                if (event.signalId && event.signalEvent)
                    db.prepare("INSERT INTO signal_deliveries(signal_id,event,channel,delivered_at,status) VALUES(?,?,?,?,'sent') ON CONFLICT(signal_id,event,channel) DO UPDATE SET status='sent',delivered_at=excluded.delivered_at").run(event.signalId, event.signalEvent, `discord:${target!.id}`, now);
            })();
            sent++;
        }
        catch (e) {
            now = time();
            const api = e instanceof DiscordApiError ? e : null;
            const rateLimited = api?.status === 429;
            const uncertain = attemptedPost && (api ? api.uncertain : true);
            const retryable = rateLimited || (!attemptedPost && Boolean(api?.uncertain));
            const retry = rateLimited ? api.retryAfterSec : Math.min(300, 5 * 2 ** job.attempts);
            const error = safeDiscordError(e);
            db.prepare("UPDATE discord_jobs SET status=?,due_at=?,last_error=? WHERE id=?").run(uncertain ? "uncertain" : retryable && job.attempts < 7 ? "pending" : "failed", now + retry, error, job.id);
            db.prepare("UPDATE discord_targets SET last_error=? WHERE id=?").run(error, job.target_id);
            if (rateLimited) {
                setState(db, `channel_retry:${job.target_id}`, now + retry);
                if (api.global) {
                    setState(db, "global_retry_at", now + retry);
                    break;
                }
            }
        }
    }
    return sent;
}
export function retryDiscordJob(db: DB, id: number, nowSec = Math.floor(Date.now() / 1000)): boolean {
    // 'uncertain' requires operator investigation; a blind retry cannot guarantee no duplicate message.
    return db.prepare("UPDATE discord_jobs SET status='pending',attempts=0,due_at=?,last_error=NULL WHERE id=? AND status='failed'").run(nowSec, id).changes > 0;
}
export async function runDiscordCycle(db: DB, deps: {
    nowSec?: number;
    fetchFn?: typeof fetch;
    /** 有延迟的路由的合单卡片读盘口（S16）：worker 建一个跨轮保留缓存的，每轮开头清预算。 */
    quotes?: OrderQuoteReader | null;
    quoteWaitMs?: number;
} = {}) {
    const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
    const c = discordCredentials();
    const disabled = { enabled: false, sent: 0, queued: 0, queries: 0, roles: 0 };
    if (!getDiscordSettings(db).enabled)
        return disabled;
    if (!c.botToken || !DiscordSnowflake.safeParse(c.guildId).success || !DiscordSnowflake.safeParse(c.applicationId).success)
        return { ...disabled, reason: "not_configured" };
    if (state(db, "global_retry_at") > now)
        return { enabled: true, sent: 0, queued: 0, queries: 0, roles: 0, rateLimited: true };
    // 有延迟的路由改收合单卡片（S16）从这一版第一次跑到这里起算，按链分：之前开的链整条照老办法。
    markOrderDelayedSince(db, now);
    deps.quotes?.beginRound(now);
    const cursor = state(db, "events_cursor") || now;
    // Event time can precede DB insertion (backfill, slow enrichment, settlement repair).
    // Reconcile the bounded retention window once per minute; durable event keys and
    // target/route creation boundaries prevent historical replay and duplicate sends.
    const reconcile = now - state(db, "events_reconciled_at") >= 60;
    const events = listDiscordEvents(db, reconcile ? now - 7 * 86400 : Math.max(cursor - 120, now - 7 * 86400), now, { delayedCards: true });
    const queued = db.transaction(() => {
        const n = enqueueDiscordEvents(db, events, now);
        setState(db, "events_cursor", now);
        if (reconcile) setState(db, "events_reconciled_at", now);
        return n;
    })();
    // Independent work streams are contained; none can throw into the market collection engine.
    const errors: string[] = [];
    const safe = async (name: string, fn: () => Promise<number>) => { try {
        return await fn();
    }
    catch (e) {
        errors.push(`${name}: ${safeDiscordError(e)}`);
        return 0;
    } };
    // Start interaction edits first and let them progress independently of a large/slow guild.
    const [queries, roles, sent] = await Promise.all([
        safe("queries", () => processDiscordQueries(db, deps)),
        safe("roles", () => syncDiscordRoles(db, deps)),
        // 投递完再改合单消息（拆单聚合 S11）：刚发出的那条这一轮不会再改。
        safe("deliveries", async () => {
            const n = await processDiscordDeliveries(db, deps);
            await safe("order edits", () => processDiscordOrderEdits(db, deps));
            return n;
        }),
    ]);
    setState(db, "last_cycle_at", now);
    return { enabled: true, sent, queued, queries, roles, errors };
}
