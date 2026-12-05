import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import { MARKET_MAKER_MIN_MARKETS } from "../walletStats";
import {
  findSyncPairs,
  loadWalletSyncCard,
  runWalletSync,
  usdClose,
  WALLET_SYNC_RULES,
  WALLET_SYNC_THROUGH_KEY,
} from "./walletSync";

// 多钱包同步（拆单聚合 S34，P32）的验收：
//   1. 两个钱包三次在两个市场上同秒同量，记一对、3 次、2 个市场；金额差 15% 不记；
//   2. 窗口重叠的两轮不重复计数；
//   3. 公开接口和钱包页逐字节不变（这一项只加了一张表和管理页卡片；公开路由不读它，见 PR 说明）。
// 都是假地址、假交易哈希。

const A = "0xfa4e000000000000000000000000000000000a01";
const B = "0xfa4e000000000000000000000000000000000b02";
const C = "0xfa4e000000000000000000000000000000000c03";
const MM = "0xfa4e000000000000000000000000000000000d04";
const M1 = `0x${"1".repeat(64)}`;
const M2 = `0x${"2".repeat(64)}`;
const T0 = 1_800_000_000;
const NOW = T0 + 3600;

let n = 0;
const trade = (
  wallet: string,
  ts: number,
  usd: number,
  market = M1,
  side: "BUY" | "SELL" = "BUY",
): Trade => ({
  proxyWallet: wallet,
  side,
  asset: `tok-${market.slice(2, 4)}`,
  conditionId: market,
  size: usd / 0.5,
  price: 0.5,
  timestamp: ts,
  title: "M",
  slug: "m",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0xabc${String(++n).padStart(61, "0")}`,
});

/** 案例：A 和 B 三次同秒同量（M1 两次、M2 一次）；C 和 A 一次差 15%；卖出方向和买入不配。 */
const FEED: Trade[] = [
  trade(A, T0 + 100, 5_000),
  trade(B, T0 + 100, 5_000),
  trade(A, T0 + 400, 8_000),
  trade(B, T0 + 401, 7_600), // 相差 5%，隔 1 秒：算
  trade(A, T0 + 700, 3_000, M2),
  trade(B, T0 + 700, 3_000, M2),
  trade(C, T0 + 702, 3_000 * 0.85, M2), // 和 A、B 差 15%：不算
  trade(C, T0 + 1000, 4_000, M1, "SELL"),
  trade(A, T0 + 1000, 4_000), // 方向不同：不算
  trade(B, T0 + 1300, 6_000),
  trade(C, T0 + 1303, 6_000), // 隔 3 秒：不算
];

const run = (db: DB, windowAtSec: number, trades = FEED) =>
  runWalletSync({
    db,
    trades,
    windowAtSec,
    effectiveSinceSec: T0 - 6 * 3600,
    sideFailed: false,
  });

describe("纯函数", () => {
  it("金额差 10% 以内算，15% 不算", () => {
    expect(usdClose(10_000, 9_000)).toBe(true);
    expect(usdClose(10_000, 8_500)).toBe(false);
  });

  it("一对只在后一笔落进的那一段计一次；做市商不算", () => {
    const all = findSyncPairs(FEED, { from: T0, to: T0 + 2000 });
    expect(all.map((h) => [h.walletA, h.walletB, h.conditionId])).toEqual([
      [A, B, M1],
      [A, B, M1],
      [A, B, M2],
    ]);
    // 段从 401 开始：400 那一笔在段外，401 那一笔在段内，照样配上；100 那一对不在这一段。
    expect(findSyncPairs(FEED, { from: T0 + 401, to: T0 + 2000 })).toHaveLength(
      2,
    );
    expect(
      findSyncPairs(FEED, { from: T0, to: T0 + 2000 }, new Set([B])),
    ).toEqual([]);
  });
});

describe("共识循环里的一轮", () => {
  it("一对、3 次、2 个市场；窗口重叠的两轮不重复计；做市商不算", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 80, 1)",
    ).run(A);
    // 第一轮只处理到 T0 + 500（抓窗口的时刻 − 600 秒）。
    const r1 = run(db, T0 + 1100);
    expect(r1).toMatchObject({ pairs: 2, claimedElsewhere: false });
    // 第二轮窗口和第一轮重叠，从标记接着算。
    const r2 = run(db, NOW + 600);
    expect(r2).toMatchObject({
      processed: { from: T0 + 500, to: NOW },
      pairs: 1,
    });
    // 同一个窗口再喂一次：什么都不做。
    expect(run(db, NOW + 600)).toMatchObject({ processed: null, pairs: 0 });
    const card = loadWalletSyncCard(db, NOW);
    expect(card).toMatchObject({ pairs: 1, syncs: 3, shown: 1, through: NOW });
    expect(card.rows).toEqual([
      {
        walletA: A,
        walletB: B,
        syncs: 3,
        markets: 2,
        usd: 5_000 * 2 + 8_000 + 7_600 + 3_000 * 2,
        smartA: true,
        smartB: false,
      },
    ]);

    // B 是做市商：一对都不记。
    const mm = openDb(":memory:");
    mm.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, ?, ?)",
    ).run(B, MARKET_MAKER_MIN_MARKETS, NOW);
    expect(run(mm, NOW + 600).pairs).toBe(0);
  });

  it("两个进程读到同一个标记，后写的那个认领不到；买卖缺一边的窗口跳过、标记不动", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      WALLET_SYNC_THROUGH_KEY,
      String(T0),
    );
    expect(
      runWalletSync({
        db,
        trades: FEED,
        windowAtSec: NOW + 600,
        effectiveSinceSec: T0 - 6 * 3600,
        sideFailed: true,
      }),
    ).toMatchObject({ processed: null, pairs: 0 });
    expect(
      (
        db
          .prepare("SELECT value FROM config WHERE key = ?")
          .get(WALLET_SYNC_THROUGH_KEY) as { value: string }
      ).value,
    ).toBe(String(T0));
    // 另一个进程抢先把标记推走了：这边写不进去。
    const orig = db.prepare.bind(db);
    let raced = false;
    (db as { prepare: DB["prepare"] }).prepare = ((sql: string) => {
      if (!raced && sql.startsWith("UPDATE config SET value")) {
        raced = true;
        orig("UPDATE config SET value = ? WHERE key = ?").run(
          String(NOW),
          WALLET_SYNC_THROUGH_KEY,
        );
      }
      return orig(sql);
    }) as DB["prepare"];
    expect(run(db, NOW + 600)).toMatchObject({ claimedElsewhere: true });
    expect(
      (
        db.prepare("SELECT COUNT(*) AS n FROM wallet_sync_pairs").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
  });

  it("卡片门槛：不到 3 次或只有 1 个市场的不列；30 天以前的清掉", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO wallet_sync_pairs (day, wallet_a, wallet_b, condition_id, syncs, usd) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const day = new Date(NOW * 1000).toISOString().slice(0, 10);
    ins.run(day, A, C, M1, 5, 1_000); // 5 次、1 个市场：不列
    ins.run(day, B, C, M1, 1, 1_000);
    ins.run(day, B, C, M2, 1, 1_000); // 2 次、2 个市场：不列
    ins.run("2000-01-01", A, B, M1, 9, 1); // 早就过了：清掉
    const card = loadWalletSyncCard(db, NOW);
    expect(card).toMatchObject({ pairs: 2, syncs: 7, shown: 0, rows: [] });
    run(db, NOW + 600, []);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM wallet_sync_pairs WHERE day < ?")
          .get(day) as { n: number }
      ).n,
    ).toBe(0);
    expect(WALLET_SYNC_RULES.minSyncs).toBe(3);
  });
});
