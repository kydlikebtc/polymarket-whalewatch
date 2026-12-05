import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  EXEC_STYLE_RULES,
  cv,
  execStyle,
  execStylesFor,
  loadExecStyleCard,
  walletExecShares,
  type ExecFill,
} from "./execStyle";
import { CASE_FILLS } from "./fixtures/cases";
import { loadWalletOrders, withExecStyles } from "./walletOrders";

// 执行方式标签（拆单聚合 S31，P29）的验收：
//   1. 案例 A（4 笔、42 秒，吃单为主）、案例 C 的第一张（1 笔）、一张均匀的五笔、一张挂单占 70% 的，各判对；
//   2. 没有补读的合单不判「挂单为主」；
//   3. 分布卡片和夹具表相同。

const takerOf = (id: "A" | "C", asset: string, maxRel = Infinity) => {
  const fs = CASE_FILLS[id]
    .filter((f) => f.taker && f.asset === asset)
    .sort((a, b) => a.timestamp - b.timestamp);
  const t0 = fs[0].timestamp;
  return fs
    .filter((f) => f.timestamp - t0 <= maxRel)
    .map((f) => ({ ts: f.timestamp, usd: f.size * f.price }));
};

const CASE_A = takerOf("A", "61872865");
// 案例 C 的第一张：首笔 $58,500，下一笔在 171 秒以后（超过合单间隔，是下一张）。
const CASE_C1 = takerOf("C", "63645462", 0);
const EVEN5: ExecFill[] = [0, 30, 62, 90, 121].map((ts, i) => ({
  ts: 1_000 + ts,
  usd: [10_000, 10_500, 9_800, 10_200, 9_900][i],
}));

describe("execStyle", () => {
  it("案例 A：4 笔、42 秒、金额相差很大，是混合", () => {
    expect(CASE_A).toHaveLength(4);
    expect(CASE_A[3].ts - CASE_A[0].ts).toBe(42);
    expect(execStyle(CASE_A, null)).toBe("mixed");
    // 补读读到一点挂单（不到一半）也还是混合。
    expect(execStyle(CASE_A, { makerUsd: 1_840 })).toBe("mixed");
  });

  it("案例 C 的第一张（1 笔）是一口吃完", () => {
    expect(CASE_C1).toHaveLength(1);
    expect(execStyle(CASE_C1, null)).toBe("sweep");
  });

  it("均匀的五笔是均匀拆单", () => {
    expect(cv(EVEN5.map((f) => f.usd))!).toBeLessThan(0.2);
    expect(execStyle(EVEN5, null)).toBe("even");
    // 顺序不限。
    expect(execStyle([...EVEN5].reverse(), null)).toBe("even");
  });

  it("挂单占 70% 是挂单为主；没有补读不判这一类", () => {
    const taker = [{ ts: 0, usd: 3_000 }];
    expect(execStyle(taker, { makerUsd: 7_000 })).toBe("maker");
    expect(execStyle(taker, null)).toBe("sweep");
    // 正好一半不算。
    expect(execStyle(taker, { makerUsd: 3_000 })).toBe("sweep");
    // 没有吃单、只有挂单的也判得出。
    expect(execStyle([], { makerUsd: 500 })).toBe("maker");
    expect(execStyle([], null)).toBeNull();
  });

  it("边界：5 秒内多笔是一口吃完，两笔永远是一口吃完，三笔不够均匀", () => {
    const burst = [0, 1, 3, 5].map((ts) => ({ ts, usd: 1_000 * (ts + 1) }));
    expect(execStyle(burst, null)).toBe("sweep");
    expect(
      execStyle(
        [
          { ts: 0, usd: 1 },
          { ts: 600, usd: 9_000 },
        ],
        null,
      ),
    ).toBe("sweep");
    const three = [0, 30, 60].map((ts) => ({ ts, usd: 5_000 }));
    expect(execStyle(three, null)).toBe("mixed");
    // 金额均匀但间隔忽快忽慢不算均匀。
    const jumpy = [0, 10, 200, 210, 600].map((ts) => ({ ts, usd: 5_000 }));
    expect(execStyle(jumpy, null)).toBe("mixed");
  });

  it("变异系数", () => {
    expect(cv([1])).toBeNull();
    expect(cv([0, 0])).toBeNull();
    expect(cv([2, 2, 2])).toBe(0);
    expect(cv([1, 3])).toBeCloseTo(0.5, 12);
  });
});

// ---------------------------------------------------------------------------------------------
// 库里的读法和分布卡片。

const dir = mkdtempSync(join(tmpdir(), "exec-style-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NOW = 1_800_000_000;
const W = "0xfa4e000000000000000000000000000000000291";
const OTHER = "0xfa4e000000000000000000000000000000000292";

/** 夹具：每张合单的吃单成交、补读的挂单金额（undefined = 没有补读，null = 补读没读完），期望标签。 */
const TABLE: {
  id: number;
  wallet: string;
  ageDays: number;
  fills: ExecFill[];
  maker?: number | null;
  want: string | null;
}[] = [
  { id: 1, wallet: W, ageDays: 1, fills: CASE_A, want: "mixed" },
  { id: 2, wallet: W, ageDays: 2, fills: CASE_C1, want: "sweep" },
  { id: 3, wallet: W, ageDays: 3, fills: EVEN5, want: "even" },
  {
    id: 4,
    wallet: W,
    ageDays: 4,
    fills: [{ ts: 0, usd: 3_000 }],
    maker: 7_000,
    want: "maker",
  },
  // 补读失败（没读完）：挂单金额不算，按吃单判。
  {
    id: 5,
    wallet: W,
    ageDays: 5,
    fills: [{ ts: 0, usd: 3_000 }],
    maker: null,
    want: "sweep",
  },
  // 成交明细已清理：判不出。
  { id: 6, wallet: W, ageDays: 6, fills: [], want: null },
  // 别的钱包。
  { id: 7, wallet: OTHER, ageDays: 1, fills: EVEN5, want: "even" },
  // 窗口外：钱包页（90 天）算、卡片（7 天）不算。
  { id: 8, wallet: W, ageDays: 30, fills: CASE_C1, want: "sweep" },
  // 钱包页也不算（91 天）。
  { id: 9, wallet: W, ageDays: 91, fills: EVEN5, want: "even" },
];

function seed(db: DB): void {
  const ins = db.prepare(
    `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id,
       first_ts, last_ts, fills, usd, shares, state, fired_at, mode, rule_version)
     VALUES (?, ?, ?, 0, 'root', ?, 'tok', 'BUY', '0xc1', ?, ?, ?, 1, 1, 'closed', ?, 'live', 1)`,
  );
  const fill = db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, taker)
     VALUES (?, ?, ?, ?, ?, 1, 0.5, 1)`,
  );
  const maker = db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, taker, counted)
     VALUES (?, ?, ?, ?, ?, 1, 0.5, 0, 0)`,
  );
  const rr = db.prepare(
    `INSERT INTO order_rereads (order_id, kind, root_id, status, at, start_ts, end_ts, maker_usd)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
  );
  const chain = db.prepare(
    `INSERT INTO order_chains (root_id, wallet, asset, side, condition_id, orders, fills, usd, shares,
       tracking_until, mode, updated_at)
     VALUES (?, ?, 'tok', 'BUY', '0xc1', 1, ?, 1, 1, ?, 'live', ?)`,
  );
  for (const r of TABLE) {
    const first = NOW - r.ageDays * 86_400;
    ins.run(
      r.id,
      `k${r.id}`,
      r.id,
      r.wallet,
      first,
      first + 60,
      r.fills.length,
      first,
    );
    chain.run(r.id, r.wallet, r.fills.length, first, first);
    r.fills.forEach((f, i) =>
      fill.run(`f${r.id}-${i}`, r.id, r.id, f.ts, f.usd),
    );
    if (r.maker === null) rr.run(r.id, "close", r.id, "error", first, 0);
    else if (r.maker !== undefined) {
      // 发出时那次读到的少，收单时那次读全了：取大的。
      rr.run(r.id, "fire", r.id, "ok", first, r.maker / 2);
      rr.run(r.id, "close", r.id, "ok", first, r.maker);
      // 挂单成交本身也在 order_fills（taker = 0），不算进吃单。
      maker.run(`m${r.id}`, r.id, r.id, 0, r.maker);
    }
  }
}

describe("execStylesFor / walletExecShares / loadExecStyleCard", () => {
  const db = openDb(join(dir, "seed.sqlite"));
  seed(db);

  it("按合单号读出的标签和夹具表一样", () => {
    const got = execStylesFor(
      db,
      TABLE.map((r) => r.id),
    );
    expect(Object.fromEntries(got)).toEqual(
      Object.fromEntries(TABLE.map((r) => [r.id, r.want])),
    );
    expect(execStylesFor(db, []).size).toBe(0);
  });

  it("钱包页：近 90 天、只看这个钱包，判不出的不进分母", () => {
    const s = walletExecShares(db, W.toUpperCase().replace("0X", "0x"), NOW);
    // 1–6、8：判出 6 张（6 判不出，9 在窗口外）。
    expect(s.orders).toBe(6);
    expect(s.counts).toEqual({ maker: 1, sweep: 3, even: 1, mixed: 1 });
    expect(s.shares.sweep).toBeCloseTo(0.5, 12);
    expect(walletExecShares(db, "0xnobody", NOW).shares.maker).toBeNull();
  });

  it("分布卡片：近 7 天全部钱包，和夹具表相同", () => {
    const card = loadExecStyleCard(db, NOW);
    const inWindow = TABLE.filter(
      (r) => r.ageDays <= EXEC_STYLE_RULES.cardDays,
    );
    const want = { maker: 0, sweep: 0, even: 0, mixed: 0 };
    for (const r of inWindow) {
      if (r.want) want[r.want as keyof typeof want]++;
    }
    expect(card.counts).toEqual(want);
    expect(card.counts).toEqual({ maker: 1, sweep: 2, even: 2, mixed: 1 });
    expect(card.total).toBe(inWindow.length);
    expect(card.unknown).toBe(1);
    expect(card.orders).toBe(6);
    expect(card.reread).toBe(1);
    expect(card.since).toBe(NOW - 7 * 86_400);
    expect(card.rules).toBe(EXEC_STYLE_RULES);
  });

  it("钱包页出手记录：每条链取首发的标签，另给近 90 天占比；不带时没有这两项", () => {
    const plain = loadWalletOrders(db, W, NOW);
    expect(JSON.stringify(plain)).not.toContain('"exec"');
    const out = withExecStyles(db, W, plain, NOW);
    const byKey = Object.fromEntries(out.rows.map((r) => [r.key, r.exec]));
    expect(byKey).toMatchObject({
      "chain:1": "mixed",
      "chain:2": "sweep",
      "chain:3": "even",
      "chain:4": "maker",
      "chain:6": null,
    });
    expect(out.exec).toEqual(walletExecShares(db, W, NOW));
    // 其余字段原样。
    const strip = (o: typeof out) => ({
      ...o,
      exec: undefined,
      rows: o.rows.map((r) => ({ ...r, exec: undefined })),
    });
    expect(JSON.stringify(strip(out))).toBe(JSON.stringify(strip(plain)));
    db.close();
  });
});
