import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  acceptsGzip,
  createPackedCache,
  etagMatches,
  packJson,
  packedResponse,
  type PackedJson,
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

  it("另给了 Vary(任何大小写):并在 Accept-Encoding 后面,不顶掉它", async () => {
    const keyed = {
      "Cache-Control": "private, max-age=60",
      vary: "X-Feed-Token",
    };
    const ok = packedResponse(
      req({ "accept-encoding": "gzip" }),
      packed,
      keyed,
    );
    expect(ok.headers.get("vary")).toBe("Accept-Encoding, X-Feed-Token");
    expect(ok.headers.get("cache-control")).toBe("private, max-age=60");
    const notModified = packedResponse(
      req({ "if-none-match": packed.etag }),
      packed,
      keyed,
    );
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("vary")).toBe(
      "Accept-Encoding, X-Feed-Token",
    );
  });
});

describe("createPackedCache", () => {
  // 一份 n 字节上下的响应(原文 + 压过的),内容按 tag 区分。
  const sized = (tag: string, n: number): PackedJson =>
    packJson({ tag, pad: "x".repeat(n) });
  const bytesOf = (p: PackedJson) => p.json.length + p.gzip.length;

  it("60 秒内同一个 key 只算一次,过了重算", () => {
    const cached = createPackedCache(1_000_000, 60_000);
    let loads = 0;
    const load = () => {
      loads += 1;
      return sized(`v${loads}`, 10);
    };
    const first = cached("a", load, 0);
    expect(cached("a", load, 59_999)).toBe(first);
    expect(loads).toBe(1);
    const second = cached("a", load, 60_000);
    expect(second).not.toBe(first);
    expect(loads).toBe(2);
  });

  it("按字节封顶:放不下先丢最早放进去的", () => {
    const one = bytesOf(sized("a", 1000));
    const cached = createPackedCache(one * 2 + 10, 60_000);
    let loads = 0;
    const load = (tag: string) => () => {
      loads += 1;
      return sized(tag, 1000);
    };
    cached("a", load("a"), 0);
    cached("b", load("b"), 1);
    cached("c", load("c"), 2); // a 被挤掉
    expect(loads).toBe(3);
    cached("b", load("b"), 3);
    cached("c", load("c"), 4);
    expect(loads).toBe(3);
    cached("a", load("a"), 5);
    expect(loads).toBe(4);
  });

  it("比上限还大的一份照样返回,但不留(也不挤掉别的)", () => {
    const small = bytesOf(sized("s", 10));
    const cached = createPackedCache(small * 3, 60_000);
    let loads = 0;
    const load = (n: number) => () => {
      loads += 1;
      return sized(`n${n}`, n);
    };
    cached("small", load(10), 0);
    const big = cached("big", load(100_000), 1);
    expect(JSON.parse(big.json.toString("utf8")).pad).toHaveLength(100_000);
    cached("big", load(100_000), 2);
    expect(loads).toBe(3);
    cached("small", load(10), 3);
    expect(loads).toBe(3);
  });

  it("过期的不占地方:新放进来的时候先清掉", () => {
    const one = bytesOf(sized("a", 1000));
    const cached = createPackedCache(one * 2 + 10, 60_000);
    let loads = 0;
    const load = (tag: string) => () => {
      loads += 1;
      return sized(tag, 1000);
    };
    cached("a", load("a"), 0);
    cached("b", load("b"), 50_000);
    // a 过期了;c 进来时先清掉 a,b 不用被挤掉。
    cached("c", load("c"), 70_000);
    cached("b", load("b"), 70_001);
    expect(loads).toBe(3);
  });
});
