import { z } from "zod";
import type { DB } from "./db";
import { discordPublicUrl } from "./discordConfig";
import { readLadderInversions, type LadderInversionRow } from "./ladderBoard";
import {
  notificationLimits,
  type NotificationEvent,
  type NotificationKind,
} from "./notifications";
import { enqueueOwnNotice } from "./perps/notify";
import { logSwitch, onOff } from "./switchLog";
import { getDiscordIdentity } from "./userIdentities";
import { getUser } from "./users";

// 「阶梯倒挂」提醒（Y12，T35，规则类型 ladder_inversion）：阈值阶梯里出现盘口倒挂、扣掉两边吃单手续费后每股差额
// 不低于用户设的值（默认 1¢）就通知；同一个用户、同一条阶梯 3 小时内只通知一次。读数是 /yield 阶梯倒挂表的同一份
// （lib/ladderBoard.ts，30 分钟以内），每 10 分钟随收益循环判断一次，零上游。
//
// 规格写的是加进 lib/marketAlertRules.ts 的行情提醒；那几类存在 watch_rules 里，回退到之前的代码时规则解析认不出新
// 类型会让整张规则表读不出来（T15 的教训）。所以和永续的两类一样，规则存在自己的表 ladder_alert_rules（一人一条），
// 旧代码看不到它；已经排进队的通知，旧代码按 watch_rules 找收件人，找不到就不发。
// 站点开关 ladder_alerts 默认关：关着时那一轮不跑，用户也不能新开，已排队的也不发。付费档可用（和别的外发通知一样）。
// 只是行情读数：不进告警台账、战绩、评分、信号总线，频道路由也不收。

export const LADDER_ALERTS_KEY = "ladder_alerts";
export const LADDER_ALERT_KIND = "ladder_inversion";
/** 门槛：扣费后每股的差额，单位美分。 */
export const LADDER_CENTS_DEFAULT = 1;
export const LADDER_CENTS_MIN = 0.1;
export const LADDER_CENTS_MAX = 20;
export const LADDER_COOLDOWN_SEC = 3 * 3600;
/** 一条消息最多列几条阶梯；多的写「另有 N 条」。 */
export const LADDER_ALERT_LIST_MAX = 5;
const EPS = 1e-9;

// ------------------------------------------------------------------ 站点开关

export function getLadderAlerts(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(LADDER_ALERTS_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setLadderAlerts(db: DB, on: boolean, actor?: string): void {
  logSwitch(
    db,
    LADDER_ALERTS_KEY,
    onOff(getLadderAlerts(db)),
    onOff(on),
    actor,
  );
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(LADDER_ALERTS_KEY, on ? "1" : "0");
}

// ------------------------------------------------------------------ 规则

export class LadderAlertError extends Error {
  constructor(
    message: string,
    readonly code: "closed" | "tier" | "channel" | "invalid",
  ) {
    super(message);
  }
}

export const LADDER_CHANNELS = ["inbox", "telegram", "discord"] as const;
export type LadderChannel = (typeof LADDER_CHANNELS)[number];

export const LadderAlertInput = z.object({
  cents: z
    .number()
    .finite()
    .min(LADDER_CENTS_MIN)
    .max(LADDER_CENTS_MAX)
    .default(LADDER_CENTS_DEFAULT),
  channels: z.array(z.enum(LADDER_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface LadderAlertRule {
  cents: number;
  channels: LadderChannel[];
  active: boolean;
  createdAt: number;
  startsAt: number;
}

function parseChannels(raw: string): LadderChannel[] {
  try {
    const p = z.array(z.enum(LADDER_CHANNELS)).safeParse(JSON.parse(raw));
    return p.success && p.data.length ? p.data : ["inbox"];
  } catch {
    return ["inbox"];
  }
}

export function getLadderAlertRule(
  db: DB,
  userId: number,
): LadderAlertRule | null {
  const r = db
    .prepare(
      "SELECT cents, channels, active, created_at, starts_at FROM ladder_alert_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        cents: number;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  return {
    cents: r.cents,
    channels: parseChannels(r.channels),
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/** 存或改。打开时：站点开关开着、账户正常、付费档、选的渠道绑好了。关掉随时可以。 */
export function saveLadderAlertRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): LadderAlertRule {
  const parsed = LadderAlertInput.safeParse(input);
  if (!parsed.success) throw new LadderAlertError("设置不对", "invalid");
  const v = parsed.data;
  const channels = [...new Set(v.channels)];
  if (v.active) {
    if (!getLadderAlerts(db))
      throw new LadderAlertError("阶梯倒挂提醒还没开放", "closed");
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new LadderAlertError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels)
      throw new LadderAlertError("阶梯倒挂提醒需要有效会员", "tier");
    if (channels.includes("telegram") && !user.tgChatId)
      throw new LadderAlertError("请先绑定 Telegram", "channel");
    if (channels.includes("discord") && !getDiscordIdentity(db, userId))
      throw new LadderAlertError("请先绑定 Discord", "channel");
  }
  db.prepare(
    `INSERT INTO ladder_alert_rules(user_id, cents, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET cents = excluded.cents, channels = excluded.channels,
       active = excluded.active, starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.cents,
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getLadderAlertRule(db, userId)!;
}

export function deleteLadderAlertRule(db: DB, userId: number): boolean {
  return (
    db.prepare("DELETE FROM ladder_alert_rules WHERE user_id = ?").run(userId)
      .changes > 0
  );
}

/** 扣费后每股的差额（0–1）够不够门槛（美分）。 */
export function ladderTriggered(edge: number, cents: number): boolean {
  return Number.isFinite(edge) && edge * 100 >= cents - EPS;
}

const centsText = (v: number) => `${Number((v * 100).toFixed(1))}¢`;
const clean = (v: string) =>
  v
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

function ladderLine(r: LadderInversionRow): string {
  const b = r.best;
  return `买「${clean(b.buyLabel)}」卖一 ${centsText(b.ask)}，卖「${clean(b.sellLabel)}」买一 ${centsText(b.bid)}：扣过手续费每股 +${centsText(b.edge)}${r.pairs > 1 ? `（这条阶梯共 ${r.pairs} 对）` : ""}`;
}

/** 一条消息：这一轮够门槛、不在冷却里的几条阶梯。 */
export function ladderNotice(
  rows: readonly LadderInversionRow[],
  cents: number,
  nowSec: number,
): NotificationEvent {
  const base = discordPublicUrl();
  const single = rows.length === 1 ? rows[0] : null;
  const name = (r: LadderInversionRow) => clean(r.title ?? r.eventSlug);
  const shown = rows.slice(0, LADDER_ALERT_LIST_MAX);
  const title = single
    ? `阶梯倒挂 +${centsText(single.best.edge)}：${name(single)}`
    : `${rows.length} 条阶梯盘口倒挂，扣费后每股 ${cents}¢ 以上`;
  const content = [
    "阶梯倒挂 · 行情提醒",
    ...shown.map((r) =>
      single ? ladderLine(r) : `· ${name(r)}：${ladderLine(r)}`,
    ),
    rows.length > shown.length ? `另有 ${rows.length - shown.length} 条` : null,
    "按盘口最优价算，挂了多少没看；两格的条件要真是包含关系（到了高的门槛一定也到了低的）两腿才没有风险，结算条件以 Polymarket 市场规则为准。只陈述读数，不是交易建议；同一条阶梯 3 小时内只提醒一次。",
  ]
    .filter((l): l is string => l != null)
    .join("\n");
  const slot = Math.floor(nowSec / 600) * 600;
  return {
    eventKey: `ladderinv:${rows
      .map((r) => `${r.eventSlug}/${r.kind}`)
      .sort()
      .join(",")
      .slice(0, 200)}:${slot}`,
    // 不在 NOTIFICATION_KINDS 里（那张表是 watch_rules 的规则种类，见文件头）。
    kind: LADDER_ALERT_KIND as unknown as NotificationKind,
    emittedAt: nowSec,
    title,
    content,
    url: base
      ? single
        ? `${base}/event/${encodeURIComponent(single.eventSlug)}`
        : `${base}/yield`
      : null,
    conditionId: null,
    wallets: [],
    category: single?.category ?? null,
    usd: null,
    walletCount: null,
    strategyId: null,
  };
}

/** 这个用户 3 小时内有没有收过这条阶梯的提醒（事件键里带着它）。 */
function inCooldown(
  db: DB,
  userId: number,
  row: LadderInversionRow,
  nowSec: number,
): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM user_notifications WHERE owner_user_id = ? AND kind = ? AND instr(event_key, ?) > 0 AND emitted_at > ? LIMIT 1",
      )
      .get(
        userId,
        LADDER_ALERT_KIND,
        `${row.eventSlug}/${row.kind}`,
        nowSec - LADDER_COOLDOWN_SEC,
      ) != null
  );
}

export interface LadderAlertPassResult {
  skipped: "switch_off" | "no_reading" | null;
  rules: number;
  ladders: number;
  over: number;
  cooled: number;
  notices: number;
}

function eligibleRules(
  db: DB,
  nowSec: number,
): { userId: number; rule: LadderAlertRule }[] {
  const ids = db
    .prepare(
      "SELECT user_id FROM ladder_alert_rules WHERE active = 1 ORDER BY created_at, user_id",
    )
    .all() as { user_id: number }[];
  const out: { userId: number; rule: LadderAlertRule }[] = [];
  for (const { user_id } of ids) {
    const user = getUser(db, user_id);
    if (!user || user.status !== "active") continue;
    if (!notificationLimits(db, user_id, nowSec).privateChannels) continue;
    const rule = getLadderAlertRule(db, user_id);
    if (rule?.active) out.push({ userId: user_id, rule });
  }
  return out;
}

/** 收益循环每一轮之后：读倒挂表，按每条规则的门槛筛，冷却 3 小时，一个用户一轮至多一条消息。零上游。 */
export function runLadderAlertPass(
  db: DB,
  nowSec: number,
): LadderAlertPassResult {
  const out: LadderAlertPassResult = {
    skipped: null,
    rules: 0,
    ladders: 0,
    over: 0,
    cooled: 0,
    notices: 0,
  };
  if (!getLadderAlerts(db)) return { ...out, skipped: "switch_off" };
  const board = readLadderInversions(db, nowSec);
  out.ladders = board.thresholdLadders;
  if (board.readAt == null) return { ...out, skipped: "no_reading" };
  const rules = eligibleRules(db, nowSec);
  out.rules = rules.length;
  for (const { userId, rule } of rules) {
    const hits: LadderInversionRow[] = [];
    for (const r of board.rows) {
      if (!ladderTriggered(r.best.edge, rule.cents)) continue;
      out.over++;
      if (inCooldown(db, userId, r, nowSec)) {
        out.cooled++;
        continue;
      }
      hits.push(r);
    }
    if (
      hits.length &&
      enqueueOwnNotice(
        db,
        userId,
        rule,
        ladderNotice(hits, rule.cents, nowSec),
        nowSec,
      )
    )
      out.notices++;
  }
  return out;
}

const RUN_KEY = "ladder_alerts_run";

export function recordLadderAlertRun(
  db: DB,
  r: LadderAlertPassResult,
  nowSec: number,
): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

export interface LadderAlertStatus {
  open: boolean;
  rules: number;
  users: number;
  lastRun: (LadderAlertPassResult & { at: number }) | null;
}

export function readLadderAlertStatus(
  db: DB,
  nowSec: number,
): LadderAlertStatus {
  const { n } = db
    .prepare("SELECT COUNT(*) AS n FROM ladder_alert_rules WHERE active = 1")
    .get() as { n: number };
  let lastRun: LadderAlertStatus["lastRun"] = null;
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(RUN_KEY) as { value: string } | undefined;
    if (row) lastRun = JSON.parse(row.value);
  } catch {
    lastRun = null;
  }
  return {
    open: getLadderAlerts(db),
    rules: n,
    users: eligibleRules(db, nowSec).length,
    lastRun,
  };
}

export function ladderAlertGateText(s: LadderAlertStatus): string {
  return `开着阶梯倒挂提醒的 ${s.users} 人（${s.rules} 条规则）`;
}

export function ladderAlertLogLine(r: LadderAlertPassResult): string {
  return r.skipped
    ? `[ladder-alerts] pass skipped (${r.skipped})`
    : `[ladder-alerts] pass: ${r.rules} rules, ${r.ladders} threshold ladders, ${r.over} over threshold, ${r.cooled} cooling down, ${r.notices} notices`;
}
