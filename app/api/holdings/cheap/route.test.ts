import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 低价埋伏的路由(/holdings 的「低价埋伏」视图,下一轮脑暴 W6):真库(临时文件)+ 真读取层,
// 零上游。读取层的口径在 lib/cheapPositions.test.ts;这里只锁路由自己的事:参数、形状、缓存头。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "cheap-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

// 2026-12-11 12:00 UTC。
const T = Date.UTC(2026, 11, 11, 12, 0, 0);
const NOW = T / 1000;

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../lib/db"));
});
afterEach(() => {
  vi.useRealTimers();
});

const call = async (query = "") => {
  const res = await GET(
    new Request(`http://localhost/api/holdings/cheap${query}`),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const W = (k: number) => `0xab${k.toString(16).padStart(38, "0")}`;
const CID = (k: number) => `0x${k.toString(16).padStart(64, "0")}`;

/** 钱包 w 在市场 m 的 Yes 一边押了 cost(均价 2¢)。 */
function seed(rows: { w: number; m: number; cost: number }[]) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ins = db.prepare(
      `INSERT INTO smart_cheap_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, event_title, group_item_title, size, cost_usd, cur_price, value_usd, fetched_at)
       VALUES (?, ?, 0, 'Yes', ?, ?, 'ev', 'Who wins?', ?, ?, ?, 0.03, ?, ?)`,
    );
    for (const r of rows) {
      ins.run(
        W(r.w),
        CID(r.m),
        `Will ${r.m} win?`,
        `m-${r.m}`,
        `Option ${r.m}`,
        r.cost / 0.02,
        r.cost,
        (r.cost / 0.02) * 0.03,
        NOW - 600,
      );
    }
  } finally {
    db.close();
  }
}

describe("GET /api/holdings/cheap", () => {
  it("不带 min 是最低一档 $500;按成本从大到小;带事件名和档名;缓存一分钟", async () => {
    seed([
      { w: 1, m: 1, cost: 800 },
      { w: 2, m: 2, cost: 5_000 },
    ]);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body.minUsd).toBe(500);
    expect(body.total).toBe(2);
    expect(body.snapshotAt).toBe(NOW - 600);
    expect(
      body.positions.map((p: { m: number }) => body.markets[p.m].conditionId),
    ).toEqual([CID(2), CID(1)]);
    expect(body.markets[0]).toMatchObject({
      eventTitle: "Who wins?",
      groupItemTitle: "Option 2",
    });
  });

  it("min 只认那几档", async () => {
    seed([
      { w: 1, m: 1, cost: 800 },
      { w: 2, m: 2, cost: 5_000 },
    ]);
    expect((await call("?min=2000")).body.total).toBe(1);
    const bad = await call("?min=1000");
    expect(bad.res.status).toBe(400);
    expect(bad.body.error).toBe("bad min");
  });

  it("空库:还没取过", async () => {
    const { body } = await call();
    expect(body).toMatchObject({
      snapshotAt: null,
      run: null,
      total: 0,
      positions: [],
    });
  });
});
