import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, describe, expect, it } from "vitest";

// 拆单页「引擎推过的过档」的路由:真库(临时文件),零上游,只读 accum_alerts。

const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "accum-pushes-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { runAccumCycle, ACCUM_TIERS } =
  await import("../../../../lib/accumAlerts");

describe("GET /api/accumulation/pushes", () => {
  it("空库:200,没有记录,口径照给", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ days: 7, total: 0, pushes: [] });
    expect(body.rules.tiers).toEqual([...ACCUM_TIERS]);
    expect(body.error).toBeUndefined();
  });

  it("引擎记下的行原样给出,最新在前", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB!);
    const trades = Array.from({ length: 4 }, (_, i) => ({
      proxyWallet: "0xab00000000000000000000000000000000000009",
      side: "BUY" as const,
      asset: "tok",
      conditionId: `0x${"c".repeat(64)}`,
      size: 7_000 / 0.4,
      price: 0.4,
      timestamp: now - 3600 + i,
      title: "Will it rain?",
      slug: "rain",
      eventSlug: "weather",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: `0x${(i + 1).toString(16).padStart(64, "0")}`,
    }));
    await runAccumCycle({ db, trades, nowSec: now - 60 });
    db.close();
    const body = await (await GET()).json();
    expect(body.total).toBe(1);
    expect(body.byTier["25000"]).toBe(1);
    expect(body.pushes[0]).toMatchObject({
      wallet: "0xab00000000000000000000000000000000000009",
      tierUsd: 25_000,
      buyCount: 4,
      title: "Will it rain?",
    });
  });
});
