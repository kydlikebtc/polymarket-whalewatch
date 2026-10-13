import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetBook } from "./bookState";
import { PRICE_CHANGE_PARSE_RE, RecorderSession, type WsLike } from "./recorder";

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
    // 断线 / 判死 / 工厂抛错都会 warn:静音,需要时用 vi.mocked(console.warn) 断言
    vi.spyOn(console, "warn").mockImplementation(() => {});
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
});
