import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// 站内筹码条的结算风险分(T12):开关关着时响应里连字段都没有,打开以后才带上。只 mock gamma 元数据。
const up = vi.hoisted(() => ({ meta: vi.fn() }));
vi.mock("../../../../../lib/gamma", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/gamma")>();
  return { ...actual, getMarketMeta: up.meta };
});

import { openDb } from "../../../../../lib/db";
import { setSettleRiskPublic } from "../../../../../lib/settleRisk";
import { GET } from "./route";

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "pretrade-site-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});
let n = 0;
beforeEach(() => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  process.env.PUBLIC_READONLY = "false";
  up.meta.mockReset();
});

const CID = `0x${"3".repeat(64)}`;
const NOW = Math.floor(Date.now() / 1000);

function seed(publicOn: boolean) {
  const db = openDb(process.env.DASH_DB as string);
  db.prepare(
    `INSERT INTO settle_risk (condition_id, version, tier, score, f_clarify, f_dispute, f_category,
       f_time, f_exit, reasons, computed_at) VALUES (?, 1, 'high', 4, 2, 0, 0, 2, 0, ?, ?)`,
  ).run(
    CID,
    JSON.stringify([
      { factor: "clarify", points: 2, text: "规则被澄清过 2 次" },
      { factor: "time", points: 2, text: "24 小时内结束" },
    ]),
    NOW - 600,
  );
  if (publicOn) setSettleRiskPublic(db, true);
  db.close();
  up.meta.mockResolvedValue({
    [CID]: {
      conditionId: CID,
      outcomes: ["Yes", "No"],
      clobTokenIds: ["111", "222"],
      closed: false,
    },
  });
}

async function call() {
  const req = new Request(`http://localhost/api/market/${CID}/pretrade`);
  const res = await GET(req, { params: Promise.resolve({ conditionId: CID }) });
  return { res, body: (await res.json()) as Record<string, unknown> };
}

describe("GET /api/market/[conditionId]/pretrade · 结算风险分", () => {
  it("开关关着:响应里没有 settleRisk", async () => {
    seed(false);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect("settleRisk" in body).toBe(false);
    expect(JSON.stringify(body)).not.toContain("clarify");
  });

  it("开关开着:带档位和得分的因素", async () => {
    seed(true);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body.settleRisk).toEqual({
      tier: "high",
      score: 4,
      factors: [
        { factor: "clarify", points: 2 },
        { factor: "time", points: 2 },
      ],
      computedAt: NOW - 600,
    });
  });
});
