import { z } from "zod";
import type { DB } from "./db";
import { parseConfig } from "./config";
import { trackOverviewOutlets } from "./overviewOutlets";
// moves = 每日聪明钱动向(2026-11-04,第二轮 N2,lib/smartMoneyDigest):研究读数,不是信号。
// overview = 全站总览(2026-11-12,G29,lib/overviewDigest):每 4 小时一条,行情读数,不是信号。
// perps_whale = 永续大户动作(2026-12-17,Y8 T30,lib/perps/whaleChannel):站点开关 perps_whale_alerts 默认关。
// perps_liquidation = 永续爆仓(2026-12-18,Z7,lib/perps/liqChannel):站点开关 perps_liq_alerts 默认关。
export const DISCORD_KINDS = ["large", "consensus", "cohort", "discovery", "strategy_entry", "strategy_settle", "pulse", "scorecard", "weekly", "moves", "overview", "perps_whale", "perps_liquidation"] as const;
/**
 * 汇总:每日 / 每周的是已收盘的旧闻;全站总览写的是网站上本来就公开的读数(首页、资金流向页不分档、
 * 不延迟)。公开频道都不需要实时信号那道延迟。
 */
export const DISCORD_DIGEST_KINDS: readonly DiscordKind[] = ["pulse", "scorecard", "weekly", "moves", "overview"];
export type DiscordKind = typeof DISCORD_KINDS[number];
export function discordPublicDelaySec(): number { return parseConfig(process.env).signalPublicDelayMin * 60; }
export const DiscordSnowflake = z.string().regex(/^\d{17,20}$/, "Discord ID must be a snowflake");
const RoleId = z.union([DiscordSnowflake, z.literal("")]);
export const DiscordSettingsPatch = z.object({
    enabled: z.boolean().optional(), memberRoleId: RoleId.optional(), devRoleId: RoleId.optional(),
    roleSyncIntervalSec: z.number().int().min(15).max(3600).optional(),
}).strict();
export interface DiscordSettings {
    enabled: boolean;
    memberRoleId: string;
    devRoleId: string;
    roleSyncIntervalSec: number;
}
const DEFAULTS: DiscordSettings = { enabled: false, memberRoleId: "", devRoleId: "", roleSyncIntervalSec: 60 };
export function getDiscordSettings(db: DB): DiscordSettings {
    const row = db.prepare("SELECT value FROM discord_state WHERE key='settings'").get() as {
        value: string;
    } | undefined;
    try {
        return { ...DEFAULTS, ...DiscordSettingsPatch.parse(row ? JSON.parse(row.value) : {}) };
    }
    catch {
        return { ...DEFAULTS };
    }
}
export function setDiscordSettings(db: DB, patch: z.infer<typeof DiscordSettingsPatch>): DiscordSettings {
    const settings = { ...getDiscordSettings(db), ...DiscordSettingsPatch.parse(patch) };
    if (settings.memberRoleId && settings.memberRoleId === settings.devRoleId)
        throw new Error("Member and Dev roles must differ");
    if ([settings.memberRoleId, settings.devRoleId].includes(process.env.DISCORD_GUILD_ID ?? "invalid"))
        throw new Error("Cannot manage the everyone role");
    db.prepare("INSERT INTO discord_state(key,value) VALUES('settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(settings));
    return settings;
}
export function discordCredentials() {
    return { applicationId: process.env.DISCORD_APPLICATION_ID?.trim() ?? "", guildId: process.env.DISCORD_GUILD_ID?.trim() ?? "", botToken: process.env.DISCORD_BOT_TOKEN?.trim() ?? "", publicKey: process.env.DISCORD_PUBLIC_KEY?.trim() ?? "" };
}
export function discordPublicUrl(): string {
    try {
        const url = new URL(process.env.PUBLIC_URL ?? "");
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
            return "";
        return url.origin;
    }
    catch {
        return "";
    }
}
export function discordInstallUrl(): string | null {
    const { applicationId, guildId } = discordCredentials();
    if (!DiscordSnowflake.safeParse(applicationId).success)
        return null;
    // MANAGE_CHANNELS + VIEW_CHANNEL + SEND_MESSAGES + EMBED_LINKS + READ_MESSAGE_HISTORY + MANAGE_ROLES.
    const q = new URLSearchParams({ client_id: applicationId, scope: "bot applications.commands", permissions: "268520464" });
    if (DiscordSnowflake.safeParse(guildId).success) {
        q.set("guild_id", guildId);
        q.set("disable_guild_select", "true");
    }
    return `https://discord.com/oauth2/authorize?${q}`;
}
export function discordStatus(db: DB) {
    const c = discordCredentials();
    const missing = [!DiscordSnowflake.safeParse(c.applicationId).success && "DISCORD_APPLICATION_ID", !DiscordSnowflake.safeParse(c.guildId).success && "DISCORD_GUILD_ID", !c.botToken && "DISCORD_BOT_TOKEN", !/^[a-f\d]{64}$/i.test(c.publicKey) && "DISCORD_PUBLIC_KEY", !discordPublicUrl() && "PUBLIC_URL"].filter((s): s is string => Boolean(s));
    const pushMissing = missing.filter(key => key !== "DISCORD_PUBLIC_KEY");
    const at = db.prepare("SELECT value FROM discord_state WHERE key='last_cycle_at'").get() as {
        value: string;
    } | undefined;
    return { enabled: getDiscordSettings(db).enabled, configured: missing.length === 0, pushConfigured: pushMissing.length === 0, pushMissing, publicDelaySec: discordPublicDelaySec(), applicationId: c.applicationId || null, guildId: c.guildId || null, installUrl: discordInstallUrl(), missing, lastCycleAt: at ? Number(at.value) : null };
}
export const DiscordTargetInput = z.object({ id: z.number().int().positive().optional(), label: z.string().trim().min(1).max(80), guildId: DiscordSnowflake, channelId: DiscordSnowflake, audience: z.enum(["public", "member", "dev"]), paused: z.boolean().optional() }).strict();
export interface DiscordTarget {
    id: number;
    label: string;
    guildId: string;
    channelId: string;
    audience: "public" | "member" | "dev";
    paused: boolean;
    createdAt: number;
    lastOkAt: number | null;
    lastError: string | null;
}
export function listDiscordTargets(db: DB): DiscordTarget[] {
    return (db.prepare("SELECT id,label,guild_id AS guildId,channel_id AS channelId,audience,paused,created_at AS createdAt,last_ok_at AS lastOkAt,last_error AS lastError FROM discord_targets ORDER BY id").all() as (Omit<DiscordTarget, "paused"> & {
        paused: number;
    })[]).map(r => ({ ...r, paused: r.paused === 1 }));
}
export function upsertDiscordTarget(db: DB, input: z.infer<typeof DiscordTargetInput>, nowSec = Math.floor(Date.now() / 1000)): number {
    const p = DiscordTargetInput.parse(input);
    if (p.guildId !== discordCredentials().guildId)
        throw new Error("Only the configured Discord guild is supported");
    if (p.id) {
        const old = listDiscordTargets(db).find(t => t.id === p.id);
        if (!old)
            throw new Error("Discord target not found");
        // Retargeting pending messages would send old private events to a newly public location.
        if (old.channelId !== p.channelId || old.guildId !== p.guildId || old.audience !== p.audience)
            throw new Error("Create a new target to change channel or audience");
        db.prepare("UPDATE discord_targets SET label=?,paused=? WHERE id=?").run(p.label, p.paused == null ? Number(old.paused) : Number(p.paused), p.id);
        return p.id;
    }
    return Number(db.prepare("INSERT INTO discord_targets(label,guild_id,channel_id,audience,paused,created_at) VALUES(?,?,?,?,?,?)").run(p.label, p.guildId, p.channelId, p.audience, Number(p.paused ?? false), nowSec).lastInsertRowid);
}
function deleteDiscordTargetRaw(db: DB, id: number): boolean {
    return db.transaction(() => {
        db.prepare("UPDATE discord_jobs SET status='cancelled',last_error='Target deleted' WHERE target_id=? AND status IN ('pending','sending')").run(id);
        db.prepare("DELETE FROM discord_routes WHERE target_id=?").run(id);
        return db.prepare("DELETE FROM discord_targets WHERE id=?").run(id).changes > 0;
    })();
}
export const DiscordRouteInput = z.object({ id: z.number().int().positive().optional(), targetId: z.number().int().positive(), kind: z.enum(DISCORD_KINDS), enabled: z.boolean().optional(), delaySec: z.number().int().min(0).max(86400).optional(), minUsd: z.number().finite().min(0).max(1e12).nullable().optional(), minWallets: z.number().int().min(1).max(10000).nullable().optional(), categories: z.array(z.string().trim().min(1).max(60)).max(40).optional(), strategyIds: z.array(z.number().int().positive()).max(100).optional() }).strict();
export interface DiscordRoute {
    id: number;
    targetId: number;
    kind: DiscordKind;
    enabled: boolean;
    delaySec: number;
    minUsd: number | null;
    minWallets: number | null;
    categories: string[];
    strategyIds: number[];
    createdAt: number;
}
export function listDiscordRoutes(db: DB): DiscordRoute[] {
    return (db.prepare("SELECT id,target_id AS targetId,kind,enabled,delay_sec AS delaySec,min_usd AS minUsd,min_wallets AS minWallets,categories_json,strategy_ids_json,created_at AS createdAt FROM discord_routes ORDER BY id").all() as (Omit<DiscordRoute, "enabled" | "categories" | "strategyIds"> & {
        enabled: number;
        categories_json: string;
        strategy_ids_json: string;
    })[]).map(({ enabled, categories_json, strategy_ids_json, ...r }) => ({ ...r, enabled: enabled === 1, categories: JSON.parse(categories_json), strategyIds: JSON.parse(strategy_ids_json) }));
}
function upsertDiscordRouteRaw(db: DB, input: z.infer<typeof DiscordRouteInput>, nowSec = Math.floor(Date.now() / 1000)): number {
    const p = DiscordRouteInput.parse(input);
    const target = listDiscordTargets(db).find(t => t.id === p.targetId);
    if (!target)
        throw new Error("Discord target not found");
    const old = p.id ? listDiscordRoutes(db).find(r => r.id === p.id) : listDiscordRoutes(db).find(r => r.targetId === p.targetId && r.kind === p.kind);
    if (p.id && (!old || old.targetId !== p.targetId || old.kind !== p.kind))
        throw new Error("Create a new route to change target or kind");
    const delay = p.delaySec ?? old?.delaySec ?? 0;
    if (target.audience === "public" && !DISCORD_DIGEST_KINDS.includes(p.kind) && p.kind !== "strategy_settle" && delay < discordPublicDelaySec())
        throw new Error(`Public signal delay must be at least ${discordPublicDelaySec()} seconds`);
    const args = [Number(p.enabled ?? old?.enabled ?? true), delay, p.minUsd === undefined ? old?.minUsd ?? null : p.minUsd, p.minWallets === undefined ? old?.minWallets ?? null : p.minWallets, JSON.stringify(p.categories ?? old?.categories ?? []), JSON.stringify(p.strategyIds ?? old?.strategyIds ?? [])];
    if (old) {
        db.prepare("UPDATE discord_routes SET enabled=?,delay_sec=?,min_usd=?,min_wallets=?,categories_json=?,strategy_ids_json=? WHERE id=?").run(...args, old.id);
        return old.id;
    }
    return Number(db.prepare("INSERT INTO discord_routes(enabled,delay_sec,min_usd,min_wallets,categories_json,strategy_ids_json,target_id,kind,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(...args, p.targetId, p.kind, nowSec).lastInsertRowid);
}
function deleteDiscordRouteRaw(db: DB, id: number): boolean {
    return db.transaction(() => {
        db.prepare("UPDATE discord_jobs SET status='cancelled',last_error='Route deleted' WHERE route_id=? AND status='pending'").run(id);
        return db.prepare("DELETE FROM discord_routes WHERE id=?").run(id).changes > 0;
    })();
}

// 路由和目标的写入包一层：「全站总览外发」开没开取决于 overview 路由，前后变了就记进开关改动记录
// （lib/overviewOutlets.ts，Y2）。
export function upsertDiscordRoute(db: DB, input: z.infer<typeof DiscordRouteInput>, nowSec = Math.floor(Date.now() / 1000)): number {
    return trackOverviewOutlets(db, () => upsertDiscordRouteRaw(db, input, nowSec));
}

export function deleteDiscordRoute(db: DB, id: number): boolean {
    return trackOverviewOutlets(db, () => deleteDiscordRouteRaw(db, id));
}

export function deleteDiscordTarget(db: DB, id: number): boolean {
    return trackOverviewOutlets(db, () => deleteDiscordTargetRaw(db, id));
}
