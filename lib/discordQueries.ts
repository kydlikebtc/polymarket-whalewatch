import type { DB } from "./db";
import { getUserByDiscordId } from "./userIdentities";
import { effectiveTierFor, entitlementFor } from "./planEntitlements";
import { rateLimit } from "./apiGuard";
import { budgetFor, takeCardToken } from "./cardBudget";
import { getCardSettings } from "./cardSettings";
import { serveMarketCard } from "./marketCardService";
import { toPublicCard } from "./cardPublicView";
import { getHeartbeats, getEngineStart } from "./heartbeat";
import { evaluateHealth } from "./health";
import { getWalletStats, WALLET_PROFILE_LIMITS } from "./walletStats";
import { queryAlertHitRows, parseAlertHit } from "./alertHits";
import { buildStrategyFeed } from "./strategyFeed";
import { buildRecordFeed } from "./recordFeed";
import { formatRecordLine } from "./signalRecord";
import { buildPulse } from "./marketPulse";
import { buildDiscoveryView, NO_SLOW_PARTS } from "./discoveryView";
import { buildChannelScorecard } from "./channelScorecard";
import { loadPersistedWindow } from "./marketWindowStore";
import { aggregate } from "./accumulate";
import { detectDisagreement, DEFAULT_DISAGREEMENT } from "./disagreement";
import { getAllSmartTags } from "./smartWallets";
import { buildSelfTestVerdict, readLocalStats, readPool } from "./selfTest";
import { SIGNAL_DISCLAIMER } from "./signalPush";
import { discordPublicUrl, discordPublicDelaySec } from "./discordConfig";
import { DiscordApiError, discordRequest, safeDiscordError, type DiscordClientDeps } from "./discordClient";
const clean = (s: string) => s.replace(/[\\*_`~|<>]/g, "").slice(0, 160);
const money = (v: number | null) => v == null ? "未知" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
/** Uses the same user/global bucket keys as web routes; it never fabricates a web session. */
export async function runDiscordQuery(db: DB, discordId: string, command: string, options: Record<string, unknown>, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
    const user = getUserByDiscordId(db, discordId);
    if (!user || user.status !== "active")
        return "账户未绑定或已暂停，请在网站检查账户连接。";
    const tier = effectiveTierFor(user, nowSec), cfg = entitlementFor(db, tier);
    const publicDelay = discordPublicDelaySec(), delayLabel = `延迟 ${publicDelay / 60} 分钟`;
    const walletQuery = command === "wallet" || command === "selftest";
    const route = command === "market" ? "market-card" : walletQuery ? "wallet-profile" : "discord-local-query";
    const limits = command === "market" ? { per: 120, global: 600, cost: 2 } : walletQuery ? { per: WALLET_PROFILE_LIMITS.perIp, global: WALLET_PROFILE_LIMITS.global, cost: WALLET_PROFILE_LIMITS.cost } : { per: 30, global: 300, cost: 1 };
    const personal = rateLimit(`${route}:user:${user.id}`, Math.max(1, Math.floor(limits.per * cfg.budgetMultiplier)), 60000, nowSec * 1000, limits.cost);
    const global = rateLimit(`${route}:__all__`, limits.global, 60000, nowSec * 1000, limits.cost);
    if (!personal || !global)
        return "查询预算已用完，请一分钟后重试。网页与 Discord 共用账户查询预算。";
    const url = discordPublicUrl();
    const health = evaluateHealth(getHeartbeats(db), nowSec, getEngineStart(db));
    const footer = `\n${SIGNAL_DISCLAIMER}${health.ok ? "" : "\n采集引擎数据可能陈旧，请留意数据时刻。"}`;
    if (command === "market") {
        const condition = String(options.condition ?? "");
        if (!/^0x[\da-f]{64}$/i.test(condition))
            return "市场 condition ID 无效。";
        const settings = getCardSettings(db);
        const out = await serveMarketCard(db, condition, { nowSec, staleGateSec: settings.staleGateSec, ttlSec: settings.windowTtlSec, lruMax: settings.lruMax, takeToken: cost => takeCardToken(budgetFor(health, settings.budgetPerMin), cost, nowSec * 1000) });
        if (!out.ok)
            return "上游预算不足，暂时无法刷新市场卡，请稍后重试。";
        const card = toPublicCard(out.card);
        const rows = card.brief.smartFlow.slice(0, 4).map(f => `${clean(f.outcome)} · 聪明钱成本敞口 ${money(f.totalExposureUsd)}`);
        return [`**${clean(card.identity?.title ?? condition)}**`, `窗口 ${card.window.hours} 小时 · ${card.window.trades} 笔交易${card.window.truncated ? "（窗口截断）" : ""}`, `数据 ${out.live ? "已刷新" : "缓存"} · 年龄 ${out.staleSec} 秒`, ...rows, `${url}/market/${condition}`].join("\n") + footer;
    }
    if (command === "wallet") {
        const address = String(options.address ?? "").toLowerCase();
        if (!/^0x[\da-f]{40}$/.test(address))
            return "钱包地址无效。";
        // SQLite stats cache is shared with the website; unhealthy engines never fan out upstream.
        const stats = await getWalletStats(db, [address], health.ok ? {} : { ttlSec: Number.MAX_SAFE_INTEGER, fetcher: async () => { throw new Error("local cache only"); } });
        const s = stats[address];
        const hits = queryAlertHitRows(db, address, { nowSec, limit: 3 }).map(parseAlertHit).filter(Boolean);
        return [`**钱包 ${address}**`, s ? `净盈亏 ${money(s.netPnl)} · 已结算 ${s.settledCount}${s.truncated ? "（样本截断）" : ""}` : "暂无缓存战绩", s?.winRate != null ? `样本胜率 ${(s.winRate * 100).toFixed(1)}%` : "胜率未知或不适用", ...hits.map(h => `${clean(h!.title)} · ${money(h!.usd)}`), `${url}/wallet/${address}`].join("\n") + footer;
    }
    if (command === "strategy") {
        const effectiveNow = tier === "free" ? nowSec - publicDelay : nowSec;
        const feed = buildStrategyFeed(db, { nowSec: effectiveNow });
        const rows = feed.active.slice(0, 5).map(s => `${clean(s.strategy.code ?? s.strategy.name)} · ${clean(s.title)} · ${clean(s.outcome)}`);
        return [`**策略动态**${tier === "free" ? `（${delayLabel}）` : ""}`, ...(rows.length ? rows : ["当前没有公开发布的活跃策略信号"]), `${url}/follow`].join("\n") + footer;
    }
    if (command === "record") {
        const feed = buildRecordFeed(db, { nowSec });
        const rows = feed.strategies.slice(0, 5).map(s => `${formatRecordLine(clean(s.code ?? s.name), s.record) ?? `${clean(s.code ?? s.name)}：尚无结算`} · 纸面盈亏 ${money(s.realizedPnl)}`);
        return ["**公开发布记录**", ...(rows.length ? rows : ["尚无已发布信号记录"]), "仅统计公开发出过的信号；模拟盈亏不代表真实交易收益。", `${url}/record`].join("\n") + footer;
    }
    if (command === "brief" || command === "pulse") {
        const pulse = buildPulse(db);
        return [`**市场简报 · ${pulse.latestDay ?? "暂无完整日"} UTC**`, ...pulse.top.slice(0, 5).map(m => `${clean(m.title ?? m.conditionId)} · 成交量 ${money(m.volumeUsd)} · 异常分 ${m.score.toFixed(0)}`), "口径：已收盘 UTC 日汇总。", `${url}/pulse`].join("\n") + footer;
    }
    if (command === "scan" || command === "consensus") {
        const effectiveNow = tier === "free" ? nowSec - publicDelay : nowSec;
        const rows = db.prepare(`SELECT type,payload,created_at FROM alerts WHERE type IN (${command === "scan" ? "'large','smart'" : "'consensus'"}) AND created_at>=? AND created_at<=? ORDER BY created_at DESC LIMIT 5`).all(effectiveNow - 86400, effectiveNow) as {
            type: string;
            payload: string;
            created_at: number;
        }[];
        const parsed = rows.map(parseAlertHit).filter(Boolean);
        return [`**${command === "scan" ? "大额成交" : "聪明钱共识"} · 告警台账摘要**${tier === "free" ? `（${delayLabel}）` : ""}`, ...parsed.map(h => `${clean(h!.title)} · ${clean(h!.outcome)} · ${money(h!.usd)} · ${new Date(h!.createdAt * 1000).toISOString()}`), parsed.length ? "仅展示最近 5 条已落库告警，不代表全市场实时扫描。" : "窗口内暂无已落库告警。", `完整页面：${url}${command === "scan" ? "/trades" : "/consensus"}`].join("\n") + footer;
    }
    if (command === "smart") {
        const view = buildDiscoveryView(db, nowSec, NO_SLOW_PARTS);
        return ["**聪明钱发现 · 本地摘要**", `池内 ${view.counts.poolTotal} 个钱包 · 候选 ${view.counts.candidateWallets} · 证据 ${view.counts.evidenceRows} 条`, ...view.members.slice(0, 4).map(w => `${w.address} · 来源 ${clean(w.source ?? "未知")} · 更新 ${w.updatedAt ? new Date(w.updatedAt * 1000).toISOString() : "未知"}`), `${url}/discovery`].join("\n") + footer;
    }
    if (command === "selftest") {
        const address = String(options.address ?? "").toLowerCase();
        if (!address)
            return `**聪明钱自测 · 页面入口**\n提供 address 参数可读取缓存判决；完整数据刷新请在网页执行。\n${url}/selftest`;
        if (!/^0x[\da-f]{40}$/.test(address))
            return "钱包地址无效。";
        const local = await readLocalStats(db, address);
        const verdict = buildSelfTestVerdict(address, local.stats, readPool(db));
        const label = { pass: "通过准入门槛（不代表自动入池）", fail: "未通过准入门槛", bot: "高频或做市商，方向胜率不适用", unjudged: "样本不足或截断，无法判定", no_data: "暂无缓存战绩，未作判定" }[verdict.verdict];
        return [`**钱包自测 · 缓存摘要**`, address, label, `数据截至：${local.fetchedAt ? new Date(local.fetchedAt * 1000).toISOString() : "未知"}`, "完整刷新页面入口：", `${url}/selftest?address=${address}`].join("\n") + footer;
    }
    if (command === "accumulation" || command === "disagreement") {
        const ids = db.prepare("SELECT condition_id FROM market_window_cache WHERE built_at>=? ORDER BY built_at DESC LIMIT 20").all(nowSec - 86400) as {
            condition_id: string;
        }[];
        const cutoff = tier === "free" ? nowSec - publicDelay : nowSec;
        const windows = ids.map(r => loadPersistedWindow(db, r.condition_id, nowSec)).filter(w => w != null);
        const trades = windows.flatMap(w => w.trades.filter(t => t.timestamp <= cutoff && t.timestamp >= cutoff - 4 * 3600));
        const path = command === "accumulation" ? "/accumulation" : "/consensus?view=disagreement";
        if (!windows.length)
            return `**${command === "accumulation" ? "拆单累计" : "聪明钱分歧"} · 页面入口**\n暂无有效市场缓存，未执行全市场扫描。请在网页查询。\n${url}${path}`;
        const lines = command === "accumulation" ? aggregate(trades, { minNetUsd: 10000, minBuyCount: 3, splitCeiling: 10000 }).slice(0, 5).map(g => `${clean(g.title)} · ${clean(g.outcome)} · 保留成本敞口 ${money(g.exposureUsd)}`) : detectDisagreement(trades, getAllSmartTags(db), DEFAULT_DISAGREEMENT).slice(0, 5).map(g => `${clean(g.title)} · ${g.sides.map(s => `${clean(s.outcome)} ${money(s.netUsd)}`).join(" / ")}`);
        return [`**${command === "accumulation" ? "拆单累计" : "聪明钱分歧"} · 部分缓存摘要**`, `仅覆盖 ${windows.length} 个已有市场缓存的 4 小时交易；${tier === "free" ? `${delayLabel}；` : ""}可能截断，不代表全市场。`, ...lines, lines.length ? "" : "当前缓存内暂无达标结果。", `缓存最新构建：${new Date(Math.max(...windows.map(w => w.builtAt)) * 1000).toISOString()}`, `全市场页面入口：${url}${path}`].filter(Boolean).join("\n") + footer;
    }
    if (command === "research") {
        const scorecard = buildChannelScorecard(db);
        return ["**渠道研究 · 本地摘要**", `可评级告警 ${scorecard.disclosures.gradedAlerts} · 费率未知剔除 ${scorecard.disclosures.feeUnknownDropped} · 来源失联 ${scorecard.disclosures.orphanRows}`, ...scorecard.groups.slice(0, 5).map(g => `${clean(g.label)} · ${g.n} 行 / ${g.markets} 市场 · 扣费后超额 ${(g.netEdge * 100).toFixed(1)} 概率点 · ${g.verdict === "lowN" ? "样本不足" : g.verdict}`), "置信区间和完整方法请在网页研究；摘要不构成真实收益承诺。", `校准页面入口：${url}/calibration`, `策略研究页面入口：${url}/follow`, `方法说明：${url}/guide`].join("\n") + footer;
    }
    return "未知查询，请使用 /help。";
}
type Query = {
    interaction_id: string;
    discord_user_id: string;
    application_id: string;
    token: string | null;
    command: string;
    options_json: string;
    expires_at: number;
    attempts: number;
    result_content: string | null;
};
export async function processDiscordQueries(db: DB, deps: DiscordClientDeps & {
    nowSec?: number;
    clock?: () => number;
} = {}): Promise<number> {
    const time = deps.clock ?? (() => deps.nowSec ?? Math.floor(Date.now() / 1000));
    const now = time();
    db.prepare("UPDATE discord_queries SET status='expired',token=NULL,last_error='Interaction token expired' WHERE expires_at<=? AND token IS NOT NULL").run(now);
    // Query edits are idempotent. Recover a worker interrupted after computing or editing the reply.
    db.prepare("UPDATE discord_queries SET status='pending' WHERE status='running' AND due_at<? AND expires_at>?").run(now - 120, now);
    const rows = db.prepare("SELECT * FROM discord_queries WHERE status='pending' AND due_at<=? AND expires_at>? ORDER BY created_at LIMIT 3").all(now, now) as Query[];
    let count = 0;
    for (const q of rows) {
        const jobNow = time();
        if (q.expires_at <= jobNow) {
            db.prepare("UPDATE discord_queries SET status='expired',token=NULL,last_error='Interaction token expired' WHERE interaction_id=?").run(q.interaction_id);
            continue;
        }
        const cooldown = db.prepare("SELECT value FROM discord_state WHERE key='global_retry_at'").get() as {
            value: string;
        } | undefined;
        if (Number(cooldown?.value ?? 0) > jobNow)
            break;
        if (!db.prepare("UPDATE discord_queries SET status='running',due_at=?,attempts=attempts+1 WHERE interaction_id=? AND status='pending'").run(jobNow, q.interaction_id).changes)
            continue;
        try {
            const user = getUserByDiscordId(db, q.discord_user_id);
            const sensitive = ["strategy", "scan", "consensus", "accumulation", "disagreement"].includes(q.command);
            let computedTier = user ? effectiveTierFor(user, jobNow) : null;
            let content = !user || user.status !== "active" ? "账户未绑定或已暂停。" : sensitive ? null : q.result_content;
            if (!content) {
                try {
                    content = await runDiscordQuery(db, q.discord_user_id, q.command, JSON.parse(q.options_json), jobNow);
                }
                catch {
                    content = "查询暂时不可用，请稍后重试或在网站查看。";
                }
            }
            // Computation and prior webhook edits may cross expiry. Rebuild tier-sensitive
            // content using current rights, then check once more immediately before PATCH.
            for (let retry = 0; retry < 2; retry++) {
                const currentTime = time();
                const fresh = getUserByDiscordId(db, q.discord_user_id);
                if (!fresh || fresh.status !== "active" || fresh.id !== user?.id) {
                    content = "账户未绑定或已暂停。";
                    break;
                }
                const currentTier = effectiveTierFor(fresh, currentTime);
                if (!sensitive || computedTier === currentTier)
                    break;
                if (retry === 1) {
                    content = "账户权益已变化，请重新查询。";
                    break;
                }
                computedTier = currentTier;
                content = await runDiscordQuery(db, q.discord_user_id, q.command, JSON.parse(q.options_json), currentTime);
            }
            if (q.expires_at <= time()) {
                db.prepare("UPDATE discord_queries SET status='expired',token=NULL,last_error='Interaction token expired' WHERE interaction_id=?").run(q.interaction_id);
                continue;
            }
            db.prepare("UPDATE discord_queries SET result_content=? WHERE interaction_id=?").run(content, q.interaction_id);
            if (!q.token)
                throw new Error("No interaction token");
            await discordRequest(`/webhooks/${q.application_id}/${q.token}/messages/@original`, "PATCH", { content: content.slice(0, 1900), allowed_mentions: { parse: [] } }, { ...deps, webhook: true });
            db.prepare("UPDATE discord_queries SET status='sent',token=NULL,last_error=NULL WHERE interaction_id=?").run(q.interaction_id);
            count++;
        }
        catch (e) {
            const retry = e instanceof DiscordApiError && e.status === 429 ? e.retryAfterSec : Math.min(60, 2 ** (q.attempts + 1));
            const terminal = q.attempts >= 4 || (e instanceof DiscordApiError && [400, 401, 403, 404].includes(e.status));
            db.prepare("UPDATE discord_queries SET status=?,due_at=?,last_error=?,token=CASE WHEN ? THEN NULL ELSE token END WHERE interaction_id=?").run(terminal ? "failed" : "pending", time() + retry, safeDiscordError(e), Number(terminal), q.interaction_id);
            if (e instanceof DiscordApiError && e.status === 429 && e.global) {
                db.prepare("INSERT INTO discord_state(key,value) VALUES('global_retry_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(time() + e.retryAfterSec));
                break;
            }
        }
    }
    db.prepare("DELETE FROM discord_queries WHERE created_at<? AND token IS NULL").run(now - 7 * 86400);
    return count;
}
