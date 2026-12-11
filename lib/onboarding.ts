import type { DB } from "./db";

// 首访三步引导(下一轮脑暴 W17):首页一张卡,带新访客走完 ① 加自选 → ② 建个人规则 → ③ 接通推送
// (Telegram、Discord 私信或浏览器推送),并在 /manage 里给出激活率。
//
// 记什么、不记什么:
//   - 没登录的访客一律不记。自选只在访客自己的浏览器里(app/watchlist.ts),服务器看不到。
//   - 登录了的账户,首页卡片挂出来时记一次 shown_at;本机有自选时记 watch_at;点「不再显示」记
//     dismissed_at。都只记第一次。规则和推送渠道不另记,激活率现算(watch_rules、users、
//     user_identities、push_subscriptions)。
//   - 一个账户一行,是账户状态,不按年龄清。

export function initializeOnboardingSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_onboarding (
      user_id INTEGER PRIMARY KEY,
      shown_at INTEGER NOT NULL,
      watch_at INTEGER,
      dismissed_at INTEGER
    );
  `);
}

export const ONBOARDING_EVENTS = ["shown", "watch", "dismiss"] as const;
export type OnboardingEvent = (typeof ONBOARDING_EVENTS)[number];

/** 记一笔(只记第一次)。watch / dismiss 之前没记过 shown 的,shown 同时补上。 */
export function recordOnboarding(
  db: DB,
  userId: number,
  event: OnboardingEvent,
  nowSec: number,
): void {
  db.prepare(
    "INSERT INTO user_onboarding(user_id, shown_at) VALUES(?, ?) ON CONFLICT(user_id) DO NOTHING",
  ).run(userId, nowSec);
  if (event === "watch") {
    db.prepare(
      "UPDATE user_onboarding SET watch_at = ? WHERE user_id = ? AND watch_at IS NULL",
    ).run(nowSec, userId);
  } else if (event === "dismiss") {
    db.prepare(
      "UPDATE user_onboarding SET dismissed_at = ? WHERE user_id = ? AND dismissed_at IS NULL",
    ).run(nowSec, userId);
  }
}

export interface OnboardingState {
  /** 这个账户的规则条数(含暂停的)。 */
  rules: number;
  /** 接通了哪些推送:Telegram(机器人能私信)、Discord 身份、开了浏览器推送的设备数。 */
  telegram: boolean;
  discord: boolean;
  pushDevices: number;
  /** 第二步、第三步做完没有(第一步在浏览器里看)。 */
  ruleDone: boolean;
  channelDone: boolean;
}

export function onboardingState(db: DB, userId: number): OnboardingState {
  const one = (sql: string) => (db.prepare(sql).get(userId) as { n: number }).n;
  const rules = one(
    "SELECT COUNT(*) AS n FROM watch_rules WHERE owner_user_id = ?",
  );
  const telegram =
    one(
      "SELECT COUNT(*) AS n FROM users WHERE id = ? AND tg_chat_id IS NOT NULL",
    ) > 0;
  const discord =
    one(
      "SELECT COUNT(*) AS n FROM user_identities WHERE user_id = ? AND provider = 'discord'",
    ) > 0;
  const pushDevices = one(
    "SELECT COUNT(*) AS n FROM push_subscriptions WHERE owner_user_id = ?",
  );
  return {
    rules,
    telegram,
    discord,
    pushDevices,
    ruleDone: rules > 0,
    channelDone: telegram || discord || pushDevices > 0,
  };
}

// ------------------------------------------------------------------ 激活率(/manage)

/** 一批账户走到了哪一步。 */
export interface ActivationFunnel {
  accounts: number;
  /** 建了至少一条规则。 */
  rule: number;
  /** 接通了推送(Telegram、Discord 或浏览器推送)。 */
  channel: number;
  /** 激活 = 两样都有:有规则,也接通了推送。 */
  activated: number;
  /**
   * 有一条开着的规则勾了外部渠道(Telegram、Discord 私信或浏览器推送)。会员才存得下这样的规则;
   * 会员到期后规则还在,所以这是「设好了」,不是「这一刻推得出去」。
   */
  pushing: number;
}

export interface ActivationCohort extends ActivationFunnel {
  /** 注册在最近几天里;null = 全部账户。 */
  days: number | null;
}

export interface ActivationReport {
  nowSec: number;
  /** 按注册时间分的几批(最近 7 天、30 天、全部),只数状态正常的账户。 */
  cohorts: ActivationCohort[];
  /** 首页卡片:登录了、看到过卡片的账户。 */
  card: ActivationFunnel & {
    /** 本机有自选(第一步)。 */
    watch: number;
    /** 点了「不再显示」。 */
    dismissed: number;
    /** 第一次挂出卡片的时刻(开始记的时刻);null = 还没人看到过。 */
    since: number | null;
  };
}

const COHORT_DAYS: readonly (number | null)[] = [7, 30, null];

interface AccountRow {
  id: number;
  created_at: number;
  rules: number;
  channel: number;
  pushing: number;
}

function funnel(rows: readonly AccountRow[]): ActivationFunnel {
  let rule = 0;
  let channel = 0;
  let activated = 0;
  let pushing = 0;
  for (const r of rows) {
    if (r.rules > 0) rule++;
    if (r.channel > 0) channel++;
    if (r.rules > 0 && r.channel > 0) activated++;
    if (r.pushing > 0) pushing++;
  }
  return { accounts: rows.length, rule, channel, activated, pushing };
}

/** 规则定义里推到外部的渠道(规则的 JSON 里 channels 有 telegram / discord,或者 webPush 为真)。 */
const PUSHING_RULE = `EXISTS (
  SELECT 1 FROM watch_rules r WHERE r.owner_user_id = u.id AND r.active = 1 AND (
    EXISTS (SELECT 1 FROM json_each(r.definition, '$.channels') c WHERE c.value IN ('telegram', 'discord'))
    OR json_extract(r.definition, '$.webPush') = 1
  )
)`;

export function loadActivation(db: DB, nowSec: number): ActivationReport {
  const rows = db
    .prepare(
      `SELECT u.id, u.created_at,
         (SELECT COUNT(*) FROM watch_rules r WHERE r.owner_user_id = u.id) AS rules,
         (u.tg_chat_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.provider = 'discord')
           OR EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.owner_user_id = u.id)) AS channel,
         ${PUSHING_RULE} AS pushing
       FROM users u WHERE u.status = 'active'`,
    )
    .all() as AccountRow[];
  const cohorts = COHORT_DAYS.map((days) => ({
    days,
    ...funnel(
      days == null
        ? rows
        : rows.filter((r) => r.created_at >= nowSec - days * 86_400),
    ),
  }));
  const card = db
    .prepare(
      "SELECT user_id, watch_at, dismissed_at, shown_at FROM user_onboarding",
    )
    .all() as {
    user_id: number;
    watch_at: number | null;
    dismissed_at: number | null;
    shown_at: number;
  }[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = card
    .map((c) => byId.get(c.user_id))
    .filter((r): r is AccountRow => r != null);
  const active = new Set(seen.map((r) => r.id));
  const shown = card.filter((c) => active.has(c.user_id));
  return {
    nowSec,
    cohorts,
    card: {
      ...funnel(seen),
      watch: shown.filter((c) => c.watch_at != null).length,
      dismissed: shown.filter((c) => c.dismissed_at != null).length,
      since: card.length ? Math.min(...card.map((c) => c.shown_at)) : null,
    },
  };
}
