import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 钱包页的「持仓日历」(下一轮脑暴 W2):真库(临时文件)+ 假上游。读法的口径在
// lib/positionSnapshot.test.ts;这里锁路由自己的事:地址和日子校验、不带 fetch 不碰上游、带了就排队
// 读到存表、和前一天比。钱包和市场都是假的。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "wallet-snapshot-route-"));
const upstream = vi.fn(async (input: string | URL | Request) => {
  const url = new URL(String(input));
  const date = url.searchParams.get("date");
  return new Response(
    JSON.stringify({
      data: [
        {
          condition_id: "0xC1",
          asset: "111",
          outcome: "Yes",
          title: "Fake market",
          event_slug: "fake-event",
          size: date === "2026-12-09" ? 100 : 300,
          avg_price: 0.4,
          cost_basis: 40,
          price: 0.5,
          price_source: "mark",
          value: date === "2026-12-09" ? 50 : 150,
        },
      ],
      pagination: {
        limit: 1000,
        offset: 0,
        has_more: false,
        next_cursor: null,
      },
      summary: {
        date,
        cut: "x",
        positions: 1,
        value: 150,
        cost_basis: 120,
        value_by_source: { settlement: 0, mark: 150, basis: 0 },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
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
  upstream.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-11T12:00:00Z"));
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../../lib/db"));
});

const WALLET = "0x" + "cd".repeat(20);
const call = async (query = "", address = WALLET) => {
  const res = await GET(
    new Request(`http://localhost/api/wallet/${address}/snapshot${query}`),
    { params: Promise.resolve({ address }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const waitFor = async (pred: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await pred()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("timed out");
};

describe("GET /api/wallet/[address]/snapshot", () => {
  it("坏地址、坏日子答 400", async () => {
    expect((await call("", "0x1")).res.status).toBe(400);
    for (const d of ["2026-12-11", "2025-12-30", "2026-13-01", "x"]) {
      const { res, body } = await call(`?date=${d}`);
      expect(res.status).toBe(400);
      expect(body.error).toContain("2025-12-31");
    }
  });

  it("不带 date:只读本地,回能问的范围;不碰上游", async () => {
    openDb(process.env.DASH_DB as string).close();
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      firstDay: "2025-12-31",
      lastDay: "2026-12-10",
      days: [],
      date: null,
      day: null,
      dayState: null,
      queueLength: 0,
      busy: false,
      rules: { keepRows: 500, maxRows: 3000 },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("带 date 不带 fetch:本地没有就说没排,不去问", async () => {
    const { body } = await call("?date=2026-12-10");
    expect(body.day).toBeNull();
    expect(body.dayState).toEqual({ state: "idle" });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("fetch=1:排队去读,读到存表;再问直接给,和前一天比", async () => {
    const first = await call("?date=2026-12-10&fetch=1");
    expect(["queued", "running"]).toContain(first.body.dayState.state);
    await waitFor(
      async () => (await call("?date=2026-12-10")).body.day != null,
    );
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(String(upstream.mock.calls[0][0])).toContain(
      `/v2/positions/snapshot?user=${WALLET}&date=2026-12-10&limit=1000`,
    );
    const { body } = await call("?date=2026-12-10");
    expect(body.day.summary.value).toBe(150);
    expect(body.day.rows).toHaveLength(1);
    expect(body.days.map((d: { date: string }) => d.date)).toEqual([
      "2026-12-10",
    ]);

    // 和前一天比:前一天没有,排队去读(本地已有的那天不再问)。两次上游请求之间至少隔 30 秒:钟拨过去。
    vi.setSystemTime(Date.now() + 31_000);
    await call("?date=2026-12-10&compare=1&fetch=1");
    await waitFor(
      async () => (await call("?date=2026-12-10&compare=1")).body.prev != null,
    );
    expect(upstream).toHaveBeenCalledTimes(2);
    const cmp = await call("?date=2026-12-10&compare=1");
    expect(cmp.body.prevDate).toBe("2026-12-09");
    expect(cmp.body.changes).toEqual([
      expect.objectContaining({
        kind: "added",
        sizeBefore: 100,
        sizeAfter: 300,
      }),
    ]);
    expect(cmp.body.changesPartial).toBe(false);
  });
});
