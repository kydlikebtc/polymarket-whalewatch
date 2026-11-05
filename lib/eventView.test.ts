import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { openDb, type DB } from "./db";
import {
  buildEventView,
  EVENT_ALERT_DAYS,
  EVENT_ALERT_LIMIT,
  EVENT_HOLDERS_PER_SIDE,
  EVENT_MAX_MARKETS,
  eventFlow,
  fetchGammaEvent,
  FLOW_UNAVAILABLE,
  normalizeEventSlug,
  parseGammaEvent,
  priceSum,
  readEventAlerts,
  readEventHoldings,
  readEventOi,
  type GammaEvent,
} from "./eventView";
import type { ScanWindow } from "./scanWindow";
import type { Trade } from "./types";

// 事件页的拼装:纯函数逐个钉,读本地表的三块走临时库,整页用注入的上游。

const cid = (hex: string) => `0x${hex.padStart(64, "0")}`;
const M1 = cid("a1");
const M2 = cid("a2");
const M3 = cid("a3");
const OUT = cid("ff");
const W1 = "0xab00000000000000000000000000000000000001";
const W2 = "0xab00000000000000000000000000000000000002";
const W3 = "0xab00000000000000000000000000000000000003";

const NOW = Date.UTC(2026, 10, 5, 12, 0) / 1000;

const market = (over: Record<string, unknown> = {}) => ({
  conditionId: M1,
  question: "Will the Celtics win the 2027 NBA Finals?",
  groupItemTitle: "Celtics",
  slug: "will-the-celtics-win",
  active: true,
  closed: false,
  outcomes: '["Yes","No"]',
  outcomePrices: '["0.3","0.7"]',
  bestBid: 0.29,
  bestAsk: 0.31,
  lastTradePrice: 0.3,
  oneDayPriceChange: 0.02,
  volume24hr: 50_000,
  volumeNum: 1_000_000,
  liquidityNum: 20_000,
  endDate: "2027-06-30T00:00:00Z",
  negRisk: true,
  ...over,
});

const eventRow = (over: Record<string, unknown> = {}) => ({
  id: 123,
  slug: "nba-champion-2027",
  title: "NBA Champion 2027",
  negRisk: true,
  active: true,
  closed: false,
  endDate: "2027-06-30T00:00:00Z",
  volume24hr: "120000",
  volume: 5_000_000,
  liquidity: 80_000,
  openInterest: 300_000,
  tags: [{ label: "Sports" }, { label: "NBA" }, { label: "Games" }],
  markets: [
    // 大写的 conditionId 要转小写;价格从高到低排在前面。
    market({ conditionId: M1.toUpperCase().replace("0X", "0x") }),
    market({
      conditionId: M2,
      groupItemTitle: "Thunder",
      question: "Will the Thunder win the 2027 NBA Finals?",
      outcomePrices: '["0.45","0.55"]',
      bestBid: 0.44,
      bestAsk: 0.46,
      volume24hr: 70_000,
    }),
    // 已结束的排在最后,哪怕价格最高。
    market({
      conditionId: M3,
      groupItemTitle: "Lakers",
      closed: true,
      active: false,
      outcomePrices: '["0.9","0.1"]',
    }),
    // 占位:还没有 conditionId。
    market({ conditionId: "", groupItemTitle: "Other" }),
    market({ conditionId: null, groupItemTitle: "Team X" }),
    // 同一个市场列了两遍:只算一次。
    market({ conditionId: M2, groupItemTitle: "Thunder (dup)" }),
  ],
  ...over,
});

const parsed = (over: Record<string, unknown> = {}): GammaEvent => {
  const ev = parseGammaEvent(eventRow(over));
  if (!ev) throw new Error("fixture did not parse");
  return ev;
};

const trade = (over: Partial<Trade> & { n: number }): Trade => {
  const { n, ...rest } = over;
  return {
    proxyWallet: W1,
    side: "BUY",
    asset: `asset-${n}`,
    conditionId: M1,
    size: 40_000,
    price: 0.5,
    timestamp: NOW - 3600,
    title: "t",
    slug: "s",
    eventSlug: "nba-champion-2027",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: `0x${n.toString(16).padStart(64, "0")}`,
    ...rest,
  };
};

describe("normalizeEventSlug", () => {
  it("收下小写短名,大写和百分号编码先规整", () => {
    expect(normalizeEventSlug("nba-champion-2027")).toBe("nba-champion-2027");
    expect(normalizeEventSlug(" NBA-Champion-2027 ")).toBe("nba-champion-2027");
    expect(normalizeEventSlug("nba%2Dchampion")).toBe("nba-champion");
  });

  it("不合格的回 null", () => {
    for (const bad of [
      "",
      "-leading-dash",
      "has space",
      "slash/inside",
      "under_score",
      "%E0%A4%A",
      "a".repeat(201),
      42,
      null,
      undefined,
    ]) {
      expect(normalizeEventSlug(bad)).toBeNull();
    }
    expect(normalizeEventSlug("a".repeat(200))).toBe("a".repeat(200));
  });
});

describe("parseGammaEvent", () => {
  it("子市场:没结束的在前、按 Yes 价从高到低,占位只计数,重复的只算一次", () => {
    const ev = parsed();
    expect(ev.markets.map((m) => m.conditionId)).toEqual([M2, M1, M3]);
    expect(ev.placeholders).toBe(2);
    expect(ev.overflow).toBe(0);
    const [thunder, celtics] = ev.markets;
    expect(thunder.label).toBe("Thunder");
    expect(celtics).toMatchObject({
      conditionId: M1,
      label: "Celtics",
      question: "Will the Celtics win the 2027 NBA Finals?",
      outcomes: ["Yes", "No"],
      prices: [0.3, 0.7],
      bestBid: 0.29,
      bestAsk: 0.31,
      dayChange: 0.02,
      volume24hUsd: 50_000,
      volumeUsd: 1_000_000,
      liquidityUsd: 20_000,
      closed: false,
    });
  });

  it("事件级读数:字符串数字照收,分类走同一条标签派生", () => {
    expect(parsed()).toMatchObject({
      id: "123",
      slug: "nba-champion-2027",
      title: "NBA Champion 2027",
      negRisk: true,
      closed: false,
      volume24hUsd: 120_000,
      volumeUsd: 5_000_000,
      liquidityUsd: 80_000,
      openInterestUsd: 300_000,
      category: "Sports",
      subcategory: "NBA",
    });
  });

  it("没有 slug 的行回 null;没有标题用 slug;没有标签分类为 null", () => {
    expect(parseGammaEvent({ title: "x", markets: [] })).toBeNull();
    const ev = parseGammaEvent({ slug: "bare", markets: [] });
    expect(ev).toMatchObject({
      title: "bare",
      category: null,
      subcategory: null,
      markets: [],
      placeholders: 0,
      negRisk: false,
    });
  });

  it("负风险:事件行没给字段时,看子市场是不是全都标了", () => {
    expect(parsed({ negRisk: undefined }).negRisk).toBe(true);
    const mixed = eventRow({ negRisk: undefined });
    (mixed.markets[1] as Record<string, unknown>).negRisk = false;
    expect(parseGammaEvent(mixed)?.negRisk).toBe(false);
    expect(parsed({ negRisk: false }).negRisk).toBe(false);
    expect(parsed({ negRisk: false, enableNegRisk: true }).negRisk).toBe(true);
  });

  it("越界的价格和负的金额不收", () => {
    const ev = parsed({
      markets: [
        market({ outcomePrices: '["1.5","-0.1"]', bestAsk: 2, volume24hr: -5 }),
      ],
    });
    expect(ev.markets[0]).toMatchObject({
      prices: [null, null],
      bestAsk: null,
      volume24hUsd: null,
    });
  });

  it("超过单页上限的子市场只计数", () => {
    const many = Array.from({ length: EVENT_MAX_MARKETS + 2 }, (_, i) =>
      market({ conditionId: cid((i + 1).toString(16)) }),
    );
    const ev = parsed({ markets: many });
    expect(ev.markets).toHaveLength(EVENT_MAX_MARKETS);
    expect(ev.overflow).toBe(2);
  });
});

describe("fetchGammaEvent", () => {
  it("按 slug 查事件行,只认 slug 对得上的那一行;没有回 null", async () => {
    const urls: string[] = [];
    const fetcher = async (url: string) => {
      urls.push(url);
      return new Response(
        JSON.stringify({
          events: [eventRow({ slug: "other" }), eventRow()],
          next_cursor: null,
        }),
      );
    };
    const ev = await fetchGammaEvent("nba-champion-2027", fetcher);
    expect(ev?.slug).toBe("nba-champion-2027");
    expect(urls[0]).toContain("/events/keyset");
    expect(urls[0]).toContain("slug=nba-champion-2027");
    expect(await fetchGammaEvent("missing", fetcher)).toBeNull();
  });
});

describe("priceSum", () => {
  it("负风险:中间价加总,另给按卖一买齐、按买一卖齐;已结束的不算", () => {
    const ps = priceSum(parsed());
    expect(ps.applicable).toBe(true);
    expect(ps.markets).toBe(2);
    expect(ps.mid).toBeCloseTo(0.75, 10);
    expect(ps.ask).toBeCloseTo(0.77, 10);
    expect(ps.bid).toBeCloseTo(0.73, 10);
    expect(ps.missingQuotes).toBe(0);
  });

  it("有市场缺一边盘口:可成交的两条不给,计数", () => {
    const ev = parsed();
    ev.markets[0].bestAsk = null;
    const ps = priceSum(ev);
    expect(ps).toMatchObject({ applicable: true, ask: null, bid: null });
    expect(ps.mid).toBeCloseTo(0.75, 10);
    expect(ps.missingQuotes).toBe(1);
  });

  it("不是负风险,或开着的有价市场不到两个:不加总", () => {
    expect(priceSum(parsed({ negRisk: false }))).toEqual({
      applicable: false,
      markets: 2,
      mid: null,
      ask: null,
      bid: null,
      missingQuotes: 0,
    });
    const one = parsed({ markets: [market()] });
    expect(priceSum(one).applicable).toBe(false);
  });
});

describe("eventFlow", () => {
  const cids = new Set([M1, M2]);
  const trades = [
    // W1:M1 买 Yes $20k、卖 Yes $10k,M2 买 Yes $15k。
    trade({ n: 1, size: 40_000, price: 0.5 }),
    trade({
      n: 2,
      side: "SELL",
      size: 20_000,
      price: 0.5,
      timestamp: NOW - 60,
    }),
    trade({ n: 3, conditionId: M2, size: 30_000, price: 0.5 }),
    // W2:M1 买 No $12k。
    trade({
      n: 4,
      proxyWallet: W2.toUpperCase().replace("0X", "0x"),
      outcome: "No",
      outcomeIndex: 1,
      size: 24_000,
      price: 0.5,
    }),
    // 深扫两边合并重复的同一笔:只算一次。
    trade({ n: 1, size: 40_000, price: 0.5 }),
    // 别的事件的市场:不算。
    trade({ n: 5, conditionId: OUT, size: 100_000 }),
  ];

  it("事件合计、每个子市场按结果分、重复的只算一次", () => {
    const f = eventFlow(trades, cids);
    expect(f.fills).toBe(4);
    expect(f.buyUsd).toBe(47_000);
    expect(f.sellUsd).toBe(10_000);
    expect(f.walletCount).toBe(2);
    const m1 = f.byMarket.get(M1)!;
    expect(m1.fills).toBe(3);
    // 按 |净额|:No +12k 在 Yes +10k 前面。
    expect(m1.outcomes.map((o) => [o.outcome, o.netUsd])).toEqual([
      ["No", 12_000],
      ["Yes", 10_000],
    ]);
    expect(f.byMarket.get(M2)?.outcomes[0]).toMatchObject({
      outcome: "Yes",
      fills: 1,
      buyUsd: 15_000,
      sellUsd: 0,
      netUsd: 15_000,
    });
    expect(f.byMarket.has(OUT)).toBe(false);
  });

  it("每个钱包跨子市场合计,按买卖合计从大到小;腿按 |净额|", () => {
    const f = eventFlow(trades, cids);
    expect(f.wallets.map((w) => w.wallet)).toEqual([W1, W2]);
    const w1 = f.wallets[0];
    expect(w1).toMatchObject({
      fills: 3,
      markets: 2,
      buyUsd: 35_000,
      sellUsd: 10_000,
      netUsd: 25_000,
      lastTs: NOW - 60,
    });
    expect(w1.legs.map((l) => [l.conditionId, l.netUsd])).toEqual([
      [M2, 15_000],
      [M1, 10_000],
    ]);
    expect(w1.legs[1].lastTs).toBe(NOW - 60);
  });

  it("窗口里没有这个事件的成交:全是 0", () => {
    const f = eventFlow([trade({ n: 9, conditionId: OUT })], cids);
    expect(f).toMatchObject({
      fills: 0,
      buyUsd: 0,
      sellUsd: 0,
      walletCount: 0,
    });
    expect(f.byMarket.size).toBe(0);
    expect(f.wallets).toEqual([]);
  });
});

// ---------------------------------------------------------------- 本地三块

const dir = mkdtempSync(join(tmpdir(), "event-view-"));
let db: DB;
let dbN = 0;
beforeEach(() => {
  // 每个用例一份新库:持仓汇总按库文件名记忆,换文件就不会串。
  db = openDb(join(dir, `t${++dbN}.sqlite`));
});
afterEach(() => db.close());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const position = (
  wallet: string,
  conditionId: string,
  outcomeIndex: 0 | 1,
  valueUsd: number,
  fetchedAt: number,
  name: string | null = null,
) =>
  db
    .prepare(
      `INSERT OR REPLACE INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, name, size, cost_usd, cur_price, value_usd, first_entry_at, fetched_at)
       VALUES (?, ?, ?, ?, 'NBA', 'nba', 'nba-champion-2027', ?, ?, ?, 0.5, ?, ?, ?)`,
    )
    .run(
      wallet,
      conditionId,
      outcomeIndex,
      outcomeIndex === 0 ? "Yes" : "No",
      name,
      valueUsd / 0.5,
      valueUsd * 0.8,
      valueUsd,
      fetchedAt - 86_400,
      fetchedAt,
    );

describe("readEventHoldings", () => {
  it("还没拍过快照:空、不算旧", () => {
    const h = readEventHoldings(db, new Set([M1]), NOW);
    expect(h).toMatchObject({
      snapshotAt: null,
      stale: false,
      walletCount: 0,
      valueUsd: 0,
    });
    expect(h.byMarket.size).toBe(0);
  });

  it("持仓榜的汇总切出这些子市场:人头去重、市值合计、每边前几名", () => {
    const at = NOW - 600;
    position(W1, M1, 0, 30_000, at, "alpha");
    position(W2, M1, 0, 10_000, at);
    position(W2, M2, 1, 8_000, at);
    position(W3, OUT, 0, 50_000, at);
    const h = readEventHoldings(db, new Set([M1, M2]), NOW);
    expect(h.snapshotAt).toBe(at);
    expect(h.stale).toBe(false);
    expect(h.walletCount).toBe(2);
    expect(h.valueUsd).toBe(48_000);
    const m1 = h.byMarket.get(M1)!;
    expect(m1.hedgedWallets).toBe(0);
    expect(m1.sides).toHaveLength(1);
    expect(m1.sides[0]).toMatchObject({
      outcomeIndex: 0,
      outcome: "Yes",
      walletCount: 2,
      valueUsd: 40_000,
    });
    expect(m1.sides[0].wallets.map((w) => [w.wallet, w.name])).toEqual([
      [W1, "alpha"],
      [W2, null],
    ]);
    expect(h.byMarket.get(M2)?.sides[0].outcome).toBe("No");
    expect(h.byMarket.has(OUT)).toBe(false);
  });

  it("每边最多列 EVENT_HOLDERS_PER_SIDE 个;快照太旧标 stale", () => {
    const at = NOW - 4 * 3600;
    for (let i = 0; i < EVENT_HOLDERS_PER_SIDE + 2; i++) {
      position(`0xcd${String(i).padStart(38, "0")}`, M1, 0, 5_000 + i, at);
    }
    const h = readEventHoldings(db, new Set([M1]), NOW);
    expect(h.stale).toBe(true);
    const side = h.byMarket.get(M1)!.sides[0];
    expect(side.walletCount).toBe(EVENT_HOLDERS_PER_SIDE + 2);
    expect(side.wallets).toHaveLength(EVENT_HOLDERS_PER_SIDE);
    expect(h.walletCount).toBe(EVENT_HOLDERS_PER_SIDE + 2);
  });
});

describe("readEventOi", () => {
  const oi = (day: string, conditionId: string, value: number) =>
    db
      .prepare(
        "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, 1)",
      )
      .run(day, conditionId, value, Date.parse(`${day}T00:05:00Z`) / 1000);

  it("每个子市场最近一次读数,和它前一天比;前一天没有给 null", () => {
    oi("2026-11-05", M1, 120_000);
    oi("2026-11-04", M1, 100_000);
    oi("2026-11-04", M2, 50_000);
    oi("2026-11-05", OUT, 1);
    // 太老的读数(最新快照日往前 7 天以外)不看。
    oi("2026-10-01", M3, 9);
    const r = readEventOi(db, new Set([M1, M2, M3]));
    expect(r.latestSnapDay).toBe("2026-11-05");
    expect(r.byMarket.get(M1)).toMatchObject({
      snapDay: "2026-11-05",
      valueUsd: 120_000,
      changeUsd: 20_000,
    });
    expect(r.byMarket.get(M2)).toMatchObject({
      snapDay: "2026-11-04",
      valueUsd: 50_000,
      changeUsd: null,
    });
    expect(r.byMarket.has(M3)).toBe(false);
    expect(r.byMarket.has(OUT)).toBe(false);
  });

  it("还没拍过:latestSnapDay 为 null", () => {
    const r = readEventOi(db, new Set([M1]));
    expect(r.latestSnapDay).toBeNull();
    expect(r.byMarket.size).toBe(0);
  });
});

describe("readEventAlerts", () => {
  let alertN = 0;
  const alert = (type: string, payload: unknown, createdAt: number) =>
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        type,
        `${type}:${createdAt}:${++alertN}`,
        typeof payload === "string" ? payload : JSON.stringify(payload),
        createdAt,
      );

  it("近 30 天落在这些子市场上的:计数按类型、按市场,最近的在前、单笔与成组分开读", () => {
    alert(
      "large",
      {
        conditionId: M1.toUpperCase().replace("0X", "0x"),
        title: "Celtics",
        outcome: "Yes",
        side: "BUY",
        size: 100_000,
        price: 0.3,
        proxyWallet: W1.toUpperCase().replace("0X", "0x"),
      },
      NOW - 3600,
    );
    alert(
      "consensus",
      {
        conditionId: M2,
        title: "Thunder",
        outcome: "Yes",
        totalNetUsd: 42_000,
        avgBuyPrice: 0.44,
        walletCount: 3,
      },
      NOW - 60,
    );
    alert(
      "cohort",
      {
        conditionId: M2,
        title: "Thunder",
        outcome: "No",
        totalNetUsd: 9_000,
        wallets: [{}, {}],
      },
      NOW - 120,
    );
    // 窗口外、别的市场、坏 payload:都不进。
    alert("large", { conditionId: M1 }, NOW - (EVENT_ALERT_DAYS + 1) * 86_400);
    alert("large", { conditionId: OUT }, NOW - 10);
    alert("large", "{not json", NOW - 10);

    const a = readEventAlerts(db, new Set([M1, M2]), NOW);
    expect(a.days).toBe(EVENT_ALERT_DAYS);
    expect(a.total).toBe(3);
    expect(a.byType).toEqual({ large: 1, consensus: 1, cohort: 1 });
    expect(a.byMarket.get(M1)).toBe(1);
    expect(a.byMarket.get(M2)).toBe(2);
    expect(a.recent.map((r) => r.type)).toEqual([
      "consensus",
      "cohort",
      "large",
    ]);
    expect(a.recent[0]).toMatchObject({
      conditionId: M2,
      side: "BUY",
      usd: 42_000,
      price: 0.44,
      wallet: null,
      walletCount: 3,
    });
    expect(a.recent[1]).toMatchObject({ walletCount: 2, price: null });
    expect(a.recent[2]).toMatchObject({
      conditionId: M1,
      title: "Celtics",
      side: "BUY",
      usd: 30_000,
      price: 0.3,
      wallet: W1,
      walletCount: null,
    });
  });

  it("最多列 EVENT_ALERT_LIMIT 条,计数照全量", () => {
    for (let i = 0; i < EVENT_ALERT_LIMIT + 5; i++) {
      alert("smart", { conditionId: M1, size: 1, price: 0.5 }, NOW - i);
    }
    const a = readEventAlerts(db, new Set([M1]), NOW);
    expect(a.total).toBe(EVENT_ALERT_LIMIT + 5);
    expect(a.recent).toHaveLength(EVENT_ALERT_LIMIT);
    expect(a.recent[0].createdAt).toBe(NOW);
  });
});

describe("buildEventView", () => {
  const window = (over: Partial<ScanWindow> = {}): ScanWindow => ({
    trades: [
      trade({ n: 1, size: 40_000 }),
      trade({ n: 2, proxyWallet: W2, conditionId: M2, size: 30_000 }),
    ],
    truncated: false,
    sinceSec: NOW - 86_400,
    effectiveSinceSec: NOW - 86_400,
    ...over,
  });

  it("没有这个事件 → null", async () => {
    const v = await buildEventView(db, "missing", {
      nowSec: NOW,
      fetchEvent: async () => null,
      getWindow: async () => window(),
    });
    expect(v).toBeNull();
  });

  it("五块拼齐:流向带窗口口径,钱包读数从本地查", async () => {
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 80, 1)",
    ).run(W1);
    const v = await buildEventView(db, "nba-champion-2027", {
      nowSec: NOW,
      fetchEvent: async () => parsed(),
      getWindow: async () =>
        window({ truncated: true, effectiveSinceSec: NOW - 7200 }),
    });
    expect(v).not.toBeNull();
    expect(v!.slug).toBe("nba-champion-2027");
    expect(v!.priceSum.applicable).toBe(true);
    expect(v!.flowError).toBeNull();
    expect(v!.flow).toMatchObject({
      hours: 24,
      minUsd: 10_000,
      coveredFrom: NOW - 7200,
      truncated: true,
      fills: 2,
      walletCount: 2,
    });
    expect(v!.locals.get(W1)?.status).toBe("whitelist");
    expect(v!.holdings.snapshotAt).toBeNull();
    expect(v!.oi.latestSnapDay).toBeNull();
    expect(v!.alerts.total).toBe(0);
  });

  it("大额窗口失败不拖垮整页:flow 为 null,对外只写固定的一句", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const v = await buildEventView(db, "nba-champion-2027", {
      nowSec: NOW,
      fetchEvent: async () => parsed(),
      getWindow: async () => {
        throw new Error("data-api 429 at https://upstream.example/v2/trades");
      },
    });
    expect(v!.flow).toBeNull();
    expect(v!.flowError).toBe(FLOW_UNAVAILABLE);
    expect(v!.flowError).not.toContain("upstream.example");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("gamma 失败照抛(路由回 502)", async () => {
    await expect(
      buildEventView(db, "nba-champion-2027", {
        nowSec: NOW,
        fetchEvent: async () => {
          throw new Error("gamma down");
        },
        getWindow: async () => window(),
      }),
    ).rejects.toThrow("gamma down");
  });
});
