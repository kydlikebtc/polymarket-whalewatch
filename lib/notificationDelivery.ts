import type { DB } from "./db";
import { listDiscordEvents } from "./discordEvents";
import { discordCredentials, getDiscordSettings } from "./discordConfig";
import { sendDiscordDirectMessage } from "./discordClient";
import { enqueueNotifications, drainNotificationJobs, type NotificationEvent } from "./notifications";
import { listPersonalEvents } from "./personalEvents";
import { getHeartbeats, getEngineStart } from "./heartbeat";
import { evaluateHealth } from "./health";

/** Telegram sends once; ambiguous transport failures go to operator review instead of blind retries. */
async function sendTelegramNotification(chatId: string, event: NotificationEvent, fetchFn: typeof fetch) {
  let r: Response;
  try {
    r = await fetchFn(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text: event.content.slice(0, 4000), disable_web_page_preview: true }), redirect: "error", signal: AbortSignal.timeout(8000) });
  } catch { throw Object.assign(new Error("Telegram delivery outcome unknown"), { uncertain: true }); }
  let body: { ok?: boolean; error_code?: number; parameters?: { retry_after?: number } };
  try { body = await r.json(); } catch { throw Object.assign(new Error("Telegram delivery outcome unknown"), { uncertain: true }); }
  if (!r.ok || !body.ok) throw Object.assign(new Error("Telegram delivery refused"), { status: body.error_code || r.status, retryAfterSec: body.parameters?.retry_after, uncertain: r.status >= 500 });
}

export async function runNotificationsCycle(db: DB, deps: { nowSec?: number; fetchFn?: typeof fetch; healthy?: boolean } = {}) {
  const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const first = db.prepare("SELECT MIN(starts_at) AS ts FROM watch_rules WHERE active=1").get() as { ts: number | null };
  if (first.ts == null) return { queued: 0, sent: 0 };
  const previous = db.prepare("SELECT value FROM config WHERE key='notifications_cursor'").get() as { value: string } | undefined;
  const since = Math.max(first.ts, previous ? Number(previous.value) - 120 : now - 120, now - 7 * 86400);
  // 频道那一套事件,加上只给个人规则的研究读数(持仓变动、结算进度、组合单、大赢家)。
  const events: NotificationEvent[] = [...listDiscordEvents(db, since, now), ...listPersonalEvents(db, since, now)];
  const queued = db.transaction(() => {
    const count = enqueueNotifications(db, events, now);
    db.prepare("INSERT INTO config(key,value) VALUES('notifications_cursor',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(now));
    return count;
  })();
  const healthy = deps.healthy ?? evaluateHealth(getHeartbeats(db), now, getEngineStart(db)).ok;
  if (!healthy) return { queued, sent: 0, paused: "engine_unhealthy" };
  const channels: string[] = [];
  if (process.env.TELEGRAM_BOT_TOKEN?.trim()) channels.push("telegram");
  if (getDiscordSettings(db).enabled && discordCredentials().botToken) channels.push("discord");
  const { sent } = await drainNotificationJobs(db, async (channel, id, event, authorize) => {
    const beforeSend = () => {
      const enabled = channel === "discord" ? getDiscordSettings(db).enabled && !!discordCredentials().botToken : !!process.env.TELEGRAM_BOT_TOKEN?.trim();
      if (!enabled) throw Object.assign(new Error("Notification channel paused"), { paused: true });
      if (!authorize()) throw Object.assign(new Error("Notification permission changed"), { permanent: true });
    };
    beforeSend();
    if (channel === "discord") { await sendDiscordDirectMessage(id, event.discordContent ?? event.content, { fetchFn: deps.fetchFn, eventKey: event.eventKey, beforeSend }); return; }
    // Existing Telegram strategy delivery owns this event when that subscription is active.
    // Let its original ledger handle retries, avoiding duplicate messages across old and new subscriptions.
    if (event.signalId && event.signalEvent) {
      const target = db.prepare("SELECT id,kinds,strategy_codes,delivery_key FROM tg_targets WHERE chat_id=? AND owner_user_id IS NOT NULL AND paused=0").all(id) as { id: number; kinds: string; strategy_codes: string | null; delivery_key: string | null }[];
      const { resolveTargets } = await import("./tgTargets");
      const { strategyKey } = await import("./followDisplaySettings");
      const strategy = db.prepare("SELECT id,name,params_json FROM follow_strategies WHERE id=?").get(event.strategyId) as {id:number;name:string;params_json:string}|undefined;
      const key = strategy ? strategyKey(strategy.name) : null;
      if (target.length && resolveTargets(db).some(t => t.chatId === id && t.ownerUserId != null && t.kinds.strategy && (t.strategyKeys === null || (key && t.strategyKeys.includes(key))))) return "delegated";
    }
    beforeSend();
    await sendTelegramNotification(id, event, deps.fetchFn ?? fetch);
  }, deps.nowSec ?? (() => Math.floor(Date.now()/1000)), channels);
  return { queued, sent };
}
