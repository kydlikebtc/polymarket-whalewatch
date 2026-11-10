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
 * headers 里放 Cache-Control 之类;Vary、ETag、Content-Type、Content-Length 这里管。
 */
export function packedResponse(
  req: Request,
  packed: PackedJson,
  headers: Record<string, string> = {},
): Response {
  const common: Record<string, string> = {
    ...headers,
    ETag: packed.etag,
    Vary: "Accept-Encoding",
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
