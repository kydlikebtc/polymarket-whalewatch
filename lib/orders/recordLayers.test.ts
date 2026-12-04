import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import { settleWon } from "../outcomeStats";
import { recordAlert } from "../seen";
import {
  formatRecordLine,
  typeSignalRecord,
  walletSignalRecord,
} from "../signalRecord";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE } from "./config";
import { OrderEngine } from "./engine";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import { DEC03_END, runDec03 } from "./fixtures/dec03Run";
import {
  loadAlertRecordLayers,
  loadGateB,
  loadWalletRecordLayers,
  marketSamples,
  ORDER_RECORD_SINCE_KEY,
  readOrderRecordSince,
  readOrderSamples,
  RECORD_LAYER_RULES,
} from "./recordLayers";

// 三层战绩（拆单聚合 S23，P21）。验收：
//   1. 逐笔口径的每一个已发布读数和改动前相同：逐笔层就是现有函数原样算的数（推送页脚、/record），
//      闸门 B 按钱包一次读出来算的逐笔层和 walletSignalRecord 逐个钱包相同；现有测试不改就能通过；
//   2. 案例 A 的钱包：逐笔 4 个样本，合单 1 个样本，市场 1 个样本；
//   3. 引擎上线前后：两笔在引擎开始记录之前、两笔在之后，相邻间隔都在 120 秒内，合单层是 1 个样本；
//   4. 推送里的战绩行不变：lib/signalRecord.ts 的函数一个没动（只导出了两个 SQL 片段），推送文本的
//      样本回放（lib/orders/fixtures 的金样）不改就能通过；这里再对一次战绩行；
//   5. 市场层：同一钱包在同一市场先后三张合单，合单层 3 个样本，市场层 1 个，价格是第一张的均价；
//   6. 闸门 B 给出并排天数、合单口径下已结算的市场数和差异最大的 20 个钱包，三条各写过没过；空库写
//      「还没有数据」（empty）。

const DAY = 86_400;
const LAG = 5;
const STEP = 4;
const T = 1_802_700_000;

const trade = (o: {
  n: number;
  m: number;
  ts: number;
  usd: number;
  price: number;
  wallet: number;
  side?: "BUY" | "SELL";
}): Trade => ({
  proxyWallet: fakeWallet(o.wallet),
  side: o.side ?? "BUY",
  asset: `9${o.m}`,
  conditionId: `0xc9${o.m}`,
  size: o.usd / o.price,
  price: o.price,
  timestamp: o.ts,
  title: `Market ${o.m}`,
  slug: `m-${o.m}`,
  eventSlug: `e-${o.m}`,
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: fakeTxHash(9100 + o.n),
});

/** 引擎上线之前、或者引擎没记到的一行大额告警（逐笔规则写的那种载荷）。 */
function alertOnly(db: DB, t: Trade, type: "large" | "smart" = "large") {
  recordAlert(db, type, dedupKey(t), JSON.stringify(t), t.timestamp);
}

/** 这个代币的告警按 rp 结算，won 按每一行自己的成交价判（结算回填就是这样写的）。 */
function settleAsset(db: DB, asset: string, rp: number): void {
  const rows = db.prepare("SELECT id, payload FROM alerts").all() as {
    id: number;
    payload: string;
  }[];
  const put = db.prepare(
    `INSERT OR REPLACE INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at)
     VALUES (?, 1, ?, ?, 0)`,
  );
  for (const r of rows) {
    let p: Trade;
    try {
      p = JSON.parse(r.payload) as Trade;
    } catch {
      continue; // 载荷坏了的行，结算回填也读不出来
    }
    if (p.asset !== asset) continue;
    const won = settleWon(p.side, p.price, rp);
    put.run(r.id, rp, won == null ? null : won ? 1 : 0);
  }
}

/** 引擎从 start 起按轮跑这段成交流（影子期），逐笔规则同轮写告警。 */
async function runEngine(
  db: DB,
  feed: readonly Trade[],
  start: number,
  end: number,
) {
  const engine = new OrderEngine({ db });
  engine.start(start, DEFAULT_ORDER_ENGINE.maxSpanSec, start);
  for (let now = start; now <= end; now += STEP) {
    const trades = feed
      .filter((t) => t.timestamp + LAG <= now && t.timestamp >= now - 3600)
      .sort((a, b) => b.timestamp - a.timestamp);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: start,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    await engine.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: now,
    });
  }
}

describe("验收 2 · 案例 A 的钱包", () => {
  it("一张 4 笔的合单：逐笔 4 个样本，合单 1 个，市场 1 个", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    // 只结算案例 A 的市场（这个钱包当天另一张 $55,738 的单笔没结算，不进任何一层）。
    settleAsset(db, "61872865", 1);
    const w = loadWalletRecordLayers(db, fakeWallet(5), DEC03_END);
    expect(w.layers.fill.settled).toBe(4);
    expect(w.layers.order.settled).toBe(1);
    expect(w.layers.market.settled).toBe(1);
    expect(w.layers.order.wins).toBe(1);
    // 合单层的价格是引擎记的均价（含门槛以下的吃单），和推送里的均价一致。
    const [s] = readOrderSamples(db, DEC03_END, { wallet: fakeWallet(5) });
    const o = db
      .prepare("SELECT vwap FROM orders WHERE id = ?")
      .get(Number(s.key.split(":")[1])) as { vwap: number };
    expect(s).toMatchObject({ source: "engine", side: "BUY", won: true });
    expect(s.price).toBe(o.vwap);
    expect(w.layers.order.implied).toBeCloseTo(o.vwap, 9);
    // 逐笔层就是推送页脚的那个数。
    expect(w.layers.fill).toEqual(
      walletSignalRecord(db, fakeWallet(5), { nowSec: DEC03_END }),
    );
    expect(w.windowDays).toBe(30);
    expect(w.rules).toEqual({
      gapSec: DEFAULT_ORDER_ENGINE.gapSec,
      maxSpanSec: DEFAULT_ORDER_ENGINE.maxSpanSec,
    });
    db.close();
  });
});

describe("验收 3 · 引擎上线前后的一次出手", () => {
  async function straddle(beforeGap: number): Promise<DB> {
    const db = openDb(":memory:");
    const W = 61;
    // 引擎在 T 开始记录：之前两笔只写进了告警（逐笔规则那时在跑，引擎没跑）。
    alertOnly(
      db,
      trade({
        n: 1,
        m: 1,
        ts: T - beforeGap - 60,
        usd: 20_000,
        price: 0.4,
        wallet: W,
      }),
    );
    alertOnly(
      db,
      trade({
        n: 2,
        m: 1,
        ts: T - beforeGap,
        usd: 20_000,
        price: 0.4,
        wallet: W,
      }),
    );
    // 之后两笔引擎记成一张合单。
    const feed = [
      trade({ n: 3, m: 1, ts: T + 20, usd: 20_000, price: 0.5, wallet: W }),
      trade({ n: 4, m: 1, ts: T + 80, usd: 20_000, price: 0.5, wallet: W }),
    ];
    await runEngine(db, feed, T, T + 400);
    settleAsset(db, "91", 1);
    return db;
  }

  it("相邻间隔都在 120 秒内：合单层 1 个样本，价格是四笔的金额加权均价", async () => {
    const db = await straddle(40);
    const end = T + 400;
    const w = loadWalletRecordLayers(db, fakeWallet(61), end);
    expect(w.layers.fill.settled).toBe(4);
    expect(w.layers.order.settled).toBe(1);
    expect(w.layers.market.settled).toBe(1);
    const samples = readOrderSamples(db, end, { wallet: fakeWallet(61) });
    expect(samples).toHaveLength(1);
    expect(samples[0].source).toBe("joined");
    expect(samples[0].firstTs).toBe(T - 100);
    // 两笔各 5 万份（0.4），两笔各 4 万份（0.5）：8 万美元 / 18 万份。
    expect(samples[0].price).toBeCloseTo(80_000 / 180_000, 9);
    db.close();
  });

  it("间隔超过 120 秒：接不上，两个样本（现切的一张、引擎的一张）", async () => {
    const db = await straddle(200);
    const end = T + 400;
    const samples = readOrderSamples(db, end, { wallet: fakeWallet(61) });
    expect(samples.map((s) => s.source)).toEqual(["alerts", "engine"]);
    expect(samples[0].price).toBeCloseTo(0.4, 9);
    expect(samples[1].price).toBeCloseTo(0.5, 9);
    expect(
      loadWalletRecordLayers(db, fakeWallet(61), end).layers.order.settled,
    ).toBe(2);
    db.close();
  });
});

describe("验收 5 · 同一市场先后三张合单", () => {
  it("合单层 3 个样本，市场层 1 个，价格是第一张的均价", async () => {
    const db = openDb(":memory:");
    const W = 62;
    const feed = [
      trade({ n: 11, m: 2, ts: T, usd: 20_000, price: 0.4, wallet: W }),
      trade({ n: 12, m: 2, ts: T + 700, usd: 20_000, price: 0.5, wallet: W }),
      trade({ n: 13, m: 2, ts: T + 1400, usd: 20_000, price: 0.6, wallet: W }),
    ];
    await runEngine(db, feed, T - 10, T + 1800);
    // 三张都在同一条链上（首发和两次加单），各是一张合单。
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM orders WHERE asset = '92'")
          .get() as {
          n: number;
        }
      ).n,
    ).toBe(3);
    settleAsset(db, "92", 1);
    const end = T + 1800;
    const w = loadWalletRecordLayers(db, fakeWallet(W), end);
    expect(w.layers.order.settled).toBe(3);
    expect(w.layers.market.settled).toBe(1);
    // 三张都命中：合单层的预期是三个均价之和，市场层只有第一张。
    expect(w.layers.order.implied).toBeCloseTo(0.4 + 0.5 + 0.6, 9);
    expect(w.layers.market.implied).toBeCloseTo(0.4, 9);
    const m = marketSamples(
      readOrderSamples(db, end, { wallet: fakeWallet(W) }),
    );
    expect(m).toHaveLength(1);
    expect(m[0].price).toBeCloseTo(0.4, 9);
    expect(m[0].firstTs).toBe(T);
    db.close();
  });

  it("最早那张判成平局时，市场层取后面判得出的那张（和共识折叠同一个原则）", () => {
    const db = openDb(":memory:");
    const now = T + 3_000;
    const W = 63;
    // 两张现切的合单（不在 order_fills 里），结算价 0.55 落在第一张均价 ±0.5¢ 以内。
    alertOnly(
      db,
      trade({ n: 21, m: 3, ts: T, usd: 20_000, price: 0.548, wallet: W }),
    );
    alertOnly(
      db,
      trade({ n: 22, m: 3, ts: T + 1_000, usd: 20_000, price: 0.3, wallet: W }),
    );
    settleAsset(db, "93", 0.55);
    const samples = readOrderSamples(db, now, { wallet: fakeWallet(W) });
    expect(samples.map((s) => s.won)).toEqual([null, true]);
    const m = marketSamples(samples);
    expect(m).toHaveLength(1);
    expect(m[0].price).toBeCloseTo(0.3, 9);
    const w = loadWalletRecordLayers(db, fakeWallet(W), now);
    expect(w.layers.order.settled).toBe(1);
    expect(w.layers.market.settled).toBe(1);
    db.close();
  });
});

describe("合单层的读法", () => {
  it("同一笔成交的大额、聪明钱两条行在合单层只算一笔；逐笔层照现有函数（两条都算）", () => {
    const db = openDb(":memory:");
    const now = T + 1_000;
    const W = 64;
    const a = trade({ n: 31, m: 4, ts: T, usd: 20_000, price: 0.4, wallet: W });
    const b = trade({
      n: 32,
      m: 4,
      ts: T + 30,
      usd: 30_000,
      price: 0.6,
      wallet: W,
    });
    alertOnly(db, a, "large");
    alertOnly(db, a, "smart");
    alertOnly(db, b, "large");
    settleAsset(db, "94", 1);
    const w = loadWalletRecordLayers(db, fakeWallet(W), now);
    expect(w.layers.fill.settled).toBe(3);
    expect(w.layers.order.settled).toBe(1);
    const [s] = readOrderSamples(db, now, { wallet: fakeWallet(W) });
    // 5 万份 + 5 万份：5 万美元 / 10 万份。
    expect(s.price).toBeCloseTo(0.5, 9);
    db.close();
  });

  it("窗口边上的合单：有一行在 30 天里就算，价格仍是整张的均价；窗口外的行不进逐笔层", () => {
    const db = openDb(":memory:");
    const W = 65;
    const now = T + 30 * DAY + 50;
    // 第一笔在窗口起点之前 40 秒，第二笔在窗口里。
    alertOnly(
      db,
      trade({ n: 41, m: 5, ts: T + 10, usd: 20_000, price: 0.4, wallet: W }),
    );
    alertOnly(
      db,
      trade({ n: 42, m: 5, ts: T + 60, usd: 20_000, price: 0.5, wallet: W }),
    );
    settleAsset(db, "95", 1);
    const w = loadWalletRecordLayers(db, fakeWallet(W), now);
    expect(w.layers.fill.settled).toBe(1);
    expect(w.layers.order.settled).toBe(1);
    const [s] = readOrderSamples(db, now, { wallet: fakeWallet(W) });
    expect(s.price).toBeCloseTo(40_000 / 90_000, 9);
    // 整张都在窗口外：不算。
    expect(
      loadWalletRecordLayers(db, fakeWallet(W), T + 31 * DAY).layers.order
        .settled,
    ).toBe(0);
    db.close();
  });

  it("没结算的、载荷坏了的、别的钱包的行不进来；钱包地址大小写不论", () => {
    const db = openDb(":memory:");
    const now = T + 1_000;
    const W = 66;
    alertOnly(
      db,
      trade({ n: 51, m: 6, ts: T, usd: 20_000, price: 0.4, wallet: W }),
    );
    alertOnly(
      db,
      trade({ n: 52, m: 7, ts: T + 10, usd: 20_000, price: 0.4, wallet: W }),
    );
    // 别的钱包的一行，标题里提到了这个地址。
    alertOnly(db, {
      ...trade({
        n: 53,
        m: 6,
        ts: T + 20,
        usd: 20_000,
        price: 0.4,
        wallet: 67,
      }),
      title: `copying ${fakeWallet(W)}`,
    });
    settleAsset(db, "96", 1); // 市场 7 没结算
    const upper = `0x${fakeWallet(W).slice(2).toUpperCase()}`;
    const w = loadWalletRecordLayers(db, upper, now);
    expect(w.wallet).toBe(fakeWallet(W));
    // 窗口里这个钱包的提醒行（含没结算的），不含别的钱包那一行；页面是 0 时不放这一块。
    expect(w.alerts).toBe(2);
    expect(loadWalletRecordLayers(db, fakeWallet(99), now).alerts).toBe(0);
    expect(w.layers.order.settled).toBe(1);
    expect(w.layers.market.settled).toBe(1);
    expect(w.layers.fill.settled).toBe(1);
    // 载荷坏了的一行：合单层的读法跳过它，不抛错（逐笔层的现有函数原样不动，那里照旧）。
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'bad', ?, ?)",
    ).run(`{"proxyWallet":"${fakeWallet(W)}"`, T + 30);
    expect(
      readOrderSamples(db, now, { wallet: fakeWallet(W) }).map((s) => s.market),
    ).toEqual(["0xc96"]);
    expect(readOrderSamples(db, now)).toHaveLength(2);
    db.close();
  });

  it("卖出合单按卖出判：结算价低于均价算命中，市场同价位预期记 1 − 价格", () => {
    const db = openDb(":memory:");
    const now = T + 1_000;
    const W = 68;
    alertOnly(
      db,
      trade({
        n: 61,
        m: 8,
        ts: T,
        usd: 20_000,
        price: 0.7,
        wallet: W,
        side: "SELL",
      }),
    );
    settleAsset(db, "98", 0);
    const w = loadWalletRecordLayers(db, fakeWallet(W), now);
    expect(w.layers.order).toMatchObject({ settled: 1, wins: 1 });
    expect(w.layers.order.implied).toBeCloseTo(0.3, 9);
    db.close();
  });
});

describe("验收 1、4 · 逐笔口径的已发布读数不变", () => {
  it("/record 两组的逐笔层就是 typeSignalRecord；推送的战绩行和改动前同一个函数、同一个数", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    settleAsset(db, "61872865", 1);
    const r = loadAlertRecordLayers(db, DEC03_END);
    expect(r.large.fill).toEqual(
      typeSignalRecord(db, "large", { nowSec: DEC03_END }),
    );
    expect(r.smart.fill).toEqual(
      typeSignalRecord(db, "smart", { nowSec: DEC03_END }),
    );
    expect(r.alerts).toBeGreaterThan(0);
    // 战绩行：样本不足时只写计数，和推送页脚一个写法。
    const w = loadWalletRecordLayers(db, fakeWallet(5), DEC03_END);
    expect(formatRecordLine("钱包", w.layers.fill)).toBe(
      "📐 钱包 30d 信号:4/4 中（样本不足）",
    );
    db.close();
  });

  it("闸门 B 按钱包一次读出来算的逐笔层，和 walletSignalRecord 逐个钱包相同", () => {
    const db = openDb(":memory:");
    const now = T + 2 * DAY;
    seedGateFixture(db, now);
    const report = loadGateB(db, now);
    expect(report.wallets.length).toBeGreaterThan(3);
    for (const w of report.wallets) {
      expect(w.fill).toEqual(walletSignalRecord(db, w.wallet, { nowSec: now }));
    }
    db.close();
  });

  it("窗口天数和推送页脚的战绩一样是 30 天", () => {
    expect(RECORD_LAYER_RULES.windowDays).toBe(30);
  });
});

// ---------------------------------------------------------------------------
// 闸门 B 的夹具：直接写合单、成交、告警和结算（不跑引擎）。

let nextTx = 0;

/** 一张引擎记的合单：每一笔都是一行大额告警，按 rp 结算（rp 为 null 是没结算）。 */
function seedOrder(
  db: DB,
  o: {
    wallet: number;
    m: number;
    fills: { ts: number; usd: number; price: number }[];
    rp: number | null;
    side?: "BUY" | "SELL";
  },
): void {
  const side = o.side ?? "BUY";
  const trades = o.fills.map((f) =>
    trade({
      n: 1_000 + nextTx++,
      m: o.m,
      ts: f.ts,
      usd: f.usd,
      price: f.price,
      wallet: o.wallet,
      side,
    }),
  );
  const usd = trades.reduce((s, t) => s + t.size * t.price, 0);
  const shares = trades.reduce((s, t) => s + t.size, 0);
  const head = trades[0];
  const id = Number(
    db
      .prepare(
        `INSERT INTO orders (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome,
           outcome_index, title, slug, event_slug, first_ts, last_ts, fills, usd, shares, vwap,
           anchored, anchored_usd, state, fired_at, mode, rule_version)
         VALUES (?, NULL, 0, 'root', ?, ?, ?, ?, 'Yes', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'closed', ?, 'shadow', 1)`,
      )
      .run(
        `${head.proxyWallet}:${head.asset}:${side}:${head.timestamp}`,
        head.proxyWallet,
        head.asset,
        side,
        head.conditionId,
        head.title,
        head.slug,
        head.eventSlug,
        head.timestamp,
        trades[trades.length - 1].timestamp,
        trades.length,
        usd,
        shares,
        usd / shares,
        trades.length,
        usd,
        head.timestamp,
      ).lastInsertRowid,
  );
  db.prepare("UPDATE orders SET root_id = ? WHERE id = ?").run(id, id);
  for (const t of trades) {
    const dk = dedupKey(t);
    db.prepare(
      `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, anchored)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(
      dk,
      id,
      id,
      t.timestamp,
      t.size * t.price,
      t.size,
      t.price,
      t.transactionHash,
    );
    const alertId = Number(
      recordAlert(db, "large", dk, JSON.stringify(t), t.timestamp)
        .lastInsertRowid,
    );
    if (o.rp != null) {
      const won = settleWon(side, t.price, o.rp);
      db.prepare(
        `INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at)
         VALUES (?, 1, ?, ?, 0)`,
      ).run(alertId, o.rp, won == null ? null : won ? 1 : 0);
    }
  }
}

/**
 * 120 个钱包各在自己的市场上一张单笔合单（120 个已结算的市场）；钱包 201 一张拆成 6 笔的合单（逐笔
 * 6 个样本、合单 1 个，两层差得最多）；钱包 202 一张两笔的合单，结算价 0.55 落在两笔成交价中间：
 * 0.60 那一笔逐笔判失手，合单均价 0.50 判命中，解释不了。
 */
function seedGateFixture(db: DB, now: number, withOdd = true): void {
  const base = now - 5 * DAY;
  for (let i = 0; i < 120; i++) {
    seedOrder(db, {
      wallet: 300 + i,
      m: 300 + i,
      fills: [{ ts: base + i * 600, usd: 20_000, price: 0.5 }],
      rp: i % 2 === 0 ? 1 : 0,
    });
  }
  seedOrder(db, {
    wallet: 201,
    m: 201,
    fills: [0, 20, 40, 60, 80, 100].map((d) => ({
      ts: base + DAY + d,
      usd: 20_000,
      price: 0.2,
    })),
    rp: 1,
  });
  if (withOdd) {
    seedOrder(db, {
      wallet: 202,
      m: 202,
      fills: [
        { ts: base + 2 * DAY, usd: 20_000, price: 0.4 },
        { ts: base + 2 * DAY + 30, usd: 30_000, price: 0.6 },
      ],
      rp: 0.55,
    });
  }
}

describe("验收 6 · 闸门 B", () => {
  it("空库：还没有数据，三条都不过；并排天数从 openDb 写下的标记算", () => {
    const db = openDb(":memory:");
    const now = Math.floor(Date.now() / 1000);
    const report = loadGateB(db, now);
    expect(report).toMatchObject({
      empty: true,
      markets: 0,
      marketsOk: false,
      wallets: [],
      walletsOk: false,
      unexplained: [],
      allOk: false,
      days: 0,
      daysOk: false,
    });
    expect(report.since).not.toBeNull();
    expect(report.rules).toMatchObject({
      minDays: 30,
      minMarkets: 100,
      topWallets: 20,
      gapSec: DEFAULT_ORDER_ENGINE.gapSec,
    });
    db.close();
  });

  it("没有并排标记：天数是 null（还没开始并排）", () => {
    const db = openDb(":memory:");
    db.prepare("DELETE FROM config WHERE key = ?").run(ORDER_RECORD_SINCE_KEY);
    expect(readOrderRecordSince(db)).toBeNull();
    const report = loadGateB(db, T);
    expect(report.since).toBeNull();
    expect(report.days).toBeNull();
    expect(report.daysOk).toBe(false);
    db.close();
  });

  it("三条读数：并排天数、已结算的市场数、两层差得最多的钱包和解释不了的那一行", () => {
    const db = openDb(":memory:");
    const now = T + 40 * DAY;
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      String(now - 31 * DAY - 100),
      ORDER_RECORD_SINCE_KEY,
    );
    seedGateFixture(db, now);
    const report = loadGateB(db, now);
    expect(report.empty).toBe(false);
    expect(report.days).toBe(31);
    expect(report.daysOk).toBe(true);
    // 122 个市场：120 张单笔、钱包 201、钱包 202。
    expect(report.markets).toBe(122);
    expect(report.marketsOk).toBe(true);
    expect(report.wallets).toHaveLength(20);
    // 钱包 201：逐笔 6 个样本各按 0.2 记预期，合单 1 个；超额差 (1 − 0.2) − 6 × (1 − 0.2)。
    const top = report.wallets[0];
    expect(top.wallet).toBe(fakeWallet(201));
    expect(top.fill).toMatchObject({ settled: 6, wins: 6 });
    expect(top.order).toMatchObject({ settled: 1, wins: 1 });
    expect(top.diff).toBeCloseTo(0.8 - 4.8, 9);
    expect(top.explainable).toBe(true);
    // 钱包 202：0.60 那一笔逐笔判失手，合单判命中。
    const odd = report.wallets.find((w) => w.wallet === fakeWallet(202));
    expect(odd).toMatchObject({ unexplained: 1, explainable: false });
    expect(report.unexplained.map((w) => w.wallet)).toEqual([fakeWallet(202)]);
    expect(report.walletsOk).toBe(false);
    expect(report.allOk).toBe(false);
    // 按差的绝对值从大到小。
    const diffs = report.wallets.map((w) => Math.abs(w.diff));
    expect(diffs).toEqual([...diffs].sort((a, b) => b - a));
    db.close();
  });

  it("都解释得了、市场够、并排满 30 天：三条都过", () => {
    const db = openDb(":memory:");
    const now = T + 40 * DAY;
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      String(now - 30 * DAY),
      ORDER_RECORD_SINCE_KEY,
    );
    seedGateFixture(db, now, false);
    const report = loadGateB(db, now);
    expect(report).toMatchObject({
      days: 30,
      daysOk: true,
      markets: 121,
      marketsOk: true,
      walletsOk: true,
      unexplained: [],
      allOk: true,
    });
    db.close();
  });

  it("市场不到 100 个、并排不满 30 天：那两条不过", () => {
    const db = openDb(":memory:");
    const now = T + 40 * DAY;
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      String(now - 29 * DAY - 10),
      ORDER_RECORD_SINCE_KEY,
    );
    for (let i = 0; i < 99; i++) {
      seedOrder(db, {
        wallet: 500 + i,
        m: 500 + i,
        fills: [{ ts: now - DAY - i * 60, usd: 20_000, price: 0.5 }],
        rp: 1,
      });
    }
    const report = loadGateB(db, now);
    expect(report).toMatchObject({
      days: 29,
      daysOk: false,
      markets: 99,
      marketsOk: false,
      walletsOk: true,
      allOk: false,
    });
    db.close();
  });
});

describe("/record 两组", () => {
  it("大额、聪明钱各算各的；窗口里没有提醒时 alerts 是 0", () => {
    const db = openDb(":memory:");
    const now = T + 1_000;
    expect(loadAlertRecordLayers(db, now)).toMatchObject({
      alerts: 0,
      windowDays: 30,
      large: {
        fill: { settled: 0 },
        order: { settled: 0 },
        market: { settled: 0 },
      },
      smart: {
        fill: { settled: 0 },
        order: { settled: 0 },
        market: { settled: 0 },
      },
    });
    alertOnly(
      db,
      trade({ n: 71, m: 9, ts: T, usd: 20_000, price: 0.4, wallet: 69 }),
      "smart",
    );
    alertOnly(
      db,
      trade({ n: 72, m: 9, ts: T + 30, usd: 20_000, price: 0.4, wallet: 69 }),
      "smart",
    );
    alertOnly(
      db,
      trade({ n: 73, m: 10, ts: T, usd: 20_000, price: 0.4, wallet: 70 }),
      "large",
    );
    settleAsset(db, "99", 1);
    const r = loadAlertRecordLayers(db, now);
    expect(r.alerts).toBe(3);
    expect(r.smart).toMatchObject({
      fill: { settled: 2 },
      order: { settled: 1 },
      market: { settled: 1 },
    });
    // 大额那一笔的市场没结算。
    expect(r.large.order.settled).toBe(0);
    db.close();
  });
});
