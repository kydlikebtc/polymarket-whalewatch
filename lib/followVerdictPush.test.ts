import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { runAlertCycle } from "./alertEngine";
import { DEFAULT_CONDITIONS } from "./alertConditions";
import { formatLargeTradeAlert } from "./alert";
import { composeDiscordAlert } from "./discordMessages";
import {
  annotateVerdicts,
  FollowVerdictPass,
  getVerdictPush,
  orderVerdictLine,
  readAlertVerdicts,
  setVerdictPush,
  THRESHOLDS_KEY,
  verdictLinesFor,
  verdictPushGate,
  verdictPushLine,
  VERDICT_MIN_MARKETS,
  type VerdictRecord,
} from "./followVerdict";
import { PUSH_GATE_MIN_MARKETS } from "./followVerdictGate";
import { OrderQuoteReader } from "./orders/quotes";
import {
  matchWatchRule,
  WatchRuleInput,
  type WatchRule,
} from "./notifications";
import type { Trade } from "./types";

const NOW = 1_766_000_000;

const mk = (over: Partial<Trade> = {}): Trade =>
  ({
    transactionHash: "0xtx",
    asset: "a1",
    proxyWallet: "0x" + "a".repeat(40),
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

/** 门槛冻结成下限 1¢、上限 3¢；大额同类 40 个市场、回报为正。 */
function primed(db: DB) {
  db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
    THRESHOLDS_KEY,
    JSON.stringify({
      version: 1,
      lower: 1,
      upper: 3,
      derivedAt: NOW - 86_400,
      rows: 80,
      markets: 40,
      overall: 0.02,
      buckets: [],
    }),
  );
  for (let i = 0; i < 40; i++) {
    const cid = `0xh${i}`;
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(cid, JSON.stringify({ feesEnabled: false }), NOW);
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
        )
        .run(
          `h${i}`,
          JSON.stringify({ conditionId: cid, side: "BUY", price: 0.5 }),
          NOW - 864_000,
        ).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, price_5m, resolved, resolution_price) VALUES (?, 0.5, 1, ?)",
    ).run(id, i % 5 < 3 ? 1 : 0);
  }
}

describe("推送里的那一行", () => {
  it("档位和追价；不评不出", () => {
    expect(verdictPushLine({ verdict: "follow", chaseCents: 1 })).toBe(
      "🧭 跟单参考：可跟 · 现价比鲸鱼均价贵 1¢",
    );
    expect(verdictPushLine({ verdict: "pricey", chaseCents: 2.5 })).toBe(
      "🧭 跟单参考：贵了 · 现价比鲸鱼均价贵 2.5¢",
    );
    expect(verdictPushLine({ verdict: "follow", chaseCents: -0.5 })).toBe(
      "🧭 跟单参考：可跟 · 现价比鲸鱼均价便宜 0.5¢",
    );
    expect(verdictPushLine({ verdict: "avoid", chaseCents: 0 })).toBe(
      "🧭 跟单参考：别追 · 现价与鲸鱼均价持平",
    );
    expect(verdictPushLine({ verdict: "none", chaseCents: 1 })).toBeNull();
  });

  it("开关默认关，改动记进 switch_log", () => {
    const db = openDb(":memory:");
    expect(getVerdictPush(db)).toBe(false);
    setVerdictPush(db, true);
    expect(getVerdictPush(db)).toBe(true);
    const log = db
      .prepare("SELECT key, from_value, to_value FROM switch_log")
      .all();
    expect(log).toEqual([
      { key: "verdict_push", from_value: "关", to_value: "开" },
    ]);
  });

  it("四种出口的样子：Telegram 大额、合单根（经 formatLargeTradeAlert）、Discord 卡片", () => {
    const line = "🧭 跟单参考：可跟 · 现价比鲸鱼均价贵 1¢";
    const off = formatLargeTradeAlert(mk(), null, null, { lagSec: 90 });
    const on = formatLargeTradeAlert(mk(), null, null, {
      lagSec: 90,
      verdictLine: line,
    });
    expect(on).toBe(off.replace(/(成交于[^\n]*)/, `$1\n${line}`));
    const ctx = { emittedAt: NOW, publicUrl: "https://x", url: null };
    const p = { side: "BUY", outcome: "Yes", price: 0.5, title: "M" };
    const base = {
      kind: "large" as const,
      smart: false,
      usd: 50000,
      walletCount: 1,
      wallets: ["0xw"],
    };
    const dOff = composeDiscordAlert(p, base, ctx);
    expect(composeDiscordAlert(p, { ...base, verdictLine: null }, ctx)).toBe(
      dOff,
    );
    const dOn = composeDiscordAlert(p, { ...base, verdictLine: line }, ctx);
    expect(dOn).toContain(`\n\n${line}\n\n`);
    expect(dOn.replace(`${line}\n\n`, "")).toBe(dOff);
  });
});

describe("提醒循环推送前下结论（T10）", () => {
  it("开着：消息多一行、每笔成交各落一条结论；关着：消息不变、不读盘口", async () => {
    const db = openDb(":memory:");
    primed(db);
    const reads: string[] = [];
    const pass = new FollowVerdictPass(
      db,
      new OrderQuoteReader(async (asset) => {
        reads.push(asset);
        return { asks: [{ price: 0.505, size: 10_000 }], bids: [] };
      }),
      { waitMs: 200 },
    );
    const trades = [
      mk({ transactionHash: "0x1", timestamp: NOW - 30 }),
      mk({ transactionHash: "0x2", timestamp: NOW - 20, price: 0.51 }),
    ];
    const sent: string[] = [];
    await runAlertCycle({
      db,
      fetchTrades: async () => trades,
      conditions: { ...DEFAULT_CONDITIONS, minUsd: 10000 },
      getAges: async () => ({}),
      send: async (text: string) => {
        sent.push(text);
      },
      minTimestamp: 0,
      nowSec: NOW,
      verdicts: pass,
      sendMinGapMs: 0,
    });
    expect(reads).toEqual(["a1"]);
    expect(sent).toHaveLength(1);
    // 组均价 50.5¢，卖一 50.5¢：持平，钱包没评分、同类为正 → 可跟。
    expect(sent[0]).toContain("🧭 跟单参考：可跟 · 现价与鲸鱼均价持平");
    const ids = (
      db
        .prepare(
          "SELECT id FROM alerts WHERE dedup_key NOT LIKE 'h%' ORDER BY id",
        )
        .all() as { id: number }[]
    ).map((r) => r.id);
    expect(ids).toHaveLength(2);
    const v = readAlertVerdicts(db, ids);
    expect(v.get(ids[0])).toMatchObject({ verdict: "follow", chaseCents: 0.5 });
    expect(v.get(ids[1])).toMatchObject({
      verdict: "follow",
      chaseCents: -0.5,
    });

    const db2 = openDb(":memory:");
    primed(db2);
    const sent2: string[] = [];
    await runAlertCycle({
      db: db2,
      fetchTrades: async () => trades,
      conditions: { ...DEFAULT_CONDITIONS, minUsd: 10000 },
      getAges: async () => ({}),
      send: async (text: string) => {
        sent2.push(text);
      },
      minTimestamp: 0,
      nowSec: NOW,
      sendMinGapMs: 0,
    });
    expect(sent2[0]).toBe(
      // 成交不到 1 分钟没有「成交于」行：那一行自成一段。
      sent[0].replace("\n\n🧭 跟单参考：可跟 · 现价与鲸鱼均价持平", ""),
    );
    expect(
      db2.prepare("SELECT COUNT(*) AS n FROM follow_verdicts").get(),
    ).toEqual({ n: 0 });
  });

  it("读盘口出错或预算用完：照发、不带那一行", async () => {
    const db = openDb(":memory:");
    primed(db);
    const pass = new FollowVerdictPass(
      db,
      new OrderQuoteReader(async () => {
        throw new Error("boom");
      }),
      { waitMs: 200 },
    );
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: { ...DEFAULT_CONDITIONS, minUsd: 10000 },
      getAges: async () => ({}),
      send,
      minTimestamp: 0,
      nowSec: NOW,
      verdicts: pass,
      sendMinGapMs: 0,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0][0])).not.toContain("跟单参考");
  });
});

describe("Discord 和合单读已有的结论", () => {
  it("开关关着什么都不读；开着给已有结论的行", () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO follow_verdicts (subject, version, kind, alert_id, root_id, condition_id, asset, verdict, reasons, ask, vwap, chase_cents, created_at)
       VALUES ('alert:7', 1, 'large', 7, NULL, '0xc', 'a', 'pricey', '[]', 0.52, 0.5, 2, ?),
              ('alert:8', 1, 'large', 8, NULL, '0xc', 'a', 'none', '[]', NULL, 0.5, NULL, ?),
              ('order:3', 1, 'order', NULL, 3, '0xc', 'a', 'avoid', '[]', 0.6, 0.5, 10, ?)`,
    ).run(NOW, NOW, NOW);
    expect(verdictLinesFor(db, [7, 8]).size).toBe(0);
    expect(orderVerdictLine(db, 3)).toBeUndefined();
    setVerdictPush(db, true);
    const lines = verdictLinesFor(db, [7, 8, 9]);
    expect([...lines]).toEqual([
      [7, "🧭 跟单参考：贵了 · 现价比鲸鱼均价贵 2¢"],
    ]);
    expect(orderVerdictLine(db, 3)).toBe(
      "🧭 跟单参考：别追 · 现价比鲸鱼均价贵 10¢",
    );
    expect(orderVerdictLine(db, 4)).toBeUndefined();
  });
});

describe("个人规则「只收可跟」", () => {
  const rule = (over: Partial<WatchRule> = {}): WatchRule => ({
    ...WatchRuleInput.parse({
      name: "r",
      kinds: ["large"],
      channels: ["inbox"],
    }),
    id: 1,
    ownerUserId: 1,
    createdAt: 0,
    startsAt: 0,
    ...over,
  });
  const ev = (verdict?: "follow" | "pricey" | "avoid" | "none") => ({
    eventKey: "large:k",
    kind: "large" as const,
    emittedAt: NOW,
    title: "M",
    content: "c",
    url: null,
    conditionId: "0xc",
    wallets: ["0xw"],
    category: null,
    usd: 50000,
    walletCount: 1,
    strategyId: null,
    ...(verdict ? { verdict } : {}),
  });

  it("老规则默认不限；开了只放行可跟，没结论的当不是", () => {
    expect(rule().verdictFollowOnly).toBe(false);
    expect(matchWatchRule(rule(), ev())).toBe(true);
    const only = rule({ verdictFollowOnly: true });
    expect(matchWatchRule(only, ev("follow"))).toBe(true);
    expect(matchWatchRule(only, ev("pricey"))).toBe(false);
    expect(matchWatchRule(only, ev("avoid"))).toBe(false);
    expect(matchWatchRule(only, ev("none"))).toBe(false);
    expect(matchWatchRule(only, ev())).toBe(false);
  });

  it("标注：逐笔按提醒行，合单按链；没有规则要它就不读", () => {
    const db = openDb(":memory:");
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('smart', 'dk1', '{}', ?)",
        )
        .run(NOW).lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO follow_verdicts (subject, version, kind, alert_id, root_id, condition_id, asset, verdict, reasons, ask, vwap, chase_cents, created_at)
       VALUES (?, 1, 'smart', ?, NULL, '0xc', 'a', 'follow', '[]', 0.5, 0.5, 0, ?),
              ('order:5', 1, 'order', NULL, 5, '0xc', 'a', 'pricey', '[]', 0.52, 0.5, 2, ?)`,
    ).run(`alert:${id}`, id, NOW, NOW);
    const events = [
      { kind: "large", eventKey: "large:dk1" } as {
        kind: string;
        eventKey: string;
        verdict?: string;
      },
      { kind: "large", eventKey: "order:x", order: { rootId: 5 } },
      { kind: "large", eventKey: "large:missing" },
      { kind: "consensus", eventKey: "consensus:x" },
    ] as Parameters<typeof annotateVerdicts>[1];
    expect(annotateVerdicts(db, events, false)).toBe(0);
    expect(events[0].verdict).toBeUndefined();
    expect(annotateVerdicts(db, events, true)).toBe(2);
    expect(events.map((e) => e.verdict)).toEqual([
      "follow",
      "pricey",
      undefined,
      undefined,
    ]);
  });
});

describe("打开的条件", () => {
  const rec = (
    follow: { markets: number; ret: number | null },
    avoid: number | null,
    thresholds = true,
  ): VerdictRecord => ({
    version: 1,
    thresholds: thresholds
      ? {
          version: 1,
          lower: 1,
          upper: 3,
          derivedAt: NOW,
          rows: 1,
          markets: 1,
          overall: 0,
          buckets: [],
        }
      : null,
    lastDerive: null,
    groups: [
      {
        verdict: "follow",
        total: 1,
        settled: 1,
        markets: follow.markets,
        winRate: null,
        ret: {
          n: 1,
          markets: follow.markets,
          ret: follow.ret,
          lo: null,
          hi: null,
        },
        thin: follow.markets < 30,
      },
      {
        verdict: "avoid",
        total: 1,
        settled: 1,
        markets: 5,
        winRate: null,
        ret: { n: 1, markets: 5, ret: avoid, lo: null, hi: null },
        thin: true,
      },
    ],
    inverted: false,
    since: null,
    ms: 0,
  });

  it("门槛没定、可跟不到 30 个市场是样本不够；跑赢别追才可以开", () => {
    expect(PUSH_GATE_MIN_MARKETS).toBe(VERDICT_MIN_MARKETS);
    expect(
      verdictPushGate(rec({ markets: 40, ret: 0.1 }, 0, false)).verdict,
    ).toBe("thin");
    expect(verdictPushGate(rec({ markets: 29, ret: 0.1 }, 0)).verdict).toBe(
      "thin",
    );
    expect(verdictPushGate(rec({ markets: 30, ret: 0.03 }, -0.02))).toEqual({
      verdict: "ready",
      text: "可跟 +3.0%（30 个市场），别追 −2.0%，可以开",
    });
    expect(verdictPushGate(rec({ markets: 30, ret: 0.01 }, 0.05)).verdict).toBe(
      "wait",
    );
    expect(verdictPushGate(rec({ markets: 30, ret: 0.01 }, null)).verdict).toBe(
      "ready",
    );
    expect(
      verdictPushGate(rec({ markets: 30, ret: -0.01 }, null)).verdict,
    ).toBe("wait");
  });
});
