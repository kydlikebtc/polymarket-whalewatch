import { z } from "zod";
import type { DB } from "./db";
import { discordPublicUrl } from "./discordConfig";
import { NEW_MARKET_WINDOW_SEC } from "./newMarkets";
import {
  notificationLimits,
  type NotificationEvent,
  type NotificationKind,
} from "./notifications";
import { enqueueOwnNotice } from "./perps/notify";
import { logSwitch, onOff } from "./switchLog";
import { getDiscordIdentity } from "./userIdentities";
import { getUser } from "./users";

// 「新盘首批大单」提醒（Y13，T36，规则类型 new_market_whale）：新盘上线后 24 小时内，本站告警门槛以上的大单
// （large / smart，和首页大单流同一份）金额不低于用户设的值（默认 $10,000）就通知；同一个用户、同一个新盘只通知一次
// （「首批」）。每 5 分钟看一次这之后新进的告警（游标 = alerts.id），零上游。新盘来自 lib/newMarkets.ts 的 WebSocket。
//
// 和 T28、T30、T35 一样，规则存在自己的表 new_market_alert_rules（一人一条），不放进 watch_rules：回退到之前的代码时
// 规则解析认不出新类型会让整张规则表读不出来。站点开关 new_market_alerts 默认关：关着时只挪游标，用户也不能新开，
// 已排队的也不发。付费档可用（和别的外发通知一样）。只是研究读数：不进告警台账、战绩、评分、信号总线。

export const NEW_MARKET_ALERTS_KEY = "new_market_alerts";
export const NEW_MARKET_ALERT_KIND = "new_market_whale";
export const NEW_MARKET_MIN_USD_DEFAULT = 10_000;
export const NEW_MARKET_MIN_USD_MIN = 1_000;
export const NEW_MARKET_MIN_USD_MAX = 1_000_000;
/** 一条消息最多列几个新盘；多的写「另有 N 个」。 */
export const NEW_MARKET_LIST_MAX = 5;
/** 一轮最多看多少条新告警（引擎停了很久再起来时不一口气补完：游标照样挪到头）。 */
export const NEW_MARKET_SCAN_MAX = 2_000;
const CURSOR_KEY = "new_market_alerts_cursor";
const RUN_KEY = "new_market_alerts_run";
/** 「同一个新盘只通知一次」往回查多久（新盘窗口 24 小时，留一倍余量）。 */
const ONCE_LOOKBACK_SEC = 2 * NEW_MARKET_WINDOW_SEC;

// ------------------------------------------------------------------ 站点开关

export function getNewMarketAlerts(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(NEW_MARKET_ALERTS_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setNewMarketAlerts(db: DB, on: boolean, actor?: string): void {
  logSwitch(
    db,
    NEW_MARKET_ALERTS_KEY,
    onOff(getNewMarketAlerts(db)),
    onOff(on),
    actor,
  );
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(NEW_MARKET_ALERTS_KEY, on ? "1" : "0");
}

// ------------------------------------------------------------------ 规则

export class NewMarketAlertError extends Error {
  constructor(
    message: string,
    readonly code: "closed" | "tier" | "channel" | "invalid",
  ) {
    super(message);
  }
}

export const NEW_MARKET_CHANNELS = ["inbox", "telegram", "discord"] as const;
export type NewMarketChannel = (typeof NEW_MARKET_CHANNELS)[number];

export const NewMarketAlertInput = z.object({
  minUsd: z
    .number()
    .finite()
    .min(NEW_MARKET_MIN_USD_MIN)
    .max(NEW_MARKET_MIN_USD_MAX)
    .default(NEW_MARKET_MIN_USD_DEFAULT),
  channels: z.array(z.enum(NEW_MARKET_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface NewMarketAlertRule {
  minUsd: number;
  channels: NewMarketChannel[];
  active: boolean;
  createdAt: number;
  startsAt: number;
}

function parseChannels(raw: string): NewMarketChannel[] {
  try {
    const p = z.array(z.enum(NEW_MARKET_CHANNELS)).safeParse(JSON.parse(raw));
    return p.success && p.data.length ? p.data : ["inbox"];
  } catch {
    return ["inbox"];
  }
}

export function getNewMarketAlertRule(
  db: DB,
  userId: number,
): NewMarketAlertRule | null {
  const r = db
    .prepare(
      "SELECT min_usd, channels, active, created_at, starts_at FROM new_market_alert_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        min_usd: number;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  return {
    minUsd: r.min_usd,
    channels: parseChannels(r.channels),
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/** 存或改。打开时：站点开关开着、账户正常、付费档、选的渠道绑好了。关掉随时可以。 */
export function saveNewMarketAlertRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): NewMarketAlertRule {
  const parsed = NewMarketAlertInput.safeParse(input);
  if (!parsed.success) throw new NewMarketAlertError("设置不对", "invalid");
  const v = parsed.data;
  const channels = [...new Set(v.channels)];
  if (v.active) {
    if (!getNewMarketAlerts(db))
      throw new NewMarketAlertError("新盘首批大单提醒还没开放", "closed");
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new NewMarketAlertError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels)
      throw new NewMarketAlertError("新盘首批大单提醒需要有效会员", "tier");
    if (channels.includes("telegram") && !user.tgChatId)
      throw new NewMarketAlertError("请先绑定 Telegram", "channel");
    if (channels.includes("discord") && !getDiscordIdentity(db, userId))
      throw new NewMarketAlertError("请先绑定 Discord", "channel");
  }
  db.prepare(
    `INSERT INTO new_market_alert_rules(user_id, min_usd, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET min_usd = excluded.min_usd, channels = excluded.channels,
       active = excluded.active, starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.minUsd,
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getNewMarketAlertRule(db, userId)!;
}

export function deleteNewMarketAlertRule(db: DB, userId: number): boolean {
  return (
    db
      .prepare("DELETE FROM new_market_alert_rules WHERE user_id = ?")
      .run(userId).changes > 0
  );
}

// ------------------------------------------------------------------ 一轮

/** 新盘上线 24 小时内的一笔大单。 */
export interface NewMarketHit {
  alertId: number;
  ts: number;
  conditionId: string;
  title: string;
  eventSlug: string | null;
  firstSeen: number;
  usd: number;
  wallet: string | null;
  side: "BUY" | "SELL" | null;
  outcome: string | null;
  price: number | null;
  smart: boolean;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const clean = (v: string) =>
  v
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

/** 游标之后进来的、落在新盘上线 24 小时内的大单（按告警 id 先后）。 */
export function readNewMarketHits(
  db: DB,
  afterId: number,
  max = NEW_MARKET_SCAN_MAX,
): { hits: NewMarketHit[]; lastId: number } {
  const rows = db
    .prepare(
      `SELECT a.id, a.type, a.payload, a.created_at, n.condition_id, n.question, n.slug, n.event_slug, n.first_seen
         FROM (SELECT id, type, payload, created_at FROM alerts
                WHERE id > ? AND type IN ('large', 'smart') ORDER BY id LIMIT ?) a
         JOIN new_markets n
           ON n.condition_id = lower(CASE WHEN json_valid(a.payload) THEN json_extract(a.payload, '$.conditionId') END)
        WHERE a.created_at >= n.first_seen AND a.created_at < n.first_seen + ?
        ORDER BY a.id`,
    )
    .all(afterId, max, NEW_MARKET_WINDOW_SEC) as {
    id: number;
    type: string;
    payload: string;
    created_at: number;
    condition_id: string;
    question: string | null;
    slug: string | null;
    event_slug: string | null;
    first_seen: number;
  }[];
  const { last } = db
    .prepare(
      "SELECT MAX(id) AS last FROM (SELECT id FROM alerts WHERE id > ? AND type IN ('large', 'smart') ORDER BY id LIMIT ?)",
    )
    .get(afterId, max) as { last: number | null };
  const hits: NewMarketHit[] = [];
  for (const r of rows) {
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    const size = num(p.size);
    const price = num(p.price);
    if (size == null || price == null) continue;
    hits.push({
      alertId: r.id,
      ts: r.created_at,
      conditionId: r.condition_id,
      title: r.question ?? r.slug ?? r.condition_id,
      eventSlug: r.event_slug,
      firstSeen: r.first_seen,
      usd: size * price,
      wallet:
        typeof p.proxyWallet === "string" ? p.proxyWallet.toLowerCase() : null,
      side: p.side === "BUY" || p.side === "SELL" ? p.side : null,
      outcome: typeof p.outcome === "string" ? p.outcome : null,
      price: price > 0 && price <= 1 ? price : null,
      smart: r.type === "smart",
    });
  }
  return { hits, lastId: last ?? afterId };
}

const usdText = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const afterText = (sec: number) =>
  sec < 3600
    ? `${Math.max(1, Math.round(sec / 60))} 分钟`
    : `${Math.round(sec / 3600)} 小时`;
const shortWallet = (w: string | null) =>
  w ? `${w.slice(0, 6)}…${w.slice(-4)}` : "某钱包";

function hitLine(h: NewMarketHit): string {
  const act = h.side === "SELL" ? "卖出" : "买入";
  const px = h.price != null ? ` @ ${Number((h.price * 100).toFixed(1))}¢` : "";
  return `上线 ${afterText(h.ts - h.firstSeen)}后 ${shortWallet(h.wallet)}${h.smart ? "（聪明钱）" : ""} ${act}${h.outcome ? `「${clean(h.outcome)}」` : ""} ${usdText(h.usd)}${px}`;
}

const cidKey = (cid: string) => cid.slice(0, 18);

/** 一条消息：这一轮够门槛、这个用户还没收过的几个新盘，每个新盘列它这一轮最早的一笔。 */
export function newMarketNotice(
  hits: readonly NewMarketHit[],
  nowSec: number,
): NotificationEvent {
  const base = discordPublicUrl();
  const single = hits.length === 1 ? hits[0] : null;
  const shown = hits.slice(0, NEW_MARKET_LIST_MAX);
  const title = single
    ? `新盘首批大单 ${usdText(single.usd)}：${clean(single.title)}`
    : `${hits.length} 个新盘出现首批大单`;
  const content = [
    "新盘首批大单 · 研究读数",
    ...shown.map((h) =>
      single ? hitLine(h) : `· ${clean(h.title)}：${hitLine(h)}`,
    ),
    hits.length > shown.length ? `另有 ${hits.length - shown.length} 个` : null,
    "新盘是本站从 Polymarket 实时推送里看到上线的市场，大单是本站告警门槛以上的成交；同一个新盘只提醒一次。研究读数，不是交易建议。",
  ]
    .filter((l): l is string => l != null)
    .join("\n");
  return {
    eventKey: `newmkt:${hits
      .map((h) => cidKey(h.conditionId))
      .sort()
      .join(",")
      .slice(0, 400)}:${Math.floor(nowSec / 300) * 300}`,
    // 不在 NOTIFICATION_KINDS 里（那张表是 watch_rules 的规则种类，见文件头）。
    kind: NEW_MARKET_ALERT_KIND as unknown as NotificationKind,
    emittedAt: nowSec,
    title,
    content,
    url: base ? `${base}/new` : null,
    conditionId: single?.conditionId ?? null,
    wallets: [
      ...new Set(
        shown.map((h) => h.wallet).filter((w): w is string => w != null),
      ),
    ],
    category: null,
    usd: single?.usd ?? null,
    walletCount: null,
    strategyId: null,
  };
}

function alreadySent(
  db: DB,
  userId: number,
  cid: string,
  nowSec: number,
): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM user_notifications WHERE owner_user_id = ? AND kind = ? AND instr(event_key, ?) > 0 AND emitted_at > ? LIMIT 1",
      )
      .get(
        userId,
        NEW_MARKET_ALERT_KIND,
        cidKey(cid),
        nowSec - ONCE_LOOKBACK_SEC,
      ) != null
  );
}

export interface NewMarketAlertPassResult {
  skipped: "switch_off" | "first_run" | null;
  scanned: number;
  hits: number;
  rules: number;
  notices: number;
}

function eligibleRules(
  db: DB,
  nowSec: number,
): { userId: number; rule: NewMarketAlertRule }[] {
  const ids = db
    .prepare(
      "SELECT user_id FROM new_market_alert_rules WHERE active = 1 ORDER BY created_at, user_id",
    )
    .all() as { user_id: number }[];
  const out: { userId: number; rule: NewMarketAlertRule }[] = [];
  for (const { user_id } of ids) {
    const user = getUser(db, user_id);
    if (!user || user.status !== "active") continue;
    if (!notificationLimits(db, user_id, nowSec).privateChannels) continue;
    const rule = getNewMarketAlertRule(db, user_id);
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

/** 每 5 分钟：游标之后的新告警里落在新盘上的，按每条规则的门槛筛，一个新盘一人一次，一人一轮至多一条消息。 */
export function runNewMarketAlertPass(
  db: DB,
  nowSec: number,
): NewMarketAlertPassResult {
  const out: NewMarketAlertPassResult = {
    skipped: null,
    scanned: 0,
    hits: 0,
    rules: 0,
    notices: 0,
  };
  const cursor = readCursor(db);
  if (cursor == null || !getNewMarketAlerts(db)) {
    // 第一次跑、开关关着：只把游标挪到头，开了以后从那一刻往后看（不补发开之前的）。
    const { last } = db.prepare("SELECT MAX(id) AS last FROM alerts").get() as {
      last: number | null;
    };
    writeCursor(db, last ?? 0);
    return { ...out, skipped: cursor == null ? "first_run" : "switch_off" };
  }
  const { hits, lastId } = readNewMarketHits(db, cursor);
  out.scanned = lastId - cursor;
  out.hits = hits.length;
  const rules = eligibleRules(db, nowSec);
  out.rules = rules.length;
  for (const { userId, rule } of rules) {
    const firstPerMarket = new Map<string, NewMarketHit>();
    for (const h of hits) {
      if (h.ts < rule.startsAt) continue;
      if (h.usd < rule.minUsd) continue;
      if (firstPerMarket.has(h.conditionId)) continue;
      if (alreadySent(db, userId, h.conditionId, nowSec)) continue;
      firstPerMarket.set(h.conditionId, h);
    }
    const picked = [...firstPerMarket.values()];
    if (
      picked.length &&
      enqueueOwnNotice(
        db,
        userId,
        rule,
        newMarketNotice(picked, nowSec),
        nowSec,
      )
    )
      out.notices++;
  }
  writeCursor(db, lastId);
  return out;
}

export function recordNewMarketAlertRun(
  db: DB,
  r: NewMarketAlertPassResult,
  nowSec: number,
): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

export interface NewMarketAlertStatus {
  open: boolean;
  rules: number;
  users: number;
  lastRun: (NewMarketAlertPassResult & { at: number }) | null;
}

export function readNewMarketAlertStatus(
  db: DB,
  nowSec: number,
): NewMarketAlertStatus {
  const { n } = db
    .prepare(
      "SELECT COUNT(*) AS n FROM new_market_alert_rules WHERE active = 1",
    )
    .get() as { n: number };
  let lastRun: NewMarketAlertStatus["lastRun"] = null;
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(RUN_KEY) as { value: string } | undefined;
    if (row) lastRun = JSON.parse(row.value);
  } catch {
    lastRun = null;
  }
  return {
    open: getNewMarketAlerts(db),
    rules: n,
    users: eligibleRules(db, nowSec).length,
    lastRun,
  };
}

export function newMarketAlertGateText(s: NewMarketAlertStatus): string {
  return `开着新盘首批大单提醒的 ${s.users} 人（${s.rules} 条规则）`;
}

export function newMarketAlertLogLine(r: NewMarketAlertPassResult): string {
  return r.skipped
    ? `[new-market-alerts] pass skipped (${r.skipped})`
    : `[new-market-alerts] pass: ${r.scanned} alerts scanned, ${r.hits} on new markets, ${r.rules} rules, ${r.notices} notices`;
}
