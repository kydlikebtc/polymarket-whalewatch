import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import type { MarketMeta } from "../gamma";
import { PRICE_UNUSABLE_REMEDY } from "../settlementExit";
import { fromSnapshot, type AssetBook } from "./bookState";
import type { DiscoveredMarket, DiscoveryTarget } from "./discovery";
import {
  createUpdownRunner,
  DISCOVER_WAIT_MS,
  DISCOVERY_STALL_RED_SEC,
  SETTLE_BATCH_MAX,
  SETTLE_WAIT_MS,
  STUCK_RETRY_SEC,
  WS_RATE_WARN_PER_SEC,
  type RunnerDeps,
  type SessionLike,
  type TickSummary,
} from "./loop";
import type { SessionOpts, SessionStatus } from "./recorder";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "./settings";
import * as store from "./store";
import { DURATION_SEC, slugFor } from "./slugs";
import type { Variant } from "./types";
import { VARIANTS } from "./variants";

/** 多数用例只看主策略;对照组(execDelayMs 覆盖)单独一条用例验证。 */
const PRIMARY_ONLY = VARIANTS.filter((v) => v.primary);

const T0 = 1_800_000_000; // 同时是 5m 与 15m 边界
const FEE = { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 };

class FakeSession implements SessionLike {
  static all: FakeSession[] = [];
  /** 非 null 时,订阅了这个 token 的会话在构造时抛错(开连接失败 → 没有会话记录的用例)。 */
  static throwFor: string | null = null;
  readonly books = new Map<string, AssetBook>();
  startedAtMs: number | null = null;
  stopped = false;
  msgs = 0;
  /** 录制器的错误数 / 预筛跳过数 / 重连数 / 最近一次断线(会话行落库用例)。 */
  errors = 0;
  skipped = 0;
  reconnects = 0;
  lastClose: SessionStatus["lastClose"] = null;
  seq: SessionStatus["seq"] = { gaps: 0, gapSkip: 0, gapEpoch: 0, gapMissing: 0, stale: 0, resyncMs: 0, lastGapMs: null };
  /** 非 null 时 downtimeMsWithin 直接返回它(void 阈值用例)。 */
  downtimeOverrideMs: number | null = null;
  constructor(readonly opts: SessionOpts, private readonly nowMs: () => number) {
    if (FakeSession.throwFor != null && opts.assets.includes(FakeSession.throwFor)) throw new Error("ws unavailable");
    FakeSession.all.push(this);
  }
  start() { this.startedAtMs = this.nowMs(); }
  stop() { this.stopped = true; }
  status(): SessionStatus {
    return { connected: this.startedAtMs != null && !this.stopped, msgs: this.msgs, parsed: this.msgs, skipped: this.skipped, reconnects: this.reconnects, errors: this.errors, lastMsgMs: null, startedAtMs: this.startedAtMs, lastClose: this.lastClose, seq: { ...this.seq }, resyncs: this.seq.gaps };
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

/** gamma 对一个已 closed 市场的 meta;outcomePrices 默认 [1, 0](Up 胜),[] = 终局价不可用(price_unusable)。 */
const closedMeta = (m: store.UpdownMarketRow, outcomePrices: number[] = [1, 0]): MarketMeta => ({
  conditionId: m.condition_id, volume24hr: null, liquidity: null, endDate: null, closed: true, category: "Crypto",
  outcomes: ["Up", "Down"], outcomePrices, clobTokenIds: [m.up_token, m.down_token],
  feesEnabled: true, feeType: "crypto_fees_v2", feeSchedule: FEE, umaDisputed: false, gameStartTime: null, eventStartTime: null,
});

interface SetupOpts {
  metaNever?: boolean;
  discover?: RunnerDeps["discover"];
  /** 每次 getMeta 先等它返回(卡住 / 闸门用例)。 */
  metaDelay?: () => Promise<void>;
  /** 替代默认的「窗口结束 60 秒后 Up 胜」;返回 null = gamma 查不到这个市场。 */
  metaFor?: (m: store.UpdownMarketRow, metaNowSec: number) => MarketMeta | null;
  /** 默认只挂主策略。 */
  variants?: readonly Variant[];
}

/** 在库里直接造一个已结束、有一轮 ended 的过去市场(不经 runner;coin 用 settings 之外的币,免得与发现撞车)。 */
function seedEnded(db: ReturnType<typeof openDb>, coin: string, ws: number, cid = `${coin}-5m-${ws}`): string {
  store.upsertMarket(db, { conditionId: cid, slug: slugFor(coin, "5m", ws), coin, duration: "5m", windowStart: ws, windowEnd: ws + 300, upToken: `${cid}-up`, downToken: `${cid}-down`, feesEnabled: true, feeSchedule: FEE }, ws - 600);
  store.openCycles(db, store.getMarket(db, cid)!, PRIMARY_ONLY, 20, ws);
  store.endMarket(db, cid, { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: ws + 315, voidReason: null });
  return cid;
}

function setup(enabled = true, opts: SetupOpts = {}) {
  const db = openDb(":memory:");
  setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled, coins: ["btc"], execDelayMs: 0 });
  let now = 0;
  const nowMs = () => now * 1000;
  let metaNow = 0;
  const metaCalls: string[][] = [];
  const getMeta = async (ids: string[]) => {
    metaCalls.push([...ids]);
    if (opts.metaDelay) await opts.metaDelay();
    const out: Record<string, MarketMeta> = {};
    if (opts.metaNever) return out; // 模拟 gamma 永远查不到终局
    for (const id of ids) {
      const m = store.getMarket(db, id)!;
      // 默认:结算前(窗口结束 60 秒内)gamma 查不到终局
      const meta = opts.metaFor ? opts.metaFor(m, metaNow) : metaNow < m.window_end + 60 ? null : closedMeta(m);
      if (meta) out[id] = meta;
    }
    return out;
  };
  FakeSession.all = [];
  FakeSession.throwFor = null;
  const runner = createUpdownRunner(db, {
    discover: opts.discover ?? fakeDiscover,
    getMeta,
    createSession: (o) => new FakeSession(o, nowMs),
    nowMs,
    variants: opts.variants ?? PRIMARY_ONLY,
  });
  const tick = async (sec: number) => { now = sec; metaNow = sec; return runner.tick(sec); };
  return { db, runner, tick, metaCalls };
}

/** 订阅了该 token 的那条假会话(每个市场一条连接:token 唯一对应一条)。 */
const sessionOf = (token: string): FakeSession => {
  const f = FakeSession.all.find((x) => x.opts.assets.includes(token));
  if (!f) throw new Error(`no session subscribes ${token}`);
  return f;
};

/** 假会话订阅的 token 列表(按会话排序,便于与「每市场恰两个 token」对表)。 */
const assetsOf = (fs: FakeSession[]): string[][] => fs.map((f) => [...f.opts.assets]).sort();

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

  it("一个完整窗口:发现 → 挂起即开该市场自己的连接 → 触发成交落库 → 结束落路径并同拍关连接 → 结算写日汇总;窗口中途才挂起的市场整窗 void", async () => {
    const { db, tick } = setup();

    // T0−100:发现当前 + 后 2 个窗口(5m:T0−300/T0/T0+300;15m:T0−900/T0/T0+900);当前窗口已在进行中的两个市场
    // 被挂起,各开一条只订阅自己两个 token 的连接(日后必然 void:窗口中途才开始录)
    const s1 = await tick(T0 - 100);
    expect(s1.discovered).toBe(6);
    expect(s1.sessions).toBe(2);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"])).toHaveLength(6);
    expect(assetsOf(FakeSession.all)).toEqual([
      ["btc-15m-1799999100-up", "btc-15m-1799999100-down"],
      ["btc-5m-1799999700-up", "btc-5m-1799999700-down"],
    ]);
    expect(store.getMarket(db, "btc-5m-1799999700")?.status).toBe("live");

    // T0−20:T0 的 5m + 15m 市场在 ARM_LEAD_SEC(25 秒)内 → 同拍挂起,各开一条连接
    // (挂起早于 T0 没有副作用;挂起晚于 T0 的头部缺口会按未覆盖计)
    await tick(T0 - 20);
    expect(assetsOf(FakeSession.all.slice(2))).toEqual([
      ["btc-15m-1800000000-up", "btc-15m-1800000000-down"],
      ["btc-5m-1800000000-up", "btc-5m-1800000000-down"],
    ]);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");

    // T0+5:上一窗口的市场还没到收尾宽限(END_GRACE_SEC),它们的连接也都还开着
    const s3 = await tick(T0 + 5);
    expect(s3.voided).toBe(0);
    expect(FakeSession.all.every((f) => !f.stopped)).toBe(true);

    // T0+35:上一窗口两个市场收尾 → void(T0−100 才挂起,头部缺口);评估完覆盖率即关它们各自的连接,T0 的两条不动
    const s3b = await tick(T0 + 35);
    expect(s3b.voided).toBe(2);
    expect(store.listCyclesOf(db, "btc-5m-1799999700")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    expect(sessionOf("btc-5m-1799999700-up").stopped).toBe(true);
    expect(sessionOf("btc-15m-1799999100-up").stopped).toBe(true);
    expect(sessionOf("btc-5m-1800000000-up").stopped).toBe(false);
    expect(sessionOf("btc-15m-1800000000-up").stopped).toBe(false);
    expect(s3b.sessions).toBe(2);

    // 窗口内:Down 买一跌到 0.09 → 触发并成交,立即落库
    const sess = sessionOf("btc-5m-1800000000-up");
    sess.emit("btc-5m-1800000000-up", book(0.9), (T0 + 100) * 1000);
    sess.emit("btc-5m-1800000000-down", book(0.09), (T0 + 100) * 1000 + 10);
    const armed = store.listCyclesOf(db, "btc-5m-1800000000")[0];
    expect(armed.status).toBe("armed");
    expect(JSON.parse(armed.fills_json)).toHaveLength(1);
    expect(JSON.parse(armed.fills_json)[0]).toMatchObject({ side: "down", shares_sold: 20, trigger_bid: 0.09 });

    // T0+320:5m 窗口结束且过了收尾宽限 → ended,路径落库(第 100 秒 Down 买一 = 90 mills),它的连接同拍关闭;
    // 15m 市场仍在跑,连接仍开着
    const s4 = await tick(T0 + 320);
    expect(s4.ended).toBe(1);
    expect(sess.stopped).toBe(true);
    expect(sessionOf("btc-15m-1800000000-up").stopped).toBe(false);
    const ended = store.getMarket(db, "btc-5m-1800000000")!;
    expect(ended.status).toBe("ended");
    expect(ended.downtime_sec).toBe(0);
    const path = JSON.parse(gunzipSync(ended.path_gz!).toString("utf8")); // 路径以 gzip 落 path_gz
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

  it("引擎重启:上个进程没关掉的会话行在新 runner 的第一拍收尾(engine_restart、计数不动);重启恢复为每个重新挂起的 live 市场开自己的连接,新行不受影响,之后也不再扫", async () => {
    const { db, tick } = setup();
    await tick(T0 - 28); // 旧进程:两个进行中的市场(5m T0−300、15m T0−900)各一条连接在线,行未关闭
    const openRows = () =>
      db.prepare("SELECT id, condition_id FROM updown_sessions WHERE closed_at IS NULL ORDER BY id").all() as { id: number; condition_id: string }[];
    const openIds = () => openRows().map((r) => r.id);
    const staleIds = openIds();
    expect(staleIds).toHaveLength(2);
    const oldCount = FakeSession.all.length;
    // 旧进程没有优雅退出(不调 shutdown);新进程在同一个库上起新 runner
    let now = T0 - 20;
    const fresh = createUpdownRunner(db, {
      discover: fakeDiscover,
      getMeta: async () => ({}),
      createSession: (o) => new FakeSession(o, () => now * 1000),
      nowMs: () => now * 1000,
      variants: PRIMARY_ONLY,
    });
    await fresh.tick(now);
    for (const id of staleIds) {
      expect(db.prepare("SELECT closed_at, error, msgs, reconnects, downtime_ms FROM updown_sessions WHERE id = ?").get(id)).toEqual({
        closed_at: T0 - 20, error: "engine_restart", msgs: 0, reconnects: 0, downtime_ms: 0,
      });
    }
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] closed 2 stale sessions (engine_restart)");
    // 第 1 步重新挂起库里仍 live 的两个市场,经 arm() 各开一条自己的连接(恰两个 token);同拍又挂起 T0 的 5m / 15m。
    // 这四条连接行都在扫尾之后开,仍在线;下一拍不再扫
    expect(assetsOf(FakeSession.all.slice(oldCount))).toEqual([
      ["btc-15m-1799999100-up", "btc-15m-1799999100-down"],
      ["btc-15m-1800000000-up", "btc-15m-1800000000-down"],
      ["btc-5m-1799999700-up", "btc-5m-1799999700-down"],
      ["btc-5m-1800000000-up", "btc-5m-1800000000-down"],
    ]);
    expect(openRows().map((r) => r.condition_id).sort()).toEqual([
      "btc-15m-1799999100", "btc-15m-1800000000", "btc-5m-1799999700", "btc-5m-1800000000",
    ]);
    const ownIds = openIds();
    expect(ownIds.some((id) => staleIds.includes(id))).toBe(false);
    now = T0 - 10;
    await fresh.tick(now);
    expect(openIds()).toEqual(ownIds);
    const sweeps = vi.mocked(console.warn).mock.calls.filter(([m]) => String(m).startsWith("[updown] closed "));
    expect(sweeps).toHaveLength(1);
    db.close();
  });

  it("引擎重启后的第一拍即使录制关着也收尾遗留会话行;下一拍不再扫", async () => {
    const { db, tick } = setup(false);
    const leftover = store.openSessionRow(db, { conditionId: "btc-5m-1799999700", windowStart: T0 - 300, openedAt: T0 - 325, assets: 2 }); // 上个进程留下、没关
    const s = await tick(T0 - 100);
    expect(s.enabled).toBe(false);
    expect(db.prepare("SELECT closed_at, error, msgs, reconnects, downtime_ms FROM updown_sessions WHERE id = ?").get(leftover)).toEqual({
      closed_at: T0 - 100, error: "engine_restart", msgs: 0, reconnects: 0, downtime_ms: 0,
    });
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] closed 1 stale sessions (engine_restart)");
    // 下一拍不再扫:之后才出现的未关闭行(本进程停用时不开连接,只可能是别的进程的在线连接)原样不动
    const later = store.openSessionRow(db, { conditionId: "btc-5m-1800000000", windowStart: T0, openedAt: T0 - 25, assets: 2 });
    await tick(T0 - 90);
    expect(db.prepare("SELECT closed_at, error FROM updown_sessions WHERE id = ?").get(later)).toEqual({ closed_at: null, error: null });
    expect(vi.mocked(console.warn).mock.calls.filter(([m]) => String(m).startsWith("[updown] closed "))).toHaveLength(1);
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
    // 未终局(hold)超时判的 stuck 不是坏缓存:不附 market_meta 处置
    const warn = vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).find((m) => m.startsWith("[updown] stuck btc-updown-5m-1800000000"));
    expect(warn).toBe("[updown] stuck btc-updown-5m-1800000000: unresolved after 24h (meta_missing)");
    db.close();
  });

  it("Y3 对照组:同一窗口挂两个变体,主组按设置的 250 毫秒、stop10_keep_d100 按自带的 100 毫秒成交", async () => {
    const { db, tick } = setup(true, { variants: VARIANTS });
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc"], execDelayMs: 250 });
    await tick(T0 - 20);
    const sess = sessionOf("btc-5m-1800000000-down");
    const at = (T0 + 100) * 1000;
    sess.emit("btc-5m-1800000000-down", book(0.05), at); // 两组同时触发
    sess.emit("btc-5m-1800000000-down", book(0.05), at + 150); // 100 毫秒到期,250 毫秒未到
    const mid = new Map(store.listCyclesOf(db, "btc-5m-1800000000").map((c) => [c.variant, JSON.parse(c.fills_json) as unknown[]]));
    expect([...mid.keys()].sort()).toEqual(["stop10_keep", "stop10_keep_d100"]);
    expect(mid.get("stop10_keep_d100")).toHaveLength(1);
    expect(mid.get("stop10_keep")).toHaveLength(0);
    sess.emit("btc-5m-1800000000-down", book(0.05), at + 300);
    const after = new Map(store.listCyclesOf(db, "btc-5m-1800000000").map((c) => [c.variant, JSON.parse(c.fills_json) as unknown[]]));
    expect(after.get("stop10_keep")).toHaveLength(1);
    expect(after.get("stop10_keep_d100")).toHaveLength(1);
    db.close();
  });

  it("收尾后迟到的消息不再路由:触发未成交的一边在 endLive 之后收到带买盘的帧 → 库不变、0 成交、无 fill 日志", async () => {
    const { db, tick } = setup();
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc"], execDelayMs: 250 });
    await tick(T0 - 20); // T0 市场挂起(ARM_LEAD_SEC 25 秒),同拍开它自己的连接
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

    // 收尾评估完连接同拍就关(真实录制器 stop 即摘回调);路由守卫是第二道闸:假会话关了照样能把帧递进来 ——
    // 一帧仍落在窗口内、带买盘的迟到消息,若被路由就会成交
    expect(sess.stopped).toBe(true);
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

  it("晚挂起的头部缺口计入断线(armedAt > 窗口开始):T0+5 才挂起、连接也这时才开 → downtime 5 秒 → 整窗 void", async () => {
    const { db, tick } = setup();
    await tick(T0 - 28); // 发现 T0 市场;此刻还挂不上(T0 > now + ARM_LEAD_SEC 25),也就还没有它的连接
    expect(FakeSession.all.some((f) => f.opts.assets.includes("btc-5m-1800000000-up"))).toBe(false);
    await tick(T0 + 5); // 慢拍:隔了 33 秒、跳过了整个挂起提前量 → T0+5 才挂起并开连接,前 5 秒没有状态机在跑
    expect(sessionOf("btc-5m-1800000000-up").startedAtMs).toBe((T0 + 5) * 1000);
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 5 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    db.close();
  });

  it("中途加币种:新币种当前窗口的市场 T0+60 才被发现并挂起(它自己的连接同时才开)→ 头部缺口 60 秒 → 整窗 void,进 n_void;btc 不受影响", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20);
    await tick(T0 + 5);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc", "eth"], execDelayMs: 0 });
    await tick(T0 + 60); // 发现并挂起 eth 的 T0 市场,同拍为它开一条只订阅它两个 token 的连接
    expect(store.getMarket(db, "eth-5m-1800000000")?.status).toBe("live");
    expect([...sessionOf("eth-5m-1800000000-up").opts.assets]).toEqual(["eth-5m-1800000000-up", "eth-5m-1800000000-down"]);
    await tick(T0 + 320);
    // 头部缺口 60 秒(T0+60 才挂起);它自己的连接从 T0+60 起一直在线 —— 不再有旧版「窗口连接没订阅它」的 240 秒
    expect(store.getMarket(db, "eth-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 60 });
    expect(store.listCyclesOf(db, "eth-5m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    // btc 市场有自己的连接,完好:void 只因为 eth 晚挂起,不是连接问题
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
    expect(store.getMarket(db, "missed")).toMatchObject({ status: "settled", winner: null, downtime_sec: 300, path_gz: null });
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

  it("覆盖率只看本市场自己的连接:15m 市场的连接断线 30 秒只让它自己 void,同窗口 5m 市场不受影响;节拍停顿本身不再造成未覆盖", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20); // T0 的 5m、15m 市场各挂起、各开一条连接
    sessionOf("btc-15m-1800000000-up").downtimeOverrideMs = 30_000; // 只有 15m 那条断过线
    await tick(T0 + 320); // 停拍 340 秒(旧版这会让没开出来的窗口连接整段未覆盖):5m 市场的连接一直开着
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 0 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "ended", void_reason: null });
    await tick(T0 + 920);
    expect(store.getMarket(db, "btc-15m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 30 });
    expect(store.listCyclesOf(db, "btc-15m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    db.close();
  });

  it("没有会话记录 → 整窗未覆盖:开连接抛错时该拍失败(引擎据此扣心跳),已挂起却没有连接的市场收尾时 downtime = 整窗、void", async () => {
    const { db, tick } = setup();
    FakeSession.throwFor = "btc-5m-1800000000-up";
    await expect(tick(T0 - 20)).rejects.toThrow("ws unavailable");
    FakeSession.throwFor = null;
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");
    expect(db.prepare("SELECT COUNT(*) AS n FROM updown_sessions WHERE condition_id = ?").get("btc-5m-1800000000")).toEqual({ n: 0 });
    await tick(T0 - 10); // 下一拍照常跑(该拍没挂完的市场此时挂上);已挂起的不会再挂一次,也就没有连接
    expect(FakeSession.all.some((f) => f.opts.assets.includes("btc-5m-1800000000-up"))).toBe(false);
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 300 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    db.close();
  });

  it("启用 → 停用:关掉全部连接、live 市场整窗 void(disabled)、状态行 enabled=false", async () => {
    const { db, tick } = setup();
    await tick(T0 - 28); // 两个进行中的市场 live、各一条连接;T0 市场还在挂起提前量(25 秒)之外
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
  // /api/health 永远是绿的。发现层停滞(持续一个市场都找不到)≥ DISCOVERY_STALL_RED_SEC 墙钟秒 →
  // healthy=false,引擎据此扣心跳(worker/embeddedEngine.ts),再 300 秒判红。用墙钟而不是批次数:
  // 真实故障里失败批次每个 slug 带重试要几秒、在飞时 tick 跳过发现,按批次计数要 90 分钟以上才判红。
  it("判红阈值钉死:发现停滞 600 秒(墙钟)", () => {
    // 健康时的最长停滞:某些币种 / 周期永久缺市场时每拍一批都找不到,但每 5 分钟新窗口一上架就清空 ——
    // 约 300 秒封顶,600 给出 2 倍余量;改它是有意的决定,不是顺手调参。
    expect(DISCOVERY_STALL_RED_SEC).toBe(600);
  });

  it("停滞按墙钟计,与批次数无关:s / s+590 健康,s+600 不健康(只失败了 3 批);s+700 找到市场即清零;状态行带两个字段", async () => {
    let fail = true;
    const discover = (targets: DiscoveryTarget[]) => (fail ? findNothing(targets) : fakeDiscover(targets));
    const { db, tick } = setup(true, { discover });
    const s = T0 - 100;

    expect(await tick(s)).toMatchObject({ enabled: true, healthy: true, discoveryStallSec: 0, discoveryFailStreak: 1 });
    const b = await tick(s + 590);
    expect(b).toMatchObject({ healthy: true, discoveryStallSec: 590, discoveryFailStreak: 2 });
    expect(b.line ?? "").not.toContain("UNHEALTHY");
    const c = await tick(s + 600);
    expect(c).toMatchObject({ enabled: true, healthy: false, discoveryStallSec: 600, discoveryFailStreak: 3 });
    expect(c.line).toContain("UNHEALTHY discoveryStall=600s streak=3");
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: true, discoveryStallSec: 600, discoveryFailStreak: 3 });
    // 正是要堵的静默失效面:没有会话、没有市场,tick 照常返回
    expect(FakeSession.all).toHaveLength(0);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"])).toHaveLength(0);

    // gamma 恢复:一批找到任一市场,停滞与批次计数一起清零,本拍即健康
    fail = false;
    const d = await tick(s + 700);
    expect(d.discovered).toBeGreaterThan(0);
    expect(d).toMatchObject({ enabled: true, healthy: true, discoveryStallSec: 0, discoveryFailStreak: 0 });
    expect(d.line ?? "").not.toContain("UNHEALTHY");
    expect(store.getRecorderStatus(db)).toMatchObject({ discoveryStallSec: 0, discoveryFailStreak: 0 });
    db.close();
  });

  it("10 秒节拍下批次再多也不提前判红:第 60 批(s+590)仍健康,s+600 才不健康;找不到的 warn 只在第 1 / 30 / 60 批", async () => {
    const { db, tick } = setup(true, { discover: findNothing });
    const s = T0 - 100;
    const sums: TickSummary[] = [];
    for (let i = 0; i <= 60; i++) sums.push(await tick(s + 10 * i)); // s … s+600,共 61 批
    expect(sums.slice(0, 60).every((x) => x.healthy)).toBe(true);
    expect(sums[59]).toMatchObject({ healthy: true, discoveryStallSec: 590, discoveryFailStreak: 60 });
    expect(sums[60]).toMatchObject({ healthy: false, discoveryStallSec: 600, discoveryFailStreak: 61 });
    const nothingWarns = vi
      .mocked(console.warn)
      .mock.calls.map(([m]) => String(m))
      .filter((m) => m.startsWith("[updown] discovery found nothing"));
    expect(nothingWarns).toEqual(
      [1, 30, 60].map((n) => `[updown] discovery found nothing for 6 target(s), streak=${n} stallSince=${s}`),
    );
    db.close();
  });

  it("慢的失败批次:停滞从批次开始那一拍算起,不是从完成时刻;在飞期间跳过发现、仍健康;等待计时器不残留", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r)); // 真 setImmediate:排空全部微任务
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let calls = 0;
    const discover = async (targets: DiscoveryTarget[]) => {
      calls++;
      if (calls === 1) await gate; // 第一批:卡住,之后返回「一个都没找到」
      return findNothing(targets);
    };
    const { db, tick } = setup(true, { discover });
    const s = T0 - 100;

    const first = tick(s); // 启动第一批,最多等 DISCOVER_WAIT_MS 就返回
    await vi.advanceTimersByTimeAsync(DISCOVER_WAIT_MS);
    expect(await first).toMatchObject({ healthy: true, discoveryStallSec: 0, discoveryFailStreak: 0 });
    expect(vi.getTimerCount()).toBe(0);

    const b = await tick(s + 200); // 第一批还在飞:跳过发现
    const c = await tick(s + 400);
    expect(calls).toBe(1);
    expect(b).toMatchObject({ healthy: true, discoveryStallSec: 0 });
    expect(c).toMatchObject({ healthy: true, discoveryStallSec: 0 });

    release(); // ≈ s+500 才完成:一个都没找到 → 停滞起点回记到它开始的 s
    await flush();
    const d = await tick(s + 610);
    expect(calls).toBe(2);
    expect(d).toMatchObject({ healthy: false, discoveryStallSec: 610, discoveryFailStreak: 2 });
    expect(store.getRecorderStatus(db)).toMatchObject({ discoveryStallSec: 610, discoveryFailStreak: 2 });
    expect(vi.getTimerCount()).toBe(0);
    db.close();
  });

  it("发现层抛错同样起算停滞:s 抛错 → s+600 不健康;warn 带批次计数", async () => {
    const discover: RunnerDeps["discover"] = async () => {
      throw new Error("gamma 503");
    };
    const { db, tick } = setup(true, { discover });
    const s = T0 - 100;
    expect(await tick(s)).toMatchObject({ healthy: true, discoveryStallSec: 0, discoveryFailStreak: 1 });
    expect(await tick(s + 600)).toMatchObject({ healthy: false, discoveryStallSec: 600, discoveryFailStreak: 2 });
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] discovery failed: gamma 503 streak=1");
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] discovery failed: gamma 503 streak=2");
    db.close();
  });

  it("停用录制 → healthy=true、停滞与批次计数清零(无论此前停滞多久),状态行两个字段同步为 0;再启用从新起点计", async () => {
    const { db, tick } = setup(true, { discover: findNothing });
    const s = T0 - 100;
    await tick(s);
    expect(await tick(s + 600)).toMatchObject({ healthy: false, discoveryStallSec: 600 });

    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: false, coins: ["btc"], execDelayMs: 0 });
    const off = await tick(s + 610);
    expect(off).toMatchObject({ enabled: false, healthy: true, discoveryStallSec: 0, discoveryFailStreak: 0 });
    expect(off.line).toBeNull();
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: false, discoveryStallSec: 0, discoveryFailStreak: 0 });

    // 清空的是 runner 内部的停滞起点,不只是这一拍的汇总字段:原起点 s 早已过 600 秒,再启用后仍健康
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins: ["btc"], execDelayMs: 0 });
    const on = await tick(s + 1300);
    expect(on).toMatchObject({ enabled: true, healthy: true, discoveryStallSec: 0, discoveryFailStreak: 1 });
    db.close();
  });

  // 结算 meta 拉取(fetchWithRetry 每块 4 × 10 秒、两遍扫描)在 gamma 故障时能卡几分钟:卡住整拍就不开会话、
  // 窗口全 void、积压更大。与发现层同款:单次在飞、每拍最多等 SETTLE_WAIT_MS、每拍最多 SETTLE_BATCH_MAX 个。
  it("结算 meta 卡住:tick 最多等 SETTLE_WAIT_MS 就返回、本拍不结算;下一拍不再拉取也不再等,照常挂起下一窗口的市场并开它的连接", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r)); // 真 setImmediate:排空全部微任务
    const { db, tick, metaCalls } = setup(true, { metaDelay: () => new Promise<void>(() => {}) }); // 永不返回
    await tick(T0 - 20); // T0 市场挂起并开连接
    await tick(T0 + 320); // T0 5m 收尾为 ended,还没过结算宽限
    expect(metaCalls).toEqual([]);

    let done = false;
    const first = tick(T0 + 340).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(SETTLE_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const s1 = await first; // 预算到点即返回,拉取仍在飞
    expect(s1.settled).toBe(0);
    expect(metaCalls).toEqual([["btc-5m-1800000000"]]);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("ended");
    expect(store.getRecorderStatus(db)).toMatchObject({ lastTickSec: T0 + 340, pendingSettlement: 1 });
    expect(vi.getTimerCount()).toBe(0);
    const waits = vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] settlement meta fetch in flight"));
    expect(waits).toHaveLength(1);
    expect(waits[0]).toMatch(/^\[updown\] settlement meta fetch in flight \(1 pending, waited \d+ms\)$/);

    // T0+580:拉取仍在飞 → 不起第二次、不等预算(不推进假计时器也立即返回);T0+600 市场照常挂起、
    // 照常开它自己的连接
    let done2 = false;
    const second = tick(T0 + 580).then((r) => {
      done2 = true;
      return r;
    });
    await flush();
    expect(done2).toBe(true);
    const s2 = await second;
    expect(metaCalls).toHaveLength(1);
    expect(s2.armed).toBe(1);
    expect(sessionOf("btc-5m-1800000600-up").stopped).toBe(false);
    expect(store.getMarket(db, "btc-5m-1800000600")?.status).toBe("live");
    expect(store.getRecorderStatus(db)).toMatchObject({ lastTickSec: T0 + 580 });
    db.close();
  });

  it("结算拉取在飞时下一拍不起第二次;它返回后的下一拍重新请求即结算;等待日志每分钟至多一行,报在飞时长", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let gated = true;
    const { db, tick, metaCalls } = setup(true, { metaDelay: () => (gated ? gate : Promise.resolve()) });
    await tick(T0 - 20);
    await tick(T0 + 320);

    const first = tick(T0 + 340);
    await vi.advanceTimersByTimeAsync(SETTLE_WAIT_MS);
    expect((await first).settled).toBe(0);
    expect(await tick(T0 + 350)).toMatchObject({ settled: 0 }); // 仍在飞:不起第二次,也不等预算
    expect(await tick(T0 + 400)).toMatchObject({ settled: 0 });
    expect(metaCalls).toEqual([["btc-5m-1800000000"]]);
    const waits = vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] settlement meta fetch in flight"));
    // T0+340 超时记一行;T0+350 距上一行不到 60 秒不记;T0+400 满 60 秒再记一行,报从开始拉取算起的在飞时长
    expect(waits).toHaveLength(2);
    expect(waits[1]).toBe("[updown] settlement meta fetch in flight (1 pending, waited 60000ms)");

    gated = false;
    release();
    await flush(); // 在飞的那次返回(本拍结果丢弃:生产里 getMarketMeta 已把它写进 market_meta 缓存)
    const s = await tick(T0 + 410);
    expect(metaCalls).toHaveLength(2);
    expect(s.settled).toBe(1);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "settled", winner: 0 });
    expect(vi.getTimerCount()).toBe(0);
    db.close();
  });

  it("积压超过 SETTLE_BATCH_MAX:每拍只拉取并结算 40 个(都没查过时取 window_end 最早的),下一拍接着结余下的", async () => {
    expect(SETTLE_BATCH_MAX).toBe(40);
    const { db, tick, metaCalls } = setup();
    // 越晚的窗口越先插、condition_id 字典序也与窗口先后相反:证明取的是 window_end 最早的,而不是插入顺序或主键顺序
    const cids: string[] = [];
    for (let k = 1; k <= 45; k++) cids.push(seedEnded(db, "eth", T0 - 300 * (k + 10), `bk-${String(k).padStart(2, "0")}`));
    const oldestFirst = [...cids].reverse();
    expect(store.listSettleable(db, T0)).toHaveLength(45);

    const s1 = await tick(T0 - 100);
    expect(metaCalls).toEqual([oldestFirst.slice(0, 40)]);
    expect(s1.settled).toBe(40);
    for (const cid of oldestFirst.slice(0, 40)) expect(store.getMarket(db, cid)?.status).toBe("settled");
    for (const cid of oldestFirst.slice(40)) expect(store.getMarket(db, cid)?.status).toBe("ended");
    // 状态行的待结算计数仍是全量(不受批次上限截断)
    expect(store.getRecorderStatus(db)).toMatchObject({ pendingSettlement: 5 });

    const s2 = await tick(T0 - 90);
    expect(metaCalls[1]).toEqual(oldestFirst.slice(40));
    expect(s2.settled).toBe(5);
    expect(store.listSettleable(db, T0)).toEqual([]);
    db.close();
  });

  // 每拍固定取 window_end 最早的 40 个会队头阻塞:前 40 个一直拿不到终局(gamma 不给 / 未 closed),后面的要等它们
  // 满 24 小时判 stuck 才轮得到。改为按上次真拿到 meta 的时刻轮转(从没查过的最先,同档按 window_end)。
  it("结算批次按上次检查时间轮转:50 个拿不到终局的积压市场,第 2 拍先查第 41–50 个;刚查过的排在没查过的后面", async () => {
    const { db, tick, metaCalls } = setup(true, { metaFor: () => null }); // gamma 一直查不到 → hold,24 小时内不判 stuck
    const m: string[] = []; // m[0] 窗口最早 … m[49] 最晚
    for (let k = 50; k >= 1; k--) m.push(seedEnded(db, "eth", T0 - 300 * (k + 10)));

    await tick(T0 - 100);
    expect(metaCalls[0]).toEqual(m.slice(0, 40)); // 都没查过:window_end 最早的 40 个
    await tick(T0 - 90);
    expect(metaCalls[1]).toHaveLength(40);
    expect(metaCalls[1].slice(0, 10)).toEqual(m.slice(40, 50)); // 第 41–50 个没被饿死:没查过的最先
    expect(metaCalls[1].slice(10)).toEqual(m.slice(0, 30)); // 其后是上一拍同一时刻查过的,按 window_end

    // 新到一个待结算市场(窗口比积压里任何一个都晚):没查过,排在所有查过的前面;
    // 再往后是最久没查的(只在第 1 拍查过的第 31–40 个)
    const fresh = seedEnded(db, "eth", T0 - 1200);
    await tick(T0 - 80);
    expect(metaCalls[2]).toHaveLength(40);
    expect(metaCalls[2][0]).toBe(fresh);
    expect(metaCalls[2].slice(1, 11)).toEqual(m.slice(30, 40));
    expect(store.countSettleable(db, T0)).toBe(51); // 一个都没结掉,也没判 stuck
    db.close();
  });

  it("没真拿到 meta 的那批不记检查时刻:第 1 拍拉取超时 → 下一拍仍先查同一批最早的 40 个;它们真查过之后才轮到第 41–50 个", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let gated = true;
    const { db, tick, metaCalls } = setup(true, { metaDelay: () => (gated ? gate : Promise.resolve()), metaFor: () => null });
    const m: string[] = [];
    for (let k = 50; k >= 1; k--) m.push(seedEnded(db, "eth", T0 - 300 * (k + 10)));

    const first = tick(T0 - 100);
    await vi.advanceTimersByTimeAsync(SETTLE_WAIT_MS); // 超时:本拍不结算、不记检查时刻
    await first;
    expect(metaCalls[0]).toEqual(m.slice(0, 40));
    gated = false;
    release();
    await flush(); // 超时的那次在后台返回:同样不记
    await tick(T0 - 90);
    expect(metaCalls[1]).toEqual(m.slice(0, 40));
    await tick(T0 - 80);
    expect(metaCalls[2].slice(0, 10)).toEqual(m.slice(40, 50));
    db.close();
  });

  it("stuck 复查同样按上次检查时间轮转:45 个 stuck,首次复查查最早的 40 个,一小时后的复查先查第 41–45 个", async () => {
    const { db, tick, metaCalls } = setup(true, { metaFor: (mk) => closedMeta(mk, []) }); // 终局价一直不可用 → 留在 stuck
    const s: string[] = []; // s[0] 窗口最早 … s[44] 最晚
    for (let k = 45; k >= 1; k--) {
      const cid = seedEnded(db, "eth", T0 - 300 * (k + 10));
      store.markStuck(db, cid);
      s.push(cid);
    }
    await tick(T0 - 100); // 首拍即复查
    expect(metaCalls[0]).toEqual(s.slice(0, 40));
    await tick(T0 - 100 + STUCK_RETRY_SEC);
    expect(metaCalls[1]).toHaveLength(40);
    expect(metaCalls[1].slice(0, 5)).toEqual(s.slice(40, 45));
    expect(metaCalls[1].slice(5)).toEqual(s.slice(0, 35));
    expect(vi.mocked(console.log).mock.calls.map(([x]) => String(x)).filter((x) => x.startsWith("[updown] stuck sweep"))).toEqual([
      "[updown] stuck sweep: 40 retried, 0 settled",
      "[updown] stuck sweep: 40 retried, 0 settled",
    ]);
    db.close();
  });

  it("终局价不可用(price_unusable)→ 判 stuck,warn 附 cid 与 PRICE_UNUSABLE_REMEDY(closed 行缓存永不刷新,运营须知处置)", async () => {
    const { db, tick } = setup(true, { metaFor: (m) => closedMeta(m, []) });
    const ws = T0 - 3000;
    const cid = seedEnded(db, "eth", ws);
    const s = await tick(T0 - 100);
    expect(s.stuck).toBe(1);
    expect(store.getMarket(db, cid)?.status).toBe("stuck");
    const warns = vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] stuck "));
    expect(warns).toHaveLength(1);
    expect(warns[0].startsWith(`[updown] stuck ${slugFor("eth", "5m", ws)}: gamma outcomePrices 为空`)).toBe(true);
    expect(warns[0]).toContain(`cid=${cid}`);
    expect(warns[0]).toContain(PRICE_UNUSABLE_REMEDY);
    db.close();
  });

  it("stuck 每小时复查一次:首拍即复查,仍不可用留在 stuck 且不再逐个点名;一小时内不再复查;meta 变好后的下一次复查经同一结算路径结清", async () => {
    expect(STUCK_RETRY_SEC).toBe(3600);
    let good = false;
    const { db, tick, metaCalls } = setup(true, { metaFor: (m) => closedMeta(m, good ? [1, 0] : []) });
    const cid = seedEnded(db, "eth", T0 - 3000);
    store.markStuck(db, cid); // 上个进程留下的 stuck(或早先判的)
    const asked = () => metaCalls.filter((ids) => ids.includes(cid)).length;
    const sweepLines = () => vi.mocked(console.log).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] stuck sweep"));
    const stuckWarns = () => vi.mocked(console.warn).mock.calls.filter(([m]) => String(m).startsWith("[updown] stuck "));

    const s1 = await tick(T0 - 100); // 第一拍即复查:终局价仍不可用
    expect(asked()).toBe(1);
    expect(s1).toMatchObject({ settled: 0, stuck: 0 });
    expect(store.getMarket(db, cid)?.status).toBe("stuck");
    expect(sweepLines()).toEqual(["[updown] stuck sweep: 1 retried, 0 settled"]);
    expect(stuckWarns()).toEqual([]); // 不重标、不逐个再点名

    good = true; // gamma 修好了(或运营按处置删掉了坏缓存行)
    await tick(T0 - 100 + STUCK_RETRY_SEC - 1); // 不满一小时:不复查
    expect(asked()).toBe(1);
    expect(store.getMarket(db, cid)?.status).toBe("stuck");
    expect(sweepLines()).toHaveLength(1);

    const s3 = await tick(T0 - 100 + STUCK_RETRY_SEC); // 满一小时:复查 → 结清
    expect(asked()).toBe(2);
    expect(s3.settled).toBe(1);
    expect(store.getMarket(db, cid)).toMatchObject({ status: "settled", winner: 0 });
    expect(store.listCyclesOf(db, cid)[0]).toMatchObject({ status: "settled", scenario: "no_trigger" });
    expect(db.prepare("SELECT n FROM updown_daily WHERE coin = 'eth' AND duration = '5m'").get()).toEqual({ n: 1 });
    expect(sweepLines()).toEqual(["[updown] stuck sweep: 1 retried, 0 settled", "[updown] stuck sweep: 1 retried, 1 settled"]);
    expect(stuckWarns()).toEqual([]);
    db.close();
  });

  it("挂起即为该市场开一条自己的连接:恰订阅它的两个 token、带 slug 标识、会话行记市场与窗口;没到挂起提前量的市场没有连接", async () => {
    const { db, tick } = setup();
    await tick(T0 - 28); // T0 市场已发现,但还在挂起提前量(25 秒)之外
    expect(FakeSession.all.some((f) => f.opts.assets.includes("btc-5m-1800000000-up"))).toBe(false);
    const s = await tick(T0 - 20);
    const f = sessionOf("btc-5m-1800000000-up");
    expect([...f.opts.assets]).toEqual(["btc-5m-1800000000-up", "btc-5m-1800000000-down"]);
    expect(f.opts.label).toBe("btc-updown-5m-1800000000");
    expect(f.startedAtMs).toBe((T0 - 20) * 1000);
    expect(
      db.prepare("SELECT window_start, opened_at, closed_at, assets FROM updown_sessions WHERE condition_id = ?").get("btc-5m-1800000000"),
    ).toEqual({ window_start: T0, opened_at: T0 - 20, closed_at: null, assets: 2 });
    expect(vi.mocked(console.log)).toHaveBeenCalledWith("[updown] session open btc-updown-5m-1800000000 assets=2");
    // 在线会话数 = 进行中的两个市场 + T0 的 5m / 15m;T0+300 的市场还没到挂起提前量,没有连接
    expect(s.sessions).toBe(4);
    expect(FakeSession.all.some((x) => x.opts.assets.includes("btc-5m-1800000300-up"))).toBe(false);
    db.close();
  });

  it("收尾评估完覆盖率即同拍关该市场的连接(不再保留 30 秒):会话行落消息 / 重连 / 断线 / errors / skipped / 最近一次断线,日志同带", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20);
    const sess = sessionOf("btc-5m-1800000000-up");
    Object.assign(sess, { msgs: 900, errors: 3, skipped: 12_345, reconnects: 2, lastClose: { code: 1013, reason: "slow consumer" }, downtimeOverrideMs: 1500 });
    Object.assign(sess.seq, { gaps: 2, gapSkip: 2, stale: 7, resyncMs: 640 });
    const row = () =>
      db
        .prepare("SELECT condition_id, window_start, opened_at, closed_at, assets, msgs, reconnects, downtime_ms, errors, skipped, error, last_close, seq_gaps, seq_stale, resync_ms FROM updown_sessions WHERE condition_id = ?")
        .get("btc-5m-1800000000");
    // 开着的行:计数要到关连接才落库,此刻是建表默认值
    expect(row()).toEqual({
      condition_id: "btc-5m-1800000000", window_start: T0, opened_at: T0 - 20, closed_at: null, assets: 2,
      msgs: 0, reconnects: 0, downtime_ms: 0, errors: 0, skipped: 0, error: null, last_close: null,
      seq_gaps: 0, seq_stale: 0, resync_ms: 0,
    });
    await tick(T0 + 315); // 窗口结束、刚到收尾宽限:评估覆盖率(1.5 秒 < 2,有效)后同拍关连接
    expect(sess.stopped).toBe(true);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 1.5 });
    expect(row()).toEqual({
      condition_id: "btc-5m-1800000000", window_start: T0, opened_at: T0 - 20, closed_at: T0 + 315, assets: 2,
      msgs: 900, reconnects: 2, downtime_ms: 1500, errors: 3, skipped: 12_345, error: null, last_close: "1013 slow consumer",
      seq_gaps: 2, seq_stale: 7, resync_ms: 640,
    });
    expect(vi.mocked(console.log)).toHaveBeenCalledWith(
      "[updown] session close btc-updown-5m-1800000000 msgs=900 reconnects=2 downtime=1500ms errors=3 skipped=12345 seqGaps=2 seqStale=7 lastClose=1013 slow consumer",
    );
    // 同窗口的 15m 市场还没结束:它的连接与会话行都还开着;整段没断过线的连接 lastClose 记为 -
    expect(sessionOf("btc-15m-1800000000-up").stopped).toBe(false);
    expect(db.prepare("SELECT closed_at FROM updown_sessions WHERE condition_id = ?").get("btc-15m-1800000000")).toEqual({ closed_at: null });
    await tick(T0 + 915);
    expect(db.prepare("SELECT closed_at, last_close FROM updown_sessions WHERE condition_id = ?").get("btc-15m-1800000000")).toEqual({
      closed_at: T0 + 915, last_close: null,
    });
    expect(vi.mocked(console.log)).toHaveBeenCalledWith(
      "[updown] session close btc-updown-15m-1800000000 msgs=0 reconnects=0 downtime=0ms errors=0 skipped=0 seqGaps=0 seqStale=0 lastClose=-",
    );
    db.close();
  });

  it("收尾落库失败(endMarket 抛错一次)→ 该拍失败;下一拍重试沿用缓存的覆盖率(连接已关也不当整窗未覆盖)→ 照常 ended 并结算", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20);
    await tick(T0 + 35); // 先让上一窗口的两个市场收尾,T0+320 那拍只有 T0 的 5m 市场要收尾
    const sess = sessionOf("btc-5m-1800000000-up");
    sess.downtimeOverrideMs = 1500; // 1.5 秒 < 2:有效窗口
    const realEndMarket = store.endMarket;
    let failed = false;
    const spy = vi.spyOn(store, "endMarket").mockImplementation((...args: Parameters<typeof store.endMarket>) => {
      if (!failed && args[1] === "btc-5m-1800000000") {
        failed = true;
        throw new Error("SQLITE_BUSY: database is locked");
      }
      return realEndMarket(...args);
    });
    await expect(tick(T0 + 320)).rejects.toThrow("SQLITE_BUSY");
    // 覆盖率算完连接就关了、会话行已落;市场仍是 live,等下一拍重试
    expect(sess.stopped).toBe(true);
    expect(db.prepare("SELECT closed_at, downtime_ms FROM updown_sessions WHERE condition_id = ?").get("btc-5m-1800000000")).toEqual({
      closed_at: T0 + 320, downtime_ms: 1500,
    });
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");
    const s = await tick(T0 + 330); // 重试:沿用缓存的 1.5 秒,而不是「没有会话 = 整窗 300 秒」
    expect(spy).toHaveBeenCalledTimes(2); // T0 市场失败一次 + 重试一次(上一窗口两个市场在 T0+35 收尾,早于 spy)
    expect(s.ended).toBe(1);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 1.5 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "ended", void_reason: null });
    expect((await tick(T0 + 400)).settled).toBe(1);
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "settled", scenario: "no_trigger" });
    db.close();
  });

  it("状态行 sessions[] 每项带所属市场(conditionId / slug)与市场窗口起点;TickSummary.sessions = 在线会话数", async () => {
    const { db, tick } = setup();
    const s = await tick(T0 - 20);
    expect(s.sessions).toBe(4);
    const bySlug = [...store.getRecorderStatus(db)!.sessions].sort((a, b) => ((a.slug ?? "") < (b.slug ?? "") ? -1 : 1));
    expect(bySlug).toEqual([
      { conditionId: "btc-15m-1799999100", slug: "btc-updown-15m-1799999100", windowStart: T0 - 900, connected: true, msgs: 0, reconnects: 0, lastMsgMs: null },
      { conditionId: "btc-15m-1800000000", slug: "btc-updown-15m-1800000000", windowStart: T0, connected: true, msgs: 0, reconnects: 0, lastMsgMs: null },
      { conditionId: "btc-5m-1799999700", slug: "btc-updown-5m-1799999700", windowStart: T0 - 300, connected: true, msgs: 0, reconnects: 0, lastMsgMs: null },
      { conditionId: "btc-5m-1800000000", slug: "btc-updown-5m-1800000000", windowStart: T0, connected: true, msgs: 0, reconnects: 0, lastMsgMs: null },
    ]);
    db.close();
  });

  it("消息速率按每条连接的增量求和:新会话从 0 起;会话在本拍关闭时最后一段增量照样计入(旧版这一拍读 0),之后不重复计", async () => {
    const { db, tick } = setup();
    const rate = () => store.getRecorderStatus(db)?.msgsPerSec;
    await tick(T0 - 20); // 第一拍:没有上一拍,速率 0
    expect(rate()).toBe(0);
    const prev5m = sessionOf("btc-5m-1799999700-up"); // 窗口在 T0 结束,T0+15 起可收尾
    const cur5m = sessionOf("btc-5m-1800000000-up");
    prev5m.msgs += 100;
    cur5m.msgs += 50;
    await tick(T0 - 10);
    expect(rate()).toBe(15); // (100 + 50) / 10 秒
    prev5m.msgs += 300; // 在它关闭的那一拍之前到达
    cur5m.msgs += 600;
    await tick(T0 + 20); // 上一窗口的两个市场收尾、连接关闭
    expect(prev5m.stopped).toBe(true);
    expect(rate()).toBe(30); // (300 + 600) / 30 秒:关闭那条的最后一段不丢
    const sec = await tick(T0 + 30);
    expect(rate()).toBe(0); // 没有新消息;已关闭的会话不会被重复计入
    expect(sec.sessions).toBe(2);
    db.close();
  });

  it("单条连接本拍速率 > WS_RATE_WARN_PER_SEC(1500/s)→ warn 一行带市场,每市场每 60 秒至多一行;各市场各算各的,恰好 1500/s 不报", async () => {
    expect(WS_RATE_WARN_PER_SEC).toBe(1500);
    const { tick } = setup();
    const rateWarns = () => vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] ws rate"));
    await tick(T0 - 20);
    const a = sessionOf("btc-5m-1800000000-up");
    const b = sessionOf("btc-15m-1800000000-up");
    a.msgs += 16_000; // 10 秒 1600/s
    b.msgs += 15_000; // 恰好 1500/s:不超
    await tick(T0 - 10);
    expect(rateWarns()).toEqual(["[updown] ws rate btc-updown-5m-1800000000 1600/s exceeds 1500/s (slow-consumer risk)"]);
    for (const t of [T0, T0 + 10, T0 + 20, T0 + 30, T0 + 40]) {
      a.msgs += 16_000;
      await tick(t);
    }
    expect(rateWarns()).toHaveLength(1); // 上一行之后不满 60 秒:不重复
    a.msgs += 16_000;
    b.msgs += 20_000; // 2000/s:另一个市场自己的第一行
    await tick(T0 + 50); // 距 a 的上一行满 60 秒
    expect([...rateWarns()].sort()).toEqual([
      "[updown] ws rate btc-updown-15m-1800000000 2000/s exceeds 1500/s (slow-consumer risk)",
      "[updown] ws rate btc-updown-5m-1800000000 1600/s exceeds 1500/s (slow-consumer risk)",
      "[updown] ws rate btc-updown-5m-1800000000 1600/s exceeds 1500/s (slow-consumer risk)",
    ]);
  });

  it("shutdown 关掉全部连接并落库会话行", async () => {
    const { db, runner, tick } = setup();
    await tick(T0 - 20);
    expect(FakeSession.all).toHaveLength(4);
    runner.shutdown(T0 - 10);
    expect(FakeSession.all.every((f) => f.stopped)).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM updown_sessions WHERE closed_at IS NULL").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT DISTINCT closed_at FROM updown_sessions").all()).toEqual([{ closed_at: T0 - 10 }]);
    db.close();
  });

  it("每小时裁剪连带删到期市场的 market_meta 行,删除数与其它计数记在同一行 prune 日志里", async () => {
    const { db, tick } = setup();
    const cid = seedEnded(db, "eth", T0 - 100 * 86_400); // 早过 90 天轮明细保留期
    db.prepare("INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, '{}', ?)").run(cid, T0 - 100 * 86_400);
    await tick(T0 - 100); // 第一拍:先结算这个旧市场,再裁剪(每小时一次,首拍即跑)
    expect(store.getMarket(db, cid)).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM market_meta WHERE condition_id = ?").get(cid)).toEqual({ n: 0 });
    expect(vi.mocked(console.log)).toHaveBeenCalledWith("[updown] prune paths=0 cycles=1 markets=1 metas=1");
    db.close();
  });

  // gamma 慢时(比如几十个永远命中不了缓存的 meta_missing stuck id),若复查只在拿到 meta 后才算做过,它就每拍都「到点」、
  // 每拍唯一那次拉取都带着至多 40 个 stuck id,整批(含已能命中缓存的待结算)每拍一起超时。按派出计次:超时也等下一小时。
  it("stuck 复查按派出时刻计次:到点那拍拉取超时 → 下一拍的拉取不再带 stuck id(待结算照常结);满一小时再复查即结清", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let gated = true;
    const { db, tick, metaCalls } = setup(true, {
      metaDelay: () => (gated ? gate : Promise.resolve()),
      metaFor: (m) => closedMeta(m),
    });
    const cid = seedEnded(db, "eth", T0 - 3000);
    store.markStuck(db, cid);
    const pend = seedEnded(db, "sol", T0 - 2400); // 一个普通待结算市场:看下一拍的拉取带了哪些 id
    const asked = () => metaCalls.filter((ids) => ids.includes(cid)).length;

    const first = tick(T0 - 100); // 到点:复查与待结算并进同一次拉取 → 卡住,预算到点返回
    await vi.advanceTimersByTimeAsync(SETTLE_WAIT_MS);
    expect(await first).toMatchObject({ settled: 0 });
    expect(metaCalls[0]).toEqual([pend, cid]);

    gated = false;
    release();
    await flush();
    const s2 = await tick(T0 - 90); // 复查已按派出计次:这一拍只拉待结算
    expect(metaCalls[1]).toEqual([pend]);
    expect(s2.settled).toBe(1);
    expect(store.getMarket(db, cid)?.status).toBe("stuck");

    await tick(T0 - 100 + STUCK_RETRY_SEC - 1); // 离上次派出不满一小时:不复查
    expect(asked()).toBe(1);
    const s3 = await tick(T0 - 100 + STUCK_RETRY_SEC); // 满一小时:再派出 → 结清
    expect(asked()).toBe(2);
    expect(s3.settled).toBe(1);
    expect(store.getMarket(db, cid)?.status).toBe("settled");
    expect(vi.mocked(console.log)).toHaveBeenCalledWith("[updown] stuck sweep: 1 retried, 1 settled");
    db.close();
  });

  it("stuck 复查到点时上一次拉取还在飞(没派出)不算复查过:在飞的返回后,下一拍随待结算一起派出复查", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const flush = () => new Promise<void>((r) => setImmediate(r));
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let gated = true;
    const { db, tick, metaCalls } = setup(true, {
      metaDelay: () => (gated ? gate : Promise.resolve()),
      metaFor: (m) => closedMeta(m),
    });
    const pend = seedEnded(db, "sol", T0 - 2400);
    const first = tick(T0 - 100); // 首拍到点但没有 stuck(算复查过);待结算的拉取卡住、超时,继续在飞
    await vi.advanceTimersByTimeAsync(SETTLE_WAIT_MS);
    await first;
    expect(metaCalls).toEqual([[pend]]);

    const cid = seedEnded(db, "eth", T0 - 3000);
    store.markStuck(db, cid);
    await tick(T0 - 100 + STUCK_RETRY_SEC); // 复查到点,但上一次还在飞:不派出、不算复查过
    expect(metaCalls).toHaveLength(1);

    gated = false;
    release();
    await flush();
    const s = await tick(T0 - 100 + STUCK_RETRY_SEC + 10); // 仍到点:随待结算一起派出 → 两个都结清
    expect(metaCalls[1]).toEqual([pend, cid]);
    expect(s.settled).toBe(2);
    await tick(T0 - 100 + STUCK_RETRY_SEC + 20); // 刚派出过:不再复查(也没有别的待结算)
    expect(metaCalls).toHaveLength(2);
    db.close();
  });
});

// 每条策略(币种 × 周期)单独开关(2026-10-14):总开关是主闸;单独关闭只停该策略的发现、挂起与开新轮,
// 在跑窗口整窗按 disabled 剔除,其它策略不受影响;重新打开下一拍由发现层自然补上。
describe("createUpdownRunner · 每条策略单独开关", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 设置里只改币种与单独关闭的键(总开关开、延迟 0,同 setup)。 */
  const switches = (db: ReturnType<typeof openDb>, disabledKeys: string[], coins = ["btc"]) =>
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, coins, execDelayMs: 0, disabledKeys });
  /** 记下每一批发现目标的假发现层。 */
  const recordingDiscover = () => {
    const batches: DiscoveryTarget[][] = [];
    const discover = async (t: DiscoveryTarget[]) => {
      batches.push([...t]);
      return fakeDiscover(t);
    };
    return { batches, discover };
  };
  const logs = () => vi.mocked(console.log).mock.calls.map(([m]) => String(m));
  const warns = () => vi.mocked(console.warn).mock.calls.map(([m]) => String(m));
  /** 开关变化日志(不含「disabled: void …」那种剔除行)。 */
  const switchLines = () => logs().filter((m) => /^\[updown\] strategy \S+ (disabled|enabled|dropped: coin removed)$/.test(m));

  it("关着的键不发现、不挂起:btc_5m 关 → 发现目标只有 btc 15m,只开 15m 的连接;状态行带 disabledKeys,TickSummary.strategiesOff = 1", async () => {
    const { batches, discover } = recordingDiscover();
    const { db, tick } = setup(true, { discover });
    switches(db, ["btc_5m"]);
    const s = await tick(T0 - 100);
    expect(batches).toHaveLength(1);
    expect(batches[0].map((t) => `${t.coin}_${t.duration}@${t.windowStart}`)).toEqual([
      `btc_15m@${T0 - 900}`, `btc_15m@${T0}`, `btc_15m@${T0 + 900}`,
    ]);
    expect(store.listMarketsByStatus(db, ["upcoming", "live"]).map((m) => m.slug)).toEqual([
      "btc-updown-15m-1799999100", "btc-updown-15m-1800000000", "btc-updown-15m-1800000900",
    ]);
    expect(assetsOf(FakeSession.all)).toEqual([["btc-15m-1799999100-up", "btc-15m-1799999100-down"]]);
    expect(s).toMatchObject({ enabled: true, strategiesOff: 1, sessions: 1 });
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: true, disabledKeys: ["btc_5m"] });
    // 新 runner 的第一拍把当前已关闭的键各报一行(当作从全开变过来)
    expect(switchLines()).toEqual(["[updown] strategy btc_5m disabled"]);
    db.close();
  });

  it("关闭前已发现的 upcoming 市场到挂起时刻不挂起:不开轮、不开连接、收档(disabled,不进 n_void),随后按全 void 收成 settled;还没到挂起时刻的留在 upcoming;15m 照常", async () => {
    const { db, tick, metaCalls } = setup();
    await tick(T0 - 100); // 全开:发现 6 个市场,挂起进行中的 5m(T0−300)与 15m(T0−900)
    switches(db, ["btc_5m"]);
    const s = await tick(T0 - 20);
    // T0 的 btc 5m:到了挂起时刻但不挂起 —— 没有轮、没有连接,市场直接收档
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("ended");
    expect(store.listCyclesOf(db, "btc-5m-1800000000")).toEqual([]);
    expect(FakeSession.all.some((f) => f.opts.assets.includes("btc-5m-1800000000-up"))).toBe(false);
    expect(logs()).toContain("[updown] skip btc-updown-5m-1800000000: strategy btc_5m disabled");
    // 同拍:进行中的 btc 5m(T0−300)在跑 → 整窗 disabled 剔除;T0 的 15m 照常挂起并开连接
    expect(store.listCyclesOf(db, "btc-5m-1799999700")[0]).toMatchObject({ status: "void", void_reason: "disabled" });
    expect(store.getMarket(db, "btc-15m-1800000000")?.status).toBe("live");
    expect(sessionOf("btc-15m-1800000000-up").stopped).toBe(false);
    expect(s).toMatchObject({ armed: 1, voided: 1, strategiesOff: 1 });
    // T0+300 的 btc 5m 还没到挂起时刻:留在 upcoming(这期间重新打开就照常挂起)
    expect(store.getMarket(db, "btc-5m-1800000300")?.status).toBe("upcoming");
    // n_void 只记被剔除的那个在跑窗口(收档的那个没开过轮)
    expect(db.prepare("SELECT SUM(n_void) AS v, SUM(n) AS n FROM updown_daily WHERE coin='btc' AND duration='5m'").get()).toEqual({ v: 1, n: 0 });

    await tick(T0 + 340); // 收档的市场按全 void 收成 settled、winner 留空,不去问 gamma
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "settled", winner: null });
    expect(metaCalls.flat()).not.toContain("btc-5m-1800000000");
    // T0+300 的 btc 5m 到了挂起时刻,同样不挂起
    expect(store.listCyclesOf(db, "btc-5m-1800000300")).toEqual([]);
    expect(logs()).toContain("[updown] skip btc-updown-5m-1800000300: strategy btc_5m disabled");
    db.close();
  });

  it("在跑中途关闭:该市场关连接、会话行落库、整窗 disabled 剔除(进 n_void),日志点名;同周期别的币与同币另一周期不受影响,照常收尾", async () => {
    const { db, tick } = setup();
    switches(db, [], ["btc", "eth"]);
    await tick(T0 - 20); // T0 的 btc / eth × 5m / 15m 各挂起、各一条连接(另有进行中的四个)
    await tick(T0 + 35); // 上一窗口进行中的四个收尾(中途挂起,void downtime),只剩 T0 的四个
    const btc5 = sessionOf("btc-5m-1800000000-up");
    btc5.emit("btc-5m-1800000000-up", book(0.6), (T0 + 40) * 1000);
    switches(db, ["btc_5m"], ["btc", "eth"]);
    const s = await tick(T0 + 60);
    expect(s).toMatchObject({ voided: 1, sessions: 3, strategiesOff: 1 });
    expect(s.line).toMatch(/ off=1$/);
    expect(btc5.stopped).toBe(true);
    expect(db.prepare("SELECT closed_at, msgs FROM updown_sessions WHERE condition_id = ?").get("btc-5m-1800000000")).toEqual({ closed_at: T0 + 60, msgs: 1 });
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", path_gz: null, downtime_sec: 300 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "void", void_reason: "disabled" });
    expect(warns()).toContain("[updown] strategy btc_5m disabled: void btc-updown-5m-1800000000");
    for (const cid of ["btc-15m-1800000000", "eth-5m-1800000000", "eth-15m-1800000000"]) {
      expect(store.getMarket(db, cid)?.status).toBe("live");
      expect(sessionOf(`${cid}-up`).stopped).toBe(false);
    }
    // 剔除后迟到的帧不再路由(不会给已 void 的轮记成交)
    btc5.emit("btc-5m-1800000000-down", book(0.05), (T0 + 61) * 1000);
    expect(JSON.parse(store.listCyclesOf(db, "btc-5m-1800000000")[0].fills_json)).toEqual([]);
    // 已剔除的不会再被剔一次;eth 5m 照常收尾为 ended
    const e = await tick(T0 + 320);
    expect(e.voided).toBe(0);
    expect(store.listCyclesOf(db, "eth-5m-1800000000")[0]).toMatchObject({ status: "ended", void_reason: null });
    // 进 n_void:同一天 btc 5m 有两个剔除窗口 —— 上一窗口中途挂起的(downtime)与这次关闭剔除的(disabled)
    expect(
      db.prepare("SELECT void_reason, COUNT(*) AS n FROM updown_cycles WHERE coin='btc' AND duration='5m' AND status='void' GROUP BY void_reason ORDER BY void_reason").all(),
    ).toEqual([{ void_reason: "disabled", n: 1 }, { void_reason: "downtime", n: 1 }]);
    expect(db.prepare("SELECT n_void FROM updown_daily WHERE day = ? AND coin='btc' AND duration='5m'").get(store.utcDay(T0))).toEqual({ n_void: 2 });
    expect(warns().filter((m) => m.startsWith("[updown] strategy btc_5m disabled: void"))).toHaveLength(1);
    db.close();
  });

  it("收尾宽限内的窗口不因策略关闭被剔除:窗口已结束、还在等收尾评估的市场照常 ended(按真实覆盖率),连接到收尾才关;同键还在跑的窗口照样 disabled 剔除", async () => {
    const { db, tick } = setup();
    await tick(T0 - 20); // T0 的 btc 5m / 15m 挂起、各开连接
    await tick(T0 + 35); // 上一窗口的两个收尾
    const t0 = sessionOf("btc-5m-1800000000-up");
    t0.downtimeOverrideMs = 1500; // 真实覆盖率:1.5 秒 < 2 秒,有效窗口
    await tick(T0 + 290); // T0+300 的 btc 5m 进入挂起提前量 → 挂起(它的窗口还没开始,但已在跑)
    switches(db, ["btc_5m"]);
    const s = await tick(T0 + 305); // T0 窗口已在 T0+300 结束,还在 15 秒收尾宽限里
    // T0 的市场:不剔除,仍在等收尾,连接照开(收尾评估要用它的断线记录)
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");
    expect(t0.stopped).toBe(false);
    // 同键、窗口还没结束的 T0+300 市场:整窗 disabled 剔除
    expect(store.listCyclesOf(db, "btc-5m-1800000300")[0]).toMatchObject({ status: "void", void_reason: "disabled" });
    expect(sessionOf("btc-5m-1800000300-up").stopped).toBe(true);
    expect(s.voided).toBe(1);
    // 到收尾:照常 ended、按真实覆盖率记 1.5 秒,收尾后才关连接;它从没被当成 disabled 剔除
    const e = await tick(T0 + 320);
    expect(e).toMatchObject({ ended: 1, voided: 0 });
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 1.5 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "ended", void_reason: null });
    expect(t0.stopped).toBe(true);
    expect(warns().filter((m) => m.startsWith("[updown] strategy btc_5m disabled: void"))).toEqual([
      "[updown] strategy btc_5m disabled: void btc-updown-5m-1800000300",
    ]);
    // 随后照常结算,进日汇总的 n
    expect((await tick(T0 + 400)).settled).toBe(1);
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "settled", scenario: "no_trigger" });
    db.close();
  });

  it("删掉的币视为关闭:它留下的 upcoming 市场到挂起时刻不挂起(不开轮、不开连接、直接收档),在跑的整窗 disabled 剔除;留下的币照常", async () => {
    const { db, tick } = setup();
    switches(db, [], ["btc", "eth"]);
    await tick(T0 - 100); // 发现 btc / eth 两币的当前 + 后 2 个窗口;进行中的四个(5m T0−300、15m T0−900)挂起
    expect(store.getMarket(db, "eth-5m-1800000000")?.status).toBe("upcoming");
    switches(db, [], ["btc"]); // 删掉 eth(disabledKeys 本来就空)
    const s = await tick(T0 - 20);
    // 挂起路径:eth 5m / 15m 的 T0 市场到了挂起时刻也不挂起 —— 没有轮、没有连接,直接收档
    for (const cid of ["eth-5m-1800000000", "eth-15m-1800000000"]) {
      expect(store.getMarket(db, cid)?.status).toBe("ended");
      expect(store.listCyclesOf(db, cid)).toEqual([]);
      expect(FakeSession.all.some((f) => f.opts.assets.includes(`${cid}-up`))).toBe(false);
    }
    expect(logs()).toContain("[updown] skip eth-updown-5m-1800000000: strategy eth_5m disabled");
    // 在跑的 eth 市场同样按关闭剔除
    expect(store.listCyclesOf(db, "eth-5m-1799999700")[0]).toMatchObject({ status: "void", void_reason: "disabled" });
    expect(sessionOf("eth-5m-1799999700-up").stopped).toBe(true);
    // btc 照常挂起 T0 的两个市场
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");
    expect(store.getMarket(db, "btc-15m-1800000000")?.status).toBe("live");
    expect(s).toMatchObject({ armed: 2, voided: 2, strategiesOff: 0 });
    db.close();
  });

  it("重新打开不需要特殊处理:下一拍发现层补上该策略的市场,T0 窗口在开始前挂起、整窗录到、照常 ended", async () => {
    const { batches, discover } = recordingDiscover();
    const { db, tick } = setup(true, { discover });
    switches(db, ["btc_5m"]);
    await tick(T0 - 100);
    expect(store.getMarketBySlug(db, "btc-updown-5m-1800000000")).toBeNull();
    switches(db, []);
    const s = await tick(T0 - 20);
    expect(batches[1].map((t) => `${t.coin}_${t.duration}@${t.windowStart}`)).toEqual([
      `btc_5m@${T0 - 300}`, `btc_5m@${T0}`, `btc_5m@${T0 + 300}`,
    ]);
    expect(s.strategiesOff).toBe(0);
    expect(store.getMarket(db, "btc-5m-1800000000")?.status).toBe("live");
    expect(sessionOf("btc-5m-1800000000-up").startedAtMs).toBe((T0 - 20) * 1000);
    expect(store.getRecorderStatus(db)).toMatchObject({ disabledKeys: [] });
    await tick(T0 + 320);
    expect(store.getMarket(db, "btc-5m-1800000000")).toMatchObject({ status: "ended", downtime_sec: 0 });
    expect(store.listCyclesOf(db, "btc-5m-1800000000")[0]).toMatchObject({ status: "ended", void_reason: null });
    db.close();
  });

  it("开关变化日志每次变化只打一行:关两条 → 各一行 disabled,之后的拍不重复;开一条 → 一行 enabled;币种删掉时它的键不报 enabled", async () => {
    const { db, tick } = setup();
    await tick(T0 - 100);
    expect(switchLines()).toEqual([]);
    switches(db, ["btc_5m", "btc_15m"]);
    await tick(T0 - 90);
    await tick(T0 - 80);
    expect(switchLines()).toEqual(["[updown] strategy btc_5m disabled", "[updown] strategy btc_15m disabled"]);
    switches(db, ["btc_15m"]);
    await tick(T0 - 70);
    await tick(T0 - 60);
    expect(switchLines()).toEqual([
      "[updown] strategy btc_5m disabled",
      "[updown] strategy btc_15m disabled",
      "[updown] strategy btc_5m enabled",
    ]);
    // btc 从币种里删掉:btc_15m 随之从 disabledKeys 消失,但它不是被「打开」了
    switches(db, ["btc_15m"], ["eth"]);
    await tick(T0 - 50);
    expect(switchLines().slice(3)).toEqual(["[updown] strategy btc_15m dropped: coin removed"]);
    db.close();
  });

  it("重启恢复:库里还在录(上个进程挂起的)但策略已关闭的市场不重新挂起、不开连接,整窗 disabled 剔除", async () => {
    const { db, tick } = setup();
    store.upsertMarket(db, { conditionId: "ghost5", slug: slugFor("btc", "5m", T0), coin: "btc", duration: "5m", windowStart: T0, windowEnd: T0 + 300, upToken: "g5-up", downToken: "g5-down", feesEnabled: true, feeSchedule: FEE }, T0 - 600);
    store.openCycles(db, store.getMarket(db, "ghost5")!, VARIANTS, 20, T0 - 20);
    store.setMarketLive(db, "ghost5");
    switches(db, ["btc_5m"]);
    const s = await tick(T0 + 30);
    expect(FakeSession.all.some((f) => f.opts.assets.includes("g5-up"))).toBe(false);
    expect(store.getMarket(db, "ghost5")?.status).toBe("ended");
    expect(store.listCyclesOf(db, "ghost5")[0]).toMatchObject({ status: "void", void_reason: "disabled" });
    expect(warns()).toContain("[updown] strategy btc_5m disabled: void btc-updown-5m-1800000000");
    expect(s.voided).toBe(1);
    db.close();
  });

  it("停机期间整窗错过的 upcoming 市场若策略已关闭:按关闭收档(不开轮、不记 not_recorded、不进 n_void)", async () => {
    const { db, tick } = setup();
    const ws = T0 - 3000;
    store.upsertMarket(db, { conditionId: "missed5", slug: slugFor("btc", "5m", ws), coin: "btc", duration: "5m", windowStart: ws, windowEnd: ws + 300, upToken: "m5-up", downToken: "m5-down", feesEnabled: true, feeSchedule: FEE }, ws - 600);
    switches(db, ["btc_5m"]);
    const s = await tick(T0 - 100);
    expect(store.listCyclesOf(db, "missed5")).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM updown_daily WHERE coin='btc' AND duration='5m'").get()).toEqual({ n: 0 });
    expect(store.getMarket(db, "missed5")).toMatchObject({ status: "settled", winner: null });
    expect(logs()).toContain(`[updown] skip ${slugFor("btc", "5m", ws)}: strategy btc_5m disabled`);
    expect(warns().some((m) => m.includes("not_recorded"))).toBe(false);
    expect(s.voided).toBe(0);
    db.close();
  });

  it("总开关是主闸:关着时照走停用分支(不发现、不开连接),状态行照样带 disabledKeys", async () => {
    const { db, tick } = setup(false);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: false, coins: ["btc"], disabledKeys: ["btc_5m"] });
    const s = await tick(T0 - 100);
    expect(s).toMatchObject({ enabled: false, strategiesOff: 1 });
    expect(FakeSession.all).toHaveLength(0);
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: false, disabledKeys: ["btc_5m"] });
    db.close();
  });

  it("每条策略都单独关着(总开关开)= 没有上游工作:不发现、不开连接,发现停滞清零、健康", async () => {
    let calls = 0;
    const discover = (t: DiscoveryTarget[]) => {
      calls++;
      return findNothing(t);
    };
    const { db, tick } = setup(true, { discover });
    const s = T0 - 100;
    expect(await tick(s)).toMatchObject({ healthy: true, discoveryFailStreak: 1 });
    switches(db, ["btc_5m", "btc_15m"]);
    const off = await tick(s + 610);
    expect(off).toMatchObject({ enabled: true, healthy: true, discoveryStallSec: 0, discoveryFailStreak: 0, strategiesOff: 2, sessions: 0 });
    expect(calls).toBe(1);
    expect(store.getRecorderStatus(db)).toMatchObject({ enabled: true, discoveryStallSec: 0, discoveryFailStreak: 0 });
    db.close();
  });
});
