import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import { loadProbeCard, PROBE_RULES } from "./probes";
import { OrderRereads, type RereadQuery, type RereadTrades } from "./reread";

// 试单雷达（拆单聚合 S33，P31）的验收：
//   1. 案例 E 的形状（价格改到 95¢ 以下）：$290 和 $336 两笔吃单在大单首笔前 39 秒和 13 秒，记两笔试单；
//   2. 30 天内碰过的市场不记；高于 $2,000 的不算试单；
//   3. 补读的配额和超时不变，补读原有的读数逐字节不变。
// 上游是假的：按查询的时间窗给成交。都是假地址、假交易哈希。

const W = "0xfa4e000000000000000000000000000000000e01";
const M = `0x${"e".repeat(60)}0001`;
const TOKEN = "tokE";
const F = 1_800_000_000; // 大单首笔
const RULES = { floorUsd: 1_000, minPrice: 0.05, maxPrice: 0.95, gapSec: 120 };

let tx = 0;
const trade = (ts: number, usd: number, price = 0.9): Trade => ({
  proxyWallet: W,
  side: "BUY",
  asset: TOKEN,
  conditionId: M,
  size: usd / price,
  price,
  timestamp: ts,
  title: "Will E happen?",
  slug: "will-e",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0xfeed${String(++tx).padStart(60, "0")}`,
});

// 吃单：试单两笔（−39 s、−13 s），窗外一笔（−400 s），高于 $2,000 的一笔（−20 s），合单的大单两笔，
// 窗里低于下限的一笔（计入合计）。挂单：窗里一笔。
const TAKER: Trade[] = [
  trade(F - 400, 300),
  trade(F - 39, 290),
  trade(F - 20, 2_500),
  trade(F - 13, 336),
  trade(F, 6_000),
  trade(F + 10, 200),
  trade(F + 30, 5_000),
];
const MAKER: Trade[] = [trade(F + 15, 4_000)];

function fakeRead(calls: RereadQuery[]): RereadTrades {
  return async (q) => {
    calls.push(q);
    const inQ = (t: Trade) => t.timestamp >= q.start && t.timestamp <= q.end;
    return {
      taker: TAKER.filter(inQ),
      all: [...TAKER, ...MAKER].filter(inQ),
      truncated: false,
    };
  };
}

function seed(
  db: DB,
  opts: { pool?: boolean; role?: string; touched?: "alert" | "order" } = {},
): void {
  if (opts.pool !== false) {
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 80, 1)",
    ).run(W);
  }
  const order = db.prepare(
    `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome_index,
       outcome, title, first_ts, last_ts, fills, usd, shares, state, fired_at, mode, rule_version)
     VALUES (?, ?, ?, 0, ?, ?, ?, 'BUY', ?, 0, 'Yes', 'Will E happen?', ?, ?, 2, 11000, 12222, ?, ?, 'live', 1)`,
  );
  order.run(
    1,
    "o1",
    1,
    opts.role ?? "root",
    W,
    TOKEN,
    M,
    F,
    F + 30,
    "open",
    F + 40,
  );
  if (opts.touched === "order") {
    const t = F - 20 * 86_400;
    order.run(9, "o9", 9, "root", W, TOKEN, M, t, t, "closed", t);
  }
  if (opts.touched === "alert") {
    const t = F - 10 * 86_400;
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'k-old', ?, ?)",
    ).run(
      JSON.stringify({ proxyWallet: W, conditionId: M, timestamp: t }),
      t + 5,
    );
  }
}

async function reread(
  db: DB,
  calls: RereadQuery[] = [],
): Promise<RereadQuery[]> {
  const rr = new OrderRereads(db, fakeRead(calls));
  rr.queueFire(1);
  expect(rr.startDue(F + 60, RULES)).toBe(1);
  await new Promise((r) => setTimeout(r, 0));
  const s = rr.settle(F + 61);
  expect(s).toMatchObject({ done: 1, failed: 0 });
  return calls;
}

const probes = (db: DB) =>
  db
    .prepare(
      "SELECT order_id, root_id, wallet, condition_id, ts, usd, lead_sec FROM probe_fills ORDER BY ts",
    )
    .all();

describe("试单雷达", () => {
  it("案例 E 的形状：首笔前 39 秒、13 秒的两笔记成试单；窗外、高于 $2,000 的不算", async () => {
    const db = openDb(":memory:");
    seed(db);
    const calls = await reread(db);
    // 一次补读还是一次请求，时间窗往前多 5 分钟。
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      start: F - PROBE_RULES.lookbackSec,
      end: F + 30 + RULES.gapSec,
    });
    const rows = probes(db) as { usd: number; lead_sec: number }[];
    expect(rows.map((r) => [Math.round(r.usd), r.lead_sec])).toEqual([
      [290, 39],
      [336, 13],
    ]);
    expect(rows[0]).toMatchObject({
      order_id: 1,
      root_id: 1,
      wallet: W,
      condition_id: M,
    });
    const card = loadProbeCard(db, F + 3600);
    expect(card).toMatchObject({ fills: 2, orders: 1, roots: 1 });
    expect(card.lead).toEqual({ p25: 39, median: 39, p75: 39 });
    expect(card.rows[0]).toMatchObject({
      orderId: 1,
      title: "Will E happen?",
      outcome: "Yes",
      probes: 2,
      leadSec: 39,
    });
  });

  it("30 天内有告警、有别的合单的市场不记；不在聪明钱池、不是首发的不多读", async () => {
    for (const opts of [
      { touched: "alert" as const },
      { touched: "order" as const },
      { pool: false },
      { role: "add" },
    ]) {
      const db = openDb(":memory:");
      seed(db, opts);
      const calls = await reread(db);
      expect(calls[0].start).toBe(F);
      expect(probes(db)).toEqual([]);
    }
    // 30 天以前碰过的不算碰过。
    const db = openDb(":memory:");
    seed(db);
    const t = F - 31 * 86_400;
    db.prepare(
      `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id, first_ts, last_ts,
         state, fired_at, mode, rule_version)
       VALUES (9, 'o9', 9, 0, 'root', ?, ?, 'BUY', ?, ?, ?, 'closed', ?, 'live', 1)`,
    ).run(W, TOKEN, M, t, t, t);
    await reread(db);
    expect(probes(db)).toHaveLength(2);
  });

  it("补读原有的读数逐字节不变：多读和不多读，order_rereads、order_fills 一样", async () => {
    const dump = (db: DB) =>
      JSON.stringify([
        db.prepare("SELECT * FROM order_rereads ORDER BY 1, 2").all(),
        db.prepare("SELECT * FROM order_fills ORDER BY 1").all(),
      ]);
    const withProbe = openDb(":memory:");
    seed(withProbe);
    await reread(withProbe);
    const without = openDb(":memory:");
    seed(without, { pool: false });
    await reread(without);
    expect(probes(withProbe)).toHaveLength(2);
    expect(dump(withProbe)).toEqual(dump(without));
    // 计入合计的是窗里低于下限的那一笔（$200），挂单一笔 $4,000；多读出来的几笔都不进 order_fills。
    const fills = withProbe
      .prepare("SELECT usd, taker, counted FROM order_fills ORDER BY ts")
      .all() as { usd: number; taker: number; counted: number }[];
    expect(fills.map((f) => [Math.round(f.usd), f.taker, f.counted])).toEqual([
      [200, 1, 1],
      [4_000, 0, 0],
    ]);
    // 新表不在：试单记不下，补读照常。
    const bare = openDb(":memory:");
    bare.exec("DROP TABLE probe_fills");
    seed(bare);
    await reread(bare);
    expect(dump(bare)).toEqual(dump(without));
  });
});
