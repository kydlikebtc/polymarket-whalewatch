import { openDb } from "../../../../../lib/db";
import { readSessionCookie } from "../../../../../lib/actor";
import { isPublicDeployment } from "../../../../../lib/apiGuard";
import { DiscordOAuthError, completeDiscordOAuth, discordOAuthCookie, readDiscordOAuthCookie } from "../../../../../lib/discordOAuth";
import { IdentityError, getDiscordIdentity } from "../../../../../lib/userIdentities";
import { issueSession, SESSION_COOKIE, SESSION_TTL_SEC, verifySession } from "../../../../../lib/sessions";
import { resetDiscordMemberAccess } from "../../../../../lib/discordRoles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  const headers = new Headers({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
  headers.append("set-cookie", discordOAuthCookie("", isPublicDeployment()));
  try {
    const query = new URL(req.url).searchParams;
    const result = await completeDiscordOAuth(db, {
      state: query.get("state") ?? "", cookieBinding: readDiscordOAuthCookie(req),
      sessionToken: readSessionCookie(req), code: query.get("code") ?? "", error: query.get("error"),
    });
    if (result.newDiscordLink) {
      const identity = getDiscordIdentity(db, result.user.id);
      if (identity) resetDiscordMemberAccess(db, identity.providerUserId);
    }
    if (result.mode === "login") {
      const token = issueSession(db, result.user.id, Math.floor(Date.now() / 1000));
      headers.append("set-cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SEC}${isPublicDeployment() ? "; Secure" : ""}`);
      headers.set("location", "/me");
    } else headers.set("location", "/me?tab=connections&connection=discord_linked");
  } catch (error) {
    const code = error instanceof DiscordOAuthError || error instanceof IdentityError ? error.code : "oauth_unavailable";
    const signedIn = verifySession(db, readSessionCookie(req), Math.floor(Date.now() / 1000));
    headers.set("location", signedIn
      ? `/me?tab=connections&connection_error=${encodeURIComponent(code)}`
      : `/login?e=${encodeURIComponent(code)}`);
  } finally { db.close(); }
  return new Response(null, { status: 302, headers });
}
