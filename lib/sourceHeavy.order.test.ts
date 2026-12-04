import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import { parseStrategyForTest, runFollowCycle } from "./follow";
import {
  DETECTORS,
  type DetectorCtx,
  type StrategyParams,
} from "./followCandidate";
import { heavyWindowReplay } from "./orders/fixtures/heavyWindow";
import { CONFLUENCE_REFERENCE } from "./sourceConfluence";
import {
  detectHeavyCandidates,
  detectHeavyOrderCandidates,
} from "./sourceHeavy";
import type { SmartTag } from "./smartWallets";
import type { Trade } from "./types";

// 拆单聚合 P23(S25):影子档「巨鲸（合单影子）」的判据,和「现有巨鲸档的候选不变」。

const W = "0xa23000000000000000000000000000000000001";
const tag = (over: Partial<SmartTag> = {}): SmartTag => ({
  score: 80,
  winRate: 0.7,
  netPnl: 100_000,
  isWhitelist: true,
  ...over,
});

let tx = 0;
const fill = (o: Partial<Trade> & { usd?: number }): Trade => {
  const price = o.price ?? 0.4;
  const usd = o.usd ?? 20_000;
  const { usd: _usd, ...rest } = o;
  return {
    proxyWallet: W,
    side: "BUY",
    asset: "tok-yes",
    conditionId: "0xc1",
    size: usd / price,
    price,
    timestamp: 10_000,
    title: "Market",
    slug: "market",
    eventSlug: "event",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: `0xh${++tx}`,
    ...rest,
  };
};

const ctx = (over: Partial<DetectorCtx> = {}): DetectorCtx => ({
  smart: new Map([[W, tag()]]),
  nowSec: 10_200,
  contested: [],
  earlyWinnerWallets: new Set(),
  prevTilt: new Map(),
  skillSmart: new Map(),
  walletAges: {},
  ...over,
});

/** 种子里的档(按档名),用种子里实际写下的 params_json 解析。 */
function seeded(name: string): StrategyParams {
  const db = openDb(":memory:");
  try {
    const row = db
      .prepare("SELECT id, params_json FROM follow_strategies WHERE name = ?")
      .get(name) as { id: number; params_json: string };
    const p = parseStrategyForTest(row.id, row.params_json);
    if (!p) throw new Error(`种子「${name}」解析不了`);
    return p;
  } finally {
    db.close();
  }
}

describe("验收 1:现有巨鲸档和信号共振的候选和改动前相同", () => {
  it("同一段成交流按 5 分钟一轮回放 12 轮,种子里 heavy、confluence 的每一档逐字段等于改动前的金样", () => {
    const golden = JSON.parse(
      readFileSync(
        join(__dirname, "orders/fixtures/heavyWindow.golden.json"),
        "utf8",
      ),
    ) as Record<string, Record<string, unknown[]>>;
    const now = JSON.parse(
      JSON.stringify(heavyWindowReplay()),
    ) as typeof golden;
    expect(Object.keys(now)).toEqual(Object.keys(golden));
    for (const at of Object.keys(golden)) {
      expect(Object.keys(now[at]).sort()).toEqual(
        Object.keys(golden[at]).sort(),
      );
      for (const name of Object.keys(golden[at])) {
        expect(now[at][name], `${at} 那一轮「${name}」`).toEqual(
          golden[at][name],
        );
      }
    }
    // 金样不是空的:三个巨鲸档和信号共振都有候选。
    const total = (name: string) =>
      Object.values(golden).reduce((n, r) => n + (r[name]?.length ?? 0), 0);
    expect(total("巨鲸")).toBeGreaterThan(0);
    expect(total("超级巨鲸")).toBeGreaterThan(0);
    expect(total("巨鲸精英")).toBeGreaterThan(0);
    expect(total("信号共振")).toBeGreaterThan(0);
  });

  it("信号共振的参考检测族里没有 heavy_order:共振不调影子档的检测器", () => {
    expect(CONFLUENCE_REFERENCE.map((r) => r.kind)).not.toContain(
      "heavy_order",
    );
  });
});

describe("验收 2:白名单钱包拆成三笔各 2 万的买入", () => {
  const three = () => [
    fill({ timestamp: 10_000, price: 0.4 }),
    fill({ timestamp: 10_040, price: 0.42 }),
    fill({ timestamp: 10_080, price: 0.44 }),
  ];

  it("现有巨鲸档不触发,影子档触发:形成时刻是第三笔,参考价是三笔的金额加权均价", () => {
    const trades = three();
    expect(detectHeavyCandidates(trades, seeded("巨鲸"), ctx())).toEqual([]);
    const shadow = seeded("巨鲸（合单影子）");
    expect(shadow.source).toBe("heavy_order");
    expect(shadow.minOrderUsd).toBe(50_000);
    expect(shadow.shadow).toBe(true);
    const out = DETECTORS[shadow.source](trades, shadow, ctx());
    expect(out).toHaveLength(1);
    const c = out[0];
    const shares = trades.reduce((s, t) => s + t.size, 0);
    expect(c).toEqual({
      conditionId: "0xc1",
      outcome: "Yes",
      outcomeIndex: 0,
      asset: "tok-yes",
      title: "Market",
      slug: "market",
      eventSlug: "event",
      formationTs: 10_080,
      referencePrice: 60_000 / shares,
      sourceKind: "heavy_order",
      walletCount: 1,
      totalNetUsd: 60_000,
      wallets: [{ wallet: W, netUsd: 60_000, score: 80 }],
    });
    // 不是三笔价格的简单平均(那是 0.42),是按金额加权。
    expect(c.referencePrice).toBeCloseTo(0.41937, 4);
  });

  it("单笔就过线的合单和巨鲸档那一笔是同一个形成时刻和参考价", () => {
    const trades = [fill({ timestamp: 10_000, usd: 70_000, price: 0.3 })];
    const heavy = detectHeavyCandidates(trades, seeded("巨鲸"), ctx());
    const order = detectHeavyOrderCandidates(
      trades,
      seeded("巨鲸（合单影子）"),
      ctx(),
    );
    expect(order).toHaveLength(1);
    expect(order[0].formationTs).toBe(heavy[0].formationTs);
    expect(order[0].referencePrice).toBe(heavy[0].referencePrice);
    expect(order[0].totalNetUsd).toBe(heavy[0].totalNetUsd);
  });

  it("过线以后的成交只加合计,不改形成时刻和参考价", () => {
    const trades = [...three(), fill({ timestamp: 10_120, price: 0.6 })];
    const [c] = detectHeavyOrderCandidates(
      trades,
      seeded("巨鲸（合单影子）"),
      ctx(),
    );
    expect(c.formationTs).toBe(10_080);
    expect(c.referencePrice).toBeCloseTo(0.41937, 4);
    expect(c.totalNetUsd).toBe(80_000);
  });
});

describe("影子档判据的边界", () => {
  const p = () => seeded("巨鲸（合单影子）");

  it("相邻成交间隔超过合单间隔就是两张,各自不过线 → 没有候选", () => {
    const trades = [
      fill({ timestamp: 10_000 }),
      fill({ timestamp: 10_121 }),
      fill({ timestamp: 10_242 }),
    ];
    expect(detectHeavyOrderCandidates(trades, p(), ctx())).toEqual([]);
    // 间隔刚好等于 120 秒算同一张。
    const edge = [
      fill({ timestamp: 10_000 }),
      fill({ timestamp: 10_120 }),
      fill({ timestamp: 10_240 }),
    ];
    expect(detectHeavyOrderCandidates(edge, p(), ctx())).toHaveLength(1);
  });

  it("间隔和最长时长读 ctx.orderRule(合单引擎的配置)", () => {
    const trades = [
      fill({ timestamp: 10_000 }),
      fill({ timestamp: 10_060 }),
      fill({ timestamp: 10_120 }),
    ];
    expect(
      detectHeavyOrderCandidates(
        trades,
        p(),
        ctx({ orderRule: { gapSec: 30, maxSpanSec: 600 } }),
      ),
    ).toEqual([]);
    expect(
      detectHeavyOrderCandidates(
        trades,
        p(),
        ctx({ orderRule: { gapSec: 60, maxSpanSec: 600 } }),
      ),
    ).toHaveLength(1);
  });

  it("超过最长时长的成交开下一张:十笔各 6 千、相邻 100 秒,按钱包合计 6 万也不过线", () => {
    const trades = Array.from({ length: 10 }, (_, i) =>
      fill({ timestamp: 9_200 + i * 100, usd: 6_000 }),
    );
    expect(detectHeavyOrderCandidates(trades, p(), ctx())).toEqual([]);
  });

  it("名单外钱包、做市商、卖出都不算;minWalletScore 照判", () => {
    const out = "0xout";
    const mm = "0xmm";
    const smart = new Map([
      [W, tag({ score: 70 })],
      [mm, tag({ isMarketMaker: true })],
    ]);
    const big = (wallet: string, side: "BUY" | "SELL" = "BUY") =>
      fill({ proxyWallet: wallet, side, usd: 60_000 });
    expect(
      detectHeavyOrderCandidates(
        [big(out), big(mm), big(W, "SELL")],
        p(),
        ctx({ smart }),
      ),
    ).toEqual([]);
    expect(
      detectHeavyOrderCandidates(
        [big(W)],
        { ...p(), minWalletScore: 80 },
        ctx({ smart }),
      ),
    ).toEqual([]);
    expect(
      detectHeavyOrderCandidates([big(W)], p(), ctx({ smart })),
    ).toHaveLength(1);
  });

  it("翻页重发的同一笔成交只算一次", () => {
    const a = fill({ timestamp: 10_000, usd: 30_000 });
    expect(detectHeavyOrderCandidates([a, { ...a }], p(), ctx())).toEqual([]);
  });

  it("新鲜度按形成时刻判:过线那一笔太旧,后面的成交再新也不开", () => {
    const trades = [
      fill({ timestamp: 10_000, usd: 30_000 }),
      fill({ timestamp: 10_060, usd: 30_000 }),
      fill({ timestamp: 10_120, usd: 30_000 }),
    ];
    expect(
      detectHeavyOrderCandidates(trades, p(), ctx({ nowSec: 10_060 + 900 })),
    ).toHaveLength(1);
    expect(
      detectHeavyOrderCandidates(trades, p(), ctx({ nowSec: 10_060 + 901 })),
    ).toEqual([]);
  });

  it("同一个(市场、方向)几张过线的合单取合计最大的一张", () => {
    const W2 = "0xw2";
    const smart = new Map([
      [W, tag()],
      [W2, tag({ score: 90 })],
    ]);
    const trades = [
      fill({ timestamp: 10_000, usd: 30_000, price: 0.5 }),
      fill({ timestamp: 10_030, usd: 30_000, price: 0.5 }),
      fill({ proxyWallet: W2, timestamp: 10_010, usd: 45_000, price: 0.6 }),
      fill({ proxyWallet: W2, timestamp: 10_050, usd: 45_000, price: 0.6 }),
      // 另一边(No)单独一个候选。
      fill({
        asset: "tok-no",
        outcome: "No",
        outcomeIndex: 1,
        timestamp: 10_020,
        usd: 55_000,
      }),
    ];
    const out = detectHeavyOrderCandidates(trades, p(), ctx({ smart }));
    expect(out).toHaveLength(2);
    const yes = out.find((c) => c.outcome === "Yes")!;
    expect(yes.wallets).toEqual([{ wallet: W2, netUsd: 90_000, score: 90 }]);
    expect(yes.formationTs).toBe(10_050);
    expect(yes.referencePrice).toBeCloseTo(0.6, 10);
  });

  it("minOrderUsd 缺失或非正:没有候选", () => {
    const trades = [fill({ usd: 90_000 })];
    expect(
      detectHeavyOrderCandidates(
        trades,
        { ...p(), minOrderUsd: undefined },
        ctx(),
      ),
    ).toEqual([]);
    expect(
      detectHeavyOrderCandidates(trades, { ...p(), minOrderUsd: 0 }, ctx()),
    ).toEqual([]);
  });
});

describe("策略循环:影子档照常开纸面仓、记纸面信号", () => {
  it("三笔各 2 万:只有影子档开仓,形成时刻是第三笔,聪明钱均价是三笔的加权均价", async () => {
    const db = openDb(":memory:");
    try {
      const trades = [
        fill({ timestamp: 10_000, price: 0.4, transactionHash: "0xr1" }),
        fill({ timestamp: 10_040, price: 0.42, transactionHash: "0xr2" }),
        fill({ timestamp: 10_080, price: 0.44, transactionHash: "0xr3" }),
      ];
      await runFollowCycle({
        db,
        fetchWindow: async () => ({ trades }),
        getSmart: () => new Map([[W, tag()]]),
        fetchPrice: async () => 0.45,
        getMeta: async () => ({}),
        nowSec: 10_200,
      });
      const rows = db
        .prepare(
          `SELECT st.name, p.formation_ts, p.smart_avg_price, p.status
             FROM follow_positions p JOIN follow_strategies st ON st.id = p.strategy_id`,
        )
        .all() as {
        name: string;
        formation_ts: number;
        smart_avg_price: number;
        status: string;
      }[];
      expect(rows.map((r) => r.name)).toEqual(["巨鲸（合单影子）"]);
      expect(rows[0].formation_ts).toBe(10_080);
      expect(rows[0].smart_avg_price).toBeCloseTo(0.41937, 4);
      expect(rows[0].status).toBe("open");
      const sig = db
        .prepare(
          `SELECT st.name, s.formation_ts, s.total_net_usd FROM strategy_signals s
             JOIN follow_strategies st ON st.id = s.strategy_id`,
        )
        .all() as {
        name: string;
        formation_ts: number;
        total_net_usd: number;
      }[];
      expect(sig).toEqual([
        {
          name: "巨鲸（合单影子）",
          formation_ts: 10_080,
          total_net_usd: 60_000,
        },
      ]);
    } finally {
      db.close();
    }
  });
});
