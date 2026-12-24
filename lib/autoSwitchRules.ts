import { AUTO_ACTOR, type SwitchChange } from "./switchLog";

// 哪些开关自己开、自己关，按什么规矩（R10，2026-12-24）。纯规则，管理页也引；读库和翻开关在
// lib/autoSwitch.ts。
//
// 默认关着、等人看数据再开的开关一直没人开。改成：每日读数（lib/gateDaily.ts）连续几天达标就自己打开，
// 出现异常自己关回去，每次变动发一条运维消息。
//
// - 收费的、对外说话的（公开一个新说法、点名、把别人的话转给用户）、要人看准不准的，仍然只由运营者手动开。
// - 运营者手动关过的，自动不再打开；运营者手动开着的，出了异常只提醒，不替他关。

export const AUTO_RULES = {
  /** 每日读数连续这么多个 UTC 日「可以开」。 */
  streakDays: 3,
  /** 自动关回去以后，这么多天内不再打开。 */
  cooldownDays: 14,
  /** 引擎启动不满这么久不翻开关：刚重启时读数不全。 */
  minUpSec: 3_600,
  /** 多久看一次异常。 */
  checkEverySec: 300,
  /** 一个人一天收到同一种提醒超过这么多条，算失控。 */
  floodPerUser: 200,
  /** 永续爆仓：按现在的门槛近 7 天会发的条数超过这个，就先别开（开着就关）。 */
  liqAlertsPer7d: 140,
} as const;

/** 归自动管的开关。顺序就是先后：一天最多开一个，出了问题才知道是哪一个。 */
export const AUTO_SWITCH_IDS = [
  "order_push",
  "ability_list_live",
  "segment_push",
  "my_position_exit",
  "new_market_alerts",
  "ladder_alerts",
  "perps_funding_alerts",
  "perps_whale_alerts",
  "perps_liq_alerts",
  "small_only_push",
  "event_merge",
  "build_accum",
] as const;
export type AutoSwitchId = (typeof AUTO_SWITCH_IDS)[number];

export const isAutoSwitch = (id: string): id is AutoSwitchId =>
  (AUTO_SWITCH_IDS as readonly string[]).includes(id);

/** 只能手动开的开关和原因。 */
export const MANUAL_ONLY: Readonly<Record<string, string>> = {
  main_basis: "换的是公开战绩的口径",
  verdict_push: "是对外的参考意见",
  settle_risk_public: "是对外的说法",
  index_fresh_public: "是对外的说法",
  same_entity_public: "会点名钱包",
  overview_outlets: "是对外发言",
  holder_comment_alerts: "转发的是别人的话",
  hedge_tag: "标得准不准要人看",
  ai_explain: "要花钱",
  api_business_open: "涉及收费",
  api_free_keys_open: "涉及 API 套餐",
  web_push: "要在服务器上配置",
};

/** auto 归自动管；manual 运营者点了「只手动」；held 运营者手动关过，自动不再碰。 */
export type AutoMode = "auto" | "manual" | "held";

export interface AutoModeSetting {
  mode: "auto" | "manual";
  at: number;
}

const ON_WORDS = new Set(["开", "推送中"]);
export const isOnWord = (w: string): boolean => ON_WORDS.has(w);

export function autoModeOf(
  setting: AutoModeSetting | undefined,
  last: SwitchChange | undefined,
): AutoMode {
  if (setting?.mode === "manual") return "manual";
  if (
    last &&
    last.actor !== AUTO_ACTOR &&
    !isOnWord(last.to) &&
    last.at > (setting?.at ?? 0)
  )
    return "held";
  return "auto";
}

/** 自动关回去之后还要等几天；不在冷却期是 0。 */
export function cooldownLeft(
  last: SwitchChange | undefined,
  nowSec: number,
): number {
  if (!last || last.actor !== AUTO_ACTOR || isOnWord(last.to)) return 0;
  const left = last.at + AUTO_RULES.cooldownDays * 86_400 - nowSec;
  return left > 0 ? Math.ceil(left / 86_400) : 0;
}

/** 到 today 为止连续几天达标；中间缺一天就断。history 是每天的结论。 */
export function readyStreak(
  history: readonly { day: string; verdicts: Record<string, string> }[],
  id: string,
  today: string,
): number {
  const by = new Map(history.map((h) => [h.day, h.verdicts[id]]));
  const start = Date.parse(`${today}T00:00:00Z`);
  let n = 0;
  while (
    by.get(new Date(start - n * 86_400_000).toISOString().slice(0, 10)) ===
    "ready"
  )
    n++;
  return n;
}

/** GET /api/admin/gate-daily 带的那一份，管理页「开关总表」用。 */
export interface AutoSwitchRow {
  id: AutoSwitchId;
  on: boolean;
  mode: AutoMode;
  /** 现在是自动开着的（异常会自动关）。 */
  byAuto: boolean;
  /** 一句话：下一步会怎样。 */
  note: string;
}

export interface AutoSwitchStatus {
  paused: boolean;
  /** 有没有收运维消息的 Telegram 目标；没有就不自动开（开了也没人知道）。 */
  outlet: boolean;
  rows: AutoSwitchRow[];
}
