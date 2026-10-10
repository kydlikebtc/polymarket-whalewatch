import { createHash, randomBytes } from "crypto";
import type { DB } from "./db";
import { verifySession } from "./sessions";
import { getUser } from "./users";
import { getDiscordIdentity, getUserByDiscordId, linkDiscordIdentity, loginWithDiscordIdentity, type DiscordIdentityInput } from "./userIdentities";

export const DISCORD_OAUTH_COOKIE = "ww_discord_oauth";
export const DISCORD_OAUTH_TTL_SEC = 600;
type Env = Record<string, string | undefined>;
type Mode = "login" | "link";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export class DiscordOAuthError extends Error {
  constructor(readonly code: "not_configured" | "invalid_state" | "already_logged_in" | "login_required" | "oauth_denied" | "oauth_exchange_failed") {
    super(code);
    this.name = "DiscordOAuthError";
  }
}

function callbackUrl(env: Env): string | null {
  try {
    const url = new URL(env.PUBLIC_URL ?? "");
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return null;
    return new URL("/api/auth/discord/callback", url.origin).toString();
  } catch { return null; }
}

export function getDiscordOAuthStatus(env: Env = process.env): { configured: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!/^\d{17,20}$/.test(env.DISCORD_APPLICATION_ID?.trim() ?? "")) missing.push("DISCORD_APPLICATION_ID");
  if (!env.DISCORD_CLIENT_SECRET?.trim()) missing.push("DISCORD_CLIENT_SECRET");
  if (!callbackUrl(env)) missing.push("PUBLIC_URL");
  return { configured: missing.length === 0, missing };
}

function config(env: Env) {
  if (!getDiscordOAuthStatus(env).configured) throw new DiscordOAuthError("not_configured");
  return { applicationId: env.DISCORD_APPLICATION_ID!.trim(), secret: env.DISCORD_CLIENT_SECRET!.trim(), redirectUri: callbackUrl(env)! };
}

export function startDiscordOAuth(db: DB, input: { mode: Mode; sessionToken: string }, env: Env = process.env, nowSec = Math.floor(Date.now() / 1000)) {
  const cfg = config(env);
  const user = verifySession(db, input.sessionToken, nowSec);
  if (input.mode === "link" && !user) throw new DiscordOAuthError("login_required");
  if (input.mode === "login" && user) throw new DiscordOAuthError("already_logged_in");
  const state = randomBytes(32).toString("base64url");
  const cookieBinding = randomBytes(32).toString("base64url");
  db.transaction(() => {
    db.prepare("DELETE FROM discord_oauth_states WHERE expires_at <= ?").run(nowSec);
    db.prepare(`INSERT INTO discord_oauth_states (state_hash, browser_hash, mode, user_id, session_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(hash(state), hash(cookieBinding), input.mode, input.mode === "link" ? user!.id : null, input.mode === "link" ? hash(input.sessionToken) : null, nowSec, nowSec + DISCORD_OAUTH_TTL_SEC);
  })();
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({ client_id: cfg.applicationId, response_type: "code", redirect_uri: cfg.redirectUri, scope: "identify", state, prompt: "consent" }).toString();
  return { authorizationUrl: url.toString(), state, cookieBinding };
}

export async function completeDiscordOAuth(db: DB, input: { state: string; cookieBinding: string; sessionToken: string; code: string; error?: string | null }, env: Env = process.env, deps: { nowSec?: number; fetchFn?: typeof fetch } = {}) {
  const cfg = config(env);
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.state) || !/^[A-Za-z0-9_-]{43}$/.test(input.cookieBinding)) throw new DiscordOAuthError("invalid_state");
  const state = db.transaction(() => {
    const row = db.prepare("SELECT mode, user_id, session_hash FROM discord_oauth_states WHERE state_hash = ? AND browser_hash = ? AND consumed_at IS NULL AND expires_at > ?").get(hash(input.state), hash(input.cookieBinding), nowSec) as { mode: Mode; user_id: number | null; session_hash: string | null } | undefined;
    if (!row) throw new DiscordOAuthError("invalid_state");
    const current = verifySession(db, input.sessionToken, nowSec);
    if (row.mode === "link" ? (!current || current.id !== row.user_id || hash(input.sessionToken) !== row.session_hash) : current != null) throw new DiscordOAuthError("invalid_state");
    const updated = db.prepare("UPDATE discord_oauth_states SET consumed_at = ? WHERE state_hash = ? AND consumed_at IS NULL").run(nowSec, hash(input.state));
    if (updated.changes !== 1) throw new DiscordOAuthError("invalid_state");
    return row;
  })();
  if (input.error || !input.code || input.code.length > 2048) throw new DiscordOAuthError("oauth_denied");
  const fetchFn = deps.fetchFn ?? fetch;
  let identity: DiscordIdentityInput;
  try {
    const tokenResponse = await fetchFn("https://discord.com/api/oauth2/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cfg.applicationId, client_secret: cfg.secret, grant_type: "authorization_code", code: input.code, redirect_uri: cfg.redirectUri }).toString(),
    });
    if (!tokenResponse.ok) throw new Error("token_rejected");
    const token = await tokenResponse.json() as { access_token?: unknown; token_type?: unknown; scope?: unknown };
    if (typeof token.access_token !== "string" || !token.access_token || token.token_type !== "Bearer" || typeof token.scope !== "string" || !token.scope.split(" ").includes("identify")) throw new Error("token_invalid");
    const profileResponse = await fetchFn("https://discord.com/api/v10/users/@me", { headers: { authorization: `Bearer ${token.access_token}` }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!profileResponse.ok) throw new Error("profile_rejected");
    const profile = await profileResponse.json() as { id?: unknown; username?: unknown };
    if (typeof profile.id !== "string" || !/^\d{17,20}$/.test(profile.id) || typeof profile.username !== "string" || profile.username.length > 100) throw new Error("profile_invalid");
    identity = { id: profile.id, username: profile.username };
  } catch {
    // Never log or return raw responses, tokens, request forms or client secrets.
    throw new DiscordOAuthError("oauth_exchange_failed");
  }
  if (state.mode === "link") {
    // Recheck after external awaits: logout/revocation/suspension can happen meanwhile.
    const user = verifySession(db, input.sessionToken, deps.nowSec ?? Math.floor(Date.now() / 1000));
    if (!user || user.id !== state.user_id) throw new DiscordOAuthError("invalid_state");
    const newDiscordLink = getDiscordIdentity(db, user.id) == null;
    linkDiscordIdentity(db, user.id, identity, nowSec);
    return { mode: state.mode, user: getUser(db, user.id)!, newDiscordLink };
  }
  const newDiscordLink = getUserByDiscordId(db, identity.id) == null;
  return { mode: state.mode, user: loginWithDiscordIdentity(db, identity, nowSec), newDiscordLink };
}

export function discordOAuthCookie(value: string, secure: boolean): string {
  return `${DISCORD_OAUTH_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth/discord; Max-Age=${value ? DISCORD_OAUTH_TTL_SEC : 0}${secure ? "; Secure" : ""}`;
}

export function readDiscordOAuthCookie(req: Request): string {
  const entries = (req.headers.get("cookie") ?? "").split(";").map((part) => part.trim().split("="));
  const values = entries.filter(([name]) => name === DISCORD_OAUTH_COOKIE);
  return values.length === 1 ? values[0].slice(1).join("=") : "";
}
