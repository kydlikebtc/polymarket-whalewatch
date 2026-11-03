import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import {
  FINE_SPAN_SEC,
  MARKER_CAP,
  collectReplayMarkers,
  fineRange,
  replayRange,
  toReplayTrades,
} from "./marketReplay";
import type { Trade } from "./types";

// 时光机(第二梯队八件套):任一市场重建「价格曲线 × 本站告警 × 结算」时间线。
// 标记价格统一到 outcomeIndex 0 的坐标:二元市场 index 1 按 1−p 精确映射;
// 多结果市场只保留 index 0 并由调用方声明局限。

const T0 = 1_700_000_000;
const CID = "0x" + "c".repeat(64);
let seq = 0;

function seedAlert(db: DB, type: string, payload: Record<string, unknown>) {
  seq++;
  db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
  ).run(type, `k${seq}`, JSON.stringify(payload), T0 + seq);
}

describe("collectReplayMarkers", () => {
  it("单笔(large/smart)按成交时刻;组类(consensus/cohort)按 lastTs;其它市场不进", () => {
    const db = openDb(":memory:");
    seedAlert(db, "smart", {
      proxyWallet: "0xw",
      side: "BUY",
      price: 0.4,
      size: 25_000,
      timestamp: T0 + 100,
      conditionId: CID,
      outcomeIndex: 0,
      outcome: "Yes",
    });
    seedAlert(db, "consensus", {
      conditionId: CID,
      outcome: "Yes",
      outcomeIndex: 0,
      avgBuyPrice: 0.45,
      totalNetUsd: 30_000,
      lastTs: T0 + 200,
      wallets: [],
    });
    seedAlert(db, "large", {
      proxyWallet: "0xw",
      side: "SELL",
      price: 0.5,
      size: 30_000,
      timestamp: T0 + 300,
      conditionId: "0x" + "d".repeat(64),
      outcomeIndex: 0,
      outcome: "Yes",
    });
    const ms = collectReplayMarkers(db, CID, { nowSec: T0 + 1000 });
    expect(ms.length).toBe(2);
    expect(ms.map((m) => m.type)).toEqual(["smart", "consensus"]);
    expect(ms[0].ts).toBe(T0 + 100);
    expect(ms[1].ts).toBe(T0 + 200);
    expect(ms[0].price).toBeCloseTo(0.4);
    expect(ms[1].usd).toBeCloseTo(30_000);
  });

  it("二元市场 index 1 的价格按 1−p 映到 index 0 坐标并标记 mapped", () => {
    const db = openDb(":memory:");
    seedAlert(db, "smart", {
      proxyWallet: "0xw",
      side: "BUY",
      price: 0.3,
      size: 25_000,
      timestamp: T0 + 100,
      conditionId: CID,
      outcomeIndex: 1,
      outcome: "No",
    });
    const ms = collectReplayMarkers(db, CID, {
      nowSec: T0 + 1000,
      outcomeCount: 2,
    });
    expect(ms.length).toBe(1);
    expect(ms[0].price).toBeCloseTo(0.7);
    expect(ms[0].mappedFromOtherSide).toBe(true);
  });

  it("多结果市场只保留 index 0(复数结果没有 1−p 等价,不硬造)", () => {
    const db = openDb(":memory:");
    seedAlert(db, "smart", {
      proxyWallet: "0xw",
      side: "BUY",
      price: 0.3,
      size: 25_000,
      timestamp: T0 + 100,
      conditionId: CID,
      outcomeIndex: 2,
      outcome: "C",
    });
    const ms = collectReplayMarkers(db, CID, {
      nowSec: T0 + 1000,
      outcomeCount: 3,
    });
    expect(ms).toEqual([]);
  });
});

describe("replayRange", () => {
  it("有告警:首告警前推 4h;无告警:近 48h。收盘市场截到结算后 2h", () => {
    const now = T0 + 100_000;
    const withAlerts = replayRange([{ ts: T0 + 10_000 }], now, {
      closed: false,
      endDateSec: null,
    });
    expect(withAlerts.startTs).toBe(T0 + 10_000 - 4 * 3600);
    expect(withAlerts.endTs).toBe(now);

    const empty = replayRange([], now, { closed: false, endDateSec: null });
    expect(empty.startTs).toBe(now - 48 * 3600);

    const closed = replayRange([{ ts: T0 }], now, {
      closed: true,
      endDateSec: T0 + 20_000,
    });
    expect(closed.endTs).toBe(T0 + 20_000 + 2 * 3600);
  });
});

describe("collectReplayMarkers · newest(近 7 天视图)", () => {
  it("超过上限时默认留最早的,newest 留最新的;两种输出都是升序", () => {
    const db = openDb(":memory:");
    const base = seq;
    for (let i = 0; i < MARKER_CAP + 5; i++) {
      seedAlert(db, "large", {
        proxyWallet: "0xw",
        side: "BUY",
        price: 0.5,
        size: 20_000,
        timestamp: T0 + 10 * i,
        conditionId: CID,
        outcomeIndex: 0,
        outcome: "Yes",
      });
    }
    const opts = { nowSec: T0 + base + MARKER_CAP + 100 };
    const oldest = collectReplayMarkers(db, CID, opts);
    const newest = collectReplayMarkers(db, CID, { ...opts, newest: true });
    expect(oldest).toHaveLength(MARKER_CAP);
    expect(newest).toHaveLength(MARKER_CAP);
    expect(oldest[0].ts).toBe(T0);
    expect(newest[0].ts).toBe(T0 + 50);
    expect(newest[newest.length - 1].ts).toBe(T0 + 10 * (MARKER_CAP + 4));
    for (const ms of [oldest, newest]) {
      for (let i = 1; i < ms.length; i++) {
        expect(ms[i].ts).toBeGreaterThanOrEqual(ms[i - 1].ts);
      }
    }
  });
});

describe("fineRange", () => {
  const now = T0 + 30 * 86_400;

  it("未收盘:[现在 − 7 天, 现在]", () => {
    expect(fineRange(now, { closed: false, endDateSec: null })).toEqual({
      startTs: now - FINE_SPAN_SEC,
      endTs: now,
    });
    // 已过结束时间但还没收盘:照样到现在
    expect(
      fineRange(now, { closed: false, endDateSec: now - 10 * 86_400 }),
    ).toEqual({ startTs: now - FINE_SPAN_SEC, endTs: now });
  });

  it("7 天内收盘:截到结算后 2h;没有结束时间就到现在", () => {
    expect(
      fineRange(now, { closed: true, endDateSec: now - 3 * 86_400 }),
    ).toEqual({
      startTs: now - FINE_SPAN_SEC,
      endTs: now - 3 * 86_400 + 2 * 3600,
    });
    expect(fineRange(now, { closed: true, endDateSec: null })).toEqual({
      startTs: now - FINE_SPAN_SEC,
      endTs: now,
    });
  });

  it("收盘早于 7 天前(剩不到 1 小时可画):没有近 7 天视图", () => {
    expect(
      fineRange(now, { closed: true, endDateSec: now - 9 * 86_400 }),
    ).toBeNull();
    // 结算后 2h 落在窗口里还剩 59 分钟:也不给
    expect(
      fineRange(now, {
        closed: true,
        endDateSec: now - FINE_SPAN_SEC - 2 * 3600 + 59 * 60,
      }),
    ).toBeNull();
    // 剩整 1 小时:给
    expect(
      fineRange(now, {
        closed: true,
        endDateSec: now - FINE_SPAN_SEC - 2 * 3600 + 3600,
      }),
    ).not.toBeNull();
  });
});

describe("toReplayTrades", () => {
  const trade = (over: Partial<Trade>): Trade => ({
    proxyWallet: "0xw",
    side: "BUY",
    asset: "tok0",
    conditionId: CID,
    size: 20_000,
    price: 0.6,
    timestamp: T0 + 100,
    title: "t",
    slug: "s",
    eventSlug: "e",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: "0xtx",
    ...over,
  });
  const win = { outcomeCount: 2, startTs: T0, endTs: T0 + 1000 };

  it("index 0 原样;二元 index 1 按 1−p 映射并标记;金额用映射前的价;升序", () => {
    const got = toReplayTrades(
      [
        trade({
          timestamp: T0 + 300,
          side: "SELL",
          outcome: "No",
          outcomeIndex: 1,
          asset: "tok1",
          price: 0.25,
          size: 80_000,
          transactionHash: "0xb",
        }),
        trade({ timestamp: T0 + 200, transactionHash: "0xa" }),
      ],
      win,
    );
    expect(got).toEqual([
      {
        ts: T0 + 200,
        side: "BUY",
        price: 0.6,
        usd: 12_000,
        outcome: "Yes",
        mappedFromOtherSide: false,
      },
      {
        ts: T0 + 300,
        side: "SELL",
        price: 0.75,
        usd: 20_000,
        outcome: "No",
        mappedFromOtherSide: true,
      },
    ]);
  });

  it("窗口外的、多结果市场的其它边、价格或份额不合法的、同一笔重复的都不画", () => {
    const got = toReplayTrades(
      [
        trade({ timestamp: T0 - 1, transactionHash: "0xold" }),
        trade({ timestamp: T0 + 1001, transactionHash: "0xnew" }),
        trade({ outcomeIndex: 2, outcome: "C", transactionHash: "0xc" }),
        trade({ price: 0, transactionHash: "0xz" }),
        trade({ size: 0, transactionHash: "0xs" }),
        trade({ transactionHash: "0xdup" }),
        trade({ transactionHash: "0xdup" }),
      ],
      { ...win, outcomeCount: 3 },
    );
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ ts: T0 + 100, mappedFromOtherSide: false });
  });
});
