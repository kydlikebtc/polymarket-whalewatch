import { categoryListed } from "./categoryTaxonomy";
import type { Verdict } from "./followVerdictLabels";
import { z } from "zod";
import type { DB } from "./db";
import type { DiscordEvent } from "./discordEvents";
import { getUser } from "./users";
import { effectiveTierFor } from "./planEntitlements";
import { getDiscordIdentity } from "./userIdentities";
import { maySendStrategyEvent } from "./shadowStrategy";
import { countPushDevices, webPushConfig } from "./webPush";
import {
  ALERT_DIRECTIONS, CROSS_CENTS_MAX, CROSS_CENTS_MIN, isMarketAlertKind, MARKET_ALERT_KINDS, marketAlertProblem,
  MOVE_PP_DEFAULT, MOVE_PP_MAX, MOVE_PP_MIN, OI_HOURS_DEFAULT, OI_PCT_DEFAULT, OI_PCT_MAX, OI_PCT_MIN,
  SURGE_X_DEFAULT, SURGE_X_MAX, SURGE_X_MIN,
} from "./marketAlertRules";

/**
 * 研究读数(第二轮 N1,2026-11-04):持仓变动、重仓市场结算进度、组合单、大赢家。数据都是
 * 只展示的那几页的,kyd 11-04 定了可以进个人规则,但每条都标「研究读数，不是信号」、
 * 不进 /record、不算战绩;事件从本地表来(lib/personalEvents.ts),频道路由不收它们。
 */
// accumulation(拆单累计过档,第二轮 U12,2026-11-05)也是研究读数:同样只进个人规则,频道路由不收。
// clarification(结算说明,下一轮脑暴 W3,2026-12-11,lib/clarifications.ts)同样。
export const RESEARCH_KINDS = ["holding_move", "settlement", "combo", "big_winner", "accumulation", "clarification"] as const;
export type ResearchKind = (typeof RESEARCH_KINDS)[number];
// moves(每日聪明钱动向,2026-11-04)是频道那一套里的第十类,个人规则也能订。overview(全站总览,G29,
// 2026-11-12,每 4 小时一条)是第十一类,同样。
// price_cross / price_move / volume_surge(行情提醒,Coinglass 方向第四期 G27,2026-11-11):门槛是每条规则自己的,
// 每一轮行情快照之后按规则算(lib/marketAlerts.ts),只进个人规则,频道路由不收。oi_change(未平仓量变化,G28,
// 2026-11-12)是同一套。
export const NOTIFICATION_KINDS = ["large", "consensus", "cohort", "discovery", "strategy_entry", "strategy_settle", "pulse", "scorecard", "weekly", "moves", "overview", ...RESEARCH_KINDS, ...MARKET_ALERT_KINDS] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
/**
 * 个人规则看到的事件:频道那一套(DiscordEvent),加上研究读数。conditionIds 给一笔牵涉
 * 几个市场的事件(组合单的各条腿):规则填的市场 ID 碰到其中一个就算。
 */
export type NotificationEvent = Omit<DiscordEvent, "kind"> & { kind: NotificationKind; conditionIds?: string[]; ruleId?: number; followable?: boolean; verdict?: Verdict };
/**
 * 大额事件按什么匹配（拆单聚合 S22）：fill 按成交（每条大额账本行一条逐笔事件），order 按合单（和 Discord
 * 频道同一套：合单推送开着时是合单事件，关着时还是逐笔事件）。
 */
export const MATCH_ON = ["fill", "order"] as const;
export type MatchOn = (typeof MATCH_ON)[number];
/** 最大追价（美分，整数）和单注（美元）的范围。 */
export const CHASE_CENTS_MIN = 1, CHASE_CENTS_MAX = 99, STAKE_USD_MIN = 1, STAKE_USD_MAX = 1_000_000;
export const WatchRuleInput = z.object({
  id: z.number().int().positive().optional(), name: z.string().trim().min(1).max(80),
  kinds: z.array(z.enum(NOTIFICATION_KINDS)).min(1).max(NOTIFICATION_KINDS.length),
  categories: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  minUsd: z.number().finite().min(0).max(1e12).default(0),
  minWallets: z.number().int().min(0).max(10000).default(0),
  conditionId: z.string().trim().max(256).nullable().optional(),
  wallet: z.string().trim().regex(/^0x[a-fA-F0-9]{40}$/).nullable().optional(),
  strategyIds: z.array(z.number().int().positive()).max(100).default([]),
  channels: z.array(z.enum(["inbox", "telegram", "discord"])).min(1).max(3),
  active: z.boolean().default(true),
  // 行情提醒的参数,另外几类不读;老规则没有这几项,按默认值读。价格线是美分,看第几个结果(0 / 1)。
  crossCents: z.number().finite().min(CROSS_CENTS_MIN).max(CROSS_CENTS_MAX).nullable().default(null),
  crossOutcome: z.number().int().min(0).max(1).default(0),
  crossDirection: z.enum(ALERT_DIRECTIONS).default("either"),
  movePp: z.number().finite().min(MOVE_PP_MIN).max(MOVE_PP_MAX).default(MOVE_PP_DEFAULT),
  moveDirection: z.enum(ALERT_DIRECTIONS).default("either"),
  surgeRatio: z.number().finite().min(SURGE_X_MIN).max(SURGE_X_MAX).default(SURGE_X_DEFAULT),
  // 未平仓量和几小时前比(总表的 1h / 4h / 24h 三列)、变动多少 %、只看增加 / 减少还是两边。
  oiHours: z.union([z.literal(1), z.literal(4), z.literal(24)]).default(OI_HOURS_DEFAULT),
  oiPct: z.number().finite().min(OI_PCT_MIN).max(OI_PCT_MAX).default(OI_PCT_DEFAULT),
  oiDirection: z.enum(ALERT_DIRECTIONS).default("either"),
  // 合单（拆单聚合 S22）：只对大额事件生效。老规则没有这几项，按默认值读（按成交、不限追价、没有单注），
  // 行为不变；回退到之前的代码，解析时这几项被丢掉，规则照常工作。
  matchOn: z.enum(MATCH_ON).default("fill"),
  maxChaseCents: z.number().int().min(CHASE_CENTS_MIN).max(CHASE_CENTS_MAX).nullable().default(null),
  stakeUsd: z.number().finite().min(STAKE_USD_MIN).max(STAKE_USD_MAX).nullable().default(null),
  // 只推跟得上的钱包(下一轮脑暴 W7,lib/walletFollow.ts):只对大额事件生效,钱包的「跟得上」结论是跟得上才放行。
  // 老规则没有这一项,按不限读;回退到之前的代码,解析时这一项被丢掉,规则照常工作(变宽)。
  followableOnly: z.boolean().default(false),
  // 只收「可跟」(Y21 T10,lib/followVerdict.ts):只对大额事件生效,这一笔(或这条链)的跟单结论是可跟才放行;结论还没下当不是。
  // 老规则没有这一项,按不限读;回退到之前的代码,解析时这一项被丢掉,规则照常工作(变宽)。
  verdictFollowOnly: z.boolean().default(false),
  // 浏览器推送(下一轮脑暴 W14,lib/webPush.ts):推到用户开过推送的每台浏览器。不放进 channels:回退到之前的代码时
  // 解析会把这一项丢掉,规则照常按 channels 工作(渠道的枚举里多一个值,旧代码读这条规则就会整条报错)。
  webPush: z.boolean().default(false),
  // 钱包分组(Y17 T40,lib/walletGroups.ts):组里任何一个钱包命中才算(和「钱包地址」一项同时生效)。老规则没有这一项,
  // 按不限读;回退到之前的代码,解析时这一项被丢掉,规则照常工作(按没有分组处理,变宽)。
  walletGroupId: z.number().int().positive().nullable().default(null),
});
/** groupWallets:读规则时顺手读出来的分组成员(小写),只在内存里,不存进 definition。 */
export type WatchRule = z.output<typeof WatchRuleInput> & { id: number; ownerUserId: number; createdAt: number; startsAt: number; groupWallets?: string[] };
export type NotificationChannel = WatchRule["channels"][number];
export interface Notice { id: number; eventKey: string; kind: string; title: string; content: string; url: string | null; emittedAt: number; availableAt: number; readAt: number | null }
const nowSeconds = () => Math.floor(Date.now() / 1000);

export function initializeNotificationsSchema(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS watch_rules(id INTEGER PRIMARY KEY AUTOINCREMENT, owner_user_id INTEGER NOT NULL, definition TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_watch_rules_owner ON watch_rules(owner_user_id,id);
    CREATE TABLE IF NOT EXISTS user_notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, owner_user_id INTEGER NOT NULL, event_key TEXT NOT NULL, kind TEXT NOT NULL, event_json TEXT NOT NULL, emitted_at INTEGER NOT NULL, available_at INTEGER NOT NULL, read_at INTEGER, UNIQUE(owner_user_id,event_key));
    CREATE INDEX IF NOT EXISTS idx_user_notifications_owner ON user_notifications(owner_user_id,available_at);
    CREATE TABLE IF NOT EXISTS notification_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT, notification_id INTEGER NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL, lease_until INTEGER, last_error TEXT, sent_at INTEGER, UNIQUE(notification_id,channel));
    CREATE INDEX IF NOT EXISTS idx_notification_jobs_due ON notification_jobs(status,due_at);
    -- 行情提醒(lib/marketAlerts.ts):每条规则、每一类、每个市场上一轮的样子(on_line 1 = 价格在线上 / 够门槛),
    -- kind 和 condition_id 都是空串的那一行是规则的起点标记(value 记 starts_at)。补查表存规则点名、不在前 1,000 的市场。
    CREATE TABLE IF NOT EXISTS market_alert_state(rule_id INTEGER NOT NULL, kind TEXT NOT NULL, condition_id TEXT NOT NULL, on_line INTEGER NOT NULL, fired_at INTEGER, value REAL, at INTEGER NOT NULL, PRIMARY KEY(rule_id,kind,condition_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS market_alert_quotes(condition_id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, title TEXT, slug TEXT, event_slug TEXT, outcome0 TEXT, outcome1 TEXT, price REAL, price1 REAL, ch1h REAL, vol24 REAL, vol1w REAL, vol_total REAL, short_window INTEGER NOT NULL DEFAULT 0);
  `);
  // 延迟档按合单的通知（拆单聚合 S22）：render_due 不为空是还没按链到点的样子渲染，收件箱和投递都先不露出来
  // （lib/orders/personal.ts 的 renderDueOrderNotices 渲染完置空）。先只读地看一眼，稳态库上不取写锁。
  const columns = db.prepare("PRAGMA table_info(user_notifications)").all() as { name: string }[];
  if (!columns.some(c => c.name === "render_due")) db.prepare("ALTER TABLE user_notifications ADD COLUMN render_due INTEGER").run();
  db.exec("CREATE INDEX IF NOT EXISTS idx_user_notifications_render ON user_notifications(render_due) WHERE render_due IS NOT NULL");
}

/** Separate from legacy API quotas so existing deployment overrides remain intact. */
export function notificationLimits(db: DB, userId: number, nowSec = nowSeconds()) {
  const user = getUser(db, userId);
  const tier = user ? effectiveTierFor(user, nowSec) : "free";
  const defaults = tier === "dev" ? { rules: 100, hourlyMessages: 120, delaySec: 0 } : tier === "paid" ? { rules: 20, hourlyMessages: 60, delaySec: 0 } : { rules: 3, hourlyMessages: 0, delaySec: 1800 };
  let override: Record<string, unknown> = {};
  try {
    const row = db.prepare("SELECT value FROM config WHERE key='notification_limits'").get() as { value: string } | undefined;
    const all = row ? JSON.parse(row.value) : {};
    override = all[tier] ?? {};
  } catch { /* Invalid configuration keeps conservative defaults. */ }
  const number = (key: keyof typeof defaults, max: number) => typeof override[key] === "number" && Number.isFinite(override[key]) ? Math.max(0, Math.min(max, Math.floor(override[key] as number))) : defaults[key];
  return { rules: number("rules", 100), hourlyMessages: tier === "free" ? 0 : number("hourlyMessages", 300), delaySec: number("delaySec", 86400), privateChannels: tier === "paid" || tier === "dev", tier };
}

function readRule(row: { id: number; owner_user_id: number; definition: string; active: number; created_at: number; starts_at: number }): WatchRule {
  return { ...WatchRuleInput.parse(JSON.parse(row.definition)), id: row.id, active: !!row.active, ownerUserId: row.owner_user_id, createdAt: row.created_at, startsAt: row.starts_at };
}
export function listWatchRules(db: DB, userId: number): WatchRule[] {
  const rules = (db.prepare("SELECT * FROM watch_rules WHERE owner_user_id=? ORDER BY id").all(userId) as Parameters<typeof readRule>[0][]).map(readRule);
  // 指向钱包分组的规则(T40):把这个人自己那一组的成员读出来挂上;分组不在了是空的(什么都匹配不上)。
  for (const r of rules) if (r.walletGroupId != null) r.groupWallets = groupWalletsOf(db, userId, r.walletGroupId);
  return rules;
}
/** 直接读表,不引 lib/walletGroups(那边引这个文件)。表不在(旧库)当空。 */
function groupWalletsOf(db: DB, userId: number, groupId: number): string[] {
  try {
    return (db.prepare("SELECT m.wallet FROM user_wallet_group_members m JOIN user_wallet_groups g ON g.id=m.group_id WHERE g.id=? AND g.user_id=?").all(groupId, userId) as { wallet: string }[]).map(r => r.wallet.toLowerCase());
  } catch { return []; }
}
export function saveWatchRule(db: DB, userId: number, input: unknown, nowSec = nowSeconds()): WatchRule {
  const value = WatchRuleInput.parse(input);
  const problem = marketAlertProblem(value);
  if (problem) throw new Error(problem);
  // 行情提醒拿市场 ID 去对快照(都是小写),存的时候就统一成小写。
  if (value.kinds.some(isMarketAlertKind) && value.conditionId) value.conditionId = value.conditionId.toLowerCase();
  const user = getUser(db, userId);
  if (!user || user.status !== "active") throw new Error("账户不可用");
  const limits = notificationLimits(db, userId, nowSec);
  if (value.active && value.channels.some(c => c !== "inbox") && !limits.privateChannels) throw new Error("个人外部推送需要有效会员");
  if (value.walletGroupId != null) {
    let owned = false;
    try { owned = !!db.prepare("SELECT 1 FROM user_wallet_groups WHERE id=? AND user_id=?").get(value.walletGroupId, userId); } catch { owned = false; }
    if (!owned) throw new Error("钱包分组不存在");
  }
  if (value.active && value.channels.includes("telegram") && !user.tgChatId) throw new Error("请先绑定 Telegram");
  if (value.active && value.channels.includes("discord") && !getDiscordIdentity(db, userId)) throw new Error("请先绑定 Discord");
  if (value.active && value.webPush) {
    if (!limits.privateChannels) throw new Error("个人外部推送需要有效会员");
    if (!webPushConfig()) throw new Error("浏览器推送还没开通");
    if (!countPushDevices(db, userId)) throw new Error("请先在「账号连接」里开启浏览器推送");
  }
  const rules = listWatchRules(db, userId);
  const previous = value.id ? rules.find(r => r.id === value.id) : null;
  if (value.id && !previous) throw new Error("订阅不存在");
  if (!previous && rules.length >= limits.rules) throw new Error(`最多可保存 ${limits.rules} 条监控规则`);
  const definition = JSON.stringify(value);
  let id = value.id;
  if (id) db.prepare("UPDATE watch_rules SET definition=?,active=?,starts_at=? WHERE id=? AND owner_user_id=?").run(definition, +value.active, nowSec, id, userId);
  else id = Number(db.prepare("INSERT INTO watch_rules(owner_user_id,definition,active,created_at,starts_at) VALUES(?,?,?,?,?)").run(userId, definition, +value.active, nowSec, nowSec).lastInsertRowid);
  return listWatchRules(db, userId).find(r => r.id === id)!;
}
export function removeWatchRule(db: DB, userId: number, id: number) {
  return db.prepare("DELETE FROM watch_rules WHERE id=? AND owner_user_id=?").run(id, userId).changes > 0;
}
export function matchWatchRule(rule: WatchRule, event: NotificationEvent) {
  if (!rule.active || event.emittedAt <= rule.startsAt || !rule.kinds.includes(event.kind)) return false;
  // 行情提醒按规则自己的门槛算出来,只给算出它的那一条:品类、金额、市场在算的时候已经用过。
  if (event.ruleId != null || isMarketAlertKind(event.kind)) return event.ruleId === rule.id;
  // 大额事件分两路(拆单聚合 S22):标了 fill 的只给按成交的规则,标了 order 的(合单事件)只给按合单的规则,
  // 没标的两边都给。
  if (event.kind === "large" && event.stream && event.stream !== rule.matchOn) return false;
  // 只推跟得上的钱包(W7):事件里的钱包有一个结论是跟得上才算;没标(没有规则要它、或者算不出来)当不是。
  if (rule.followableOnly && event.kind === "large" && event.followable !== true) return false;
  // 只收可跟(T10):事件上标的结论是可跟才算;没标(没有规则要它、或者结论还没下)当不是。
  if (rule.verdictFollowOnly && event.kind === "large" && event.verdict !== "follow") return false;
  if (rule.categories.length && !categoryListed(rule.categories, event.category)) return false;
  if (rule.minUsd > 0 && (event.usd == null || event.usd < rule.minUsd)) return false;
  if (rule.minWallets > 0 && (event.walletCount == null || event.walletCount < rule.minWallets)) return false;
  if (rule.conditionId) {
    // 大小写不当回事:同一个 condition id,用户粘过来的和事件里的写法可能不一样。
    const want = rule.conditionId.toLowerCase();
    if (event.conditionId?.toLowerCase() !== want && !event.conditionIds?.some(c => c.toLowerCase() === want)) return false;
  }
  if (rule.wallet && !event.wallets.some(w => w.toLowerCase() === rule.wallet!.toLowerCase())) return false;
  // 钱包分组(T40):组里任何一个钱包在这条事件里才算;成员没读到(分组删了、空组)什么都不匹配。
  if (rule.walletGroupId != null && !(rule.groupWallets ?? []).some(g => event.wallets.some(w => w.toLowerCase() === g))) return false;
  if (rule.strategyIds.length && (event.strategyId == null || !rule.strategyIds.includes(event.strategyId))) return false;
  return true;
}

/** 有生效规则、账户正常的用户:各自的限额,和会员档条数以内的生效规则(入队和 S22 的盘口读数是同一个口径)。 */
export function activeRuleSets(db: DB, nowSec = nowSeconds()) {
  const owners = db.prepare("SELECT DISTINCT owner_user_id AS id FROM watch_rules WHERE active=1").all() as { id: number }[];
  const out: { userId: number; limits: ReturnType<typeof notificationLimits>; rules: WatchRule[] }[] = [];
  for (const { id } of owners) {
    const user = getUser(db, id);
    if (!user || user.status !== "active") continue;
    const limits = notificationLimits(db, id, nowSec);
    out.push({ userId: id, limits, rules: listWatchRules(db, id).filter(r => r.active).slice(0, limits.rules) });
  }
  return out;
}

/** 一个用户的一条通知存成什么样(拆单聚合 S22):事件键、存下来的事件、到点渲染的时刻(不用渲染是 null)。 */
export interface PersonalNotice { key: string; event: NotificationEvent; renderDue: number | null }
/**
 * 个人规则里按用户写的那一部分(拆单聚合 S22,lib/orders/personal.ts):最大追价放不放行、合单通知的完整和
 * 简短两种正文、单注换算行、延迟档一条链一条。没有时和改动前一样。
 */
export interface NoticePersonalizer {
  /** matchWatchRule 已经过了的规则,这一刻按最大追价放不放行。 */
  allows(rule: WatchRule, event: NotificationEvent, o: { userId: number; delaySec: number }): boolean;
  notice(event: NotificationEvent, matches: readonly WatchRule[], o: { userId: number; delaySec: number; nowSec: number }): PersonalNotice;
}

export function enqueueNotifications(db: DB, events: NotificationEvent[], nowSec = nowSeconds(), opts: { personalize?: NoticePersonalizer } = {}) {
  const p = opts.personalize;
  return db.transaction(() => {
    let queued = 0;
    for (const { userId: id, limits, rules } of activeRuleSets(db, nowSec)) {
      for (const event of events) {
        if (event.emittedAt > nowSec || event.emittedAt < nowSec - 7 * 86400) continue;
        let matches = rules.filter(r => matchWatchRule(r, event));
        if (p) matches = matches.filter(r => p.allows(r, event, { userId: id, delaySec: limits.delaySec }));
        if (!matches.length) continue;
        const n = p ? p.notice(event, matches, { userId: id, delaySec: limits.delaySec, nowSec }) : null;
        const key = n?.key ?? event.eventKey;
        // 两路的标记(stream)和逐笔事件那一笔(trade)只在入队时用,不进库:存下来的事件和改动前逐字节相同
        // (投递前重新核对规则时不分两路,只会更宽)。
        const { trade: _trade, stream: _stream, ...stored } = n?.event ?? event;
        const due = stored.emittedAt + limits.delaySec;
        const inserted = db.prepare("INSERT OR IGNORE INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at,render_due) VALUES(?,?,?,?,?,?,?)").run(id, key, stored.kind, JSON.stringify(stored), stored.emittedAt, due, n?.renderDue ?? null).changes;
        queued += inserted;
        const notice = db.prepare("SELECT id,available_at,render_due FROM user_notifications WHERE owner_user_id=? AND event_key=?").get(id, key) as { id: number; available_at: number; render_due: number | null };
        // 延迟档一条链一条(S22):已经渲染定稿的那条,后来匹配上的规则不再加渠道;还没渲染的,渠道跟着那一条到期。
        if (!inserted && n?.renderDue != null && notice.render_due == null) continue;
        const channels = new Set<string>(matches.flatMap(r => r.channels));
        if (matches.some(r => r.webPush)) channels.add("webpush");
        if (limits.privateChannels) for (const channel of channels) {
          if (channel === "inbox") continue;
          db.prepare("INSERT OR IGNORE INTO notification_jobs(notification_id,channel,due_at) VALUES(?,?,?)").run(notice.id, channel, notice.available_at);
        }
      }
    }
    return queued;
  })();
}
export function listNotifications(db: DB, userId: number, nowSec = nowSeconds()): Notice[] {
  const delay = notificationLimits(db, userId, nowSec).delaySec;
  const rows = db.prepare("SELECT * FROM user_notifications WHERE owner_user_id=? AND available_at<=? AND emitted_at<=? AND render_due IS NULL ORDER BY emitted_at DESC,id DESC LIMIT 100").all(userId, nowSec, nowSec - delay) as { id: number; event_key: string; kind: string; event_json: string; emitted_at: number; available_at: number; read_at: number | null }[];
  return rows.map(r => { const e = JSON.parse(r.event_json) as NotificationEvent; return { id: r.id, eventKey: r.event_key, kind: r.kind, title: e.title, content: e.content, url: e.url, emittedAt: r.emitted_at, availableAt: r.available_at, readAt: r.read_at }; });
}
export function markNotificationRead(db: DB, userId: number, id: number, nowSec = nowSeconds()) {
  return db.prepare("UPDATE user_notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND owner_user_id=? AND available_at<=? AND render_due IS NULL").run(nowSec, id, userId, nowSec).changes > 0;
}

/** 投递的外部渠道;webpush 是规则的 webPush 一项(不在 channels 里),收件人是用户编号(发给他的每台设备)。 */
export type DeliveryChannel = "telegram" | "discord" | "webpush";
function currentRecipient(db: DB, userId: number, channel: DeliveryChannel, event: NotificationEvent, at: number): string | null {
  const user = getUser(db, userId), limits = notificationLimits(db, userId, at);
  if (!user || user.status !== "active" || !limits.privateChannels || event.emittedAt < at - 86400) return null;
  if (event.strategyId != null) {
    const strategy = db.prepare("SELECT push_enabled, params_json, retired_at FROM follow_strategies WHERE id=?").get(event.strategyId) as { push_enabled: number; params_json: string | null; retired_at: number | null } | undefined;
    // 影子档(拆单聚合 P23)开关被手工改成 1 也不发;已退役的档(R7)只发结算。
    if (!maySendStrategyEvent(strategy, event.signalEvent)) return null;
  }
  // 聪明钱减仓(Y16 T15,lib/myPositions.ts):规则在 position_exit_rules,不在 watch_rules;那边开着、选了这个渠道才发。
  if ((event.kind as string) === "my_position_exit") {
    if (!positionExitAllows(db, userId, channel)) return null;
  } else if ((event.kind as string) === "perps_funding") {
    // 永续资金费率提醒(Y7 T28,lib/perps/funding.ts):规则在 perps_funding_rules,同样不在 watch_rules。
    if (!ownRuleAllows(db, "perps_funding_rules", userId, channel)) return null;
  } else if ((event.kind as string) === "ladder_inversion") {
    // 阶梯倒挂提醒(Y12 T35,lib/ladderAlerts.ts):规则在 ladder_alert_rules;站点开关关掉后已排队的也不发。
    if (!configOn(db, "ladder_alerts") || !ownRuleAllows(db, "ladder_alert_rules", userId, channel)) return null;
  } else if ((event.kind as string) === "new_market_whale") {
    // 新盘首批大单(Y13 T36,lib/newMarketAlerts.ts):规则在 new_market_alert_rules;站点开关关掉后已排队的也不发。
    if (!configOn(db, "new_market_alerts") || !ownRuleAllows(db, "new_market_alert_rules", userId, channel)) return null;
  } else if ((event.kind as string) === "holder_comment") {
    // 持仓者发言(Y15 T37,lib/holderCommentAlerts.ts):规则在 holder_comment_alert_rules;站点开关关掉后已排队的也不发。
    if (!configOn(db, "holder_comment_alerts") || !ownRuleAllows(db, "holder_comment_alert_rules", userId, channel)) return null;
  } else if ((event.kind as string) === "perps_whale") {
    // 永续大户动作(Y8 T30,lib/perps/whaleAlerts.ts):规则在 perps_whale_rules;站点开关关掉后已排队的也不发。
    if (!perpsWhaleSwitchOn(db) || !ownRuleAllows(db, "perps_whale_rules", userId, channel)) return null;
  } else if ((event.kind as string) === "perps_liquidation") {
    // 永续爆仓(Z7,lib/perps/liqAlerts.ts):规则在 perps_liq_rules;站点开关关掉后已排队的也不发。
    if (!configOn(db, "perps_liq_alerts") || !ownRuleAllows(db, "perps_liq_rules", userId, channel)) return null;
  } else if (!listWatchRules(db,userId).filter(r=>r.active).slice(0,limits.rules).some(r=>(channel === "webpush" ? r.webPush : r.channels.includes(channel))&&matchWatchRule(r,event))) return null;
  if (channel === "webpush") return countPushDevices(db, userId) > 0 ? String(userId) : null;
  return channel === "telegram" ? user.tgChatId : getDiscordIdentity(db,userId)?.providerUserId ?? null;
}
/** 直接读表,不引 lib/myPositions(那边引这个文件)。表不在(旧库)当没开。 */
function positionExitAllows(db: DB, userId: number, channel: DeliveryChannel): boolean {
  return ownRuleAllows(db, "position_exit_rules", userId, channel);
}
/** 一人一条、不在 watch_rules 里的规则表(聪明钱减仓、永续资金费率):开着、选了这个渠道才发。 */
/** 直接读 config,不引 lib/perps(那边引这个文件)。 */
function perpsWhaleSwitchOn(db: DB): boolean {
  return configOn(db, "perps_whale_alerts");
}
function configOn(db: DB, key: string): boolean {
  try { return (db.prepare("SELECT value FROM config WHERE key=?").get(key) as { value: string } | undefined)?.value === "1"; } catch { return false; }
}
function ownRuleAllows(db: DB, table: "position_exit_rules" | "perps_funding_rules" | "perps_whale_rules" | "perps_liq_rules" | "ladder_alert_rules" | "new_market_alert_rules" | "holder_comment_alert_rules", userId: number, channel: DeliveryChannel): boolean {
  try {
    const r = db.prepare(`SELECT channels, active FROM ${table} WHERE user_id=?`).get(userId) as { channels: string; active: number } | undefined;
    if (!r || r.active !== 1) return false;
    const channels = JSON.parse(r.channels) as unknown;
    return Array.isArray(channels) && channels.includes(channel);
  } catch { return false; }
}
export async function drainNotificationJobs(db: DB, send: (channel: DeliveryChannel, recipientId: string, event: NotificationEvent, authorize: () => boolean) => Promise<void | "delegated">, time: number | (() => number) = nowSeconds, enabledChannels: readonly string[] = ["telegram", "discord"]) {
  const clock = typeof time === "function" ? time : () => time;
  const startedAt = clock();
  db.prepare("UPDATE notification_jobs SET status='uncertain',lease_until=NULL,last_error='Delivery outcome unknown; inspect destination before resending' WHERE status='sending' AND lease_until<=?").run(startedAt);
  if (!enabledChannels.length) return { sent: 0 };
  const jobs = db.prepare(`SELECT j.*,n.owner_user_id,n.event_json FROM notification_jobs j JOIN user_notifications n ON n.id=j.notification_id WHERE j.status='pending' AND j.due_at<=? AND n.render_due IS NULL AND j.channel IN (${enabledChannels.map(()=>"?").join(",")}) ORDER BY j.id LIMIT 20`).all(startedAt,...enabledChannels) as { id: number; channel: DeliveryChannel; owner_user_id: number; event_json: string; attempts: number }[];
  let sent = 0;
  for (const job of jobs) {
    const nowSec = clock();
    if (!enabledChannels.includes(job.channel)) continue;
    const user = getUser(db, job.owner_user_id);
    const limits = notificationLimits(db, job.owner_user_id, nowSec);
    const event = JSON.parse(job.event_json) as NotificationEvent;
    const recipient = currentRecipient(db,job.owner_user_id,job.channel,event,nowSec);
    if (!user || !recipient) {
      db.prepare("UPDATE notification_jobs SET status='cancelled',last_error='Subscription or channel no longer eligible' WHERE id=?").run(job.id); continue;
    }
    const used = db.prepare("SELECT COUNT(*) AS n FROM notification_jobs j JOIN user_notifications n ON n.id=j.notification_id WHERE n.owner_user_id=? AND j.status='sent' AND j.sent_at>?").get(user.id, nowSec - 3600) as { n: number };
    if (used.n >= limits.hourlyMessages) { db.prepare("UPDATE notification_jobs SET due_at=? WHERE id=?").run(nowSec + 300, job.id); continue; }
    if (!db.prepare("UPDATE notification_jobs SET status='sending',lease_until=?,attempts=attempts+1 WHERE id=? AND status='pending'").run(nowSec + 300, job.id).changes) continue;
    let sentToProvider = false;
    try {
      const result = await send(job.channel, recipient, event, () => currentRecipient(db,job.owner_user_id,job.channel,event,clock()) === recipient);
      sentToProvider = true;
      if (result === "delegated") { db.prepare("UPDATE notification_jobs SET status='delegated',lease_until=NULL,last_error=NULL WHERE id=?").run(job.id); continue; }
      db.prepare("UPDATE notification_jobs SET status='sent',sent_at=?,lease_until=NULL,last_error=NULL WHERE id=?").run(nowSec, job.id); sent++;
    } catch (error) {
      // Never persist raw transport errors: provider errors can contain credentials.
      const failure = error && typeof error === "object" ? error as { uncertain?: boolean; retryAfterSec?: number; status?: number; permanent?: boolean; paused?: boolean } : {};
      if (failure.paused && !sentToProvider && !failure.uncertain) {
        db.prepare("UPDATE notification_jobs SET status='pending',attempts=MAX(0,attempts-1),due_at=?,lease_until=NULL,last_error='Delivery paused by channel configuration' WHERE id=?").run(clock()+30,job.id);
        continue;
      }
      const retry = failure.retryAfterSec && Number.isFinite(failure.retryAfterSec) ? Math.max(1, Math.min(86400, Math.ceil(failure.retryAfterSec))) : Math.min(3600, 30 * 2 ** job.attempts);
      const terminal = failure.permanent || (failure.status != null && failure.status >= 400 && failure.status < 500 && failure.status !== 429);
      const status = sentToProvider || failure.uncertain ? "uncertain" : terminal || job.attempts >= 4 ? "failed" : "pending";
      db.prepare("UPDATE notification_jobs SET status=?,due_at=?,lease_until=NULL,last_error=? WHERE id=?").run(status, nowSec + retry, status === "uncertain" ? "Delivery outcome unknown; inspect destination before resending" : "Delivery failed; check channel permissions", job.id);
    }
  }
  return { sent };
}

export function notificationDeliveryStatus(db: DB, userId: number) {
  return db.prepare("SELECT j.channel,j.status,COUNT(*) AS count FROM notification_jobs j JOIN user_notifications n ON n.id=j.notification_id WHERE n.owner_user_id=? GROUP BY j.channel,j.status").all(userId);
}
