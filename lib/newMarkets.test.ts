import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  FEATURE_EVENT_RE,
  NewMarketsSession,
  PATH_MAX_TRACKED,
  PathTracker,
  STATUS_KEY,
  createNewMarketsRunner,
  isShortWindowSlug,
  loadTracking,
  parseNewMarket,
  parseQuote,
  parseResolved,
  pruneNewMarkets,
  readNewMarketsStatus,
  recordNewMarket,
  recordResolved,
  type NewMarketMsg,
  type ResolvedMsg,
} from "./newMarkets";
import type { WsLike } from "./updown/recorder";

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close(ev: { code?: number; reason?: string } = {}) {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.(ev);
  }
  open() {
    this.onopen?.({});
  }
  emit(data: unknown) {
    this.onmessage?.({
      data: typeof data === "string" ? data : JSON.stringify(data),
    });
  }
}

const CID = "0x" + "a".repeat(64);
const CID2 = "0x" + "b".repeat(64);

// 按 docs.polymarket.com/api-reference/wss/market（2026-12-18）的字段写的回放消息。
const NEW_MARKET = {
  event_type: "new_market",
  id: "1031769",
  question: "Will the Fed cut rates in March?",
  market: CID,
  slug: "will-the-fed-cut-rates-in-march",
  description: "…",
  assets_ids: ["111", "222"],
  outcomes: ["Yes", "No"],
  event_message: {
    id: "9001",
    ticker: "fed-march",
    slug: "fed-decision-in-march",
    title: "Fed decision in March?",
    description: "…",
  },
  timestamp: "1766000000000",
  tags: ["Economy", "Fed"],
};
const RESOLVED = {
  event_type: "market_resolved",
  id: "1031769",
  market: CID,
  assets_ids: ["111", "222"],
  winning_asset_id: "111",
  winning_outcome: "Yes",
  timestamp: "1766003600000",
  tags: ["Economy"],
};

describe("解析", () => {
  it("new_market：condition id 小写、事件 slug 和标题取 event_message、毫秒时间", () => {
    const m = parseNewMarket({
      ...NEW_MARKET,
      market: CID.toUpperCase().replace("0X", "0x"),
    });
    expect(m).toEqual({
      conditionId: CID,
      marketId: "1031769",
      question: "Will the Fed cut rates in March?",
      slug: "will-the-fed-cut-rates-in-march",
      eventSlug: "fed-decision-in-march",
      eventTitle: "Fed decision in March?",
      outcomes: ["Yes", "No"],
      assets: ["111", "222"],
      tags: ["Economy", "Fed"],
      tsMs: 1766000000000,
    });
  });

  it("new_market：资产缺 assets_ids 时用 clob_token_ids，字符串数组也认；没有 condition id 不要", () => {
    const m = parseNewMarket({
      ...NEW_MARKET,
      assets_ids: undefined,
      clob_token_ids: '["9","8"]',
      tags: [{ label: "Politics" }],
    });
    expect(m?.assets).toEqual(["9", "8"]);
    expect(m?.tags).toEqual(["Politics"]);
    expect(parseNewMarket({ ...NEW_MARKET, market: "0x12" })).toBeNull();
    expect(parseNewMarket({ ...NEW_MARKET, event_type: "book" })).toBeNull();
  });

  it("market_resolved：赢的资产和结果名", () => {
    expect(parseResolved(RESOLVED)).toEqual({
      conditionId: CID,
      winningAssetId: "111",
      winningOutcome: "Yes",
      tsMs: 1766003600000,
    });
  });

  it("报价：best_bid_ask 取中间价（价差 ≤ 10¢），last_trade_price 取成交价", () => {
    expect(
      parseQuote({
        event_type: "best_bid_ask",
        asset_id: "111",
        best_bid: "0.40",
        best_ask: "0.44",
        timestamp: "1766000060000",
      }),
    ).toMatchObject({
      assetId: "111",
      price: expect.closeTo(0.42, 9),
      tsMs: 1766000060000,
    });
    expect(
      parseQuote({
        event_type: "best_bid_ask",
        asset_id: "111",
        best_bid: "0.20",
        best_ask: "0.45",
      }),
    ).toBeNull();
    expect(
      parseQuote({
        event_type: "best_bid_ask",
        asset_id: "111",
        best_bid: "0",
        best_ask: "0.05",
      }),
    ).toBeNull();
    expect(
      parseQuote({
        event_type: "last_trade_price",
        asset_id: "111",
        price: "0.37",
      })?.price,
    ).toBe(0.37);
    expect(
      parseQuote({
        event_type: "price_change",
        asset_id: "111",
        price: "0.37",
      }),
    ).toBeNull();
  });

  it("预筛只放行四种事件", () => {
    expect(FEATURE_EVENT_RE.test(JSON.stringify(NEW_MARKET))).toBe(true);
    expect(FEATURE_EVENT_RE.test(JSON.stringify(RESOLVED))).toBe(true);
    expect(FEATURE_EVENT_RE.test('{"event_type":"price_change"}')).toBe(false);
    expect(FEATURE_EVENT_RE.test('[{"event_type":"book"}]')).toBe(false);
  });

  it("短周期涨跌盘的 slug", () => {
    expect(isShortWindowSlug("btc-updown-5m-1766000100")).toBe(true);
    expect(isShortWindowSlug("eth-updown-4h-1766001600")).toBe(true);
    expect(isShortWindowSlug("bitcoin-up-or-down-december-18-3pm-et")).toBe(
      true,
    );
    expect(isShortWindowSlug("will-bitcoin-reach-150k-in-december")).toBe(
      false,
    );
    expect(isShortWindowSlug(null)).toBe(false);
  });
});

describe("存", () => {
  let db: DB;
  beforeEach(() => {
    db = openDb(":memory:");
  });
  afterEach(() => db.close());

  const msg = (over: Partial<NewMarketMsg> = {}): NewMarketMsg => ({
    ...(parseNewMarket(NEW_MARKET) as NewMarketMsg),
    ...over,
  });

  it("新盘记一行（first_seen = 收到的时刻），重复的不动，短周期盘不存", () => {
    expect(recordNewMarket(db, msg(), 1_766_000_005)).toBe("new");
    expect(recordNewMarket(db, msg(), 1_766_000_999)).toBe("dup");
    expect(
      recordNewMarket(
        db,
        msg({
          conditionId: CID2,
          slug: "btc-updown-15m-1766000700",
          eventSlug: "btc-updown-15m-1766000700",
        }),
        1,
      ),
    ).toBe("short");
    const rows = db
      .prepare(
        "SELECT condition_id, first_seen, ws_ts, outcomes, event_slug FROM new_markets",
      )
      .all();
    expect(rows).toEqual([
      {
        condition_id: CID,
        first_seen: 1_766_000_005,
        ws_ts: 1_766_000_000,
        outcomes: '["Yes","No"]',
        event_slug: "fed-decision-in-march",
      },
    ]);
  });

  it("结算：记结果；结算进度表里还在查的改成现在查；够门槛的叫醒结算清零", () => {
    recordNewMarket(db, msg(), 100);
    db.prepare(
      "INSERT INTO settlement_watch(condition_id, phase, phase_since, checked_at, next_check_at) VALUES(?, 'pending', 0, 0, ?)",
    ).run(CID, 9_999_999);
    db.prepare(
      "INSERT INTO market_latest(condition_id, rank, seen_at, vol_total, short_window) VALUES(?, 1, 0, 250000, 0)",
    ).run(CID);
    const r = parseResolved(RESOLVED) as ResolvedMsg;
    expect(recordResolved(db, r, 5000)).toEqual({
      newMarket: true,
      settlement: true,
      wipeout: true,
    });
    expect(
      db.prepare("SELECT resolved_at, winning_outcome FROM new_markets").get(),
    ).toEqual({
      resolved_at: 5000,
      winning_outcome: "Yes",
    });
    expect(
      db.prepare("SELECT next_check_at FROM settlement_watch").get(),
    ).toEqual({ next_check_at: 5000 });
    // 第二次：结果不重写，结算进度已经到点，不再算一次
    expect(recordResolved(db, r, 6000)).toEqual({
      newMarket: false,
      settlement: false,
      wipeout: true,
    });
  });

  it("结算：已结算（next_check_at NULL）的不动；成交不够、短周期盘、行情快照里没有的不叫醒结算清零", () => {
    db.prepare(
      "INSERT INTO settlement_watch(condition_id, phase, phase_since, checked_at, next_check_at) VALUES(?, 'resolved', 0, 0, NULL)",
    ).run(CID);
    db.prepare(
      "INSERT INTO market_latest(condition_id, rank, seen_at, vol_total, short_window) VALUES(?, 1, 0, 50000, 0)",
    ).run(CID);
    db.prepare(
      "INSERT INTO market_latest(condition_id, rank, seen_at, vol_total, short_window) VALUES(?, 2, 0, 900000, 1)",
    ).run(CID2);
    expect(
      recordResolved(db, parseResolved(RESOLVED) as ResolvedMsg, 10),
    ).toEqual({
      newMarket: false,
      settlement: false,
      wipeout: false,
    });
    expect(
      recordResolved(
        db,
        { ...(parseResolved(RESOLVED) as ResolvedMsg), conditionId: CID2 },
        10,
      ).wipeout,
    ).toBe(false);
    expect(
      recordResolved(
        db,
        {
          ...(parseResolved(RESOLVED) as ResolvedMsg),
          conditionId: "0x" + "c".repeat(64),
        },
        10,
      ).wipeout,
    ).toBe(false);
  });

  it("重启接着跟：一小时内、没收完的；更早的收尾；90 天前的清掉", () => {
    recordNewMarket(db, msg(), 10_000);
    recordNewMarket(
      db,
      msg({ conditionId: CID2, assets: ["333", "444"] }),
      13_000,
    );
    db.prepare(
      "UPDATE new_markets SET path = '[[0,4200],[1,4300]]' WHERE condition_id = ?",
    ).run(CID2);
    const rows = loadTracking(db, 14_000);
    expect(rows).toEqual([
      {
        conditionId: CID2,
        asset: "333",
        firstSeen: 13_000,
        points: [
          [0, 4200],
          [1, 4300],
        ],
      },
    ]);
    expect(
      db
        .prepare("SELECT path_done FROM new_markets WHERE condition_id = ?")
        .get(CID),
    ).toEqual({ path_done: 1 });
    expect(pruneNewMarkets(db, 13_000 + 90 * 86_400 + 1)).toBe(2);
  });
});

describe("PathTracker", () => {
  it("每分钟最后一个价；一小时外的不记；满一小时收尾；满了不再跟", () => {
    const t = new PathTracker(2);
    expect(
      t.track({ conditionId: CID, asset: "111", firstSeen: 1000, points: [] }),
    ).toBe(true);
    expect(
      t.track({ conditionId: CID2, asset: "333", firstSeen: 1000, points: [] }),
    ).toBe(true);
    expect(
      t.track({ conditionId: "x", asset: "555", firstSeen: 1000, points: [] }),
    ).toBe(false);
    expect(t.skippedFull).toBe(1);
    t.quote({ assetId: "111", price: 0.4, tsMs: 1_010_000 }, 0);
    t.quote({ assetId: "111", price: 0.41, tsMs: 1_050_000 }, 0);
    t.quote({ assetId: "111", price: 0.5, tsMs: 1_070_000 }, 0);
    expect(
      t.quote({ assetId: "111", price: 0.9, tsMs: (1000 + 61 * 60) * 1000 }, 0),
    ).toBe(false);
    expect(t.quote({ assetId: "999", price: 0.9, tsMs: 1_070_000 }, 0)).toBe(
      false,
    );
    expect(t.flush(1100)).toEqual([
      {
        conditionId: CID,
        asset: "111",
        points: [
          [0, 4100],
          [1, 5000],
        ],
        done: false,
      },
    ]);
    expect(t.flush(1200)).toEqual([]);
    const end = t.flush(1000 + 61 * 60);
    expect(end.map((f) => [f.asset, f.done])).toEqual([
      ["111", true],
      ["333", true],
    ]);
    expect(t.size).toBe(0);
  });

  it("默认最多跟 100 个", () => {
    expect(PATH_MAX_TRACKED).toBe(100);
  });
});

describe("NewMarketsSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    FakeWs.all = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const make = (
    over: Partial<ConstructorParameters<typeof NewMarketsSession>[0]> = {},
  ) => {
    const seen = {
      markets: [] as NewMarketMsg[],
      resolved: [] as ResolvedMsg[],
      quotes: 0,
    };
    const s = new NewMarketsSession({
      seedAssets: () => ["S1", "S2"],
      extraAssets: () => ["T1"],
      onNewMarket: (m) => seen.markets.push(m),
      onResolved: (r) => seen.resolved.push(r),
      onQuote: () => seen.quotes++,
      factory: (url) => new FakeWs(url),
      backoffMs: [0, 500, 1000],
      ...over,
    });
    return { s, seen };
  };

  it("连上订种子 + 在跟的资产，打开扩展事件、不要首份盘口；两种事件回放", () => {
    const { s, seen } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    expect(JSON.parse(ws.sent[0])).toEqual({
      assets_ids: ["S1", "S2", "T1"],
      type: "market",
      custom_feature_enabled: true,
      initial_dump: false,
    });
    ws.emit(NEW_MARKET);
    ws.emit([RESOLVED]);
    ws.emit({ event_type: "price_change", market: CID, price_changes: [] });
    ws.emit({
      event_type: "best_bid_ask",
      asset_id: "T1",
      best_bid: "0.5",
      best_ask: "0.52",
    });
    ws.emit("PONG");
    ws.emit("not json new_market");
    expect(seen.markets.map((m) => m.conditionId)).toEqual([CID]);
    expect(seen.resolved.map((r) => r.winningOutcome)).toEqual(["Yes"]);
    expect(seen.quotes).toBe(1);
    expect(s.status()).toMatchObject({
      connected: true,
      msgs: 6,
      parsed: 3,
      skipped: 2,
      newMarkets: 1,
      resolved: 1,
      quotes: 1,
      subscribed: 3,
    });
    s.subscribe(["N1", "S1"]);
    expect(JSON.parse(ws.sent.at(-1)!)).toEqual({
      assets_ids: ["N1"],
      operation: "subscribe",
      custom_feature_enabled: true,
    });
    s.unsubscribe(["N1"]);
    expect(JSON.parse(ws.sent.at(-1)!).operation).toBe("unsubscribe");
    s.stop();
  });

  it("处理消息抛错只计数，不影响下一条", () => {
    let n = 0;
    const { s } = make({
      onNewMarket: () => {
        n++;
        if (n === 1) throw new Error("db locked");
      },
    });
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit(NEW_MARKET);
    ws.emit(NEW_MARKET);
    expect(n).toBe(2);
    expect(s.status().errors).toBe(1);
    s.stop();
  });

  it("断线按退避重连并重新订阅；静默 15 秒判死", () => {
    const { s } = make();
    s.start();
    FakeWs.all[0].open();
    FakeWs.all[0].close({ code: 1006, reason: "" });
    expect(s.status()).toMatchObject({
      connected: false,
      reconnects: 1,
      lastClose: { code: 1006, reason: "" },
    });
    vi.advanceTimersByTime(0);
    expect(FakeWs.all.length).toBe(2);
    // 连上不到 5 秒又断：退避往上走一格
    FakeWs.all[1].open();
    FakeWs.all[1].close({ code: 1013 });
    vi.advanceTimersByTime(499);
    expect(FakeWs.all.length).toBe(2);
    vi.advanceTimersByTime(1);
    expect(FakeWs.all.length).toBe(3);
    const ws = FakeWs.all[2];
    ws.open();
    expect(JSON.parse(ws.sent[0]).assets_ids).toEqual(["S1", "S2", "T1"]);
    // PING 每 10 秒；20 秒没任何帧 → 判死重连
    vi.advanceTimersByTime(10_000);
    expect(ws.sent.at(-1)).toBe("PING");
    vi.advanceTimersByTime(10_000);
    expect(s.status().lastClose).toEqual({ code: null, reason: "silent" });
    expect(ws.closed).toBe(true);
    s.stop();
  });

  it("种子为空先不连，过一会儿再试", () => {
    let seed: string[] = [];
    const { s } = make({ seedAssets: () => seed, emptySeedRetryMs: 60_000 });
    s.start();
    expect(FakeWs.all.length).toBe(0);
    seed = ["S1"];
    vi.advanceTimersByTime(60_000);
    expect(FakeWs.all.length).toBe(1);
    s.stop();
  });

  it("工厂抛错（连不上）只计数、退避重试，不往外抛", () => {
    let fail = true;
    const { s } = make({
      factory: (url) => {
        if (fail) throw new Error("ECONNREFUSED");
        return new FakeWs(url);
      },
    });
    expect(() => s.start()).not.toThrow();
    expect(s.status().errors).toBe(1);
    fail = false;
    vi.advanceTimersByTime(0);
    expect(FakeWs.all.length).toBe(1);
    s.stop();
  });
});

describe("createNewMarketsRunner", () => {
  let db: DB;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_766_000_000_000);
    FakeWs.all = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    db = openDb(":memory:");
    db.prepare(
      "INSERT INTO market_latest(condition_id, rank, seen_at, token0, token1, vol_total, short_window) VALUES(?, 900, 0, 'S1', 'S2', 300000, 0)",
    ).run(CID2);
  });
  afterEach(() => {
    db.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("新盘入库并订它的资产一小时；结算叫醒两个循环；每分钟写路径和状态", () => {
    const wakes: string[] = [];
    const r = createNewMarketsRunner(db, {
      factory: (url) => new FakeWs(url),
      wakeSettlement: (ms) => wakes.push(`settle:${ms}`),
      wakeWipeout: (ms) => wakes.push(`wipeout:${ms}`),
    });
    r.start();
    const ws = FakeWs.all[0];
    ws.open();
    expect(JSON.parse(ws.sent[0]).assets_ids).toEqual(["S1", "S2"]);
    ws.emit(NEW_MARKET);
    ws.emit({
      ...NEW_MARKET,
      market: "0x" + "d".repeat(64),
      slug: "btc-updown-5m-1766000100",
    });
    expect(JSON.parse(ws.sent.at(-1)!)).toMatchObject({
      assets_ids: ["111"],
      operation: "subscribe",
    });
    ws.emit({
      event_type: "best_bid_ask",
      asset_id: "111",
      best_bid: "0.30",
      best_ask: "0.34",
      timestamp: "1766000030000",
    });
    const now = 1_766_000_000;
    r.tick(now + 60);
    expect(
      db
        .prepare(
          "SELECT path, path_done FROM new_markets WHERE condition_id = ?",
        )
        .get(CID),
    ).toEqual({
      path: "[[0,3200]]",
      path_done: 0,
    });
    db.prepare(
      "INSERT INTO settlement_watch(condition_id, phase, phase_since, checked_at, next_check_at) VALUES(?, 'proposed', 0, 0, ?)",
    ).run(CID2, now + 3600);
    ws.emit({ ...RESOLVED, market: CID2 });
    expect(wakes).toEqual(["settle:30000", "wipeout:180000"]);
    r.tick(now + 61 * 60);
    expect(
      db
        .prepare("SELECT path_done FROM new_markets WHERE condition_id = ?")
        .get(CID),
    ).toEqual({ path_done: 1 });
    expect(JSON.parse(ws.sent.at(-1)!)).toMatchObject({
      assets_ids: ["111"],
      operation: "unsubscribe",
    });
    const st = readNewMarketsStatus(db);
    expect(st).toMatchObject({
      connected: true,
      newMarkets: 2,
      stored: 1,
      shortSkipped: 1,
      resolved: 1,
      settleNudges: 1,
      wipeoutWakes: 1,
      tracked: 0,
    });
    expect(
      db.prepare("SELECT key FROM config WHERE key = ?").get(STATUS_KEY),
    ).toBeTruthy();
    r.stop();
  });
});
