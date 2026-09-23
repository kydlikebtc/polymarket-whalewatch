import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import type { ScorecardRow } from "./channelScorecard";
import type { SmartTag } from "./smartWallets";
import {
  computeSkillStats,
  maybeComputeSkillPool,
  readSkillPool,
  readSkillPoolMeta,
  skillSmartFrom,
  SKILL_MAX_AGE_SEC,
} from "./skillPool";

// 一行 = 某钱包在某市场的一次押注;contrib = won − q − feePerShare。
const row = (
  wallet: string,
  market: string,
  won: boolean,
  o: Partial<ScorecardRow> = {},
): ScorecardRow => ({
  wallet,
  conditionId: market,
  alertType: "smart",
  q: 0.5,
  won,
  feePerShare: 0,
  channel: "leaderboard",
  isMarketMaker: false,
  ...o,
});
const markets = (
  wallet: string,
  n: number,
  wins: number,
  o: Partial<ScorecardRow> = {},
) =>
  Array.from({ length: n }, (_, i) =>
    row(wallet, `m-${wallet}-${i}`, i < wins, o),
  );

describe("computeSkillStats(设计 §5.1)", () => {
  const rows = [
    ...markets("a", 10, 6), // edge (6×0.5 − 4×0.5)/10 = 0.1;收缩 0.1×10/20 = 0.05 → 达标
    ...markets("b", 5, 5), // edge 0.5,但只有 5 个市场 → 不达标
    ...markets("c", 20, 11, { feePerShare: 0.03 }), // edge 0.02,收缩 0.0133 → 不达标
    ...markets("mm", 10, 10, { isMarketMaker: true }), // 做市商整行剔除
  ];
  const stats = computeSkillStats(rows);
  const by = Object.fromEntries(stats.map((s) => [s.wallet, s]));

  it("收缩与达标", () => {
    expect(by.a.nc).toBe(10);
    expect(by.a.edge).toBeCloseTo(0.1);
    expect(by.a.shrunk).toBeCloseTo(0.05);
    expect(by.a.eligible).toBe(true);
    expect(by.b.eligible).toBe(false);
    expect(by.c.edge).toBeCloseTo(0.02);
    expect(by.c.shrunk).toBeCloseTo(0.02 * (20 / 30));
    expect(by.c.eligible).toBe(false);
  });
  it("做市商不进候选", () => {
    expect(by.mm).toBeUndefined();
  });
  it("钱包地址统一小写", () => {
    const s = computeSkillStats(markets("0xABC", 10, 6));
    expect(s[0].wallet).toBe("0xabc");
  });
});

describe("maybeComputeSkillPool / readSkillPool(设计 §5.3–5.5)", () => {
  const day0 = Date.UTC(2026, 8, 23) / 1000;
  const loadRows = () => [...markets("a", 10, 6), ...markets("b", 5, 5)];

  it("UTC 00:30 之前不算;之后算一次,同日不重算,次日重算", () => {
    const db = openDb(":memory:");
    expect(
      maybeComputeSkillPool(db, { nowSec: day0 + 600, loadRows }),
    ).toBeNull();
    const m = maybeComputeSkillPool(db, { nowSec: day0 + 2400, loadRows });
    expect(m).toEqual({
      day: "2026-09-23",
      computedAt: day0 + 2400,
      candidates: 2,
      eligible: 1,
    });
    expect(
      maybeComputeSkillPool(db, { nowSec: day0 + 3600, loadRows }),
    ).toBeNull();
    const next = maybeComputeSkillPool(db, {
      nowSec: day0 + 86400 + 2400,
      loadRows,
    });
    expect(next?.day).toBe("2026-09-24");
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM skill_pool_daily")
      .get() as { n: number };
    expect(n.n).toBe(4); // 两天 × 两个候选钱包
    db.close();
  });

  it("没有任何候选也写元信息 —— 否则每一轮都会重算", () => {
    const db = openDb(":memory:");
    const m = maybeComputeSkillPool(db, {
      nowSec: day0 + 2400,
      loadRows: () => [],
    });
    expect(m).toEqual({
      day: "2026-09-23",
      computedAt: day0 + 2400,
      candidates: 0,
      eligible: 0,
    });
    expect(
      maybeComputeSkillPool(db, { nowSec: day0 + 3000, loadRows: () => [] }),
    ).toBeNull();
    db.close();
  });

  it("读最新快照;超过 48 小时判为过期", () => {
    const db = openDb(":memory:");
    expect(readSkillPool(db, day0).stale).toBe(true); // 从未算过
    maybeComputeSkillPool(db, { nowSec: day0 + 2400, loadRows });
    const fresh = readSkillPool(db, day0 + 3000);
    expect(fresh.stale).toBe(false);
    expect([...fresh.eligible]).toEqual(["a"]);
    expect(readSkillPoolMeta(db)?.eligible).toBe(1);
    expect(readSkillPool(db, day0 + 2400 + SKILL_MAX_AGE_SEC + 1).stale).toBe(
      true,
    );
    db.close();
  });

  it("已离池钱包(channel=departed)战绩再好也不进候选、不算达标、不落快照行(设计 §5.1)", () => {
    const db = openDb(":memory:");
    const m = maybeComputeSkillPool(db, {
      nowSec: day0 + 2400,
      // d:20 个市场赢 18 个,收缩后 ≈ +0.27,远超门槛 —— 但它已不在聪明钱池。
      loadRows: () => [
        ...loadRows(),
        ...markets("d", 20, 18, { channel: "departed" }),
      ],
    });
    expect(m).toMatchObject({ candidates: 2, eligible: 1 });
    const wallets = db
      .prepare("SELECT wallet FROM skill_pool_daily ORDER BY wallet")
      .all() as { wallet: string }[];
    expect(wallets.map((w) => w.wallet)).toEqual(["a", "b"]);
    db.close();
  });
});

describe("skillSmartFrom(设计 §4.3/§5.2)", () => {
  const tag = (o: Partial<SmartTag> = {}): SmartTag => ({
    score: 80,
    winRate: 0.6,
    netPnl: 1,
    isWhitelist: false,
    ...o,
  });
  const smart = new Map<string, SmartTag>([
    ["a", tag()],
    ["b", tag()],
    ["e", tag({ isMarketMaker: true })],
  ]);
  const meta = { day: "2026-09-23", computedAt: 1, candidates: 3, eligible: 2 };

  it("= 当前池 ∩ 技能池达标,做市商除外", () => {
    const out = skillSmartFrom(smart, {
      meta,
      eligible: new Set(["a", "e", "z"]),
      stale: false,
    });
    expect([...out.keys()]).toEqual(["a"]);
  });
  it("快照过期 → 空表(技能档 fail-closed)", () => {
    const out = skillSmartFrom(smart, {
      meta,
      eligible: new Set(["a"]),
      stale: true,
    });
    expect(out.size).toBe(0);
  });
});
