import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import type { MarketMeta } from "../gamma";
import { fromSnapshot, type AssetBook } from "./bookState";
import type { DiscoveredMarket, DiscoveryTarget } from "./discovery";
import { createUpdownRunner, type SessionLike } from "./loop";
import type { SessionOpts, SessionStatus } from "./recorder";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "./settings";
import * as store from "./store";
import { DURATION_SEC, slugFor } from "./slugs";

const T0 = 1_800_000_000; // 同时是 5m 与 15m 边界
const FEE = { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 };

class FakeSession implements SessionLike {
  static all: FakeSession[] = [];
  readonly books = new Map<string, AssetBook>();
  startedAtMs: number | null = null;
  stopped = false;
  msgs = 0;
  constructor(readonly opts: SessionOpts, private readonly nowMs: () => number) {
    FakeSession.all.push(this);
  }
  start() { this.startedAtMs = this.nowMs(); }
  stop() { this.stopped = true; }
  status(): SessionStatus {
    return { connected: this.startedAtMs != null && !this.stopped, msgs: this.msgs, parsed: this.msgs, skipped: 0, reconnects: 0, errors: 0, lastMsgMs: null, startedAtMs: this.startedAtMs, lastClose: null };
  }
  downtimeMsWithin(fromMs: number, toMs: number) {
    const start = this.startedAtMs ?? toMs;
    return Math.max(0, Math.min(toMs, start) - fromMs);
  }
  emit(assetId: string, book: AssetBook, tsMs: number) {
    this.msgs++;
    this.books.set(assetId, book);
    this.opts.onBook(assetId, book, tsMs);
  }
}

const fakeDiscover = async (targets: DiscoveryTarget[]) => ({
  found: targets.map<DiscoveredMarket>((t) => {
    const cid = `${t.coin}-${t.duration}-${t.windowStart}`;
    return {
      conditionId: cid, slug: slugFor(t.coin, t.duration, t.windowStart), coin: t.coin, duration: t.duration,
      windowStart: t.windowStart, windowEnd: t.windowStart + DURATION_SEC[t.duration],
      upToken: `${cid}-up`, downToken: `${cid}-down`, feesEnabled: true, feeSchedule: FEE,
    };
  }),
  missing: [],
});

const book = (bestBid: number): AssetBook =>
  fromSnapshot({ bids: [{ price: String(bestBid), size: "500" }, { price: "0.01", size: "9000" }], asks: [{ price: String(bestBid + 0.01), size: "500" }] });

function setup(enabled = true, opts: { metaNever?: boolean } = {}) {
  const db = openDb(":memory:");
  setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled, coins: ["btc"], execDelayMs: 0 });
  let now = 0;
  const nowMs = () => now * 1000;
  let metaNow = 0;
  const getMeta = async (ids: string[]) => {
    const out: Record<string, MarketMeta> = {};
    if (opts.metaNever) return out; // 模拟 gamma 永远查不到终局
    for (const id of ids) {
      const m = store.getMarket(db, id)!;
      if (metaNow < m.window_end + 60) continue; // 结算前 gamma 查不到终局
      out[id] = {
        conditionId: id, volume24hr: null, liquidity: null, endDate: null, closed: true, category: "Crypto",
        outcomes: ["Up", "Down"], outcomePrices: [1, 0], clobTokenIds: [m.up_token, m.down_token],
        feesEnabled: true, feeType: "crypto_fees_v2", feeSchedule: FEE, umaDisputed: false, gameStartTime: null, eventStartTime: null,
      };
    }
    return out;
  };
  FakeSession.all = [];
  const runner = createUpdownRunner(db, {
    discover: fakeDiscover,
    getMeta,
    createSession: (o) => new FakeSession(o, nowMs),
    nowMs,
  });
  const tick = async (sec: number) => { now = sec; metaNow = sec; return runner.tick(sec); };
  return { db, runner, tick };
}

describe("createUpdownRunner", () => {
  beforeEach(() => {
    // 连接开关 / 挂起 / 收尾 / 结算会 log,void / stuck 会 warn:静音,保持测试输出干净
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("停用时不开连接、不发现,状态写 enabled=false", async () => {
    const { db, tick } = setup(false);
    const s = await tick(T0 - 100);
    expect(s.enabled).toBe(false);
    expect(FakeSession.all).toHaveLength(0);
    expect(store.getRecorderStatus(db)?.enabled).toBe(false);
    expect(store.listMarketsByStatus(db, ["upcoming"])).toHaveLength(0);
    db.close();
  });

  it("一个完整窗口:发现 → 提前开连接 → 挂起 → 触发成交落库 → 结束落路径 → 结算写日汇总;窗口中途才开始录的市场整窗 void", async () => {
    const { db, tick } = setup();

    // T0−100:发现当前 + 后 2 个窗口(5m:T0−300/T0/T0+300;15m:T0−900/T0/T0+900),为当前 5m 窗口开连接,
    // 当前窗口已在进行中的两个市场被挂起(日后必然 void:连接是中途才开的)
    const s1 = await tick(T0 - 100);
    expect(s1.discovered).toBe(6);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"])).toHaveLength(6);
    expect(FakeSession.all).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(FakeSession.all[0].opts.assets)).sort()).toEqual(
      ["btc-15m-1799999100-down", "btc-15m-1799999100-up", "btc-5m-1799999700-down", "btc-5m-1799999700-up"],
    );
    expect(store.getMarket(db, "btc-5m-1799999700")?.status).toBe("live");

    // T0−20:下一窗口连接提前 30 秒打开,订阅 T0 的 5m + 15m 市场
    await tick(T0 - 20);
    expect(FakeSession.all).toHaveLength(2);
    expect(FakeSession.all[1].opts.assets.sort()).toEqual(
      ["btc-15m-1800000000-down", "btc-15m-1800000000-up", "btc-5m-1800000000-down", "btc-5m-1800000000-up"],
    );
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("upcoming");

    // T0+5:T0 市场挂起;上一窗口的市场还没到收尾宽限(END_GRACE_SEC),连接也还保留着
    const s3 = await tick(T0 + 5);
    expect(s3.voided).toBe(0);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");
    expect(FakeSession.all[0].stopped).toBe(false);

    // T0+35:上一窗口两个市场收尾 → void(连接 T0−100 才开,覆盖不足);上一条连接过了 30 秒保留期关闭
    const s3b = await tick(T0 + 35);
    expect(s3b.voided).toBe(2);
    expect(store.listCyclesOf(db, "btc-5m-1799999700")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    expect(FakeSession.all[0].stopped).toBe(true);
    expect(FakeSession.all[1].stopped).toBe(false);

    // 窗口内:Down 买一跌到 0.09 → 触发并成交,立即落库
    const sess = FakeSession.all[1];
    sess.emit("btc-5m-1800000000-up", book(0.9), (T0 + 100) * 1000);
    sess.emit("btc-5m-1800000000-down", book(0.09), (T0 + 100) * 1000 + 10);
    const armed = store.listCyclesOf(db, "btc-5m-1800000000")[0];
    expect(armed.status).toBe("armed");
    expect(JSON.parse(armed.fills_json)).toHaveLength(1);
    expect(JSON.parse(armed.fills_json)[0]).toMatchObject({ side: "down", shares_sold: 20, trigger_bid: 0.09 });

    // T0+320:5m 窗口结束且过了收尾宽限 → ended,路径落库(第 100 秒 Down 买一 = 90 mills),15m 市场仍在跑
    const s4 = await tick(T0 + 320);
    expect(s4.ended).toBe(1);
    const ended = store.getMarket(db, "btc-5m-1800000000")!;
    expect(ended.status).toBe("ended");
    expect(ended.downtime_sec).toBe(0);
    const path = JSON.parse(ended.path_json!);
    expect(path.down.bb[100]).toBe(90);
    expect(path.ladders.some((l: { side: string; t: number }) => l.side === "down" && l.t === T0 + 100)).toBe(true);
    expect(store.getMarket(db, "btc-15m-1800000000")?.status).toBe("live");

    // T0+400:gamma 已终局(Up 胜)→ 结算:输方 Down 被止损 = loser_stopped,净 +1.68534(20 股 @0.09 = $1.8 − 费 0.11466),日汇总 n=1
    const s5 = await tick(T0 + 400);
    expect(s5.settled).toBe(1);
    const settled = store.listCyclesOf(db, "btc-5m-1800000000")[0];
    expect(settled).toMatchObject({ status: "settled", scenario: "loser_stopped" });
    expect(settled.pnl_net).toBeCloseTo(1.68534, 9);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "settled", winner: 0 });
    const daily = db.prepare("SELECT n, n_loser_stopped FROM updown_daily WHERE coin='btc' AND duration='5m'").get();
    expect(daily).toEqual({ n: 1, n_loser_stopped: 1 });
    // 在录:15m T0 市场 + T0+301 挂起的 5m T0+300 市场
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: true, liveMarkets: 2 });
    db.close();
  });

  it("引擎重启:库里 live 但内存没有的市场,窗口已过的直接 void(engine_restart)", async () => {
    const { db, tick } = setup();
    await tick(T0 - 100);
    // 模拟另一进程留下的 live 行:窗口早已结束
    store.upsertMarket(db, { conditionId: "ghost", slug: "eth-updown-5m-1799990000", coin: "eth", duration: "5m", windowStart: T0 - 10_000, windowEnd: T0 - 9_700, upToken: "g-up", downToken: "g-down", feesEnabled: true, feeSchedule: FEE }, T0 - 10_100);
    store.openCycles(db, store.getMarket(db, "ghost")!, [{ code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true }], 20, T0 - 10_000);
    store.setMarketLive(db, "ghost");
    const s = await tick(T0 - 90);
    expect(s.voided).toBe(1);
    expect(store.listCyclesOf(db, "ghost")[0]).toMatchObject({ status: "void", void_reason: "engine_restart" });
    db.close();
  });

  it("24 小时仍未终局 → stuck", async () => {
    const { db, tick } = setup(true, { metaNever: true });
    await tick(T0 - 100);
    await tick(T0 - 20);
    await tick(T0 + 5);
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("ended");
    const s = await tick(T0 + 320 + 86_400 + 100);
    expect(s.stuck).toBeGreaterThanOrEqual(1);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("stuck");
    db.close();
  });
});
