import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rateLimit, resetRateLimiter } from "./apiGuard";
import type { WalletLocal } from "./bigWinners";
import {
  CARD_POSITIONS_SHOWN,
  formatWalletCardTg,
  isProfileHandle,
  loadWalletCard,
  parseWalletInput,
  snapshotHoldings,
  telegramSubject,
  type BotSubject,
  type CardHoldings,
  type WalletCard,
  type WalletCardDeps,
} from "./botWallet";
import { VIEW_NOTICE } from "./contractViews";
import { openDb, type DB } from "./db";
import type { Holding, HoldingsSummary } from "./holdings";
import { ROW_MAX_AGE_SEC } from "./smartPositions";
import { grantPlan, setStatus, upsertUserByTgChat } from "./users";
import { composeWalletPnl, type PnlPoint } from "./walletPnl";
import { WALLET_PNL_LIMITS, type WalletPnlResult } from "./walletPnlService";
import { WALLET_PROFILE_LIMITS, type WalletStats } from "./walletStats";

const NOW = 1_800_000_000; // 2027-01-15 08:00 UTC
const DAY = 86_400;
const W = (n: number) => `0xab${n.toString(16).padStart(38, "0")}`;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const ANON: BotSubject = { key: "tg:42", multiplier: 0.5 };

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  resetRateLimiter();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

const stats = (over: Partial<WalletStats> = {}): WalletStats => ({
  winRate: 0.62,
  netPnl: 48_000,
  roi: 0.18,
  settledCount: 120,
  truncated: false,
  marketsTraded: 300,
  isMarketMaker: false,
  economicPnl: 45_000,
  ...over,
});

const holding = (n: number, value: number): Holding => ({
  title: `Market ${n}`,
  conditionId: cid(n),
  slug: `m-${n}`,
  eventSlug: `e-${n}`,
  outcome: "Yes",
  size: value * 2,
  avgPrice: 0.4,
  curPrice: 0.5,
  currentValue: value,
  cashPnl: value * 0.2,
  percentPnl: 25,
  endDate: null,
});

const book = (values: number[], truncated = false): HoldingsSummary => ({
  holdings: values.map((v, i) => holding(i + 1, v)),
  totalValue: values.reduce((s, v) => s + v, 0),
  totalCashPnl: 0,
  count: values.length,
  truncated,
});

const pt = (ts: number, over: Partial<PnlPoint> = {}): PnlPoint => ({
  ts,
  realizedMarket: null,
  realizedLp: null,
  realizedCombo: null,
  unrealized: null,
  positionPnl: null,
  tradePnl: null,
  economicPnl: null,
  walletIncome: null,
  makerRebate: null,
  takerRebate: null,
  rewardIncome: null,
  yieldIncome: null,
  referralIncome: null,
  feesPaid: null,
  feesRefunded: null,
  deposits: null,
  withdrawals: null,
  ...over,
});

const pnlOf = (points: PnlPoint[]): WalletPnlResult => ({
  ...composeWalletPnl(W(0), points, null, NOW),
  fetchedAt: NOW,
});

function seedPool(address: string, score: number | null, whitelist = false) {
  db.prepare(
    "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist, updated_at) VALUES (?, ?, 0.6, ?, ?)",
  ).run(address, score, whitelist ? 1 : 0, NOW);
}

/** 本地战绩缓存里的一行(settled 10 个市场)。 */
function seedStatsRow(address: string, fetchedAt: number, marketsTraded = 20) {
  db.prepare(
    `INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at, economic_pnl)
     VALUES (?, 0.5, 1000, 0.1, 10, 0, ?, ?, 900)`,
  ).run(address, marketsTraded, fetchedAt);
}

type SnapRow = { n: number; value: number; cost: number; size: number; price: number | null };

function seedSnapshot(address: string, rows: SnapRow[], ts: number, name: string | null = null) {
  const ins = db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, name, size, cost_usd, cur_price, value_usd, fetched_at)
     VALUES (?, ?, 0, 'Yes', ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    ins.run(address, cid(r.n), `Snap ${r.n}`, name, r.size, r.cost, r.price, r.value, ts);
  }
}

const neverCalled = () =>
  vi.fn(async (): Promise<never> => {
    throw new Error("should not be called");
  });

describe("parseWalletInput / isProfileHandle", () => {
  const addr = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";

  it("裸地址和 Polymarket 主页链接 → 小写地址;别的都不认", () => {
    const lower = addr.toLowerCase();
    expect(parseWalletInput(addr)).toBe(lower);
    expect(parseWalletInput(`  ${addr}\n`)).toBe(lower);
    expect(parseWalletInput(`https://polymarket.com/profile/${addr}`)).toBe(lower);
    expect(parseWalletInput(`polymarket.com/profile/${addr}?tab=activity`)).toBe(lower);
    expect(parseWalletInput(`https://www.polymarket.com/profile/${addr}/`)).toBe(lower);
    // conditionId(64 位)、少一位、别的站、@用户名、句子里夹着地址:都不是
    expect(parseWalletInput(cid(1))).toBeNull();
    expect(parseWalletInput(addr.slice(0, -1))).toBeNull();
    expect(parseWalletInput(`https://evil.example/profile/${addr}`)).toBeNull();
    expect(parseWalletInput("https://polymarket.com/@whale")).toBeNull();
    expect(parseWalletInput(`看看 ${addr}`)).toBeNull();
    expect(parseWalletInput("")).toBeNull();
  });

  it("@用户名主页链接单独认出来(换成地址要再问上游,bot 不替人问)", () => {
    expect(isProfileHandle("https://polymarket.com/@whale")).toBe(true);
    expect(isProfileHandle("polymarket.com/@a.b-c_d")).toBe(true);
    expect(isProfileHandle("@whale")).toBe(false);
    expect(isProfileHandle(addr)).toBe(false);
    expect(isProfileHandle(`https://polymarket.com/profile/${addr}`)).toBe(false);
  });
});

describe("telegramSubject", () => {
  it("没绑定网站账户 → tg:<chatId>,匿名倍率", () => {
    expect(telegramSubject(db, 42, NOW)).toEqual({ key: "tg:42", multiplier: 0.5 });
  });

  it("绑定了没暂停的账户 → user:<id>,按会员档的倍率;过期的付费档按免费算;暂停了退回 tg", () => {
    const u = upsertUserByTgChat(db, { chatId: "42", username: "kyd" }, NOW);
    expect(telegramSubject(db, 42, NOW)).toEqual({ key: `user:${u.id}`, multiplier: 1 });
    grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW);
    expect(telegramSubject(db, 42, NOW)).toEqual({ key: `user:${u.id}`, multiplier: 2 });
    expect(telegramSubject(db, 42, NOW + 31 * DAY)).toEqual({ key: `user:${u.id}`, multiplier: 1 });
    expect(telegramSubject(db, 43, NOW).key).toBe("tg:43");
    setStatus(db, u.id, "suspended");
    expect(telegramSubject(db, 42, NOW)).toEqual({ key: "tg:42", multiplier: 0.5 });
  });
});

describe("loadWalletCard", () => {
  it("健康、有预算:战绩、盈亏、持仓都取实时;卡上带池内身份和显示名,战绩写进共享缓存", async () => {
    const a = W(1);
    seedPool(a, 86, true);
    seedSnapshot(a, [{ n: 9, value: 100, cost: 50, size: 200, price: 0.5 }], NOW - 600, "whale1");
    const statsFetcher = vi.fn(async () => stats());
    const getPnl = vi.fn(async () => pnlOf([pt(NOW - DAY, { economicPnl: 40_000 })]));
    const fetchHoldings = vi.fn(async () => book([9000, 5000, 3000, 1000, 500]));
    const c = await loadWalletCard(db, a, {
      subject: ANON,
      nowSec: NOW,
      healthOk: true,
      statsFetcher,
      getPnl,
      fetchHoldings,
    });
    expect(statsFetcher).toHaveBeenCalledWith(a);
    expect(getPnl).toHaveBeenCalledWith(a);
    expect(fetchHoldings).toHaveBeenCalledWith(a);
    expect(c).toMatchObject({
      address: a,
      name: "whale1",
      local: { status: "whitelist", score: 86, isMarketMaker: false },
      stats: stats(),
      localOnly: null,
      pnlGap: null,
      holdingsFailed: false,
      builtAt: NOW,
    });
    expect(c.pnl?.latest?.economicPnl).toBe(40_000);
    expect(c.holdings).toMatchObject({
      source: "live",
      asOf: NOW,
      count: 5,
      totalValue: 18_500,
      truncated: false,
    });
    expect(c.holdings!.top).toHaveLength(CARD_POSITIONS_SHOWN);
    expect(c.holdings!.top[0]).toEqual({
      conditionId: cid(1),
      title: "Market 1",
      outcome: "Yes",
      valueUsd: 9000,
      avgPrice: 0.4,
      curPrice: 0.5,
      pnlUsd: 1800,
    });
    // 档案页、Discord /wallet 读的是同一行 24 小时缓存
    expect(db.prepare("SELECT settled_count FROM wallet_stats WHERE wallet = ?").get(a)).toEqual({
      settled_count: 120,
    });
  });

  it("第一次查的钱包:做市判断以刚取回来的战绩为准", async () => {
    const c = await loadWalletCard(db, W(2), {
      subject: ANON,
      nowSec: NOW,
      healthOk: true,
      statsFetcher: async () => stats({ marketsTraded: 4000, isMarketMaker: true, winRate: null, roi: null }),
      getPnl: async () => pnlOf([]),
      fetchHoldings: async () => book([]),
    });
    expect(c.local.isMarketMaker).toBe(true);
  });

  it("预算和网页同一只桶:绑定了账户的 chat 扣 user:<id>,那份用完就只读本地;盈亏拆解是另一只桶", async () => {
    const a = W(3);
    const u = upsertUserByTgChat(db, { chatId: "42" }, NOW);
    const subject = telegramSubject(db, 42, NOW);
    // 网页那边已经把这一分钟的档案额度用完(free 倍率 1 → 120)
    rateLimit(`wallet-profile:user:${u.id}`, 120, 60_000, NOW * 1000, 120);
    seedStatsRow(a, NOW - 30 * DAY); // 早过了 24 小时;只读本地时照样拿来用
    seedSnapshot(a, [{ n: 1, value: 800, cost: 1000, size: 2000, price: 0.4 }], NOW - 1800);
    const statsFetcher = neverCalled();
    const fetchHoldings = neverCalled();
    const getPnl = vi.fn(async () => pnlOf([pt(NOW - DAY, { economicPnl: 1 })]));
    const c = await loadWalletCard(db, a, {
      subject,
      nowSec: NOW,
      healthOk: true,
      statsFetcher,
      getPnl,
      fetchHoldings,
    });
    expect(statsFetcher).not.toHaveBeenCalled();
    expect(fetchHoldings).not.toHaveBeenCalled();
    expect(c.localOnly).toBe("budget");
    expect(c.stats?.settledCount).toBe(10);
    expect(c.holdings?.source).toBe("snapshot");
    expect(c.holdingsFailed).toBe(false);
    expect(getPnl).toHaveBeenCalledTimes(1);
    expect(c.pnlGap).toBeNull();
  });

  it(`全站那层用完也一样(网页、Discord、别的 chat 共用 ${WALLET_PROFILE_LIMITS.global} 次/分钟)`, async () => {
    rateLimit(
      "wallet-profile:__all__",
      WALLET_PROFILE_LIMITS.global,
      60_000,
      NOW * 1000,
      WALLET_PROFILE_LIMITS.global,
    );
    const c = await loadWalletCard(db, W(4), {
      subject: ANON,
      nowSec: NOW,
      healthOk: true,
      statsFetcher: neverCalled(),
      getPnl: async () => pnlOf([]),
      fetchHoldings: neverCalled(),
    });
    expect(c.localOnly).toBe("budget");
    expect(c.stats).toBeNull();
    expect(c.holdings).toBeNull();
  });

  it("没绑定的 chat 按匿名倍率:盈亏拆解一分钟 7 次(30 × 0.5 ÷ 每次 2),过了这一分钟恢复", async () => {
    const getPnl = vi.fn(async () => pnlOf([pt(NOW - DAY, { economicPnl: 1 })]));
    const deps: WalletCardDeps = {
      subject: ANON,
      healthOk: true,
      statsFetcher: async () => stats(),
      getPnl,
      fetchHoldings: async () => book([]),
    };
    const gaps: (string | null)[] = [];
    for (let i = 0; i < 8; i++) {
      gaps.push((await loadWalletCard(db, W(100 + i), { ...deps, nowSec: NOW })).pnlGap);
    }
    expect(WALLET_PNL_LIMITS).toMatchObject({ perIp: 30, cost: 2 });
    expect(gaps).toEqual([null, null, null, null, null, null, null, "budget"]);
    expect(getPnl).toHaveBeenCalledTimes(7);
    expect((await loadWalletCard(db, W(120), { ...deps, nowSec: NOW + 60 })).pnlGap).toBeNull();
  });

  it("引擎不健康:一个上游请求都不打、也不扣预算;战绩读本地缓存,持仓读快照", async () => {
    const a = W(5);
    seedStatsRow(a, NOW - 30 * DAY);
    seedSnapshot(
      a,
      [
        { n: 1, value: 800, cost: 1000, size: 2000, price: 0.4 },
        { n: 2, value: 1200, cost: 600, size: 1500, price: 0.8 },
      ],
      NOW - 1800,
    );
    // 档案额度只剩一次(60 − 3)
    rateLimit("wallet-profile:tg:42", 60, 60_000, NOW * 1000, 57);
    const boom = neverCalled();
    const c = await loadWalletCard(db, a, {
      subject: ANON,
      nowSec: NOW,
      healthOk: false,
      statsFetcher: boom,
      getPnl: boom,
      fetchHoldings: boom,
    });
    expect(boom).not.toHaveBeenCalled();
    expect(c).toMatchObject({ localOnly: "unhealthy", pnl: null, pnlGap: "unhealthy", holdingsFailed: false });
    expect(c.stats?.settledCount).toBe(10);
    expect(c.holdings).toMatchObject({ source: "snapshot", asOf: NOW - 1800, count: 2, totalValue: 2000 });
    expect(c.holdings!.top.map((x) => x.conditionId)).toEqual([cid(2), cid(1)]);
    // 那一次额度还在:健康了马上能取实时
    const live = await loadWalletCard(db, a, {
      subject: ANON,
      nowSec: NOW,
      healthOk: true,
      statsFetcher: async () => stats(),
      getPnl: async () => pnlOf([]),
      fetchHoldings: async () => book([10]),
    });
    expect(live.localOnly).toBeNull();
    expect(live.holdings?.source).toBe("live");
  });

  it("上游没答上:战绩空着、盈亏记 failed、持仓退回快照;失败不进持仓缓存,取到的缓存一分钟", async () => {
    const a = W(6);
    seedSnapshot(a, [{ n: 3, value: 500, cost: 400, size: 1000, price: 0.5 }], NOW - 900);
    const down = async (): Promise<never> => {
      throw new Error("503");
    };
    const c = await loadWalletCard(db, a, {
      subject: ANON,
      nowSec: NOW,
      healthOk: true,
      statsFetcher: down,
      getPnl: down,
      fetchHoldings: down,
    });
    expect(c).toMatchObject({ stats: null, localOnly: null, pnl: null, pnlGap: "failed", holdingsFailed: true });
    expect(c.holdings?.source).toBe("snapshot");

    const fetchHoldings = vi.fn(async () => book([700]));
    const deps: WalletCardDeps = { subject: ANON, nowSec: NOW, healthOk: true, statsFetcher: down, getPnl: down, fetchHoldings };
    const again = await loadWalletCard(db, a, deps);
    expect(again.holdings).toMatchObject({ source: "live", count: 1, totalValue: 700 });
    expect(again.holdingsFailed).toBe(false);
    await loadWalletCard(db, a, deps);
    expect(fetchHoldings).toHaveBeenCalledTimes(1);
  });

  it("上游没答上、快照里也没有:持仓是 null,标没取到", async () => {
    const c = await loadWalletCard(db, W(7), {
      subject: ANON,
      nowSec: NOW,
      healthOk: true,
      statsFetcher: async () => stats(),
      getPnl: async () => pnlOf([]),
      fetchHoldings: async () => {
        throw new Error("timeout");
      },
    });
    expect(c.holdings).toBeNull();
    expect(c.holdingsFailed).toBe(true);
  });

  it("显示名先看池内快照,再看大赢家榜上见过的;都没有是 null", async () => {
    const deps: WalletCardDeps = { subject: ANON, nowSec: NOW, healthOk: false };
    db.prepare(
      `INSERT INTO big_win_sightings (win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd, cost_usd, payout_usd, resolved_at, first_seen_at, board, rank)
       VALUES ('k1', ?, 'market', NULL, NULL, 'M', 'lucky', 1, 1, 2, ?, ?, 'day:overall', 1)`,
    ).run(W(8), NOW - 100, NOW - 50);
    expect((await loadWalletCard(db, W(8), deps)).name).toBe("lucky");
    seedSnapshot(W(8), [{ n: 1, value: 10, cost: 5, size: 20, price: 0.5 }], NOW - 60, "pooled");
    expect((await loadWalletCard(db, W(8), deps)).name).toBe("pooled");
    expect((await loadWalletCard(db, W(9), deps)).name).toBeNull();
  });
});

describe("snapshotHoldings", () => {
  it(`只取最新快照往前 ${ROW_MAX_AGE_SEC / 3600} 小时以内的行;按现值排;没拍完整本标截断;不在快照里是 null`, () => {
    const a = W(10);
    expect(snapshotHoldings(db, a)).toBeNull();
    seedSnapshot(a, [{ n: 1, value: 100, cost: 50, size: 200, price: 0.5 }], NOW - ROW_MAX_AGE_SEC - 1);
    seedSnapshot(W(11), [{ n: 2, value: 10, cost: 5, size: 20, price: 0.5 }], NOW);
    expect(snapshotHoldings(db, a)).toBeNull();
    seedSnapshot(
      a,
      [
        { n: 3, value: 300, cost: 600, size: 1000, price: 0.3 },
        { n: 4, value: 900, cost: 300, size: 1000, price: 0.9 },
      ],
      NOW - 60,
    );
    expect(snapshotHoldings(db, a)?.truncated).toBe(false);
    db.prepare("INSERT INTO smart_positions_wallets (wallet, fetched_at, complete) VALUES (?, ?, 0)").run(a, NOW - 60);
    const h = snapshotHoldings(db, a)!;
    expect(h).toMatchObject({ source: "snapshot", asOf: NOW - 60, count: 2, totalValue: 1200, truncated: true });
    expect(h.top).toEqual([
      { conditionId: cid(4), title: "Snap 4", outcome: "Yes", valueUsd: 900, avgPrice: 0.3, curPrice: 0.9, pnlUsd: 600 },
      { conditionId: cid(3), title: "Snap 3", outcome: "Yes", valueUsd: 300, avgPrice: 0.6, curPrice: 0.3, pnlUsd: -300 },
    ]);
  });
});

// ---------------------------------------------------------------- 排版

const ADDR = W(0x42);
const local = (over: Partial<WalletLocal> = {}): WalletLocal => ({
  status: "pool",
  score: 72,
  winRate: 0.6,
  isMarketMaker: false,
  ...over,
});

// 全口径曲线:2 万 → 6 万(01-07,高点)→ 3 万(01-09,低点)→ 5 万(01-14,最新)
const PNL = pnlOf([
  pt(NOW - 10 * DAY, { economicPnl: 20_000 }),
  pt(NOW - 8 * DAY, { economicPnl: 60_000 }),
  pt(NOW - 6 * DAY, { economicPnl: 30_000 }),
  pt(NOW - DAY, {
    economicPnl: 50_000,
    tradePnl: 48_000,
    positionPnl: 45_000,
    walletIncome: 5_000,
    feesPaid: -1_200,
  }),
]);

const LIVE: CardHoldings = {
  source: "live",
  asOf: NOW,
  count: 12,
  totalValue: 64_000,
  truncated: false,
  top: [
    {
      conditionId: cid(1),
      title: "Will <BTC> & ETH hit $100k?",
      outcome: "Yes",
      valueUsd: 30_000,
      avgPrice: 0.42,
      curPrice: 0.55,
      pnlUsd: 7_090,
    },
    { conditionId: cid(2), title: "Market B", outcome: "No", valueUsd: 20_000, avgPrice: null, curPrice: 0.3, pnlUsd: null },
    { conditionId: cid(3), title: "", outcome: "", valueUsd: 4_000, avgPrice: 0.5, curPrice: 0.25, pnlUsd: -2_000 },
  ],
};

const cardOf = (over: Partial<WalletCard> = {}): WalletCard => ({
  address: ADDR,
  name: "whale",
  local: local(),
  stats: stats(),
  localOnly: null,
  pnl: PNL,
  pnlGap: null,
  holdings: LIVE,
  holdingsFailed: false,
  builtAt: NOW,
  ...over,
});

const section = (html: string, head: string) =>
  html.split("\n\n").find((b) => b.startsWith(head)) ?? "";

describe("formatWalletCardTg", () => {
  it("默认:身份、战绩、盈亏拆解、大仓四段,空行隔开;站内链接和免责声明在最后", () => {
    const html = formatWalletCardTg(cardOf(), { publicUrl: "https://ww.example/" });
    const blocks = html.split("\n\n");
    expect(blocks).toHaveLength(5);
    expect(blocks[0]).toBe(`👛 <b>钱包 whale</b>\n<code>${ADDR}</code>\n聪明钱池内 · 评分 72（中档）`);
    expect(blocks[1]).toBe(
      "<b>已结算战绩</b>\n已结算 120 个市场 · 胜率 62.0% · ROI +18.0%\n净盈亏 <b>+$48K</b>（主页口径，评分用的就是它）",
    );
    expect(blocks[2]).toBe(
      [
        "<b>盈亏拆解</b>（官方曲线，截至 01-14）",
        "全口径 <b>+$50K</b> · 主页口径 +$48K",
        "买卖与持仓 +$45K · 返佣与奖励 +$5K · 手续费净支出 $1K",
        "盈利主要来自买卖本身，返佣和奖励只占 10%。",
        "最大回撤 $30K（01-07 → 01-09，还没收复）",
        "全口径扣了手续费、算上返佣和奖励；只展示，评分仍按主页口径",
      ].join("\n"),
    );
    expect(blocks[3]).toBe(
      [
        "<b>当前大仓</b>（实时，共 12 个仓 · 现值 $64K）",
        `1. <a href="https://ww.example/market/${cid(1)}">Will &lt;BTC&gt; &amp; ETH hit $100k?</a> — Yes`,
        "   现值 $30K · 均价 42¢ → 现价 55¢ · 浮动 +$7K",
        `2. <a href="https://ww.example/market/${cid(2)}">Market B</a> — No`,
        "   现值 $20K",
        `3. <a href="https://ww.example/market/${cid(3)}">${cid(3).slice(0, 10)}</a> — ?`,
        "   现值 $4K · 均价 50¢ → 现价 25¢ · 浮动 -$2K",
      ].join("\n"),
    );
    expect(blocks[4]).toBe(
      [
        `🔗 <a href="https://ww.example/wallet/${ADDR}">完整档案</a> · <a href="https://polymarket.com/profile/${ADDR}">Polymarket</a>`,
        VIEW_NOTICE,
      ].join("\n"),
    );
  });

  it("没配 publicUrl:不出站内链接,Polymarket 主页照给;没有显示名用缩写地址", () => {
    const html = formatWalletCardTg(cardOf({ name: null }));
    expect(html).not.toContain("完整档案");
    expect(html).not.toContain("/market/");
    expect(html).toContain(`🔗 <a href="https://polymarket.com/profile/${ADDR}">Polymarket</a>`);
    expect(html).toContain(`1. Will &lt;BTC&gt; &amp; ETH hit $100k? — Yes`);
    expect(html.startsWith(`👛 <b>钱包 ${ADDR.slice(0, 6)}…${ADDR.slice(-4)}</b>`)).toBe(true);
  });

  it("身份那一行:白名单、池内没评分、候选、不在池里、做市", () => {
    const head = (l: WalletLocal) => formatWalletCardTg(cardOf({ local: l })).split("\n\n")[0].split("\n").slice(2);
    expect(head(local({ status: "whitelist", score: 85.6 }))).toEqual(["🏆 本站白名单 · 评分 86（高档）"]);
    expect(head(local({ score: 41 }))).toEqual(["聪明钱池内 · 评分 41（低档）"]);
    expect(head(local({ score: null }))).toEqual(["聪明钱池内 · 评分还没算出来"]);
    expect(head(local({ status: "candidate", score: null }))).toEqual(["候选：30 天内有入池证据，还没进池"]);
    expect(head(local({ status: "none", score: null }))).toEqual(["不在本站的聪明钱池里"]);
    expect(head(local({ status: "none", score: null, isMarketMaker: true }))).toEqual([
      "不在本站的聪明钱池里",
      "做市机器人（交易过 1000 个以上市场），胜率不适用",
    ]);
  });

  it("战绩那一段:没结算过、做市、样本截断、净盈亏没给、这次没取到的两种", () => {
    const block = (over: Partial<WalletCard>) => section(formatWalletCardTg(cardOf(over)), "<b>已结算战绩</b>");
    expect(block({ stats: stats({ settledCount: 0, winRate: null, roi: null }) })).toContain("还没有已结算的市场");
    expect(block({ stats: stats({ isMarketMaker: true }) })).toContain("已结算 120 个市场 · 做市机器人，胜率和 ROI 不适用");
    expect(block({ stats: stats({ truncated: true, winRate: null, roi: null }) })).toContain(
      "已结算 120 个市场以上 · 样本截断，胜率和 ROI 不算",
    );
    expect(block({ stats: stats({ roi: -0.051, winRate: null }) })).toContain("已结算 120 个市场 · ROI -5.1%");
    expect(block({ stats: stats({ netPnl: null }) })).toContain("净盈亏：上游没给");
    expect(block({ stats: stats({ netPnl: -3_400 }) })).toContain("净盈亏 <b>-$3K</b>");
    expect(block({ stats: null, localOnly: "budget" })).toBe(
      "<b>已结算战绩</b>\n这次没取实时（查询预算用完了），本地缓存里还没有这个钱包的战绩",
    );
    expect(block({ stats: null, localOnly: "unhealthy" })).toContain("这次没取实时（采集引擎状态异常）");
    expect(block({ stats: null })).toBe("<b>已结算战绩</b>\n战绩暂时取不到（上游没答上），稍后再发一次地址");
  });

  it("盈亏那一段:几种读法、曲线旧了、没数据、这次没取的三种原因", () => {
    const block = (over: Partial<WalletCard>) => section(formatWalletCardTg(cardOf(over)), "<b>盈亏拆解</b>");
    const latest = (p: Partial<PnlPoint>) => pnlOf([pt(NOW - DAY, p)]);
    expect(block({ pnl: latest({ economicPnl: 1_000, positionPnl: 1_000, walletIncome: 0 }) })).toContain(
      "盈利来自买卖本身，没有返佣和奖励。",
    );
    expect(block({ pnl: latest({ economicPnl: 10_000, positionPnl: 3_000, walletIncome: 7_000 }) })).toContain(
      "一半以上的盈利来自返佣和奖励（70%），不是买卖本身。",
    );
    expect(block({ pnl: latest({ economicPnl: 3_000, positionPnl: -5_000, walletIncome: 8_000 }) })).toContain(
      "买卖本身是亏的（-$5K），靠返佣和奖励（+$8K）才转正。",
    );
    const losing = block({ pnl: latest({ economicPnl: -2_000, positionPnl: -2_000, walletIncome: 0 }) });
    expect(losing).toContain("全口径 <b>-$2K</b>");
    expect(losing).toContain("全口径是亏损的。");
    // 收复了的回撤写收复那天
    const recovered = pnlOf([
      pt(NOW - 8 * DAY, { economicPnl: 60_000 }),
      pt(NOW - 6 * DAY, { economicPnl: 30_000 }),
      pt(NOW - 3 * DAY, { economicPnl: 61_000 }),
    ]);
    expect(block({ pnl: recovered })).toContain("最大回撤 $30K（01-07 → 01-09，01-12 收复）");
    // 最新的点比两天还旧:标出来
    expect(block({ pnl: pnlOf([pt(NOW - 5 * DAY, { economicPnl: 1 })]) })).toContain(
      "（官方曲线，截至 01-10，后面还没更新）",
    );
    expect(block({ pnl: pnlOf([]) })).toBe("<b>盈亏拆解</b>\n官方盈亏曲线里没有这个钱包的数据");
    expect(block({ pnl: null, pnlGap: "failed" })).toBe("<b>盈亏拆解</b>\n这次没取到：官方盈亏接口没答上，稍后再试");
    expect(block({ pnl: null, pnlGap: "budget" })).toBe(
      "<b>盈亏拆解</b>\n这次没取（查询预算用完了），一分钟后再发一次地址",
    );
    expect(block({ pnl: null, pnlGap: "unhealthy" })).toBe("<b>盈亏拆解</b>\n这次没取（采集引擎状态异常）");
  });

  it("大仓那一段:截断、快照口径带时刻、实时没取到退回快照、什么都没有的几种说法", () => {
    const block = (over: Partial<WalletCard>) => section(formatWalletCardTg(cardOf(over)), "<b>当前大仓</b>");
    expect(block({ holdings: { ...LIVE, truncated: true, count: 100 } })).toContain(
      "（实时，只取了市值最大的 100 个仓 · 现值 $64K）",
    );
    const snap: CardHoldings = { ...LIVE, source: "snapshot", asOf: NOW - 1800 };
    expect(block({ holdings: snap }).split("\n")[0]).toBe(
      "<b>当前大仓</b>（池内持仓快照 01-15 07:30 UTC，共 12 个仓 · 现值 $64K）",
    );
    expect(block({ holdings: { ...snap, truncated: true } })).toContain("只拍了市值最大的 12 个仓");
    expect(block({ holdings: snap, holdingsFailed: true }).split("\n")[1]).toBe(
      "实时持仓这次没取到（上游没答上），下面是快照",
    );
    expect(block({ holdings: { ...LIVE, count: 0, totalValue: 0, top: [] } })).toBe("<b>当前大仓</b>\n没有还开着的仓");
    expect(block({ holdings: null })).toBe("<b>当前大仓</b>\n池内持仓快照里没有这个钱包");
    expect(block({ holdings: null, holdingsFailed: true })).toBe(
      "<b>当前大仓</b>\n实时持仓这次没取到（上游没答上），池内持仓快照里也没有这个钱包",
    );
    expect(block({ holdings: null, localOnly: "budget" })).toBe(
      "<b>当前大仓</b>\n实时持仓这次没取（查询预算用完了），池内持仓快照里也没有这个钱包",
    );
  });

  it("只读本地的两种:尾巴各一句说明,免责声明仍是最后一行", () => {
    const tail = (localOnly: WalletCard["localOnly"]) =>
      formatWalletCardTg(cardOf({ localOnly })).split("\n\n").at(-1)!.split("\n");
    expect(tail("budget")[1]).toBe("⏳ 查询预算用完：这次只读了本地缓存，一分钟后再发一次地址可以取实时数据");
    expect(tail("unhealthy")[1]).toBe("⚠️ 采集引擎状态异常：这次只读了本地缓存，数据可能旧");
    expect(tail("budget").at(-1)).toBe(VIEW_NOTICE);
    expect(tail(null)).toHaveLength(2);
  });

  it("名字和标题里的 HTML 一律转义;很长的截断,整张卡远小于 Telegram 的 4096 字上限", () => {
    const long = "<i>Whale</i> & co ".repeat(20);
    const html = formatWalletCardTg(
      cardOf({
        name: long,
        holdings: {
          ...LIVE,
          top: LIVE.top.map((x) => ({ ...x, title: "A <very> long title ".repeat(10), outcome: "<Yes>".repeat(10) })),
        },
      }),
      { publicUrl: "https://ww.example" },
    );
    expect(html).not.toContain("<i>");
    expect(html).not.toContain("<very>");
    expect(html).not.toContain("<Yes>");
    expect(html).toContain("👛 <b>钱包 &lt;i&gt;Whale&lt;/i&gt; &amp; co");
    expect(html).toContain("…</b>");
    expect(html.length).toBeLessThan(2500);
  });
});
