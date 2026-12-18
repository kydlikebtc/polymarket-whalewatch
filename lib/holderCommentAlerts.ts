import { z } from "zod";
import type { DB } from "./db";
import { discordPublicUrl } from "./discordConfig";
import { composeDiscordResearch } from "./discordMessages";
import { HOLDER_COMMENT_NOTE, stripLinks } from "./holderComments";
import {
  notificationLimits,
  type NotificationEvent,
  type NotificationKind,
} from "./notifications";
import { enqueueOwnNotice } from "./perps/notify";
import { logSwitch, onOff } from "./switchLog";
import { getDiscordIdentity } from "./userIdentities";
import { getUser } from "./users";

// 「持仓者发言」提醒（Y15，T37，规则类型 holder_comment）：评论循环（lib/holderComments.ts）新存下的发言，作者持仓
// 不低于用户设的值（默认 $10,000）就通知；勾了「只看聪明钱」时只看聪明钱池里的作者（不看持仓门槛）。每轮评论循环之后
// 看游标（holder_comments.id）之后新存的，零上游；一人一轮至多一条消息，最多列 5 条。
//
// 和 T28、T30、T35、T36 一样，规则存在自己的表 holder_comment_alert_rules（一人一条），不放进 watch_rules：回退到
// 之前的代码时规则解析认不出新类型会让整张规则表读不出来。站点开关 holder_comment_alerts 默认关：关着时只挪游标，用户
// 也不能新开，已排队的也不发。付费档可用。评论是第三方内容：消息里按纯文本引用（去链接、去控制字符；Discord 那份再
// 转义 Markdown），并写明出处。只是研究读数：不进告警台账、战绩、评分、信号总线。

export const HOLDER_COMMENT_ALERTS_KEY = "holder_comment_alerts";
export const HOLDER_COMMENT_ALERT_KIND = "holder_comment";
export const HOLDER_COMMENT_MIN_USD_DEFAULT = 10_000;
export const HOLDER_COMMENT_MIN_USD_MIN = 1_000;
export const HOLDER_COMMENT_MIN_USD_MAX = 1_000_000;
/** 一条消息最多列几条发言；多的写「另有 N 条」。 */
export const HOLDER_COMMENT_LIST_MAX = 5;
/** 消息里引用正文最多这么多字。 */
export const HOLDER_COMMENT_QUOTE_CHARS = 200;
/** 一轮最多看多少条新发言。 */
export const HOLDER_COMMENT_SCAN_MAX = 2_000;
const CURSOR_KEY = "holder_comment_alerts_cursor";
const RUN_KEY = "holder_comment_alerts_run";

// ------------------------------------------------------------------ 站点开关

export function getHolderCommentAlerts(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(HOLDER_COMMENT_ALERTS_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setHolderCommentAlerts(db: DB, on: boolean): void {
  logSwitch(
    db,
    HOLDER_COMMENT_ALERTS_KEY,
    onOff(getHolderCommentAlerts(db)),
    onOff(on),
  );
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(HOLDER_COMMENT_ALERTS_KEY, on ? "1" : "0");
}

// ------------------------------------------------------------------ 规则

export class HolderCommentAlertError extends Error {
  constructor(
    message: string,
    readonly code: "closed" | "tier" | "channel" | "invalid",
  ) {
    super(message);
  }
}

export const HOLDER_COMMENT_CHANNELS = [
  "inbox",
  "telegram",
  "discord",
] as const;
export type HolderCommentChannel = (typeof HOLDER_COMMENT_CHANNELS)[number];

export const HolderCommentAlertInput = z.object({
  minUsd: z
    .number()
    .finite()
    .min(HOLDER_COMMENT_MIN_USD_MIN)
    .max(HOLDER_COMMENT_MIN_USD_MAX)
    .default(HOLDER_COMMENT_MIN_USD_DEFAULT),
  smartOnly: z.boolean().default(false),
  channels: z.array(z.enum(HOLDER_COMMENT_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface HolderCommentAlertRule {
  minUsd: number;
  smartOnly: boolean;
  channels: HolderCommentChannel[];
  active: boolean;
  createdAt: number;
  startsAt: number;
}

function parseChannels(raw: string): HolderCommentChannel[] {
  try {
    const p = z
      .array(z.enum(HOLDER_COMMENT_CHANNELS))
      .safeParse(JSON.parse(raw));
    return p.success && p.data.length ? p.data : ["inbox"];
  } catch {
    return ["inbox"];
  }
}

export function getHolderCommentAlertRule(
  db: DB,
  userId: number,
): HolderCommentAlertRule | null {
  const r = db
    .prepare(
      "SELECT min_usd, smart_only, channels, active, created_at, starts_at FROM holder_comment_alert_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        min_usd: number;
        smart_only: number;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  return {
    minUsd: r.min_usd,
    smartOnly: r.smart_only === 1,
    channels: parseChannels(r.channels),
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/** 存或改。打开时：站点开关开着、账户正常、付费档、选的渠道绑好了。关掉随时可以。 */
export function saveHolderCommentAlertRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): HolderCommentAlertRule {
  const parsed = HolderCommentAlertInput.safeParse(input);
  if (!parsed.success) throw new HolderCommentAlertError("设置不对", "invalid");
  const v = parsed.data;
  const channels = [...new Set(v.channels)];
  if (v.active) {
    if (!getHolderCommentAlerts(db))
      throw new HolderCommentAlertError("持仓者发言提醒还没开放", "closed");
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new HolderCommentAlertError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels)
      throw new HolderCommentAlertError("持仓者发言提醒需要有效会员", "tier");
    if (channels.includes("telegram") && !user.tgChatId)
      throw new HolderCommentAlertError("请先绑定 Telegram", "channel");
    if (channels.includes("discord") && !getDiscordIdentity(db, userId))
      throw new HolderCommentAlertError("请先绑定 Discord", "channel");
  }
  db.prepare(
    `INSERT INTO holder_comment_alert_rules(user_id, min_usd, smart_only, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET min_usd = excluded.min_usd, smart_only = excluded.smart_only,
       channels = excluded.channels, active = excluded.active, starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.minUsd,
    v.smartOnly ? 1 : 0,
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getHolderCommentAlertRule(db, userId)!;
}

export function deleteHolderCommentAlertRule(db: DB, userId: number): boolean {
  return (
    db
      .prepare("DELETE FROM holder_comment_alert_rules WHERE user_id = ?")
      .run(userId).changes > 0
  );
}

// ------------------------------------------------------------------ 一轮

export interface HolderCommentHit {
  id: number;
  createdAt: number;
  readAt: number;
  eventSlug: string;
  title: string;
  conditionId: string | null;
  wallet: string;
  author: string | null;
  body: string;
  positionUsd: number | null;
  outcome: string | null;
  smart: boolean;
}

/** 规则命中：只看聪明钱时看作者在不在池里；否则看持仓门槛。 */
export function ruleMatches(
  rule: Pick<HolderCommentAlertRule, "minUsd" | "smartOnly">,
  h: Pick<HolderCommentHit, "smart" | "positionUsd">,
): boolean {
  if (rule.smartOnly) return h.smart;
  return h.positionUsd != null && h.positionUsd >= rule.minUsd;
}

/** 游标之后新存的发言（按 id 先后）。 */
export function readHolderCommentHits(
  db: DB,
  afterId: number,
  max = HOLDER_COMMENT_SCAN_MAX,
): { hits: HolderCommentHit[]; lastId: number } {
  const rows = db
    .prepare(
      `SELECT h.id, h.created_at, h.read_at, h.event_slug, COALESCE(m.title, h.event_title, h.event_slug) AS title,
              h.condition_id, h.wallet, h.author, h.body, h.position_usd, h.position_outcome, h.smart
         FROM holder_comments h LEFT JOIN market_latest m ON m.condition_id = h.condition_id
        WHERE h.id > ? ORDER BY h.id LIMIT ?`,
    )
    .all(afterId, max) as {
    id: number;
    created_at: number;
    read_at: number;
    event_slug: string;
    title: string;
    condition_id: string | null;
    wallet: string;
    author: string | null;
    body: string;
    position_usd: number | null;
    position_outcome: string | null;
    smart: number;
  }[];
  return {
    hits: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      readAt: r.read_at,
      eventSlug: r.event_slug,
      title: r.title,
      conditionId: r.condition_id,
      wallet: r.wallet,
      author: r.author,
      body: r.body,
      positionUsd: r.position_usd,
      outcome: r.position_outcome,
      smart: r.smart === 1,
    })),
    lastId: rows.length ? rows[rows.length - 1].id : afterId,
  };
}

const usdText = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;
const clean = (v: string, max: number) => {
  const s = stripLinks(v)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : s;
};

/** 「alice（0x12…ab，聪明钱）持有 Yes $12,000」 */
function whoLine(h: HolderCommentHit): string {
  const who = h.author
    ? `${clean(h.author, 40)}（${shortWallet(h.wallet)}${h.smart ? "，聪明钱" : ""}）`
    : `${shortWallet(h.wallet)}${h.smart ? "（聪明钱）" : ""}`;
  const pos =
    h.positionUsd != null && h.positionUsd > 0
      ? `持有${h.outcome ? `「${clean(h.outcome, 40)}」` : ""} ${usdText(h.positionUsd)}`
      : "";
  // 名字后面是全角括号，不再空格；只有地址时空一格。
  return pos ? `${who}${who.endsWith("）") ? "" : " "}${pos}` : who;
}

function hitLines(h: HolderCommentHit, single: boolean): string[] {
  return [
    single ? whoLine(h) : `· ${clean(h.title, 80)}：${whoLine(h)}`,
    `「${clean(h.body, HOLDER_COMMENT_QUOTE_CHARS)}」`,
  ];
}

const FOOTER = `${HOLDER_COMMENT_NOTE}。研究读数，不是交易建议。`;

/** 一条消息：这一轮够门槛的几条发言。 */
export function holderCommentNotice(
  hits: readonly HolderCommentHit[],
  nowSec: number,
): NotificationEvent {
  const base = discordPublicUrl();
  const single = hits.length === 1 ? hits[0] : null;
  const shown = hits.slice(0, HOLDER_COMMENT_LIST_MAX);
  const title = single
    ? `持仓者发言：${clean(single.title, 80)}`
    : `${hits.length} 条持仓者发言`;
  const lines = [
    ...shown.flatMap((h) => hitLines(h, single != null)),
    hits.length > shown.length ? `另有 ${hits.length - shown.length} 条` : null,
  ].filter((l): l is string => l != null);
  const url = base
    ? single?.conditionId
      ? `${base}/market/${encodeURIComponent(single.conditionId)}`
      : `${base}/voices`
    : null;
  return {
    eventKey: `hcomment:${shown
      .map((h) => h.id)
      .join(",")
      .slice(0, 400)}`,
    // 不在 NOTIFICATION_KINDS 里（那张表是 watch_rules 的规则种类，见文件头）。
    kind: HOLDER_COMMENT_ALERT_KIND as unknown as NotificationKind,
    emittedAt: nowSec,
    title,
    content: ["持仓者发言 · 研究读数", ...lines, FOOTER].join("\n"),
    discordContent: composeDiscordResearch(
      {
        head: "持仓者发言 · 研究读数",
        title: single ? clean(single.title, 120) : title,
        lines,
        disclaimer: FOOTER,
      },
      {
        emittedAt: nowSec,
        publicUrl: base,
        url,
        linkLabel: single?.conditionId ? "查看市场" : "查看发言",
      },
    ),
    url,
    conditionId: single?.conditionId ?? null,
    wallets: [...new Set(shown.map((h) => h.wallet))],
    category: null,
    usd: single?.positionUsd ?? null,
    walletCount: null,
    strategyId: null,
  };
}

export interface HolderCommentAlertPassResult {
  skipped: "switch_off" | "first_run" | null;
  scanned: number;
  rules: number;
  notices: number;
}

function eligibleRules(
  db: DB,
  nowSec: number,
): { userId: number; rule: HolderCommentAlertRule }[] {
  const ids = db
    .prepare(
      "SELECT user_id FROM holder_comment_alert_rules WHERE active = 1 ORDER BY created_at, user_id",
    )
    .all() as { user_id: number }[];
  const out: { userId: number; rule: HolderCommentAlertRule }[] = [];
  for (const { user_id } of ids) {
    const user = getUser(db, user_id);
    if (!user || user.status !== "active") continue;
    if (!notificationLimits(db, user_id, nowSec).privateChannels) continue;
    const rule = getHolderCommentAlertRule(db, user_id);
    if (rule?.active) out.push({ userId: user_id, rule });
  }
  return out;
}

function readCursor(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CURSOR_KEY) as { value: string } | undefined;
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function writeCursor(db: DB, id: number): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(CURSOR_KEY, String(id));
}

/** 每轮评论循环之后：游标之后新存的发言，按每条规则筛，一人一轮至多一条消息。 */
export function runHolderCommentAlertPass(
  db: DB,
  nowSec: number,
): HolderCommentAlertPassResult {
  const out: HolderCommentAlertPassResult = {
    skipped: null,
    scanned: 0,
    rules: 0,
    notices: 0,
  };
  const cursor = readCursor(db);
  if (cursor == null || !getHolderCommentAlerts(db)) {
    // 第一次跑、开关关着：只把游标挪到头，开了以后从那一刻往后看（不补发开之前的）。
    const { last } = db
      .prepare("SELECT MAX(id) AS last FROM holder_comments")
      .get() as { last: number | null };
    writeCursor(db, last ?? 0);
    return { ...out, skipped: cursor == null ? "first_run" : "switch_off" };
  }
  const { hits, lastId } = readHolderCommentHits(db, cursor);
  out.scanned = hits.length;
  const rules = eligibleRules(db, nowSec);
  out.rules = rules.length;
  for (const { userId, rule } of rules) {
    // 规则开之后才存下的、发言时间也在规则开之后的。
    const picked = hits.filter(
      (h) =>
        h.readAt > rule.startsAt &&
        h.createdAt > rule.startsAt - 3600 &&
        ruleMatches(rule, h),
    );
    if (
      picked.length &&
      enqueueOwnNotice(
        db,
        userId,
        rule,
        holderCommentNotice(picked, nowSec),
        nowSec,
      )
    )
      out.notices++;
  }
  writeCursor(db, lastId);
  return out;
}

export function recordHolderCommentAlertRun(
  db: DB,
  r: HolderCommentAlertPassResult,
  nowSec: number,
): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

export interface HolderCommentAlertStatus {
  open: boolean;
  rules: number;
  users: number;
  lastRun: (HolderCommentAlertPassResult & { at: number }) | null;
}

export function readHolderCommentAlertStatus(
  db: DB,
  nowSec: number,
): HolderCommentAlertStatus {
  const { n } = db
    .prepare(
      "SELECT COUNT(*) AS n FROM holder_comment_alert_rules WHERE active = 1",
    )
    .get() as { n: number };
  let lastRun: HolderCommentAlertStatus["lastRun"] = null;
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(RUN_KEY) as { value: string } | undefined;
    if (row) lastRun = JSON.parse(row.value);
  } catch {
    lastRun = null;
  }
  return {
    open: getHolderCommentAlerts(db),
    rules: n,
    users: eligibleRules(db, nowSec).length,
    lastRun,
  };
}

export function holderCommentAlertGateText(
  s: HolderCommentAlertStatus,
): string {
  return `开着持仓者发言提醒的 ${s.users} 人（${s.rules} 条规则）`;
}

export function holderCommentAlertLogLine(
  r: HolderCommentAlertPassResult,
): string {
  return r.skipped
    ? `[holder-comment-alerts] pass skipped (${r.skipped})`
    : `[holder-comment-alerts] pass: ${r.scanned} comments scanned, ${r.rules} rules, ${r.notices} notices`;
}
