import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合作方管理接口(T25):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "partners-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("合作方接口不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST, DELETE } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { issueApiKey } = await import("../../../../lib/apiKeys");
const { ensureDevUser } = await import("../../../../lib/users");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/partners";
const post = (body: unknown, headers: Record<string, string> = ADMIN) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

function key(label: string): number {
  const db = openDb(process.env.DASH_DB!);
  try {
    return issueApiKey(db, {
      label,
      tier: "realtime",
      ownerUserId: ensureDevUser(db, label, 1000).id,
    }).id;
  } finally {
    db.close();
  }
}

describe("/api/admin/partners", () => {
  it("没有令牌 401", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect((await post({ keyId: 1, name: "A", link: null }, {})).status).toBe(
      401,
    );
    expect(
      (await DELETE(new Request(`${URL_}?id=1`, { method: "DELETE" }))).status,
    ).toBe(401);
  });

  it("新建、列出(带示例链接和小组件地址)、改、删;坏链接 400、key 不在 404、一把 key 两个 409", async () => {
    const k = key("bot-a");
    const k2 = key("term-b");
    const created = await post({
      keyId: k,
      name: "Bot A",
      link: "https://polymarket.com/?via=bot-a",
      note: "builder code",
    });
    expect(created.status).toBe(200);
    const j = await created.json();
    const id = j.saved as number;
    expect(j.partners).toEqual([
      expect.objectContaining({
        id,
        keyId: k,
        keyLabel: "bot-a",
        name: "Bot A",
        params: [["via", "bot-a"]],
        example: "https://polymarket.com/event/example-event?via=bot-a",
        widget: `/embed/smart-money/{conditionId}?partner=${id}`,
      }),
    ]);
    expect(j.keys.map((x: { id: number }) => x.id)).toEqual(
      expect.arrayContaining([k, k2]),
    );

    expect(
      (await post({ keyId: k2, name: "B", link: "javascript:alert(1)" }))
        .status,
    ).toBe(400);
    expect((await post({ keyId: 9999, name: "B", link: null })).status).toBe(
      404,
    );
    expect((await post({ keyId: k, name: "B", link: null })).status).toBe(409);

    const edited = await post({ id, keyId: k, name: "Bot A v2", link: null });
    expect((await edited.json()).partners[0]).toMatchObject({
      name: "Bot A v2",
      params: [],
      example: "https://polymarket.com/event/example-event",
    });

    expect(
      (
        await DELETE(
          new Request(`${URL_}?id=${id}`, { method: "DELETE", headers: ADMIN }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await DELETE(
          new Request(`${URL_}?id=${id}`, { method: "DELETE", headers: ADMIN }),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await DELETE(
          new Request(`${URL_}?id=x`, { method: "DELETE", headers: ADMIN }),
        )
      ).status,
    ).toBe(400);
  });
});
