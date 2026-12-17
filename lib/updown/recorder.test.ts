import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetBook } from "./bookState";
import {
  DEFAULT_BACKOFF_MS,
  PRICE_CHANGE_PARSE_RE,
  RESET_BACKOFF_AFTER_MS,
  RecorderSession,
  WARN_THROTTLE_MS,
  type WsLike,
} from "./recorder";

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  sent: string[] = [];
  closed = false;
  /** 置 true 时 close() 不回调 onclose —— 模拟 Node/undici 遇到不回应的对端停在 CLOSING。 */
  silentClose = false;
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
    if (!this.silentClose) this.onclose?.(ev);
  }
  open() {
    this.onopen?.({});
  }
  emit(data: string) {
    this.onmessage?.({ data });
  }
}

const BOOK = JSON.stringify({
  event_type: "book", asset_id: "A", market: "0xm", timestamp: "1000500",
  bids: [{ price: "0.01", size: "10" }, { price: "0.12", size: "5" }],
  asks: [{ price: "0.99", size: "1" }, { price: "0.13", size: "2" }],
});
const PC_HIGH = JSON.stringify({ event_type: "price_change", market: "0xm", timestamp: "1000600",
  price_changes: [{ asset_id: "A", price: "0.5", size: "9", side: "BUY", best_bid: "0.5", best_ask: "0.51" }] });
const PC_LOW = JSON.stringify({ event_type: "price_change", market: "0xm", timestamp: "1000700",
  price_changes: [{ asset_id: "A", price: "0.11", size: "3", side: "BUY", best_bid: "0.11", best_ask: "0.13" }] });
const LTP = JSON.stringify({ event_type: "last_trade_price", asset_id: "A", market: "0xm", price: "0.115", size: "1", side: "SELL", timestamp: "1000800" });

describe("RecorderSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    FakeWs.all = [];
    // 断线 / 判死 / 工厂抛错会 warn,open 会 log:静音,需要时用 vi.mocked(console.warn) 断言
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const make = (over: Partial<ConstructorParameters<typeof RecorderSession>[0]> = {}) => {
    const books: { id: string; book: AssetBook; tsMs: number }[] = [];
    const s = new RecorderSession({
      assets: ["A", "B"],
      onBook: (id, book, tsMs) => books.push({ id, book, tsMs }),
      factory: (url) => new FakeWs(url),
      backoffMs: [100, 200],
      ...over,
    });
    return { s, books };
  };

  it("open 后发订阅;book 全量解析并回调;price_change 买一 > 0.30 只计数不解析,≤ 0.30 解析;last_trade 回调", () => {
    const { s, books } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    expect(JSON.parse(ws.sent[0])).toEqual({ assets_ids: ["A", "B"], type: "market" });
    ws.emit(BOOK);
    expect(books).toHaveLength(1);
    expect(books[0].book.bids.map((l) => l.price)).toEqual([0.12, 0.01]);
    expect(books[0].tsMs).toBe(1000500);
    ws.emit(PC_HIGH);
    expect(books).toHaveLength(1);
    expect(s.status()).toMatchObject({ msgs: 2, parsed: 1, skipped: 1 });
    ws.emit(PC_LOW);
    expect(books).toHaveLength(2);
    expect(books[1].book.bestBid).toBe(0.11);
    expect(books[1].book.bids.map((l) => l.price)).toEqual([0.11, 0.01]);
    ws.emit(LTP);
    expect(books[2].book.lastTrade).toBe(0.115);
    expect(s.books.get("A")?.lastTrade).toBe(0.115);
    ws.emit("PONG");
    expect(s.status().msgs).toBe(5);
    s.stop();
  });

  it("预筛正则:0.30 及以下(含 0 / 0.3 / 0.300)匹配,0.31 以上不匹配,多资产消息任一命中即解析", () => {
    for (const bb of ["0", "0.01", "0.1", "0.2", "0.29", "0.3", "0.30", "0.300"]) {
      expect(PRICE_CHANGE_PARSE_RE.test(`"best_bid":"${bb}"`), bb).toBe(true);
    }
    for (const bb of ["0.31", "0.4", "0.5", "0.86", "0.999"]) {
      expect(PRICE_CHANGE_PARSE_RE.test(`"best_bid":"${bb}"`), bb).toBe(false);
    }
    expect(PRICE_CHANGE_PARSE_RE.test('{"best_bid":"0.86"},{"best_bid":"0.14"}')).toBe(true);
  });

  it("断线按退避重连并计数;downtimeMsWithin 把 start 之前与断线期间都算作未覆盖", () => {
    const { s } = make();
    vi.setSystemTime(1_000_000);
    s.start();
    const ws1 = FakeWs.all[0];
    vi.setSystemTime(1_000_300);
    ws1.open();
    vi.setSystemTime(1_002_000);
    ws1.close({ code: 1013, reason: "slow consumer" });
    expect(s.status().connected).toBe(false);
    expect(s.status().reconnects).toBe(1);
    expect(s.status().lastClose).toEqual({ code: 1013, reason: "slow consumer" });
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith(expect.stringContaining("code=1013 reason=slow consumer"));
    vi.advanceTimersByTime(100);
    expect(FakeWs.all).toHaveLength(2);
    vi.setSystemTime(1_002_600);
    FakeWs.all[1].open();
    vi.setSystemTime(1_003_000);
    // 未覆盖:[999_000, 1_000_000) 未 start 1000ms + [1_000_000, 1_000_300) 连接中 300ms + [1_002_000, 1_002_600) 断线 600ms
    expect(s.downtimeMsWithin(999_000, 1_003_000)).toBe(1900);
    expect(s.downtimeMsWithin(1_000_300, 1_002_000)).toBe(0);
    s.stop();
  });

  it("每 10 秒发 PING;超过 deadAfterMs 没有任何消息就主动关连接触发重连", () => {
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit("PONG");
    vi.advanceTimersByTime(10_000);
    expect(ws.sent.filter((x) => x === "PING")).toHaveLength(1);
    expect(ws.closed).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(ws.closed).toBe(true);
    expect(s.status().reconnects).toBe(1);
    s.stop();
  });

  it("stop 后不再重连,工厂抛错也会退避重试", () => {
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    s.stop();
    expect(ws.closed).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(FakeWs.all).toHaveLength(1);

    let calls = 0;
    const t = new RecorderSession({
      assets: ["A"], onBook: () => {}, backoffMs: [50],
      factory: (url) => { calls++; if (calls === 1) throw new Error("ENOTFOUND"); return new FakeWs(url); },
    });
    t.start();
    expect(calls).toBe(1);
    vi.advanceTimersByTime(50);
    expect(calls).toBe(2);
    t.stop();
  });

  it("判死即接管:close() 之后 onclose 不来也照样收尾重连,断线回溯到最后一帧", () => {
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit("PONG");
    ws.silentClose = true;
    vi.advanceTimersByTime(20_000);
    expect(s.status().connected).toBe(false);
    expect(s.status().reconnects).toBe(1);
    expect(s.status().lastClose).toEqual({ code: null, reason: "silent" });
    expect(ws.closed).toBe(true);
    vi.advanceTimersByTime(100);
    expect(FakeWs.all).toHaveLength(2);
    FakeWs.all[1].open();
    // 最后一帧 1_000_000,判死 1_020_000,新连接 open 1_020_100:从最后一帧起整段计入未覆盖
    expect(s.downtimeMsWithin(1_000_000, 1_020_100)).toBe(20_100);
    s.stop();
  });

  it("首帧前判死:open 之后一帧都没收到,超过 deadAfterMs 同样判死重连", () => {
    const { s } = make();
    s.start();
    FakeWs.all[0].open();
    vi.advanceTimersByTime(20_000);
    expect(s.status().reconnects).toBe(1);
    s.stop();
  });

  it("被抛弃的旧 socket 迟到的事件不影响新连接", () => {
    const { s } = make();
    s.start();
    const old = FakeWs.all[0];
    old.open();
    // 判死前先留住旧回调的引用:即使回调被摘除后仍有人调用,身份守卫也必须挡住
    const late = { onopen: old.onopen, onmessage: old.onmessage, onerror: old.onerror, onclose: old.onclose };
    old.silentClose = true;
    vi.advanceTimersByTime(20_000);
    vi.advanceTimersByTime(100);
    FakeWs.all[1].open();
    const before = s.status();
    const oldSent = old.sent.length;
    expect([old.onopen, old.onmessage, old.onerror, old.onclose]).toEqual([null, null, null, null]);
    late.onopen?.({});
    late.onmessage?.({ data: BOOK });
    late.onerror?.({ message: "late" });
    late.onclose?.({ code: 1006, reason: "" });
    old.silentClose = false;
    old.close();
    expect(s.status()).toMatchObject({ connected: true, reconnects: 1, msgs: before.msgs, errors: before.errors });
    expect(old.sent).toHaveLength(oldSent);
    s.stop();
  });

  it("消息处理异常不外抛:onBook 抛错只计数、下一帧照常回调;price_changes 里的 null 条目跳过", () => {
    let calls = 0;
    const { s } = make({
      onBook: () => {
        calls++;
        if (calls === 1) throw new Error("db locked");
      },
    });
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    expect(() => ws.emit(BOOK)).not.toThrow();
    expect(s.status().errors).toBe(1);
    ws.emit(BOOK);
    expect(calls).toBe(2);
    const PC_WITH_NULL = JSON.stringify({ event_type: "price_change", market: "0xm", timestamp: "1000900",
      price_changes: [null, { asset_id: "A", price: "0.11", size: "3", side: "BUY", best_bid: "0.11", best_ask: "0.13" }] });
    expect(() => ws.emit(PC_WITH_NULL)).not.toThrow();
    expect(calls).toBe(3);
    expect(s.books.get("A")?.bestBid).toBe(0.11);
    expect(s.status().errors).toBe(1);
    s.stop();
  });

  it("持续的消息处理 / 落库失败:同类告警 60 秒内只记一行(errors 照常逐条累加),满 60 秒再记一行并带出压下的条数", () => {
    expect(WARN_THROTTLE_MS).toBe(60_000);
    const t0 = 1_000_000;
    const { s } = make({
      onBook: () => {
        throw new Error("database is locked");
      },
    });
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    const warns = () =>
      vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] ws message handling failed"));
    ws.emit(BOOK); // t0:首条放行
    vi.setSystemTime(t0 + 30_000);
    ws.emit(BOOK);
    vi.setSystemTime(t0 + 59_999);
    ws.emit(BOOK); // 仍在 60 秒内:压下
    expect(s.status().errors).toBe(3);
    expect(warns()).toEqual(["[updown] ws message handling failed: database is locked"]);
    vi.setSystemTime(t0 + 60_000);
    ws.emit(BOOK); // 满 60 秒:再放行一行,带出压下的 2 条
    expect(s.status().errors).toBe(4);
    expect(warns()).toEqual([
      "[updown] ws message handling failed: database is locked",
      "[updown] ws message handling failed: database is locked (+2 suppressed in the last 60s)",
    ]);
    // 节流按 key 各算各的:另一类告警(非 JSON 帧)不被上面的窗口压住
    ws.emit("not json");
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith("[updown] ws non-JSON frame: not json");
    expect(s.status().errors).toBe(5);
    s.stop();
  });

  it("stop 收尾:connected 立即归 false,旧 socket 再来的消息不计数", () => {
    const { s, books } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit(BOOK);
    ws.silentClose = true; // 真实 WebSocket 的 onclose 是异步的,对端不回应时甚至不来
    s.stop();
    expect(s.status().connected).toBe(false);
    const msgs = s.status().msgs;
    ws.emit(BOOK);
    expect(s.status().msgs).toBe(msgs);
    expect(books).toHaveLength(1);
  });

  it("连接中静默超过判死阈值即临时计入(判死那一拍还没到);健康连接不计", () => {
    const t0 = 1_000_000;
    const { s: silent } = make();
    const { s: healthy } = make();
    silent.start();
    healthy.start();
    const [sw, hw] = FakeWs.all;
    sw.open();
    hw.open();
    sw.emit("PONG");
    hw.emit("PONG");
    // 只拨钟、不推进计时器:两边的 PING / 判死那一拍都不会跑
    vi.setSystemTime(t0 + 5_000);
    hw.emit("PONG");
    vi.setSystemTime(t0 + 10_000);
    hw.emit("PONG");
    vi.setSystemTime(t0 + 12_000);
    expect(healthy.downtimeMsWithin(t0, t0 + 12_000)).toBe(0);
    vi.setSystemTime(t0 + 20_000);
    expect(silent.downtimeMsWithin(t0, t0 + 20_000)).toBe(20_000);
    silent.stop();
    healthy.stop();
  });

  it("stop 回溯:静默超过阈值时断线从最后一帧算起;健康连接只从 stop 那一刻算起", () => {
    const t0 = 1_000_000;
    const { s: silent } = make();
    const { s: healthy } = make();
    silent.start();
    healthy.start();
    const [sw, hw] = FakeWs.all;
    sw.open();
    hw.open();
    sw.emit("PONG");
    hw.emit("PONG");
    vi.setSystemTime(t0 + 7_000);
    hw.emit("PONG"); // 健康连接的最后一帧
    vi.setSystemTime(t0 + 10_000); // 最后一帧之后 3 秒 stop
    healthy.stop();
    expect(healthy.downtimeMsWithin(t0, t0 + 10_000)).toBe(0);
    vi.setSystemTime(t0 + 12_000);
    // 从 stop 那一刻(t0+10_000)算起,不是从最后一帧(t0+7_000)
    expect(healthy.downtimeMsWithin(t0, t0 + 12_000)).toBe(2_000);
    vi.setSystemTime(t0 + 20_000);
    silent.stop();
    expect(silent.downtimeMsWithin(t0, t0 + 20_000)).toBe(20_000);
  });

  it("onclose 回溯:服务端关连接前已静默超过阈值,断线从最后一帧算起", () => {
    const t0 = 1_000_000;
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit("PONG");
    vi.setSystemTime(t0 + 20_000);
    ws.close();
    expect(s.status().reconnects).toBe(1);
    expect(s.downtimeMsWithin(t0, t0 + 20_000)).toBe(20_000);
    s.stop();
  });

  it("阈值内自愈的静默仍入账:超过判死阈值、在判死那一拍之前恢复的静默由晚到的帧补记", () => {
    const t0 = 1_000_000;
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit("PONG");
    vi.setSystemTime(t0 + 18_500); // 只拨钟:判死那一拍没跑,连接仍在
    ws.emit(BOOK);
    expect(s.downtimeMsWithin(t0, t0 + 18_500)).toBe(18_500);
    expect(s.status()).toMatchObject({ connected: true, reconnects: 0 });
    vi.setSystemTime(t0 + 20_000);
    expect(s.downtimeMsWithin(t0 + 18_500, t0 + 20_000)).toBe(0);
    s.stop();
  });

  // 2026-10-14 线上事故:一条连接被服务端以 1013 slow consumer 反复踢掉,每次重连 ≈1 秒缺口。
  // 默认退避改为首次立即重连;「连上不到 5 秒就被踢」才逐级退避,长寿连接偶发断开立即重连。
  describe("默认退避(不传 backoffMs)", () => {
    const makeDefault = (label?: string) =>
      new RecorderSession({ assets: ["A", "B"], onBook: () => {}, factory: (url) => new FakeWs(url), label });
    /** 打开第 i 条连接,存活 livedMs 后被服务端踢掉(1013)。 */
    const kick = (i: number, livedMs: number) => {
      FakeWs.all[i].open();
      vi.advanceTimersByTime(livedMs);
      FakeWs.all[i].close({ code: 1013, reason: "slow consumer" });
    };

    it("常量钉死:[0, 500, 1000, 2000, 4000, 8000],存活满 5 秒才重置", () => {
      expect(DEFAULT_BACKOFF_MS).toEqual([0, 500, 1000, 2000, 4000, 8000]);
      expect(RESET_BACKOFF_AFTER_MS).toBe(5000);
    });

    it("长寿连接(存活 ≥ 5 秒)断开 → 0 ms 立即重连", () => {
      const s = makeDefault();
      s.start();
      kick(0, RESET_BACKOFF_AFTER_MS);
      vi.advanceTimersByTime(0);
      expect(FakeWs.all).toHaveLength(2);
      s.stop();
    });

    it("短命连接(连上 3 秒就被踢)连续被踢 → 0 → 500 → 1000 ms 逐级退避;closed 日志带存活时长与下次重连延迟", () => {
      const s = makeDefault("btc-updown-5m-1800000000");
      s.start();
      kick(0, 3000);
      vi.advanceTimersByTime(0);
      expect(FakeWs.all).toHaveLength(2); // 第一次重连立即
      kick(1, 3000);
      vi.advanceTimersByTime(499);
      expect(FakeWs.all).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(FakeWs.all).toHaveLength(3); // 第二次 500 ms
      kick(2, 3000);
      vi.advanceTimersByTime(999);
      expect(FakeWs.all).toHaveLength(3);
      vi.advanceTimersByTime(1);
      expect(FakeWs.all).toHaveLength(4); // 第三次 1000 ms
      const closed = vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] ws closed"));
      expect(closed).toEqual([
        "[updown] ws closed btc-updown-5m-1800000000 code=1013 reason=slow consumer lived=3000ms, reconnect #1 in 0ms",
        "[updown] ws closed btc-updown-5m-1800000000 code=1013 reason=slow consumer lived=3000ms, reconnect #2 in 500ms",
        "[updown] ws closed btc-updown-5m-1800000000 code=1013 reason=slow consumer lived=3000ms, reconnect #3 in 1000ms",
      ]);
      s.stop();
    });

    it("退避逐级之后,存活满 5 秒的连接断开即重置为立即重连;4999 ms 不算长寿;从没 open 过的连接同样逐级", () => {
      const s = makeDefault();
      s.start();
      kick(0, 3000); // → 0 ms
      vi.advanceTimersByTime(0);
      kick(1, 4999); // 差 1 ms 不算长寿 → 500 ms
      vi.advanceTimersByTime(500);
      expect(FakeWs.all).toHaveLength(3);
      kick(2, 5000); // 长寿:重置 → 0 ms
      vi.advanceTimersByTime(0);
      expect(FakeWs.all).toHaveLength(4);
      kick(3, 1000); // 重置后再被踢:从 500 ms 起
      vi.advanceTimersByTime(499);
      expect(FakeWs.all).toHaveLength(4);
      vi.advanceTimersByTime(1);
      expect(FakeWs.all).toHaveLength(5);
      FakeWs.all[4].close({ code: 1006, reason: "" }); // 握手前就失败:没有存活时长,不重置 → 1000 ms
      vi.advanceTimersByTime(999);
      expect(FakeWs.all).toHaveLength(5);
      vi.advanceTimersByTime(1);
      expect(FakeWs.all).toHaveLength(6);
      s.stop();
    });

    it("判死的连接按最后一帧算存活:收帧 6 秒后静默被判死 → 重置立即重连;一帧都没收到就被判死 → 不重置", () => {
      const s = makeDefault();
      s.start();
      kick(0, 3000); // attempt 已非 0:下一次不重置就是 500 ms
      vi.advanceTimersByTime(0);
      const healthy = FakeWs.all[1];
      healthy.open();
      vi.advanceTimersByTime(6000);
      healthy.emit("PONG"); // 最后一帧:open 后 6 秒
      vi.advanceTimersByTime(30_000); // 静默超过判死阈值,PING 计时器判死(断线起点回溯到最后一帧)
      expect(s.status().lastClose).toEqual({ code: null, reason: "silent" });
      expect(FakeWs.all).toHaveLength(3); // 存活 6 秒(到最后一帧)≥ 5 秒 → 0 ms 已重连
      const mute = FakeWs.all[2];
      mute.open(); // 一帧都不来
      vi.advanceTimersByTime(20_000); // 判死:存活从 open 到最后一帧(= open)为 0
      expect(s.status().reconnects).toBe(3);
      vi.advanceTimersByTime(499);
      expect(FakeWs.all).toHaveLength(3);
      vi.advanceTimersByTime(1);
      expect(FakeWs.all).toHaveLength(4);
      s.stop();
    });
  });

  it("健康连接无余量假断线:每 10 秒 PING、PONG 往返 300–400ms,不计任何断线", () => {
    const t0 = 1_000_000;
    const { s } = make();
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    ws.emit("PONG"); // t0
    vi.advanceTimersByTime(10_000); // t0+10_000 发 PING
    vi.advanceTimersByTime(300);
    ws.emit("PONG"); // t0+10_300
    vi.advanceTimersByTime(9_700); // t0+20_000 发 PING
    vi.advanceTimersByTime(400);
    ws.emit("PONG"); // t0+20_400:与上一帧相隔 10_100ms
    expect(ws.sent.filter((x) => x === "PING")).toHaveLength(2);
    expect(s.downtimeMsWithin(t0, t0 + 20_400)).toBe(0);
    expect(s.status().reconnects).toBe(0);
    s.stop();
  });
});

describe("RecorderSession · 盘口编号 epoch + seq(Y3)", () => {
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

  const pc = (asset: string, epoch: string | null, seq: number | null, bestBid = "0.11", price = "0.11") =>
    JSON.stringify({
      event_type: "price_change",
      market: "0xm",
      timestamp: "1000600",
      price_changes: [
        {
          asset_id: asset,
          price,
          size: "3",
          side: "BUY",
          best_bid: bestBid,
          best_ask: "0.13",
          ...(epoch != null ? { epoch } : {}),
          ...(seq != null ? { seq } : {}),
        },
      ],
    });
  const book = (asset: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      event_type: "book",
      asset_id: asset,
      market: "0xm",
      timestamp: "1000500",
      bids: [{ price: "0.10", size: "10" }],
      asks: [{ price: "0.13", size: "2" }],
      ...extra,
    });
  const make = () => {
    const books: { id: string; book: AssetBook }[] = [];
    const s = new RecorderSession({
      assets: ["A", "B"],
      onBook: (id, b) => books.push({ id, book: b }),
      factory: (url) => new FakeWs(url),
      backoffMs: [100, 200],
    });
    s.start();
    const ws = FakeWs.all[0];
    ws.open();
    return { s, ws, books };
  };
  const resubs = (ws: FakeWs) => ws.sent.filter((m) => m.includes('"operation"')).map((m) => JSON.parse(m) as { assets_ids: string[]; operation: string });

  it("正常:首份 book 不带编号,之后同代逐条 +1 全部应用;不重订阅,计数全 0", () => {
    const { s, ws, books } = make();
    ws.emit(book("A"));
    ws.emit(pc("A", "e1", 41));
    ws.emit(pc("A", "e1", 42, "0.12", "0.12"));
    ws.emit(pc("A", "e1", 43));
    ws.emit(book("A", { epoch: "e1", seq: 43 })); // 实时 book:包含到 43
    ws.emit(pc("A", "e1", 44));
    expect(books.map((b) => b.id)).toEqual(["A", "A", "A", "A", "A", "A"]);
    expect(resubs(ws)).toEqual([]);
    expect(s.status().seq).toMatchObject({ gaps: 0, stale: 0 });
    expect(s.status().resyncs).toBe(0);
  });

  it("跳号:41 之后来 43 → 计一次漏更新、丢本地盘口、先退订再订阅;等全量期间的变化忽略;新 book 到了再从它接着跟", () => {
    const { s, ws, books } = make();
    ws.emit(pc("A", "e1", 41));
    expect(s.books.has("A")).toBe(true);
    vi.setSystemTime(1_000_100);
    ws.emit(pc("A", "e1", 43));
    expect(s.books.has("A")).toBe(false);
    expect(resubs(ws)).toEqual([
      { assets_ids: ["A"], operation: "unsubscribe" },
      { assets_ids: ["A"], operation: "subscribe" },
    ]);
    const n = books.length;
    ws.emit(pc("A", "e1", 44)); // 等全量中:忽略
    ws.emit(pc("B", "e1", 7)); // 别的资产照常
    expect(books.slice(n).map((b) => b.id)).toEqual(["B"]);
    vi.setSystemTime(1_000_350);
    ws.emit(book("A")); // 重订阅回来的全量(不带编号)
    ws.emit(pc("A", "e1", 50)); // 从这里重新起算
    ws.emit(pc("A", "e1", 51));
    expect(books.slice(n).map((b) => b.id)).toEqual(["B", "A", "A", "A"]);
    expect(s.status().seq).toMatchObject({ gaps: 1, gapSkip: 1, gapEpoch: 0, gapMissing: 0, resyncMs: 250, lastGapMs: 1_000_100 });
    expect(s.status().resyncs).toBe(1);
    expect(vi.mocked(console.warn).mock.calls.map(([m]) => String(m)).filter((m) => m.includes("seq gap"))).toHaveLength(1);
  });

  it("换代:epoch 变了而没先收到全量 → 漏更新(epoch 类);不带编号的变化在跟过编号之后同样算漏(missing 类)", () => {
    const { s, ws } = make();
    ws.emit(pc("A", "e1", 41));
    ws.emit(pc("A", "e2", 1));
    ws.emit(book("A"));
    ws.emit(pc("B", "e1", 5));
    ws.emit(pc("B", null, null));
    expect(s.status().seq).toMatchObject({ gaps: 2, gapEpoch: 1, gapMissing: 1, gapSkip: 0 });
    expect(resubs(ws).map((r) => `${r.operation}:${r.assets_ids.join(",")}`)).toEqual([
      "unsubscribe:A",
      "subscribe:A",
      "unsubscribe:B",
      "subscribe:B",
    ]);
  });

  it("过期:同代编号 ≤ 已应用的变化丢掉不应用;落后的实时 book 同样丢掉", () => {
    const { s, ws, books } = make();
    ws.emit(pc("A", "e1", 41));
    ws.emit(pc("A", "e1", 41));
    ws.emit(pc("A", "e1", 40));
    ws.emit(book("A", { epoch: "e1", seq: 39 }));
    expect(books).toHaveLength(1);
    expect(s.status().seq).toMatchObject({ gaps: 0, stale: 3 });
  });

  it("预筛跳过的帧(买一 > 0.30)不解析也跟编号:跳过帧里的跳号同样触发重订阅", () => {
    const { s, ws, books } = make();
    ws.emit(pc("A", "e1", 41, "0.5", "0.5"));
    ws.emit(pc("A", "e1", 42, "0.5", "0.5"));
    ws.emit(pc("A", "e1", 45, "0.5", "0.5"));
    expect(books).toHaveLength(0);
    expect(s.status().skipped).toBe(3);
    expect(s.status().seq).toMatchObject({ gaps: 1, gapSkip: 1 });
    expect(resubs(ws)).toHaveLength(2);
  });

  it("等全量超过 RESYNC_RETRY_MS 还没到:ping 节拍重发一次;断线重连整体重来,之前的编号作废", () => {
    const { s, ws } = make();
    ws.emit(pc("A", "e1", 41));
    ws.emit(pc("A", "e1", 43));
    expect(resubs(ws)).toHaveLength(2);
    // 期间保持有消息,免得判死
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(1000);
      ws.emit(pc("B", "e1", 10 + i));
    }
    vi.advanceTimersByTime(4000);
    ws.emit(pc("B", "e1", 16));
    vi.advanceTimersByTime(1000);
    expect(resubs(ws)).toHaveLength(4);
    expect(s.status().resyncs).toBe(2);
    ws.close({ code: 1006 });
    vi.advanceTimersByTime(100);
    const ws2 = FakeWs.all[1];
    ws2.open();
    ws2.emit(pc("A", "e9", 1)); // 新连接:不算换代
    expect(s.status().seq.gaps).toBe(1);
    expect(resubs(ws2)).toEqual([]);
  });
});

describe("scanChangeSeqs", () => {
  it("逐项取 asset_id / epoch / seq,键序不定;没有编号的项给 null", async () => {
    const { scanChangeSeqs } = await import("./bookState");
    const s =
      '{"market":"0xm","price_changes":[{"seq":7,"asset_id":"A","price":"0.5","epoch":"u-1"},{"asset_id":"B","price":"0.5","epoch":"u-1","seq":8},{"asset_id":"C","price":"0.4"}],"event_type":"price_change"}';
    expect(scanChangeSeqs(s)).toEqual([
      { asset: "A", epoch: "u-1", seq: 7 },
      { asset: "B", epoch: "u-1", seq: 8 },
      { asset: "C", epoch: null, seq: null },
    ]);
    expect(scanChangeSeqs('{"event_type":"book"}')).toEqual([]);
  });
});
