import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { TgEditOutcome } from "../telegram";
import { addTarget, makeOrderSender } from "../tgTargets";
import type { Trade } from "../types";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  normalizeOrderEngineConfig,
  type OrderEngineConfig,
} from "./config";
import { OrderDelivery } from "./delivery";
import { OrderEngine } from "./engine";
import {
  canJoin,
  EVENT_MERGE_RULES,
  mergeGroups,
  type MergeLeg,
} from "./eventMerge";
import { CASE_FILLS } from "./fixtures/cases";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";

// 同事件合并（拆单聚合 S30，P28）的验收，跑在假 Telegram 上（和 delivery.test.ts 同一套做法）：
//   1. 案例 D：同一钱包同一秒在同一场比赛的两条让分线下单（夹具补上同一个事件 slug），开关开着合成一条
//      两行；开关关着两条，和不给这个开关时逐字节相同；
//   2. 相隔 11 秒不合；多结果事件不合；第 4 张单独发；
//   3. 合并以后第二张的加码回复在合并的那条下面。

const LAG = 5;
const STEP = 4;
const EVENT = "nba-cha-bos-2026-12-03";

interface Call {
  kind: "send" | "edit";
  text: string;
  messageId?: number;
  replyTo?: number;
}

const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);

function harness(
  startTs: number,
  merge: boolean | undefined,
  negRisk: Record<string, number>,
) {
  const db = openDb(":memory:");
  addTarget(db, {
    label: "频道",
    botToken: "bot:test",
    chatId: "@whales",
    kinds: { large: true },
    nowSec: 1,
  });
  const snap = db.prepare(
    "INSERT INTO market_latest (condition_id, rank, seen_at, neg_risk, event_title) VALUES (?, 1, ?, ?, ?)",
  );
  for (const [cid, neg] of Object.entries(negRisk)) {
    snap.run(cid.toLowerCase(), startTs, neg, "Hornets vs. Celtics");
  }
  const clock = { ms: 0 };
  const calls: Call[] = [];
  let nextId = 500;
  const fake = {
    sender: async (
      _c: { chatId: string },
      html: string,
      o: { replyTo?: number },
    ): Promise<number | null> => {
      calls.push({
        kind: "send",
        text: html,
        ...(o.replyTo != null ? { replyTo: o.replyTo } : {}),
      });
      return nextId++;
    },
    editor: async (
      _c: { chatId: string },
      messageId: number,
      html: string,
    ): Promise<TgEditOutcome> => {
      calls.push({ kind: "edit", text: html, messageId });
      return "ok";
    },
    nowSec: () => Math.floor(clock.ms / 1000),
  };
  const engine = new OrderEngine({ db });
  engine.start(startTs, DEFAULT_ORDER_ENGINE.maxSpanSec, startTs);
  const delivery = new OrderDelivery({
    db,
    sender: () => makeOrderSender(db, fake),
    minGapMs: 3200,
    sleep: async (ms) => {
      clock.ms += ms;
    },
    clockMs: () => clock.ms,
    getAges: async () => ({}),
  });
  const config: OrderEngineConfig = { ...DEFAULT_ORDER_ENGINE, push: "on" };
  async function run(feed: readonly Trade[], from: number, to: number) {
    for (let now = from; now <= to; now += STEP) {
      clock.ms = Math.max(clock.ms, now * 1000);
      const trades = visible(feed, now);
      await runAlertCycle({
        db,
        fetchTrades: async () => [...trades],
        conditions: DEFAULT_CONDITIONS,
        getAges: async () => ({}),
        minTimestamp: startTs,
        nowSec: now,
        onMatched: engine.noteMatched,
      });
      await engine.runRound({
        trades,
        conditions: DEFAULT_CONDITIONS,
        config,
        nowSec: now,
      });
      await delivery.runRound({
        nowSec: now,
        minUsd: DEFAULT_CONDITIONS.minUsd,
        editMinGapSec: config.editMinGapSec,
        quoteAfterSec: config.quoteAfterSec,
        staleRetention: config.staleRetention,
        ...(merge === undefined ? {} : { eventMerge: merge }),
      });
    }
  }
  return {
    db,
    calls,
    run,
    sends: () => calls.filter((c) => c.kind === "send"),
    /** 首发（不是回复的发送）。 */
    openings: () => calls.filter((c) => c.kind === "send" && c.replyTo == null),
    edits: () => calls.filter((c) => c.kind === "edit"),
  };
}

const merges = (db: DB) =>
  db
    .prepare(
      "SELECT root_id, leader_root_id FROM order_event_merges ORDER BY root_id",
    )
    .all() as { root_id: number; leader_root_id: number }[];

// 案例 D：钱包 W04 的两条让分线，加上同一个事件 slug。
const D_ASSETS = new Set(["10660804", "95540969"]);
const D_FEED: Trade[] = CASE_FILLS.D.filter(
  (t) => t.taker && D_ASSETS.has(t.asset),
).map(({ taker: _t, ...t }) => ({ ...t, eventSlug: EVENT }));
const D0 = D_FEED[0].timestamp;
const D_CIDS = [...new Set(D_FEED.map((t) => t.conditionId))];
const notNeg = Object.fromEntries(D_CIDS.map((c) => [c, 0]));

describe("验收 1 · 案例 D：同一秒两条让分线", () => {
  it("开关开着：发一条，第二张改成编辑第一条，两行盘口，合计只写金额", async () => {
    const h = harness(D0 - 10, true, notNeg);
    await h.run(D_FEED, D0 - 10, D0 + 30);
    expect(h.openings()).toHaveLength(1);
    const mergeEdit = h.edits()[0];
    expect(mergeEdit.messageId).toBe(500);
    expect(mergeEdit.text).toContain("🟢同事件买入");
    expect(mergeEdit.text).toContain("2 个盘口");
    expect(mergeEdit.text).toContain("Hornets vs. Celtics");
    expect(mergeEdit.text).toContain("Spread: Celtics (-8.5)");
    expect(mergeEdit.text).toContain("Spread: Celtics (-9.5)");
    // 合计那一行没有均价，均价只在每个盘口那一行。
    const head = mergeEdit.text.split("\n")[0];
    expect(head).not.toContain("均价");
    expect(head).not.toContain("@");
    expect(merges(h.db)).toHaveLength(1);
  });

  it("开关关着：两条首发，和不给这个开关时逐字节相同", async () => {
    const off = harness(D0 - 10, false, notNeg);
    await off.run(D_FEED, D0 - 10, D0 + 400);
    const none = harness(D0 - 10, undefined, notNeg);
    await none.run(D_FEED, D0 - 10, D0 + 400);
    expect(off.openings()).toHaveLength(2);
    expect(off.calls).toEqual(none.calls);
    expect(merges(off.db)).toEqual([]);
  });

  it("之后各自的编辑都改合并的那一条，到定稿还是两行", async () => {
    const h = harness(D0 - 10, true, notNeg);
    await h.run(D_FEED, D0 - 10, D0 + 900);
    expect(h.openings()).toHaveLength(1);
    // -8.5 那条链过了 $25K 那一档：加码回复在合并的那条下面。
    expect(h.sends().filter((c) => c.replyTo === 500)).toHaveLength(1);
    const last = h.edits().at(-1)!;
    expect(last.messageId).toBe(500);
    expect(last.text).toContain("2 个盘口 · 已收单");
    expect(h.edits().every((e) => e.messageId === 500)).toBe(true);
  });
});

// 合成的几张：同一钱包、同一事件、不同市场。
const W = fakeWallet(41);
const leg = (n: number, ts: number, usd: number, market = n): Trade => ({
  proxyWallet: W,
  side: "BUY",
  asset: `77${market}`,
  conditionId: `0xe${market}`,
  size: usd / 0.5,
  price: 0.5,
  timestamp: ts,
  title: `Line ${market}`,
  slug: `line-${market}`,
  eventSlug: EVENT,
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: fakeTxHash(7000 + n),
});
const T0 = 1_796_300_000;
const cids = (ms: number[]) =>
  Object.fromEntries(ms.map((m) => [`0xe${m}`, 0]));

describe("验收 2：不合的情形", () => {
  it("相隔 11 秒不合，10 秒合", async () => {
    const far = harness(T0 - 10, true, cids([1, 2]));
    await far.run(
      [leg(1, T0, 12_000), leg(2, T0 + 11, 12_000)],
      T0 - 10,
      T0 + 40,
    );
    expect(far.sends()).toHaveLength(2);
    const near = harness(T0 - 10, true, cids([1, 2]));
    await near.run(
      [leg(1, T0, 12_000), leg(2, T0 + 10, 12_000)],
      T0 - 10,
      T0 + 40,
    );
    expect(near.sends()).toHaveLength(1);
  });

  it("多结果互斥的事件不合，快照里没有的市场也不合", async () => {
    const neg = harness(T0 - 10, true, { "0xe1": 1, "0xe2": 1 });
    await neg.run([leg(1, T0, 12_000), leg(2, T0, 12_000)], T0 - 10, T0 + 40);
    expect(neg.sends()).toHaveLength(2);
    const unknown = harness(T0 - 10, true, { "0xe1": 0 });
    await unknown.run(
      [leg(1, T0, 12_000), leg(2, T0, 12_000)],
      T0 - 10,
      T0 + 40,
    );
    expect(unknown.sends()).toHaveLength(2);
  });

  it("一个事件最多合 3 张，第 4 张单独发", async () => {
    const h = harness(T0 - 10, true, cids([1, 2, 3, 4]));
    await h.run(
      [1, 2, 3, 4].map((m) => leg(m, T0 + m, 12_000)),
      T0 - 10,
      T0 + 40,
    );
    expect(h.sends()).toHaveLength(2);
    expect(merges(h.db)).toHaveLength(2);
    expect(h.edits().at(-1)!.text).toContain("3 个盘口");
  });
});

describe("验收 3：合并以后的加码", () => {
  it("第二张的加码回复在合并的那条下面", async () => {
    const h = harness(T0 - 10, true, cids([1, 2]));
    await h.run(
      [
        leg(1, T0, 12_000),
        leg(2, T0 + 2, 12_000),
        // 第二张的链 3 分钟后再来一张 $40K：累计 $52K 过了 $50K 那一档。
        leg(3, T0 + 200, 40_000, 2),
      ],
      T0 - 10,
      T0 + 300,
    );
    const sends = h.sends();
    expect(sends).toHaveLength(2);
    expect(sends[1].text).toContain("加码");
    expect(sends[1].replyTo).toBe(500);
  });
});

describe("规则（纯函数）", () => {
  const base: MergeLeg = {
    wallet: "0xA",
    eventSlug: "ev",
    side: "BUY",
    firstTs: 100,
    negRisk: false,
  };
  it("每一条都要满足", () => {
    expect(canJoin(base, { ...base, wallet: "0xa", firstTs: 110 }, 1)).toBe(
      true,
    );
    expect(canJoin(base, { ...base, firstTs: 111 }, 1)).toBe(false);
    expect(canJoin(base, { ...base, wallet: "0xb" }, 1)).toBe(false);
    expect(canJoin(base, { ...base, eventSlug: "other" }, 1)).toBe(false);
    expect(
      canJoin({ ...base, eventSlug: "" }, { ...base, eventSlug: "" }, 1),
    ).toBe(false);
    expect(canJoin(base, { ...base, side: "SELL" }, 1)).toBe(false);
    expect(canJoin(base, { ...base, negRisk: true }, 1)).toBe(false);
    expect(canJoin(base, { ...base, negRisk: null }, 1)).toBe(false);
    expect(canJoin(base, base, EVENT_MERGE_RULES.maxLegs)).toBe(false);
  });
  it("页面分组：按首笔时刻并，第 4 张自己一组，单独的是 null", () => {
    const legs = [130, 100, 105, 108, 109, 500].map((firstTs) => ({
      ...base,
      firstTs,
    }));
    // 100 开组，105、108 进来（满 3 张），109 另开一组（和 100 差 9 秒但组满了），130 自己。
    expect(mergeGroups(legs)).toEqual([null, 1, 1, 1, null, null]);
  });
  it("配置：默认关，只认 true / false", () => {
    expect(DEFAULT_ORDER_ENGINE.eventMerge).toBe(false);
    expect(normalizeOrderEngineConfig({ eventMerge: true }).eventMerge).toBe(
      true,
    );
    expect(normalizeOrderEngineConfig({ eventMerge: "yes" }).eventMerge).toBe(
      false,
    );
    expect(getOrderEngineConfig(openDb(":memory:")).eventMerge).toBe(false);
  });
});
