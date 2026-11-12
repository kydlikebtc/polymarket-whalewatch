import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  contractErrors,
  sseEventErrors,
} from "../../../scripts/openapi/contractCheck";

// 实时流路由:公开部署 + 真库 + 真 key,没有 mock。推送层的细节(补发、续传、心跳、到点
// 断开、重新核 key)在 lib/whaleStream.test.ts;这里看门(400 / 401 / 403 / 429)、响应头、
// 每种事件的形状对 /api-docs/openapi.json,以及客户端走了名额放出来。

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  feedToken: process.env.SIGNAL_FEED_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "stream-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "true";
delete process.env.SIGNAL_FEED_TOKEN;

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");
const { issueApiKey } = await import("../../../lib/apiKeys");
const { ensureDevUser } = await import("../../../lib/users");
const { replaceStreamHub } = await import("../../../lib/whaleStream");
const { STREAM_MAX_AGE_SEC, STREAM_NOTICE } =
  await import("../../../lib/streamRules");

let clock = Math.floor(Date.now() / 1000);
let hub = replaceStreamHub({
  autoPoll: false,
  log: () => {},
  now: () => clock,
});
let dbSeq = 0;
beforeEach(() => {
  // 每个用例一个新库:前一个用例种的行不会出现在这一个的补发里。
  process.env.DASH_DB = join(dir, `t${++dbSeq}.sqlite`);
  clock = Math.floor(Date.now() / 1000);
  hub = replaceStreamHub({ autoPoll: false, log: () => {}, now: () => clock });
});
afterAll(() => {
  hub.shutdown();
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  if (saved.feedToken == null) delete process.env.SIGNAL_FEED_TOKEN;
  else process.env.SIGNAL_FEED_TOKEN = saved.feedToken;
  rmSync(dir, { recursive: true, force: true });
});

function withDb<T>(fn: (db: ReturnType<typeof openDb>) => T): T {
  const db = openDb(process.env.DASH_DB as string);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function key(tier: "realtime" | "delayed", scopes: string[] | null = null) {
  return withDb(
    (db) =>
      issueApiKey(db, {
        label: "实时流测试",
        tier,
        busTypes: scopes,
        ownerUserId: ensureDevUser(db, "stream-consumer", 1000).id,
      }).key,
  );
}

let seq = 0;
function trade(at: number, usd: number, title = `Market ${++seq}?`): void {
  withDb((db) =>
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      )
      .run(
        `route-${++seq}`,
        JSON.stringify({
          proxyWallet: `0x${String(seq).padStart(40, "0")}`,
          side: "BUY",
          conditionId: `0x${String(seq).padStart(64, "0")}`,
          size: usd / 0.5,
          price: 0.5,
          title,
          outcome: "Yes",
        }),
        at,
      ),
  );
}

function combo(at: number, usd: number): void {
  withDb((db) =>
    db
      .prepare(
        `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name, seen_at)
         VALUES (?, ?, ?, ?, ?, 'BUY', 1000, 0.25, ?, ?, 'Leg A + Leg B', NULL, ?)`,
      )
      .run(
        `route-combo-${++seq}`,
        `0xtx${seq}`,
        `0x${String(seq).padStart(40, "0")}`,
        `c-${seq}`,
        `p-${seq}`,
        usd,
        at,
        at,
      ),
  );
}

const call = (
  qs: string,
  token?: string,
  headers: Record<string, string> = {},
) =>
  GET(
    new Request(`http://localhost/api/stream${qs}`, {
      headers: { ...(token ? { "x-feed-token": token } : {}), ...headers },
    }),
  );

interface Frame {
  event: string | null;
  id: string | null;
  data: Record<string, unknown> | null;
  comment: boolean;
  retry: number | null;
}

function parseFrame(text: string): Frame {
  const lines = text.split("\n");
  const field = (k: string) =>
    lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ?? null;
  const data = field("data");
  const retry = field("retry");
  return {
    event: field("event"),
    id: field("id"),
    data: data ? (JSON.parse(data) as Record<string, unknown>) : null,
    comment: lines.every((l) => l.startsWith(":")),
    retry: retry ? Number(retry) : null,
  };
}

/** 读响应体:take() 给现在排着的帧(读到暂时没有为止),每个事件顺手对一遍 OpenAPI。 */
function sse(res: Response) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  let buf = "";
  let done = false;
  return {
    async take(): Promise<Frame[]> {
      while (!done) {
        pending ??= reader.read();
        const r = await Promise.race([
          pending,
          new Promise<null>((ok) => setTimeout(() => ok(null), 30)),
        ]);
        if (r == null) break;
        pending = null;
        if (r.done) done = true;
        else buf += dec.decode(r.value, { stream: true });
      }
      const parts = buf.split("\n\n");
      buf = parts.pop()!;
      const frames = parts.map(parseFrame);
      for (const f of frames) {
        if (f.event) {
          expect(
            sseEventErrors("/api/stream", f.event, f.data),
            f.event,
          ).toEqual([]);
        }
      }
      return frames;
    },
    get done() {
      return done;
    },
    cancel: () => reader.cancel(),
  };
}

const items = (frames: Frame[]) => frames.filter((f) => f.event === "item");

describe("GET /api/stream 的门", () => {
  it("参数认不出来 → 400,不悄悄换成默认值", async () => {
    for (const [qs, re] of [
      ["?kind=trades", /^bad kind/],
      ["?minUsd=500", /^bad minUsd/],
      ["?since=abc", /^bad since/],
      [`?since=${Date.now()}`, /milliseconds/],
    ] as const) {
      const res = await call(qs, key("realtime"));
      expect(res.status, qs).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(re);
      expect(contractErrors("/api/stream", 400, body)).toEqual([]);
    }
  });

  it("不带 key → 401;key 不认查询参数", async () => {
    const token = key("realtime");
    for (const qs of ["", `?token=${token}`, `?key=${token}`]) {
      const res = await call(qs);
      expect(res.status, qs).toBe(401);
      const body = await res.json();
      expect(Object.keys(body)).toEqual(["error"]);
      expect(contractErrors("/api/stream", 401, body)).toEqual([]);
    }
  });

  it("延迟档 → 403", async () => {
    const res = await call("", key("delayed"));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("the live stream requires the realtime tier");
    expect(contractErrors("/api/stream", 403, body)).toEqual([]);
  });

  it("点名要了没有范围的那一类 → 403,写明缺哪个范围;不看范围的那几类照开", async () => {
    const token = key("realtime", ["consensus"]);
    const res = await call("?kind=trade,move", token);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(
      "scope 'large' not granted for this key (kind trade)",
    );
    expect(contractErrors("/api/stream", 403, body)).toEqual([]);
    const ok = await call("?kind=consensus,move", token);
    expect(ok.status).toBe(200);
    await sse(ok).cancel();
  });

  it("kind=all 时没有范围的大单、共识不推,hello.kinds 写着实际推哪几类", async () => {
    const stream = sse(await call("", key("realtime", ["strategy"])));
    const hello = (await stream.take()).find((f) => f.event === "hello")!;
    expect(hello.data!.kinds).toEqual(["move", "combo", "accum", "win"]);
    trade(clock + 1, 90_000);
    combo(clock + 1, 9_000);
    clock += 5;
    hub.tick();
    expect(items(await stream.take()).map((f) => f.data!.kind)).toEqual([
      "combo",
    ]);
    await stream.cancel();
  });
});

describe("GET /api/stream 的流", () => {
  it("200:响应头;retry、hello、补发、status;新出现的推出来;每种事件都对得上 OpenAPI", async () => {
    trade(clock - 1200, 40_000, "Earlier?");
    trade(clock - 600, 3_000, "Too small?");
    const res = await call(
      `?kind=trade&minUsd=5000&since=${clock - 1800}`,
      key("realtime"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "text/event-stream; charset=utf-8",
    );
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const stream = sse(res);
    const first = await stream.take();
    expect(first.map((f) => (f.retry ? "retry" : f.event))).toEqual([
      "retry",
      "hello",
      "item",
      "status",
    ]);
    expect(first[0].retry).toBe(5000);
    expect(first[1].data).toMatchObject({
      kinds: ["trade"],
      minUsd: 5000,
      cat: null,
      backlog: { by: "time", from: clock - 1800, items: 1, truncated: false },
      notice: STREAM_NOTICE,
    });
    expect(first[2].data).toMatchObject({ kind: "trade", title: "Earlier?" });
    const run = first[1].data!.run as string;
    expect(first[2].id).toMatch(
      new RegExp(`^${run}\\.\\d+\\.${clock - 1200}$`),
    );

    trade(clock + 2, 25_000, "Fresh?");
    clock += 5;
    hub.tick();
    const fresh = items(await stream.take());
    expect(fresh.map((f) => f.data!.title)).toEqual(["Fresh?"]);
    expect(fresh[0].data).toMatchObject({
      seenAt: clock,
      reading: { poolStatus: "none" },
    });

    clock += STREAM_MAX_AGE_SEC;
    hub.tick();
    const last = await stream.take();
    expect(last.at(-1)).toMatchObject({
      event: "bye",
      data: { reason: "max_age" },
    });
    expect(stream.done).toBe(true);
  });

  it("Last-Event-ID 请求头:同一轮按序号接着补", async () => {
    const token = key("realtime");
    const first = sse(await call("", token));
    await first.take();
    trade(clock + 1, 9_000, "One?");
    trade(clock + 2, 9_000, "Two?");
    clock += 5;
    hub.tick();
    const got = items(await first.take());
    expect(got).toHaveLength(2);
    await first.cancel();
    const again = sse(await call("", token, { "last-event-id": got[0].id! }));
    const frames = await again.take();
    expect(frames.find((f) => f.event === "hello")!.data!.backlog).toEqual({
      by: "id",
      from: null,
      items: 1,
      truncated: false,
    });
    expect(items(frames).map((f) => f.data!.title)).toEqual(["Two?"]);
    await again.cancel();
  });

  it("每把 key 最多 2 条:第三条 429 + Retry-After;关掉一条,名额放出来", async () => {
    const token = key("realtime");
    const a = sse(await call("", token));
    const b = sse(await call("", token));
    expect(hub.stats().connections).toBe(2);
    const third = await call("", token);
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("60");
    const body = (await third.json()) as { error: string };
    expect(body.error).toMatch(/already has 2 live streams open/);
    expect(contractErrors("/api/stream", 429, body)).toEqual([]);
    const other = await call("", key("realtime"));
    expect(other.status).toBe(200);
    await a.cancel();
    expect(hub.stats().connections).toBe(2);
    const c = await call("", token);
    expect(c.status).toBe(200);
    for (const r of [sse(c), sse(other), b]) await r.cancel();
    expect(hub.stats().connections).toBe(0);
  });

  it("请求被中止(abort 信号)也放名额", async () => {
    const ctrl = new AbortController();
    const res = await GET(
      new Request("http://localhost/api/stream", {
        headers: { "x-feed-token": key("realtime") },
        signal: ctrl.signal,
      }),
    );
    expect(res.status).toBe(200);
    expect(hub.stats().connections).toBe(1);
    ctrl.abort();
    expect(hub.stats().connections).toBe(0);
  });
});
