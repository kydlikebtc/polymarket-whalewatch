import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { loadMarketCombos, OTHER_LEGS_PREVIEW } from "./marketCombos";

const CID = "0x" + "ab".repeat(32);
const OTHER = "0x" + "cd".repeat(32);
const W1 = "0x" + "1".repeat(40);
const W2 = "0x" + "2".repeat(40);
const W3 = "0x" + "3".repeat(40);

function combo(
  db: DB,
  id: string,
  opts: {
    yes?: string | null;
    no?: string | null;
    status?: string | null;
    resolved?: number;
    fetched?: boolean;
  } = {},
) {
  db.prepare(
    `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, status, legs_resolved, fetched_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    opts.yes === undefined ? `${id}-y` : opts.yes,
    opts.no === undefined ? null : opts.no,
    opts.status === undefined ? "open" : opts.status,
    opts.resolved ?? 0,
    opts.fetched === false ? null : 1_000,
  );
}

function leg(
  db: DB,
  comboId: string,
  index: number,
  opts: {
    cid?: string | null;
    slug?: string;
    outcome?: string;
    question?: string;
    status?: string;
    price?: number | null;
  } = {},
) {
  db.prepare(
    `INSERT INTO combo_legs (combo_id, leg_index, condition_id, outcome, question, slug, status, price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    comboId,
    index,
    opts.cid === undefined ? null : opts.cid,
    opts.outcome ?? "Yes",
    opts.question ?? `Q${index}`,
    opts.slug ?? `slug-${comboId}-${index}`,
    opts.status ?? "OPEN",
    opts.price === undefined ? 0.5 : opts.price,
  );
}

let fillN = 0;
function fill(
  db: DB,
  comboId: string,
  wallet: string,
  usd: number,
  ts: number,
  opts: { side?: "BUY" | "SELL"; positionId?: string; size?: number } = {},
) {
  fillN++;
  db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0.2, ?, ?, ?)`,
  ).run(
    `k${fillN}`,
    `tx${fillN}`,
    wallet,
    comboId,
    opts.positionId ?? `${comboId}-y`,
    opts.side ?? "BUY",
    opts.size ?? usd / 0.2,
    usd,
    ts,
    ts,
  );
}

describe("loadMarketCombos", () => {
  it("空库:什么都没有,规则照给", () => {
    const m = loadMarketCombos(openDb(":memory:"), CID);
    expect(m).toMatchObject({
      conditionId: CID,
      combos: 0,
      fills: 0,
      wallets: 0,
      usd: 0,
      firstTs: null,
      lastTs: null,
      byOutcome: [],
      noSide: { combos: 0, usd: 0, wallets: 0 },
      rows: [],
      pendingLegs: 0,
    });
    expect(m.rules.keepDays).toBe(90);
  });

  it("按腿的 condition id 认;别的市场的组合单不列", () => {
    const db = openDb(":memory:");
    combo(db, "0x03a");
    leg(db, "0x03a", 0, { cid: OTHER, question: "别的市场" });
    leg(db, "0x03a", 1, { cid: CID, outcome: "No", question: "这个市场" });
    fill(db, "0x03a", W1, 1_000, 100);
    combo(db, "0x03b");
    leg(db, "0x03b", 0, { cid: OTHER });
    fill(db, "0x03b", W2, 5_000, 200);
    const m = loadMarketCombos(db, CID.toUpperCase().replace("0X", "0x"));
    expect(m.combos).toBe(1);
    expect(m.rows[0]).toMatchObject({
      comboId: "0x03a",
      outcome: "No",
      legsTotal: 2,
      otherLegs: [{ question: "别的市场", outcome: "Yes", status: "OPEN" }],
      moreLegs: 0,
      result: "open",
      yes: { fills: 1, usd: 1_000, wallets: 1, payout: 5_000 },
    });
  });

  it("没有真市场 id 的腿按 slug 认;有 id 的腿不拿 slug 去碰", () => {
    const db = openDb(":memory:");
    combo(db, "0x03a");
    leg(db, "0x03a", 0, { cid: null, slug: "my-market" });
    fill(db, "0x03a", W1, 1_000, 100);
    // 同 slug 但腿上记的是别的市场的 id:不算
    combo(db, "0x03b");
    leg(db, "0x03b", 0, { cid: OTHER, slug: "my-market" });
    fill(db, "0x03b", W1, 1_000, 100);
    expect(
      loadMarketCombos(db, CID, { slug: "my-market" }).rows.map(
        (r) => r.comboId,
      ),
    ).toEqual(["0x03a"]);
    // 不给 slug:只按 id
    expect(loadMarketCombos(db, CID).combos).toBe(0);
    // 空白 slug 也当没给
    expect(loadMarketCombos(db, CID, { slug: "  " }).combos).toBe(0);
  });

  it("全中 / 反过来 / 不知道哪边 分开记;只卖过的组合单不列", () => {
    const db = openDb(":memory:");
    combo(db, "0x03a", { yes: "0x03a-y" });
    leg(db, "0x03a", 0, { cid: CID, outcome: "Yes" });
    fill(db, "0x03a", W1, 2_000, 100);
    fill(db, "0x03a", W2, 3_000, 300);
    fill(db, "0x03a", W3, 1_000, 200, { positionId: "0x03a-n" });
    fill(db, "0x03a", W3, 9_000, 400, { side: "SELL" });
    // 两个 id 都不知道:买入算「不知道哪边」
    combo(db, "0x03b", { yes: null, no: null });
    leg(db, "0x03b", 0, { cid: CID, outcome: "No" });
    fill(db, "0x03b", W1, 4_000, 50);
    // 只卖过
    combo(db, "0x03c");
    leg(db, "0x03c", 0, { cid: CID });
    fill(db, "0x03c", W2, 7_000, 500, { side: "SELL" });

    const m = loadMarketCombos(db, CID);
    expect(m.rows.map((r) => r.comboId)).toEqual(["0x03a", "0x03b"]);
    expect(m.rows[0]).toMatchObject({
      yes: { fills: 2, usd: 5_000, wallets: 2 },
      no: { fills: 1, usd: 1_000, wallets: 1 },
      unknown: { fills: 0, usd: 0 },
      firstTs: 100,
      lastTs: 300,
    });
    expect(m.rows[1]).toMatchObject({
      yes: { fills: 0 },
      no: { fills: 0 },
      unknown: { fills: 1, usd: 4_000 },
    });
    expect(m).toMatchObject({
      combos: 2,
      fills: 4,
      wallets: 3,
      usd: 10_000,
      firstTs: 50,
      lastTs: 300,
      // 只有 0x03a 有人买全中那边
      byOutcome: [{ outcome: "Yes", combos: 1, usd: 5_000, wallets: 2 }],
      noSide: { combos: 1, usd: 1_000, wallets: 1 },
    });
  });

  it("按押的结果分组:组合单个数多的在前", () => {
    const db = openDb(":memory:");
    for (const [id, outcome, usd] of [
      ["0x03a", "Yes", 1_000],
      ["0x03b", "No", 9_000],
      ["0x03c", "Yes", 1_000],
    ] as const) {
      combo(db, id);
      leg(db, id, 0, { cid: CID, outcome });
      fill(db, id, W1, usd, 100);
    }
    expect(loadMarketCombos(db, CID).byOutcome).toEqual([
      { outcome: "Yes", combos: 2, usd: 2_000, wallets: 1 },
      { outcome: "No", combos: 1, usd: 9_000, wallets: 1 },
    ]);
  });

  it("其余的腿只预览几条,剩下的报个数;结果和结算条数照抄", () => {
    const db = openDb(":memory:");
    combo(db, "0x03a", { status: "lost", resolved: 2 });
    leg(db, "0x03a", 0, { cid: OTHER, status: "RESOLVED_LOSS" });
    for (let i = 1; i <= OTHER_LEGS_PREVIEW + 2; i++) leg(db, "0x03a", i);
    leg(db, "0x03a", 9, {
      cid: CID,
      outcome: "Yes",
      status: "RESOLVED_WIN",
      price: 1,
    });
    fill(db, "0x03a", W1, 1_000, 100);
    const r = loadMarketCombos(db, CID).rows[0];
    expect(r.otherLegs).toHaveLength(OTHER_LEGS_PREVIEW);
    expect(r.otherLegs[0].status).toBe("RESOLVED_LOSS");
    expect(r.moreLegs).toBe(3);
    expect(r).toMatchObject({
      legsTotal: OTHER_LEGS_PREVIEW + 4,
      legStatus: "RESOLVED_WIN",
      legPrice: 1,
      result: "lost",
      legsResolved: 2,
    });
  });

  it("按最近一笔买入排,最多 limit 行;总数照算", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 5; i++) {
      const id = `0x03${i}`;
      combo(db, id);
      leg(db, id, 0, { cid: CID });
      fill(db, id, W1, 1_000, 100 + i);
    }
    const m = loadMarketCombos(db, CID, { limit: 2 });
    expect(m.combos).toBe(5);
    expect(m.rows.map((r) => r.comboId)).toEqual(["0x034", "0x033"]);
    expect(m.rules.limit).toBe(2);
  });

  it("还没查到腿的买入单独报个数(全库)", () => {
    const db = openDb(":memory:");
    combo(db, "0x03a", { fetched: false });
    fill(db, "0x03a", W1, 1_000, 100);
    fill(db, "0x03a", W1, 1_000, 101, { side: "SELL" });
    // 连 combos 行都没有
    fill(db, "0x03z", W2, 1_000, 102);
    combo(db, "0x03b");
    leg(db, "0x03b", 0, { cid: CID });
    fill(db, "0x03b", W1, 1_000, 103);
    expect(loadMarketCombos(db, CID).pendingLegs).toBe(2);
  });
});
