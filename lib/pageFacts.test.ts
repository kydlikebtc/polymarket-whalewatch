import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  marketFills,
  marketQuote,
  readEventFacts,
  walletFills,
} from "./pageFacts";

const NOW = 1_798_000_000;
const DAY = 86_400;
const CID = "0x" + "cd".repeat(32);
const CID2 = "0x" + "ef".repeat(32);
const W1 = "0x" + "ab".repeat(20);
const W2 = "0x" + "12".repeat(20);

let db: DB;
let seq = 0;
beforeEach(() => {
  db = openDb(":memory:");
  seq = 0;
});

function alert(p: Record<string, unknown> = {}, type = "large", ago = 100) {
  const ts = NOW - ago;
  db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?,?,?,?)",
  ).run(
    type,
    `k${seq++}`,
    JSON.stringify({
      proxyWallet: W1,
      conditionId: CID,
      title: "Will it?",
      outcome: "Yes",
      side: "BUY",
      size: 1000,
      price: 0.5,
      timestamp: ts,
      ...p,
    }),
    ts,
  );
}

describe("marketFills / walletFills", () => {
  it("合计金额、钱包数、买得最多的一边;新的在前", () => {
    alert({}, "large", 300);
    alert({ proxyWallet: W2, outcome: "No", size: 8000 }, "smart", 200);
    alert({ side: "SELL", size: 90_000 }, "large", 100);
    const f = marketFills(db, [CID], NOW);
    expect(f).toMatchObject({ n: 3, usd: 49_500, wallets: 2, capped: false });
    // 卖出不算进「买得最多」。
    expect(f.topBuy).toEqual({ outcome: "No", title: "Will it?", usd: 4000 });
    expect(f.recent.map((r) => r.side)).toEqual(["SELL", "BUY", "BUY"]);
    expect(f.recent[0]).not.toHaveProperty("key");
  });

  it("同一笔成交报了两种提醒,只算一次", () => {
    alert({}, "large");
    alert({}, "smart");
    expect(marketFills(db, [CID], NOW).n).toBe(1);
  });

  it("窗口外的、共识提醒、坏 payload 不算;地址大小写不分", () => {
    alert({}, "large", 31 * DAY);
    alert({}, "consensus");
    alert({ size: "many" });
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large','bad','{',?)",
    ).run(NOW);
    expect(walletFills(db, W1, NOW)).toMatchObject({ n: 0, topBuy: null });
    alert({ proxyWallet: W1.toUpperCase().replace("0X", "0x") });
    expect(walletFills(db, W1, NOW).n).toBe(1);
    expect(walletFills(db, W2, NOW).n).toBe(0);
  });

  it("一个市场都没有就是空的,不查库", () => {
    expect(marketFills(db, [], NOW)).toMatchObject({ n: 0, usd: 0 });
  });
});

describe("readEventFacts", () => {
  const put = (cid: string, o: Record<string, unknown> = {}) => {
    const row = {
      condition_id: cid,
      rank: 1,
      seen_at: NOW,
      title: `m-${cid.slice(2, 4)}`,
      event_slug: "ev",
      event_title: "The event",
      price: 0.2,
      event_vol24: 5000,
      event_oi: null,
      ...o,
    };
    const cols = Object.keys(row);
    db.prepare(
      `INSERT INTO market_latest (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
    ).run(...Object.values(row));
  };

  it("快照里没有这个事件是 null", () => {
    expect(readEventFacts(db, "ev", NOW)).toBeNull();
  });

  it("市场按价格从高到低,没价的在最后;成交算上每个市场的", () => {
    put(CID, { price: null });
    put(CID2, { price: 0.7 });
    put("0x01", { price: 0.1 });
    alert();
    alert({ conditionId: CID2 });
    const f = readEventFacts(db, "ev", NOW)!;
    expect(f).toMatchObject({
      title: "The event",
      vol24: 5000,
      oi: null,
      listed: 3,
    });
    expect(f.markets.map((m) => m.price)).toEqual([0.7, 0.1, null]);
    expect(f.markets[0]).not.toHaveProperty("eventVol24");
    expect(f.fills.n).toBe(2);
    expect(marketQuote(db, CID2.toUpperCase().replace("0X", "0x"))?.title).toBe(
      "m-ef",
    );
  });
});
