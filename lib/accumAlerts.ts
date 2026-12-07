import { aggregate } from "./accumulate";
import { lookupWallets, type PoolStatus } from "./bigWinners";
import type { DB } from "./db";
import { gamePhaseLine, type GamePhaseFact } from "./gamePhase";
import { readGamePhases } from "./gamePhaseRead";
import { RESEARCH_FOOTER, RESEARCH_LABEL } from "./researchCopy";
import { isPermanentSendError } from "./telegram";
import { cents, esc, short, urlSeg, usd, usdCompact } from "./tgFormat";
import { latestPriceByAsset } from "./trades";
import type { Trade } from "./types";

// 拆单累计过档(第二轮 U12,2026-11-05)。README 路线图上挂得最久的一条:拆单榜
// (/accumulation)只在有人打开页面时才算,引擎不知道有人在拆单建仓。这里让引擎每轮
// 自己看一遍,过了金额档就记一条、推一条。
//
// 零新增上游:成交就是 consensus 循环每 5 分钟已经抓的那个 6 小时、单笔 ≥$2k 的深窗口
// (和同批出生一样只用这个窗口,不自己 fetch);钱包读数(白名单 / 池内 / 候选、已知
// 做市)读本地表。
//
// 口径和拆单榜同一套(lib/accumulate.aggregate):同一钱包、同一市场、同一结果,窗口里
// 至少 3 笔买入、每一笔都不到 $10k(到了 $10k 那一笔本身就会进大额告警,这里不重复)、
// 买入至少是卖出的 1.5 倍,金额按留存成本(留存净股数 × 买入均价)算,不是买减卖的
// 现金流。对冲嫌疑、做市嫌疑(买卖来回切换)和已知做市钱包(交易过 ≥1000 个市场)不记。
//
// 过档去重:档是 $25k / $50k / $100k / $250k。同一钱包、市场、结果第一次过档记一条;
// 24 小时内只有升到更高一档才再记;上一条过去 24 小时以后,窗口里又攒够了一档就算新的
// 一轮。判断和写入在一个 IMMEDIATE 事务里,嵌入式引擎和独立 worker 共用一个库时不会
// 双推。
//
// kyd 的口径(第二轮规划 U12 的推荐项,2026-11-05 按它做):先推 Telegram、单独标注,
// 不进 /record,攒 30 天前向记录再定进不进。所以:
//   - 不写 alerts 表(那张表喂战绩、信号总线、记分卡、大赢家回溯),记在自己的
//     accum_alerts 里,留 180 天;每一行带过档那一刻的留存成本、买入均价和窗口里最后
//     一笔的价格,事后拿结算和历史价格就能算前向结果,不用现在就去打上游;
//   - Telegram 是新的投递类型 accumulation,默认关;个人规则多一类研究读数「拆单累计」;
//   - 每条推送开头写「研究读数，不是信号」,结尾写不进战绩。

/** 留存成本的档(美元)。最低一档就是记录门槛。 */
export const ACCUM_TIERS = [25_000, 50_000, 100_000, 250_000] as const;

export const ACCUM_RULES = {
  /** 口径版本:档或判定条件改了就加一,前向记录按它分开算。 */
  version: 1,
  minBuyCount: 3,
  /** 每一笔买入都要低于它(单笔大额告警的线)。 */
  splitCeilingUsd: 10_000,
  /** 同一钱包、市场、结果:上一条之后多久内只在升档时再记。 */
  rearmHours: 24,
  /** 一轮最多逐条推几条;其余照记,发一条汇总。 */
  pushCap: 8,
  /** accum_alerts 留多久(前向记录至少要 30 天,留出余量)。 */
  keepDays: 180,
} as const;

/** 窗口的默认值,与 worker/embeddedEngine.ts 的 consensus 循环一致(调用方会传真值)。 */
const DEFAULT_WINDOW_SEC = 6 * 3600;
const DEFAULT_FLOOR_USD = 2_000;

/** 留存成本落在哪一档:不到最低一档为 null。 */
export function accumTier(
  exposureUsd: number,
  tiers: readonly number[] = ACCUM_TIERS,
): number | null {
  let hit: number | null = null;
  for (const t of tiers) if (exposureUsd >= t) hit = t;
  return hit;
}

export interface AccumCandidate {
  /** 小写。 */
  wallet: string;
  /** 小写。 */
  conditionId: string;
  outcomeIndex: number;
  outcome: string;
  /** 这个结果的 token;窗口里取不到为 null。 */
  asset: string | null;
  title: string;
  slug: string;
  eventSlug: string;
  tierUsd: number;
  /** 留存成本 = 留存净股数 × 买入均价。 */
  exposureUsd: number;
  buyUsd: number;
  sellUsd: number;
  buyCount: number;
  maxBuyUsd: number;
  avgBuyPrice: number;
  firstTs: number;
  lastTs: number;
  /**
   * 从哪来:不写是近 6 小时窗口里的拆单(原来的那一种);"build" 是建仓层跨小时、跨天串起来的
   * (lib/orders/buildAccum.ts,开关 buildAccum 打开才有)。那时 buyCount 是合单张数,windowSec
   * 是首笔到末笔的时长。
   */
  source?: "build";
}

/**
 * 纯检测:窗口成交 → 过了最低一档的拆单组,对冲嫌疑和做市嫌疑去掉,留存成本大的在前。
 * 已知做市钱包要查本地表,由 runAccumCycle 再筛一道。
 */
export function detectAccumCandidates(trades: Trade[]): AccumCandidate[] {
  const groups = aggregate(trades, {
    minNetUsd: ACCUM_TIERS[0],
    minBuyCount: ACCUM_RULES.minBuyCount,
    splitCeiling: ACCUM_RULES.splitCeilingUsd,
  });
  const assets = new Map<string, string>();
  for (const t of trades) {
    assets.set(`${t.conditionId.toLowerCase()}:${t.outcomeIndex}`, t.asset);
  }
  const out: AccumCandidate[] = [];
  for (const g of groups) {
    if (g.hedgeSuspect || g.mmSuspect) continue;
    const tierUsd = accumTier(g.exposureUsd);
    if (tierUsd == null) continue;
    const conditionId = g.conditionId.toLowerCase();
    out.push({
      wallet: g.wallet.toLowerCase(),
      conditionId,
      outcomeIndex: g.outcomeIndex,
      outcome: g.outcome,
      asset: assets.get(`${conditionId}:${g.outcomeIndex}`) ?? null,
      title: g.title,
      slug: g.slug,
      eventSlug: g.eventSlug,
      tierUsd,
      exposureUsd: g.exposureUsd,
      buyUsd: g.buyUsd,
      sellUsd: g.sellUsd,
      buyCount: g.buyCount,
      maxBuyUsd: g.maxSingleBuyUsd,
      avgBuyPrice: g.avgBuyPrice,
      firstTs: g.firstTs,
      lastTs: g.lastTs,
    });
  }
  out.sort((a, b) => b.exposureUsd - a.exposureUsd);
  return out;
}

/** 建仓层串起来的候选:windowSec 是首笔到末笔的时长。 */
export interface BuildAccumCandidate extends AccumCandidate {
  source: "build";
  windowSec: number;
}

/** accum_alerts 的一行。 */
export interface AccumAlert extends AccumCandidate {
  id: number;
  /** 窗口里这个结果最后一笔成交的价格(过档那一刻能看到的「现价」)。 */
  priceAt: number | null;
  walletStatus: PoolStatus;
  /** 窗口被分页上限截断时实际覆盖的秒数;没截断为 null。 */
  coveredSec: number | null;
  windowSec: number;
  floorUsd: number;
  ruleVersion: number;
  createdAt: number;
}

interface Row {
  id: number;
  wallet: string;
  condition_id: string;
  outcome_index: number;
  outcome: string | null;
  asset: string | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  tier_usd: number;
  exposure_usd: number;
  buy_usd: number;
  sell_usd: number;
  buy_count: number;
  max_buy_usd: number;
  avg_buy_price: number;
  price_at: number | null;
  first_ts: number;
  last_ts: number;
  wallet_status: string | null;
  covered_sec: number | null;
  window_sec: number;
  floor_usd: number;
  rule_version: number;
  created_at: number;
  source: string | null;
}

const STATUSES: ReadonlySet<string> = new Set([
  "whitelist",
  "pool",
  "candidate",
  "none",
]);

function fromRow(r: Row): AccumAlert {
  return {
    id: r.id,
    wallet: r.wallet,
    conditionId: r.condition_id,
    outcomeIndex: r.outcome_index,
    outcome: r.outcome ?? "",
    asset: r.asset,
    title: r.title ?? "",
    slug: r.slug ?? "",
    eventSlug: r.event_slug ?? "",
    tierUsd: r.tier_usd,
    exposureUsd: r.exposure_usd,
    buyUsd: r.buy_usd,
    sellUsd: r.sell_usd,
    buyCount: r.buy_count,
    maxBuyUsd: r.max_buy_usd,
    avgBuyPrice: r.avg_buy_price,
    priceAt: r.price_at,
    firstTs: r.first_ts,
    lastTs: r.last_ts,
    walletStatus: (r.wallet_status && STATUSES.has(r.wallet_status)
      ? r.wallet_status
      : "none") as PoolStatus,
    coveredSec: r.covered_sec,
    windowSec: r.window_sec,
    floorUsd: r.floor_usd,
    ruleVersion: r.rule_version,
    createdAt: r.created_at,
    // 窗口里的那一种不带这个字段:开关关着时页面接口逐字节不变。
    ...(r.source === "build" ? { source: "build" as const } : {}),
  };
}

const COLUMNS =
  "id, wallet, condition_id, outcome_index, outcome, asset, title, slug, event_slug, tier_usd, exposure_usd, buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts, wallet_status, covered_sec, window_sec, floor_usd, rule_version, created_at, source";

/** 记录时刻落在 [sinceSec, nowSec] 里的行,按时刻排好(个人规则的事件从这里取)。 */
export function listAccumAlerts(
  db: DB,
  sinceSec: number,
  nowSec: number,
): AccumAlert[] {
  return (
    db
      .prepare(
        `SELECT ${COLUMNS} FROM accum_alerts
          WHERE created_at >= ? AND created_at <= ?
          ORDER BY created_at, id`,
      )
      .all(sinceSec, nowSec) as Row[]
  ).map(fromRow);
}

/** 拆单页「引擎推过的」:近几天、最新在前,最多 limit 条,另给总条数和各档条数。 */
export function readAccumPushes(
  db: DB,
  nowSec: number,
  opts: { days?: number; limit?: number } = {},
): {
  days: number;
  total: number;
  byTier: Record<string, number>;
  pushes: AccumAlert[];
} {
  const days = opts.days ?? 7;
  const limit = opts.limit ?? 50;
  const since = nowSec - days * 86_400;
  const byTier: Record<string, number> = {};
  for (const t of ACCUM_TIERS) byTier[String(t)] = 0;
  let total = 0;
  for (const r of db
    .prepare(
      `SELECT tier_usd, COUNT(*) AS n FROM accum_alerts
        WHERE created_at >= ? GROUP BY tier_usd`,
    )
    .all(since) as { tier_usd: number; n: number }[]) {
    byTier[String(r.tier_usd)] = (byTier[String(r.tier_usd)] ?? 0) + r.n;
    total += r.n;
  }
  const pushes = (
    db
      .prepare(
        `SELECT ${COLUMNS} FROM accum_alerts
          WHERE created_at >= ?
          ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(since, limit) as Row[]
  ).map(fromRow);
  return { days, total, byTier, pushes };
}

/** 过档时间轴(图表化 V27)上的一个泡泡:一条记下的过档,只留画图和提示框要的几样。 */
export interface AccumTimelinePoint {
  id: number;
  createdAt: number;
  wallet: string;
  walletStatus: PoolStatus;
  conditionId: string;
  title: string | null;
  outcome: string | null;
  tierUsd: number;
  exposureUsd: number;
  buyCount: number;
}

/** 时间轴最多画几个泡泡(按记下时刻取最新的这么多)。 */
export const ACCUM_TIMELINE_CAP = 1_000;

/**
 * /accumulation「引擎推过的过档」那张卡上的时间轴(图表化 V27,2026-11-14):近 days 天记下的
 * 每一条过档,不像下面的表只给最新 50 条。超过 cap 条只给最新的 cap 条,truncated 为 true。
 * 按记下时刻从旧到新。只读 accum_alerts,零上游;研究读数,不是信号。
 */
export function readAccumTimeline(
  db: DB,
  nowSec: number,
  opts: { days?: number; cap?: number } = {},
): { points: AccumTimelinePoint[]; truncated: boolean } {
  const days = opts.days ?? 7;
  const cap = opts.cap ?? ACCUM_TIMELINE_CAP;
  const rows = db
    .prepare(
      `SELECT id, created_at, wallet, wallet_status, condition_id, title, outcome,
              tier_usd, exposure_usd, buy_count
         FROM accum_alerts
        WHERE created_at >= ?
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(nowSec - days * 86_400, cap + 1) as {
    id: number;
    created_at: number;
    wallet: string;
    wallet_status: string | null;
    condition_id: string;
    title: string | null;
    outcome: string | null;
    tier_usd: number;
    exposure_usd: number;
    buy_count: number;
  }[];
  const truncated = rows.length > cap;
  const points = rows
    .slice(0, cap)
    .reverse()
    .map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      wallet: r.wallet,
      walletStatus: (r.wallet_status && STATUSES.has(r.wallet_status)
        ? r.wallet_status
        : "none") as PoolStatus,
      conditionId: r.condition_id,
      title: r.title,
      outcome: r.outcome,
      tierUsd: r.tier_usd,
      exposureUsd: r.exposure_usd,
      buyCount: r.buy_count,
    }));
  return { points, truncated };
}

/** 删掉超过 keepDays 的行;返回删了几行。 */
export function pruneAccumAlerts(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM accum_alerts WHERE created_at < ?")
    .run(nowSec - ACCUM_RULES.keepDays * 86_400).changes;
}

// ---------------------------------------------------------------- 文案

const STATUS_TEXT: Record<PoolStatus, string | null> = {
  whitelist: "🏆 聪明钱白名单里的钱包",
  pool: "聪明钱池里的钱包（不在白名单）",
  candidate: "发现页近 30 天的候选钱包",
  none: null,
};

const hoursText = (sec: number): string => {
  const h = sec / 3600;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
};

/** 建仓层那一条的时长:两天以内按小时,再长按天(一位小数)。 */
export function buildSpanText(sec: number): string {
  if (sec < 48 * 3600) {
    return `${hoursText(Math.max(1, Math.round(sec / 360)) * 360)} 小时`;
  }
  const d = sec / 86_400;
  return `${Number.isInteger(+d.toFixed(1)) ? Math.round(d) : d.toFixed(1)} 天`;
}

/** 建仓层那一条的规则说明(推送和个人规则的结尾都用它)。 */
export const BUILD_ACCUM_NOTE =
  "跨天建仓：同一钱包同一结果的合单前后相隔不超过 48 小时就串成一次，最长 14 天，卖出过半就断开；只看得到引擎记下的合单（单张合计过门槛的）。";

function buildPlainLines(a: AccumAlert): string[] {
  const lines = [
    `${short(a.wallet)} 近 ${buildSpanText(a.windowSec)}分 ${a.buyCount} 张合单买入 ${a.outcome || "这个结果"}，单笔都不到 ${usd(ACCUM_RULES.splitCeilingUsd)}（最大一笔 ${usd(a.maxBuyUsd)}）`,
    `留存成本约 ${usd(a.exposureUsd)}，过了 ${usdCompact(a.tierUsd)} 这一档 · 买入均价 ${cents(a.avgBuyPrice)}${a.priceAt != null ? ` · 现价约 ${cents(a.priceAt)}` : ""}${a.sellUsd > 0 ? ` · 期间卖出 ${usd(a.sellUsd)}` : ""}`,
  ];
  const status = STATUS_TEXT[a.walletStatus];
  if (status) lines.push(status);
  lines.push(`钱包 ${a.wallet}`);
  lines.push(
    `${BUILD_ACCUM_NOTE}同一钱包、市场、结果 ${ACCUM_RULES.rearmHours} 小时内只在升档时再推。`,
  );
  return lines;
}

/**
 * 纯文本那几行(个人规则的收件箱、Telegram 私信、Discord 私信都用它;那边自己加头尾)。
 */
export function accumPlainLines(a: AccumAlert): string[] {
  if (a.source === "build") return buildPlainLines(a);
  const lines = [
    `${short(a.wallet)} 近 ${hoursText(a.windowSec)} 小时拆成 ${a.buyCount} 笔买入 ${a.outcome || "这个结果"}，单笔都不到 ${usd(ACCUM_RULES.splitCeilingUsd)}（最大一笔 ${usd(a.maxBuyUsd)}）`,
    `留存成本约 ${usd(a.exposureUsd)}，过了 ${usdCompact(a.tierUsd)} 这一档 · 买入均价 ${cents(a.avgBuyPrice)}${a.priceAt != null ? ` · 现价约 ${cents(a.priceAt)}` : ""}${a.sellUsd > 0 ? ` · 期间卖出 ${usd(a.sellUsd)}` : ""}`,
  ];
  const status = STATUS_TEXT[a.walletStatus];
  if (status) lines.push(status);
  if (a.coveredSec != null) {
    lines.push(
      `这一轮窗口只覆盖了近 ${hoursText(Math.round(a.coveredSec / 360) * 360)} 小时（上游分页到顶）`,
    );
  }
  lines.push(`钱包 ${a.wallet}`);
  lines.push(
    `只看得到单笔 ≥${usd(a.floorUsd)} 的成交，更小的卖出看不到，留存成本可能偏高。同一钱包、市场、结果 ${ACCUM_RULES.rearmHours} 小时内只在升档时再推。`,
  );
  return lines;
}

/** Telegram HTML(与同批出生那条同一个分节风格)。 */
export function formatAccumAlert(
  a: AccumAlert,
  opts: {
    publicUrl?: string;
    /** 体育相位(U13),按推送那一刻判;没有就不出那一行。 */
    gamePhase?: GamePhaseFact | null;
    nowSec?: number;
  } = {},
): string {
  const lines: string[] = [];
  const build = a.source === "build";
  lines.push(
    `🧩 <b>拆单累计过 ${usdCompact(a.tierUsd)}</b>${build ? " · 跨天建仓" : ""} · ${esc(RESEARCH_LABEL)}`,
  );
  lines.push(`<b>${esc(a.title)}</b> · ${esc(a.outcome)}`);
  lines.push(
    build
      ? `${short(a.wallet)} 近 ${buildSpanText(a.windowSec)}分 <b>${a.buyCount}</b> 张合单买入，单笔都不到 ${usd(ACCUM_RULES.splitCeilingUsd)}（最大 ${usd(a.maxBuyUsd)}）`
      : `${short(a.wallet)} 近 ${hoursText(a.windowSec)} 小时 <b>${a.buyCount}</b> 笔买入，单笔都不到 ${usd(ACCUM_RULES.splitCeilingUsd)}（最大 ${usd(a.maxBuyUsd)}）`,
  );
  lines.push(
    `留存成本 <b>${usd(a.exposureUsd)}</b> · 买入均价 ${cents(a.avgBuyPrice)}${a.priceAt != null ? ` · 现价约 ${cents(a.priceAt)}` : ""}${a.sellUsd > 0 ? ` · 期间卖出 ${usd(a.sellUsd)}` : ""}`,
  );
  const status = STATUS_TEXT[a.walletStatus];
  if (status) lines.push(status);
  const phaseLine = gamePhaseLine(
    opts.gamePhase,
    opts.nowSec ?? Math.floor(Date.now() / 1000),
  );
  if (phaseLine) lines.push(phaseLine);
  if (a.coveredSec != null) {
    lines.push(
      `⚠️ 这一轮窗口只覆盖了近 ${hoursText(Math.round(a.coveredSec / 360) * 360)} 小时（上游分页到顶）`,
    );
  }
  if (opts.publicUrl) {
    const base = opts.publicUrl.replace(/\/$/, "");
    lines.push(
      `<a href="${base}/market/${urlSeg(a.conditionId)}">🎯 市场深度卡</a> · <a href="${base}/wallet/${urlSeg(a.wallet)}">👛 钱包档案</a>`,
    );
  }
  lines.push(
    build
      ? `<i>${esc(BUILD_ACCUM_NOTE)}${esc(RESEARCH_FOOTER)}</i>`
      : `<i>只看得到单笔 ≥${usd(a.floorUsd)} 的成交，更小的卖出看不到，留存成本可能偏高。${esc(RESEARCH_FOOTER)}</i>`,
  );
  return lines.join("\n");
}

/** 一轮过档的超过 pushCap 条时,其余的合成一条。 */
export function formatAccumOverflow(
  rest: AccumAlert[],
  opts: { publicUrl?: string } = {},
): string {
  const top = rest[0];
  const lines = [
    `🧩 <b>本轮另有 ${rest.length} 条拆单累计过档</b> · ${esc(RESEARCH_LABEL)}`,
    `一轮最多逐条推 ${ACCUM_RULES.pushCap} 条；其余都已记下，最大的是 ${esc(top.title)} · ${esc(top.outcome)} ${usd(top.exposureUsd)}`,
  ];
  if (opts.publicUrl) {
    lines.push(
      `<a href="${opts.publicUrl.replace(/\/$/, "")}/accumulation">🧩 拆单累计页的推送记录</a>`,
    );
  }
  lines.push(`<i>${esc(RESEARCH_FOOTER)}</i>`);
  return lines.join("\n");
}

// ---------------------------------------------------------------- 一轮

export interface AccumCycleDeps {
  db: DB;
  /** consensus 循环已抓的深窗口成交 —— 本模块绝不自己 fetch。 */
  trades: Trade[];
  truncated?: boolean;
  /** 两边都完整覆盖的起点;截断时据此写出实际覆盖了多久。 */
  effectiveSinceSec?: number | null;
  /** 窗口长度与抓取下限:写进每一行和文案。 */
  windowSec?: number;
  floorUsd?: number;
  /** undefined = 没有 Telegram 目标要这一类:照记,不推。 */
  send?: (html: string) => Promise<void>;
  nowSec?: number;
  publicUrl?: string;
  /**
   * 建仓层串起来的候选(lib/orders/buildAccum.ts;开关 buildAccum 关着时不传)。排在窗口里的
   * 候选后面判,过档去重和窗口里的共用一套(同一钱包、市场、结果)。
   */
  buildCandidates?: BuildAccumCandidate[];
}

export interface AccumCycleResult {
  /** 过了最低一档、不是对冲 / 做市的组数。 */
  candidates: number;
  /** 这一轮新记的条数。 */
  recorded: number;
  pushed: number;
  /** 超过 pushCap、合进汇总那条的条数。 */
  overflow: number;
  pruned: number;
}

/**
 * 一轮拆单累计过档。claim-then-send 与 consensus、同批出生同一套:永久性发送错误保留
 * 这一条记录(不再重推),瞬时错误撤回这一条再抛出,下一轮重来。
 */
export async function runAccumCycle(
  deps: AccumCycleDeps,
): Promise<AccumCycleResult> {
  const {
    db,
    trades,
    send,
    truncated = false,
    effectiveSinceSec = null,
    windowSec = DEFAULT_WINDOW_SEC,
    floorUsd = DEFAULT_FLOOR_USD,
    nowSec = Math.floor(Date.now() / 1000),
    publicUrl,
  } = deps;
  const result: AccumCycleResult = {
    candidates: 0,
    recorded: 0,
    pushed: 0,
    overflow: 0,
    pruned: pruneAccumAlerts(db, nowSec),
  };
  const builds = deps.buildCandidates ?? [];
  if (trades.length === 0 && builds.length === 0) return result;
  const found = [
    ...(trades.length > 0 ? detectAccumCandidates(trades) : []),
    ...builds,
  ];
  if (found.length === 0) return result;
  const local = lookupWallets(
    db,
    found.map((c) => c.wallet),
    nowSec,
  );
  const candidates = found.filter((c) => !local.get(c.wallet)?.isMarketMaker);
  result.candidates = candidates.length;
  if (candidates.length === 0) return result;

  const prices = latestPriceByAsset(trades);
  const coveredSec =
    truncated && effectiveSinceSec != null
      ? Math.max(0, nowSec - effectiveSinceSec)
      : null;
  const rearmSec = ACCUM_RULES.rearmHours * 3600;
  const selLast = db.prepare(
    `SELECT tier_usd, created_at FROM accum_alerts
      WHERE wallet = ? AND condition_id = ? AND outcome_index = ?
      ORDER BY created_at DESC, id DESC LIMIT 1`,
  );
  const ins = db.prepare(
    `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, asset, title, slug, event_slug, tier_usd, exposure_usd, buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts, wallet_status, covered_sec, window_sec, floor_usd, rule_version, created_at, source)
     VALUES (@wallet, @conditionId, @outcomeIndex, @outcome, @asset, @title, @slug, @eventSlug, @tierUsd, @exposureUsd, @buyUsd, @sellUsd, @buyCount, @maxBuyUsd, @avgBuyPrice, @priceAt, @firstTs, @lastTs, @walletStatus, @coveredSec, @windowSec, @floorUsd, @ruleVersion, @createdAt, @source)`,
  );
  const del = db.prepare("DELETE FROM accum_alerts WHERE id = ?");
  // 判断与写入同一个 IMMEDIATE 事务:另一个进程同一轮也在判,后到的那个看得见先到的那行。
  const claim = db.transaction(
    (c: AccumCandidate & { windowSec?: number }): AccumAlert | null => {
      const last = selLast.get(c.wallet, c.conditionId, c.outcomeIndex) as
        | { tier_usd: number; created_at: number }
        | undefined;
      if (
        last &&
        nowSec - last.created_at <= rearmSec &&
        c.tierUsd <= last.tier_usd
      ) {
        return null;
      }
      const row: Omit<AccumAlert, "id"> = {
        ...c,
        priceAt: c.asset != null ? (prices.get(c.asset) ?? null) : null,
        walletStatus: local.get(c.wallet)?.status ?? "none",
        // 建仓层那一条的窗口是它自己的时长,覆盖不看深窗口。
        coveredSec: c.source === "build" ? null : coveredSec,
        windowSec:
          c.source === "build" ? (c.windowSec ?? windowSec) : windowSec,
        floorUsd,
        ruleVersion: ACCUM_RULES.version,
        createdAt: nowSec,
      };
      const id = Number(
        ins.run({ ...row, source: c.source ?? "window" }).lastInsertRowid,
      );
      return { id, ...row };
    },
  );

  const overflow: AccumAlert[] = [];
  for (const c of candidates) {
    const a = claim.immediate(c);
    if (!a) continue;
    result.recorded++;
    if (!send) continue;
    if (result.pushed >= ACCUM_RULES.pushCap) {
      overflow.push(a);
      continue;
    }
    try {
      await send(
        formatAccumAlert(a, {
          publicUrl,
          nowSec,
          gamePhase: readGamePhases(db, [
            { conditionId: a.conditionId, eventSlug: a.eventSlug, ts: nowSec },
          ])[0],
        }),
      );
      result.pushed++;
    } catch (e) {
      if (isPermanentSendError(e)) {
        console.error(
          `[accum] permanent send failure for #${a.id} — keeping the record:`,
          e,
        );
      } else {
        del.run(a.id);
        result.recorded--;
        throw e;
      }
    }
  }
  result.overflow = overflow.length;
  if (send && overflow.length > 0) {
    try {
      await send(formatAccumOverflow(overflow, { publicUrl }));
    } catch (e) {
      // 汇总那条丢了不撤记录:每一条都已逐条记下,页面和个人规则照样看得到。
      console.error("[accum] overflow summary not sent:", e);
    }
  }
  return result;
}
