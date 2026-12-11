import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { Holding, HoldingsSummary } from "./holdings";
import {
  LEAD_WINDOW_DAYS,
  OVERLAP_ROWS_MAX,
  compareHoldings,
  parseCompareWallets,
  prefillWallets,
  readBoardNames,
  readEntryLeads,
} from "./walletCompare";

const A = "0x" + "a1".repeat(20);
const B = "0x" + "b2".repeat(20);
const C = "0x" + "c3".repeat(20);
const M1 = "0x" + "1".repeat(64);
const M2 = "0x" + "2".repeat(64);
const M3 = "0x" + "3".repeat(64);
const M4 = "0x" + "4".repeat(64);

function h(
  conditionId: string,
  outcome: string,
  currentValue: number,
): Holding {
  return {
    title: `Market ${conditionId.slice(2, 4)}`,
    conditionId,
    slug: "",
    eventSlug: `ev-${conditionId.slice(2, 4)}`,
    outcome,
    size: currentValue * 2,
    avgPrice: 0.4,
    curPrice: 0.5,
    currentValue,
    cashPnl: currentValue * 0.2,
    percentPnl: 20,
    endDate: null,
  };
}

function book(holdings: Holding[]): HoldingsSummary {
  return {
    holdings,
    totalValue: holdings.reduce((a, x) => a + x.currentValue, 0),
    totalCashPnl: 0,
    count: holdings.length,
    truncated: false,
  };
}

describe("parseCompareWallets", () => {
  it("两到三个去重的地址,逗号或空白分隔,大小写不敏感", () => {
    expect(
      parseCompareWallets(`${A},${B.toUpperCase().replace("0X", "0x")}`),
    ).toEqual([A, B]);
    expect(parseCompareWallets(` ${A} ${B}, ${C} `)).toEqual([A, B, C]);
    expect(parseCompareWallets(`${A},${A},${B}`)).toEqual([A, B]);
  });

  it("个数不对或夹着不是地址的一律 null", () => {
    expect(parseCompareWallets(null)).toBeNull();
    expect(parseCompareWallets(A)).toBeNull();
    expect(parseCompareWallets(`${A},${A}`)).toBeNull();
    expect(
      parseCompareWallets(`${A},${B},${C},0x${"d4".repeat(20)}`),
    ).toBeNull();
    expect(parseCompareWallets(`${A},vitalik.eth`)).toBeNull();
  });
});

describe("prefillWallets", () => {
  it("认得出的地址都留下(一个也行),认不出的丢掉,最多三个", () => {
    expect(prefillWallets(A)).toEqual([A]);
    expect(prefillWallets(`${A},nope,${B}`)).toEqual([A, B]);
    expect(prefillWallets(`${A},${B},${C},0x${"d4".repeat(20)}`)).toEqual([
      A,
      B,
      C,
    ]);
    expect(prefillWallets(undefined)).toEqual([]);
  });
});

describe("compareHoldings", () => {
  it("列出至少两个钱包都持有的市场,分同边、反向、对冲", () => {
    const r = compareHoldings([
      book([
        h(M1, "Yes", 1000),
        h(M2, "Yes", 300),
        h(M3, "No", 50),
        h(M4, "Yes", 9),
      ]),
      book([h(M1, "Yes", 200), h(M2, "No", 400)]),
      book([h(M1, "No", 100), h(M3, "Yes", 70), h(M3, "No", 30)]),
    ]);
    expect(r.rows.map((x) => [x.conditionId, x.holders, x.relation])).toEqual([
      [M1, 3, "opposite"],
      [M2, 2, "opposite"],
      [M3, 2, "hedged"],
    ]);
    expect(r.rows[0].valueUsd).toBe(1300);
    expect(r.rows[1].sides[2]).toEqual([]);
    expect(r.rows[2].sides[2]?.map((s) => s.outcome)).toEqual(["Yes", "No"]);
    expect(r.pairs).toEqual([
      { a: 0, b: 1, shared: 2, same: 1, opposite: 1, hedged: 0 },
      { a: 0, b: 2, shared: 2, same: 0, opposite: 1, hedged: 1 },
      { a: 1, b: 2, shared: 1, same: 0, opposite: 1, hedged: 0 },
    ]);
    expect(r.perWallet[0]).toEqual({
      count: 4,
      totalValue: 1359,
      sharedCount: 3,
      sharedValue: 1350,
    });
    expect(r.perWallet[1]).toMatchObject({ sharedCount: 2, sharedValue: 600 });
    expect(r.sharedMarkets).toBe(3);
  });

  it("明细最多 OVERLAP_ROWS_MAX 行,两两重叠按全部市场算", () => {
    const many = Array.from({ length: OVERLAP_ROWS_MAX + 5 }, (_, i) =>
      h("0x" + i.toString(16).padStart(64, "0"), "Yes", 10 + i),
    );
    const r = compareHoldings([book(many), book(many)]);
    expect(r.rows).toHaveLength(OVERLAP_ROWS_MAX);
    expect(r.sharedMarkets).toBe(OVERLAP_ROWS_MAX + 5);
    expect(r.pairs[0].same).toBe(OVERLAP_ROWS_MAX + 5);
    expect(r.rows[0].valueUsd).toBe(2 * (10 + OVERLAP_ROWS_MAX + 4));
  });

  it("读不到持仓的钱包不参与重叠,读数是 null", () => {
    const r = compareHoldings([
      book([h(M1, "Yes", 10)]),
      null,
      book([h(M1, "Yes", 20)]),
    ]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].sides[1]).toBeNull();
    expect(r.rows[0].relation).toBe("same");
    expect(r.perWallet[1]).toEqual({
      count: null,
      totalValue: null,
      sharedCount: 0,
      sharedValue: 0,
    });
    expect(r.pairs[0]).toMatchObject({ a: 0, b: 1, shared: 0 });
  });

  it("没有 conditionId 的持仓行跳过", () => {
    const r = compareHoldings([
      book([h("", "Yes", 10)]),
      book([h("", "Yes", 20)]),
    ]);
    expect(r.rows).toEqual([]);
  });
});

const NOW = 1_800_000_000;

function alert(
  db: DB,
  type: string,
  wallet: string,
  cid: string,
  at: number,
  over: Record<string, unknown> = {},
) {
  db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
  ).run(
    type,
    `${type}-${wallet}-${cid}-${at}-${Math.random()}`,
    JSON.stringify({
      proxyWallet: wallet,
      conditionId: cid,
      side: "BUY",
      outcome: "Yes",
      outcomeIndex: 0,
      size: 1000,
      price: 0.4,
      title: `Market ${cid.slice(2, 4)}`,
      eventSlug: `ev-${cid.slice(2, 4)}`,
      timestamp: at,
      ...over,
    }),
    at + 30,
  );
}

describe("readEntryLeads", () => {
  it("每个钱包每个市场取最早的大额买入,比谁先进场", () => {
    const db = openDb(":memory:");
    // M1:A 先 2 小时,B 后来又买一笔(不影响最早那笔)。
    alert(db, "large", A, M1, NOW - 10 * 3600);
    alert(db, "smart", B, M1, NOW - 8 * 3600);
    alert(db, "large", B, M1, NOW - 3600);
    // M2:B 先 600 秒,而且买的是另一边。
    alert(db, "large", B, M2, NOW - 5000);
    alert(db, "large", A, M2, NOW - 4400, { outcome: "No", outcomeIndex: 1 });
    // M3:同一秒。
    alert(db, "large", A, M3, NOW - 2000);
    alert(db, "large", B, M3, NOW - 2000);
    // M4:只有 A。
    alert(db, "large", A, M4, NOW - 100);
    const r = readEntryLeads(db, [A, B], NOW);
    expect(r.windowDays).toBe(LEAD_WINDOW_DAYS);
    expect(r.markets).toEqual([4, 3]);
    expect(r.sharedMarkets).toBe(3);
    expect(
      r.rows.map((x) => [x.conditionId, x.first, x.leadSec, x.sameSide]),
    ).toEqual([
      [M3, null, 0, true],
      [M2, 1, 600, false],
      [M1, 0, 7200, true],
    ]);
    expect(r.rows[2].entries[0]).toEqual({
      at: NOW - 36_000,
      outcome: "Yes",
      price: 0.4,
      usd: 400,
    });
    expect(r.rows[2].title).toBe("Market 11");
    expect(r.pairs).toEqual([
      {
        a: 0,
        b: 1,
        shared: 3,
        aFirst: 1,
        bFirst: 1,
        together: 1,
        aMedianLeadSec: 7200,
        bMedianLeadSec: 600,
      },
    ]);
    expect(r.truncated).toEqual([false, false]);
    db.close();
  });

  it("只认这个钱包自己的买入:卖出、别的钱包、坏 JSON、窗口外都不算", () => {
    const db = openDb(":memory:");
    alert(db, "large", A, M1, NOW - 3600);
    alert(db, "large", B, M1, NOW - 7200, { side: "SELL" });
    // payload 里提到 B(比如对手方字段)但成交的是 C。
    alert(db, "large", C, M1, NOW - 7000, { note: B });
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'bad', ?, ?)",
    ).run(`{"proxyWallet":"${B}",`, NOW - 100);
    alert(db, "large", B, M1, NOW - (LEAD_WINDOW_DAYS + 1) * 86_400);
    // 共识提醒不是单个钱包的成交。
    alert(db, "consensus", B, M1, NOW - 50);
    const r = readEntryLeads(db, [A, B], NOW);
    expect(r.markets).toEqual([1, 0]);
    expect(r.rows).toEqual([]);
    expect(r.pairs[0]).toMatchObject({
      shared: 0,
      aMedianLeadSec: null,
      bMedianLeadSec: null,
    });
    db.close();
  });

  it("老格式没有成交时间就用记录时刻;读满上限标 truncated", () => {
    const db = openDb(":memory:");
    alert(db, "large", A, M1, NOW - 900, { timestamp: undefined });
    alert(db, "large", B, M1, NOW - 1000);
    alert(db, "large", B, M2, NOW - 800);
    const r = readEntryLeads(db, [A, B], NOW, { limit: 1 });
    // A 那笔记录在 NOW-870(created_at = at + 30),B 在 NOW-1000 买的。
    expect(r.rows[0].entries[0]?.at).toBe(NOW - 870);
    expect(r.rows[0].first).toBe(1);
    expect(r.truncated).toEqual([true, true]);
    expect(r.markets).toEqual([1, 1]);
    db.close();
  });
});

describe("readBoardNames", () => {
  it("取最近一次读到的非空名字", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO official_board (period, rank, wallet, name, pnl, volume, read_at) VALUES (?, 1, ?, ?, 1, 1, ?)",
    );
    ins.run("week", A, "old-name", 100);
    ins.run("month", A, "new-name", 200);
    ins.run("all", B, "", 300);
    expect(readBoardNames(db, [A, B, C])).toEqual({ [A]: "new-name" });
    db.close();
  });
});
