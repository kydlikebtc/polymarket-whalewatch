import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单的对手盘(拆单聚合 S28,P26):真库(临时文件)+ 真读法 + 假上游。读法的口径在
// lib/orders/counterparty.test.ts;这里锁路由自己的事:编号校验、404、读过的再点不调上游、上游每分钟
// 预算用完答 429、上游失败答 502 且不落库。全站预算在模块里,所以每个用例重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "order-counterparty-route-"));
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../../lib/db"));
});

const T0 = 1_796_000_000;
const CID = `0x${"a".repeat(64)}`;
const ME = `0x${"1".repeat(40)}`;
const MAKER = `0x${"2".repeat(40)}`;

const row = (over: Record<string, unknown>) => ({
  proxy_wallet: ME,
  side: "BUY",
  token_id: "111",
  condition_id: CID,
  size: 1_000,
  price: 0.5,
  timestamp: T0,
  title: "Will it rain?",
  slug: "rain",
  event_slug: "rain",
  outcome: "Yes",
  outcome_index: 0,
  transaction_hash: "0xt1",
  ...over,
});
const page = (data: unknown[], next: string | null) =>
  new Response(
    JSON.stringify({
      data,
      pagination: { next_cursor: next, has_more: next != null },
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );

function seedOrders(count: number): number[] {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ids: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = Number(
        db
          .prepare(
            `INSERT INTO orders (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome, outcome_index,
               title, first_ts, last_ts, fills, usd, shares, vwap, fired_at, mode, rule_version, state)
             VALUES (?, NULL, 0, 'root', ?, '111', 'BUY', ?, 'Yes', 0, 'Will it rain?', ?, ?, 1, 500, 1000, 0.5, ?, 'shadow', 1, 'closed')`,
          )
          .run(`k${i}`, ME, CID, T0, T0, T0).lastInsertRowid,
      );
      db.prepare(
        "INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, taker) VALUES (?, ?, ?, ?, 500, 1000, 0.5, '0xt1', 1)",
      ).run(`f${i}`, id, id, T0);
      ids.push(id);
    }
    return ids;
  } finally {
    db.close();
  }
}

const call = async (id: string) => {
  const res = await GET(
    new Request(`http://localhost/api/orders/${id}/counterparty`),
    {
      params: Promise.resolve({ id }),
    },
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

describe("GET /api/orders/{id}/counterparty", () => {
  it("编号不对 400,没有这张合单 404,都不调上游", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    expect((await call("abc")).res.status).toBe(400);
    expect((await call("0")).res.status).toBe(400);
    expect((await call("42")).res.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("读一次、落库;再点读库不调上游", async () => {
    const [id] = seedOrders(1);
    const upstream = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe("/v2/trades");
      expect(url.searchParams.get("condition")).toBe(CID);
      expect(url.searchParams.get("taker_only")).toBe("false");
      return page(
        [
          row({}),
          row({ proxy_wallet: MAKER, side: "SELL" }),
          row({ timestamp: T0 - 10, transaction_hash: "0xold" }),
        ],
        null,
      );
    });
    vi.stubGlobal("fetch", upstream);
    const first = await call(String(id));
    expect(first.res.status).toBe(200);
    expect(first.res.headers.get("cache-control")).toBe("no-store");
    expect(first.body).toMatchObject({
      orderId: id,
      state: "ok",
      wallets: 1,
      totalUsd: 500,
      concentration: 1,
    });
    expect(first.body.top[0]).toMatchObject({
      wallet: MAKER,
      share: 1,
      smartLabel: null,
      marketMaker: false,
    });
    expect(upstream).toHaveBeenCalledTimes(1);
    const again = await call(String(id));
    expect(again.body).toEqual(first.body);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("上游每分钟 30 次:每次读预留 6 页,第 6 张答 429,页面写稍后再试", async () => {
    const ids = seedOrders(6);
    let c = 0;
    // 每页都比首笔新、后面还有:每次读都翻满 6 页、翻不到。
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        page(
          [row({ timestamp: T0 + 600, transaction_hash: `0xn${c}` })],
          `c${++c}`,
        ),
      ),
    );
    for (const id of ids.slice(0, 5)) {
      const r = await call(String(id));
      expect(r.res.status).toBe(200);
      expect(r.body.state).toBe("out_of_reach");
    }
    const last = await call(String(ids[5]));
    expect(last.res.status).toBe(429);
    expect(last.body).toEqual({ error: "rate_limited" });
    expect(last.res.headers.get("retry-after")).toBe("60");
  });

  it("上游失败答 502,不落库;下次点开再读", async () => {
    const [id] = seedOrders(1);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 400 })),
    );
    expect((await call(String(id))).res.status).toBe(502);
    const db = openDb(process.env.DASH_DB as string);
    try {
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM order_counterparty_reads").get(),
      ).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });
});
