import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { setEntityPublic } from "./sameEntity";
import {
  parseWalletIntelBody,
  readWalletIntel,
  WALLET_INTEL_MAX,
  type WalletIntelKnown,
} from "./walletIntel";

// T24(Y31)钱包情报的读层:只读本地库;没见过的地址 known: false;「疑似同一人」跟开关走,
// 关着时字段整个不出现。

vi.mock("./sameEntity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sameEntity")>();
  return {
    ...actual,
    readEntityClusters: () => ({
      clusters: [
        {
          wallets: [A, D],
          evidence: [],
          strong: true,
          totals: {},
        },
      ],
      fundingRead: 0,
      fundingFound: 0,
      fundingOld: 0,
      hubs: [],
      oversized: [],
    }),
  };
});

const A = `0x${"a".repeat(40)}`;
const B = `0x${"b".repeat(40)}`;
const C = `0x${"c".repeat(40)}`;
const D = `0x${"d".repeat(40)}`;
const NOW = 2_000_000_000;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function seed() {
  db.prepare(
    `INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, markets_traded, fetched_at,
                               economic_pnl, pnl_7d, pnl_30d)
     VALUES (?, 0.6, 1000, 0.2, 40, 50, ?, 1100, 10, NULL)`,
  ).run(A, NOW - 60);
  // 池子的地址历史上有大小写混写:按小写比。
  db.prepare(
    "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 85, 1)",
  ).run(A.toUpperCase().replace("0X", "0x"));
  db.prepare(
    "INSERT INTO official_board (period, rank, wallet, pnl, read_at) VALUES ('month', 3, ?, 5000, ?)",
  ).run(A, NOW);
  db.prepare(
    "INSERT INTO wallet_follow_scores (wallet, verdict, basis, legs_json, computed_at) VALUES (?, 'followable', '5m', '{}', ?)",
  ).run(A, NOW - 100);
  // B:只有首次活动(3 天前)→ known,fresh_wallet。
  db.prepare(
    "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
  ).run(B, NOW - 3 * 86_400, NOW);
  // D:做市(交易过 1,000 个市场)。
  db.prepare(
    "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, 1000, ?)",
  ).run(D, NOW);
}

describe("parseWalletIntelBody", () => {
  it("去重按小写,保持第一次出现的顺序", () => {
    expect(
      parseWalletIntelBody({
        addresses: [A.toUpperCase().replace("0X", "0x"), B, A],
      }),
    ).toEqual({ ok: true, addresses: [A, B] });
  });

  it("不是 { addresses: [] } 的形状、为空、格式不对、超过上限都不行;错误写明第几个", () => {
    expect(parseWalletIntelBody(null).ok).toBe(false);
    expect(parseWalletIntelBody([A]).ok).toBe(false);
    expect(parseWalletIntelBody({ addresses: A }).ok).toBe(false);
    expect(parseWalletIntelBody({ addresses: [] })).toEqual({
      ok: false,
      error: "addresses is empty",
    });
    const bad = parseWalletIntelBody({ addresses: [A, B, "0x123", 7] });
    expect(bad.ok).toBe(false);
    if (!bad.ok)
      expect(bad.error).toContain("addresses[2] is not a wallet address");
    const many = Array.from(
      { length: WALLET_INTEL_MAX + 1 },
      (_, i) => `0x${i.toString(16).padStart(40, "0")}`,
    );
    const over = parseWalletIntelBody({ addresses: many });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain("at most 100");
    // 重复的不算数:101 个写法、去重后 100 个,放行。
    expect(
      parseWalletIntelBody({ addresses: [...many.slice(0, 100), many[0]] }).ok,
    ).toBe(true);
  });
});

describe("readWalletIntel", () => {
  it("认识的钱包给成绩、池子、标签、跟单结论;没见过的 known: false 且只有两个字段", () => {
    seed();
    const out = readWalletIntel(db, [A, B, C, D], NOW, false);
    expect(out.map((w) => w.address)).toEqual([A, B, C, D]);
    const a = out[0] as WalletIntelKnown;
    expect(a).toEqual({
      address: A,
      known: true,
      stats: {
        pnl: 1000,
        economicPnl: 1100,
        pnl7d: 10,
        pnl30d: null,
        winRate: 0.6,
        roi: 0.2,
        settledMarkets: 40,
        marketsTraded: 50,
        fetchedAt: NOW - 60,
      },
      smartMoney: { inPool: true, whitelist: true, scoreBand: "high" },
      labels: ["smart_money", "whitelist", "official_board"],
      follow: { verdict: "followable", computedAt: NOW - 100 },
      firstActivityAt: null,
    });
    expect(out[1]).toMatchObject({
      known: true,
      stats: null,
      smartMoney: { inPool: false, whitelist: false, scoreBand: null },
      labels: ["fresh_wallet"],
      follow: null,
      firstActivityAt: NOW - 3 * 86_400,
    });
    expect(out[2]).toEqual({ address: C, known: false });
    expect((out[3] as WalletIntelKnown).labels).toEqual(["market_maker"]);
  });

  it("「疑似同一人」开关关着:字段整个不出现(不是 null)", () => {
    seed();
    for (const w of readWalletIntel(db, [A, B], NOW)) {
      expect("sameEntity" in w).toBe(false);
    }
  });

  it("开关开着:组里的给其他钱包和强弱,不在组里的给 null,不认识的钱包没有这个字段", () => {
    seed();
    setEntityPublic(db, true);
    const [a, b, c] = readWalletIntel(db, [A, B, C], NOW);
    expect((a as WalletIntelKnown).sameEntity).toEqual({
      wallets: [D],
      strong: true,
    });
    expect((b as WalletIntelKnown).sameEntity).toBeNull();
    expect(c).toEqual({ address: C, known: false });
  });

  it("跟单结论的 verdict 不认识时当 thin", () => {
    db.prepare(
      "INSERT INTO wallet_follow_scores (wallet, verdict, basis, legs_json, computed_at) VALUES (?, 'weird', '5m', '{}', 1)",
    ).run(A);
    const [a] = readWalletIntel(db, [A], NOW, false);
    expect((a as WalletIntelKnown).follow).toEqual({
      verdict: "thin",
      computedAt: 1,
    });
  });
});
