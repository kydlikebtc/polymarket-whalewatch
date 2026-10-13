import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import type { MarketMeta } from "../gamma";
import { fromSnapshot, type AssetBook } from "./bookState";
import type { DiscoveredMarket, DiscoveryTarget } from "./discovery";
import {
  createUpdownRunner,
  DISCOVER_WAIT_MS,
  DISCOVERY_FAIL_RED_TICKS,
  type RunnerDeps,
  type SessionLike,
  type TickSummary,
} from "./loop";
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
  /** 非 null 时 downtimeMsWithin 直接返回它(void 阈值用例)。 */
  downtimeOverrideMs: number | null = null;
  constructor(readonly opts: SessionOpts, private readonly nowMs: () => number) {
    FakeSession.all.push(this);
  }
  start() { this.startedAtMs = this.nowMs(); }
  stop() { this.stopped = true; }
  status(): SessionStatus {
    return { connected: this.startedAtMs != null && !this.stopped, msgs: this.msgs, parsed: this.msgs, skipped: 0, reconnects: 0, errors: 0, lastMsgMs: null, startedAtMs: this.startedAtMs, lastClose: null };
  }
  downtimeMsWithin(fromMs: number, toMs: number) {
    if (this.downtimeOverrideMs != null) return this.downtimeOverrideMs;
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

/** 发现层的故障形态:一个市场都找不到(gamma 持续故障时 discoverMarkets 逐 slug 吞错,返回全 missing)。 */
const findNothing = async (targets: DiscoveryTarget[]) => ({
  found: [] as DiscoveredMarket[],
  missing: targets.map((t) => slugFor(t.coin, t.duration, t.windowStart)),
});

const book = (bestBid: number): AssetBook =>
  fromSnapshot({ bids: [{ price: String(bestBid), size: "500" }, { price: "0.01", size: "9000" }], asks: [{ price: String(bestBid + 0.01), size: "500" }] });

function setup(enabled = true, opts: { metaNever?: boolean; discover?: RunnerDeps["discover"] } = {}) {
  const db = openDb(":memory:");
  setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled, coins: ["btc"], execDelayMs: 0 });
  let now = 0;
  const nowMs = () => now * 1000;
  let metaNow = 0;
  const metaCalls: string[][] = [];
  const getMeta = async (ids: string[]) => {
    metaCalls.push([...ids]);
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
    discover: opts.discover ?? fakeDiscover,
    getMeta,
    createSession: (o) => new FakeSession(o, nowMs),
    nowMs,
  });
  const tick = async (sec: number) => { now = sec; metaNow = sec; return runner.tick(sec); };
  return { db, runner, tick, metaCalls };
}

/** 订阅了该 token 的那条假会话。 */
const sessionOf = (token: string): FakeSession => {
  const f = FakeSession.all.find((x) => x.opts.assets.includes(token));
  if (!f) throw new Error(`no session subscribes ${token}`);
  return f;
};

describe("createUpdownRunner", () => {
  beforeEach(() => {
    // 连接开关 / 挂起 / 收尾 / 结算会 log,void / stuck 会 warn:静音,保持测试输出干净
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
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

    // T0−20:下一窗口连接提前 30 秒打开,订阅 T0 的 5m + 15m 市场;T0 市场在 ARM_LEAD_SEC(25 秒)内 → 同拍挂起
    // (挂起早于 T0 没有副作用;挂起晚于 T0 的头部缺口会按未覆盖计)
    await tick(T0 - 20);
    expect(FakeSession.all).toHaveLength(2);
    expect(FakeSession.all[1].opts.assets.sort()).toEqual(
      ["btc-15m-1800000000-down", "btc-15m-1800000000-up", "btc-5m-1800000000-down", "btc-5m-1800000000-up"],
    );
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");

    // T0+5:上一窗口的市场还没到收尾宽限(END_GRACE_SEC),连接也还保留着
    const s3 = await tick(T0 + 5);
    expect(s3.voided).toBe(0);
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

    // T0+400:gamma 已终局(Up 胜)→ 结算:输方 Down 按 0.09 被止损 = loser_stopped,
    // 净 = 20×0.09 − 20×0.07×0.09×0.91 = 1.8 − 0.11466 = 1.68534,日汇总 n=1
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

  it("收尾后迟到的消息不再路由:触发未成交的一边在 endLive 之后收到带买盘的帧 → 库不变、0 成交、无 fill 日志", async () => {
    const { db, tick } = setup();
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc"], execDelayMs: 250 });
    await tick(T0 - 20); // T0 会话已开,T0 市场同拍挂起(ARM_LEAD_SEC 25 秒)
    const sess = sessionOf("btc-5m-1800000000-down");
    const emptyBids = fromSnapshot({ bids: [], asks: [{ price: "0.06", size: "500" }] });
    sess.emit("btc-5m-1800000000-down", book(0.05), (T0 + 100) * 1000); // 触发,等 250 ms 再成交
    sess.emit("btc-5m-1800000000-down", emptyBids, (T0 + 100) * 1000 + 300); // 到期时买盘为空:挂着未成交
    const pending = store.listCyclesOf(db, "btc-5m-1800000000")[0];
    expect(JSON.parse(pending.triggers_json)).toHaveLength(1);
    expect(JSON.parse(pending.fills_json)).toHaveLength(0);

    const s = await tick(T0 + 320);
    expect(s.ended).toBe(1);
    const warns = vi.mocked(console.warn).mock.calls.map(([m]) => String(m));
    expect(warns.filter((m) => m.startsWith("[updown] unfilled at close"))).toEqual([
      "[updown] unfilled at close btc-updown-5m-1800000000 stop10_keep down shares=20 bids=0",
    ]);

    // T0 会话要到 T0+330 才关:一帧仍落在窗口内、带买盘的迟到消息,若被路由就会成交
    expect(sess.stopped).toBe(false);
    const marketBefore = JSON.stringify(store.getMarket(db, "btc-5m-1800000000"));
    const cyclesBefore = JSON.stringify(store.listCyclesOf(db, "btc-5m-1800000000"));
    vi.mocked(console.log).mockClear();
    sess.emit("btc-5m-1800000000-down", book(0.05), (T0 + 299) * 1000);
    expect(JSON.stringify(store.getMarket(db, "btc-5m-1800000000"))).toBe(marketBefore);
    expect(JSON.stringify(store.listCyclesOf(db, "btc-5m-1800000000"))).toBe(cyclesBefore);
    expect(JSON.parse(store.listCyclesOf(db, "btc-5m-1800000000")[0].fills_json)).toHaveLength(0);
    expect(vi.mocked(console.log).mock.calls.filter(([m]) => String(m).startsWith("[updown] fill"))).toEqual([]);
    db.close();
  });

  it("晚挂起的头部缺口计入断线:连接 T0 前就开着且已订阅,但 T0+5 才挂起 → downtime 5 秒 → 整窗 void", async () => {
    const { db, tick } = setup();
    await tick(T0 - 28); // 发现 T0 市场并开好 T0 会话(提前 30 秒内);此刻还挂不上(T0 > now + ARM_LEAD_SEC 25)
    await tick(T0 + 5); // 慢拍:隔了 33 秒、跳过了整个挂起提前量 → T0+5 才挂起,前 5 秒没有状态机在跑
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 5 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    db.close();
  });

  it("中途加币种:新币种市场晚挂起且没有任何会话订阅它 → 整窗 void(头部缺口 + 未订阅),进 n_void", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20);
    await tick(T0 + 5);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc", "eth"], execDelayMs: 0 });
    await tick(T0 + 60); // 发现并挂起 eth 的 T0 市场;T0 会话早在 T0−20 开好,只订阅了 btc
    expect(store.getMarket(db, "eth-5m-1800000000")?.status).toBe("live");
    expect(FakeSession.all.some((f) => f.opts.assets.includes("eth-5m-1800000000-up"))).toBe(false);
    await tick(T0 + 320);
    // 头部缺口 60 秒(T0+60 才挂起)+ 没有会话订阅它的 240 秒(T0+60 → T0+300)= 整窗 300 秒
    expect(store.getMarket(db, "eth-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 300 });
    expect(store.listCyclesOf(db, "eth-5m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    // 同一条 T0 会话对 btc 市场是完好的:void 只因为没挂起 / 没订阅,不是连接问题
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 0 });
    expect(db.prepare("SELECT n, n_void FROM updown_daily WHERE coin='eth' AND duration='5m'").get()).toEqual({ n: 0, n_void: 1 });
    db.close();
  });

  it("停机期间整窗错过、从未挂起的 upcoming 市场 → 开轮即整窗 void(not_recorded),进 n_void,随后按全 void 收档", async () => {
    const { db, tick } = setup();
    const ws = T0 - 3000;
    store.upsertMarket(db, { conditionId: "missed", slug: slugFor("btc", "5m", ws), coin: "btc", duration: "5m", windowStart: ws, windowEnd: ws + 300, upToken: "m-up", downToken: "m-down", feesEnabled: true, feeSchedule: FEE }, ws - 600);
    const s = await tick(T0 - 100);
    expect(s.voided).toBe(1);
    expect(store.listCyclesOf(db, "missed")).toMatchObject([{ status: "void", void_reason: "not_recorded" }]);
    expect(db.prepare("SELECT n, n_void FROM updown_daily WHERE coin='btc' AND duration='5m'").get()).toEqual({ n: 0, n_void: 1 });
    expect(store.getMarket(db, "missed")).toMatchObject({ status: "settled", winner: null, downtime_sec: 300, path_json: null });
    db.close();
  });

  it("全 void 的市场不查 gamma:直接收档为 settled、winner 留空,之后也不会被问", async () => {
    const { db, tick, metaCalls } = setup();
    await tick(T0 - 100); // 两个进行中的市场被挂起(连接中途才开,注定 void)
    const s = await tick(T0 + 35);
    expect(s.voided).toBe(2);
    for (const cid of ["btc-5m-1799999700", "btc-15m-1799999100"]) {
      expect(store.getMarket(db, cid)).toMatchObject({ status: "settled", winner: null, resolved_at: T0 + 35 });
    }
    await tick(T0 + 100); // 此时假 gamma 已能给出终局,也不该再被问到
    expect(metaCalls).toEqual([]);
    db.close();
  });

  it("没有会话记录的 5 分钟段整段算未覆盖:停拍跨过 T0+300 段,15m 市场 downtime = 该段 300 秒 + T0+600 段晚开的 20 秒", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20); // T0 段会话已开,15m T0 市场同拍挂起(ARM_LEAD_SEC 25 秒)
    await tick(T0 + 620); // 停拍:T0+300 段从没开过会话;T0+600 段的会话 T0+620 才开
    const windows = (db.prepare("SELECT window_start FROM updown_sessions").all() as { window_start: number }[]).map((r) => r.window_start);
    expect(windows).not.toContain(T0 + 300);
    await tick(T0 + 920);
    expect(store.getMarket(db, "btc-15m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 320 });
    expect(store.listCyclesOf(db, "btc-15m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    db.close();
  });

  it("启用 → 停用:关掉全部连接、live 市场整窗 void(disabled)、状态行 enabled=false", async () => {
    const { db, tick } = setup();
    await tick(T0 - 28); // 两条连接(T0−300 与 T0)、两个进行中的市场 live;T0 市场还在挂起提前量(25 秒)之外
    expect(FakeSession.all).toHaveLength(2);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: false, coins: ["btc"], execDelayMs: 0 });
    const s = await tick(T0 - 10);
    expect(s).toMatchObject({ enabled: false, voided: 2 });
    expect(FakeSession.all.every((f) => f.stopped)).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM updown_sessions WHERE closed_at IS NULL").get()).toEqual({ n: 0 });
    for (const cid of ["btc-5m-1799999700", "btc-15m-1799999100"]) {
      expect(store.listCyclesOf(db, cid)[0]).toMatchObject({ status: "void", void_reason: "disabled" });
    }
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: false, liveMarkets: 0, sessions: [] });
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] voiding 2 live market(s): disabled");
    db.close();
  });

  it("stuck 下界:窗口结束 1 小时后 gamma 仍无终局 → 仍是 ended,不判 stuck", async () => {
    const { db, tick } = setup(true, { metaNever: true });
    await tick(T0 - 20);
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("ended");
    const s = await tick(T0 + 300 + 3600);
    expect(s.stuck).toBe(0);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("ended");
    db.close();
  });

  it("void 阈值:窗口内断线 1 秒仍有效(ended),3 秒 void(DOWNTIME_VOID_SEC = 2)", async () => {
    for (const [ms, status, reason] of [[1000, "ended", null], [3000, "void", "downtime"]] as const) {
      const { db, tick } = setup();
      await tick(T0 - 20);
      sessionOf("btc-5m-1800000000-up").downtimeOverrideMs = ms;
      await tick(T0 + 320);
      expect(store.getMarket(db, "btc-5m-1800000000")?.downtime_sec).toBe(ms / 1000);
      expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status, void_reason: reason });
      db.close();
    }
  });

  it("慢发现:tick 最多等 3 秒就返回、在飞期间不重复发现、结果后台落库;等待计时器不残留", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r)); // 真 setImmediate:排空全部微任务
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let calls = 0;
    const discover = async (targets: DiscoveryTarget[]) => {
      calls++;
      await gate;
      return fakeDiscover(targets);
    };
    const { db, tick } = setup(true, { discover });

    let done = false;
    const first = tick(T0 - 100).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(DISCOVER_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const s1 = await first; // tick 先于发现返回
    expect(s1.discovered).toBe(0);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"])).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    await tick(T0 - 90); // 第一批还在飞:不再调用 discover
    expect(calls).toBe(1);

    release();
    await flush(); // 后台落库
    expect(store.listMarketsByStatus(db, ["upcoming"])).toHaveLength(6);
    const s3 = await tick(T0 - 80); // 下一拍看到这些市场:无须再发现,挂起进行中的两个
    expect(calls).toBe(1);
    expect(s3.armed).toBe(2);

    const s4 = await tick(T0 + 5); // 有新目标且发现立即完成:等待计时器必须被清掉
    expect(calls).toBe(2);
    expect(s4.discovered).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
    db.close();
  });

  // 判红覆盖面:gamma 持续故障时 runner 不开会话、不挂起,tick 却照常返回 —— 若照打心跳,
  // /api/health 永远是绿的。连续 DISCOVERY_FAIL_RED_TICKS 拍一个市场都没找到 → healthy=false,
  // 引擎据此扣心跳(worker/embeddedEngine.ts),300 秒后判红。
  it("判红阈值钉死:60 拍 × 10 秒 ≈ 10 分钟", () => {
    // 健康时的最长连续:某些币种 / 周期永久缺市场时每拍一批都找不到,但每 5 分钟(30 拍)新窗口
    // 一上架就清零 —— 60 给出 2 倍余量;改它是有意的决定,不是顺手调参。
    expect(DISCOVERY_FAIL_RED_TICKS).toBe(60);
  });

  it("发现层连续 60 拍一个市场都没找到 → 第 60 拍 healthy=false(第 59 拍仍 true),状态行带连续计数;找到任一市场即清零", async () => {
    let fail = true;
    const discover = (targets: DiscoveryTarget[]) => (fail ? findNothing(targets) : fakeDiscover(targets));
    const { db, tick } = setup(true, { discover });
    const start = T0 - 100;
    const sums: TickSummary[] = [];
    for (let i = 0; i < DISCOVERY_FAIL_RED_TICKS; i++) sums.push(await tick(start + 10 * i));

    const s59 = sums[DISCOVERY_FAIL_RED_TICKS - 2];
    expect(s59).toMatchObject({ enabled: true, healthy: true, discoveryFailStreak: DISCOVERY_FAIL_RED_TICKS - 1 });
    expect(s59.line ?? "").not.toContain("UNHEALTHY");
    const s60 = sums[DISCOVERY_FAIL_RED_TICKS - 1];
    expect(s60).toMatchObject({ enabled: true, healthy: false, discoveryFailStreak: DISCOVERY_FAIL_RED_TICKS });
    expect(s60.line).toContain(`UNHEALTHY discoveryFailStreak=${DISCOVERY_FAIL_RED_TICKS}`);
    // 正是要堵的静默失效面:没有会话、没有市场,tick 照常返回
    expect(FakeSession.all).toHaveLength(0);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"])).toHaveLength(0);
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: true, discoveryFailStreak: DISCOVERY_FAIL_RED_TICKS });
    // 告警限频:第 1 拍与每 30 拍一行,不是每拍一行
    const nothingWarns = vi
      .mocked(console.warn)
      .mock.calls.map(([m]) => String(m))
      .filter((m) => m.startsWith("[updown] discovery found nothing"));
    expect(nothingWarns).toEqual([1, 30, 60].map((n) => `[updown] discovery found nothing for 6 target(s), streak=${n}`));

    // gamma 恢复:一批找到任一市场即清零,下一拍就重新健康
    fail = false;
    const s61 = await tick(start + 10 * DISCOVERY_FAIL_RED_TICKS);
    expect(s61.discovered).toBeGreaterThan(0);
    expect(s61).toMatchObject({ enabled: true, healthy: true, discoveryFailStreak: 0 });
    expect(s61.line ?? "").not.toContain("UNHEALTHY");
    expect(store.getRecorderStatus(db)?.discoveryFailStreak).toBe(0);
    db.close();
  });

  it("发现层抛错同样计入连续失败,warn 带连续计数", async () => {
    const discover: RunnerDeps["discover"] = async () => {
      throw new Error("gamma 503");
    };
    const { db, tick } = setup(true, { discover });
    const sums: TickSummary[] = [];
    for (let i = 0; i < DISCOVERY_FAIL_RED_TICKS; i++) sums.push(await tick(T0 - 100 + 10 * i));
    expect(sums[0]).toMatchObject({ healthy: true, discoveryFailStreak: 1 });
    expect(sums[DISCOVERY_FAIL_RED_TICKS - 1]).toMatchObject({ healthy: false, discoveryFailStreak: DISCOVERY_FAIL_RED_TICKS });
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] discovery failed: gamma 503 streak=1");
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith(`[updown] discovery failed: gamma 503 streak=${DISCOVERY_FAIL_RED_TICKS}`);
    db.close();
  });

  it("停用录制 → healthy=true、连续计数清零(无论此前已多少拍),状态行同步;再启用从 1 重新计", async () => {
    const { db, tick } = setup(true, { discover: findNothing });
    let last: TickSummary | undefined;
    for (let i = 0; i < DISCOVERY_FAIL_RED_TICKS; i++) last = await tick(T0 - 100 + 10 * i);
    expect(last).toMatchObject({ healthy: false, discoveryFailStreak: DISCOVERY_FAIL_RED_TICKS });

    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: false, coins: ["btc"], execDelayMs: 0 });
    const off = await tick(T0 + 500);
    expect(off).toMatchObject({ enabled: false, healthy: true, discoveryFailStreak: 0 });
    expect(off.line).toBeNull();
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: false, discoveryFailStreak: 0 });

    // 清零的是 runner 内部计数,不只是这一拍的汇总字段
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc"], execDelayMs: 0 });
    const on = await tick(T0 + 510);
    expect(on).toMatchObject({ enabled: true, healthy: true, discoveryFailStreak: 1 });
    db.close();
  });
});
