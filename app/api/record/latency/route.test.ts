import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// /record 的提醒延迟：真库（临时文件），零上游，公开。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "record-latency-"));
process.env.DASH_DB = join(dir, "test.sqlite");
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("提醒延迟接口不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { recordLatency } = await import("../../../../lib/alertLatency");

describe("/api/record/latency", () => {
  it("公开，三类加延迟档四行，不带按出口拆开的读数，缓存 60 秒", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB!);
    recordLatency(db, {
      alertKey: "a",
      kind: "smart",
      outlet: "telegram",
      tradeTs: now - 30,
      seenAt: now - 25,
      sentAt: now - 20,
    });
    db.close();
    const res = await GET(new Request("http://x/api/record/latency"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    const j = await res.json();
    expect(j.lines.map((l: { key: string }) => l.key)).toEqual([
      "large",
      "smart",
      "order",
      "delayed",
    ]);
    expect(j.lines[1]).toMatchObject({
      n: 1,
      totalP50: 10,
      readP50: 5,
      sendP50: 5,
    });
    expect(j.lines[0].n).toBe(0);
    expect(j.byOutlet).toBeUndefined();
  });
});
