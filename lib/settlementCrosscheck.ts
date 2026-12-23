import { z } from "zod";
import type { DB } from "./db";
import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import { PUSHED_EXISTS } from "./recordFeed";
import { isSyntheticConditionId } from "./settlementExit";
import {
  getResolutions,
  type ResolutionBatch,
  type ResolutionState,
} from "./resolutions";

// 结算口径并排核对(第二轮 U16,2026-11-05)。**只出报告。**
//
// 本站判「结算了、谁赢了」只认 gamma(lib/gamma isSettled:closed 且不在 UMA 争议中,
// 结果读 outcomePrices),策略信号的平仓、告警成绩、/record 全靠它。Polymarket 的
// Data API v2 另有两处能说同一件事:/v2/resolutions(链上结算记录,带 resolved_at)
// 和 /v2/tokens(每个 token 的 resolved 与 final_price)。哪天要换结算源,先得知道
// 三边在本站已经结算过的市场上是不是说的一回事、差多少时间 —— 这就是这份报告。
//
// 范围:本站已经按 gamma 结算的市场 —— 已结算的策略信号和已结算的告警成绩涉及的每个
// 市场;另加还有没结算信号的市场,用来数「v2 已经结了、本站还在等 gamma」的。
// gamma 这一边**不重新问 gamma**,用的是本站当时记下的结算价(信号的平仓价、告警的
// 结算价),因为要比的是已经发布出去的那个结果。
//
// 引擎每 10 分钟一轮(worker/embeddedEngine.ts),每轮最多 60 个市场,两个接口各问一次:
//   - /v2/resolutions:一次只能问一个市场(lib/resolutions.ts 实测);
//   - /v2/tokens:文档说一次最多 10 个 condition、逗号分隔,但逗号拼接的写法这边的
//     探测工具发不出去,没能实测;单个 condition 的写法 2026-11-05 实测过,所以先一个
//     一个问,不赌没验证过的形状。只看 CLOB 那一对 token(module v1_ctf,与 gamma 的
//     clobTokenIds 同一对),同一个 condition 下还会回一对 module "binary" 的。
// 判了终局(两边都 resolved)的不再问;没结的(提议中、被质疑、争议中)6 小时后再问;
// 本站已经结了、上游却查不到的问满 4 次不再问(本站还没结的一直问,v2 可能后来才有);
// 查询失败的 1 小时后重试。组合盘的假 condition(lib/settlementExit)不在范围里。
//
// 不写任何结算、战绩、告警或信号表,只写自己的 settlement_crosscheck(上游答复的
// 缓存,删了重查就回来)。换不换结算源由人看了报告再定(规划里的关口二)。

export const CROSSCHECK_RULES = {
  version: 1,
  /** 引擎多久跑一轮(分钟)。 */
  tickMin: 10,
  /** 一轮最多核对几个市场(每个市场两个请求)。 */
  perRound: 60,
  concurrency: 4,
  /** 没到终局的,多久以后再问。 */
  recheckSec: 6 * 3600,
  /** 上一次查询失败的,多久以后重试。 */
  retrySec: 3600,
  /** 上游查不到的,问满几次不再问。 */
  missingAttempts: 4,
  /** 报告里每张清单最多列几行。 */
  listLimit: 50,
  /**
   * 时间差超过这么多算「慢」,单独数。本站自己的节奏能解释一个多小时:跟单结算 5 分钟
   * 一轮,但还没结的市场 gamma 信息缓存一小时(lib/gamma getMarketMeta)。
   */
  slowLagSec: 2 * 3600,
} as const;

export const CROSSCHECK_RUN_KEY = "settlement_crosscheck_run";

/** 一个市场的结果:outcomes[0] 赢、outcomes[1] 赢、五五开,或读不出。 */
export type VerdictKey = "0" | "1" | "split" | "other";

const VALID_CID = /^0x[0-9a-f]{64}$/;

/**
 * 某个结果的结算价 → 整个市场的结果(二元市场:一边 1 另一边就是 0)。
 * 结果序号不是 0/1、价格不是 1 / 0 / 0.5 附近 → other(读不出,不猜)。
 */
export function verdictFromOutcomePrice(
  outcomeIndex: number | null | undefined,
  price: number | null | undefined,
): VerdictKey {
  if (outcomeIndex !== 0 && outcomeIndex !== 1) return "other";
  if (price == null || !Number.isFinite(price)) return "other";
  if (price >= 0.99) return outcomeIndex === 0 ? "0" : "1";
  if (price <= 0.01) return outcomeIndex === 0 ? "1" : "0";
  if (Math.abs(price - 0.5) <= 0.01) return "split";
  return "other";
}

/** 两个结果各自的结算价 → 市场的结果。 */
export function verdictFromPair(
  p0: number | null,
  p1: number | null,
): VerdictKey {
  if (p0 == null || p1 == null) return "other";
  if (p0 >= 0.99 && p1 <= 0.01) return "0";
  if (p1 >= 0.99 && p0 <= 0.01) return "1";
  if (Math.abs(p0 - 0.5) <= 0.01 && Math.abs(p1 - 0.5) <= 0.01) return "split";
  return "other";
}

// ---------------------------------------------------------------- 本站这一边

/** 一个市场在本站的结算情况(只读本地表)。 */
export interface LocalMarket {
  conditionId: string;
  title: string | null;
  /** 两个结果的名字(从本站记录里捡的,没见过的是 null),只给报告显示用。 */
  labels: [string | null, string | null];
  /** 已结算的信号与告警给出的结果(读得出的),去重;两种以上 = 本站自己前后不一。 */
  verdicts: Exclude<VerdictKey, "other">[];
  /** 读不出结果的本站记录条数(结果序号缺失,或结算价不在 1 / 0 / 0.5 附近)。 */
  unreadable: number;
  settledSignals: number;
  /** 其中已经公开发出去的(与 /record 同一条准入判据)。 */
  publishedSettled: number;
  openSignals: number;
  publishedOpen: number;
  settledAlerts: number;
  /** 本站最早结算这个市场上一条信号的时刻;只有告警的市场没有(告警不记结算时刻)。 */
  firstSettledTs: number | null;
  /** 排队用:最近一次结算或告警的先后。 */
  recency: number;
}

interface SignalRow {
  cid: string | null;
  oi: number | null;
  outcome: string | null;
  price: number | null;
  settled: number;
  settledTs: number | null;
  title: string | null;
  published: number;
  id: number;
}

interface AlertRow {
  cid: string | null;
  oi: number | null;
  outcome: unknown;
  price: number | null;
  n: number;
  lastId: number;
  title: string | null;
}

/** 本站结算过、或还有没结算信号的全部市场。 */
export function loadLocalMarkets(db: DB): Map<string, LocalMarket> {
  const out = new Map<string, LocalMarket>();
  const get = (cid: string, title: string | null): LocalMarket => {
    let m = out.get(cid);
    if (!m) {
      m = {
        conditionId: cid,
        title: null,
        labels: [null, null],
        verdicts: [],
        unreadable: 0,
        settledSignals: 0,
        publishedSettled: 0,
        openSignals: 0,
        publishedOpen: 0,
        settledAlerts: 0,
        firstSettledTs: null,
        recency: 0,
      };
      out.set(cid, m);
    }
    if (m.title == null && title) m.title = title;
    return m;
  };
  const addVerdict = (m: LocalMarket, v: VerdictKey, n: number) => {
    if (v === "other") m.unreadable += n;
    else if (!m.verdicts.includes(v)) m.verdicts.push(v);
  };
  const addLabel = (m: LocalMarket, oi: number | null, name: unknown) => {
    if ((oi === 0 || oi === 1) && m.labels[oi] == null) {
      if (typeof name === "string" && name.trim() !== "")
        m.labels[oi] = name.trim();
    }
  };
  const inScope = (cid: string | null): cid is string =>
    cid != null && VALID_CID.test(cid) && !isSyntheticConditionId(cid);

  const signals = db
    .prepare(
      `SELECT lower(s.condition_id) AS cid, s.outcome_index AS oi,
              s.outcome AS outcome, s.exit_price AS price, s.settled AS settled,
              s.settled_ts AS settledTs, s.title AS title, s.id AS id,
              CASE WHEN ${PUSHED_EXISTS} THEN 1 ELSE 0 END AS published
         FROM strategy_signals s`,
    )
    .all() as SignalRow[];
  for (const r of signals) {
    if (!inScope(r.cid)) continue;
    const m = get(r.cid, r.title);
    addLabel(m, r.oi, r.outcome);
    if (r.settled === 1) {
      m.settledSignals++;
      if (r.published === 1) m.publishedSettled++;
      addVerdict(m, verdictFromOutcomePrice(r.oi, r.price), 1);
      if (r.settledTs != null) {
        m.firstSettledTs =
          m.firstSettledTs == null
            ? r.settledTs
            : Math.min(m.firstSettledTs, r.settledTs);
        m.recency = Math.max(m.recency, r.settledTs);
      }
    } else {
      m.openSignals++;
      if (r.published === 1) m.publishedOpen++;
    }
  }

  // 告警只看已结算的;按 (市场, 结果, 结算价) 聚合,一个市场几十条告警也只是几行。
  // payload 不是合法 JSON 的行先滤掉(json_extract 碰到坏 JSON 会让整条查询报错)。
  const alerts = db
    .prepare(
      `SELECT cid, oi, price, COUNT(*) AS n, MAX(id) AS lastId, MAX(title) AS title,
              MAX(outcome) AS outcome
         FROM (SELECT a.id AS id,
                      lower(json_extract(a.payload, '$.conditionId')) AS cid,
                      json_extract(a.payload, '$.outcomeIndex') AS oi,
                      json_extract(a.payload, '$.outcome') AS outcome,
                      json_extract(a.payload, '$.title') AS title,
                      ao.resolution_price AS price
                 FROM alert_outcomes ao JOIN alerts a ON a.id = ao.alert_id
                WHERE ao.resolved = 1 AND json_valid(a.payload))
        GROUP BY cid, oi, price`,
    )
    .all() as AlertRow[];
  for (const r of alerts) {
    if (!inScope(r.cid)) continue;
    const m = get(r.cid, typeof r.title === "string" ? r.title : null);
    addLabel(m, r.oi, r.outcome);
    m.settledAlerts += r.n;
    addVerdict(m, verdictFromOutcomePrice(r.oi, r.price), r.n);
    // 告警没有结算时刻;排队时排在有信号的市场后面,彼此按告警先后。
    if (m.settledSignals === 0 && m.openSignals === 0) {
      m.recency = Math.max(m.recency, r.lastId);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 上游那两边

export type ResState =
  | "pending"
  | "proposed"
  | "challenged"
  | "disputed"
  | "resolved"
  | "unknown"
  | "missing";
export type TokState = "resolved" | "unresolved" | "missing";

/** settlement_crosscheck 的一行。 */
export interface CrosscheckRow {
  conditionId: string;
  resPhase: ResState | null;
  resStatus: string | null;
  resVerdict: VerdictKey | null;
  resResolvedAt: number | null;
  resContested: boolean;
  tokState: TokState | null;
  tokVerdict: VerdictKey | null;
  tokPrice0: number | null;
  tokPrice1: number | null;
  /** /v2/tokens 上两个结果的名字(没结也有),本站记录里没见过的结果名靠它补。 */
  tokOutcome0: string | null;
  tokOutcome1: string | null;
  attempts: number;
  checkedAt: number;
  error: string | null;
}

interface DbRow {
  condition_id: string;
  res_phase: string | null;
  res_status: string | null;
  res_verdict: string | null;
  res_resolved_at: number | null;
  res_contested: number | null;
  tok_state: string | null;
  tok_verdict: string | null;
  tok_price0: number | null;
  tok_price1: number | null;
  tok_outcome0: string | null;
  tok_outcome1: string | null;
  attempts: number;
  checked_at: number;
  error: string | null;
}

const asVerdict = (v: string | null): VerdictKey | null =>
  v === "0" || v === "1" || v === "split" || v === "other" ? v : null;

function fromDb(r: DbRow): CrosscheckRow {
  return {
    conditionId: r.condition_id,
    resPhase: (r.res_phase as ResState | null) ?? null,
    resStatus: r.res_status,
    resVerdict: asVerdict(r.res_verdict),
    resResolvedAt: r.res_resolved_at,
    resContested: r.res_contested === 1,
    tokState: (r.tok_state as TokState | null) ?? null,
    tokVerdict: asVerdict(r.tok_verdict),
    tokPrice0: r.tok_price0,
    tokPrice1: r.tok_price1,
    tokOutcome0: r.tok_outcome0,
    tokOutcome1: r.tok_outcome1,
    attempts: r.attempts,
    checkedAt: r.checked_at,
    error: r.error,
  };
}

export function loadCrosscheckRows(db: DB): Map<string, CrosscheckRow> {
  const rows = db
    .prepare("SELECT * FROM settlement_crosscheck")
    .all() as DbRow[];
  return new Map(rows.map((r) => [r.condition_id, fromDb(r)]));
}

/**
 * 两边都到了头:都结算了,或查不到且问满了次数。本站还没结的市场查不到不算到头
 * (v2 可能后来才有这个市场的记录,要接着看它是不是比本站先结)。
 */
export function isFinal(r: CrosscheckRow, localSettled = true): boolean {
  if (r.error != null) return false;
  const gaveUp = localSettled && r.attempts >= CROSSCHECK_RULES.missingAttempts;
  const resDone =
    r.resPhase === "resolved" || (r.resPhase === "missing" && gaveUp);
  const tokDone =
    r.tokState === "resolved" || (r.tokState === "missing" && gaveUp);
  return resDone && tokDone;
}

/** 本站已经结算过这个市场(有已结算的信号或告警)。 */
export const isLocallySettled = (m: LocalMarket): boolean =>
  m.settledSignals + m.settledAlerts > 0;

/** 这一轮该问哪些市场:没问过的在前,其次是到了重问时间的;同档按本站的先后。 */
export function pickDue(
  markets: Map<string, LocalMarket>,
  rows: Map<string, CrosscheckRow>,
  nowSec: number,
  limit: number = CROSSCHECK_RULES.perRound,
): string[] {
  const due: { cid: string; tier: number; recency: number }[] = [];
  for (const m of markets.values()) {
    const row = rows.get(m.conditionId);
    if (row) {
      if (isFinal(row, isLocallySettled(m))) continue;
      const wait =
        row.error != null
          ? CROSSCHECK_RULES.retrySec
          : CROSSCHECK_RULES.recheckSec;
      if (nowSec - row.checkedAt < wait) continue;
    }
    // 档:0 = 还有已公开、没结算的信号(看 v2 是不是先结了);1 = 有已结算的信号;
    // 2 = 只有告警。
    const tier =
      m.publishedOpen > 0
        ? 0
        : m.settledSignals > 0 || m.openSignals > 0
          ? 1
          : 2;
    due.push({
      cid: m.conditionId,
      tier: row ? tier + 3 : tier,
      recency: m.recency,
    });
  }
  due.sort(
    (a, b) =>
      a.tier - b.tier || b.recency - a.recency || (a.cid < b.cid ? -1 : 1),
  );
  return due.slice(0, limit).map((d) => d.cid);
}

// /v2/tokens 一行里用得上的字段(2026-11-05 实测的形状,其余字段不看)。
const TokenRowSchema = z.object({
  condition_id: z.string(),
  module: z.string().nullable().optional().catch(null),
  outcome_index: z.number().int().nullable().optional().catch(null),
  outcome: z.string().nullable().optional().catch(null),
  resolved: z.boolean().nullable().optional().catch(null),
  final_price: z
    .union([z.number(), z.string()])
    .nullable()
    .optional()
    .catch(null),
});
export type TokenRow = z.infer<typeof TokenRowSchema>;

/** 读 /v2/tokens 的 body,按小写 condition 分组;坏行跳过。 */
export function parseTokenRows(body: unknown): Map<string, TokenRow[]> {
  const out = new Map<string, TokenRow[]>();
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return out;
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return out;
  for (const raw of data) {
    const p = TokenRowSchema.safeParse(raw);
    if (!p.success) continue;
    const cid = p.data.condition_id.toLowerCase();
    const list = out.get(cid) ?? [];
    list.push(p.data);
    out.set(cid, list);
  }
  return out;
}

const priceOf = (v: number | string | null | undefined): number | null => {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const nameOf = (r: TokenRow | undefined): string | null => {
  const n = r?.outcome?.trim();
  return n ? n : null;
};

/**
 * 一个市场的 token 行 → 状态与结果。优先看 CLOB 那一对(module v1_ctf);没有才看
 * 别的模块。两个结果都在、都 resolved、都有结算价才算 resolved;resolved 了价格还没到
 * (文档说可能晚一分钟)按没结算算,下次再问。结果名不论结没结都带上。
 */
export function tokenVerdict(rows: TokenRow[] | undefined): {
  state: TokState;
  verdict: VerdictKey | null;
  p0: number | null;
  p1: number | null;
  names: [string | null, string | null];
} {
  if (!rows || rows.length === 0) {
    return {
      state: "missing",
      verdict: null,
      p0: null,
      p1: null,
      names: [null, null],
    };
  }
  const clob = rows.filter((r) => r.module === "v1_ctf");
  const use = clob.length > 0 ? clob : rows;
  const at = (i: 0 | 1) => use.find((r) => r.outcome_index === i);
  const a = at(0);
  const b = at(1);
  const names: [string | null, string | null] = [nameOf(a), nameOf(b)];
  if (!a || !b) {
    return { state: "missing", verdict: null, p0: null, p1: null, names };
  }
  const p0 = priceOf(a.final_price);
  const p1 = priceOf(b.final_price);
  if (a.resolved !== true || b.resolved !== true || p0 == null || p1 == null) {
    return { state: "unresolved", verdict: null, p0: null, p1: null, names };
  }
  return { state: "resolved", verdict: verdictFromPair(p0, p1), p0, p1, names };
}

const UA = { "User-Agent": "polymarket-whalewatch" };

/** 一个市场的全部 token(一次请求)。上游非 2xx 抛错;查不到给空数组。 */
export async function fetchTokensForCondition(
  conditionId: string,
): Promise<TokenRow[]> {
  const cid = conditionId.toLowerCase();
  const res = await fetchWithRetry(
    dataApiV2Url("/tokens", { condition: cid }),
    { attempts: 2, timeoutMs: 10_000, headers: UA, label: "fetchTokens" },
  );
  if (!res.ok) throw new Error(`fetchTokens ${res.status}`);
  return parseTokenRows(await res.json()).get(cid) ?? [];
}

function resFields(state: ResolutionState | null): {
  phase: ResState;
  status: string | null;
  verdict: VerdictKey | null;
  resolvedAt: number | null;
  contested: boolean;
} {
  if (state == null) {
    return {
      phase: "missing",
      status: null,
      verdict: null,
      resolvedAt: null,
      contested: false,
    };
  }
  const v = state.verdict;
  const verdict: VerdictKey | null =
    state.phase !== "resolved"
      ? null
      : v == null
        ? "other"
        : v.kind === "split"
          ? "split"
          : v.index === 0
            ? "0"
            : "1";
  return {
    phase: state.phase,
    status: state.status,
    verdict,
    resolvedAt: state.resolvedAt,
    contested: state.contested,
  };
}

export interface CrosscheckRun {
  startedAt: number;
  finishedAt: number;
  /** 范围里的市场(本站结算过的,加上还有没结算信号的)。 */
  population: number;
  /** 这一轮到点该问的。 */
  due: number;
  checked: number;
  /** 至少一边没问到的市场。 */
  failed: number;
  firstError: string | null;
}

export interface CrosscheckDeps {
  nowSec?: number;
  perRound?: number;
  resolve?: (cids: string[]) => Promise<ResolutionBatch>;
  tokens?: (cid: string) => Promise<TokenRow[]>;
}

/** 引擎一轮:挑到点的市场,两个接口各问一次,存下答复。 */
export async function runSettlementCrosscheck(
  db: DB,
  deps: CrosscheckDeps = {},
): Promise<CrosscheckRun> {
  const startedAt = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const markets = loadLocalMarkets(db);
  const rows = loadCrosscheckRows(db);
  const allDue = pickDue(markets, rows, startedAt, Number.MAX_SAFE_INTEGER);
  const cids = allDue.slice(0, deps.perRound ?? CROSSCHECK_RULES.perRound);
  const run: CrosscheckRun = {
    startedAt,
    finishedAt: startedAt,
    population: markets.size,
    due: allDue.length,
    checked: cids.length,
    failed: 0,
    firstError: null,
  };

  if (cids.length > 0) {
    const resolve =
      deps.resolve ??
      ((ids: string[]) =>
        getResolutions(ids, { concurrency: CROSSCHECK_RULES.concurrency }));
    const fetchTokens = deps.tokens ?? fetchTokensForCondition;
    let batch: ResolutionBatch;
    try {
      batch = await resolve(cids);
    } catch (e) {
      // 整批都没问到(不是单个失败):每个市场按 resolutions 失败记。
      batch = { states: new Map(), failed: [...cids] };
      run.firstError ??= `resolutions: ${e instanceof Error ? e.message : String(e)}`;
    }
    const resFailed = new Set(batch.failed);
    const tokResults = new Map<string, TokenRow[] | Error>();
    await mapLimit(cids, CROSSCHECK_RULES.concurrency, async (cid) => {
      try {
        tokResults.set(cid, await fetchTokens(cid));
      } catch (e) {
        tokResults.set(cid, e instanceof Error ? e : new Error(String(e)));
      }
    });

    const upsert = db.prepare(
      `INSERT INTO settlement_crosscheck (condition_id, res_phase, res_status, res_verdict, res_resolved_at, res_contested, tok_state, tok_verdict, tok_price0, tok_price1, tok_outcome0, tok_outcome1, attempts, checked_at, error)
       VALUES (@conditionId, @resPhase, @resStatus, @resVerdict, @resResolvedAt, @resContested, @tokState, @tokVerdict, @tokPrice0, @tokPrice1, @tokOutcome0, @tokOutcome1, @attempts, @checkedAt, @error)
       ON CONFLICT(condition_id) DO UPDATE SET
         res_phase = excluded.res_phase, res_status = excluded.res_status,
         res_verdict = excluded.res_verdict, res_resolved_at = excluded.res_resolved_at,
         res_contested = excluded.res_contested, tok_state = excluded.tok_state,
         tok_verdict = excluded.tok_verdict, tok_price0 = excluded.tok_price0,
         tok_price1 = excluded.tok_price1, tok_outcome0 = excluded.tok_outcome0,
         tok_outcome1 = excluded.tok_outcome1, attempts = excluded.attempts,
         checked_at = excluded.checked_at, error = excluded.error`,
    );
    const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
    db.transaction(() => {
      for (const cid of cids) {
        const prev = rows.get(cid);
        const errors: string[] = [];
        // 一边没问到就留着上一次的读数,只记一笔错;两边都留着才不会把好读数冲掉。
        let res = prev
          ? {
              phase: prev.resPhase,
              status: prev.resStatus,
              verdict: prev.resVerdict,
              resolvedAt: prev.resResolvedAt,
              contested: prev.resContested,
            }
          : {
              phase: null as ResState | null,
              status: null as string | null,
              verdict: null as VerdictKey | null,
              resolvedAt: null as number | null,
              contested: false,
            };
        if (resFailed.has(cid) || !batch.states.has(cid)) {
          errors.push("resolutions");
        } else {
          res = resFields(batch.states.get(cid) ?? null);
        }
        let tok = prev
          ? {
              state: prev.tokState,
              verdict: prev.tokVerdict,
              p0: prev.tokPrice0,
              p1: prev.tokPrice1,
              names: [prev.tokOutcome0, prev.tokOutcome1] as [
                string | null,
                string | null,
              ],
            }
          : {
              state: null as TokState | null,
              verdict: null as VerdictKey | null,
              p0: null as number | null,
              p1: null as number | null,
              names: [null, null] as [string | null, string | null],
            };
        const t = tokResults.get(cid);
        if (t instanceof Error || t === undefined) {
          errors.push("tokens");
          run.firstError ??= `tokens: ${t instanceof Error ? t.message : "no answer"}`;
        } else {
          tok = tokenVerdict(t);
        }
        if (errors.length > 0) run.failed++;
        upsert.run({
          conditionId: cid,
          resPhase: res.phase,
          resStatus: res.status,
          resVerdict: res.verdict,
          resResolvedAt: res.resolvedAt,
          resContested: res.contested ? 1 : 0,
          tokState: tok.state,
          tokVerdict: tok.verdict,
          tokPrice0: tok.p0,
          tokPrice1: tok.p1,
          tokOutcome0: tok.names[0],
          tokOutcome1: tok.names[1],
          attempts: (prev?.attempts ?? 0) + 1,
          checkedAt: nowSec,
          error: errors.length > 0 ? errors.join(",") : null,
        });
      }
    })();
    if (resFailed.size > 0) run.firstError ??= "resolutions: lookup failed";
  }

  run.finishedAt = deps.nowSec ?? Math.floor(Date.now() / 1000);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    CROSSCHECK_RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

export function readCrosscheckRun(db: DB): CrosscheckRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CROSSCHECK_RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const r = JSON.parse(row.value) as Partial<CrosscheckRun>;
    if (typeof r.startedAt !== "number" || typeof r.finishedAt !== "number") {
      return null;
    }
    const n = (v: unknown) => (typeof v === "number" ? v : 0);
    return {
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      population: n(r.population),
      due: n(r.due),
      checked: n(r.checked),
      failed: n(r.failed),
      firstError: typeof r.firstError === "string" ? r.firstError : null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 报告

/** 一边(resolutions 或 tokens)和本站的关系。 */
export type SourceStanding =
  | "agree"
  | "differ"
  | "unresolved"
  | "missing"
  | "unreadable"
  | "error";

/** 一个本站已结算的市场落在哪一格。 */
export type Bucket =
  | "agree"
  | "mismatch"
  | "unresolved"
  | "missing"
  | "unreadable"
  | "error"
  | "unchecked"
  | "local_mixed"
  | "local_unreadable";

export interface MarketLine {
  conditionId: string;
  title: string | null;
  labels: [string | null, string | null];
  /** 本站的结果;本站自己前后不一、或一条都读不出时是 null(看后两项)。 */
  local: VerdictKey | null;
  localVerdicts: VerdictKey[];
  localUnreadable: number;
  res: SourceStanding | null;
  resPhase: ResState | null;
  resVerdict: VerdictKey | null;
  resResolvedAt: number | null;
  resContested: boolean;
  tok: SourceStanding | null;
  tokState: TokState | null;
  tokVerdict: VerdictKey | null;
  tokPrices: [number, number] | null;
  settledSignals: number;
  publishedSettled: number;
  settledAlerts: number;
  openSignals: number;
  publishedOpen: number;
  /** 本站最早结算这个市场上一条信号的时刻。 */
  localSettledTs: number | null;
  /** 本站结算 − v2 链上结算(秒);两边都有时刻才有。 */
  lagSec: number | null;
  checkedAt: number | null;
}

export interface LagStats {
  n: number;
  medianSec: number | null;
  p90Sec: number | null;
  maxSec: number | null;
  /** 本站结得比 v2 的 resolved_at 还早的(gamma 先关了盘)。 */
  localFirst: number;
  /** 本站晚了超过 slowLagSec 的。 */
  slow: number;
}

export interface CrosscheckReport {
  generatedAt: number;
  run: CrosscheckRun | null;
  rules: typeof CROSSCHECK_RULES;
  population: {
    /** 本站已经结算的市场(信号或告警)。 */
    settledMarkets: number;
    settledSignals: number;
    publishedSettled: number;
    settledAlerts: number;
    /** 还有没结算信号、本站自己还没结的市场。 */
    openMarkets: number;
  };
  /** 本站已结算的市场按格数。 */
  buckets: Record<Bucket, number>;
  /** 本站已结算、已核对的市场里,两个接口各自和本站的关系。 */
  bySource: {
    resolutions: Record<SourceStanding, number>;
    tokens: Record<SourceStanding, number>;
  };
  lag: LagStats;
  /** 结果和本站不一样的,全部列出(最多 listLimit 行)。 */
  mismatches: MarketLine[];
  /** 本站结了、v2 还没结的。 */
  unresolved: MarketLine[];
  /** v2 查不到、或读不出结果的。 */
  missing: MarketLine[];
  /** 本站自己记下的结果前后不一,或一条都读不出(不拿去和 v2 比)。 */
  localOdd: MarketLine[];
  /** 本站还没结、v2 已经结了的(有没结算的信号)。 */
  aheadOfLocal: MarketLine[];
  aheadCount: number;
  /** 时间差最大的几个。 */
  slowest: MarketLine[];
  declarations: string[];
}

const zeroStanding = (): Record<SourceStanding, number> => ({
  agree: 0,
  differ: 0,
  unresolved: 0,
  missing: 0,
  unreadable: 0,
  error: 0,
});

function standing(
  local: VerdictKey,
  phaseResolved: boolean,
  phaseMissing: boolean,
  answered: boolean,
  verdict: VerdictKey | null,
): SourceStanding {
  if (!answered) return "error";
  if (phaseMissing) return "missing";
  if (!phaseResolved) return "unresolved";
  if (verdict == null || verdict === "other") return "unreadable";
  return verdict === local ? "agree" : "differ";
}

function bucketOf(res: SourceStanding, tok: SourceStanding): Bucket {
  if (res === "differ" || tok === "differ") return "mismatch";
  if (res === "agree" && tok === "agree") return "agree";
  if (res === "unresolved" || tok === "unresolved") return "unresolved";
  if (res === "unreadable" || tok === "unreadable") return "unreadable";
  if (res === "missing" || tok === "missing") return "missing";
  return "error";
}

/** 最近秩分位数(已排序)。 */
function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const i = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(q * sorted.length) - 1),
  );
  return sorted[i];
}

export const CROSSCHECK_DECLARATIONS = [
  "范围：本站已经按 gamma 结算的市场，也就是已结算的策略信号和已结算的告警成绩涉及的每个市场；另加还有没结算信号的市场，只用来数「v2 已经结了、本站还在等」的。",
  "本站这一边不重新问 gamma，用的是当时记下的结算价：信号的平仓价、告警的结算价。一个市场的几条记录给出不同的结果、或一条都读不出，单独列出来，不拿去和 v2 比。",
  "/v2/resolutions：一个市场问一次，看是不是已结算、payouts 落在哪一边、resolved_at（链上结算时刻）。",
  "/v2/tokens：一个市场问一次（文档允许一次 10 个，但逗号拼接的写法没能实测，先一个一个问），只看 CLOB 那一对 token 的 resolved 和 final_price。",
  "时间差 = 本站结算这个市场上最早一条信号的时刻 − v2 的 resolved_at。跟单结算 5 分钟一轮，但还没结的市场 gamma 信息缓存一小时，所以晚一个多小时以内多半是本站自己的节奏，超过 2 小时的单独数；负数是 gamma 比链上结算记录还早。告警不记结算时刻，只比结果不比时间。",
  "没结算的（提议中、被质疑、争议中）6 小时后再问；本站已经结了、上游却查不到的问满 4 次不再问；查询失败的 1 小时后重试。两边都结算了的不再问。",
  "只出报告：不改本站任何结算、战绩和已发布的数字。换不换结算源，看结果不一致是不是 0、或者每一个都说得清，由人定。",
];

export function buildCrosscheckReport(
  markets: Map<string, LocalMarket>,
  rows: Map<string, CrosscheckRow>,
  run: CrosscheckRun | null,
  nowSec: number,
): CrosscheckReport {
  const buckets: Record<Bucket, number> = {
    agree: 0,
    mismatch: 0,
    unresolved: 0,
    missing: 0,
    unreadable: 0,
    error: 0,
    unchecked: 0,
    local_mixed: 0,
    local_unreadable: 0,
  };
  const bySource = { resolutions: zeroStanding(), tokens: zeroStanding() };
  const population = {
    settledMarkets: 0,
    settledSignals: 0,
    publishedSettled: 0,
    settledAlerts: 0,
    openMarkets: 0,
  };
  const mismatches: MarketLine[] = [];
  const unresolved: MarketLine[] = [];
  const missing: MarketLine[] = [];
  const localOdd: MarketLine[] = [];
  const ahead: MarketLine[] = [];
  const lagged: MarketLine[] = [];

  for (const m of markets.values()) {
    const row = rows.get(m.conditionId) ?? null;
    const settled = isLocallySettled(m);
    const local = m.verdicts.length === 1 ? m.verdicts[0] : null;
    const line: MarketLine = {
      conditionId: m.conditionId,
      title: m.title,
      // 本站记录里没见过的结果名,用 /v2/tokens 上的补。
      labels: [
        m.labels[0] ?? row?.tokOutcome0 ?? null,
        m.labels[1] ?? row?.tokOutcome1 ?? null,
      ],
      local,
      localVerdicts: [...m.verdicts].sort(),
      localUnreadable: m.unreadable,
      res: null,
      resPhase: row?.resPhase ?? null,
      resVerdict: row?.resVerdict ?? null,
      resResolvedAt: row?.resResolvedAt ?? null,
      resContested: row?.resContested ?? false,
      tok: null,
      tokState: row?.tokState ?? null,
      tokVerdict: row?.tokVerdict ?? null,
      tokPrices:
        row?.tokPrice0 != null && row.tokPrice1 != null
          ? [row.tokPrice0, row.tokPrice1]
          : null,
      settledSignals: m.settledSignals,
      publishedSettled: m.publishedSettled,
      settledAlerts: m.settledAlerts,
      openSignals: m.openSignals,
      publishedOpen: m.publishedOpen,
      localSettledTs: m.firstSettledTs,
      lagSec: null,
      checkedAt: row?.checkedAt ?? null,
    };

    if (!settled) {
      // 本站还没结:只看 v2 是不是已经结了。
      if (m.openSignals > 0) population.openMarkets++;
      const resolvedAt =
        row?.resPhase === "resolved" ? row.resResolvedAt : null;
      if (row && (row.resPhase === "resolved" || row.tokState === "resolved")) {
        ahead.push({
          ...line,
          lagSec: resolvedAt != null ? nowSec - resolvedAt : null,
        });
      }
      continue;
    }

    population.settledMarkets++;
    population.settledSignals += m.settledSignals;
    population.publishedSettled += m.publishedSettled;
    population.settledAlerts += m.settledAlerts;

    if (local == null) {
      buckets[m.verdicts.length === 0 ? "local_unreadable" : "local_mixed"]++;
      localOdd.push(line);
      continue;
    }
    if (!row) {
      buckets.unchecked++;
      continue;
    }
    const resAnswered = row.resPhase != null;
    const tokAnswered = row.tokState != null;
    line.res = standing(
      local,
      row.resPhase === "resolved",
      row.resPhase === "missing",
      resAnswered,
      row.resVerdict,
    );
    line.tok = standing(
      local,
      row.tokState === "resolved",
      row.tokState === "missing",
      tokAnswered,
      row.tokVerdict,
    );
    bySource.resolutions[line.res]++;
    bySource.tokens[line.tok]++;
    const b = bucketOf(line.res, line.tok);
    buckets[b]++;
    if (b === "mismatch") mismatches.push(line);
    else if (b === "unresolved") unresolved.push(line);
    else if (b === "missing" || b === "unreadable") missing.push(line);

    if (
      line.res === "agree" &&
      m.firstSettledTs != null &&
      row.resResolvedAt != null
    ) {
      line.lagSec = m.firstSettledTs - row.resResolvedAt;
      lagged.push(line);
    }
  }

  const lags = lagged.map((l) => l.lagSec as number).sort((a, b) => a - b);
  const lag: LagStats = {
    n: lags.length,
    medianSec: quantile(lags, 0.5),
    p90Sec: quantile(lags, 0.9),
    maxSec: lags.length > 0 ? lags[lags.length - 1] : null,
    localFirst: lags.filter((x) => x < 0).length,
    slow: lags.filter((x) => x > CROSSCHECK_RULES.slowLagSec).length,
  };

  const byPublished = (a: MarketLine, b: MarketLine) =>
    b.publishedSettled - a.publishedSettled ||
    b.settledSignals - a.settledSignals ||
    b.settledAlerts - a.settledAlerts ||
    (a.conditionId < b.conditionId ? -1 : 1);
  const cap = <T>(xs: T[]) => xs.slice(0, CROSSCHECK_RULES.listLimit);

  return {
    generatedAt: nowSec,
    run,
    rules: CROSSCHECK_RULES,
    population,
    buckets,
    bySource,
    lag,
    mismatches: cap(mismatches.sort(byPublished)),
    unresolved: cap(unresolved.sort(byPublished)),
    missing: cap(missing.sort(byPublished)),
    localOdd: cap(localOdd.sort(byPublished)),
    aheadOfLocal: cap(
      ahead.sort(
        (a, b) =>
          b.publishedOpen - a.publishedOpen ||
          (b.lagSec ?? 0) - (a.lagSec ?? 0),
      ),
    ),
    aheadCount: ahead.length,
    slowest: [...lagged]
      .sort((a, b) => (b.lagSec ?? 0) - (a.lagSec ?? 0))
      .slice(0, 10),
    declarations: CROSSCHECK_DECLARATIONS,
  };
}

/** /manage 报告:读本地表现算,零上游。 */
export function loadCrosscheckReport(db: DB, nowSec: number): CrosscheckReport {
  return buildCrosscheckReport(
    loadLocalMarkets(db),
    loadCrosscheckRows(db),
    readCrosscheckRun(db),
    nowSec,
  );
}
