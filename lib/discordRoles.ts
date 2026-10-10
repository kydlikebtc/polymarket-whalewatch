import type { DB } from "./db";
import { getDiscordIdentity, getUserByDiscordId } from "./userIdentities";
import { listUsers } from "./users";
import { effectiveTierFor } from "./planEntitlements";
import { DiscordSnowflake, discordCredentials, getDiscordSettings } from "./discordConfig";
import { DiscordApiError, discordRequest, safeDiscordError, type DiscordClientDeps } from "./discordClient";
export interface DiscordRole {
    id: string;
    permissions: string;
    managed?: boolean;
    position?: number;
    name?: string;
}
type Ledger = {
    discord_user_id: string;
    guild_id: string;
    desired_tier: string;
    next_attempt_at: number;
    revoked: number;
    member_role_id: string | null;
    dev_role_id: string | null;
};
function ensure(db: DB, id: string, guildId: string) { db.prepare("INSERT OR IGNORE INTO discord_role_sync(discord_user_id,guild_id) VALUES(?,?)").run(id, guildId); }
function tier(db: DB, id: string, now: number): string {
    const row = db.prepare("SELECT revoked FROM discord_role_sync WHERE discord_user_id=?").get(id) as {
        revoked: number;
    } | undefined;
    const user = getUserByDiscordId(db, id);
    return !row?.revoked && user?.status === "active" ? effectiveTierFor(user, now) : "free";
}
/** Grant roles have no guild-level powers; private channel access comes only from overwrites. */
export function assertSafeMembershipRoles(roles: DiscordRole[], ids: string[], guildId: string): void {
    for (const id of ids.filter(Boolean)) {
        const role = roles.find(r => r.id === id);
        if (!role || role.managed || id === guildId || role.permissions !== "0")
            throw new Error("Membership roles must exist, be unmanaged and have zero guild permissions");
    }
}
function acquire(db: DB, id: string, now: number): boolean {
    return db.prepare("UPDATE discord_role_sync SET lock_until=? WHERE discord_user_id=? AND lock_until<=?").run(now + 120, id, now).changes === 1;
}
function unlock(db: DB, id: string) { db.prepare("UPDATE discord_role_sync SET lock_until=0 WHERE discord_user_id=?").run(id); }
async function removeRole(guildId: string, id: string, role: string, deps: DiscordClientDeps) {
    if (!role)
        return;
    try {
        await discordRequest(`/guilds/${guildId}/members/${id}/roles/${role}`, "DELETE", undefined, deps);
    }
    catch (e) {
        if (!(e instanceof DiscordApiError && e.status === 404))
            throw e;
    }
}
/** Called only for a newly created link, not for an ordinary OAuth login/refresh. */
export function resetDiscordMemberAccess(db: DB, discordId: string): void {
    DiscordSnowflake.parse(discordId);
    ensure(db, discordId, discordCredentials().guildId);
    db.prepare("UPDATE discord_role_sync SET revoked=0,next_attempt_at=0,status='pending' WHERE discord_user_id=?").run(discordId);
}
/** Fail-closed unlink compensation. Suppression persists on error and survives process restarts. */
export async function revokeDiscordMemberAccess(db: DB, discordId: string, deps: DiscordClientDeps = {}): Promise<void> {
    DiscordSnowflake.parse(discordId);
    const c = discordCredentials(), settings = getDiscordSettings(db);
    ensure(db, discordId, c.guildId);
    db.prepare("UPDATE discord_role_sync SET revoked=1,next_attempt_at=0,status='pending' WHERE discord_user_id=?").run(discordId);
    const now = Math.floor(Date.now() / 1000);
    if (!c.guildId || !(deps.botToken ?? c.botToken) || !settings.memberRoleId)
        throw new Error("Discord role removal unavailable; configure Discord and retry disconnect");
    if (!acquire(db, discordId, now))
        throw new Error("Discord role update is in progress; retry disconnect shortly");
    try {
        const old = db.prepare("SELECT * FROM discord_role_sync WHERE discord_user_id=?").get(discordId) as Ledger;
        const guilds = new Set([old.guild_id, c.guildId].filter(Boolean));
        const roles = new Set([settings.memberRoleId, settings.devRoleId, old.member_role_id, old.dev_role_id].filter((v): v is string => Boolean(v)));
        for (const guild of guilds)
            for (const role of roles)
                await removeRole(guild, discordId, role, deps);
        db.prepare("UPDATE discord_role_sync SET desired_tier='free',status='synced',last_synced_at=?,last_error=NULL WHERE discord_user_id=?").run(now, discordId);
    }
    catch {
        db.prepare("UPDATE discord_role_sync SET status='failed',last_error='Discord role removal failed' WHERE discord_user_id=?").run(discordId);
        throw new Error("Discord role removal failed; retry disconnect after checking permissions");
    }
    finally {
        unlock(db, discordId);
    }
}
export const revokeDiscordMemberRoles = revokeDiscordMemberAccess;
export async function syncDiscordRoles(db: DB, deps: DiscordClientDeps & {
    nowSec?: number;
    clock?: () => number;
    force?: boolean;
} = {}): Promise<number> {
    const time = deps.clock ?? (() => deps.nowSec ?? Math.floor(Date.now() / 1000));
    const c = discordCredentials(), settings = getDiscordSettings(db);
    if (!c.guildId || !(deps.botToken ?? c.botToken) || !settings.memberRoleId)
        return 0;
    for (const user of listUsers(db)) {
        const identity = getDiscordIdentity(db, user.id);
        if (identity)
            ensure(db, identity.providerUserId, c.guildId);
    }
    const rows = db.prepare("SELECT * FROM discord_role_sync ORDER BY next_attempt_at,discord_user_id").all() as Ledger[];
    let count = 0, attempted = 0;
    let roleCatalog: DiscordRole[] | null = null;
    const started = Date.now();
    for (const row of rows) {
        const now = time();
        const cooldown = db.prepare("SELECT value FROM discord_state WHERE key='global_retry_at'").get() as {
            value: string;
        } | undefined;
        if (Number(cooldown?.value ?? 0) > now)
            break;
        const desired = tier(db, row.discord_user_id, now);
        if (!deps.force && desired === row.desired_tier && row.next_attempt_at > now && (row.member_role_id == null || row.member_role_id === settings.memberRoleId) && (row.dev_role_id == null || row.dev_role_id === settings.devRoleId) && row.guild_id === c.guildId)
            continue;
        if (attempted >= 25 || Date.now() - started > 20000)
            break;
        if (!acquire(db, row.discord_user_id, now))
            continue;
        attempted++;
        try {
            if (row.guild_id && row.guild_id !== c.guildId) {
                for (const role of [row.member_role_id, row.dev_role_id])
                    if (role)
                        await removeRole(row.guild_id, row.discord_user_id, role, deps);
            }
            const member = await discordRequest<{
                roles: string[];
            }>(`/guilds/${c.guildId}/members/${row.discord_user_id}`, "GET", undefined, deps);
            const actual = new Set(member.roles);
            const fresh = tier(db, row.discord_user_id, time());
            const expected = new Set<string>(fresh === "paid" ? [settings.memberRoleId] : fresh === "dev" ? [settings.memberRoleId, settings.devRoleId].filter(Boolean) : []);
            const managed = new Set([settings.memberRoleId, settings.devRoleId, row.member_role_id, row.dev_role_id].filter((v): v is string => Boolean(v)));
            for (const role of managed)
                if (actual.has(role) && !expected.has(role))
                    await removeRole(c.guildId, row.discord_user_id, role, deps);
            if (expected.size) {
                roleCatalog ??= await discordRequest<DiscordRole[]>(`/guilds/${c.guildId}/roles`, "GET", undefined, deps);
                assertSafeMembershipRoles(roleCatalog, [...expected], c.guildId);
                for (const role of expected) {
                    // An unlink/suspension can race any REST await. Re-read before and after granting.
                    const current = tier(db, row.discord_user_id, time());
                    const permitted = current === "dev" || (current === "paid" && role === settings.memberRoleId);
                    if (!permitted) {
                        if (actual.has(role))
                            await removeRole(c.guildId, row.discord_user_id, role, deps);
                        continue;
                    }
                    if (!actual.has(role))
                        await discordRequest(`/guilds/${c.guildId}/members/${row.discord_user_id}/roles/${role}`, "PUT", undefined, deps);
                    const after = tier(db, row.discord_user_id, time());
                    if (!(after === "dev" || (after === "paid" && role === settings.memberRoleId)))
                        await removeRole(c.guildId, row.discord_user_id, role, deps);
                }
            }
            const completedAt = time();
            db.prepare("UPDATE discord_role_sync SET guild_id=?,desired_tier=?,status='synced',last_synced_at=?,last_error=NULL,next_attempt_at=?,member_role_id=?,dev_role_id=? WHERE discord_user_id=?").run(c.guildId, tier(db, row.discord_user_id, completedAt), completedAt, completedAt + settings.roleSyncIntervalSec, settings.memberRoleId, settings.devRoleId, row.discord_user_id);
            count++;
        }
        catch (e) {
            const absent = e instanceof DiscordApiError && e.status === 404;
            const retry = e instanceof DiscordApiError && e.status === 429 ? e.retryAfterSec : settings.roleSyncIntervalSec;
            db.prepare("UPDATE discord_role_sync SET desired_tier=?,status=?,last_error=?,next_attempt_at=? WHERE discord_user_id=?").run(tier(db, row.discord_user_id, time()), absent ? "not_in_guild" : "failed", absent ? "Member not in configured guild" : safeDiscordError(e), time() + retry, row.discord_user_id);
            if (e instanceof DiscordApiError && e.global) {
                db.prepare("INSERT INTO discord_state(key,value) VALUES('global_retry_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(time() + retry));
                break;
            }
        }
        finally {
            unlock(db, row.discord_user_id);
        }
    }
    return count;
}
