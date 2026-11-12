import { DATA_CACHE_SEC } from "./dataApiRules";
import {
  createPackedCache,
  packedResponse,
  type PackedJson,
} from "./packedJson";

// 数据接口(docs/api-access.md §23)五条路由共用的响应写法。
//
// 内容跟着调用方是哪一档走(free 七天日线、paid 九十天小时线……),所以浏览器能缓存
// 60 秒,但只能是 private,并且按 key 的两个头 Vary:CDN 不许把一把 key 的结果给别人,
// 换了 key 的同一个浏览器也不能拿旧的那份。

export const DATA_HEADERS: Record<string, string> = {
  "Cache-Control": `private, max-age=${DATA_CACHE_SEC}`,
  Vary: "Authorization, X-Feed-Token",
};

/** 一条路由的进程内缓存:60 秒,最多 maxMb MB。 */
export const dataCache = (maxMb: number) =>
  createPackedCache(maxMb * 1024 * 1024, DATA_CACHE_SEC * 1000);

export const dataResponse = (req: Request, packed: PackedJson): Response =>
  packedResponse(req, packed, DATA_HEADERS);

export const dataError = (status: number, error: string): Response =>
  Response.json({ error }, { status });

/** 500:记一行日志,回 {error}。 */
export function dataFailure(route: string, e: unknown): Response {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`[${route}] failed:`, message);
  return dataError(500, message);
}
