import { z } from "zod";
import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// 复盘图的 1 分钟曲线(2026-11-03)。**只用于展示**:告警成绩(1h / 24h 市价、
// markout、反事实退出)走 lib/priceHistory.ts(2026-12-11 CLOB 的价格历史下线后也改走
// /v2/prices-history,按自己的取点规矩,行的解析和拼接借用本模块),本模块不碰任何已公布的数。
//
// 接口 /v2/prices-history(Data API v2,限流 200 次 / 10 秒)。文档 + 11-03 实测:
//   - token_id = 某个结果的 CLOB token;start 含、end 不含,end 必须带 start,
//     只给 start = 到现在。显式窗口最长 15 天。
//   - bucket_seconds 60…86400,要多细给多细;1 分钟粒度至少保留 7 天(实测约
//     7 天 22 小时),5 分钟 60 天,30 分钟 90 天。
//   - 行是 {timestamp, price, resolution_seconds},旧的在前;一页最多 10000 行
//     (默认也是 10000),多出来的走 cursor。实测 60 秒网格逐分钟连续,不缺行。
//   - 序列末尾有一行 resolution_seconds = 0 的真实成交点,可能落在两个桶之间;
//     已结算市场的最后一页以 resolution_seconds = 0 的结算点收尾。
//
// 7 天 × 1440 = 10080 行,刚好比一页多。cursor 续页没能实测(探测工具拒收那么长
// 的 URL),所以窗口切成 ≤2 天的段并发拉 —— 每段最多 2880 行,一页装得下,不靠
// 续页。万一某段仍报 has_more,按 v2 的通用规矩带同样的参数跟 cursor,最多
// MAX_PAGES_PER_CHUNK 页;续页答不上来或页数用完,留下已拿到的并标截断。

export const FINE_BUCKET_SEC = 60;
/** 每段最长 2 天:2880 行,离一页 10000 行很远。 */
export const FINE_CHUNK_SEC = 2 * 86_400;
const PAGE_LIMIT = 10_000;
const MAX_PAGES_PER_CHUNK = 3;

export interface FinePoint {
  t: number;
  p: number;
}

/** 一行原始读数;rps = resolution_seconds(网格行 60,真实成交点 0)。 */
export interface FineRow {
  t: number;
  p: number;
  rps: number | null;
}

const RowSchema = z.object({
  timestamp: z.number().finite(),
  price: z.number().finite(),
  resolution_seconds: z.number().finite().nullable().optional(),
});

/** 逐行校验:坏行(缺字段、价格不在 0–1)跳过,不拖累整页。 */
export function parseFineRows(rows: unknown[]): FineRow[] {
  const out: FineRow[] = [];
  for (const row of rows) {
    const parsed = RowSchema.safeParse(row);
    if (!parsed.success) continue;
    const { timestamp, price, resolution_seconds } = parsed.data;
    if (price < 0 || price > 1) continue;
    out.push({ t: timestamp, p: price, rps: resolution_seconds ?? null });
  }
  return out;
}

export interface FineChunk {
  start: number;
  /** null = 到现在(不带 end,序列末尾那行最新成交点才会出现)。 */
  end: number | null;
}

/**
 * [start, end) 切成不超过 chunkSec 的段。end 为 null 表示「到现在」:按 nowSec
 * 切,最后一段不带 end。start 不早于 end(或现在)时没有段。
 */
export function splitFineWindow(
  start: number,
  end: number | null,
  nowSec: number,
  chunkSec: number = FINE_CHUNK_SEC,
): FineChunk[] {
  const stop = end ?? nowSec;
  const chunks: FineChunk[] = [];
  for (let s = start; s < stop; s += chunkSec) {
    const e = s + chunkSec;
    chunks.push({ start: s, end: e >= stop ? end : e });
  }
  return chunks;
}

/**
 * 各段拼成一条线:按时间排序,同一时刻留后来的那行。resolution_seconds = 0 的
 * 点只留整条线的最后一个 —— 那是最新成交点(或结算点);各段段尾若也带这样一行,
 * 它夹在网格之间、含义没有核实,不画。
 */
export function stitchFineRows(chunks: FineRow[][]): FinePoint[] {
  const all = chunks.flat().sort((a, b) => a.t - b.t);
  const out: FinePoint[] = [];
  all.forEach((r, i) => {
    if (r.rps === 0 && i !== all.length - 1) return;
    const prev = out[out.length - 1];
    if (prev && prev.t === r.t) {
      prev.p = r.p;
      return;
    }
    out.push({ t: r.t, p: r.p });
  });
  return out;
}

type Fetcher = (url: string) => Promise<Response>;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    attempts: 3,
    timeoutMs: 12_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "fetchFineSeries",
  });

async function fetchChunk(
  tokenId: string,
  chunk: FineChunk,
  fetcher: Fetcher,
): Promise<{ rows: FineRow[]; truncated: boolean }> {
  const filters = {
    token_id: tokenId,
    start: chunk.start,
    end: chunk.end,
    bucket_seconds: FINE_BUCKET_SEC,
  };
  // 段外的行(若有)不要:相邻那段会给。
  const inChunk = (r: FineRow) =>
    r.t >= chunk.start && (chunk.end == null || r.t < chunk.end);
  const rows: FineRow[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES_PER_CHUNK; page++) {
    const res = await fetcher(
      dataApiV2PageUrl("/prices-history", filters, PAGE_LIMIT, cursor),
    );
    if (!res.ok) {
      if (page === 0) throw new Error(`fetchFineSeries ${res.status}`);
      return { rows: rows.filter(inChunk), truncated: true };
    }
    const { rows: raw, nextCursor } = readV2Page(await res.json());
    rows.push(...parseFineRows(raw));
    if (nextCursor == null) {
      return { rows: rows.filter(inChunk), truncated: false };
    }
    if (nextCursor === cursor) break; // 卡住的 cursor 会一直转
    cursor = nextCursor;
  }
  return { rows: rows.filter(inChunk), truncated: true };
}

export interface FineSeries {
  points: FinePoint[];
  /** 有一段没拿全(续页答不上来或页数用完):曲线有缺口。 */
  truncated: boolean;
}

/**
 * 某个 token 在 [startTs, endTs) 的 1 分钟曲线;endTs 为 null = 到现在。起点向下
 * 对齐到整分钟,各段并发。任何一段的第一页没答上来就整体抛 —— 缺一段的曲线
 * 会被读成「这段时间没成交」。
 */
export async function fetchFineSeries(
  tokenId: string,
  startTs: number,
  endTs: number | null,
  opts: { nowSec?: number; fetcher?: Fetcher } = {},
): Promise<FineSeries> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const fetcher = opts.fetcher ?? defaultFetcher;
  const start = Math.floor(startTs / FINE_BUCKET_SEC) * FINE_BUCKET_SEC;
  const chunks = splitFineWindow(start, endTs, nowSec);
  const results = await Promise.all(
    chunks.map((c) => fetchChunk(tokenId, c, fetcher)),
  );
  return {
    points: stitchFineRows(results.map((r) => r.rows)),
    truncated: results.some((r) => r.truncated),
  };
}

/** 事件页结果走势(图表化 V9)用的整点曲线:一小时一个读数。 */
export const HOUR_BUCKET_SEC = 3600;

/**
 * 某个 token 从 startTs 到现在的小时曲线(/v2/prices-history,bucket_seconds = 3600):7 天是 168
 * 行,一页装得下,一次请求。读数的时刻对齐到整点;末尾那行实时成交点(resolution_seconds = 0)
 * 并进它所在的那个小时(后来的覆盖前面的)。上游答不上来抛。只用于展示。
 */
export async function fetchHourlySeries(
  tokenId: string,
  startTs: number,
  opts: { fetcher?: Fetcher } = {},
): Promise<FinePoint[]> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const start = Math.floor(startTs / HOUR_BUCKET_SEC) * HOUR_BUCKET_SEC;
  const res = await fetcher(
    dataApiV2PageUrl(
      "/prices-history",
      { token_id: tokenId, start, bucket_seconds: HOUR_BUCKET_SEC },
      PAGE_LIMIT,
      null,
    ),
  );
  if (!res.ok) throw new Error(`fetchHourlySeries ${res.status}`);
  const { rows } = readV2Page(await res.json());
  const byHour = new Map<number, number>();
  for (const r of parseFineRows(rows).sort((a, b) => a.t - b.t)) {
    if (r.t < start) continue;
    byHour.set(Math.floor(r.t / HOUR_BUCKET_SEC) * HOUR_BUCKET_SEC, r.p);
  }
  return [...byHour.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, p]) => ({ t, p }));
}
