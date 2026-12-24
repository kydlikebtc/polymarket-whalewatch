import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../../../lib/db";
import { POST } from "./route";

const dir = mkdtempSync(path.join(tmpdir(), "ww-visit-"));
const before = process.env.DASH_DB;
beforeAll(() => {
  process.env.DASH_DB = path.join(dir, "v.sqlite");
});
afterAll(() => {
  if (before == null) delete process.env.DASH_DB;
  else process.env.DASH_DB = before;
  rmSync(dir, { recursive: true, force: true });
});

const post = (body: string) =>
  POST(new Request("http://localhost/api/visit", { method: "POST", body }));

describe("POST /api/visit", () => {
  it("认识的页面加一次;坏的请求一律 204、什么都不记", async () => {
    expect((await post(JSON.stringify({ route: "/trades" }))).status).toBe(204);
    for (const bad of [
      "",
      "{",
      "null",
      JSON.stringify({ route: 3 }),
      JSON.stringify({ route: "/wallet/0xabc" }),
      JSON.stringify({ route: "/trades", pad: "x".repeat(300) }),
    ]) {
      expect((await post(bad)).status).toBe(204);
    }
    const db = openDb(process.env.DASH_DB!);
    try {
      expect(db.prepare("SELECT route, views FROM page_visits").all()).toEqual([
        { route: "/trades", views: 1 },
      ]);
    } finally {
      db.close();
    }
  });
});
