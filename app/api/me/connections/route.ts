import { z } from "zod";
import { openDb, type DB } from "../../../../lib/db";
import { readSessionCookie } from "../../../../lib/actor";
import { isPublicDeployment } from "../../../../lib/apiGuard";
import { DiscordOAuthError, discordOAuthCookie, getDiscordOAuthStatus, startDiscordOAuth } from "../../../../lib/discordOAuth";
import { emailStatus } from "../../../../lib/email";
import { sameOrigin } from "../../../../lib/sameOrigin";
import { getDiscordIdentity, getUserEmail, hasOtherLogin, IdentityError, unlinkDiscordIdentity, unlinkEmailIdentity } from "../../../../lib/userIdentities";
import { verifySession } from "../../../../lib/sessions";
import { getUser } from "../../../../lib/users";
import { consumeTelegramConnectionCode } from "../../../../lib/telegramConnections";
import { revokeDiscordMemberAccess } from "../../../../lib/discordRoles";
import { effectiveTierFor } from "../../../../lib/planEntitlements";
import { telegramBotLink } from "../../../../lib/telegramBotLinks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function currentUserId(req: Request, db: DB): number | null {
  return verifySession(db, readSessionCookie(req), Math.floor(Date.now() / 1000))?.id ?? null;
}
const Body = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("discord"), action: z.enum(["link", "disconnect"]) }),
  // 绑定邮箱走 /api/auth/email(要先发验证码),这里只管解绑。
  z.object({ provider: z.literal("email"), action: z.literal("disconnect") }),
  z.object({ provider: z.literal("telegram"), action: z.literal("link"), code: z.string().trim().min(1).max(128) }),
]);
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

function communityUrl(): string | null {
  try {
    const url = new URL(process.env.DISCORD_INVITE_URL ?? "");
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}

export async function GET(req: Request): Promise<Response> {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const userId = currentUserId(req, db);
    if (userId == null) return json({ error: "未登录" }, 401);
    const user = getUser(db, userId)!;
    const discord = getDiscordIdentity(db, userId);
    const email = getUserEmail(db, userId);
    const emailOn = emailStatus().configured;
    const roleSync = discord ? db.prepare("SELECT status, last_synced_at AS lastSyncedAt FROM discord_role_sync WHERE discord_user_id = ?").get(discord.providerUserId) as { status: string; lastSyncedAt: number | null } | undefined : undefined;
    return json({
      account: { id: user.id, plan: effectiveTierFor(user, Math.floor(Date.now() / 1000)), planUntil: user.planUntil },
      telegram: user.tgChatId ? { connected: true, providerUserId: user.tgChatId, username: user.tgUsername } : { connected: false },
      discord: discord ? { connected: true, ...discord, canDisconnect: hasOtherLogin(db, user, "discord", emailOn), roleSync: roleSync ?? { status: "pending", lastSyncedAt: null } } : { connected: false },
      email: { available: emailOn, address: email, canDisconnect: email != null && hasOtherLogin(db, user, "email", emailOn) },
      communityUrl: communityUrl(),
      telegramConnectUrl: telegramBotLink(process.env.TELEGRAM_BOT_USERNAME, "connect"),
      discordOAuth: getDiscordOAuthStatus(), loginUrl: "/api/auth/discord", linkUrl: "/api/auth/discord?mode=link",
    });
  } finally { db.close(); }
}

export async function POST(req: Request): Promise<Response> {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const userId = currentUserId(req, db);
    if (userId == null) return json({ error: "未登录" }, 401);
    if (!sameOrigin(req)) return json({ error: "invalid_origin" }, 403);
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "invalid_content_type" }, 415);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: "invalid_request" }, 400);
    if (currentUserId(req, db) !== userId) return json({ error: "session_changed" }, 401);
    if (parsed.data.provider === "telegram") {
      const result = consumeTelegramConnectionCode(db, userId, parsed.data.code);
      if (result.ok) return json({ ok: true, telegram: { connected: true, ...result.identity } });
      if (result.reason === "rate_limited") {
        return json({ error: "telegram_link_rate_limited", retryAfterSec: result.retryAfterSec }, 429,
          { "retry-after": String(result.retryAfterSec) });
      }
      if (result.reason === "identity_conflict") return json({ error: "identity_conflict" }, 409);
      if (result.reason === "not_authenticated") return json({ error: "未登录" }, 401);
      return json({ error: "telegram_code_invalid" }, 400);
    }
    if (parsed.data.provider === "email") {
      unlinkEmailIdentity(db, userId);
      return json({ ok: true });
    }
    if (parsed.data.action === "link") {
      const started = startDiscordOAuth(db, { mode: "link", sessionToken: readSessionCookie(req) });
      return json({ authorizationUrl: started.authorizationUrl }, 200, { "set-cookie": discordOAuthCookie(started.cookieBinding, isPublicDeployment()) });
    }
    const user = getUser(db, userId)!;
    const emailOn = emailStatus().configured;
    if (!hasOtherLogin(db, user, "discord", emailOn)) return json({ error: "last_login_identity" }, 409);
    const identity = getDiscordIdentity(db, userId);
    if (!identity) return json({ ok: true });
    // Durable suppression is written before Discord calls; errors leave the link recoverable.
    await revokeDiscordMemberAccess(db, identity.providerUserId);
    if (currentUserId(req, db) !== userId) return json({ error: "session_changed" }, 401);
    unlinkDiscordIdentity(db, userId, identity.providerUserId, emailOn);
    return json({ ok: true });
  } catch (error) {
    if (error instanceof IdentityError && error.code === "last_login_identity") return json({ error: error.code }, 409);
    if (error instanceof DiscordOAuthError) return json({ error: error.code }, error.code === "not_configured" ? 503 : 400);
    return json({ error: "connection_update_failed" }, 503);
  } finally { db.close(); }
}
