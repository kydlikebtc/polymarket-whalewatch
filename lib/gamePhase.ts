// 体育相位(第二轮 U13,2026-11-04):告警卡片、扫描器和对外 bus[] 标「赛前 / 赛中」——
// 这一笔成交(或这一条告警)落在开赛之前,还是开赛之后。
//
// 本文件是纯函数,浏览器端也能用;读本地缓存的那一半在 lib/gamePhaseRead.ts。
//
// 口径(lib/gamePhaseRead.ts 照此判):
//  - 开赛时刻只认市场自己的 gameStartTime(gamma 市场元数据 2026-09-23 起就带着,零新增
//    上游)。**不退** eventStartTime:那是事件的开始,冠军盘这类长期盘的事件从赛季或赛会
//    第一天算起,退过去会把一整季的成交都标成「赛中」。赛前 / 滚球巨鲸两档缺
//    gameStartTime 时会退 eventStartTime(lib/gamma.ts marketStartTs),所以少数市场那
//    两档切了、这里不标 —— 宁可少标,不标错。
//  - 只标体育和电竞:gameStartTime 不是体育专属(2026-09-24 抽样头部 500 个活跃市场,
//    有 38 个非体育市场也带)。判据见 isSportsMarket。
//  - 「赛中」就是开赛之后。上游只给开赛时刻、不给终场时刻,终场之后、结算之前的成交也
//    记在赛中,所以展示时一律带上开赛多久,读者自己看得出比赛大概打完没有。
//  - 与赛前 / 滚球巨鲸的 phase 护栏同一条界线(lib/follow.ts phaseVerdict):
//    ts < 开赛 = 赛前,其余 = 赛中。

/** 开放集:今天只有这两个值,消费方遇到别的值当「不知道」。 */
export type GamePhase = "pregame" | "inplay";

export interface GamePhaseFact {
  phase: GamePhase;
  /** 开赛时刻(unix 秒),gamma 市场的 gameStartTime。 */
  startTs: number;
}

/**
 * 体育 / 电竞的分类名。一级(lib/gamma.ts PRIMARY_CATEGORIES 里的 Sports、Esports)
 * 加二级白名单里的联赛和项目:事件标签里没有一级大类时,一级会落到第一个标签上
 * (比如只有「NBA」),所以联赛名也要认。
 */
const SPORTS_LABELS = new Set([
  "Sports",
  "Esports",
  "NBA",
  "WNBA",
  "NFL",
  "MLB",
  "NHL",
  "Soccer",
  "Tennis",
  "Golf",
  "Boxing",
  "MMA",
  "UFC",
  "F1",
  "Formula 1",
  "Cricket",
  "Rugby",
  "College Football",
  "College Basketball",
  "CS2",
  "League of Legends",
  "Dota 2",
  "Valorant",
]);

/**
 * 这个市场算不算体育 / 电竞:事件的一级或二级分类在上面的名单里,或者 gamma 给它的
 * 费率类型是体育费率(sports_fees_v2 这一类,市场元数据同一个响应里就有)。两样都
 * 不知道 → false,不标。
 */
export function isSportsMarket(
  category: string | null | undefined,
  subcategory: string | null | undefined,
  feeType: string | null | undefined,
): boolean {
  if (category && SPORTS_LABELS.has(category)) return true;
  if (subcategory && SPORTS_LABELS.has(subcategory)) return true;
  return typeof feeType === "string" && feeType.startsWith("sports_");
}

/** ts 在开赛之前 → pregame,其余 → inplay;开赛时刻或 ts 不可用 → null。 */
export function phaseAt(
  startTs: number | null | undefined,
  ts: number | null | undefined,
): GamePhase | null {
  if (startTs == null || !Number.isFinite(startTs)) return null;
  if (ts == null || !Number.isFinite(ts)) return null;
  return ts < startTs ? "pregame" : "inplay";
}

export type PhaseSpanUnit = "min" | "h" | "d";

/**
 * 距开赛(或开赛后)多久的读法,只看绝对值:不到 1 小时写分钟(至少 1 分钟),
 * 不到 48 小时写小时(一位小数,整数不带 .0),再往上写天(取整)。告警卡、扫描器、
 * Telegram 和 Discord 共用这一把尺。
 */
export function phaseSpan(sec: number): { unit: PhaseSpanUnit; n: number } {
  const s = Math.abs(sec);
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return { unit: "min", n: m };
  const h = Math.round(s / 360) / 10;
  if (h < 48) return { unit: "h", n: h };
  return { unit: "d", n: Math.round(s / 86_400) };
}

/** 中文消息里的「2.5 小时」「40 分钟」「3 天」(Telegram、Discord 这类纯文本出口)。 */
export function phaseSpanZh(sec: number): string {
  const { unit, n } = phaseSpan(sec);
  return unit === "min" ? `${n} 分钟` : unit === "h" ? `${n} 小时` : `${n} 天`;
}

/** 「赛前 2.5 小时」「赛中 40 分钟」:ts 是成交或告警的时刻。 */
export function phaseTextZh(fact: GamePhaseFact, ts: number): string {
  const word = fact.phase === "pregame" ? "赛前" : "赛中";
  return `${word} ${phaseSpanZh(ts - fact.startTs)}`;
}

/** 「11-04 19:00 UTC」:纯文本出口写开赛时刻用(Telegram 没有本地时间)。 */
export function kickoffUtc(startTs: number): string {
  const iso = new Date(startTs * 1000).toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * Telegram 告警卡上的一行:「🏟 赛前 2.5 小时 · 开赛 11-04 19:00 UTC」。不含任何
 * 外来字符串,HTML 消息里直接放。没有相位 → null,这一行不出。
 */
export function gamePhaseLine(
  fact: GamePhaseFact | null | undefined,
  ts: number,
): string | null {
  if (!fact) return null;
  return `🏟 ${phaseTextZh(fact, ts)} · 开赛 ${kickoffUtc(fact.startTs)}`;
}
