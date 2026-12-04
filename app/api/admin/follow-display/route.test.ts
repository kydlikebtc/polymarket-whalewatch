import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 公开页露出清单(拆单聚合 P23):影子档不在清单里 —— 公开页不管白名单怎么配都不列它,列出来
// 让运营勾选,勾了也露不出来。清单的其余 25 行和改动前一样。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "admin-follow-display-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  const restore = (k: string, v: string | undefined) => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  restore("DASH_DB", saved.dashDb);
  restore("PUBLIC_READONLY", saved.publicReadonly);
  restore("ADMIN_TOKEN", saved.adminToken);
});

const { GET, POST } = await import("./route");

const URL_ = "http://x/api/admin/follow-display";
const ADMIN = {
  "x-admin-token": "test-admin-secret",
  "content-type": "application/json",
};

describe("/api/admin/follow-display 档位清单 × 影子档", () => {
  it("GET 和 POST 回读的清单都没有影子档,其余 25 档照列", async () => {
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      strategies: { name: string; code: string | null; visible: boolean }[];
    };
    expect(body.strategies).toHaveLength(25);
    expect(body.strategies.map((s) => s.name)).not.toContain(
      "巨鲸（合单影子）",
    );
    expect(body.strategies.map((s) => s.code)).not.toContain(
      "whale_follow_order_shadow",
    );
    expect(body.strategies.every((s) => s.visible)).toBe(true);

    // 白名单里硬塞影子档的码:照存(归一化规则不变),清单里照样没有它。
    const saved = await POST(
      new Request(URL_, {
        method: "POST",
        headers: ADMIN,
        body: JSON.stringify({
          cards: true,
          curve: true,
          matrix: true,
          positions: true,
          showParams: false,
          visibleCodes: ["whale_follow_order_shadow", "whale_follow"],
        }),
      }),
    );
    expect(saved.status).toBe(200);
    const after = (await saved.json()) as {
      strategies: { code: string | null; visible: boolean }[];
    };
    expect(after.strategies).toHaveLength(25);
    expect(
      after.strategies.filter((s) => s.visible).map((s) => s.code),
    ).toEqual(["whale_follow"]);
  });
});
