import type { DB } from "./db";
import { listDiscordEvents } from "./discordEvents";
import { discordCredentials, getDiscordSettings } from "./discordConfig";
import { sendDiscordDirectMessage } from "./discordClient";
import { activeRuleSets, enqueueNotifications, drainNotificationJobs, type NotificationEvent } from "./notifications";
import { listPersonalEvents } from "./personalEvents";
import { getHeartbeats, getEngineStart } from "./heartbeat";
import { evaluateHealth } from "./health";
import { NoticeFactsBook, NoticePrices, noticePersonalizer, readNoticePrices, renderDueOrderNotices } from "./orders/personal";
import { annotateFollowable } from "./walletFollow";
import { annotateVerdicts } from "./followVerdict";
import { pushText, sendWebPushToUser, webPushConfig } from "./webPush";

/**
 * 浏览器推送(下一轮脑暴 W14):发给这个用户开过推送的每台设备。至少一台收下就算发了;一台都没有了
 * (都失效删掉)是永久失败;推送服务 429 / 5xx 按它给的 retry-after 再试。
 */
async function sendWebPushNotification(db: DB, userId: string, event: NotificationEvent, fetchFn: typeof fetch | undefined, nowSec: number) {
  const cfg = webPushConfig();
  if (!cfg) throw Object.assign(new Error("Notification channel paused"), { paused: true });
  const r = await sendWebPushToUser(db, Number(userId), { title: event.title, body: pushText(event.content), url: event.url, tag: event.eventKey }, cfg, { nowSec, fetchFn });
  if (r.delivered > 0) return;
  if (r.failed === 0) throw Object.assign(new Error("No browser subscription left"), { permanent: true });
  throw Object.assign(new Error("Browser push refused"), { status: r.lastStatus ?? undefined, retryAfterSec: r.retryAfterSec });
}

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

/**
 * prices:个人规则按合单(拆单聚合 S22)的现价,worker 建一个跨轮保留的(带通知循环自己的盘口读取器,
 * 每轮最多 8 次);没给时只看 order_quotes 里 60 秒内的读数、不读上游。
 */
export async function runNotificationsCycle(db: DB, deps: { nowSec?: number; fetchFn?: typeof fetch; healthy?: boolean; prices?: NoticePrices } = {}) {
  const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const first = db.prepare("SELECT MIN(starts_at) AS ts FROM watch_rules WHERE active=1").get() as { ts: number | null };
  if (first.ts == null) {
    // 规则都停了:延迟档里还没渲染的合单通知照样到点渲染、露出来(S22)。
    const r = await renderDueOrderNotices(db, now, deps.prices ?? new NoticePrices());
    return { queued: 0, sent: 0, ...(r.rendered || r.dropped ? r : {}) };
  }
  const previous = db.prepare("SELECT value FROM config WHERE key='notifications_cursor'").get() as { value: string } | undefined;
  const since = Math.max(first.ts, previous ? Number(previous.value) - 120 : now - 120, now - 7 * 86400);
  // 频道那一套事件,加上只给个人规则的研究读数(持仓变动、结算进度、组合单、大赢家)。大额事件分按成交和
  // 按合单两路(S22,fillStream):合单推送开着时逐笔规则记下的那些行也列,只给按成交的规则。
  // 永续大户动作(Y8 T30)和永续爆仓(Z7)只走自己的规则表(lib/perps/whaleAlerts.ts、liqAlerts.ts),这里不收。
  const channelEvents = listDiscordEvents(db, since, now, { fillStream: true }).filter(e => e.kind !== "perps_whale" && e.kind !== "perps_liquidation") as NotificationEvent[];
  const events: NotificationEvent[] = [...channelEvents, ...listPersonalEvents(db, since, now)];
  // 只推跟得上的钱包(下一轮脑暴 W7):有规则开了这一项才标,读的是本地的评分表。
  annotateFollowable(db, events, now);
  // 只收可跟(Y21 T10):有规则开了这一项才读结论表。
  annotateVerdicts(db, events, activeRuleSets(db, now).some(set => set.rules.some(r => r.verdictFollowOnly && r.kinds.includes("large"))));
  // 按合单的通知、最大追价和单注(S22):入队之前把要用的现价读好(这一步可能读上游,不在写事务里)。
  const prices = deps.prices ?? new NoticePrices();
  prices.beginRound(now);
  const book = new NoticeFactsBook(db, events);
  await readNoticePrices(db, events, now, prices, book);
  const personalize = noticePersonalizer(db, book, prices);
  const queued = db.transaction(() => {
    const count = enqueueNotifications(db, events, now, { personalize });
    db.prepare("INSERT INTO config(key,value) VALUES('notifications_cursor',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(now));
    return count;
  })();
  // 延迟档按合单的通知到点按链那一刻的样子渲染(S22),渲染完才露出来、才投递。
  const { rendered, dropped } = await renderDueOrderNotices(db, now, prices);
  const extra = rendered || dropped ? { rendered, dropped } : {};
  const healthy = deps.healthy ?? evaluateHealth(getHeartbeats(db), now, getEngineStart(db)).ok;
  if (!healthy) return { queued, sent: 0, paused: "engine_unhealthy", ...extra };
  const channels: string[] = [];
  if (process.env.TELEGRAM_BOT_TOKEN?.trim()) channels.push("telegram");
  if (getDiscordSettings(db).enabled && discordCredentials().botToken) channels.push("discord");
  if (webPushConfig()) channels.push("webpush");
  const { sent } = await drainNotificationJobs(db, async (channel, id, event, authorize) => {
    const beforeSend = () => {
      const enabled = channel === "discord" ? getDiscordSettings(db).enabled && !!discordCredentials().botToken : channel === "webpush" ? !!webPushConfig() : !!process.env.TELEGRAM_BOT_TOKEN?.trim();
      if (!enabled) throw Object.assign(new Error("Notification channel paused"), { paused: true });
      if (!authorize()) throw Object.assign(new Error("Notification permission changed"), { permanent: true });
    };
    beforeSend();
    if (channel === "discord") { await sendDiscordDirectMessage(id, event.discordContent ?? event.content, { fetchFn: deps.fetchFn, eventKey: event.eventKey, beforeSend }); return; }
    if (channel === "webpush") { await sendWebPushNotification(db, id, event, deps.fetchFn, deps.nowSec ?? Math.floor(Date.now() / 1000)); return; }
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
  return { queued, sent, ...extra };
}
