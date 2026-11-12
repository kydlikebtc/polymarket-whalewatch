import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

// 大块 JSON 响应:序列化一次、压一次,之后每个请求直接发字节。
//
// 为什么路由自己压:`next start` 的压缩中间件不压路由处理器的响应。Next(16.2.9)把
// 处理器返回的头逐个 appendHeader 到 Node 的响应上,存成数组(`["application/json"]`),
// 而它自带的 compression 只认字符串的 Content-Type,于是判成「不可压」—— 页面和静态
// 文件照常压,/api/* 一律原样发。全市场总表一千行大约 1 MB,每个开着的页面一分钟拉
// 一次,不压等于白烧流量。前面有没有会压的反向代理不归这个仓库管,所以这里自己压:
// 已经带了 Content-Encoding 的响应,代理和 Next 都会原样放行。
//
// 另带一个弱 ETag:页面一分钟拉一次,数据五分钟才换一轮,大多数请求答 304 就够了。
// 浏览器的 HTTP 缓存自己带 If-None-Match、自己把 304 换回上一份正文,页面代码不用管。

export interface PackedJson {
  /** 序列化之后的原文。 */
  json: Buffer;
  /** 同一份原文 gzip 之后的。 */
  gzip: Buffer;
  /** 弱 ETag(带 `W/` 和引号):压没压是同一份内容,所以用弱的。 */
  etag: string;
}

/**
 * 把一份响应体打包。etagOf 是「内容变没变」看的那一部分:正文里有每次都变、但不算内容
 * 变化的字段(比如生成时刻)时,传去掉它们之后的对象,否则 ETag 每次都不一样。
 */
export function packJson(body: unknown, etagOf: unknown = body): PackedJson {
  const json = Buffer.from(JSON.stringify(body));
  const basis =
    etagOf === body ? json : Buffer.from(JSON.stringify(etagOf) ?? "");
  const hash = createHash("sha1").update(basis).digest("base64url");
  return {
    json,
    gzip: gzipSync(json),
    etag: `W/"${hash.slice(0, 22)}"`,
  };
}

/** 请求方收不收 gzip。`gzip;q=0` 是明说不要。 */
export function acceptsGzip(req: Request): boolean {
  const header = req.headers.get("accept-encoding");
  if (!header) return false;
  for (const part of header.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (name.trim() !== "gzip" && name.trim() !== "*") continue;
    const q = params
      .map((p) => p.trim())
      .find((p) => p.startsWith("q="))
      ?.slice(2);
    if (q !== undefined && Number(q) === 0) {
      if (name.trim() === "gzip") return false;
      continue;
    }
    return true;
  }
  return false;
}

const bare = (tag: string): string => tag.trim().replace(/^W\//i, "");

/** If-None-Match 对不对得上(弱比较:不看 `W/`;`*` 对得上任何一份)。 */
export function etagMatches(req: Request, etag: string): boolean {
  const header = req.headers.get("if-none-match");
  if (!header) return false;
  if (header.trim() === "*") return true;
  const want = bare(etag);
  return header.split(",").some((t) => bare(t) === want);
}

/**
 * 打包好的 JSON → 响应:对得上 ETag 答 304(没有正文),收 gzip 的发压过的,其余发原文。
 * headers 里放 Cache-Control 之类;ETag、Content-Type、Content-Length 这里管。Vary 一定
 * 带 Accept-Encoding,headers 里另给了 Vary(比如按 key 给不同内容的接口)就并在后面。
 */
export function packedResponse(
  req: Request,
  packed: PackedJson,
  headers: Record<string, string> = {},
): Response {
  const rest: Record<string, string> = {};
  let vary = "Accept-Encoding";
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === "vary") vary = `${vary}, ${value}`;
    else rest[name] = value;
  }
  const common: Record<string, string> = {
    ...rest,
    ETag: packed.etag,
    Vary: vary,
  };
  if (etagMatches(req, packed.etag)) {
    return new Response(null, { status: 304, headers: common });
  }
  const gz = acceptsGzip(req);
  const bytes = gz ? packed.gzip : packed.json;
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      ...common,
      "Content-Type": "application/json",
      "Content-Length": String(bytes.length),
      ...(gz ? { "Content-Encoding": "gzip" } : {}),
    },
  });
}

/**
 * 打包好的响应在进程里留一会儿(按 key),一共不超过 maxBytes(原文加压过的):超了先丢
 * 最早放进去的,比 maxBytes 还大的那一份不留。数据接口(§23)用它:dev key 一次能要
 * 几千根小时线,只按条数限的缓存会被几份大的撑到上百 MB,而网站和引擎在同一个进程里。
 *
 * 同步的:读本地库的 load 本身是同步的(better-sqlite3),同时进来的请求在单线程里本来
 * 就排着队,不会两个一起算,不用像 lib/promiseCache 那样存 promise。
 */
export function createPackedCache(maxBytes: number, ttlMs: number) {
  const entries = new Map<
    string,
    { at: number; packed: PackedJson; bytes: number }
  >();
  let total = 0;
  const drop = (key: string) => {
    const e = entries.get(key);
    if (!e) return;
    entries.delete(key);
    total -= e.bytes;
  };
  return function cached(
    key: string,
    load: () => PackedJson,
    nowMs: number = Date.now(),
  ): PackedJson {
    const hit = entries.get(key);
    if (hit && nowMs - hit.at < ttlMs) return hit.packed;
    drop(key);
    const packed = load();
    const bytes = packed.json.length + packed.gzip.length;
    for (const [k, e] of entries) if (nowMs - e.at >= ttlMs) drop(k);
    if (bytes <= maxBytes) {
      entries.set(key, { at: nowMs, packed, bytes });
      total += bytes;
      for (const k of entries.keys()) {
        if (total <= maxBytes) break;
        drop(k);
      }
    }
    return packed;
  };
}
