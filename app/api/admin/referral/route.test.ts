import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 推荐链接接口：真库（临时文件），零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "referral-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("推荐链接接口不该调上游");
  }),
);
afterAll(async () => {
  vi.unstubAllGlobals();
  (await import("../../../../lib/referral")).resetReferralForTests();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST } = await import("./route");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/referral";
const post = (body: unknown, headers: Record<string, string> = ADMIN) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/referral", () => {
  it("没有令牌 401；空库不带参数", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect((await post({ kind: "prediction", link: null }, {})).status).toBe(
      401,
    );
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.prediction).toEqual([]);
    expect(j.examples.market).toBe(
      "https://polymarket.com/event/example-event",
    );
  });

  it("贴链接只取参数；坏链接 400 并说原因；null 清掉", async () => {
    const bad = await post({
      kind: "prediction",
      link: "https://polymarket.com/?r=<script>alert(1)</script>",
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/尖括号/);
    expect(
      (await post({ kind: "prediction", link: "https://evil.com/?ref=a" }))
        .status,
    ).toBe(400);
    expect((await post({ kind: "nope", link: null })).status).toBe(400);

    const ok = await post({
      kind: "prediction",
      link: "https://polymarket.com/event/x?ref=abc&bad=a%20b",
    });
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j.prediction).toEqual([["ref", "abc"]]);
    expect(j.dropped).toEqual(["bad"]);
    expect(j.examples.market).toBe(
      "https://polymarket.com/event/example-event?ref=abc",
    );
    expect(j.examples.perps).toBe("https://polymarket.com/perps");

    const cleared = await (
      await post({ kind: "prediction", link: null })
    ).json();
    expect(cleared.prediction).toEqual([]);
    expect(cleared.examples.market).toBe(
      "https://polymarket.com/event/example-event",
    );
  });
});
