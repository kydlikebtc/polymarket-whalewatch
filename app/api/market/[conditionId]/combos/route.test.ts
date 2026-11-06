import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../../../../../lib/db";
import { GET } from "./route";

// 市场卡 08 段的站内路由:真库(临时文件)、零上游,原样给 lib/marketCombos 的结果。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-combos-route-"));
const CID = `0x${"9f".repeat(32)}`;

beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
  const db = openDb(process.env.DASH_DB);
  try {
    db.prepare(
      "INSERT INTO combos (combo_id, legs_total, yes_position_id, status, legs_resolved, fetched_at) VALUES ('0x03a', 2, '11', 'open', 0, 1000)",
    ).run();
    db.prepare(
      "INSERT INTO combo_legs (combo_id, leg_index, condition_id, outcome, question, slug, status) VALUES ('0x03a', 0, ?, 'Yes', '这个市场', 'this-market', 'OPEN')",
    ).run(CID);
    db.prepare(
      "INSERT INTO combo_legs (combo_id, leg_index, condition_id, outcome, question, slug, status) VALUES ('0x03a', 1, NULL, 'No', '另一条腿', 'other', 'OPEN')",
    ).run();
    // 只有持仓接口给的腿:没有 condition id,按 slug 认
    db.prepare(
      "INSERT INTO combos (combo_id, legs_total, yes_position_id, status, legs_resolved, fetched_at) VALUES ('0x03b', 1, '21', 'open', 0, 1000)",
    ).run();
    db.prepare(
      "INSERT INTO combo_legs (combo_id, leg_index, condition_id, outcome, question, slug, status) VALUES ('0x03b', 0, NULL, 'No', '这个市场', 'this-market', 'OPEN')",
    ).run();
    const fill = db.prepare(
      "INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts) VALUES (?, ?, ?, ?, ?, 'BUY', ?, 0.25, ?, ?)",
    );
    fill.run("k1", "t1", `0x${"1".repeat(40)}`, "0x03a", "11", 8000, 2000, 100);
    fill.run("k2", "t2", `0x${"2".repeat(40)}`, "0x03b", "21", 4000, 1000, 200);
  } finally {
    db.close();
  }
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

async function call(conditionId: string, qs = "") {
  const res = await GET(
    new Request(`http://localhost/api/market/${conditionId}/combos${qs}`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market/[conditionId]/combos", () => {
  it("坏 id、坏 slug 400", async () => {
    expect((await call("0x12")).res.status).toBe(400);
    const bad = await call(CID, "?slug=a%20b");
    expect(bad.res.status).toBe(400);
    expect(bad.body.error).toBe("bad slug");
  });

  it("按 condition id 认腿,可缓存 1 分钟", async () => {
    const { res, body } = await call(CID.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toMatchObject({ conditionId: CID, combos: 1, usd: 2000 });
    expect(body.rows[0]).toMatchObject({
      comboId: "0x03a",
      outcome: "Yes",
      otherLegs: [{ question: "另一条腿", outcome: "No" }],
    });
  });

  it("带上 slug:没有真市场 id 的腿也认", async () => {
    const { body } = await call(CID, "?slug=This-Market");
    expect(body.combos).toBe(2);
    expect(body.byOutcome).toEqual([
      { outcome: "Yes", combos: 1, usd: 2000, wallets: 1 },
      { outcome: "No", combos: 1, usd: 1000, wallets: 1 },
    ]);
  });
});
