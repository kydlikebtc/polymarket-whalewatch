import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";
import {
  DEFAULT_FEED_MIN_USD,
  FEED_KINDS,
  FEED_LIMIT,
  FEED_WINDOW_SEC,
  readWhaleFeed,
} from "./whaleFeed";

const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

let alertSeq = 0;
function alert(
  db: DB,
  type: string,
  createdAt: number,
  payload: unknown,
  dedupKey: string | null = `k-${++alertSeq}`,
): void {
  db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
  ).run(
    type,
    dedupKey,
    typeof payload === "string" ? payload : JSON.stringify(payload),
    createdAt,
  );
}

/** 一笔成交告警的 payload(引擎存的就是上游那一行成交,外加当时的门槛)。 */
const fill = (n: number, size: number, price: number, over = {}) => ({
  proxyWallet: wallet(n).toUpperCase().replace("0X", "0x"),
  side: "BUY",
  asset: "1",
  conditionId: cid(n).toUpperCase().replace("0X", "0x"),
  size,
  price,
  timestamp: NOW - 60,
  title: `Market ${n}?`,
  slug: `m-${n}`,
  eventSlug: `event-${n}`,
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0xhash${n}`,
  params: { minUsd: 10_000 },
  ...over,
});

const group = (n: number, totalNetUsd: number, walletCount: number) => ({
  conditionId: cid(n),
  outcome: "No",
  title: `Market ${n}?`,
  eventSlug: `event-${n}`,
  totalNetUsd,
  avgBuyPrice: 0.41,
  walletCount,
  wallets: [],
});

function move(
  db: DB,
  ts: number,
  n: number,
  kind: string,
  usd: number,
  over: {
    confirmedAt?: number | null;
    sizes?: [before: number, after: number];
    costs?: [before: number, after: number];
  } = {},
): void {
  const [sb, sa] = over.sizes ?? [100, 300];
  const [cb, ca] = over.costs ?? [50, 170];
  db.prepare(
    `INSERT INTO smart_position_moves
       (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
        cost_before, cost_after, price, usd, outcome, title, event_slug, name, confirmed_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 0.5, ?, 'No', ?, ?, ?, ?)`,
  ).run(
    ts,
    ts - 3600,
    wallet(n),
    cid(n),
    kind,
    sb,
    sa,
    cb,
    ca,
    usd,
    `Market ${n}?`,
    `event-${n}`,
    `trader-${n}`,
    over.confirmedAt ?? null,
  );
}

function combo(db: DB, n: number, ts: number, usd: number): void {
  db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name, seen_at)
     VALUES (?, ?, ?, ?, ?, 'SELL', 1000, 0.25, ?, ?, ?, NULL, ?)`,
  ).run(
    `combo-${n}`,
    `0xtx${n}`,
    wallet(n),
    `c-${n}`,
    `p-${n}`,
    usd,
    ts,
    `Leg A ${n} + Leg B ${n}`,
    ts,
  );
}

function accum(
  db: DB,
  n: number,
  createdAt: number,
  exposureUsd: number,
  tierUsd: number,
): void {
  db.prepare(
    `INSERT INTO accum_alerts
       (wallet, condition_id, outcome_index, outcome, title, event_slug, tier_usd, exposure_usd,
        buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, first_ts, last_ts, window_sec,
        floor_usd, rule_version, created_at)
     VALUES (?, ?, 0, 'Yes', ?, ?, ?, ?, ?, 0, 12, 4000, 0.37, ?, ?, 86400, 2000, 1, ?)`,
  ).run(
    wallet(n),
    cid(n),
    `Market ${n}?`,
    `event-${n}`,
    tierUsd,
    exposureUsd,
    exposureUsd,
    createdAt - 7200,
    createdAt,
    createdAt,
  );
}

function win(
  db: DB,
  n: number,
  firstSeenAt: number,
  pnlUsd: number,
  conditionId: string | null = cid(n),
): void {
  db.prepare(
    `INSERT INTO big_win_sightings
       (win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd, cost_usd, payout_usd,
        resolved_at, first_seen_at, board, rank)
     VALUES (?, ?, 'market', ?, ?, ?, ?, ?, 1000, ?, ?, ?, 'day', 1)`,
  ).run(
    `win-${n}`,
    wallet(n),
    conditionId,
    `event-${n}`,
    `Market ${n}?`,
    `winner-${n}`,
    pnlUsd,
    pnlUsd + 1000,
    firstSeenAt - 7 * 86_400,
    firstSeenAt,
  );
}

const keys = (db: DB, opts = {}): string[] =>
  readWhaleFeed(db, NOW, opts).items.map((i) => i.key);

describe("readWhaleFeed", () => {
  it("新库:一条都没有", () => {
    expect(readWhaleFeed(openDb(":memory:"), NOW)).toEqual({
      nowSec: NOW,
      kind: "all",
      minUsd: DEFAULT_FEED_MIN_USD,
      since: NOW - FEED_WINDOW_SEC,
      items: [],
      more: false,
      movesAt: null,
      movesStale: false,
    });
  });

  it("大单:告警表里的成交,金额是股数 × 价格,地址一律小写", () => {
    const db = openDb(":memory:");
    alert(db, "large", NOW - 100, fill(1, 40_000, 0.5), "t-1");
    alert(
      db,
      "smart",
      NOW - 200,
      fill(2, 30_000, 0.9, { side: "SELL" }),
      "t-2",
    );
    const feed = readWhaleFeed(db, NOW);
    expect(feed.items).toEqual([
      {
        key: "trade:t-1",
        kind: "trade",
        ts: NOW - 100,
        usd: 20_000,
        wallet: wallet(1),
        name: null,
        status: "none",
        title: "Market 1?",
        outcome: "Yes",
        conditionId: cid(1),
        eventSlug: "event-1",
        side: "BUY",
        price: 0.5,
        smart: false,
        move: null,
        wallets: null,
        cohort: false,
        tierUsd: null,
      },
      expect.objectContaining({
        key: "trade:t-2",
        usd: 27_000,
        side: "SELL",
        smart: true,
      }),
    ]);
  });

  it("大单:不到金额档的、窗口之前的、读不出来的行都不要", () => {
    const db = openDb(":memory:");
    alert(db, "large", NOW - 10, fill(1, 19_999, 0.5), "small"); // $9,999.5
    alert(db, "large", NOW - 20, fill(2, 20_000, 0.5), "edge"); // 正好 $10,000
    alert(db, "large", NOW - FEED_WINDOW_SEC - 1, fill(3, 90_000, 0.5), "old");
    alert(db, "large", NOW - FEED_WINDOW_SEC, fill(4, 90_000, 0.5), "first");
    alert(db, "large", NOW - 30, "not json", "bad");
    alert(db, "large", NOW - 40, { ...fill(5, 1, 1), size: null }, "nosize");
    alert(db, "large", NOW - 50, "[1, 2]", "array");
    alert(db, "discovery", NOW - 60, fill(6, 90_000, 0.5), "other-type");
    expect(keys(db)).toEqual(["trade:edge", "trade:first"]);
    expect(keys(db, { minUsd: 1_000 })).toEqual([
      "trade:small",
      "trade:edge",
      "trade:first",
    ]);
  });

  it("大单:没有事件 slug 用市场 slug;价格不在 0–1 之间当不知道;没有去重键用行号", () => {
    const db = openDb(":memory:");
    alert(
      db,
      "large",
      NOW - 10,
      fill(1, 10_000, 1.5, { eventSlug: "", side: "HOLD", outcome: " " }),
      null,
    );
    const [item] = readWhaleFeed(db, NOW).items;
    expect(item).toMatchObject({
      usd: 15_000,
      eventSlug: "m-1",
      price: null,
      side: null,
      outcome: null,
    });
    expect(item.key).toMatch(/^trade:\d+$/);
  });

  it("共识:同一个市场同一边只留最新的一行;同批新钱包另算", () => {
    const db = openDb(":memory:");
    const k = (type: string, n: number, count: number) =>
      `${type}:${cid(n)}:No:${count}`;
    alert(
      db,
      "consensus",
      NOW - 3000,
      group(1, 30_000, 3),
      k("consensus", 1, 3),
    );
    alert(
      db,
      "consensus",
      NOW - 1000,
      group(1, 55_000, 5),
      k("consensus", 1, 5),
    );
    alert(db, "cohort", NOW - 2000, group(1, 20_000, 4), k("cohort", 1, 4));
    alert(db, "consensus", NOW - 500, group(2, 9_000, 3), k("consensus", 2, 3)); // 不到 $10,000
    // 最新的一行不到金额档:更早、更大的那一行也不拿出来(它已经不是现在的样子)。
    alert(
      db,
      "consensus",
      NOW - 4000,
      group(3, 80_000, 6),
      k("consensus", 3, 6),
    );
    alert(db, "consensus", NOW - 400, group(3, 5_000, 7), k("consensus", 3, 7));
    const feed = readWhaleFeed(db, NOW);
    expect(feed.items).toEqual([
      {
        key: `group:${k("consensus", 1, 5)}`,
        kind: "consensus",
        ts: NOW - 1000,
        usd: 55_000,
        wallet: null,
        name: null,
        status: null,
        title: "Market 1?",
        outcome: "No",
        conditionId: cid(1),
        eventSlug: "event-1",
        side: null,
        price: 0.41,
        smart: false,
        move: null,
        wallets: 5,
        cohort: false,
        tierUsd: null,
      },
      expect.objectContaining({
        key: `group:${k("cohort", 1, 4)}`,
        kind: "consensus",
        cohort: true,
        wallets: 4,
        usd: 20_000,
      }),
    ]);
  });

  it("持仓变动:清仓要确认过才列;新开和加仓带加进来那部分的均价", () => {
    const db = openDb(":memory:");
    move(db, NOW - 600, 1, "open", 12_000, {
      sizes: [0, 20_000],
      costs: [0, 12_000],
    });
    move(db, NOW - 600, 2, "exit", 50_000); // 还没确认:可能被撤回
    move(db, NOW - 4200, 3, "exit", 40_000, { confirmedAt: NOW - 600 });
    move(db, NOW - 4200, 4, "reduce", 15_000);
    move(db, NOW - 4200, 5, "add", 9_999); // 不到金额档
    move(db, NOW - 4200, 6, "merge", 99_000); // 不认识的种类
    const feed = readWhaleFeed(db, NOW, { kind: "move" });
    expect(feed.items).toEqual([
      {
        key: `move:${NOW - 600}:${wallet(1)}:${cid(1)}:1`,
        kind: "move",
        ts: NOW - 600,
        usd: 12_000,
        wallet: wallet(1),
        name: "trader-1",
        status: "none",
        title: "Market 1?",
        outcome: "No",
        conditionId: cid(1),
        eventSlug: "event-1",
        side: null,
        price: 0.6,
        smart: false,
        move: "open",
        wallets: null,
        cohort: false,
        tierUsd: null,
      },
      expect.objectContaining({ move: "exit", usd: 40_000, price: null }),
      expect.objectContaining({ move: "reduce", usd: 15_000, price: null }),
    ]);
  });

  it("组合单、拆单累计、大赢家:各自的时刻和金额", () => {
    const db = openDb(":memory:");
    combo(db, 1, NOW - 100, 25_000);
    accum(db, 2, NOW - 200, 52_300, 50_000);
    win(db, 3, NOW - 300, 180_000);
    win(db, 4, NOW - 400, 90_000, null); // 事件级的赢:没有市场 id
    combo(db, 5, NOW - 500, 9_000); // 不到金额档
    accum(db, 6, NOW - FEED_WINDOW_SEC - 5, 300_000, 250_000); // 窗口之前
    win(db, 7, NOW - 600, 9_999);
    expect(readWhaleFeed(db, NOW).items).toEqual([
      expect.objectContaining({
        key: "combo:combo-1",
        kind: "combo",
        ts: NOW - 100,
        usd: 25_000,
        wallet: wallet(1),
        title: "Leg A 1 + Leg B 1",
        side: "SELL",
        price: 0.25,
        conditionId: null,
        eventSlug: null,
      }),
      expect.objectContaining({
        kind: "accum",
        ts: NOW - 200,
        usd: 52_300,
        wallet: wallet(2),
        tierUsd: 50_000,
        price: 0.37,
        outcome: "Yes",
        conditionId: cid(2),
        eventSlug: "event-2",
      }),
      expect.objectContaining({
        key: "win:win-3",
        kind: "win",
        ts: NOW - 300,
        usd: 180_000,
        wallet: wallet(3),
        name: "winner-3",
        conditionId: cid(3),
      }),
      expect.objectContaining({
        key: "win:win-4",
        conditionId: null,
        eventSlug: "event-4",
      }),
    ]);
  });

  it("六样并成一条流:新的在前,同一刻金额大的在前;种类筛选只留那一样", () => {
    const db = openDb(":memory:");
    alert(db, "large", NOW - 500, fill(1, 40_000, 0.5), "t-1");
    alert(db, "consensus", NOW - 100, group(2, 30_000, 3), `consensus:x:No:3`);
    move(db, NOW - 300, 3, "add", 11_000);
    combo(db, 4, NOW - 300, 60_000);
    accum(db, 5, NOW - 200, 26_000, 25_000);
    win(db, 6, NOW - 400, 70_000);
    expect(readWhaleFeed(db, NOW).items.map((i) => i.kind)).toEqual([
      "consensus",
      "accum",
      "combo",
      "move",
      "win",
      "trade",
    ]);
    for (const kind of FEED_KINDS) {
      const feed = readWhaleFeed(db, NOW, { kind });
      expect(feed.kind).toBe(kind);
      expect(feed.items.map((i) => i.kind)).toEqual([kind]);
    }
    expect(keys(db, { minUsd: 50_000 })).toEqual([
      "combo:combo-4",
      "win:win-6",
    ]);
  });

  it("最多 FEED_LIMIT 条;后面还有就说还有", () => {
    const db = openDb(":memory:");
    for (let n = 1; n <= FEED_LIMIT; n++) {
      alert(db, "large", NOW - n * 10, fill(n, 40_000, 0.5), `t-${n}`);
    }
    let feed = readWhaleFeed(db, NOW);
    expect(feed.items).toHaveLength(FEED_LIMIT);
    expect(feed.more).toBe(false);

    combo(db, 900, NOW - 5, 30_000);
    feed = readWhaleFeed(db, NOW);
    expect(feed.items).toHaveLength(FEED_LIMIT);
    expect(feed.more).toBe(true);
    expect(feed.items[0].key).toBe("combo:combo-900");
    expect(feed.items.at(-1)?.key).toBe(`trade:t-${FEED_LIMIT - 1}`);

    feed = readWhaleFeed(db, NOW, { limit: 3 });
    expect(feed.items.map((i) => i.key)).toEqual([
      "combo:combo-900",
      "trade:t-1",
      "trade:t-2",
    ]);
    expect(feed.more).toBe(true);
  });

  it("钱包在本站是什么:白名单、池内、候选、都不是", () => {
    const db = openDb(":memory:");
    const pool = db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist, updated_at) VALUES (?, 80, ?, ?)",
    );
    pool.run(wallet(1), 1, NOW);
    pool.run(wallet(2).toUpperCase().replace("0X", "0x"), 0, NOW);
    db.prepare(
      `INSERT INTO wallet_candidates (address, channel, condition_id, evidence_ts, created_at)
       VALUES (?, 'early', ?, ?, ?)`,
    ).run(wallet(3), cid(3), NOW - 86_400, NOW);
    for (let n = 1; n <= 4; n++) {
      alert(db, "large", NOW - n * 10, fill(n, 40_000, 0.5), `t-${n}`);
    }
    alert(db, "consensus", NOW - 100, group(5, 30_000, 3), "consensus:y:No:3");
    expect(readWhaleFeed(db, NOW).items.map((i) => i.status)).toEqual([
      "whitelist",
      "pool",
      "candidate",
      "none",
      null,
    ]);
  });

  it("持仓变动比到了哪一刻;快照太旧要说", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, 1, ?)",
    ).run(wallet(1), NOW - HOLDINGS_STALE_SEC, NOW);
    expect(readWhaleFeed(db, NOW)).toMatchObject({
      movesAt: NOW - HOLDINGS_STALE_SEC,
      movesStale: false,
    });
    expect(readWhaleFeed(db, NOW + 1)).toMatchObject({ movesStale: true });
  });
});
