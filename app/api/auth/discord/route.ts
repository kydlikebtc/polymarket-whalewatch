import { openDb } from "../../../../lib/db";
import { readSessionCookie } from "../../../../lib/actor";
import { isPublicDeployment } from "../../../../lib/apiGuard";
import { DiscordOAuthError, discordOAuthCookie, startDiscordOAuth } from "../../../../lib/discordOAuth";
import { verifySession } from "../../../../lib/sessions";
import { redirectLocal } from "../../../../lib/httpRedirect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const mode = new URL(req.url).searchParams.get("mode") ?? "login";
  if (mode !== "login" && mode !== "link") return Response.json({ error: "invalid_mode" }, { status: 400 });
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const started = startDiscordOAuth(db, { mode, sessionToken: readSessionCookie(req) });
    return new Response(null, { status: 302, headers: {
      location: started.authorizationUrl,
      "set-cookie": discordOAuthCookie(started.cookieBinding, isPublicDeployment()),
      "cache-control": "no-store", "referrer-policy": "no-referrer",
    } });
  } catch (error) {
    const code = error instanceof DiscordOAuthError ? error.code : "oauth_unavailable";
    if ((req.headers.get("accept") ?? "").includes("text/html")) {
      const signedIn = verifySession(db, readSessionCookie(req), Math.floor(Date.now() / 1000));
      const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
      if (signedIn) return redirectLocal("/me", { tab: "connections", ...(code === "already_logged_in" ? {} : { connection_error: code }) }, headers);
      return redirectLocal("/login", { e: code }, headers);
    }
    const status = code === "not_configured" ? 503 : code === "login_required" ? 401 : code === "already_logged_in" ? 409 : 400;
    return Response.json({ error: code }, { status, headers: { "cache-control": "no-store" } });
  } finally { db.close(); }
}
