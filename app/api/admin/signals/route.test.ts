import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 影子档(拆单聚合 P23,验收 3)的第一道闸:管理接口拒绝给影子档打开推送(答 400),关推送照常
// 放行;管理视图照列影子档,只有它这一行带 shadow 键。真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "admin-signals-"));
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
const { openDb } = await import("../../../../lib/db");
const { resetRateLimiter } = await import("../../../../lib/apiGuard");

const URL_ = "http://x/api/admin/signals";
const ADMIN = {
  "x-admin-token": "test-admin-secret",
  "content-type": "application/json",
};
const SHADOW = "巨鲸（合单影子）";
const NORMAL = "巨鲸";

const withDb = <T>(fn: (db: ReturnType<typeof openDb>) => T): T => {
  const db = openDb(process.env.DASH_DB!);
  try {
    return fn(db);
  } finally {
    db.close();
  }
};
const idOf = (name: string): number =>
  withDb(
    (db) =>
      (
        db
          .prepare("SELECT id FROM follow_strategies WHERE name = ?")
          .get(name) as { id: number }
      ).id,
  );
const pushOf = (id: number): number =>
  withDb(
    (db) =>
      (
        db
          .prepare("SELECT push_enabled FROM follow_strategies WHERE id = ?")
          .get(id) as { push_enabled: number }
      ).push_enabled,
  );
const toggle = (strategyId: number, pushEnabled: boolean) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: ADMIN,
      body: JSON.stringify({ strategyId, pushEnabled }),
    }),
  );

beforeEach(() => resetRateLimiter());

describe("/api/admin/signals 推送开关 × 影子档", () => {
  it("给影子档打开推送答 400,开关不动", async () => {
    const id = idOf(SHADOW);
    const res = await toggle(id, true);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "影子档只做纸面记录,不能打开推送",
    });
    expect(pushOf(id)).toBe(0);
  });

  it("关推送放行:手工改成 1 的库能从这里改回去", async () => {
    const id = idOf(SHADOW);
    withDb((db) =>
      db
        .prepare("UPDATE follow_strategies SET push_enabled = 1 WHERE id = ?")
        .run(id),
    );
    const res = await toggle(id, false);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ strategyId: id, pushEnabled: false });
    expect(pushOf(id)).toBe(0);
  });

  it("普通档照旧:打开、关上都放行", async () => {
    const id = idOf(NORMAL);
    expect((await toggle(id, true)).status).toBe(200);
    expect(pushOf(id)).toBe(1);
    expect((await toggle(id, false)).status).toBe(200);
    expect(pushOf(id)).toBe(0);
  });

  it("管理视图照列影子档,只有它这一行带 shadow: true", async () => {
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      strategies: { id: number; name: string; shadow?: boolean }[];
    };
    expect(body.strategies).toHaveLength(27);
    expect(
      body.strategies
        .filter((s) => "shadow" in s)
        .map((s) => [s.name, s.shadow]),
    ).toEqual([[SHADOW, true]]);
  });
});
