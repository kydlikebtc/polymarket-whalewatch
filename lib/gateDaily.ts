import {
  aiExplainAvailable,
  aiExplainGateText,
  getAiExplain,
} from "./aiExplain";
import { getApiBusinessOpen, getApiFreeKeysOpen } from "./apiPlanStore";
import { readFreeKeyUse } from "./apiSale";
import { AUTO_RULES, isAutoSwitch } from "./autoSwitchRules";
import { abilityGate } from "./abilityGate";
import { compareAbility, getAbilityLive } from "./abilityList";
import type { DB } from "./db";
import { listDiscordRoutes } from "./discordConfig";
import { freshLongshotReport } from "./freshLongshots";
import { getHedgeTagPush, sampleHedgeTags } from "./hedgeLegs";
import { getIndexFreshPublic, readIndexStatus } from "./indices";
import {
  getVerdictPush,
  readVerdictRecord,
  verdictPushGate,
} from "./followVerdict";
import { loadHoldingsValidationReport } from "./holdingsValidation";
import { loadMarkoutReport } from "./markoutCrosscheck";
import { mmLeadReport } from "./mmInventory";
import { currentTotal, loadAccumEvalReport } from "./orders/accumEval";
import { getOrderEngineConfig } from "./orders/config";
import {
  loadGapStatsReport,
  type GapStatsReport,
  type GateVerdict,
} from "./orders/gapStats";
import { loadGateB } from "./orders/recordLayers";
import { getEntityPublic, readEntityClusters } from "./sameEntity";
import {
  getSettleRiskPublic,
  readSettleRiskBacktest,
  settleRiskPublicGate,
} from "./settleRisk";
import { loadCrosscheckReport } from "./settlementCrosscheck";
import { falseCheckText, readFalseCheckStatus } from "./perps/falseCheck";
import { getPerpsWhaleAlerts, readPerpsWhaleStatus } from "./perps/whaleAlerts";
import {
  getPerpsLiqAlerts,
  LIQ_GATE_DAYS,
  perpsLiqGateText,
  readPerpsLiqStatus,
} from "./perps/liqAlerts";
import {
  getHolderCommentAlerts,
  holderCommentAlertGateText,
  readHolderCommentAlertStatus,
} from "./holderCommentAlerts";
import {
  getNewMarketAlerts,
  newMarketAlertGateText,
  readNewMarketAlertStatus,
} from "./newMarketAlerts";
import {
  getLadderAlerts,
  ladderAlertGateText,
  readLadderAlertStatus,
} from "./ladderAlerts";
import {
  getPerpsFundingAlerts,
  perpsFundingGateText,
  readPerpsFundingStatus,
} from "./perps/funding";
import {
  getMyPositionExit,
  positionExitGateText,
  readPositionExitStatus,
} from "./myPositions";
import { gradeRows } from "./signalRecord";
import { listTargets } from "./tgTargets";
import { webPushConfig } from "./webPush";
import { readLeadsSummary } from "./winnerLeads";

// 开关与闸门的每日读数（Y1，T1，2026-12-17）。
//
// 12-03 以来合进 main 的默认关的开关和等读数的决定，读数原本靠每周一的 GitHub 定时任务
// （scripts/gate-readings.ts）算，但它要两个仓库密钥，从 12-07 起每次都跳过。这里让引擎每天自己
// 算一遍：每个编号一行，存进 gate_daily，接在每日自检（lib/heartbeat.ts）后面发到运维出口；某个
// 编号从别的结论变成「可以开」时另发一条「可以开了」。
//
// 规矩：
// - 读数全部复用现有函数（管理页各张卡片用的同一批），不写新统计，不调上游。
// - 只读不写开关：自动开、自动关在 lib/autoSwitch.ts（R10），它读这里存下的结论；其余的由运营者在
//   管理页上翻。
// - 每个读数单独包错误处理：一个读不到（抛错、或者读得太久）不影响其余，那一行写「读不到」和原因。
//   better-sqlite3 是同步的，打断不了，所以「限时 20 秒」是事后判：读了超过 20 秒的那一行结果作废，
//   写「读不到：读了 N 秒，超过 20 秒上限」。
// - 一天只算一次（claim-first，先记日期再算），结果存表；管理接口和开关总表（T2）读表。
// - 需要人看的几项（manual）读数齐了只写「读数齐了，等人看」，不发「可以开了」。
// - 行的清单（GATES）也是开关总表的清单：以后新增开关只加这一处。

export const GATE_DAILY_KEEP_DAYS = 400;
export const GATE_DAILY_DAY_KEY = "gate_daily_day";
export const GATE_DAILY_STATE_KEY = "gate_daily_state";
/** 单个读数的上限（毫秒）；超过的结果作废，写「读不到」。 */
export const GATE_READ_LIMIT_MS = 20_000;

/** ready 可以开；wait 再等（能算出天数就写天数）；thin 样本不够；na 读不到。 */
export type GateDailyVerdict = "ready" | "wait" | "thin" | "na";
/** 开关现在的状态；决定（decision）和研究读数没有状态，是 null。 */
export type GateState = "on" | "off" | null;

export interface GateResult {
  verdict: GateDailyVerdict;
  state: GateState;
  /** 一句话读数，进消息和开关总表。 */
  text: string;
  /** wait 时还要等几天（算得出才有）。 */
  waitDays?: number;
  /** 原始读数（存进 gate_daily.reading）。 */
  reading: Record<string, unknown>;
}

export interface GateWhere {
  /** 管理页的大 tab 和子页；不在管理页上的（环境变量）是 null。 */
  tab: string | null;
  sub: string | null;
  /** 给人看的位置。 */
  label: string;
}

export interface GateSpec {
  id: string;
  kind: "switch" | "decision" | "research";
  label: string;
  /** 打开后改变什么。 */
  changes: string;
  /** 判断依据。 */
  basis: string;
  /** 去哪翻（或去哪看）。 */
  where: GateWhere;
  /** 要人看读数才能定的：读数齐了也不发「可以开了」。 */
  manual: boolean;
  read(ctx: GateCtx): GateResult;
}

export interface GateCtx {
  db: DB;
  nowSec: number;
  env: Record<string, string | undefined>;
  /** 同一次计算里几行共用的读数（闸门 A、拆单累计评估）只读一次；抛错也记下来，共用的几行都写读不到。 */
  memo: Map<string, { ok: true; v: unknown } | { ok: false; e: unknown }>;
}

function once<T>(ctx: GateCtx, key: string, f: () => T): T {
  let hit = ctx.memo.get(key);
  if (!hit) {
    try {
      hit = { ok: true, v: f() };
    } catch (e) {
      hit = { ok: false, e };
    }
    ctx.memo.set(key, hit);
  }
  if (!hit.ok) throw hit.e;
  return hit.v as T;
}

const pct = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`;
const n0 = (v: number): string => v.toLocaleString("en-US");

const WORD: Record<GateVerdict, string> = {
  pass: "过",
  fail: "不过",
  insufficient: "样本不够",
  pending: "还没有读数",
};

const ORDER_ENGINE_WHERE: GateWhere = {
  tab: "pipes",
  sub: "order-engine",
  label: "下游管线 → 合单引擎",
};

// ---------------------------------------------------------------------------
// 闸门 A：合单推送（第 1、2 条）、全小单推送（再加第 3 条）

const gapReport = (ctx: GateCtx): GapStatsReport =>
  once(ctx, "gap", () => loadGapStatsReport(ctx.db, ctx.nowSec));

/** 闸门 A 读数够不够下结论；不够时给出这一行的结论。 */
function gateAInsufficient(
  r: GapStatsReport,
  state: GateState,
  reading: Record<string, unknown>,
): GateResult | null {
  const a = r.gateA;
  if (a.reason === "empty") {
    return {
      verdict: "na",
      state,
      text: "还没有读数（合单引擎没跑，或者部署的不是最新代码）",
      reading,
    };
  }
  if (a.reason === "under-7-days") {
    const days = Math.max(1, r.rules.days - r.coverage.fullDays);
    return {
      verdict: "wait",
      state,
      waitDays: days,
      text: `记全了 ${r.coverage.fullDays}/${r.rules.days} 天，再等 ${days} 天`,
      reading,
    };
  }
  if (a.reason === "too-many-gaps") {
    return {
      verdict: "thin",
      state,
      text: `缺口 ${pct(r.coverage.missingShare)}，超过一成，读数不够下结论`,
      reading,
    };
  }
  return null;
}

/** 几条条件合起来的结论：都过是 ready；有没读数的是 na；有样本不够的是 thin；其余（有不过的）是 wait。 */
function combine(verdicts: GateVerdict[]): GateDailyVerdict {
  if (verdicts.every((v) => v === "pass")) return "ready";
  if (verdicts.includes("pending")) return "na";
  if (verdicts.includes("insufficient")) return "thin";
  return "wait";
}

function readOrderPush(ctx: GateCtx): GateResult {
  const cfg = getOrderEngineConfig(ctx.db);
  const state: GateState = cfg.enabled && cfg.push === "on" ? "on" : "off";
  const r = gapReport(ctx);
  const a = r.gateA;
  const reading = {
    reason: a.reason,
    c1: a.c1,
    c2: a.c2,
    fullDays: r.coverage.fullDays,
  };
  const early = gateAInsufficient(r, state, reading);
  if (early) return early;
  const text =
    `第 1 条 ${WORD[a.c1.verdict]}（间隔取 ${a.c1.gapSec ?? "—"} 秒），` +
    `第 2 条 ${WORD[a.c2.verdict]}（影子覆盖率 ${pct(a.c2.coverage)}）`;
  return {
    verdict: combine([a.c1.verdict, a.c2.verdict]),
    state,
    text,
    reading,
  };
}

function readSmallOnlyPush(ctx: GateCtx): GateResult {
  const cfg = getOrderEngineConfig(ctx.db);
  const state: GateState = cfg.smallOnlyPush ? "on" : "off";
  const r = gapReport(ctx);
  const a = r.gateA;
  const reading = {
    reason: a.reason,
    c1: a.c1.verdict,
    c2: a.c2.verdict,
    c3: a.c3,
  };
  const early = gateAInsufficient(r, state, reading);
  if (early) return early;
  const c3 = `第 3 条 ${WORD[a.c3.verdict]}（全小单占比 ${pct(a.c3.ratio)}）`;
  const pushOk = a.c1.verdict === "pass" && a.c2.verdict === "pass";
  if (!pushOk && a.c3.verdict === "pass") {
    return {
      verdict: "wait",
      state,
      text: `${c3}；要先过合单推送那两条`,
      reading,
    };
  }
  return {
    verdict: combine([a.c1.verdict, a.c2.verdict, a.c3.verdict]),
    state,
    text: c3,
    reading,
  };
}

function readEventMerge(ctx: GateCtx): GateResult {
  const cfg = getOrderEngineConfig(ctx.db);
  const state: GateState = cfg.eventMerge ? "on" : "off";
  const pushOn = cfg.enabled && cfg.push === "on";
  const reading = { pushOn };
  return pushOn
    ? {
        verdict: "ready",
        state,
        text: "合单推送开着，可以开（只管 Telegram）",
        reading,
      }
    : { verdict: "wait", state, text: "等合单推送开了再开", reading };
}

// ---------------------------------------------------------------------------
// 闸门 B：主口径

function readMainBasis(ctx: GateCtx): GateResult {
  const cfg = getOrderEngineConfig(ctx.db);
  const state: GateState = cfg.mainBasis === "order" ? "on" : "off";
  const b = loadGateB(ctx.db, ctx.nowSec);
  const reading = {
    since: b.since,
    days: b.days,
    markets: b.markets,
    wallets: b.wallets.length,
    unexplained: b.unexplained.length,
    allOk: b.allOk,
    rules: { minDays: b.rules.minDays, minMarkets: b.rules.minMarkets },
  };
  if (b.since == null) {
    return {
      verdict: "na",
      state,
      text: "还没有开始并排（合单战绩的起点没记下）",
      reading,
    };
  }
  const facts =
    `并排 ${b.days ?? 0}/${b.rules.minDays} 天，已结算市场 ${b.markets}/${b.rules.minMarkets} 个，` +
    `解释不了的钱包 ${b.unexplained.length} 个`;
  if (b.allOk) return { verdict: "ready", state, text: facts, reading };
  if (!b.daysOk) {
    const days = Math.max(1, b.rules.minDays - (b.days ?? 0));
    return { verdict: "wait", state, waitDays: days, text: facts, reading };
  }
  if (!b.marketsOk) return { verdict: "thin", state, text: facts, reading };
  return { verdict: "wait", state, text: `${facts}，要逐个讲清`, reading };
}

// ---------------------------------------------------------------------------
// 拆单累计评估：建仓层并进拆单累计（开关）、拆单累计进战绩（决定）

function readAccum(ctx: GateCtx, state: GateState): GateResult {
  const report = once(ctx, "accum", () =>
    loadAccumEvalReport(ctx.db, ctx.nowSec),
  );
  const g = currentTotal(report);
  const e = g?.excess;
  const reading = {
    rows: g?.rows ?? 0,
    settled: g?.settled ?? 0,
    n: e?.n ?? 0,
    excess: e?.excess ?? null,
    z: e?.z ?? null,
    verdict: e?.verdict ?? "none",
    minSample: report.rules.minSample,
  };
  if (!g || !e || e.verdict === "none" || e.verdict === "insufficient") {
    const n = e?.n ?? 0;
    return {
      verdict: "thin",
      state,
      text: `分出输赢的 ${n} 条，至少要 ${report.rules.minSample} 条`,
      reading,
    };
  }
  const z = e.z == null ? "—" : Math.abs(e.z).toFixed(1);
  const facts = `分出输赢 ${e.n} 条，超额 ${pct(e.excessRate)}（${z} 个标准差）`;
  if (e.verdict === "beyond" && (e.excess ?? 0) > 0) {
    return { verdict: "ready", state, text: `有超额：${facts}`, reading };
  }
  if (e.verdict === "beyond") {
    return {
      verdict: "wait",
      state,
      text: `反向超额：${facts}，不建议`,
      reading,
    };
  }
  return { verdict: "wait", state, text: `还在运气范围内：${facts}`, reading };
}

function readVerdictPushGate(ctx: GateCtx): GateResult {
  const state: GateState = getVerdictPush(ctx.db) ? "on" : "off";
  const rec = readVerdictRecord(ctx.db, ctx.nowSec);
  const g = verdictPushGate(rec);
  const follow = rec.groups.find((x) => x.verdict === "follow");
  const avoid = rec.groups.find((x) => x.verdict === "avoid");
  return {
    verdict: g.verdict,
    state,
    text: g.text,
    reading: {
      thresholds: rec.thresholds
        ? { lower: rec.thresholds.lower, upper: rec.thresholds.upper }
        : null,
      followMarkets: follow?.markets ?? 0,
      followRet: follow?.ret.ret ?? null,
      avoidMarkets: avoid?.markets ?? 0,
      avoidRet: avoid?.ret.ret ?? null,
    },
  };
}

function readAbilityGate(ctx: GateCtx): GateResult {
  const state: GateState = getAbilityLive(ctx.db) ? "on" : "off";
  const c = compareAbility(ctx.db, ctx.nowSec);
  const g = abilityGate(c);
  return {
    verdict: g.verdict,
    state,
    text: g.text,
    waitDays: g.waitDays,
    reading: {
      days: c.days,
      abilityEvents: c.ability.excess.markets,
      abilityExcess: c.ability.excess.ret,
      poolEvents: c.pool.excess.markets,
      poolExcess: c.pool.excess.ret,
      diff: c.diff,
      lo: c.lo,
      hi: c.hi,
    },
  };
}

/** 「分段优选」开推送的门槛（R10）：纸面跟单满这么多笔，赢的次数比买入价该赢的多这么多个标准差。 */
export const SEGMENT_PUSH_RULES = { minSettled: 100, minZ: 2 } as const;

/** 「分段优选」那一档；库里没有是 null。 */
export function segmentStrategy(db: DB): { id: number; push: boolean } | null {
  const row = db
    .prepare(
      `SELECT id, push_enabled AS push FROM follow_strategies
        WHERE json_valid(params_json) AND json_extract(params_json, '$.source') = 'segment'
        ORDER BY id LIMIT 1`,
    )
    .get() as { id: number; push: number } | undefined;
  return row ? { id: row.id, push: row.push === 1 } : null;
}

function readSegmentPush(ctx: GateCtx): GateResult {
  const st = segmentStrategy(ctx.db);
  if (!st)
    return {
      verdict: "na",
      state: "off",
      text: "库里没有「分段优选」这一档",
      reading: {},
    };
  const rows = ctx.db
    .prepare(
      `SELECT entry_price AS price, realized_pnl AS pnl FROM follow_positions
        WHERE strategy_id = ? AND status = 'settled' AND entry_price IS NOT NULL
          AND realized_pnl IS NOT NULL AND realized_pnl != 0`,
    )
    .all(st.id) as { price: number; pnl: number }[];
  const r = gradeRows(
    rows.map((x) => ({ won: x.pnl > 0 ? 1 : 0, price: x.price, side: "BUY" })),
  );
  const state: GateState = st.push ? "on" : "off";
  const z = r.sd > 0 ? r.excess / r.sd : null;
  const reading = { settled: r.settled, wins: r.wins, implied: r.implied, z };
  const facts = `纸面跟单结算 ${r.settled} 笔赢 ${r.wins}`;
  if (r.settled < SEGMENT_PUSH_RULES.minSettled)
    return {
      verdict: "thin",
      state,
      text: `${facts}，至少要 ${SEGMENT_PUSH_RULES.minSettled} 笔`,
      reading,
    };
  const full = `${facts}，买入价该赢 ${r.implied.toFixed(1)}（${z == null ? "—" : `${z >= 0 ? "+" : "−"}${Math.abs(z).toFixed(1)}`} 个标准差）`;
  return {
    verdict: z != null && z >= SEGMENT_PUSH_RULES.minZ ? "ready" : "wait",
    state,
    text: full,
    reading,
  };
}

function readSettleRiskGate(ctx: GateCtx): GateResult {
  const state: GateState = getSettleRiskPublic(ctx.db) ? "on" : "off";
  const b = readSettleRiskBacktest(ctx.db);
  const g = settleRiskPublicGate(b);
  return {
    verdict: g.verdict,
    state,
    text: g.text,
    reading: {
      markets: b.markets,
      troubled: b.troubled,
      baseRate: b.baseRate,
      highRate: b.tiers[0]?.rate ?? null,
      highLift: b.highLift,
      current: b.current,
    },
  };
}

function readMyPositionExit(ctx: GateCtx): GateResult {
  const state: GateState = getMyPositionExit(ctx.db) ? "on" : "off";
  const s = readPositionExitStatus(ctx.db, ctx.nowSec);
  const reading = {
    users: s.users,
    wallets: s.wallets,
    queued: s.queued,
    lastRun: s.lastRun,
  };
  return { verdict: "ready", state, text: positionExitGateText(s), reading };
}

function readPerpsFunding(ctx: GateCtx): GateResult {
  const state: GateState = getPerpsFundingAlerts(ctx.db) ? "on" : "off";
  const s = readPerpsFundingStatus(ctx.db, ctx.nowSec);
  return {
    verdict: "ready",
    state,
    text: perpsFundingGateText(s),
    reading: { users: s.users, rules: s.rules, lastRun: s.lastRun },
  };
}

function readLadderAlerts(ctx: GateCtx): GateResult {
  const state: GateState = getLadderAlerts(ctx.db) ? "on" : "off";
  const s = readLadderAlertStatus(ctx.db, ctx.nowSec);
  return {
    verdict: "ready",
    state,
    text: ladderAlertGateText(s),
    reading: { users: s.users, rules: s.rules, lastRun: s.lastRun },
  };
}

function readNewMarketAlerts(ctx: GateCtx): GateResult {
  const state: GateState = getNewMarketAlerts(ctx.db) ? "on" : "off";
  const s = readNewMarketAlertStatus(ctx.db, ctx.nowSec);
  return {
    verdict: "ready",
    state,
    text: newMarketAlertGateText(s),
    reading: { users: s.users, rules: s.rules, lastRun: s.lastRun },
  };
}

function readHolderCommentAlerts(ctx: GateCtx): GateResult {
  const state: GateState = getHolderCommentAlerts(ctx.db) ? "on" : "off";
  const s = readHolderCommentAlertStatus(ctx.db, ctx.nowSec);
  return {
    verdict: "ready",
    state,
    text: holderCommentAlertGateText(s),
    reading: { users: s.users, rules: s.rules, lastRun: s.lastRun },
  };
}

function readAiExplain(ctx: GateCtx): GateResult {
  const state: GateState = getAiExplain(ctx.db) ? "on" : "off";
  const available = aiExplainAvailable(ctx.env);
  return {
    verdict: available ? "ready" : "na",
    state,
    text: aiExplainGateText(ctx.db, ctx.nowSec, ctx.env),
    reading: { available },
  };
}

function readPerpsWhale(ctx: GateCtx): GateResult {
  const state: GateState = getPerpsWhaleAlerts(ctx.db) ? "on" : "off";
  const p2 = readFalseCheckStatus(ctx.db, ctx.nowSec);
  const users = readPerpsWhaleStatus(ctx.db, ctx.nowSec).users;
  const reading = {
    samples: p2.samples,
    falsePositives: p2.falsePositives,
    rate: p2.rate,
    failed: p2.failed,
    skipped: p2.skipped,
    users,
  };
  const text = falseCheckText(p2);
  // 关口 P2：样本满 200、误报率低于 2% 才报「可以开」；误报太多是等上游的榜稳下来，不是等样本。
  if (p2.verdict === "ready") return { verdict: "ready", state, text, reading };
  if (p2.verdict === "high")
    return { verdict: "wait", state, text: `误报偏多：${text}`, reading };
  return { verdict: "thin", state, text, reading };
}

function readPerpsLiq(ctx: GateCtx): GateResult {
  const state: GateState = getPerpsLiqAlerts(ctx.db) ? "on" : "off";
  const s = readPerpsLiqStatus(ctx.db, ctx.nowSec);
  const reading = {
    since: s.data.since,
    days: s.data.days,
    liqs: s.dryRun.liqs,
    usd: Math.round(s.dryRun.usd),
    alerts: s.dryRun.alerts,
    burstUsd: s.thresholds.burstUsd,
    windowUsd: s.thresholds.windowUsd,
    users: s.users,
  };
  const text = perpsLiqGateText(s);
  // 关口：生产上攒满 7 天成交流水、运营者看过试算的条数再开（manual：读数齐了也只写「等人看」）。
  if (s.data.since == null) return { verdict: "thin", state, text, reading };
  if (s.data.days < LIQ_GATE_DAYS)
    return {
      verdict: "wait",
      state,
      text,
      waitDays: Math.max(
        1,
        Math.ceil(
          (s.data.since + LIQ_GATE_DAYS * 86_400 - ctx.nowSec) / 86_400,
        ),
      ),
      reading,
    };
  return { verdict: "ready", state, text, reading };
}

function readIndexFresh(ctx: GateCtx): GateResult {
  const state: GateState = getIndexFreshPublic(ctx.db) ? "on" : "off";
  const line = readIndexStatus(ctx.db, ctx.nowSec).lines.find(
    (l) => l.id === "fresh_longshot_bets_v1",
  );
  const days = line?.recent.filter((d) => d.value != null).length ?? 0;
  const reading = { rows: line?.rows ?? 0, recentDays: days };
  return {
    verdict: "ready",
    state,
    text: `已定稿 ${line?.rows ?? 0} 天，最近 14 天有 ${days} 天`,
    reading,
  };
}

function readApiBusiness(ctx: GateCtx): GateResult {
  const state: GateState = getApiBusinessOpen(ctx.db) ? "on" : "off";
  const n = (
    ctx.db
      .prepare(
        "SELECT COUNT(*) AS n FROM billing_products WHERE kind = 'api' AND api_plan = 'business' AND active = 1",
      )
      .get() as { n: number }
  ).n;
  const reading = { activeProducts: n };
  return {
    verdict: "ready",
    state,
    text:
      n > 0
        ? `上架的 Business 商品 ${n} 个；条款页还是草稿`
        : "还没有上架的 Business 商品；条款页还是草稿",
    reading,
  };
}

function readApiFreeKeys(ctx: GateCtx): GateResult {
  const state: GateState = getApiFreeKeysOpen(ctx.db) ? "on" : "off";
  const use = readFreeKeyUse(ctx.db, ctx.nowSec);
  const reading = { freeKeys: use.claimed, used7d: use.used };
  return {
    verdict: "ready",
    state,
    text: `已领的免费 key ${use.claimed} 把，近 7 天用过的 ${use.used} 把`,
    reading,
  };
}

// ---------------------------------------------------------------------------
// 要人看的几项

function readHedgeTag(ctx: GateCtx): GateResult {
  const state: GateState = getHedgeTagPush(ctx.db) ? "on" : "off";
  const s = sampleHedgeTags(ctx.db, ctx.nowSec, 300, 0);
  const reading = { checked: s.checked, tagged: s.tagged, byKind: s.byKind };
  const text = `近 7 天抽查 ${s.checked} 笔，标了 ${s.tagged} 笔`;
  if (s.checked < 100) {
    return {
      verdict: "thin",
      state,
      text: `${text}，抽查不到 100 笔`,
      reading,
    };
  }
  return {
    verdict: "ready",
    state,
    text: `${text}，读数齐了，等人看准不准`,
    reading,
  };
}

function readSameEntity(ctx: GateCtx): GateResult {
  const state: GateState = getEntityPublic(ctx.db) ? "on" : "off";
  const r = readEntityClusters(ctx.db, ctx.nowSec);
  const strong = r.clusters.filter((c) => c.strong).length;
  const reading = {
    clusters: r.clusters.length,
    strong,
    fundingRead: r.fundingRead,
    fundingFound: r.fundingFound,
  };
  if (r.clusters.length === 0) {
    return { verdict: "thin", state, text: "还没有找到同一人的组", reading };
  }
  return {
    verdict: "ready",
    state,
    text: `${r.clusters.length} 组（有入金线索的 ${strong} 组），读数齐了，等人看站不站得住`,
    reading,
  };
}

function readWebPush(ctx: GateCtx): GateResult {
  const configured = webPushConfig(ctx.env) != null;
  const reading = { configured };
  return configured
    ? { verdict: "ready", state: "on", text: "两个 key 已配置", reading }
    : {
        verdict: "na",
        state: "off",
        text: "没有配置（WEB_PUSH_PUBLIC_KEY、WEB_PUSH_PRIVATE_KEY 没设或对不上）",
        reading,
      };
}

function readOverviewOutlets(ctx: GateCtx): GateResult {
  const tg = listTargets(ctx.db).filter(
    (t) => t.kinds.overview && !t.paused,
  ).length;
  const discord = listDiscordRoutes(ctx.db).filter(
    (r) => r.kind === "overview" && r.enabled,
  ).length;
  const on = tg + discord > 0;
  const reading = { telegramTargets: tg, discordRoutes: discord };
  return {
    verdict: "ready",
    state: on ? "on" : "off",
    text: on
      ? `已开：Telegram ${tg} 个目标、Discord ${discord} 条路由`
      : "随时可以开，由运营者决定要不要",
    reading,
  };
}

// ---------------------------------------------------------------------------
// 决定

function readHoldingsSignal(ctx: GateCtx): GateResult {
  const r = loadHoldingsValidationReport(ctx.db, ctx.nowSec);
  const p = r.primary;
  const reading = {
    horizon: p.key,
    n: p.n,
    markets: p.markets,
    point: p.point,
    lo: p.lo,
    hi: p.hi,
    verdict: p.verdict,
    minMarkets: r.rules.minMarkets,
  };
  const ci =
    p.lo == null || p.hi == null
      ? ""
      : `，区间 ${(p.lo * 100).toFixed(1)}～${(p.hi * 100).toFixed(1)} 点`;
  const facts = `${p.markets} 个市场${ci}`;
  if (p.verdict === "insufficient") {
    return {
      verdict: "thin",
      state: null,
      text: `${facts}，至少要 ${r.rules.minMarkets} 个`,
      reading,
    };
  }
  if (p.verdict === "above") {
    return {
      verdict: "ready",
      state: null,
      text: `整个持有区间 > 0：${facts}`,
      reading,
    };
  }
  return {
    verdict: "wait",
    state: null,
    text:
      p.verdict === "below"
        ? `区间 < 0：${facts}，不建议`
        : `区间含 0：${facts}`,
    reading,
  };
}

function readWinnerLeads(ctx: GateCtx): GateResult {
  const s = readLeadsSummary(ctx.db, ctx.nowSec);
  const reading = { ...s };
  const text = `记下 ${s.logged} 个，满 ${s.checkDays} 天的 ${s.matured} 个，其中进了池子 ${s.passed} 个（${pct(s.matured > 0 ? s.passed / s.matured : null)}）`;
  if (s.matured < 20) {
    return {
      verdict: "thin",
      state: null,
      text: `${text}，满期的不到 20 个`,
      reading,
    };
  }
  return {
    verdict: "ready",
    state: null,
    text: `${text}，读数齐了，等人看`,
    reading,
  };
}

function readPriceSource(ctx: GateCtx): GateResult {
  const c = loadCrosscheckReport(ctx.db, ctx.nowSec);
  const m = loadMarkoutReport(ctx.db, ctx.nowSec);
  const compared = c.buckets.agree + c.buckets.mismatch;
  const changes = m.verdictChangeCount.alerts + m.verdictChangeCount.positions;
  const reading = {
    settlementCompared: compared,
    settlementMismatch: c.buckets.mismatch,
    settlementRunAt: c.run?.finishedAt ?? null,
    markoutAlerts: m.population.alerts,
    markoutVerdictChanges: m.verdictChangeCount,
  };
  const text = `结算核对 ${compared} 个市场、对不上 ${c.buckets.mismatch} 个；markout 判定会变 ${changes} 条`;
  if (c.run == null && m.run == null) {
    return { verdict: "na", state: null, text: "两个核对都还没跑过", reading };
  }
  if (compared < 50) {
    return {
      verdict: "thin",
      state: null,
      text: `${text}，核对的市场不到 50 个`,
      reading,
    };
  }
  return {
    verdict: "ready",
    state: null,
    text: `${text}，读数齐了，等人看差异讲不讲得清`,
    reading,
  };
}

// ---------------------------------------------------------------------------
// 研究读数（不挂开关，合成一行）

function readResearch(ctx: GateCtx): GateResult {
  const mm = mmLeadReport(ctx.db, ctx.nowSec);
  const fl = freshLongshotReport(ctx.db, ctx.nowSec);
  const fresh = fl.cohorts.fresh;
  const reading = {
    mmLead: {
      readings: mm.readings,
      markets: mm.markets,
      hitRate: mm.hitRate,
      interval: mm.interval,
      enough: mm.enough,
    },
    freshLongshots: {
      bets: fresh.bets,
      markets: fresh.markets,
      winRate: fresh.winRate,
      edge: fresh.edge,
      enough: fresh.enough,
      freshShare: fl.freshShare,
    },
  };
  const mmText = mm.enough
    ? `做市商领先 ${mm.markets} 个市场、同向 ${pct(mm.hitRate)}`
    : `做市商领先 ${mm.markets}/${mm.minMarkets} 个市场，样本不够`;
  const edge = fresh.edge == null ? "—" : `${(fresh.edge * 100).toFixed(1)} 点`;
  const flText = fresh.enough
    ? `新钱包押冷门 ${fresh.markets} 个市场、比市场准 ${edge}`
    : `新钱包押冷门 ${fresh.markets} 个市场，样本不够`;
  return {
    verdict: mm.enough || fresh.enough ? "ready" : "thin",
    state: null,
    text: `${mmText}；${flText}`,
    reading,
  };
}

// ---------------------------------------------------------------------------
// 清单（T1 的消息、T2 的开关总表读同一份）

export const GATES: readonly GateSpec[] = [
  {
    id: "order_push",
    kind: "switch",
    label: "合单推送",
    changes: "大单推送按合单发，先发后改",
    basis: "闸门 A 第 1、2 条：成交间隔稳定、影子期通知覆盖率 ≥ 90%",
    where: ORDER_ENGINE_WHERE,
    manual: false,
    read: readOrderPush,
  },
  {
    id: "small_only_push",
    kind: "switch",
    label: "全小单推送",
    changes: "全是小单拼成的合单也推",
    basis: "闸门 A 第 3 条，且合单推送那两条已过",
    where: ORDER_ENGINE_WHERE,
    manual: false,
    read: readSmallOnlyPush,
  },
  {
    id: "event_merge",
    kind: "switch",
    label: "同事件合并",
    changes: "Telegram 里同一事件的几条合单合成一条",
    basis: "合单推送先开",
    where: ORDER_ENGINE_WHERE,
    manual: false,
    read: readEventMerge,
  },
  {
    id: "main_basis",
    kind: "switch",
    label: "主口径按合单",
    changes: "战绩主口径从逐笔换成合单",
    basis: "闸门 B：并排 30 天、≥ 100 个已结算市场、前 20 个钱包的差异讲得清",
    where: ORDER_ENGINE_WHERE,
    manual: false,
    read: readMainBasis,
  },
  {
    id: "build_accum",
    kind: "switch",
    label: "建仓层并进拆单累计",
    changes: "跨天慢慢建的仓也按拆单累计记、推",
    basis: "拆单累计评估写出「有超额」",
    where: ORDER_ENGINE_WHERE,
    manual: false,
    read: (ctx) =>
      readAccum(ctx, getOrderEngineConfig(ctx.db).buildAccum ? "on" : "off"),
  },
  {
    id: "verdict_push",
    kind: "switch",
    label: "跟单参考进推送",
    changes:
      "Telegram、Discord 大额推送和个人规则通知加「🧭 跟单参考」一行，规则可只收可跟",
    basis: "结论战绩：可跟组满 30 个已结算市场，平均回报高于别追组",
    where: ORDER_ENGINE_WHERE,
    manual: false,
    read: readVerdictPushGate,
  },
  {
    id: "ability_list_live",
    kind: "switch",
    label: "聪明钱提醒按能力名单认",
    changes: "「聪明钱」提醒认能力名单上的钱包，不再认按盈亏选的池子",
    basis:
      "两份名单并排满 30 天、各 30 个已结算事件，新名单赢得更多而且超过运气能解释的范围",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: false,
    read: readAbilityGate,
  },
  {
    id: "segment_push",
    kind: "switch",
    label: "分段优选推送",
    changes: "「分段优选」这一档的信号和别的策略一样对外推送",
    basis:
      "纸面跟单满 100 笔结算，赢的次数比买入价该赢的多 2 个标准差以上；之后和别的档一样，满 200 笔没赢过预期就退役",
    where: { tab: "lines", sub: "signals", label: "对外产出 → 策略信号" },
    manual: false,
    read: readSegmentPush,
  },
  {
    id: "settle_risk_public",
    kind: "switch",
    label: "结算风险分公开",
    changes: "市场卡的读数条和跟单结论带上结算风险低 / 中 / 高",
    basis: "回看：出事的市场满 30 个，高档出事比例至少是基准的两倍",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: false,
    read: readSettleRiskGate,
  },
  {
    id: "my_position_exit",
    kind: "switch",
    label: "聪明钱减仓提醒",
    changes:
      "个人页「我的持仓」可以开「聪明钱减仓」提醒，开了的用户的钱包每小时读一次持仓",
    basis: "每小时最多读 200 个钱包，上限在代码里；按时在跑就行",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readMyPositionExit,
  },
  {
    id: "perps_funding_alerts",
    kind: "switch",
    label: "永续资金费率提醒",
    changes:
      "个人页「监控规则」可以开永续资金费率提醒：某个品种每期费率的绝对值超过用户设的门槛就通知，同一品种 6 小时一次",
    basis: "只读本站的永续行情，不多打上游；按时在跑就行",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readPerpsFunding,
  },
  {
    id: "perps_whale_alerts",
    kind: "switch",
    label: "永续大户动作推送",
    changes:
      "永续大户的开仓、加仓、减仓、平仓、反手推给开了提醒的付费用户，以及勾了这一类的 Telegram 目标和 Discord 路由",
    basis:
      "关口 P2：近 7 天核对满 200 个平仓事件，误报率低于 2%（10 分钟后重读账户，同一品种同方向还持有算误报）",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: false,
    read: readPerpsWhale,
  },
  {
    id: "perps_liq_alerts",
    kind: "switch",
    label: "永续爆仓提醒",
    changes:
      "永续爆仓（上游标出的那部分）一串合计 ≥ $250k 或 5 分钟合计 ≥ $1M 时推给勾了这一类的 Telegram 目标和 Discord 路由，个人页「监控规则」可以开永续爆仓提醒；两个金额在管理页改",
    basis:
      "生产上攒满 7 天成交流水，按现在的门槛试算近 7 天会发的条数不多不少（1 到 140 条）",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readPerpsLiq,
  },
  {
    id: "ladder_alerts",
    kind: "switch",
    label: "阶梯倒挂提醒",
    changes:
      "个人页「监控规则」可以开阶梯倒挂提醒：门槛阶梯里盘口倒挂、扣费后每股差额超过用户设的值就通知，同一条阶梯 3 小时一次",
    basis: "只读本站每 10 分钟的阶梯读数，不多打上游；按时在跑就行",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readLadderAlerts,
  },
  {
    id: "new_market_alerts",
    kind: "switch",
    label: "新盘首批大单提醒",
    changes:
      "个人页「监控规则」可以开新盘首批大单提醒：新盘上线 24 小时内出现够用户门槛的大单就通知，同一个新盘一人一次",
    basis:
      "只读本站的大单告警和新盘表，不多打上游；按时在跑就行。新盘来自市场 WebSocket（按文档，运行器探针确认字段）",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readNewMarketAlerts,
  },
  {
    id: "holder_comment_alerts",
    kind: "switch",
    label: "持仓者发言提醒",
    changes:
      "个人页「监控规则」可以开持仓者发言提醒：本站读到的 Polymarket 评论里，作者持仓够用户门槛（或在聪明钱池里）就通知",
    basis:
      "运营者决定：只读本站存下的评论表，不多打上游；评论是第三方内容，消息里按纯文本引用并写明出处",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readHolderCommentAlerts,
  },
  {
    id: "ai_explain",
    kind: "switch",
    label: "AI 解读（管理页预览）",
    changes:
      "引擎给大幅异动（未平仓量前 200、1 小时变动不少于 15 分）和每周周报调模型写一段中文解读，只在管理页预览；花钱，每天最多 300 次、花费不过每日上限",
    basis:
      "运营者决定：要先有 ANTHROPIC_API_KEY；预览两周、看过核对没过的比例和花费，再决定要不要公开、放哪儿（公开出口另做）",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readAiExplain,
  },
  {
    id: "index_fresh_public",
    kind: "switch",
    label: "新钱包押冷门数公开",
    changes: "指数页、站点地图和数据接口里出现「新钱包押冷门数」",
    basis: "运营者决定：管理页上看过几周的走势，确认这个计数不会被读成点名",
    where: {
      tab: "wf",
      sub: "signal-health",
      label: "阈值重推 → 信号健康度",
    },
    manual: true,
    read: readIndexFresh,
  },
  {
    id: "api_business_open",
    kind: "switch",
    label: "API Business 套餐开卖",
    changes: "API 介绍页上 Business 套餐出现购买按钮（关着时写「联系我们」）",
    basis: "站点所有者确认商用条款（/developers/terms 现在是草稿）",
    where: { tab: "billing", sub: null, label: "会员账单 → API 套餐" },
    manual: true,
    read: readApiBusiness,
  },
  {
    id: "api_free_keys_open",
    kind: "switch",
    label: "免费 API key",
    changes:
      "登录用户在 API 价格页和「我的 → API key」一人能领一把 Free 套餐的 key；关掉后不再发新的，已经领的照用",
    basis:
      "默认开着。所有免费 key 合起来每分钟 600 次封顶，碰到了只影响免费的；想停发再关",
    where: { tab: "billing", sub: null, label: "会员账单 → API 套餐" },
    manual: true,
    read: readApiFreeKeys,
  },
  {
    id: "hedge_tag",
    kind: "switch",
    label: "对冲腿那一行",
    changes: "Telegram 大单推送加「可能是对冲腿」",
    basis: "管理页最近 300 笔抽查里标得准不准",
    where: { tab: "pipes", sub: "tg", label: "下游管线 → Telegram" },
    manual: true,
    read: readHedgeTag,
  },
  {
    id: "same_entity_public",
    kind: "switch",
    label: "疑似同一人（钱包页）",
    changes: "钱包页显示同一人线索",
    basis: "研究读数卡里的组站不站得住",
    where: {
      tab: "wf",
      sub: "order-research",
      label: "阈值重推 → 合单 · 研究读数",
    },
    manual: true,
    read: readSameEntity,
  },
  {
    id: "web_push",
    kind: "switch",
    label: "网页推送",
    changes: "浏览器推送和加到主屏幕可用",
    basis: "运营者生成并设好两个 key",
    where: {
      tab: null,
      sub: null,
      label: "服务器 .env（scripts/web-push-keys.ts 生成）",
    },
    manual: true,
    read: readWebPush,
  },
  {
    id: "overview_outlets",
    kind: "switch",
    label: "全站总览外发",
    changes: "每 4 小时的总览发到 Telegram / Discord",
    basis: "运营者决定要不要",
    where: { tab: "pipes", sub: "tg", label: "下游管线 → Telegram / Discord" },
    manual: true,
    read: readOverviewOutlets,
  },
  {
    id: "holdings_signal",
    kind: "decision",
    label: "决定：持仓变成信号",
    changes: "聪明钱持仓变动进信号",
    basis: "30 个市场以上，整个持有区间 > 0",
    where: {
      tab: "wf",
      sub: "holdings-check",
      label: "阈值重推 → 持仓信号验证",
    },
    manual: false,
    read: readHoldingsSignal,
  },
  {
    id: "accum_record",
    kind: "decision",
    label: "决定：拆单累计进战绩",
    changes: "拆单累计告警进 /record",
    basis: "拆单累计评估写出「有超额」",
    where: {
      tab: "wf",
      sub: "order-research",
      label: "阈值重推 → 合单 · 研究读数",
    },
    manual: false,
    read: (ctx) => readAccum(ctx, null),
  },
  {
    id: "winner_leads",
    kind: "decision",
    label: "决定：大赢家线索进发现漏斗",
    changes: "早期大赢家进聪明钱候选",
    basis: "线索满 30 天后进池子的比例",
    where: { tab: null, sub: null, label: "/winners 页的线索读数" },
    manual: true,
    read: readWinnerLeads,
  },
  {
    id: "price_source",
    kind: "decision",
    label: "决定：结算和 markout 价源切换",
    changes: "结算判定和 markout 换价源",
    basis: "并排核对 1–2 周，差异为零或讲得清",
    where: {
      tab: "wf",
      sub: "settlement-check",
      label: "阈值重推 → 结算口径核对 / markout 价格核对",
    },
    manual: true,
    read: readPriceSource,
  },
  {
    id: "research",
    kind: "research",
    label: "研究读数",
    changes: "不挂开关",
    basis: "做市商领先、新钱包押冷门",
    where: {
      tab: "wf",
      sub: "holdings-check",
      label: "阈值重推 → 持仓信号验证 / 信号健康度",
    },
    manual: true,
    read: readResearch,
  },
];

// ---------------------------------------------------------------------------
// 计算、存表、消息

export interface GateRow {
  id: string;
  verdict: GateDailyVerdict;
  state: GateState;
  text: string;
  waitDays: number | null;
  reading: Record<string, unknown>;
  ms: number;
}

export interface GateDailyRun {
  day: string;
  computedAt: number;
  rows: GateRow[];
  /** 这一轮刚变成「可以开」的（不含要人看的、已经开着的）。 */
  newlyReady: GateRow[];
}

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 算一遍全部编号（不存表）。clock 只给测试用：读数前后各取一次，算耗时。 */
export function computeGates(
  ctx: Omit<GateCtx, "memo">,
  gates: readonly GateSpec[] = GATES,
  clock: () => number = () => performance.now(),
): GateRow[] {
  const full: GateCtx = { ...ctx, memo: new Map() };
  return gates.map((g) => {
    const t0 = clock();
    let res: GateResult;
    try {
      res = g.read(full);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      res = {
        verdict: "na",
        state: null,
        text: `读不到：${msg.slice(0, 120)}`,
        reading: { error: msg },
      };
    }
    const ms = Math.round(clock() - t0);
    if (ms > GATE_READ_LIMIT_MS) {
      res = {
        verdict: "na",
        state: res.state,
        text: `读不到：读了 ${Math.round(ms / 1000)} 秒，超过 ${GATE_READ_LIMIT_MS / 1000} 秒上限`,
        reading: { timeoutMs: ms },
      };
    }
    return {
      id: g.id,
      verdict: res.verdict,
      state: res.state,
      text: res.text,
      waitDays: res.waitDays ?? null,
      reading: res.reading,
      ms,
    };
  });
}

function readState(db: DB): Record<string, GateDailyVerdict> {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(GATE_DAILY_STATE_KEY) as { value: string | null } | undefined;
  try {
    const v = JSON.parse(row?.value ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** 哪些编号这一轮刚变成「可以开」：不要人看、不是研究读数、开关不是已开，上一次的结论不是 ready。 */
export function pickNewlyReady(
  rows: readonly GateRow[],
  prev: Record<string, GateDailyVerdict>,
  gates: readonly GateSpec[] = GATES,
): GateRow[] {
  const spec = new Map(gates.map((g) => [g.id, g]));
  return rows.filter((r) => {
    const g = spec.get(r.id);
    if (!g || g.manual || g.kind === "research") return false;
    if (r.state === "on" || r.verdict !== "ready") return false;
    return prev[r.id] !== "ready";
  });
}

/**
 * 一天算一次：今天算过就返回 null。claim-first（先记日期再算），算的过程中抛错也不会一天里反复重算。
 * 结果存进 gate_daily，结论记进 gate_daily_state，顺手删掉 400 天以前的行。
 */
export function maybeComputeGateDaily(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  env: Record<string, string | undefined> = process.env,
  gates: readonly GateSpec[] = GATES,
): GateDailyRun | null {
  const day = utcDay(nowSec);
  const last = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(GATE_DAILY_DAY_KEY) as { value: string | null } | undefined;
  if (last?.value === day) return null;
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    GATE_DAILY_DAY_KEY,
    day,
  );
  const rows = computeGates({ db, nowSec, env }, gates);
  const prev = readState(db);
  const newlyReady = pickNewlyReady(rows, prev, gates);
  const next: Record<string, GateDailyVerdict> = { ...prev };
  for (const r of rows) next[r.id] = r.verdict;
  const ins = db.prepare(
    `INSERT OR REPLACE INTO gate_daily (day, gate_id, verdict, state, text, wait_days, reading, ms, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    for (const r of rows) {
      ins.run(
        day,
        r.id,
        r.verdict,
        r.state,
        r.text,
        r.waitDays,
        JSON.stringify(r.reading),
        r.ms,
        nowSec,
      );
    }
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      GATE_DAILY_STATE_KEY,
      JSON.stringify(next),
    );
    db.prepare("DELETE FROM gate_daily WHERE day < ?").run(
      utcDay(nowSec - GATE_DAILY_KEEP_DAYS * 86_400),
    );
  })();
  return { day, computedAt: nowSec, rows, newlyReady };
}

interface StoredRow {
  day: string;
  gate_id: string;
  verdict: GateDailyVerdict;
  state: GateState;
  text: string;
  wait_days: number | null;
  reading: string;
  ms: number;
  computed_at: number;
}

export interface StoredGateDay {
  day: string;
  computedAt: number;
  rows: GateRow[];
}

/** 最新一天的读数（或指定的那一天）；表里没有是 null。行按清单的顺序。 */
export function readGateDaily(
  db: DB,
  day?: string,
  gates: readonly GateSpec[] = GATES,
): StoredGateDay | null {
  const d =
    day ??
    (
      db.prepare("SELECT MAX(day) AS d FROM gate_daily").get() as {
        d: string | null;
      }
    ).d;
  if (!d) return null;
  const stored = db
    .prepare("SELECT * FROM gate_daily WHERE day = ?")
    .all(d) as StoredRow[];
  if (stored.length === 0) return null;
  const order = new Map(gates.map((g, i) => [g.id, i]));
  stored.sort(
    (a, b) => (order.get(a.gate_id) ?? 999) - (order.get(b.gate_id) ?? 999),
  );
  return {
    day: d,
    computedAt: Math.max(...stored.map((r) => r.computed_at)),
    rows: stored.map((r) => ({
      id: r.gate_id,
      verdict: r.verdict,
      state: r.state,
      text: r.text,
      waitDays: r.wait_days,
      reading: safeJson(r.reading),
      ms: r.ms,
    })),
  };
}

const safeJson = (s: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

/** 每个编号最近 days 天的结论（开关总表看走势用），新的在前。 */
export function readGateHistory(
  db: DB,
  days = 14,
): { day: string; verdicts: Record<string, GateDailyVerdict> }[] {
  const rows = db
    .prepare(
      `SELECT day, gate_id, verdict FROM gate_daily
        WHERE day IN (SELECT DISTINCT day FROM gate_daily ORDER BY day DESC LIMIT ?)
        ORDER BY day DESC`,
    )
    .all(days) as { day: string; gate_id: string; verdict: GateDailyVerdict }[];
  const out = new Map<string, Record<string, GateDailyVerdict>>();
  for (const r of rows) {
    const m = out.get(r.day) ?? {};
    m[r.gate_id] = r.verdict;
    out.set(r.day, m);
  }
  return [...out].map(([day, verdicts]) => ({ day, verdicts }));
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const VERDICT_WORD: Record<GateDailyVerdict, string> = {
  ready: "可以开",
  wait: "再等",
  thin: "样本不够",
  na: "读不到",
};

const ICON: Record<GateDailyVerdict | "on", string> = {
  ready: "✅",
  wait: "⏳",
  thin: "🔸",
  na: "⚪",
  on: "🟢",
};

/** 一行的结论用词：已开的写「已开」；要人看的 ready 写「读数齐了」；决定的 ready 写「可以定」。 */
export function verdictWord(row: GateRow, spec: GateSpec | undefined): string {
  if (row.state === "on") return "已开";
  if (row.verdict === "wait" && row.waitDays != null)
    return `再等 ${row.waitDays} 天`;
  if (row.verdict !== "ready") return VERDICT_WORD[row.verdict];
  if (spec?.kind === "research") return "有读数";
  if (spec?.manual) return "读数齐了";
  return spec?.kind === "decision" ? "可以定" : "可以开";
}

/** 每日自检后面那一段（HTML，Telegram 用）。表里没有读数时返回空串。 */
export function renderGateSection(
  stored: StoredGateDay | null,
  gates: readonly GateSpec[] = GATES,
): string {
  if (!stored) return "";
  const spec = new Map(gates.map((g) => [g.id, g]));
  const lines = stored.rows.map((r) => {
    const g = spec.get(r.id);
    const icon = r.state === "on" ? ICON.on : ICON[r.verdict];
    return `${icon} ${esc(g?.label ?? r.id)}：${esc(verdictWord(r, g))} · ${esc(r.text)}`;
  });
  return [`🚦 开关与闸门 · ${stored.day} 算`, ...lines].join("\n");
}

/** 「可以开了」那一条（HTML）。 */
export function renderReadyMessage(
  row: GateRow,
  gates: readonly GateSpec[] = GATES,
): string {
  const g = gates.find((x) => x.id === row.id);
  const label = g?.label ?? row.id;
  const act = g?.kind === "decision" ? "可以定了" : "可以开了";
  return [
    `✅ ${act}：${esc(label)}`,
    `读数：${esc(row.text)}`,
    g ? `依据：${esc(g.basis)}` : "",
    g
      ? isAutoSwitch(g.id)
        ? `连续 ${AUTO_RULES.streakDays} 天达标就自动打开，不用你动手。不想让它自己开，去管理页「开关总表」点「只手动」。`
        : `去管理页「${esc(g.where.label)}」${g.kind === "decision" ? "看读数" : "翻开关"}。这条只是读数，不碰任何开关。`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * 引擎每轮调用：今天没算过就算一遍，刚变成「可以开」的各发一条。send 没配时照样算、照样存（读数和
 * 管理页不依赖运维出口），「可以开了」那条就不发了（结论照样记下，不会第二天补发）。
 */
export async function maybeGateDaily(
  db: DB,
  send: ((html: string) => Promise<void>) | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<GateDailyRun | null> {
  const run = maybeComputeGateDaily(db, nowSec);
  if (!run || !send) return run;
  for (const r of run.newlyReady) {
    await send(renderReadyMessage(r));
  }
  return run;
}
