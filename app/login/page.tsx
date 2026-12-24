import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import LoginView from "./LoginView";
import { getDiscordOAuthStatus } from "../../lib/discordOAuth";
import { emailStatus } from "../../lib/email";
import { openDb } from "../../lib/db";
import { SESSION_COOKIE, verifySession } from "../../lib/sessions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// canonical 要自己写:不写就沿用根布局的「/」,等于一边说「别收录」一边说「我是首页的副本」。
export const metadata = { title: "登录 / Sign in", alternates: { canonical: "/login" }, robots: { index: false, follow: false } };

export default async function LoginPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) {
    const db = openDb(process.env.DASH_DB || "data.sqlite");
    let signedIn = false;
    try { signedIn = Boolean(verifySession(db, token, Math.floor(Date.now() / 1000))); }
    finally { db.close(); }
    if (signedIn) redirect("/me");
  }
  // Runtime env is required: Docker injects these after the client bundle is built.
  return <LoginView botUsername={process.env.TELEGRAM_BOT_USERNAME?.trim() ?? ""} discordConfigured={getDiscordOAuthStatus().configured} emailConfigured={emailStatus().configured} />;
}
