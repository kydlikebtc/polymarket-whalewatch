import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../lib/db";
import { initializeIdentitySchema } from "../../../../lib/identitySchema";
import { issueSession } from "../../../../lib/sessions";
import { upsertUserByTgChat } from "../../../../lib/users";
import { getDiscordIdentity, linkDiscordIdentity, loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { setDiscordSettings } from "../../../../lib/discordConfig";
import { GET } from "./route";
import { GET as callback } from "./callback/route";
import { GET as connections, POST as connect } from "../../me/connections/route";

const dir = mkdtempSync(join(tmpdir(), "ww-discord-routes-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_READONLY", "1");
  vi.stubEnv("ADMIN_TOKEN", "");
  vi.stubEnv("PUBLIC_URL", "https://ww.example");
  vi.stubEnv("DISCORD_APPLICATION_ID", "123456789012345678");
  vi.stubEnv("DISCORD_CLIENT_SECRET", "route-secret");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function seed() {
  const db = openDb(process.env.DASH_DB!);
  initializeIdentitySchema(db);
  const user = upsertUserByTgChat(db, { chatId: "123", username: "alice" }, NOW);
  const token = issueSession(db, user.id, NOW);
  db.close();
  return { userId: user.id, cookie: `ww_session=${token}` };
}
function fakeDiscord() {
  vi.stubGlobal("fetch", async (input: unknown) => {
    if (String(input).endsWith("/oauth2/token")) return Response.json({ access_token: "secret", token_type: "Bearer", expires_in: 600, scope: "identify" });
    return Response.json({ id: "923456789012345678", username: "discord-alice", global_name: null });
  });
}
function stateCookie(response: Response) { return response.headers.get("set-cookie")!.split(";")[0]; }

describe("Discord auth and connections routes", () => {
  it("reports a disabled OAuth provider without exposing client secrets", async () => {
    const {cookie} = seed();
    vi.stubEnv("DISCORD_CLIENT_SECRET", "");
    const response = await connections(new Request("https://ww.example/api/me/connections", {headers:{cookie}}));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.discordOAuth).toEqual({configured:false,missing:["DISCORD_CLIENT_SECRET"]});
    expect(body.telegram).toEqual({connected:true,providerUserId:"123",username:"alice"});
    expect(body.discord).toEqual({connected:false});
    expect(body.communityUrl).toBeNull();
    expect(JSON.stringify(body)).not.toContain("route-secret");
    const start = await GET(new Request("https://ww.example/api/auth/discord"));
    expect(start.status).toBe(503);
  });

  it("self connection APIs reject anonymous requests and derive owner only from session", async () => {
    expect((await connections(new Request("https://ww.example/api/me/connections"))).status).toBe(401);
    expect((await connect(new Request("https://ww.example/api/me/connections", {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({provider:"discord",action:"link",userId:777})}))).status).toBe(401);
    const {cookie} = seed();
    const result = await connect(new Request("https://ww.example/api/me/connections", {method:"POST",headers:{cookie,"content-type":"application/json",origin:"https://ww.example"},body:JSON.stringify({provider:"discord",action:"link",userId:777})}));
    expect(result.status).toBe(200);
    expect(new URL((await result.json()).authorizationUrl).hostname).toBe("discord.com");
    const db = openDb(process.env.DASH_DB!);
    expect(db.prepare("SELECT user_id FROM discord_oauth_states").get()).toEqual({user_id:1});
    db.close();
  });

  it("shows the community invite only for an HTTPS URL without credentials", async () => {
    const {cookie} = seed();
    vi.stubEnv("DISCORD_INVITE_URL", "https://discord.gg/whalewatch");
    const req = new Request("https://ww.example/api/me/connections", {headers:{cookie}});
    expect((await (await connections(req)).json()).communityUrl).toBe("https://discord.gg/whalewatch");
    vi.stubEnv("DISCORD_INVITE_URL", "https://secret@example.test/invite");
    expect((await (await connections(req)).json()).communityUrl).toBeNull();
  });

  it("uses the real browser session even in local admin mode and never treats an admin token as a user", async () => {
    const {cookie} = seed();
    vi.stubEnv("PUBLIC_READONLY", "false");
    const result = await connections(new Request("http://localhost/api/me/connections", {headers:{cookie}}));
    expect(result.status).toBe(200);
    expect((await result.json()).telegram.providerUserId).toBe("123");
    const admin = await connections(new Request("http://localhost/api/me/connections", {headers:{"x-admin-token":"operator"}}));
    expect(admin.status).toBe(401);
  });

  it("rejects cross-origin connection mutations", async () => {
    const {cookie} = seed();
    const response = await connect(new Request("https://ww.example/api/me/connections", {method:"POST",headers:{cookie,"content-type":"application/json",origin:"https://evil.example"},body:JSON.stringify({provider:"discord",action:"link"})}));
    expect(response.status).toBe(403);
  });

  it("login issues a secure state cookie, rejects a copied callback, then logs in once", async () => {
    fakeDiscord();
    const start = await GET(new Request("https://ww.example/api/auth/discord"));
    expect(start.status).toBe(302);
    const cookieHeader = start.headers.get("set-cookie")!;
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Lax");
    expect(cookieHeader).toContain("Secure");
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const url = `https://ww.example/api/auth/discord/callback?state=${state}&code=valid`;
    const rejected = await callback(new Request(url));
    expect(rejected.headers.get("location")).toContain("invalid_state");
    const success = await callback(new Request(url, {headers:{cookie:stateCookie(start)}}));
    expect(success.headers.get("location")).toBe("/me");
    expect(success.headers.get("set-cookie")).toContain("ww_session=");
    expect(success.headers.get("set-cookie")).toContain("Max-Age=0");
    const replay = await callback(new Request(url, {headers:{cookie:stateCookie(start)}}));
    expect(replay.headers.get("location")).toContain("invalid_state");
  });

  it("link callback preserves the website session and connects that exact user's account", async () => {
    fakeDiscord();
    const {userId,cookie} = seed();
    const start = await GET(new Request("https://ww.example/api/auth/discord?mode=link", {headers:{cookie}}));
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const result = await callback(new Request(`https://ww.example/api/auth/discord/callback?state=${state}&code=valid`, {headers:{cookie:`${cookie}; ${stateCookie(start)}`}}));
    expect(result.headers.get("location")).toBe("/me?tab=connections&connection=discord_linked");
    expect(result.headers.get("set-cookie")).not.toContain("ww_session=");
    const db = openDb(process.env.DASH_DB!);
    expect(getDiscordIdentity(db,userId)?.providerUserId).toBe("923456789012345678");
    db.close();
  });

  it("returns a canceled binding to Connections without replacing the current session", async () => {
    const { userId, cookie } = seed();
    const start = await GET(new Request("https://ww.example/api/auth/discord?mode=link", { headers: { cookie } }));
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const response = await callback(new Request(`https://ww.example/api/auth/discord/callback?state=${state}&error=access_denied`, { headers: { cookie: `${cookie}; ${stateCookie(start)}` } }));
    expect(response.headers.get("location")).toBe("/me?tab=connections&connection_error=oauth_denied");
    expect(response.headers.get("set-cookie")).not.toContain("ww_session=");
    const db = openDb(process.env.DASH_DB!);
    expect(getDiscordIdentity(db, userId)).toBeNull();
    db.close();
  });

  it("keeps browser visitors on a usable page when OAuth is unavailable or they are already signed in", async () => {
    const { cookie } = seed();
    const signedIn = await GET(new Request("https://ww.example/api/auth/discord", { headers: { cookie, accept: "text/html" } }));
    expect(signedIn.status).toBe(302);
    expect(signedIn.headers.get("location")).toBe("/me?tab=connections");
    vi.stubEnv("DISCORD_CLIENT_SECRET", "");
    const unavailable = await GET(new Request("https://ww.example/api/auth/discord", { headers: { accept: "text/html" } }));
    expect(unavailable.status).toBe(302);
    expect(unavailable.headers.get("location")).toBe("/login?e=not_configured");
  });
});


describe("safe Discord disconnect", () => {
  function disconnect(cookie: string) {
    return connect(new Request("https://ww.example/api/me/connections", {method:"POST",headers:{cookie,origin:"https://ww.example","content-type":"application/json"},body:JSON.stringify({provider:"discord",action:"disconnect"})}));
  }
  it("refuses to remove the only remaining login identity", async () => {
    const db = openDb(process.env.DASH_DB!);
    const user = loginWithDiscordIdentity(db, { id: "923456789012345678", username: "alone" }, NOW);
    const token = issueSession(db, user.id, NOW);
    db.close();
    const response = await disconnect(`ww_session=${token}`);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({error:"last_login_identity"});
  });

  it("retains the link on role removal failure, then removes roles before successful detach", async () => {
    const {userId,cookie} = seed();
    vi.stubEnv("DISCORD_GUILD_ID", "123456789012345678");
    vi.stubEnv("DISCORD_BOT_TOKEN", "bot-secret");
    const db = openDb(process.env.DASH_DB!);
    linkDiscordIdentity(db, userId, { id: "923456789012345678", username: "alice" }, NOW);
    setDiscordSettings(db,{memberRoleId:"223456789012345678",devRoleId:"323456789012345678"});
    vi.stubGlobal("fetch", async () => Response.json({message:"secret-upstream-error"}, {status:403}));
    const failure = await disconnect(cookie);
    expect(failure.status).toBe(503);
    expect(JSON.stringify(await failure.json())).not.toContain("secret");
    expect(getDiscordIdentity(db,userId)?.providerUserId).toBe("923456789012345678");
    expect(db.prepare("SELECT revoked FROM discord_role_sync").get()).toEqual({revoked:1});
    const roles = new Set(["223456789012345678","323456789012345678"]);
    vi.stubGlobal("fetch", async (input:unknown, init:RequestInit) => {
      if(init.method!=="DELETE") throw new Error("unexpected request");
      expect(getDiscordIdentity(db,userId)).not.toBeNull();
      roles.delete(String(input).split("/").pop()!);
      return new Response(null,{status:204});
    });
    expect((await disconnect(cookie)).status).toBe(200);
    expect(roles.size).toBe(0);
    expect(getDiscordIdentity(db,userId)).toBeNull();
    expect(db.prepare("SELECT revoked FROM discord_role_sync").get()).toEqual({revoked:1});
    db.close();
  });

  it("ordinary Discord login preserves durable role suppression", async () => {
    const db = openDb(process.env.DASH_DB!);
    const user = loginWithDiscordIdentity(db, {id:"923456789012345678",username:"alice"},NOW);
    db.prepare("INSERT INTO discord_role_sync(discord_user_id,guild_id,revoked) VALUES(?, ?, 1)").run("923456789012345678","123456789012345678");
    fakeDiscord();
    const start = await GET(new Request("https://ww.example/api/auth/discord"));
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const result = await callback(new Request(`https://ww.example/api/auth/discord/callback?state=${state}&code=valid`,{headers:{cookie:stateCookie(start)}}));
    expect(result.headers.get("location")).toBe("/me");
    expect(getDiscordIdentity(db,user.id)?.providerUserId).toBe("923456789012345678");
    expect(db.prepare("SELECT revoked FROM discord_role_sync").get()).toEqual({revoked:1});
    db.close();
  });
});
