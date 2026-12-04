import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { fakeTxHash, fakeWallet } from "./orders/fixtures/dec03";
import { DEC03_END, runDec03 } from "./orders/fixtures/dec03Run";
import { recordAlert } from "./seen";
import { dedupKey } from "./trades";
import type { Trade } from "./types";
import {
  buildPoolOrderStyles,
  buildPoolStyles,
  readStyleCompareReport,
} from "./walletFingerprint";

// 风格表按合单的并列读数(拆单聚合 P23,验收 4):读 buildPoolStyles 的同一批行,按 P21 的折叠规则
// 折成合单,记合单数和合单金额的中位数。风格标签(「重锤」按单笔的中位数判)不变,读数只在管理页。

const T = 1_803_000_000;
let n = 0;
const trade = (o: {
  wallet: string;
  m: number;
  ts: number;
  usd: number;
  price?: number;
}): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: o.wallet,
    side: "BUY",
    asset: `77${o.m}`,
    conditionId: `0xc77${o.m}`,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: `Style market ${o.m}`,
    slug: `style-${o.m}`,
    eventSlug: `style-e${o.m}`,
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: fakeTxHash(7700 + ++n),
  };
};
const alert = (db: DB, t: Trade, type: "large" | "smart" = "large") =>
  recordAlert(db, type, dedupKey(t), JSON.stringify(t), t.timestamp);
const pool = (db: DB, wallet: string) =>
  db
    .prepare(
      "INSERT INTO smart_wallets (address, win_rate, is_whitelist, updated_at, source) VALUES (?, 0.6, 1, ?, 'seed')",
    )
    .run(wallet, T);

const A = fakeWallet(71);
const B = fakeWallet(72);
const C = fakeWallet(73);

/** A:两次出手各拆成三笔 2 万(相邻 30 秒,两次隔一小时),其中一笔同时有聪明钱提醒。
 *  B:五笔单独的 6 万(各隔一小时)。C:只有四条提醒,不够上风格表。 */
function seed(): DB {
  const db = openDb(":memory:");
  for (const w of [A, B, C]) pool(db, w);
  for (const [k, t0] of [
    [1, T],
    [2, T + 3600],
  ] as const) {
    for (let i = 0; i < 3; i++) {
      const t = trade({ wallet: A, m: k, ts: t0 + i * 30, usd: 20_000 });
      alert(db, t);
      if (k === 1 && i === 0) alert(db, t, "smart");
    }
  }
  for (let i = 0; i < 5; i++)
    alert(db, trade({ wallet: B, m: 3 + i, ts: T + i * 3600, usd: 60_000 }));
  for (let i = 0; i < 4; i++)
    alert(db, trade({ wallet: C, m: 9, ts: T + i * 3600, usd: 80_000 }));
  return db;
}

const NOW = T + 6 * 3600;

describe("buildPoolOrderStyles", () => {
  it("提醒折成合单:A 的 7 条提醒是 2 张合单,合单中位数 6 万判得出「重锤」,风格标签照旧不是", () => {
    const db = seed();
    const styles = buildPoolStyles(db, { nowSec: NOW });
    expect(styles.get(A)?.tags).not.toContain("hammer");
    expect(styles.get(B)?.tags).toContain("hammer");
    expect(styles.has(C)).toBe(false);

    const rows = buildPoolOrderStyles(db, { nowSec: NOW });
    expect([...rows.keys()].sort()).toEqual([A, B].sort());
    expect(rows.get(A)).toEqual({
      wallet: A,
      alerts: 7,
      orders: 2,
      medUsd: 20_000,
      medOrderUsd: 60_000,
      hammerByFill: false,
      hammerByOrder: true,
    });
    expect(rows.get(B)).toEqual({
      wallet: B,
      alerts: 5,
      orders: 5,
      medUsd: 60_000,
      medOrderUsd: 60_000,
      hammerByFill: true,
      hammerByOrder: true,
    });
    db.close();
  });

  it("只读:算完之后风格表一个字都不变,库里没写任何东西", () => {
    const db = seed();
    const before = JSON.stringify([...buildPoolStyles(db, { nowSec: NOW })]);
    const changes = () =>
      (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    const c0 = changes();
    buildPoolOrderStyles(db, { nowSec: NOW });
    readStyleCompareReport(db, NOW);
    expect(changes()).toBe(c0);
    expect(JSON.stringify([...buildPoolStyles(db, { nowSec: NOW })])).toBe(
      before,
    );
    db.close();
  });

  it("引擎记的合单按 orders.usd 算(门槛以下的吃单也算进合计)", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const w = fakeWallet(5);
    pool(db, w);
    const style = buildPoolStyles(db, { nowSec: DEC03_END }).get(w);
    expect(style?.alerts).toBeGreaterThanOrEqual(5);
    const row = buildPoolOrderStyles(db, { nowSec: DEC03_END }).get(w)!;
    const engine = db
      .prepare(
        `SELECT DISTINCT o.id, o.usd FROM orders o
           JOIN order_fills f ON f.order_id = o.id
           JOIN alerts a ON a.dedup_key = f.dedup_key
          WHERE lower(o.wallet) = ?`,
      )
      .all(w) as { id: number; usd: number }[];
    expect(engine.length).toBeGreaterThan(0);
    expect(row.orders).toBeLessThan(row.alerts);
    // 案例 A 那张 4 笔的合单在里面,金额是引擎记的合计。
    const usds = engine.map((e) => e.usd).sort((a, b) => a - b);
    expect(row.orders).toBe(usds.length);
    const mid = Math.floor(usds.length / 2);
    expect(row.medOrderUsd).toBe(
      usds.length % 2 === 1 ? usds[mid] : (usds[mid - 1] + usds[mid]) / 2,
    );
    db.close();
  });
});

describe("readStyleCompareReport", () => {
  it("「重锤」两种口径各几个、判得不一样的钱包、合单数比提醒数少得最多的钱包", () => {
    const db = seed();
    const r = readStyleCompareReport(db, NOW);
    expect(r).toMatchObject({
      windowDays: 90,
      minAlerts: 5,
      hammerUsd: 50_000,
      rule: { gapSec: 120, maxSpanSec: 600 },
      wallets: 2,
      hammer: { byFill: 1, byOrder: 2, both: 1 },
      differs: 1,
    });
    expect(r.hammerDiffers.map((x) => x.wallet)).toEqual([A]);
    expect(r.topDrops.map((x) => [x.wallet, x.alerts, x.orders])).toEqual([
      [A, 7, 2],
    ]);
    db.close();
  });

  it("空池:一个钱包都没有", () => {
    const db = openDb(":memory:");
    const r = readStyleCompareReport(db, NOW);
    expect(r.wallets).toBe(0);
    expect(r.hammerDiffers).toEqual([]);
    expect(r.topDrops).toEqual([]);
    db.close();
  });
});
