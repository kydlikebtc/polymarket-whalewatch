import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  accumPlainLines,
  formatAccumAlert,
  readAccumPushes,
  runAccumCycle,
  type AccumAlert,
} from "../accumAlerts";
import { openDb, type DB } from "../db";
import { RESEARCH_LABEL } from "../researchCopy";
import { loadAccumEvalReport } from "./accumEval";
import {
  BUILD_ACCUM_RULES,
  buildExposureUsd,
  detectBuildAccumCandidates,
  pickBuildAccum,
} from "./buildAccum";
import { loadBuildCompare, type PositionBuild } from "./builds";
import { DEFAULT_ORDER_ENGINE, normalizeOrderEngineConfig } from "./config";

// 建仓层并进拆单累计（S27 留下的那一半，2026-12-07）。验收：
//   1. 开关默认关；关着时引擎不传建仓层的候选，拆单累计的记录、推送和页面接口逐字节不变；
//   2. 开着时：至少 2 张买入合单、长过 6 小时、没有单笔 ≥ $10k、还在加、末笔在 30 分钟内、留存成本过档
//      的建仓记一条 source = 'build'，推送标「跨天建仓」；别的都不记；
//   3. 过档去重和窗口里的那一种共用；
//   4. 拆单累计评估和建仓层对照只读窗口里的那一种。

const H = 3600;
const NOW = 1_800_000_000;
const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const CID = `0x${"c".repeat(64)}`;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
});

let openSeq = 0;
/** 引擎记的一张买入合单，外加一笔成交（最大一笔是 maxFill）。 */
function seedOrder(o: {
  wallet: string;
  asset?: string;
  outcomeIndex?: number;
  side?: "BUY" | "SELL";
  firstTs: number;
  lastTs?: number;
  usd: number;
  price?: number;
  maxFill?: number;
}): void {
  openSeq++;
  const price = o.price ?? 0.5;
  const lastTs = o.lastTs ?? o.firstTs + 300;
  const id = Number(
    db
      .prepare(
        `INSERT INTO orders (open_key, seq, role, wallet, asset, side, condition_id, outcome, outcome_index, title, slug, event_slug, first_ts, last_ts, fills, usd, shares, vwap, fired_at, mode, rule_version)
         VALUES (?, 0, 'open', ?, ?, ?, ?, ?, ?, 'Will it rain?', 'rain', 'weather', ?, ?, 3, ?, ?, ?, ?, 'shadow', 1)`,
      )
      .run(
        `k${openSeq}`,
        o.wallet,
        o.asset ?? "111",
        o.side ?? "BUY",
        CID,
        (o.outcomeIndex ?? 0) === 0 ? "Yes" : "No",
        o.outcomeIndex ?? 0,
        o.firstTs,
        lastTs,
        o.usd,
        o.usd / price,
        price,
        lastTs,
      ).lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `f${openSeq}`,
    id,
    id,
    lastTs,
    o.maxFill ?? 6_000,
    (o.maxFill ?? 6_000) / price,
    price,
  );
}

/** 一次跨天的建仓：三张 $12k 的合单，30 小时前、15 小时前、10 分钟前。 */
function seedBuild(wallet = W(1), over: { maxFill?: number } = {}): void {
  seedOrder({ wallet, firstTs: NOW - 30 * H, usd: 12_000, ...over });
  seedOrder({ wallet, firstTs: NOW - 15 * H, usd: 12_000 });
  seedOrder({ wallet, firstTs: NOW - 900, lastTs: NOW - 600, usd: 12_000 });
}

const rows = () =>
  db.prepare("SELECT * FROM accum_alerts ORDER BY id").all() as Record<
    string,
    unknown
  >[];

describe("验收 1 · 开关", () => {
  it("默认关；只认 true/false", () => {
    expect(DEFAULT_ORDER_ENGINE.buildAccum).toBe(false);
    expect(normalizeOrderEngineConfig({}).buildAccum).toBe(false);
    expect(normalizeOrderEngineConfig({ buildAccum: true }).buildAccum).toBe(
      true,
    );
    expect(normalizeOrderEngineConfig({ buildAccum: "yes" }).buildAccum).toBe(
      false,
    );
  });

  it("不传建仓层的候选：没有成交就什么都不记（和改动前一样）", async () => {
    seedBuild();
    const r = await runAccumCycle({ db, trades: [], nowSec: NOW });
    expect(r).toMatchObject({ candidates: 0, recorded: 0, pushed: 0 });
    expect(rows()).toHaveLength(0);
  });
});

describe("验收 2 · 开着时记哪些", () => {
  it("跨天建仓过档：记一条 source = build，推送标「跨天建仓」", async () => {
    seedBuild();
    const cands = detectBuildAccumCandidates(db, NOW);
    expect(cands).toHaveLength(1);
    expect(cands[0]).toMatchObject({
      source: "build",
      wallet: W(1),
      conditionId: CID,
      outcomeIndex: 0,
      outcome: "Yes",
      asset: "111",
      title: "Will it rain?",
      tierUsd: 25_000,
      buyCount: 3,
      maxBuyUsd: 6_000,
      firstTs: NOW - 30 * H,
      lastTs: NOW - 600,
      windowSec: 30 * H - 600,
    });
    expect(cands[0].exposureUsd).toBeCloseTo(36_000, 6);
    expect(cands[0].avgBuyPrice).toBeCloseTo(0.5, 6);

    const sent: string[] = [];
    const r = await runAccumCycle({
      db,
      trades: [],
      buildCandidates: cands,
      nowSec: NOW,
      send: async (h) => {
        sent.push(h);
      },
    });
    expect(r).toMatchObject({ candidates: 1, recorded: 1, pushed: 1 });
    const [row] = rows();
    expect(row).toMatchObject({
      source: "build",
      buy_count: 3,
      window_sec: 30 * H - 600,
      covered_sec: null,
      tier_usd: 25_000,
    });
    expect(sent).toHaveLength(1);
    const lines = sent[0].split("\n");
    expect(lines[0]).toBe(
      `🧩 <b>拆单累计过 $25K</b> · 跨天建仓 · ${RESEARCH_LABEL}`,
    );
    expect(lines[2]).toContain("近 29.8 小时分 <b>3</b> 张合单买入");
    expect(sent[0]).toContain("同一钱包同一结果的合单前后相隔不超过 48 小时");

    const pushes = readAccumPushes(db, NOW);
    expect(pushes.pushes[0].source).toBe("build");
  });

  it("有单笔 ≥ $10k、只有一张、太短、断了、旧了、对冲：都不记", () => {
    // 单笔 ≥ $10k。
    seedBuild(W(2), { maxFill: 10_000 });
    // 只有一张（$40k）。
    seedOrder({ wallet: W(3), firstTs: NOW - 900, usd: 40_000 });
    // 两张都在 6 小时以内。
    seedOrder({ wallet: W(4), firstTs: NOW - 5 * H, usd: 20_000 });
    seedOrder({ wallet: W(4), firstTs: NOW - 900, usd: 20_000 });
    // 卖出过半：断开。
    seedBuild(W(5));
    seedOrder({
      wallet: W(5),
      side: "SELL",
      firstTs: NOW - 800,
      lastTs: NOW - 700,
      usd: 20_000,
    });
    // 末笔在 30 分钟以外（没有新的动静）。
    seedOrder({ wallet: W(6), firstTs: NOW - 20 * H, usd: 20_000 });
    seedOrder({
      wallet: W(6),
      firstTs: NOW - 2 * H,
      lastTs: NOW - 2 * H + 300,
      usd: 20_000,
    });
    // 同一市场另一边也有同期的建仓。
    seedBuild(W(7));
    seedOrder({
      wallet: W(7),
      asset: "222",
      outcomeIndex: 1,
      firstTs: NOW - 20 * H,
      usd: 12_000,
    });
    expect(detectBuildAccumCandidates(db, NOW)).toEqual([]);
  });

  it("留存成本扣掉没过半的卖出；不到最低一档不记", () => {
    seedBuild(W(8));
    // 卖掉 40% 的份额：没断开，留存成本 36k × 0.6 = 21.6k，不到 $25k。
    seedOrder({
      wallet: W(8),
      side: "SELL",
      firstTs: NOW - 10 * H,
      usd: 14_400,
    });
    expect(detectBuildAccumCandidates(db, NOW)).toEqual([]);
  });

  it("纯函数：留存成本、规则常量", () => {
    const b = {
      shares: 100,
      soldShares: 30,
      vwap: 0.4,
    } as PositionBuild;
    expect(buildExposureUsd(b)).toBeCloseTo(28, 6);
    expect(buildExposureUsd({ ...b, vwap: null })).toBe(0);
    expect(BUILD_ACCUM_RULES).toMatchObject({
      activeSec: 1800,
      minOrders: 2,
      bigFillUsd: 10_000,
    });
    expect(pickBuildAccum([], NOW, () => ({}) as never)).toEqual([]);
  });
});

describe("验收 3 · 过档去重和窗口里的共用", () => {
  it("24 小时内窗口里已经记过同一档：建仓层不再记；升档再记", async () => {
    seedBuild();
    db.prepare(
      `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, tier_usd, exposure_usd, buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, first_ts, last_ts, window_sec, floor_usd, rule_version, created_at)
       VALUES (?, ?, 0, 25000, 26000, 26000, 0, 4, 7000, 0.5, ?, ?, 21600, 2000, 1, ?)`,
    ).run(W(1), CID, NOW - 5 * H, NOW - H, NOW - H);
    const cands = detectBuildAccumCandidates(db, NOW);
    const r1 = await runAccumCycle({
      db,
      trades: [],
      buildCandidates: cands,
      nowSec: NOW,
    });
    expect(r1.recorded).toBe(0);
    // 再加一张，留存成本过 $50k。
    seedOrder({
      wallet: W(1),
      firstTs: NOW - 400,
      lastTs: NOW - 300,
      usd: 15_000,
    });
    const r2 = await runAccumCycle({
      db,
      trades: [],
      buildCandidates: detectBuildAccumCandidates(db, NOW),
      nowSec: NOW,
    });
    expect(r2.recorded).toBe(1);
    expect(rows().map((r) => [r.source, r.tier_usd])).toEqual([
      ["window", 25_000],
      ["build", 50_000],
    ]);
  });
});

describe("验收 4 · 评估和对照只读窗口里的", () => {
  it("建仓层的行不进拆单累计评估和建仓层对照；评估另算一份", async () => {
    seedBuild();
    await runAccumCycle({
      db,
      trades: [],
      buildCandidates: detectBuildAccumCandidates(db, NOW),
      nowSec: NOW,
    });
    expect(loadAccumEvalReport(db, NOW).ledger.rows).toBe(0);
    expect(loadAccumEvalReport(db, NOW, "build").ledger.rows).toBe(1);
    expect(loadBuildCompare(db, NOW).accumAlerts).toBe(0);
  });
});

describe("文案", () => {
  const a: AccumAlert = {
    id: 1,
    source: "build",
    wallet: W(1),
    conditionId: CID,
    outcomeIndex: 0,
    outcome: "Yes",
    asset: "111",
    title: "Will it rain?",
    slug: "rain",
    eventSlug: "weather",
    tierUsd: 50_000,
    exposureUsd: 51_000,
    buyUsd: 51_000,
    sellUsd: 0,
    buyCount: 4,
    maxBuyUsd: 9_000,
    avgBuyPrice: 0.42,
    priceAt: null,
    walletStatus: "none",
    coveredSec: null,
    windowSec: 20 * H,
    floorUsd: 2_000,
    ruleVersion: 1,
    createdAt: NOW,
    firstTs: NOW - 20 * H,
    lastTs: NOW,
  };

  it("纯文本：两天以内按小时，再长按天", () => {
    expect(accumPlainLines(a)[0]).toBe(
      `${W(1).slice(0, 6)}…${W(1).slice(-4)} 近 20 小时分 4 张合单买入 Yes，单笔都不到 $10,000（最大一笔 $9,000）`,
    );
    expect(accumPlainLines({ ...a, windowSec: 3.5 * 86_400 })[0]).toContain(
      "近 3.5 天分 4 张合单买入",
    );
    expect(accumPlainLines({ ...a, windowSec: 3 * 86_400 })[0]).toContain(
      "近 3 天分",
    );
  });

  it("窗口里的那一种不带「跨天建仓」", () => {
    const { source: _s, ...win } = a;
    void _s;
    const html = formatAccumAlert({ ...win, windowSec: 21_600 });
    expect(html).not.toContain("跨天建仓");
    expect(html.split("\n")[0]).toBe(
      `🧩 <b>拆单累计过 $50K</b> · ${RESEARCH_LABEL}`,
    );
  });
});
