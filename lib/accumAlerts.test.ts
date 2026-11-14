import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCUM_RULES,
  ACCUM_TIERS,
  accumTier,
  detectAccumCandidates,
  formatAccumAlert,
  readAccumPushes,
  readAccumTimeline,
  runAccumCycle,
  type AccumAlert,
} from "./accumAlerts";
import { openDb, type DB } from "./db";
import { RESEARCH_FOOTER, RESEARCH_LABEL } from "./researchCopy";
import type { Trade } from "./types";

// 拆单累计过档(第二轮 U12):检测口径与拆单榜同一套,过档去重,claim-then-send,
// 不写 alerts 表。

const NOW = 1_800_000_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const W = (n: number) => `0xAb${n.toString(16).padStart(38, "0")}`;

let tx = 0;
function trade(over: Partial<Trade> & { usd: number }): Trade {
  const price = over.price ?? 0.4;
  const { usd, ...rest } = over;
  tx++;
  return {
    proxyWallet: W(1),
    side: "BUY",
    asset: `tok-${rest.conditionId ?? cid(1)}-${rest.outcomeIndex ?? 0}`,
    conditionId: cid(1),
    size: usd / price,
    price,
    timestamp: NOW - 3600 + tx,
    title: "Will it rain?",
    slug: "rain",
    eventSlug: "weather",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: `0x${tx.toString(16).padStart(64, "0")}`,
    ...rest,
  };
}

/** n 笔同样大小的买入。 */
const buys = (n: number, usd: number, over: Partial<Trade> = {}): Trade[] =>
  Array.from({ length: n }, () => trade({ usd, ...over }));

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

const rows = () =>
  db.prepare("SELECT * FROM accum_alerts ORDER BY id").all() as Record<
    string,
    unknown
  >[];

describe("accumTier", () => {
  it("落在哪一档;不到最低一档为 null", () => {
    expect(accumTier(24_999)).toBeNull();
    expect(accumTier(25_000)).toBe(25_000);
    expect(accumTier(60_000)).toBe(50_000);
    expect(accumTier(2_000_000)).toBe(250_000);
    expect([...ACCUM_TIERS]).toEqual([25_000, 50_000, 100_000, 250_000]);
  });
});

describe("detectAccumCandidates", () => {
  it("≥3 笔、每笔不到 $10k、留存成本过档:进;钱包、市场小写,带 token", () => {
    const c = detectAccumCandidates(buys(4, 7_000));
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({
      wallet: W(1).toLowerCase(),
      conditionId: cid(1),
      outcomeIndex: 0,
      tierUsd: 25_000,
      buyCount: 4,
      asset: `tok-${cid(1)}-0`,
    });
    expect(c[0].exposureUsd).toBeCloseTo(28_000, 6);
    expect(c[0].avgBuyPrice).toBeCloseTo(0.4, 10);
  });

  it("不到 3 笔、有一笔到了 $10k、不到最低一档:都不进", () => {
    expect(detectAccumCandidates(buys(2, 9_900))).toEqual([]);
    expect(
      detectAccumCandidates([...buys(3, 9_000), trade({ usd: 10_000 })]),
    ).toEqual([]);
    expect(detectAccumCandidates(buys(3, 8_000))).toEqual([]);
  });

  it("对冲嫌疑(同一钱包也净买了另一边)和做市嫌疑(买卖来回切)都不进", () => {
    const hedge = [
      ...buys(4, 8_000),
      ...buys(3, 5_000, { outcome: "No", outcomeIndex: 1, price: 0.6 }),
    ];
    expect(detectAccumCandidates(hedge)).toEqual([]);
    const flip = ["BUY", "SELL", "BUY", "SELL", "BUY", "BUY", "BUY"].map(
      (side) =>
        trade({
          side: side as "BUY" | "SELL",
          usd: side === "BUY" ? 9_000 : 5_000,
          price: 0.5,
        }),
    );
    expect(detectAccumCandidates(flip)).toEqual([]);
  });

  it("留存成本大的在前", () => {
    const c = detectAccumCandidates([
      ...buys(3, 9_000),
      ...buys(8, 9_000, { proxyWallet: W(2) }),
    ]);
    expect(c.map((x) => [x.wallet, x.tierUsd])).toEqual([
      [W(2).toLowerCase(), 50_000],
      [W(1).toLowerCase(), 25_000],
    ]);
  });
});

describe("runAccumCycle", () => {
  it("第一次过档:记一行、推一条;推送开头标研究读数,带链接,结尾写不进战绩", async () => {
    const sent: string[] = [];
    const r = await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      send: async (h) => {
        sent.push(h);
      },
      nowSec: NOW,
      publicUrl: "https://whale.example/",
    });
    expect(r).toMatchObject({
      candidates: 1,
      recorded: 1,
      pushed: 1,
      overflow: 0,
    });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      wallet: W(1).toLowerCase(),
      tier_usd: 25_000,
      buy_count: 4,
      wallet_status: "none",
      window_sec: 6 * 3600,
      floor_usd: 2_000,
      rule_version: ACCUM_RULES.version,
      created_at: NOW,
      covered_sec: null,
    });
    expect(rows()[0].price_at).toBeCloseTo(0.4, 10);
    expect(sent).toHaveLength(1);
    const lines = sent[0].split("\n");
    expect(lines[0]).toBe(`🧩 <b>拆单累计过 $25K</b> · ${RESEARCH_LABEL}`);
    expect(sent[0]).toContain(
      `<a href="https://whale.example/market/${cid(1)}">🎯 市场深度卡</a>`,
    );
    expect(sent[0]).toContain(
      `https://whale.example/wallet/${W(1).toLowerCase()}`,
    );
    expect(lines.at(-1)).toContain(RESEARCH_FOOTER);
    // 不写 alerts 表:战绩、信号总线、记分卡都读那张表。
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n,
    ).toBe(0);
  });

  it("24 小时内同一档不再记;升档再记;上一条过了 24 小时,同一档算新的一轮", async () => {
    const send = vi.fn(async () => {});
    await runAccumCycle({ db, trades: buys(4, 7_000), send, nowSec: NOW });
    const again = await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      send,
      nowSec: NOW + 300,
    });
    expect(again.recorded).toBe(0);
    const up = await runAccumCycle({
      db,
      trades: buys(6, 9_000),
      send,
      nowSec: NOW + 600,
    });
    expect(up.recorded).toBe(1);
    // 升到 $50k 之后回落到 $25k 那一档:24 小时内不记。
    const down = await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      send,
      nowSec: NOW + 3600,
    });
    expect(down.recorded).toBe(0);
    const later = await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      send,
      nowSec: NOW + 600 + 24 * 3600 + 1,
    });
    expect(later.recorded).toBe(1);
    expect(rows().map((r) => r.tier_usd)).toEqual([25_000, 50_000, 25_000]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("已知做市钱包(交易过 ≥1000 个市场)不记;白名单钱包记下状态,推送里写明", async () => {
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded) VALUES (?, ?)",
    ).run(W(2).toLowerCase(), 1500);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, ?, 1)",
    ).run(W(1).toLowerCase(), 80);
    const sent: string[] = [];
    const r = await runAccumCycle({
      db,
      trades: [...buys(4, 7_000), ...buys(4, 7_000, { proxyWallet: W(2) })],
      send: async (h) => {
        sent.push(h);
      },
      nowSec: NOW,
    });
    expect(r).toMatchObject({ candidates: 1, recorded: 1 });
    expect(rows().map((x) => [x.wallet, x.wallet_status])).toEqual([
      [W(1).toLowerCase(), "whitelist"],
    ]);
    expect(sent[0]).toContain("🏆 聪明钱白名单里的钱包");
  });

  it("没有 Telegram 目标要这一类:照记,不推", async () => {
    const r = await runAccumCycle({ db, trades: buys(4, 7_000), nowSec: NOW });
    expect(r).toMatchObject({ recorded: 1, pushed: 0 });
    expect(rows()).toHaveLength(1);
  });

  it("一轮最多逐条推 pushCap 条,其余照记、合成一条汇总", async () => {
    const trades = Array.from({ length: ACCUM_RULES.pushCap + 2 }, (_, i) =>
      buys(4, 7_000 + i * 10, { proxyWallet: W(10 + i) }),
    ).flat();
    const sent: string[] = [];
    const r = await runAccumCycle({
      db,
      trades,
      send: async (h) => {
        sent.push(h);
      },
      nowSec: NOW,
    });
    expect(r).toMatchObject({
      recorded: ACCUM_RULES.pushCap + 2,
      pushed: ACCUM_RULES.pushCap,
      overflow: 2,
    });
    expect(sent).toHaveLength(ACCUM_RULES.pushCap + 1);
    expect(sent.at(-1)).toContain("本轮另有 2 条拆单累计过档");
    expect(rows()).toHaveLength(ACCUM_RULES.pushCap + 2);
  });

  it("瞬时发送错误:撤回这一条再抛,下一轮重来;永久错误:保留记录,不抛", async () => {
    await expect(
      runAccumCycle({
        db,
        trades: buys(4, 7_000),
        send: async () => {
          throw new Error("503");
        },
        nowSec: NOW,
      }),
    ).rejects.toThrow("503");
    expect(rows()).toHaveLength(0);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      send: async () => {
        throw Object.assign(new Error("400"), { permanent: true });
      },
      nowSec: NOW + 300,
    });
    expect(err).toHaveBeenCalled();
    expect(r.recorded).toBe(1);
    expect(rows()).toHaveLength(1);
  });

  it("窗口被分页上限截断:记下实际覆盖了多久,推送里写出来", async () => {
    const sent: string[] = [];
    await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      truncated: true,
      effectiveSinceSec: NOW - 4.5 * 3600,
      send: async (h) => {
        sent.push(h);
      },
      nowSec: NOW,
    });
    expect(rows()[0].covered_sec).toBe(4.5 * 3600);
    expect(sent[0]).toContain("这一轮窗口只覆盖了近 4.5 小时");
  });

  it("超过 180 天的行删掉", async () => {
    await runAccumCycle({ db, trades: buys(4, 7_000), nowSec: NOW });
    const r = await runAccumCycle({
      db,
      trades: [],
      nowSec: NOW + ACCUM_RULES.keepDays * 86_400 + 1,
    });
    expect(r.pruned).toBe(1);
    expect(rows()).toHaveLength(0);
  });
});

describe("readAccumPushes", () => {
  it("近 7 天、最新在前,带总数和各档条数", async () => {
    await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      nowSec: NOW - 8 * 86_400,
    });
    await runAccumCycle({
      db,
      trades: buys(4, 7_000, { proxyWallet: W(2) }),
      nowSec: NOW - 3600,
    });
    await runAccumCycle({
      db,
      trades: buys(6, 9_000, { proxyWallet: W(3) }),
      nowSec: NOW - 60,
    });
    const v = readAccumPushes(db, NOW);
    expect(v.days).toBe(7);
    expect(v.total).toBe(2);
    expect(v.byTier).toEqual({
      "25000": 1,
      "50000": 1,
      "100000": 0,
      "250000": 0,
    });
    expect(v.pushes.map((p) => p.wallet)).toEqual([
      W(3).toLowerCase(),
      W(2).toLowerCase(),
    ]);
    expect(readAccumPushes(db, NOW, { limit: 1 }).pushes).toHaveLength(1);
  });
});

describe("readAccumTimeline", () => {
  it("近 7 天全部的过档,从旧到新;超过上限只给最新的,标截断", async () => {
    await runAccumCycle({
      db,
      trades: buys(4, 7_000),
      nowSec: NOW - 8 * 86_400,
    });
    await runAccumCycle({
      db,
      trades: buys(4, 7_000, { proxyWallet: W(2) }),
      nowSec: NOW - 3600,
    });
    await runAccumCycle({
      db,
      trades: buys(6, 9_000, { proxyWallet: W(3) }),
      nowSec: NOW - 60,
    });
    const v = readAccumTimeline(db, NOW);
    expect(v.truncated).toBe(false);
    expect(v.points.map((p) => p.wallet)).toEqual([
      W(2).toLowerCase(),
      W(3).toLowerCase(),
    ]);
    expect(v.points[1]).toMatchObject({
      tierUsd: 50_000,
      buyCount: 6,
      walletStatus: "none",
      title: "Will it rain?",
      outcome: "Yes",
    });
    expect(v.points[1].exposureUsd).toBeGreaterThanOrEqual(50_000);
    const capped = readAccumTimeline(db, NOW, { cap: 1 });
    expect(capped.truncated).toBe(true);
    expect(capped.points.map((p) => p.wallet)).toEqual([W(3).toLowerCase()]);
    expect(readAccumTimeline(db, NOW, { days: 30 }).points).toHaveLength(3);
  });
});

describe("formatAccumAlert", () => {
  const base: AccumAlert = {
    id: 1,
    wallet: W(1).toLowerCase(),
    conditionId: cid(1),
    outcomeIndex: 0,
    outcome: "Yes <b>",
    asset: "tok",
    title: "Rain & snow?",
    slug: "rain",
    eventSlug: "weather",
    tierUsd: 100_000,
    exposureUsd: 123_456,
    buyUsd: 130_000,
    sellUsd: 6_544,
    buyCount: 17,
    maxBuyUsd: 9_800,
    avgBuyPrice: 0.412,
    priceAt: 0.45,
    firstTs: NOW - 5 * 3600,
    lastTs: NOW - 60,
    walletStatus: "candidate",
    coveredSec: null,
    windowSec: 6 * 3600,
    floorUsd: 2_000,
    ruleVersion: 1,
    createdAt: NOW,
  };

  it("市场名和结果名转义;金额、均价、现价、卖出都写出来;没配 PUBLIC_URL 不带链接", () => {
    const h = formatAccumAlert(base, { nowSec: NOW });
    expect(h).toContain("<b>Rain &amp; snow?</b> · Yes &lt;b&gt;");
    expect(h).toContain("拆单累计过 $100K");
    expect(h).toContain("<b>17</b> 笔买入，单笔都不到 $10,000（最大 $9,800）");
    expect(h).toContain(
      "留存成本 <b>$123,456</b> · 买入均价 41.2¢ · 现价约 45¢ · 期间卖出 $6,544",
    );
    expect(h).toContain("发现页近 30 天的候选钱包");
    expect(h).not.toContain("href");
  });
});
