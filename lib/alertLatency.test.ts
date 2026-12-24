import { describe, expect, it, vi } from "vitest";
import { openDb } from "./db";
import {
  fmtLatency,
  latencyKindOf,
  pruneAlertLatency,
  quantile,
  readLatency,
  recordLatency,
} from "./alertLatency";
import { runAlertCycle } from "./alertEngine";
import { DEFAULT_CONDITIONS } from "./alertConditions";
import type { Trade } from "./types";

const NOW = 1_766_000_000;

describe("alert_latency", () => {
  it("分位数按最近秩", () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(quantile([5], 0.9)).toBe(5);
  });

  it("同一条提醒同一个出口只记一次；坏数不记；从不抛错", () => {
    const db = openDb(":memory:");
    const base = {
      alertKey: "k",
      kind: "large" as const,
      outlet: "telegram" as const,
      tradeTs: NOW - 10,
      seenAt: NOW - 4,
      sentAt: NOW,
    };
    recordLatency(db, base);
    recordLatency(db, { ...base, sentAt: NOW + 50 });
    recordLatency(db, { ...base, outlet: "discord" });
    recordLatency(db, { ...base, alertKey: "nan", tradeTs: NaN });
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM alert_latency").get() as {
          n: number;
        }
      ).n,
    ).toBe(2);
    db.close();
    expect(() => recordLatency(db, base)).not.toThrow();
  });

  it("读数：三类分开，延迟档单独一行不进实时；没样本的类别 n = 0", () => {
    const db = openDb(":memory:");
    for (let i = 1; i <= 10; i++) {
      recordLatency(db, {
        alertKey: `L${i}`,
        kind: "large",
        outlet: "telegram",
        tradeTs: NOW - 100 - i,
        seenAt: NOW - 100 - i + 3,
        sentAt: NOW - 100,
      });
    }
    recordLatency(db, {
      alertKey: "D1",
      kind: "large",
      outlet: "discord",
      tradeTs: NOW - 4000,
      seenAt: NOW - 3995,
      sentAt: NOW - 400,
      delayed: true,
    });
    recordLatency(db, {
      alertKey: "O1",
      kind: "order",
      outlet: "telegram",
      tradeTs: NOW - 60,
      seenAt: null,
      sentAt: NOW - 30,
    });
    // 窗口外
    recordLatency(db, {
      alertKey: "old",
      kind: "smart",
      outlet: "telegram",
      tradeTs: NOW - 9 * 86400,
      seenAt: null,
      sentAt: NOW - 8 * 86400,
    });
    const r = readLatency(db, NOW);
    const by = Object.fromEntries(r.lines.map((l) => [l.key, l]));
    expect(by.large.n).toBe(10);
    expect(by.large.totalP50).toBe(5);
    expect(by.large.totalP90).toBe(9);
    expect(by.large.readP50).toBe(3);
    expect(by.large.sendP50).toBe(2);
    expect(by.smart.n).toBe(0);
    expect(by.smart.totalP50).toBeNull();
    expect(by.order).toMatchObject({ n: 1, totalP50: 30, readP50: null });
    expect(by.delayed).toMatchObject({ n: 1, totalP50: 3600 });
    // 近 24 小时单独一份：窗口外 24 小时的不算，7 天那份照旧。
    recordLatency(db, {
      alertKey: "S-3d",
      kind: "smart",
      outlet: "telegram",
      tradeTs: NOW - 3 * 86400 - 120,
      seenAt: null,
      sentAt: NOW - 3 * 86400,
    });
    recordLatency(db, {
      alertKey: "S-1h",
      kind: "smart",
      outlet: "telegram",
      tradeTs: NOW - 3600 - 8,
      seenAt: null,
      sentAt: NOW - 3600,
    });
    const smart = readLatency(db, NOW).lines.find((l) => l.key === "smart")!;
    expect(smart).toMatchObject({ n: 2, totalP90: 120 });
    expect(smart.day).toMatchObject({ n: 1, totalP50: 8 });
    expect(
      r.byOutlet.map((o) => `${o.outlet}/${o.kind}/${o.delayed}/${o.n}`),
    ).toEqual([
      "discord/large/true/1",
      "telegram/large/false/10",
      "telegram/order/false/1",
    ]);
    expect(r.firstSentAt).toBe(NOW - 8 * 86400);
    expect(pruneAlertLatency(db, NOW + 83 * 86400)).toBe(1);
  });

  it("Discord 事件归类；格式化", () => {
    expect(latencyKindOf({ kind: "large" })).toBe("large");
    // 名单内钱包的逐笔大额和 Telegram 一样归聪明钱。
    expect(latencyKindOf({ kind: "large", smart: true })).toBe("smart");
    expect(latencyKindOf({ kind: "large", order: { rootId: 1 } })).toBe(
      "order",
    );
    expect(latencyKindOf({ kind: "consensus" })).toBeNull();
    expect(fmtLatency(null)).toBe("—");
    expect(fmtLatency(8)).toBe("8 秒");
    expect(fmtLatency(72)).toBe("1 分 12 秒");
    expect(fmtLatency(3720)).toBe("1 小时 2 分");
  });
});

describe("逐笔提醒发出时记一行", () => {
  const mk = (over: Partial<Trade> = {}): Trade =>
    ({
      transactionHash: "0xtx",
      asset: "a1",
      proxyWallet: "0xW",
      side: "BUY",
      size: 100000,
      price: 0.5,
      timestamp: NOW - 20,
      title: "M",
      slug: "s",
      eventSlug: "e",
      outcome: "Yes",
      outcomeIndex: 0,
      conditionId: "0xc",
      ...over,
    }) as Trade;

  it("发出去的一组记一行（成交取组里最后一笔），没发的不记", async () => {
    const db = openDb(":memory:");
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        mk({ transactionHash: "0x1", timestamp: NOW - 30 }),
        mk({ transactionHash: "0x2", timestamp: NOW - 20 }),
      ],
      conditions: { ...DEFAULT_CONDITIONS, minUsd: 10000 },
      getAges: async () => ({}),
      send: vi.fn().mockResolvedValue(undefined),
      minTimestamp: 0,
      nowSec: NOW,
    });
    const rows = db.prepare("SELECT * FROM alert_latency").all() as Record<
      string,
      number | string
    >[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "large",
      outlet: "telegram",
      trade_ts: NOW - 20,
      delayed: 0,
    });
    expect(rows[0].seen_at).toBeGreaterThanOrEqual(NOW);
    expect(rows[0].sent_at).toBeGreaterThanOrEqual(rows[0].seen_at as number);
    expect(rows[0].alert_id).toBeTypeOf("number");

    const db2 = openDb(":memory:");
    await runAlertCycle({
      db: db2,
      fetchTrades: async () => [mk()],
      conditions: { ...DEFAULT_CONDITIONS, minUsd: 10000 },
      getAges: async () => ({}),
      send: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("400"), { permanent: true }),
        ),
      minTimestamp: 0,
      nowSec: NOW,
    }).catch(() => {});
    expect(
      (
        db2.prepare("SELECT COUNT(*) n FROM alert_latency").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
  });
});
