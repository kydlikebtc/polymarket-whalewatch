import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  acceptsGzip,
  etagMatches,
  packJson,
  packedResponse,
} from "./packedJson";

const req = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/x", { headers });

const body = {
  nowSec: 1_794_000_000,
  rows: Array.from({ length: 200 }, (_, i) => ({ id: i, title: `市场 ${i}` })),
};

describe("packJson", () => {
  it("原文和 gzip 是同一份内容,ETag 是带引号的弱标签", () => {
    const p = packJson(body);
    expect(JSON.parse(p.json.toString("utf8"))).toEqual(body);
    expect(gunzipSync(p.gzip).equals(p.json)).toBe(true);
    expect(p.gzip.length).toBeLessThan(p.json.length / 3);
    expect(p.etag).toMatch(/^W\/"[A-Za-z0-9_-]{22}"$/);
  });

  it("内容一样 ETag 一样,内容变了 ETag 变", () => {
    expect(packJson(body).etag).toBe(packJson({ ...body }).etag);
    expect(packJson({ ...body, rows: body.rows.slice(1) }).etag).not.toBe(
      packJson(body).etag,
    );
  });

  it("etagOf 去掉每次都变的字段:生成时刻不同,ETag 不变,正文照旧带着它", () => {
    const { nowSec: _a, ...rest } = body;
    const first = packJson(body, rest);
    const later = packJson({ ...body, nowSec: body.nowSec + 30 }, rest);
    expect(later.etag).toBe(first.etag);
    expect(JSON.parse(later.json.toString("utf8")).nowSec).toBe(
      body.nowSec + 30,
    );
    // 不传 etagOf 就把整份正文都算进去。
    expect(packJson({ ...body, nowSec: body.nowSec + 30 }).etag).not.toBe(
      packJson(body).etag,
    );
  });
});

describe("acceptsGzip", () => {
  it("浏览器的写法、带权重的写法、通配", () => {
    expect(acceptsGzip(req({ "accept-encoding": "gzip, deflate, br" }))).toBe(
      true,
    );
    expect(
      acceptsGzip(req({ "accept-encoding": "br;q=1.0, GZIP;q=0.8" })),
    ).toBe(true);
    expect(acceptsGzip(req({ "accept-encoding": "*" }))).toBe(true);
  });

  it("没有这个头、只收别的、明说不要 gzip:都不压", () => {
    expect(acceptsGzip(req())).toBe(false);
    expect(acceptsGzip(req({ "accept-encoding": "identity" }))).toBe(false);
    expect(acceptsGzip(req({ "accept-encoding": "br, deflate" }))).toBe(false);
    expect(acceptsGzip(req({ "accept-encoding": "gzip;q=0, *" }))).toBe(false);
    expect(acceptsGzip(req({ "accept-encoding": "*;q=0" }))).toBe(false);
  });
});

describe("etagMatches", () => {
  const { etag } = packJson(body);
  it("弱比较:带不带 W/ 都对得上;列表里有一个对得上就算;* 对得上任何一份", () => {
    expect(etagMatches(req({ "if-none-match": etag }), etag)).toBe(true);
    expect(etagMatches(req({ "if-none-match": etag.slice(2) }), etag)).toBe(
      true,
    );
    expect(
      etagMatches(req({ "if-none-match": `"other", ${etag}` }), etag),
    ).toBe(true);
    expect(etagMatches(req({ "if-none-match": "*" }), etag)).toBe(true);
  });

  it("没有这个头、对不上:不算", () => {
    expect(etagMatches(req(), etag)).toBe(false);
    expect(
      etagMatches(req({ "if-none-match": 'W/"something-else"' }), etag),
    ).toBe(false);
  });
});

describe("packedResponse", () => {
  const packed = packJson(body);
  const extra = { "Cache-Control": "public, max-age=30" };

  it("收 gzip 的:发压过的字节,头里写明,解开是原文", async () => {
    const res = packedResponse(
      req({ "accept-encoding": "gzip" }),
      packed,
      extra,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("etag")).toBe(packed.etag);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get("content-length")).toBe(String(bytes.length));
    expect(bytes.equals(packed.gzip)).toBe(true);
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(body);
  });

  it("不收 gzip 的:发原文,不写 Content-Encoding,Vary 照样带", async () => {
    const res = packedResponse(req(), packed, extra);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("content-length")).toBe(String(packed.json.length));
    expect(await res.json()).toEqual(body);
  });

  it("If-None-Match 对得上:304,没有正文,ETag 和缓存头照样带", async () => {
    const res = packedResponse(
      req({ "accept-encoding": "gzip", "if-none-match": packed.etag }),
      packed,
      extra,
    );
    expect(res.status).toBe(304);
    expect(res.headers.get("etag")).toBe(packed.etag);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await res.text()).toBe("");
  });

  it("If-None-Match 对不上:照常发整份", async () => {
    const res = packedResponse(
      req({ "if-none-match": 'W/"stale-copy"' }),
      packed,
      extra,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(body);
  });
});
