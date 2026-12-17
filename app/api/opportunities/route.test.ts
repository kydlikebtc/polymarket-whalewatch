import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 机会榜接口(T13):空库上四个空表,零上游,304 认 ETag。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "opportunities-route-"));
process.env.DASH_DB = join(dir, "t.sqlite");
const upstream = vi.fn(() => {
  throw new Error("机会榜不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");

describe("GET /api/opportunities", () => {
  it("空库:四个空表;同一份内容第二次带 ETag 答 304", async () => {
    const res = await GET(new Request("http://x/api/opportunities"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      asOf: null,
      smartBuying: [],
      smartVsOutside: [],
      tailYield: [],
      follow: [],
      riskPublic: false,
    });
    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();
    const again = await GET(
      new Request("http://x/api/opportunities", {
        headers: { "if-none-match": etag! },
      }),
    );
    expect(again.status).toBe(304);
    expect(upstream).not.toHaveBeenCalled();
  });
});
