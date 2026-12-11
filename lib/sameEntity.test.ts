import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import {
  clusterEvidence,
  type EntityEvidence,
  getEntityPublic,
  readEntityClusters,
  readWalletEntity,
  setEntityPublic,
} from "./sameEntity";

const NOW = 1_765_400_000;
const DAY = 86_400;
const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const A = (n: number) =>
  `0x${"a".repeat(30)}${n.toString(16).padStart(10, "0")}`;
const utcDay = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

function seed() {
  const db = openDb(":memory:");
  const fund = db.prepare(
    `INSERT INTO wallet_chain (wallet, read_at, first_ts, funding_status, funder, via, fund_tx, fund_usd, fund_symbol)
     VALUES (?, ?, ?, 'ok', ?, 'transfer', '0x01', ?, 'USDC.e')`,
  );
  const addr = db.prepare(
    `INSERT INTO chain_addresses (address, contract, sent, read_at) VALUES (?, ?, ?, ?)`,
  );
  const sync = db.prepare(
    `INSERT INTO wallet_sync_pairs (day, wallet_a, wallet_b, condition_id, syncs, usd) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  // 一组:W1、W2、W6 第一笔入金都来自普通地址 F;W2 和 W7 同步出手 3 次、2 个市场,把 W7 也连进来。
  addr.run(A(1), 0, 5, NOW);
  fund.run(W(1), NOW, NOW - 90 * DAY, A(1), 5_000);
  fund.run(W(2), NOW, NOW - 80 * DAY, A(1), 2_000);
  fund.run(W(6), NOW, NOW - 70 * DAY, A(1), 1_000);
  // 服务:H 给 9 个钱包打过第一笔(超过 8 个)。
  addr.run(A(2), 0, 1, NOW);
  for (let i = 0; i < 9; i++) fund.run(W(100 + i), NOW, NOW - DAY, A(2), 100);
  // 合约 C 给 W4、W5 打过:合约不算一个人。
  addr.run(A(3), 1, null, NOW);
  fund.run(W(4), NOW, NOW - DAY, A(3), 100);
  fund.run(W(5), NOW, NOW - DAY, A(3), 100);
  // 中继 R 发过 5 万笔交易:不算。
  addr.run(A(5), 0, 50_000, NOW);
  fund.run(W(12), NOW, NOW - DAY, A(5), 100);
  fund.run(W(13), NOW, NOW - DAY, A(5), 100);
  // 弱的一组:W8、W9 同步出手 3 次、2 个市场;W10、W11 只有 2 次。
  sync.run(utcDay(NOW - DAY), W(8), W(9), "0xc1", 2, 40_000);
  sync.run(utcDay(NOW - 2 * DAY), W(8), W(9), "0xc2", 1, 10_000);
  sync.run(utcDay(NOW - DAY), W(10), W(11), "0xc1", 2, 40_000);
  sync.run(utcDay(NOW - DAY), W(2), W(7), "0xc3", 2, 6_000);
  sync.run(utcDay(NOW - 3 * DAY), W(2), W(7), "0xc4", 1, 2_000);
  // 31 天前的同步不算。
  sync.run(utcDay(NOW - 31 * DAY), W(20), W(21), "0xc5", 9, 2_000);
  // 档案和大额买入。
  db.prepare(
    `INSERT INTO wallet_stats (wallet, realized_pnl, pnl_30d, markets_traded, fetched_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(W(1), 12_000, 500, 40, NOW);
  db.prepare(
    `INSERT INTO wallet_stats (wallet, realized_pnl, pnl_30d, markets_traded, fetched_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(W(2), -2_000, null, 10, NOW);
  const alert = db.prepare(
    `INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)`,
  );
  alert.run(
    "large",
    "k1",
    JSON.stringify({
      proxyWallet: W(6).toUpperCase().replace("0X", "0x"),
      side: "BUY",
      size: 1000,
      price: 0.5,
    }),
    NOW - DAY,
  );
  alert.run(
    "large",
    "k2",
    JSON.stringify({ proxyWallet: W(6), side: "SELL", size: 1000, price: 0.5 }),
    NOW - DAY,
  );
  alert.run(
    "smart",
    "k3",
    JSON.stringify({ proxyWallet: W(7), side: "BUY", size: 100, price: 0.2 }),
    NOW - 40 * DAY,
  );
  alert.run("large", "k4", "not json BUY", NOW - DAY);
  return db;
}

describe("readEntityClusters", () => {
  it("同一个入金地址和同步出手聚成组;服务、合约、中继、过期的都剔掉", () => {
    const db = seed();
    const r = readEntityClusters(db, NOW);
    expect(r.clusters.map((c) => [c.wallets, c.strong])).toEqual([
      [[W(1), W(2), W(6), W(7)], true],
      [[W(8), W(9)], false],
    ]);
    expect(r.hubs).toBe(1);
    expect(r.oversized).toBe(0);
    expect(r.fundingRead).toBe(3 + 9 + 2 + 2);
    expect(r.fundingFound).toBe(16);
    expect(r.fundingOld).toBe(0);
    const strong = r.clusters[0];
    expect(strong.evidence).toEqual([
      {
        kind: "address",
        address: A(1),
        sent: 5,
        wallets: [
          { wallet: W(1), usd: 5_000, firstTs: NOW - 90 * DAY },
          { wallet: W(2), usd: 2_000, firstTs: NOW - 80 * DAY },
          { wallet: W(6), usd: 1_000, firstTs: NOW - 70 * DAY },
        ],
      },
      { kind: "sync", wallets: [W(2), W(7)], syncs: 3, markets: 2, usd: 8_000 },
    ]);
    // 合计:档案读到 2 个;近 30 天大额买入只算 W6 那一笔(卖出、30 天前、坏 payload 都不算)。
    expect(strong.totals).toEqual({
      realizedPnl: 10_000,
      pnl30d: 500,
      marketsTraded: 50,
      alertBuyUsd30d: 500,
      alertBuys30d: 1,
      withStats: 2,
    });
    expect(r.clusters[1].evidence).toEqual([
      {
        kind: "sync",
        wallets: [W(8), W(9)],
        syncs: 3,
        markets: 2,
        usd: 50_000,
      },
    ]);
  });

  it("一个钱包所在的组;不在组里给 null", () => {
    const db = seed();
    expect(
      readWalletEntity(db, W(7).toUpperCase().replace("0X", "0x"), NOW)
        ?.wallets,
    ).toEqual([W(1), W(2), W(6), W(7)]);
    expect(readWalletEntity(db, W(10), NOW)).toBeNull();
    expect(readWalletEntity(db, W(100), NOW)).toBeNull();
  });

  it("钱包页开关默认关", () => {
    const db = openDb(":memory:");
    expect(getEntityPublic(db)).toBe(false);
    setEntityPublic(db, true);
    expect(getEntityPublic(db)).toBe(true);
    setEntityPublic(db, false);
    expect(getEntityPublic(db)).toBe(false);
  });
});

describe("clusterEvidence", () => {
  it("线索连成的链超过上限的组不返回,计数", () => {
    const chain: EntityEvidence[] = [];
    for (let i = 0; i < 12; i++) {
      chain.push({
        kind: "sync",
        wallets: [W(i), W(i + 1)],
        syncs: 3,
        markets: 2,
        usd: 1,
      });
    }
    chain.push({
      kind: "sync",
      wallets: [W(50), W(51)],
      syncs: 3,
      markets: 2,
      usd: 1,
    });
    const r = clusterEvidence(chain, 12);
    expect(r.oversized).toBe(1);
    expect(r.groups.map((g) => g.wallets)).toEqual([[W(50), W(51)]]);
    expect(
      clusterEvidence(chain, 13)
        .groups.map((g) => g.wallets.length)
        .sort(),
    ).toEqual([13, 2]);
  });
});
