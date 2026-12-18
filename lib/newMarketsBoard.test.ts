import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { recordNewMarket, STATUS_KEY, type NewMarketMsg } from "./newMarkets";
import { fillPath, parseHours, readNewMarkets } from "./newMarketsBoard";

const CID = "0x" + "a".repeat(64);
const CID2 = "0x" + "b".repeat(64);
const NOW = 2_000_000;

const msg = (cid: string, over: Partial<NewMarketMsg> = {}): NewMarketMsg => ({
  conditionId: cid,
  marketId: "1",
  question: `Q ${cid.slice(2, 4)}`,
  slug: `q-${cid.slice(2, 4)}`,
  eventSlug: `e-${cid.slice(2, 4)}`,
  eventTitle: "E",
  outcomes: ["Yes", "No"],
  assets: ["1", "2"],
  tags: [],
  tsMs: null,
  ...over,
});

function alert(
  db: DB,
  type: string,
  cid: string,
  ts: number,
  wallet: string,
  size: number,
  price: number,
) {
  db.prepare(
    "INSERT INTO alerts(type, dedup_key, payload, created_at) VALUES(?, ?, ?, ?)",
  ).run(
    type,
    `${cid}:${ts}:${wallet}`,
    JSON.stringify({
      conditionId: cid,
      proxyWallet: wallet,
      size,
      price,
      side: "BUY",
      outcome: "Yes",
    }),
    ts,
  );
}

describe("fillPath", () => {
  it("往后补齐到 upto；没有点是 null", () => {
    expect(fillPath([], 60)).toBeNull();
    const p = fillPath(
      [
        [2, 4000],
        [5, 4500],
      ],
      7,
    )!;
    expect(p.slice(0, 9)).toEqual([
      null,
      null,
      0.4,
      0.4,
      0.4,
      0.45,
      0.45,
      0.45,
      null,
    ]);
    expect(p.length).toBe(61);
  });
});

describe("readNewMarkets", () => {
  let db: DB;
  beforeEach(() => {
    db = openDb(":memory:");
  });
  afterEach(() => db.close());

  it("窗口内的新盘，新的在前；首批大单、聪明钱、新钱包；上线 24 小时后的大单不算", () => {
    recordNewMarket(db, msg(CID), NOW - 3 * 3600);
    recordNewMarket(db, msg(CID2), NOW - 600);
    recordNewMarket(db, msg("0x" + "c".repeat(64)), NOW - 30 * 3600);
    alert(db, "large", CID, NOW - 3 * 3600 + 120, "0xAAA", 20_000, 0.5);
    alert(db, "smart", CID, NOW - 3 * 3600 + 300, "0xbbb", 10_000, 0.6);
    alert(db, "large", CID, NOW - 3 * 3600 - 10, "0xccc", 99_000, 0.5); // 上线前
    alert(db, "consensus", CID, NOW - 3600, "0xddd", 99_000, 0.5); // 不是大单
    db.prepare(
      "INSERT INTO wallet_age(wallet, first_ts, fetched_at) VALUES('0xaaa', ?, 0)",
    ).run(NOW - 4 * 86_400);
    db.prepare(
      "INSERT INTO wallet_stats(wallet, markets_traded) VALUES('0xbbb', 40)",
    ).run();
    const b = readNewMarkets(db, NOW);
    expect(b.total).toBe(2);
    expect(b.withBig).toBe(1);
    expect(b.rows.map((r) => r.conditionId)).toEqual([CID2, CID]);
    const r = b.rows[1];
    expect(r).toMatchObject({
      bigCount: 2,
      bigUsd: 16_000,
      smartCount: 1,
      freshWallets: 1,
      wallets: 2,
      path: null,
      pathSource: null,
      pathOpen: false,
    });
    expect(r.firstTrades.map((t) => [t.wallet, t.fresh, t.smart])).toEqual([
      ["0xaaa", true, false],
      ["0xbbb", false, true],
    ]);
    expect(
      readNewMarkets(db, NOW, { bigOnly: true }).rows.map((x) => x.conditionId),
    ).toEqual([CID]);
    expect(readNewMarkets(db, NOW, { hours: 6 }).total).toBe(2);
    expect(readNewMarkets(db, NOW, { hours: 6 }).feed).toBeNull();
  });

  it("价格路径：WebSocket 记的优先，没有就用行情快照的 5 分钟线", () => {
    recordNewMarket(db, msg(CID), NOW - 1200);
    db.prepare(
      "UPDATE new_markets SET path = '[[0,4000],[3,4200]]' WHERE condition_id = ?",
    ).run(CID);
    recordNewMarket(db, msg(CID2), NOW - 7200);
    db.prepare(
      "UPDATE new_markets SET path_done = 1 WHERE condition_id = ?",
    ).run(CID2);
    db.prepare(
      "INSERT INTO series_market(id, condition_id, first_seen, updated_at) VALUES(7, ?, 0, 0)",
    ).run(CID2);
    db.prepare(
      "INSERT INTO series_market_5m(ts, market_id, price) VALUES(?, 7, 3000)",
    ).run(NOW - 7200 + 300);
    db.prepare(
      "INSERT INTO series_market_5m(ts, market_id, price) VALUES(?, 7, 3500)",
    ).run(NOW - 7200 + 900);
    db.prepare(
      "INSERT INTO series_market_5m(ts, market_id, price) VALUES(?, 7, 9000)",
    ).run(NOW - 7200 + 4000);
    const [a, b] = readNewMarkets(db, NOW).rows;
    expect(a.pathSource).toBe("ws");
    expect(a.pathOpen).toBe(true);
    expect(a.path!.slice(0, 21)).toEqual([
      0.4,
      0.4,
      0.4,
      ...Array(18).fill(0.42),
    ]);
    expect(a.path![21]).toBeNull();
    expect(b.pathSource).toBe("snapshot");
    expect(b.path![5]).toBe(0.3);
    expect(b.path![15]).toBe(0.35);
    expect(b.path![60]).toBe(0.35);
  });

  it("连接状态：5 分钟没更新算旧", () => {
    db.prepare("INSERT INTO config(key, value) VALUES(?, ?)").run(
      STATUS_KEY,
      JSON.stringify({
        at: NOW - 400,
        connected: true,
        startedAtMs: 1_000_000,
        shortSkipped: 12,
      }),
    );
    expect(readNewMarkets(db, NOW).feed).toEqual({
      connected: true,
      stale: true,
      at: NOW - 400,
      startedAt: 1000,
      shortSkipped: 12,
    });
  });

  it("parseHours", () => {
    expect(parseHours("6")).toBe(6);
    expect(parseHours("x")).toBe(24);
    expect(parseHours(null)).toBe(24);
  });
});
