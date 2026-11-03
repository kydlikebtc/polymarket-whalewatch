import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { ResolutionState } from "../../../../lib/resolutions";

// 结算雷达路由。真库(临时文件)+ 真组装;只 mock 打上游的 getResolutions。
const up = vi.hoisted(() => ({ getResolutions: vi.fn() }));
vi.mock("../../../../lib/resolutions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../lib/resolutions")>();
  return { ...actual, getResolutions: up.getResolutions };
});

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "record-radar-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { recordStrategySignal } =
  await import("../../../../lib/strategySignals");

const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const NOW = Math.floor(Date.now() / 1000);

{
  const db = openDb(process.env.DASH_DB as string);
  const sid = (
    db
      .prepare("SELECT id FROM follow_strategies WHERE name = ?")
      .get("巨鲸") as {
      id: number;
    }
  ).id;
  const seed = (c: string, o: { delivered: boolean; settled?: boolean }) => {
    const id = recordStrategySignal(db, {
      strategyId: sid,
      positionId: null,
      conditionId: c,
      outcome: "No",
      outcomeIndex: 1,
      asset: "tok",
      title: `T-${c.slice(-2)}`,
      slug: "s",
      eventSlug: "e",
      formationTs: NOW - 4000,
      referencePrice: 0.4,
      walletCount: 1,
      totalNetUsd: 60_000,
      entryPrice: 0.41,
      sizeUsd: 500,
      emittedAt: NOW - 3600,
    });
    if (id == null) throw new Error("seed 冲突");
    if (o.delivered) {
      db.prepare(
        "INSERT INTO signal_deliveries (signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', 'tg_paid', ?, 'sent')",
      ).run(id, NOW - 3590);
    }
    if (o.settled) {
      db.prepare(
        "UPDATE strategy_signals SET settled = 1, settled_ts = ?, exit_price = 1, won = 1, realized_pnl = 10 WHERE id = ?",
      ).run(NOW - 60, id);
    }
  };
  seed(cid(1), { delivered: true });
  seed(cid(2), { delivered: true });
  seed(cid(3), { delivered: false }); // 没发布:不查
  seed(cid(4), { delivered: true, settled: true }); // 已结算:不查
  db.close();
}

const proposed = (c: string): ResolutionState => ({
  conditionId: c,
  status: "proposed",
  phase: "proposed",
  verdict: { kind: "outcome", index: 1 },
  contested: false,
  extendedReview: false,
  expectedAt: NOW + 3600,
  updatedAt: NOW - 60,
  resolvedAt: null,
  wasArbitrated: null,
});

const call = async () => {
  const res = await GET(new Request("http://localhost/api/record/radar"));
  return { res, body: (await res.json()) as Record<string, any> };
};

describe("GET /api/record/radar", () => {
  it("上游整批抛错 → 500 封套(形状与成功一致的两个列表),不缓存失败", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    up.getResolutions.mockRejectedValueOnce(new Error("boom"));
    const { res, body } = await call();
    expect(res.status).toBe(500);
    expect(body).toEqual({ upcoming: [], contested: [], error: "boom" });
  });

  it("只查已发布、未结算信号所在的市场;组装两个列表;两分钟内同一份", async () => {
    up.getResolutions.mockImplementation(async (ids: string[]) => ({
      states: new Map<string, ResolutionState | null>([
        [cid(1), proposed(cid(1))],
        [
          cid(2),
          {
            ...proposed(cid(2)),
            status: "challenged",
            phase: "challenged",
            contested: true,
            expectedAt: null,
          },
        ],
      ]),
      failed: ids.filter((c) => c !== cid(1) && c !== cid(2)),
    }));
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(up.getResolutions).toHaveBeenLastCalledWith([cid(1), cid(2)]);
    expect(body.pendingMarkets).toBe(2);
    expect(body.checkedMarkets).toBe(2);
    expect(
      body.upcoming.map((r: any) => [r.conditionId, r.verdictLabel]),
    ).toEqual([[cid(1), "No"]]);
    expect(body.upcoming[0].alignment).toBe("with");
    expect(body.contested.map((r: any) => r.conditionId)).toEqual([cid(2)]);
    expect(body.counts).toMatchObject({
      proposed: 1,
      challenged: 1,
      failed: 0,
    });

    const calls = up.getResolutions.mock.calls.length;
    const again = await call();
    expect(again.res.status).toBe(200);
    expect(up.getResolutions.mock.calls.length).toBe(calls);
  });
});
