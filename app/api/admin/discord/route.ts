import { z } from "zod";
import { openDb } from "../../../../lib/db";
import { requireAdmin } from "../../../../lib/actor";
import { guardExpensive } from "../../../../lib/apiGuard";
import { DISCORD_KINDS, DiscordRouteInput, DiscordSettingsPatch, DiscordTargetInput, deleteDiscordRoute, deleteDiscordTarget, discordStatus, getDiscordSettings, listDiscordRoutes, listDiscordTargets, setDiscordSettings, upsertDiscordRoute, upsertDiscordTarget } from "../../../../lib/discordConfig";
import { assertDiscordTargetAccess, checkDiscordGuild, setupDiscordGuild, listDiscordGuildChannels, validateDiscordTarget, DISCORD_COMMANDS } from "../../../../lib/discordSetup";
import { evaluateHealth } from "../../../../lib/health";
import { getEngineStart, getHeartbeats } from "../../../../lib/heartbeat";
import { DISCORD_SERVICES } from "../../../../lib/discordServices";
import { safeDiscordError, sendDiscordMessage } from "../../../../lib/discordClient";
import { syncDiscordRoles } from "../../../../lib/discordRoles";
import { retryDiscordJob } from "../../../../lib/discordDelivery";
import { shadowSql } from "../../../../lib/shadowStrategy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Id = z.number().int().positive();
const Body = z.discriminatedUnion("action", [
    DiscordSettingsPatch.extend({ action: z.literal("settings") }),
    DiscordTargetInput.extend({ action: z.literal("upsert-target") }),
    z.object({ action: z.literal("delete-target"), id: Id }).strict(),
    DiscordRouteInput.extend({ action: z.literal("upsert-route") }),
    z.object({ action: z.literal("delete-route"), id: Id }).strict(),
    z.object({ action: z.literal("setup"), apply: z.boolean().default(false) }).strict(),
    z.object({ action: z.literal("check") }).strict(),
    z.object({ action: z.literal("channels") }).strict(),
    z.object({ action: z.literal("test"), targetId: Id }).strict(),
    z.object({ action: z.literal("sync") }).strict(),
    z.object({ action: z.literal("retry"), jobId: Id }).strict(),
]);
export async function GET(req: Request) {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
        if (!requireAdmin(req, db))
            return Response.json({ error: "admin required" }, { status: 403 });
        return Response.json({ status: discordStatus(db), settings: getDiscordSettings(db), targets: listDiscordTargets(db), routes: listDiscordRoutes(db), strategies: db.prepare(`SELECT id,name,push_enabled AS pushEnabled FROM follow_strategies st WHERE ${shadowSql("st")} = 0 ORDER BY id`).all(), deliverySummary: db.prepare("SELECT status,COUNT(*) AS count FROM discord_jobs GROUP BY status").all(), engineHealth: evaluateHealth(getHeartbeats(db), Math.floor(Date.now()/1000), getEngineStart(db)), deliveries: db.prepare("SELECT id,kind,target_id AS targetId,event_key AS eventKey,json_extract(event_json,'$.title') AS title,message_id AS messageId,status,attempts,due_at AS dueAt,last_error AS lastError,created_at AS createdAt,delivered_at AS deliveredAt FROM discord_jobs ORDER BY id DESC LIMIT 100").all(), roleSync: db.prepare("SELECT discord_user_id AS discordUserId,desired_tier AS desiredTier,status,last_synced_at AS lastSyncedAt,last_error AS lastError FROM discord_role_sync ORDER BY next_attempt_at LIMIT 100").all(), kinds: DISCORD_KINDS, commands: DISCORD_COMMANDS, services: DISCORD_SERVICES, queries: db.prepare("SELECT command,status,COUNT(*) AS count FROM discord_queries GROUP BY command,status").all() });
    }
    finally {
        db.close();
    }
}
export async function POST(req: Request) {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
        if (!requireAdmin(req, db))
            return Response.json({ error: "admin required" }, { status: 403 });
        const limited = guardExpensive(req, "admin-discord", { perIp: 15, global: 30 }, {});
        if (limited)
            return limited;
        let body: z.infer<typeof Body>;
        try {
            body = Body.parse(await req.json());
        }
        catch {
            return Response.json({ error: "Invalid Discord action" }, { status: 400 });
        }
        const { action, ...input } = body;
        if (body.action === "channels")
            return Response.json({ ok: true, ...await listDiscordGuildChannels(db) });
        if (body.action === "settings") {
            if (body.enabled && !discordStatus(db).pushConfigured) throw new Error("请先完成 Bot 推送所需的环境配置");
            return Response.json({ ok: true, settings: setDiscordSettings(db, DiscordSettingsPatch.parse(input)) });
        }
        if (body.action === "upsert-target") {
            // Pausing must work even if Discord is unavailable; it never broadens access.
            if (!(body.id && body.paused === true)) await validateDiscordTarget(db, body);
            return Response.json({ ok: true, id: upsertDiscordTarget(db, DiscordTargetInput.parse(input)) });
        }
        if (action === "upsert-route")
            return Response.json({ ok: true, id: upsertDiscordRoute(db, DiscordRouteInput.parse(input)) });
        if (body.action === "delete-target")
            return Response.json({ ok: deleteDiscordTarget(db, body.id) });
        if (body.action === "delete-route")
            return Response.json({ ok: deleteDiscordRoute(db, body.id) });
        if (body.action === "setup")
            return Response.json({ ok: true, ...await setupDiscordGuild(db, { apply: body.apply }) });
        if (body.action === "check")
            return Response.json({ ok: true, ...await checkDiscordGuild(db) });
        if (body.action === "sync")
            return Response.json({ ok: true, synced: await syncDiscordRoles(db, { force: true }) });
        if (body.action === "retry")
            return Response.json({ ok: retryDiscordJob(db, body.jobId) });
        if (body.action === "test") {
            const target = listDiscordTargets(db).find(t => t.id === body.targetId);
            if (!target)
                return Response.json({ error: "Target not found" }, { status: 404 });
            await assertDiscordTargetAccess(db, target);
            await sendDiscordMessage(target.channelId, "WhaleWatch 连通性测试：来自管理后台的显式测试操作。仅用于确认当前频道可投递。");
            return Response.json({ ok: true });
        }
        return Response.json({ error: "Unknown action" }, { status: 400 });
    }
    catch (e) {
        return Response.json({ error: safeDiscordError(e) }, { status: 400 });
    }
    finally {
        db.close();
    }
}
