import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb, type DB } from "./db";
import {
  LEAD_CHECK_DAYS,
  logWinnerLeads,
  readLeadsSummary,
  stampWinnerLeads,
  type LeadRow,
} from "./winnerLeads";

const DAY = 86_400;
const NOW = 1_800_000_000;
const A = "0xbb00000000000000000000000000000000000001";
const B = "0xbb00000000000000000000000000000000000002";
const C = "0xbb00000000000000000000000000000000000003";
const D = "0xbb00000000000000000000000000000000000004";

const lead = (wallet: string, over: Partial<LeadRow> = {}): LeadRow => ({
  wallet,
  status: "none",
  kind: "market",
  conditionId: `0x${"1".repeat(64)}`,
  title: "Who wins?",
  pnlUsd: 100_000,
  resolvedAt: NOW - 3600,
  ...over,
});

let dir: string;
let db: DB;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "winner-leads-"));
  db = openDb(join(dir, "t.sqlite"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const rowOf = (wallet: string) =>
  db.prepare("SELECT * FROM winner_leads WHERE wallet = ?").get(wallet) as
    | Record<string, unknown>
    | undefined;

describe("logWinnerLeads", () => {
  it("新钱包记一行;再看到只更新最近一次和最大一笔,第一次的时刻与状态不动", () => {
    expect(
      logWinnerLeads(
        db,
        [
          lead(A.toUpperCase().replace("0X", "0x")),
          lead(B, { status: "candidate" }),
        ],
        "overall",
        NOW,
      ),
    ).toBe(2);
    expect(rowOf(A)).toMatchObject({
      first_seen_at: NOW,
      first_status: "none",
      category: "overall",
      kind: "market",
      pnl_usd: 100_000,
      best_pnl_usd: 100_000,
      last_seen_at: NOW,
      pool_at: null,
    });
    expect(rowOf(B)).toMatchObject({ first_status: "candidate" });

    expect(
      logWinnerLeads(
        db,
        [
          lead(A, { status: "candidate", pnlUsd: 250_000 }),
          lead(A, { pnlUsd: 10_000 }),
        ],
        "esports",
        NOW + DAY,
      ),
    ).toBe(0);
    expect(rowOf(A)).toMatchObject({
      first_seen_at: NOW,
      first_status: "none",
      category: "overall",
      pnl_usd: 100_000,
      best_pnl_usd: 250_000,
      last_seen_at: NOW + DAY,
    });
    expect(logWinnerLeads(db, [], "overall", NOW)).toBe(0);
  });
});

describe("stampWinnerLeads", () => {
  it("进了池子的记下那一刻和来源,只记第一次;没进的不动", () => {
    logWinnerLeads(db, [lead(A), lead(B)], "overall", NOW);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist, source) VALUES (?, 50, 0, 'discovered:early_winner')",
    ).run(A.toUpperCase().replace("0X", "0x"));
    expect(stampWinnerLeads(db, NOW + 5 * DAY)).toBe(1);
    expect(rowOf(A)).toMatchObject({
      pool_at: NOW + 5 * DAY,
      pool_source: "discovered:early_winner",
    });
    expect(rowOf(B)).toMatchObject({ pool_at: null });
    expect(stampWinnerLeads(db, NOW + 6 * DAY)).toBe(0);
    expect(rowOf(A)).toMatchObject({ pool_at: NOW + 5 * DAY });
  });
});

describe("readLeadsSummary", () => {
  it("空表:全 0,since 为 null", () => {
    expect(readLeadsSummary(db, NOW)).toEqual({
      logged: 0,
      matured: 0,
      passed: 0,
      since: null,
      checkDays: LEAD_CHECK_DAYS,
    });
  });

  it("满 30 天的才看结果;30 天内进池才算过;后来查出是做市的不算", () => {
    const start = NOW - 40 * DAY;
    logWinnerLeads(db, [lead(A), lead(B), lead(C)], "overall", start);
    logWinnerLeads(db, [lead(D)], "overall", NOW - 5 * DAY);
    const stamp = db.prepare(
      "UPDATE winner_leads SET pool_at = ? WHERE wallet = ?",
    );
    stamp.run(start + 10 * DAY, A); // 30 天内进了池子
    stamp.run(start + 35 * DAY, B); // 进了,但过了 30 天
    stamp.run(NOW - DAY, D); // 进了,但还没满 30 天
    expect(readLeadsSummary(db, NOW)).toEqual({
      logged: 4,
      matured: 3,
      passed: 1,
      since: start,
      checkDays: LEAD_CHECK_DAYS,
    });
    // 正好满 30 天的那一刻算满;正好第 30 天进池算过。
    stamp.run(start + 30 * DAY, B);
    expect(readLeadsSummary(db, start + 30 * DAY)).toMatchObject({
      matured: 3,
      passed: 2,
    });

    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, 1500, ?)",
    ).run(C, NOW);
    expect(readLeadsSummary(db, NOW)).toMatchObject({
      logged: 3,
      matured: 2,
      passed: 2,
    });
  });
});
