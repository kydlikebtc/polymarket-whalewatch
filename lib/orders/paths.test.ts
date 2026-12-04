import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  contractErrors,
  sseEventErrors,
} from "../../scripts/openapi/contractCheck";

// P19 的验收（docs/plans/2026-12-04-split-order-aggregation-phase2.md「P19 · S21」）：公开部署 +
// 真库 + 真 key + 真路由，没有 mock，只有时钟是假的（Date 跟着假成交流一轮一轮往前走）。一个钱包
// 跑出五种合单事件（./fixtures/orderEvents.ts），每一轮照生产的顺序投影信号总线、跑一轮 Webhook
// 投递、推一轮实时流；跑完从四条路径各拿一遍：
//   bus[]（GET /api/signals）、Webhook（请求体的 bus）、实时流（GET /api/stream?kind=order 的
//   order 事件）、状态查询（GET /api/orders/{id} 的 events[]）。
// 验收 1、3、4、5、6 在这里；验收 2（契约）是 scripts/openapi/openapi.test.ts、
// lib/contractRoutes.test.ts 和各路由的 route.test.ts。逐项的细节测试在 lib/signalBus.test.ts、
// lib/busWebhook.test.ts、lib/whaleStream.test.ts、lib/orders/api.test.ts。

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  feedToken: process.env.SIGNAL_FEED_TOKEN,
  delayMin: process.env.SIGNAL_PUBLIC_DELAY_MIN,
};
const dir = mkdtempSync(join(tmpdir(), "order-paths-"));
process.env.DASH_DB = join(dir, "boot.sqlite");
process.env.PUBLIC_READONLY = "true";
process.env.SIGNAL_PUBLIC_DELAY_MIN = "30";
delete process.env.SIGNAL_FEED_TOKEN;

const { GET: ordersRoute } = await import("../../app/api/orders/route");
const { GET: orderRoute } = await import("../../app/api/orders/[id]/route");
const { GET: streamRoute } = await import("../../app/api/stream/route");
const { openDb } = await import("../db");
const { issueApiKey } = await import("../apiKeys");
const { ensureDevUser } = await import("../users");
const { resetRateLimiter } = await import("../apiGuard");
const { createBusDef } = await import("../busDefs");
const { projectBusSignals } = await import("../signalBus");
const { registerWebhook } = await import("../webhookDelivery");
const { runBusWebhookCycle } = await import("../busWebhook");
const { replaceStreamHub } = await import("../whaleStream");
const {
  ORDER_EVENTS_END: END,
  ORDER_EVENTS_T: T,
  ORDER_REWRITE_END,
  ORDER_REWRITE_FEED,
  runOrderEvents,
} = await import("./fixtures/orderEvents");
const { orderEventKey } = await import("./object");

type OrderObject = import("./object").OrderObject;
type BusRow = import("../signalBus").BusSignalRow;

const DELAY_SEC = 30 * 60;

let clock = T - 100;
function setClock(sec: number) {
  clock = sec;
  vi.setSystemTime(sec * 1000);
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(T - 100);
  // 每一轮投影都打一行「projected …」，这里不看。
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(() => {
  vi.useRealTimers();
  replaceStreamHub({ autoPoll: false, log: () => {} }).shutdown();
  // 原来没有的变量要删掉：赋 undefined 会变成字符串 "undefined"，之后 openDb 就在仓库目录里建一个
  // 叫 undefined 的库。
  for (const [name, value] of [
    ["DASH_DB", saved.dashDb],
    ["PUBLIC_READONLY", saved.publicReadonly],
    ["SIGNAL_FEED_TOKEN", saved.feedToken],
    ["SIGNAL_PUBLIC_DELAY_MIN", saved.delayMin],
  ] as const) {
    if (value == null) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

function withDb<R>(fn: (db: ReturnType<typeof openDb>) => R): R {
  const db = openDb(process.env.DASH_DB as string);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function key(tier: "realtime" | "delayed", scopes: string[]) {
  return withDb((db) =>
    issueApiKey(db, {
      label: "合单验收",
      tier,
      busTypes: scopes,
      ownerUserId: ensureDevUser(db, "order-paths", 1000).id,
    }),
  );
}

const req = (
  path: string,
  token: string,
  headers: Record<string, string> = {},
) =>
  new Request(`http://localhost${path}`, {
    headers: { "x-feed-token": token, ...headers },
  });

async function json(
  path: string,
  res: Response,
): Promise<{ status: number; body: Record<string, any> }> {
  const body = (await res.json()) as Record<string, any>;
  expect(contractErrors(path, res.status, body), path).toEqual([]);
  return { status: res.status, body };
}

type SignalsGet = (typeof import("../../app/api/signals/route"))["GET"];
/**
 * /api/signals 按 tier、范围、窗口缓存 30 秒，缓存在模块里。每次跑是一个新库，假时钟又会倒回去，
 * 所以每次跑重新载入这条路由（等于新开一个进程），不读到上一次跑的缓存。
 */
async function freshSignalsRoute(): Promise<SignalsGet> {
  vi.resetModules();
  return (await import("../../app/api/signals/route")).GET;
}
const signalsWith = (route: SignalsGet) => async (token: string) =>
  json("/api/signals", await route(req("/api/signals", token)));
const orders = async (token: string, qs = "") =>
  json("/api/orders", await ordersRoute(req(`/api/orders${qs}`, token)));
const order = async (token: string, id: number) =>
  json(
    "/api/orders/{id}",
    await orderRoute(req(`/api/orders/${id}`, token), {
      params: Promise.resolve({ id: String(id) }),
    }),
  );

// ---- 实时流的读法：同 app/api/stream/route.test.ts，每个事件顺手对一遍 OpenAPI ----

interface Frame {
  event: string | null;
  id: string | null;
  data: Record<string, any> | null;
}

function parseFrame(text: string): Frame {
  const lines = text.split("\n");
  const field = (k: string) =>
    lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ?? null;
  const data = field("data");
  return {
    event: field("event"),
    id: field("id"),
    data: data ? (JSON.parse(data) as Record<string, any>) : null,
  };
}

function sse(res: Response) {
  expect(res.status).toBe(200);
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
    cancel: () => reader.cancel(),
  };
}

const stream = async (
  token: string,
  qs = "",
  headers: Record<string, string> = {},
) => streamRoute(req(`/api/stream${qs}`, token, headers));

const orderFrames = (frames: Frame[]) =>
  frames.filter((f) => f.event === "order");
const itemFrames = (frames: Frame[]) =>
  frames.filter((f) => f.event === "item");

// ---- 一次完整的跑法 --------------------------------------------------------------

interface Run {
  /** 每条路径上的合单事件，按幂等键。 */
  bus: Map<string, BusRow>;
  hooks: Map<string, BusRow>;
  stream: Map<string, OrderObject>;
  detail: Map<string, OrderObject>;
  /** 逐笔的大额成交：bus[] 的行和只订了 large 的 Webhook 收到的（去掉自增编号）。 */
  largeBus: unknown[];
  largeHooks: unknown[];
  /** 实时流两条连接收到的全部帧（kind=all 和 kind=order）。 */
  allFrames: Frame[];
  ordFrames: Frame[];
  keys: {
    rt: string;
    rt2: string;
    late: string;
    noLarge: string;
  };
  /** 没有 large 范围的 key 的 Webhook 收到了几条。 */
  noLargeHooks: number;
  /** 收单之后各条路径读的时刻（假时钟）。 */
  readAt: number;
  /** 这次跑的 GET /api/signals。 */
  signals: ReturnType<typeof signalsWith>;
}

let runNo = 0;

async function run(opts: {
  live: boolean;
  orderBus: boolean;
  /** 换成加码事件原地换掉的那段成交流（fixtures/orderEvents.ts 的 ORDER_REWRITE_FEED）。 */
  rewrite?: boolean;
}): Promise<Run> {
  runNo++;
  process.env.DASH_DB = join(dir, `run${runNo}.sqlite`);
  const signals = signalsWith(await freshSignalsRoute());
  resetRateLimiter();
  setClock(T - 20);
  const hub = replaceStreamHub({
    autoPoll: false,
    log: () => {},
    now: () => clock,
  });

  const rt = key("realtime", ["large"]);
  const rt2 = key("realtime", ["large"]);
  const late = key("delayed", ["large"]);
  const noLarge = key("realtime", ["consensus"]);
  const hookUrl = {
    order: "https://order.example/hook",
    large: "https://large.example/hook",
    noLarge: "https://no-large.example/hook",
  };
  withDb((db) => {
    if (opts.orderBus) {
      createBusDef(db, {
        sourceType: "order",
        label: "合单",
        threshold: 10_000,
      });
    }
    createBusDef(db, { sourceType: "large", label: "大单", threshold: 10_000 });
    const secret = "s".repeat(16);
    registerWebhook(
      db,
      { apiKeyId: rt.id, url: hookUrl.order, secret, busTypes: ["order"] },
      clock,
    );
    registerWebhook(
      db,
      { apiKeyId: rt2.id, url: hookUrl.large, secret, busTypes: ["large"] },
      clock,
    );
    // 没有 large 范围的 key 勾了 order（比如范围在登记之后被收窄了）：投递时照样按当下的范围挡。
    registerWebhook(
      db,
      {
        apiKeyId: noLarge.id,
        url: hookUrl.noLarge,
        secret,
        busTypes: ["order", "consensus"],
      },
      clock,
    );
  });
  const bodies = new Map<string, { bus: BusRow }[]>();
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const list = bodies.get(String(url)) ?? [];
    list.push(JSON.parse(String(init?.body)));
    bodies.set(String(url), list);
    return new Response("", { status: 200 });
  }) as typeof fetch;

  // 没有 large 的 key 点名要合单：403，不占名额。
  const refused = await stream(noLarge.key, "?kind=order");
  expect(refused.status).toBe(403);
  expect(((await refused.json()) as { error: string }).error).toBe(
    "scope 'large' not granted for this key (kind order)",
  );
  const all = sse(await stream(rt.key));
  const ord = sse(await stream(rt.key, "?kind=order"));
  const allFrames = await all.take();
  const ordFrames = await ord.take();
  expect(ordFrames.find((f) => f.event === "hello")!.data!.kinds).toEqual([
    "order",
  ]);
  expect(allFrames.find((f) => f.event === "hello")!.data!.kinds).not.toContain(
    "order",
  );

  const db = openDb(process.env.DASH_DB as string);
  try {
    await runOrderEvents(db, {
      live: opts.live,
      ...(opts.rewrite
        ? { feed: ORDER_REWRITE_FEED, until: ORDER_REWRITE_END }
        : {}),
      onRound: async (now) => {
        setClock(now);
        projectBusSignals(db, now);
        await runBusWebhookCycle(db, { nowSec: now, fetchFn });
        hub.tick();
      },
    });
  } finally {
    db.close();
  }
  // 两条连接一直开着、没断：跑完一次读出来（积压远不到 1 MiB）。
  allFrames.push(...(await all.take()));
  ordFrames.push(...(await ord.take()));

  // 收单之后一分钟读。
  const readAt = END + 60;
  setClock(readAt);

  const { body: sig } = await signals(rt.key);
  const busRows = sig.bus as BusRow[];
  const bus = new Map<string, BusRow>();
  for (const r of busRows) {
    if (r.sourceType !== "order") continue;
    expect(r.dedupKey).toBe(orderEventKey(r.payload as unknown as OrderObject));
    expect(bus.has(r.dedupKey), r.dedupKey).toBe(false);
    bus.set(r.dedupKey, r);
  }
  const hooks = new Map<string, BusRow>();
  for (const b of bodies.get(hookUrl.order) ?? []) {
    expect(b.bus.sourceType).toBe("order");
    expect(hooks.has(b.bus.dedupKey), b.bus.dedupKey).toBe(false);
    hooks.set(b.bus.dedupKey, b.bus);
  }
  const streamed = new Map<string, OrderObject>();
  for (const f of orderFrames(ordFrames)) {
    const o = f.data as OrderObject;
    expect(streamed.has(orderEventKey(o)), orderEventKey(o)).toBe(false);
    streamed.set(orderEventKey(o), o);
  }
  const detail = new Map<string, OrderObject>();
  const { body: list } = await orders(rt.key, "?minUsd=0");
  const roots = [
    ...new Set((list.orders as { rootId: number }[]).map((o) => o.rootId)),
  ];
  for (const rootId of roots) {
    const { status, body } = await order(rt.key, rootId);
    expect(status).toBe(200);
    for (const e of body.events as OrderObject[]) {
      detail.set(orderEventKey(e), e);
    }
  }

  const noId = ({ id: _id, ...rest }: BusRow) => rest;
  return {
    bus,
    hooks,
    stream: streamed,
    detail,
    largeBus: busRows.filter((r) => r.sourceType === "large").map(noId),
    largeHooks: (bodies.get(hookUrl.large) ?? []).map((b) => noId(b.bus)),
    allFrames,
    ordFrames,
    keys: { rt: rt.key, rt2: rt2.key, late: late.key, noLarge: noLarge.key },
    noLargeHooks: (bodies.get(hookUrl.noLarge) ?? []).length,
    readAt,
    signals,
  };
}

/** 同样的配置只跑一次（影子运行那一次也是验收 5 里「开着」的那一次）。 */
const runs = new Map<string, Run>();
async function runOnce(opts: Parameters<typeof run>[0]) {
  const k = JSON.stringify(opts);
  if (!runs.has(k)) runs.set(k, await run(opts));
  return runs.get(k)!;
}
const RUN_TIMEOUT_MS = 120_000;

const sorted = (m: Map<string, unknown>) => [...m.keys()].sort();

describe("P19 验收", () => {
  for (const live of [false, true]) {
    describe(live ? "合单推送开着（live）" : "影子运行（shadow）", () => {
      let r: Run;
      beforeAll(async () => {
        r = await runOnce({ live, orderBus: true });
      }, RUN_TIMEOUT_MS);

      it("验收 1：同一个事件，四条路径逐字段相同", () => {
        const keys = sorted(r.detail);
        // 五种事件都有：开链、加码、撤退、反手、收单。
        expect(
          [...new Set([...r.detail.values()].map((o) => o.event))].sort(),
        ).toEqual(["add", "exit", "final", "flip", "open"]);
        expect(keys).toHaveLength(14);
        expect(sorted(r.bus)).toEqual(keys);
        expect(sorted(r.hooks)).toEqual(keys);
        expect(sorted(r.stream)).toEqual(keys);
        for (const k of keys) {
          const o = r.detail.get(k)!;
          expect(o.mode, k).toBe(live ? "live" : "shadow");
          expect(r.stream.get(k), k).toStrictEqual(o);
          expect(r.bus.get(k)!.payload, k).toStrictEqual(o);
          // Webhook 的 bus 就是 bus[] 的那一行，整行相同（不只是载荷）。
          expect(r.hooks.get(k), k).toStrictEqual(r.bus.get(k));
        }
      });

      it("验收 3：延迟档的 key 问两个状态查询是 403，bus[] 里的合单事件按自己的延迟到", async () => {
        for (const res of [
          await orders(r.keys.late),
          await order(r.keys.late, 1),
        ]) {
          expect(res.status).toBe(403);
          expect(res.body.error).toContain("realtime tier");
        }
        const refused = await stream(r.keys.late, "?kind=order");
        expect(refused.status).toBe(403);

        // 收单之后马上读：只看得到 30 分钟之前写下的那些。
        const early = await r.signals(r.keys.late);
        expect(early.body.delayedMin).toBe(30);
        const seen = (early.body.bus as BusRow[]).filter(
          (x) => x.sourceType === "order",
        );
        const cut = r.readAt - DELAY_SEC;
        const due = [...r.bus.values()].filter((x) => x.emittedAt <= cut);
        expect(due.length).toBeGreaterThan(0);
        expect(due.length).toBeLessThan(r.bus.size);
        expect(seen.map((x) => x.dedupKey).sort()).toEqual(
          due.map((x) => x.dedupKey).sort(),
        );
        for (const x of seen) expect(x).toStrictEqual(r.bus.get(x.dedupKey));

        // 30 分钟之后：全部到齐，和实时档逐字段相同。
        setClock(r.readAt + DELAY_SEC + 31);
        try {
          const later = await r.signals(r.keys.late);
          const all = (later.body.bus as BusRow[]).filter(
            (x) => x.sourceType === "order",
          );
          expect(all.map((x) => x.dedupKey).sort()).toEqual(sorted(r.bus));
          for (const x of all) expect(x).toStrictEqual(r.bus.get(x.dedupKey));
        } finally {
          setClock(r.readAt);
        }
      });

      it("验收 4：没有 large 范围的 key，哪条路径都看不到合单", async () => {
        const sig = await r.signals(r.keys.noLarge);
        expect(sig.status).toBe(200);
        expect(
          (sig.body.bus as BusRow[]).filter(
            (x) => x.sourceType === "order" || x.sourceType === "large",
          ),
        ).toEqual([]);
        expect(r.noLargeHooks).toBe(0);
        // 实时流点名要 order 是 403（run() 里已经核过），状态查询也是 403。
        for (const res of [
          await orders(r.keys.noLarge),
          await order(r.keys.noLarge, 1),
        ]) {
          expect(res.status).toBe(403);
          expect(res.body.error).toBe("scope 'large' not granted for this key");
        }
      });

      it("验收 6：kind=all 收不到合单事件；断线续传按编号接着补，不丢不重", async () => {
        expect(orderFrames(r.allFrames)).toEqual([]);
        const items = itemFrames(r.allFrames);
        expect(items.length).toBeGreaterThan(0);
        const ords = orderFrames(r.ordFrames);

        // 合单那条连接断在中间：同一轮里按编号接着补，正好补上后面那些。
        const mid = Math.floor(ords.length / 2);
        const resumed = sse(
          await stream(r.keys.rt2, "?kind=order", {
            "last-event-id": ords[mid].id!,
          }),
        );
        const back = await resumed.take();
        expect(back.find((f) => f.event === "hello")!.data!.backlog).toEqual({
          by: "id",
          from: null,
          items: ords.length - mid - 1,
          truncated: false,
        });
        expect(orderFrames(back).map((f) => f.id)).toEqual(
          ords.slice(mid + 1).map((f) => f.id),
        );
        expect(orderFrames(back).map((f) => f.data)).toStrictEqual(
          ords.slice(mid + 1).map((f) => f.data),
        );
        await resumed.cancel();

        // kind=all 的连接断在第一条 item 之后：补回来的是后面那些 item，一条合单事件都没有。
        const again = sse(
          await stream(r.keys.rt2, "", { "last-event-id": items[0].id! }),
        );
        const backAll = await again.take();
        expect(orderFrames(backAll)).toEqual([]);
        expect(itemFrames(backAll).map((f) => f.id)).toEqual(
          items.slice(1).map((f) => f.id),
        );
        await again.cancel();
      });
    });
  }

  describe("验收 5：总线的 order 类型关着", () => {
    let on: Run;
    let off: Run;
    beforeAll(async () => {
      on = await runOnce({ live: false, orderBus: true });
      off = await runOnce({ live: false, orderBus: false });
    }, RUN_TIMEOUT_MS);

    it("bus[] 和 Webhook 都没有合单事件", () => {
      expect(on.bus.size).toBeGreaterThan(0);
      expect(off.bus.size).toBe(0);
      expect(off.hooks.size).toBe(0);
    });

    it("原有的事件一条不差：大额成交的 bus[] 行和只订了 large 的 Webhook 收到的，和开着时一样", () => {
      expect(on.largeBus.length).toBeGreaterThan(0);
      expect(off.largeBus).toStrictEqual(on.largeBus);
      expect(on.largeHooks.length).toBeGreaterThan(0);
      expect(off.largeHooks).toStrictEqual(on.largeHooks);
    });

    it("实时流和状态查询不看这个开关", () => {
      expect(sorted(off.stream)).toEqual(sorted(on.stream));
      expect(sorted(off.detail)).toEqual(sorted(on.detail));
      expect(off.stream.size).toBeGreaterThan(0);
    });
  });

  // 文档 §25 写下的例外：推送开着时，一条还没推出去的加码在链又跨了一档时原地换成此刻的累计（同一个
  // 编号、同一个幂等键，lib/orders/follow.ts）。推送的三条路径送出去的是第一次读到的那份，状态查询
  // 读的是换之后的。
  describe("例外：推送开着时还没发出去的加码原地换掉", () => {
    let r: Run;
    beforeAll(async () => {
      r = await runOnce({ live: true, orderBus: true, rewrite: true });
    }, RUN_TIMEOUT_MS);

    const ADD = orderEventKey({ rootId: 1, event: "add", seq: 0 });

    it("只有一条加码；bus[]、Webhook、实时流是换之前那份，/api/orders/{id} 是换之后的", () => {
      const keys = sorted(r.detail);
      expect(keys.filter((k) => k.includes(":add:"))).toEqual([ADD]);
      expect(sorted(r.bus)).toEqual(keys);
      expect(sorted(r.hooks)).toEqual(keys);
      expect(sorted(r.stream)).toEqual(keys);
      const before = r.stream.get(ADD)!;
      expect(r.bus.get(ADD)!.payload).toStrictEqual(before);
      expect(r.hooks.get(ADD), ADD).toStrictEqual(r.bus.get(ADD));
      // 别的事件没有换过：四条路径逐字段相同。
      for (const k of keys.filter((k) => k !== ADD)) {
        const o = r.detail.get(k)!;
        expect(r.stream.get(k), k).toStrictEqual(o);
        expect(r.bus.get(k)!.payload, k).toStrictEqual(o);
        expect(r.hooks.get(k), k).toStrictEqual(r.bus.get(k));
      }

      const after = r.detail.get(ADD)!;
      expect(before).toMatchObject({
        orderId: 2,
        tier: 25_000,
        knownBefore: 20_000,
        chain: { usd: 30_000, orders: 2, fills: 2 },
        order: { usd: 10_000, role: "add" },
      });
      expect(after).toMatchObject({
        orderId: 3,
        tier: 50_000,
        knownBefore: 20_000,
        chain: { usd: 90_000, orders: 3, fills: 3 },
        order: { usd: 60_000, role: "add" },
      });
      expect(after.at).toBeGreaterThan(before.at);
      // 换掉的只有这几项；此前已知（knownBefore）沿用第一次的，规则版本读记在的那张合单（这里两张
      // 一样，所以没变）。
      const changed = (Object.keys(after) as (keyof OrderObject)[]).filter(
        (f) => JSON.stringify(after[f]) !== JSON.stringify(before[f]),
      );
      expect(changed.sort()).toEqual([
        "at",
        "chain",
        "order",
        "orderId",
        "tier",
      ]);
      expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
      // 实时流没有补发换之后的那份（bus[]、Webhook 有第二行的话 run() 里就报了）。
      expect(
        orderFrames(r.ordFrames).filter(
          (f) => orderEventKey(f.data as OrderObject) === ADD,
        ),
      ).toHaveLength(1);
    });
  });
});
