import { dataApiV2Url } from "./dataApiV2";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { parseOpenInterest } from "./marketHolders";
import { fetchPusdSupply } from "./pusdBalance";

// 全站读数(Coinglass 方向第一期,2026-11-10):每 10 分钟存一行
//
//   - 全站未平仓量:/v2/oi 不带市场参数时回的那一行(`condition_id: "GLOBAL"`,
//     2026-11-06 是 3.108 亿,11-10 是 3.235 亿),一次请求;
//   - PUSD 总量:合约的 totalSupply(),走公共 Polygon RPC,一次调用。
//
// 上游都只给「现在」,过去的值问不回来,所以早一天开始存就多一天历史。两个读数各自
// 失败各自是 NULL(不是 0);两个都没读到就不写这一行。series_global 一年五万多行、
// 一 MB 上下,一直留着。只给展示页读,不进战绩、评分、信号和推送。

export const GLOBAL_STEP_SEC = 600;
/** 上游计量标签。 */
export const GLOBAL_OI_LABEL = "globalOi";
/** /v2/oi 里全站那一行的 condition_id。 */
export const GLOBAL_OI_ID = "GLOBAL";

export type GlobalFetcher = (url: string) => Promise<Response>;

const defaultFetcher: GlobalFetcher = (url) =>
  fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 10_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: GLOBAL_OI_LABEL,
  });

/** 全站未平仓量的地址。`_cb` 只是不要中间哪层缓存里的旧值(这个路由不认识的参数一律忽略)。 */
export const globalOiUrl = (cacheBust: string | number): string =>
  dataApiV2Url("/oi", { _cb: cacheBust });

/** 一次请求:全站未平仓量(美元)。上游答错抛;答了但没有 GLOBAL 那一行是 null。 */
export async function fetchGlobalOi(
  cacheBust: string | number,
  fetcher: GlobalFetcher = defaultFetcher,
): Promise<number | null> {
  const res = await fetcher(globalOiUrl(cacheBust));
  if (!res.ok) throw new Error(`global oi ${res.status}`);
  return parseOpenInterest(await res.json(), GLOBAL_OI_ID);
}

export interface GlobalDeps {
  nowSec?: () => number;
  fetchOi?: (cacheBust: number) => Promise<number | null>;
  fetchSupply?: () => Promise<number | null>;
}

export interface GlobalResult {
  /** 记在哪个 10 分钟格上(unix 秒)。 */
  slot: number;
  /** 这个格已经两个读数都有了,这次什么都没做。 */
  skipped: boolean;
  oi: number | null;
  pusd: number | null;
  /** 写了一行(至少读到一个数)。 */
  stored: boolean;
}

/**
 * 读一次、存一行。从不抛:哪个读数没读到就是 null。同一个格里已经有的读数不会被这次
 * 的 null 盖掉(上一次只读到一个、这次补另一个)。
 */
export async function recordGlobalSeries(
  db: DB,
  deps: GlobalDeps = {},
): Promise<GlobalResult> {
  const now = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const slot = Math.floor(now / GLOBAL_STEP_SEC) * GLOBAL_STEP_SEC;
  const had = db
    .prepare("SELECT oi, pusd FROM series_global WHERE ts = ?")
    .get(slot) as { oi: number | null; pusd: number | null } | undefined;
  if (had && had.oi != null && had.pusd != null) {
    return { slot, skipped: true, oi: had.oi, pusd: had.pusd, stored: false };
  }
  const fetchOi = deps.fetchOi ?? ((cb: number) => fetchGlobalOi(cb));
  const fetchSupply = deps.fetchSupply ?? (() => fetchPusdSupply());
  const [oi, pusd] = await Promise.all([
    had?.oi != null ? had.oi : fetchOi(slot).catch(() => null),
    had?.pusd != null ? had.pusd : fetchSupply().catch(() => null),
  ]);
  const round = (v: number | null): number | null =>
    v != null && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  const row = { oi: round(oi), pusd: round(pusd) };
  if (row.oi == null && row.pusd == null) {
    return { slot, skipped: false, oi: null, pusd: null, stored: false };
  }
  db.prepare(
    "INSERT OR REPLACE INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
  ).run(slot, row.oi, row.pusd, now);
  return { slot, skipped: false, ...row, stored: true };
}
