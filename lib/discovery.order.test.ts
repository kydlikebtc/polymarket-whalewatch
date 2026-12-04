import { readFileSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  collectFirehoseEvidence,
  compareInsiderByOrder,
  compareSplitterByOrder,
  detectInsiderPending,
  detectSplitterEvidence,
  ORDER_COMPARE_KEEP_DAYS,
  readOrderCompareReport,
  recordOrderCompare,
  type DiscoveryOrderCompare,
} from "./discovery";
import { DEFAULT_ORDER_ENGINE, setOrderEngineConfig } from "./orders/config";
import {
  HEAVY_WINDOW_ROUNDS,
  HEAVY_WINDOW_T0,
  heavyWindowSmart,
  heavyWindowTrades,
  replayHeavyWindowDiscovery,
} from "./orders/fixtures/heavyWindow";
import type { SmartTag } from "./smartWallets";
import type { Trade } from "./types";

// 发现通道按合单的并列读数(拆单聚合 P23,验收 5):证据表和入池判定的结果和改动前相同;一张
// 3 万拆成 5 笔的买入,按单笔过了拆单、按合单没过,出现在对照卡片的「只有按单笔才过」里。

const RULE = { gapSec: 120, maxSpanSec: 600 };
const NOW = 1_795_000_000;
const dbs: DB[] = [];
const fresh = (): DB => {
  const db = openDb(":memory:");
  dbs.push(db);
  return db;
};
afterEach(() => {
  dbs.splice(0).forEach((db) => db.close());
  vi.restoreAllMocks();
});

let tx = 0;
const trade = (o: {
  wallet: string;
  cid?: string;
  outcome?: 0 | 1;
  ts: number;
  usd: number;
  price: number;
  side?: "BUY" | "SELL";
}): Trade => {
  const outcome = o.outcome ?? 0;
  const cid = o.cid ?? "0xc0ffee";
  return {
    proxyWallet: o.wallet,
    side: o.side ?? "BUY",
    asset: `${cid}-${outcome}`,
    conditionId: cid,
    size: o.usd / o.price,
    price: o.price,
    timestamp: o.ts,
    title: "Split order market",
    slug: "split-order-market",
    eventSlug: "split-order-event",
    outcome: outcome === 0 ? "Yes" : "No",
    outcomeIndex: outcome,
    transactionHash: `0xd${String(++tx).padStart(63, "0")}`,
  };
};

const SPLITTER = "0x" + "5".repeat(40);
const INSIDER = "0x" + "6".repeat(40);
const POOL = "0x" + "7".repeat(40);
const smart = new Map<string, SmartTag>([
  [POOL, { score: 80, winRate: 0.6, netPnl: 1e5, isWhitelist: true }],
]);

/** 一张 3 万拆成 5 笔(各 6 千,相邻 30 秒)。 */
const split30k = (wallet: string, t0: number): Trade[] =>
  [0, 1, 2, 3, 4].map((k) =>
    trade({ wallet, ts: t0 + k * 30, usd: 6_000, price: 0.4 }),
  );

const keys = (rows: { address: string; conditionId: string }[]) =>
  rows.map((r) => `${r.address}:${r.conditionId}`).sort();

describe("证据表和入池判定不变", () => {
  it("同一段成交流按引擎节奏回放 12 轮:证据表逐行等于改动前(88aa86f)跑出来的金样", async () => {
    const db = fresh();
    await replayHeavyWindowDiscovery(db);
    const rows = db
      .prepare(
        "SELECT * FROM wallet_candidates ORDER BY address, channel, condition_id",
      )
      .all();
    const golden = JSON.parse(
      readFileSync(
        join(__dirname, "orders/fixtures/heavyWindow.evidence.golden.json"),
        "utf8",
      ),
    ) as unknown[];
    expect(golden.length).toBeGreaterThan(20);
    expect(JSON.parse(JSON.stringify(rows))).toEqual(golden);
    // 并列读数照常写了,只是不进证据表。
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM discovery_order_compare")
      .get() as { n: number };
    expect(n.n).toBeGreaterThan(0);
  });

  it("按单笔的那一半和现有检测器逐轮相同;拆单按合单判过的一定按单笔也判过", () => {
    const trades = heavyWindowTrades();
    const pool = heavyWindowSmart();
    let splitterSeen = 0;
    let insiderSeen = 0;
    for (let i = 0; i < HEAVY_WINDOW_ROUNDS; i++) {
      const nowSec = HEAVY_WINDOW_T0 + i * 300;
      const win = trades.filter(
        (t) => t.timestamp <= nowSec && t.timestamp > nowSec - 6 * 3600,
      );
      const sp = compareSplitterByOrder(win, RULE);
      expect(keys(sp.filter((r) => r.byFill))).toEqual(
        keys(detectSplitterEvidence(win, pool)),
      );
      for (const r of sp) if (r.byOrder) expect(r.byFill).toBe(true);
      const ins = compareInsiderByOrder(win, pool, RULE);
      expect(keys(ins.filter((r) => r.byFill))).toEqual(
        keys(detectInsiderPending(win, pool)),
      );
      splitterSeen += sp.length;
      insiderSeen += ins.length;
    }
    expect(splitterSeen).toBeGreaterThan(0);
    expect(insiderSeen).toBeGreaterThan(0);
  });

  it("并列读数这一步出错:证据照写,返回值照旧", async () => {
    const db = fresh();
    db.exec("DROP TABLE discovery_order_compare");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await collectFirehoseEvidence(
      db,
      split30k(SPLITTER, NOW - 600),
      smart,
      { nowSec: NOW, groups: [], agesFetcher: async () => ({}) },
    );
    expect(r).toEqual({ evidence: 1, inserted: 1 });
    expect(db.prepare("SELECT channel FROM wallet_candidates").all()).toEqual([
      { channel: "splitter" },
    ]);
    expect(err).toHaveBeenCalledWith(
      "[discovery] order compare failed",
      expect.anything(),
    );
  });
});

describe("验收 5:一张 3 万拆成 5 笔", () => {
  it("按单笔过了拆单、按合单没过,出现在「只有按单笔才过」里;证据照旧写", async () => {
    const db = fresh();
    vi.spyOn(console, "log").mockImplementation(() => {});
    const trades = [
      ...split30k(SPLITTER, NOW - 600),
      // 名单外钱包的一张 6,000 拆成 2 笔(各 3,000,70¢):按单笔不过内幕,按合单过。只有 2 笔,
      // 拆单通道两种判法都不过(拆单要至少 3 笔)。
      ...[0, 1].map((k) =>
        trade({
          wallet: INSIDER,
          cid: "0xbeef",
          ts: NOW - 900 + k * 20,
          usd: 3_000,
          price: 0.7,
        }),
      ),
    ];
    await collectFirehoseEvidence(db, trades, smart, {
      nowSec: NOW,
      groups: [],
      agesFetcher: async () => ({}),
    });
    expect(
      db.prepare("SELECT address, channel FROM wallet_candidates").all(),
    ).toEqual([{ address: SPLITTER, channel: "splitter" }]);

    const rows = db
      .prepare(
        `SELECT address, channel, by_fill, by_order, fills, orders, avg_fill_usd, avg_order_usd
           FROM discovery_order_compare ORDER BY channel`,
      )
      .all();
    expect(rows).toEqual([
      {
        address: INSIDER,
        channel: "insider",
        by_fill: 0,
        by_order: 1,
        fills: 2,
        orders: 1,
        avg_fill_usd: 3_000,
        avg_order_usd: 6_000,
      },
      {
        address: SPLITTER,
        channel: "splitter",
        by_fill: 1,
        by_order: 0,
        fills: 5,
        orders: 1,
        avg_fill_usd: 6_000,
        avg_order_usd: 30_000,
      },
    ]);

    const report = readOrderCompareReport(db, NOW);
    expect(report.windowDays).toBe(30);
    expect(report.rule).toEqual({
      gapSec: DEFAULT_ORDER_ENGINE.gapSec,
      maxSpanSec: DEFAULT_ORDER_ENGINE.maxSpanSec,
    });
    expect(report.since).toBe(NOW);
    expect(report.channels).toEqual([
      { channel: "splitter", byFill: 1, byOrder: 0, both: 0 },
      { channel: "insider", byFill: 0, byOrder: 1, both: 0 },
    ]);
    expect(report.fillOnly).toEqual([
      {
        address: SPLITTER,
        channel: "splitter",
        conditionId: "0xc0ffee",
        title: "Split order market",
        slug: "split-order-market",
        outcome: "Yes",
        fills: 5,
        orders: 1,
        avgFillUsd: 6_000,
        avgOrderUsd: 30_000,
        ts: NOW - 600 + 120,
      },
    ]);
  });

  it("相邻两笔隔得比合单间隔远:按合单也是 5 张,两种都过", () => {
    const trades = [0, 1, 2, 3, 4].map((k) =>
      trade({ wallet: SPLITTER, ts: NOW + k * 600, usd: 6_000, price: 0.4 }),
    );
    expect(compareSplitterByOrder(trades, RULE)).toMatchObject([
      { byFill: true, byOrder: true, fills: 5, orders: 5 },
    ]);
  });

  it("切合单的规则缺省读合单引擎的配置", async () => {
    const db = fresh();
    vi.spyOn(console, "log").mockImplementation(() => {});
    setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, gapSec: 20 }, NOW);
    await collectFirehoseEvidence(db, split30k(SPLITTER, NOW - 600), smart, {
      nowSec: NOW,
      groups: [],
      agesFetcher: async () => ({}),
    });
    // 间隔 30 秒 > 20 秒:5 笔切成 5 张,每张 6 千,按合单也过。
    expect(
      db
        .prepare(
          "SELECT by_fill, by_order, orders FROM discovery_order_compare",
        )
        .get(),
    ).toEqual({ by_fill: 1, by_order: 1, orders: 5 });
  });

  it("池内钱包:拆单照记,内幕不记(内幕只看名单外)", () => {
    const trades = [
      ...split30k(POOL, NOW),
      trade({ wallet: POOL, cid: "0xbeef", ts: NOW, usd: 8_000, price: 0.7 }),
    ];
    expect(compareSplitterByOrder(trades, RULE).map((r) => r.address)).toEqual([
      POOL,
    ]);
    expect(compareInsiderByOrder(trades, smart, RULE)).toEqual([]);
  });

  it("内幕按合单看合单均价是否在价带里:一笔 6 千在 70¢,同一张里还有一笔 3 万在 98¢", () => {
    // 合单均价 36,000 / (6,000/0.7 + 30,000/0.98) ≈ 91.9¢,出了 50¢–90¢ 的价带。
    const trades = [
      trade({ wallet: INSIDER, ts: NOW, usd: 6_000, price: 0.7 }),
      trade({ wallet: INSIDER, ts: NOW + 30, usd: 30_000, price: 0.98 }),
    ];
    expect(compareInsiderByOrder(trades, smart, RULE)).toMatchObject([
      { byFill: true, byOrder: false, fills: 2, orders: 1 },
    ]);
  });
});

describe("写入:旗子只升不降,读数跟严格更新的观察走,30 天前的清掉", () => {
  const row = (o: Partial<DiscoveryOrderCompare>): DiscoveryOrderCompare => ({
    address: SPLITTER,
    channel: "splitter",
    conditionId: "0xc0ffee",
    byFill: true,
    byOrder: false,
    fills: 5,
    orders: 1,
    avgFillUsd: 6_000,
    avgOrderUsd: 30_000,
    ts: NOW - 100,
    title: "Split order market",
    slug: "split-order-market",
    outcome: "Yes",
    ...o,
  });
  const read = (db: DB) =>
    db
      .prepare(
        "SELECT by_fill, by_order, fills, orders, evidence_ts, first_seen, last_seen FROM discovery_order_compare",
      )
      .all();

  it("同一时刻的观察(窗口滑走老成交)不改读数;更新的观察才改;旗子一直留着", () => {
    const db = fresh();
    recordOrderCompare(db, [row({ byOrder: true })], NOW);
    recordOrderCompare(
      db,
      [row({ byOrder: false, fills: 3, avgFillUsd: 6_000 })],
      NOW + 300,
    );
    expect(read(db)).toEqual([
      {
        by_fill: 1,
        by_order: 1,
        fills: 5,
        orders: 1,
        evidence_ts: NOW - 100,
        first_seen: NOW,
        last_seen: NOW + 300,
      },
    ]);
    recordOrderCompare(
      db,
      [row({ byFill: false, fills: 7, orders: 2, ts: NOW + 200 })],
      NOW + 600,
    );
    expect(read(db)).toEqual([
      {
        by_fill: 1,
        by_order: 1,
        fills: 7,
        orders: 2,
        evidence_ts: NOW + 200,
        first_seen: NOW,
        last_seen: NOW + 600,
      },
    ]);
  });

  it("最后一笔买入在 30 天以前的行,下一次写的时候清掉;卡片也只数 30 天以内的", () => {
    const db = fresh();
    const old = NOW - ORDER_COMPARE_KEEP_DAYS * 86_400 - 1;
    recordOrderCompare(
      db,
      [row({ ts: old }), row({ conditionId: "0xnew", ts: NOW - 10 })],
      NOW - 20 * 86_400,
    );
    expect(readOrderCompareReport(db, NOW).channels[0]).toEqual({
      channel: "splitter",
      byFill: 1,
      byOrder: 0,
      both: 0,
    });
    recordOrderCompare(db, [], NOW);
    expect(
      db.prepare("SELECT condition_id FROM discovery_order_compare").all(),
    ).toEqual([{ condition_id: "0xnew" }]);
  });

  it("空表:三个数都是 0,since 是 null", () => {
    const db = fresh();
    const r = readOrderCompareReport(db, NOW);
    expect(r.since).toBeNull();
    expect(r.fillOnly).toEqual([]);
    expect(r.channels.map((c) => c.byFill + c.byOrder + c.both)).toEqual([
      0, 0,
    ]);
  });
});
