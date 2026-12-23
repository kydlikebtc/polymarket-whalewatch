import { z } from "zod";
import { createBoundedCache } from "./boundedCache";
import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";

// 结算进度(2026-11-03,Data API v2 /v2/resolutions)。市场走到 UMA 结算的哪一步:
// 还没人提议、提议在挑战期、提议被质疑、升级到 UMA 投票、已结算。
//
// **只展示,不进战绩。** 战绩与仓位的结算判定仍只认 gamma(lib/gamma isSettled,
// 与 alertOutcomes / follow 同一条线)。这里读到「已结算」也不回填任何东西 ——
// 换判定源会改已公布的数字,要先并排核对,不在这一批做。
//
// 2026-11-03 线上实测(文档没写全的地方):
//   - 一次只查一个 condition。文档说 condition 可传逗号分隔的 ≤20 个,但两个 id
//     的请求(逗号原样、%2C 编码各试一次)都被上游拒了;单个 id 次次 200。
//   - 未命中 = `{"data":[]}`。
//   - 价格是字符串:"69" = 未设置;"0" = 第二个结果(No);1e18 = 第一个结果
//     (Yes);0.5e18 = 五五开。与 UMA CTF 适配器的 payouts 构造同一套映射。
//   - 实见四种行:posed(无提议)、proposed(带 expected_settlement_time 与
//     settlement_time_basis)、challenged(首个提议被质疑 —— 实见一例**挂了 8 个
//     月**、was_disputed 仍为 false,gamma 那边对它报 "disputed")、resolved。
//     resolved 有两种形状:UMA 行(price 是终局价)与 CTF 终局行(无 question_id,
//     有 payouts / resolved_at / was_arbitrated,transaction_hash 为空串)。
//   - last_update_timestamp 两种格式:UMA 行是秒级时间戳字符串,CTF 行是 RFC3339。
//   - 上游自己对未结算行缓存 5 秒、全部已结算缓存 10 分钟。

export type ResolutionPhase =
  | "pending" // 还没人提议
  | "proposed" // 提议在挑战期内(含重新提议)
  | "challenged" // 首个提议被质疑,等重新提议
  | "disputed" // 重新提议又被质疑,交 UMA 投票 / 仲裁
  | "resolved"
  | "unknown"; // 没见过的 status,原样展示

// 文档列的全部取值。condition 行还可能是 active / arbitration(原生 v2 生命周期)。
const PHASE_BY_STATUS: Record<string, ResolutionPhase> = {
  initialized: "pending",
  posed: "pending",
  active: "pending",
  proposed: "proposed",
  reproposed: "proposed",
  challenged: "challenged",
  disputed: "disputed",
  arbitration: "disputed",
  resolved: "resolved",
};

export function phaseOf(status: string): ResolutionPhase {
  return PHASE_BY_STATUS[status.trim().toLowerCase()] ?? "unknown";
}

/** 一份提议或终局:落在哪个结果上(0 = outcomes[0]),或五五开。 */
export type Verdict = { kind: "outcome"; index: 0 | 1 } | { kind: "split" };

const UNSET_PRICE = "69";

/**
 * UMA 价格字符串 → 结果。只认三个合法值;"69"(未设置)、空串和任何别的数
 * 都是 null —— 读不出就不猜。
 */
export function verdictFromPrice(
  raw: string | null | undefined,
): Verdict | null {
  if (raw == null) return null;
  const s = raw.trim();
  if (s === "0") return { kind: "outcome", index: 1 };
  if (s === "1000000000000000000") return { kind: "outcome", index: 0 };
  if (s === "500000000000000000") return { kind: "split" };
  return null;
}

/** CTF 终局 payouts(每股 micro-USDC,[outcome0, outcome1])→ 结果。 */
export function verdictFromPayouts(
  payouts: readonly number[] | null | undefined,
): Verdict | null {
  if (!payouts || payouts.length !== 2) return null;
  const [a, b] = payouts;
  if (!(a >= 0 && b >= 0) || a + b <= 0) return null;
  if (a > 0 && b > 0) return a === b ? { kind: "split" } : null;
  return { kind: "outcome", index: a > 0 ? 0 : 1 };
}

const isSet = (p: string | null | undefined): boolean =>
  p != null && p.trim() !== "" && p.trim() !== UNSET_PRICE;

/** 秒级时间戳字符串、数字或 RFC3339 → 秒;坏值 null。 */
export function parseResolutionTs(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    return Math.floor(v > 1e12 ? v / 1000 : v);
  }
  if (typeof v !== "string" || v.trim() === "") return null;
  const s = v.trim();
  if (/^\d+$/.test(s)) return parseResolutionTs(Number(s));
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

const optStr = z.string().nullable().optional().catch(null);
const optBool = z.boolean().nullable().optional().catch(null);
const optInt = z.number().int().nullable().optional().catch(null);

// Protocol V2 走 UMA 结算的市场(2026-12-04 起,下一轮脑暴 W4):行上多一个 uma 对象,写当前这一轮
// (cycle,从 1 数;每次质疑开新的一轮)的请求、提议和质疑。文档(Get resolution state,12-11 读):
//   - state:requested / proposed / disputed / settled;
//   - proposal:proposer、price(1e18 刻度的数字串)、proposed_at、expires_at(挑战期结束)、
//     transaction_hash、log_index;dispute:disputer、disputed_at、…;都可以是 null;
//   - proposal_count、dispute_count:所有轮加起来;settled_price:settled 时才有。
// 顶层 status 是市场自己的结算状态(V2 的 initialized / active / arbitration / resolved),
// **UMA 结清之前不动** —— 所以这类市场光看 status 一直是「待提议」,阶段要从 uma 推(toState)。
// 文档没有保证金(bond)字段,本站也不猜。
const UmaProposalSchema = z
  .object({
    proposer: optStr,
    price: optStr,
    proposed_at: optStr,
    expires_at: optStr,
  })
  .nullable()
  .optional()
  .catch(null);
const UmaDisputeSchema = z
  .object({
    disputer: optStr,
    disputed_at: optStr,
  })
  .nullable()
  .optional()
  .catch(null);
const UmaSchema = z
  .object({
    state: z.string().min(1),
    cycle: optInt,
    requested_at: optStr,
    proposal_count: optInt,
    dispute_count: optInt,
    proposal: UmaProposalSchema,
    dispute: UmaDisputeSchema,
    settled_price: optStr,
  })
  .nullable()
  .optional()
  .catch(null);

/** V2 市场 UMA 结算的当前这一轮(uma 对象);不走 UMA 的市场是 null。 */
export interface UmaRound {
  /** requested / proposed / disputed / settled(小写,开放集)。 */
  state: string;
  /** 第几轮(从 1 数;每次质疑开新的一轮);上游没给 null。 */
  cycle: number | null;
  requestedAt: number | null;
  /** 所有轮加起来的提议、质疑次数。 */
  proposalCount: number;
  disputeCount: number;
  /** 这一轮的提议:落在哪边、谁提的、什么时候、挑战期到几点。没有提议全是 null。 */
  proposed: Verdict | null;
  proposer: string | null;
  proposedAt: number | null;
  /** 挑战期结束(过了没人质疑就结清)。 */
  challengeEndsAt: number | null;
  /** 这一轮的质疑。 */
  disputer: string | null;
  disputedAt: number | null;
  /** UMA 结清的价格(settled 时才有)。 */
  settled: Verdict | null;
}

const RowSchema = z.object({
  condition_id: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  status: z.string().min(1),
  was_disputed: optBool,
  was_arbitrated: optBool,
  extended_review: optBool,
  proposed_price: optStr,
  reproposed_price: optStr,
  price: optStr,
  payouts: z.array(z.number()).nullable().optional().catch(null),
  expected_settlement_time: optStr,
  last_update_timestamp: z.unknown().optional(),
  resolved_at: optStr,
  uma: UmaSchema,
});

export interface ResolutionState {
  conditionId: string; // 小写
  /** 上游原样 status(小写),给 unknown 阶段兜底展示。 */
  status: string;
  phase: ResolutionPhase;
  /**
   * 挑战期 / 被质疑 / 争议中:当前那份提议;已结算:终局结果;其余 null。
   * 读不出(价格不是三个合法值之一)也是 null。
   */
  verdict: Verdict | null;
  /**
   * 曾被质疑。was_disputed 不够用:实测 challenged 行它仍是 false。所以生命周期
   * 本身走过质疑(challenged / reproposed / disputed / arbitration)、或有过重新
   * 提议,都算。
   */
  contested: boolean;
  /** 托管提议超过正常到期、还在复核。 */
  extendedReview: boolean;
  /** 预计结算(秒)。上游原话:不是保证的截止时间。 */
  expectedAt: number | null;
  /** 最近一次生命周期事件(秒)。 */
  updatedAt: number | null;
  /** 链上结算时刻(秒),只有终局行有。 */
  resolvedAt: number | null;
  wasArbitrated: boolean | null;
  /** V2 市场的 UMA 这一轮(W4);不走 UMA、或者上游没给是 null。 */
  uma?: UmaRound | null;
}

const CONTESTED_STATUSES = new Set([
  "challenged",
  "reproposed",
  "disputed",
  "arbitration",
]);

const lowerAddr = (v: string | null | undefined): string | null =>
  v && /^0x[0-9a-fA-F]{40}$/.test(v.trim()) ? v.trim().toLowerCase() : null;

function toUma(u: NonNullable<z.infer<typeof UmaSchema>>): UmaRound {
  const p = u.proposal ?? null;
  const d = u.dispute ?? null;
  return {
    state: u.state.trim().toLowerCase(),
    cycle: u.cycle != null && u.cycle > 0 ? u.cycle : null,
    requestedAt: parseResolutionTs(u.requested_at),
    proposalCount: Math.max(0, u.proposal_count ?? 0),
    disputeCount: Math.max(0, u.dispute_count ?? 0),
    proposed: verdictFromPrice(p?.price),
    proposer: lowerAddr(p?.proposer),
    proposedAt: parseResolutionTs(p?.proposed_at),
    challengeEndsAt: parseResolutionTs(p?.expires_at),
    disputer: lowerAddr(d?.disputer),
    disputedAt: parseResolutionTs(d?.disputed_at),
    settled: verdictFromPrice(u.settled_price),
  };
}

/**
 * V2 的 UMA 这一轮 → 本站的阶段和提议。只在顶层 status 还说不出(待提议、没见过的状态)时用:
 * 顶层已经是已结算或仲裁中,就听顶层的。
 *   - settled:已结算,结果是 UMA 结清的价;
 *   - proposed:挑战期;不是第一轮(前面被质疑过)就是重新提议;
 *   - disputed:这一轮的提议被质疑了 —— 质疑满两次交 UMA 投票,不然等重新提议;
 *   - requested:等人提议;前面被质疑过(第二轮起)算「被质疑,等重新提议」。
 */
export function umaPhase(
  u: UmaRound,
): { phase: ResolutionPhase; verdict: Verdict | null } | null {
  const retried = (u.cycle ?? 1) > 1 || u.disputeCount > 0;
  switch (u.state) {
    case "settled":
      return { phase: "resolved", verdict: u.settled ?? u.proposed };
    case "proposed":
      return { phase: "proposed", verdict: u.proposed };
    case "disputed":
      return {
        phase: u.disputeCount >= 2 ? "disputed" : "challenged",
        verdict: u.proposed,
      };
    case "requested":
      return { phase: retried ? "challenged" : "pending", verdict: null };
    default:
      return null;
  }
}

function toState(r: z.infer<typeof RowSchema>): ResolutionState {
  const status = r.status.trim().toLowerCase();
  const uma = r.uma ? toUma(r.uma) : null;
  const fromUma =
    uma && (phaseOf(status) === "pending" || phaseOf(status) === "unknown")
      ? umaPhase(uma)
      : null;
  if (fromUma) {
    return {
      conditionId: r.condition_id.toLowerCase(),
      status,
      phase: fromUma.phase,
      verdict: fromUma.verdict,
      contested:
        r.was_disputed === true ||
        uma!.disputeCount > 0 ||
        (uma!.cycle ?? 1) > 1,
      extendedReview: r.extended_review === true,
      expectedAt: parseResolutionTs(r.expected_settlement_time),
      updatedAt: parseResolutionTs(r.last_update_timestamp),
      resolvedAt: parseResolutionTs(r.resolved_at),
      wasArbitrated: r.was_arbitrated ?? null,
      uma,
    };
  }
  const phase = phaseOf(status);
  const proposed = verdictFromPrice(r.proposed_price);
  const reproposed = verdictFromPrice(r.reproposed_price);
  let verdict: Verdict | null = null;
  if (phase === "proposed") {
    verdict = status === "reproposed" ? (reproposed ?? proposed) : proposed;
  } else if (phase === "challenged") {
    verdict = proposed;
  } else if (phase === "disputed") {
    verdict = reproposed ?? proposed;
  } else if (phase === "resolved") {
    verdict = verdictFromPayouts(r.payouts) ?? verdictFromPrice(r.price);
  }
  return {
    conditionId: r.condition_id.toLowerCase(),
    status,
    phase,
    verdict,
    contested:
      r.was_disputed === true ||
      CONTESTED_STATUSES.has(status) ||
      isSet(r.reproposed_price),
    extendedReview: r.extended_review === true,
    expectedAt: parseResolutionTs(r.expected_settlement_time),
    updatedAt: parseResolutionTs(r.last_update_timestamp),
    resolvedAt: parseResolutionTs(r.resolved_at),
    wasArbitrated: r.was_arbitrated ?? null,
    uma,
  };
}

/**
 * 读 /v2/resolutions 的 body,按 condition 归一。坏行单独跳过;同一 condition
 * 出现两次时留第一行(文档:每个 condition 一行,上游已按「原生 v2 → UMA → CTF
 * 终局」挑好)。
 */
export function parseResolutionRows(
  body: unknown,
): Map<string, ResolutionState> {
  const out = new Map<string, ResolutionState>();
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return out;
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return out;
  for (const raw of data) {
    const p = RowSchema.safeParse(raw);
    if (!p.success) continue;
    const state = toState(p.data);
    if (!out.has(state.conditionId)) out.set(state.conditionId, state);
  }
  return out;
}

const UA = { "User-Agent": "polymarket-whalewatch" };

/** 一次请求、一个市场。上游非 2xx 抛错;未命中返回 null。 */
export async function fetchResolution(
  conditionId: string,
): Promise<ResolutionState | null> {
  const cid = conditionId.toLowerCase();
  const res = await fetchWithRetry(
    dataApiV2Url("/resolutions", { condition: cid }),
    {
      attempts: 2,
      timeoutMs: 10_000,
      headers: UA,
      label: "fetchResolution",
    },
  );
  if (!res.ok) throw new Error(`fetchResolution ${res.status}`);
  return parseResolutionRows(await res.json()).get(cid) ?? null;
}

// 进程内缓存,雷达与市场卡共用。按阶段分三档:
//   - 已结算是终局:10 分钟(与上游自己的缓存同档);
//   - 还没人提议、或上游没有记录:5 分钟。这类市场离结算还远,而挑战期按小时
//     计(实测 2 小时),晚 5 分钟看到新提议无妨;雷达查的市场多半在这一档,
//     这一档决定了雷达的常态上游开销;
//   - 其余(挑战期、被质疑、争议中、没见过的状态):1 分钟。
// 键空间可被枚举(任何 condition id 都合法),所以有上限。失败不缓存。
const LIVE_TTL_MS = 60_000;
const QUIET_TTL_MS = 5 * 60_000;
const FINAL_TTL_MS = 10 * 60_000;
const CACHE_MAX = 2000;

type Entry = { state: ResolutionState | null };
const newCaches = () => ({
  live: createBoundedCache<Entry>(LIVE_TTL_MS, CACHE_MAX),
  quiet: createBoundedCache<Entry>(QUIET_TTL_MS, CACHE_MAX),
  final: createBoundedCache<Entry>(FINAL_TTL_MS, CACHE_MAX),
});
let caches = newCaches();

/** 测试用:清空进程内缓存。 */
export function __resetResolutionCache(): void {
  caches = newCaches();
}

function cacheFor(state: ResolutionState | null) {
  if (state == null || state.phase === "pending") return caches.quiet;
  if (state.phase === "resolved") return caches.final;
  return caches.live;
}

function cached(cid: string): Entry | undefined {
  return caches.final.get(cid) ?? caches.quiet.get(cid) ?? caches.live.get(cid);
}

/**
 * 单个市场的结算进度查看(市场卡「查结算进度」)的限流档:一次 1 个上游请求。
 * 站内 /api/market/[cid]/resolution 按访客、对外 /api/market-card/[cid]/resolution
 * 按 key 计主体预算,全站上限(guardExpensive 的路由名 market-resolution)两边共用。
 */
export const RESOLUTION_LIMITS = { perIp: 30, global: 120, cost: 1 };

export interface ResolutionBatch {
  /** 键 = 小写 condition id;值 null = 上游没有这个市场的结算记录。 */
  states: Map<string, ResolutionState | null>;
  /** 上游失败的市场,不在 states 里(判不了,不是「没有记录」)。 */
  failed: string[];
}

/**
 * 一批市场的结算进度:先读缓存,其余逐个打上游(并发 `concurrency`)。
 * 单个失败只记进 failed,不连累整批。
 */
export async function getResolutions(
  conditionIds: string[],
  opts: {
    concurrency?: number;
    fetcher?: (cid: string) => Promise<ResolutionState | null>;
  } = {},
): Promise<ResolutionBatch> {
  const { concurrency = 6, fetcher = fetchResolution } = opts;
  const ids = [...new Set(conditionIds.map((c) => c.toLowerCase()))];
  const states = new Map<string, ResolutionState | null>();
  const failed: string[] = [];
  const misses: string[] = [];
  for (const cid of ids) {
    const hit = cached(cid);
    if (hit) states.set(cid, hit.state);
    else misses.push(cid);
  }
  await mapLimit(misses, concurrency, async (cid) => {
    try {
      const state = await fetcher(cid);
      cacheFor(state).set(cid, { state });
      states.set(cid, state);
    } catch {
      failed.push(cid);
    }
  });
  return { states, failed };
}
