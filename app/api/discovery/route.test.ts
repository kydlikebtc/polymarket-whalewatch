import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../../../lib/db";

// 行和证据明细分成两个接口(下一轮优化 R12):同一次计算,行里不带证据,地址对得上。
const dir = mkdtempSync(path.join(tmpdir(), "ww-discovery-"));
const before = process.env.DASH_DB;

beforeAll(() => {
  process.env.DASH_DB = path.join(dir, "d.sqlite");
  const db = openDb(process.env.DASH_DB);
  const now = Math.floor(Date.now() / 1000);
  const add = db.prepare(
    "INSERT INTO wallet_candidates (address, channel, condition_id, evidence_ts, note) VALUES (?,?,?,?,?)",
  );
  for (let i = 0; i < 3; i++) {
    add.run("0xaaa", "copresence", `m${i}`, now - i * 60, `第 ${i} 条`);
  }
  db.close();
});

afterAll(() => {
  if (before == null) delete process.env.DASH_DB;
  else process.env.DASH_DB = before;
  rmSync(dir, { recursive: true, force: true });
});

describe("GET /api/discovery 和 /api/discovery/evidence", () => {
  it("行不带证据,证据按地址另取;没变时答 304", async () => {
    const rowsRoute = await import("./route");
    const evidenceRoute = await import("./evidence/route");
    const url = "http://localhost/api/discovery";
    const res = await rowsRoute.GET(new Request(url));
    const rows = (await res.json()) as {
      candidates: Record<string, unknown>[];
    };
    expect(rows.candidates.map((c) => c.address)).toEqual(["0xaaa"]);
    expect(rows.candidates[0]).not.toHaveProperty("evidence");

    const ev = await evidenceRoute.GET(new Request(`${url}/evidence`));
    const { evidence } = (await ev.json()) as {
      evidence: Record<string, { note: string }[]>;
    };
    expect(evidence["0xaaa"].map((e) => e.note)).toEqual([
      "第 0 条",
      "第 1 条",
      "第 2 条",
    ]);

    const again = await rowsRoute.GET(
      new Request(url, {
        headers: { "if-none-match": res.headers.get("etag") ?? "" },
      }),
    );
    expect(again.status).toBe(304);
  });
});
