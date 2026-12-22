import { z } from "zod";
import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// 上游健康度(2026-11-03)—— Polymarket Data API 自报的数据新鲜度,给 /status
// 用:页面数据看起来旧的时候,分得清是上游慢了还是本站的循环停了。
//
// 接口 /v2/status(文档 "Get data freshness",限流 100 次 / 10 秒):不收参数、
// 不分页,返回后台定时刷新的快照,请求时不现算。
//   - serving.lag_seconds = mechanisms 里最大的 age_seconds(每类数据距它上次
//     前进过了多久);mechanisms 现有 activity_feed、custody_balances、pnl。
//     null 只在一个都没上报时出现。
//   - ingestion:链上同步到哪个区块、最慢的数据流落后几个区块。
//   - 还没有第一份快照、超时或依赖故障时答 503:「还没测」和「测了、不落后」
//     是两回事。卡住不报 500,只会让 age 越来越大。
//
// 实测(11-03):正常读数 lag 0–2 秒、落后 1–2 个区块。但同一天还读到过一份
// computed_at 是前一天 15:55、age_seconds 却写着 7 的快照(经探测工具读到,
// 那个工具自己会缓存,旧副本出在哪一层没定论)—— age_seconds 是快照生成那一刻
// 的数,任何一层缓存里的旧副本都永远写着 7。所以快照有多旧一律拿 computed_at
// 对本机时钟算,不信 age_seconds;快照本身旧了,上面的延迟就判不了。
//
// 两条线都是本站定的,文档没给「多少算正常」:落后超过 SLOW_LAG_SEC 标红;
// 快照比 SNAPSHOT_STALE_SEC 还旧,读数作废。

/** 上游数据落后超过这么久,/status 标红:告警和页面数字会跟着晚。 */
export const SLOW_LAG_SEC = 120;
/** 快照比这还旧,就不拿它说现在的延迟。 */
export const SNAPSHOT_STALE_SEC = 10 * 60;

const num = z.number().finite();

const MechanismSchema = z.object({
  name: z.string(),
  age_seconds: num.nullable().optional(),
  blocks_behind: num.nullable().optional(),
});

const CursorLagSchema = z.object({
  source: z.string(),
  block: num.nullable().optional(),
  behind_max: num.nullable().optional(),
});

const StatusSchema = z.object({
  data: z.object({
    computed_at: z.string().nullable().optional(),
    age_seconds: num.nullable().optional(),
    serving: z.object({
      lag_seconds: num.nullable().optional(),
      worst: z.string().nullable().optional(),
      mechanisms: z.array(MechanismSchema),
    }),
    ingestion: z
      .object({
        cursors: num.nullable().optional(),
        max_synced_block: num.nullable().optional(),
        min_synced_block: num.nullable().optional(),
        most_lagged: CursorLagSchema.nullable().optional(),
      })
      .nullable()
      .optional(),
  }),
});

export interface Mechanism {
  name: string;
  ageSec: number | null;
  blocksBehind: number | null;
}

export interface DataApiFreshness {
  /** 快照生成时刻(epoch 秒);computed_at 读不出时按 age_seconds 倒推。 */
  computedAt: number | null;
  /** 上游自己写的快照年龄 —— 只作对照,判断用 computedAt。 */
  reportedAgeSec: number | null;
  lagSec: number | null;
  worst: string | null;
  mechanisms: Mechanism[];
  cursors: number | null;
  maxSyncedBlock: number | null;
  minSyncedBlock: number | null;
  mostLagged: { source: string; behindMax: number | null } | null;
}

export function parseDataApiStatus(raw: unknown): DataApiFreshness | null {
  const parsed = StatusSchema.safeParse(raw);
  if (!parsed.success) return null;
  const d = parsed.data.data;
  const ms = d.computed_at ? Date.parse(d.computed_at) : NaN;
  const reportedAgeSec = d.age_seconds ?? null;
  return {
    computedAt: Number.isFinite(ms) ? Math.floor(ms / 1000) : null,
    reportedAgeSec,
    lagSec: d.serving.lag_seconds ?? null,
    worst: d.serving.worst ?? null,
    mechanisms: d.serving.mechanisms.map((m) => ({
      name: m.name,
      ageSec: m.age_seconds ?? null,
      blocksBehind: m.blocks_behind ?? null,
    })),
    cursors: d.ingestion?.cursors ?? null,
    maxSyncedBlock: d.ingestion?.max_synced_block ?? null,
    minSyncedBlock: d.ingestion?.min_synced_block ?? null,
    mostLagged: d.ingestion?.most_lagged
      ? {
          source: d.ingestion.most_lagged.source,
          behindMax: d.ingestion.most_lagged.behind_max ?? null,
        }
      : null,
  };
}

/**
 * - ok:快照新鲜,上游落后不超过 SLOW_LAG_SEC;
 * - slow:快照新鲜,上游落后超过 SLOW_LAG_SEC;
 * - stale_snapshot:快照本身比 SNAPSHOT_STALE_SEC 还旧,现在的延迟判不了;
 * - unmeasured:快照里没有延迟读数(没有一类数据上报),或读不出生成时间;
 * - unreachable:状态接口本身没答上来(503、超时、格式不对)。
 */
export type FreshnessVerdict =
  | "ok"
  | "slow"
  | "stale_snapshot"
  | "unmeasured"
  | "unreachable";

export function judgeFreshness(
  f: DataApiFreshness,
  nowSec: number,
): Exclude<FreshnessVerdict, "unreachable"> {
  if (f.computedAt == null) return "unmeasured";
  if (nowSec - f.computedAt > SNAPSHOT_STALE_SEC) return "stale_snapshot";
  if (f.lagSec == null) return "unmeasured";
  return f.lagSec > SLOW_LAG_SEC ? "slow" : "ok";
}

/**
 * 读一次 /v2/status。带一个从没请求过的 `_cb`:不管旧副本在哪一层缓存里
 * (见文件头),都绕得开。只重试一次 —— 状态页宁可很快说「没答上来」,也不要
 * 卡住等退避。非 200 抛 `dataApiStatus <状态码>`。
 */
export async function fetchDataApiStatus(): Promise<DataApiFreshness> {
  const url = dataApiV2Url("/status", {
    _cb: Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36),
  });
  const res = await fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 8_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "dataApiStatus",
  });
  if (!res.ok) throw new Error(`dataApiStatus ${res.status}`);
  const freshness = parseDataApiStatus(await res.json());
  if (!freshness) throw new Error("dataApiStatus: unexpected body");
  return freshness;
}

export interface UpstreamStatusReport {
  /** 本站问上游的时刻(epoch 秒)。 */
  checkedAt: number;
  verdict: FreshnessVerdict;
  /** 状态接口没答上来时的原因;答上来了是 null。 */
  error: string | null;
  freshness: DataApiFreshness | null;
  thresholds: { slowLagSec: number; staleSnapshotSec: number };
}

/** 问一次上游并下判断。永不抛:接口没答上来也是一种读数。 */
export async function readUpstreamStatus(
  fetchStatus: () => Promise<DataApiFreshness> = fetchDataApiStatus,
  now: () => number = () => Math.floor(Date.now() / 1000),
): Promise<UpstreamStatusReport> {
  const thresholds = {
    slowLagSec: SLOW_LAG_SEC,
    staleSnapshotSec: SNAPSHOT_STALE_SEC,
  };
  try {
    const freshness = await fetchStatus();
    const checkedAt = now();
    return {
      checkedAt,
      verdict: judgeFreshness(freshness, checkedAt),
      error: null,
      freshness,
      thresholds,
    };
  } catch (e) {
    return {
      checkedAt: now(),
      verdict: "unreachable",
      error: e instanceof Error ? e.message : String(e),
      freshness: null,
      thresholds,
    };
  }
}
