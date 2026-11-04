import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BOT_HOLDINGS_TOP, buildBotHoldings, formatBotHoldingsTg } from "./botHoldings";
import { openDb, type DB } from "./db";
import { DEFAULT_MIN_WALLETS } from "./holdingsRules";
import { STALE_AFTER_SEC } from "./smartPositions";

const NOW = 1_800_000_000; // 2027-01-15 08:00 UTC
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const W = (n: number) => `0xcd${n.toString(16).padStart(38, "0")}`;
const BASE = "https://ww.example";

// loadHoldingsAggregate 按「库名 + 最新快照时刻 + 行数」记一份,:memory: 库都同名:
// 每个用例的快照时刻错开,免得读到上一个用例的汇总。
let snapAt = NOW - 600;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  snapAt += 7;
});
afterEach(() => db.close());

const stampOf = (sec: number) => {
  const iso = new Date(sec * 1000).toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
};

/** 一个市场的一边:wallets 个钱包,每个现值 valueEach(均价 40¢、现价 50¢)。 */
function seedSide(
  market: number,
  outcomeIndex: 0 | 1,
  outcome: string,
  wallets: number,
  valueEach: number,
  title = `Market ${market}`,
) {
  const ins = db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, size, cost_usd, cur_price, value_usd, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.5, ?, ?)`,
  );
  for (let i = 0; i < wallets; i++) {
    ins.run(
      W(market * 100 + outcomeIndex * 50 + i),
      cid(market),
      outcomeIndex,
      outcome,
      title,
      `m-${market}`,
      valueEach * 2,
      valueEach * 0.8,
      valueEach,
      snapAt,
    );
  }
}

function seedSettlement(market: number, phase: string, verdict: string | null, contested = false) {
  db.prepare(
    `INSERT INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review, expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at, next_check_at)
     VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?, ?, ?)`,
  ).run(cid(market), phase, phase, verdict, contested ? 1 : 0, NOW - 900, NOW - 300, NOW + 300);
}

/** 八个市场:七个至少两个钱包押同一边,一个只有一个钱包。 */
function seedBoard() {
  seedSide(1, 0, "Yes", 4, 5000);
  seedSide(1, 1, "No", 1, 3000);
  seedSide(2, 0, "Yes", 3, 2000);
  seedSide(3, 1, "No", 2, 9000);
  seedSide(4, 0, "Yes", 2, 8000);
  seedSide(5, 0, "Yes", 2, 7000);
  seedSide(6, 0, "Yes", 2, 6000);
  seedSide(7, 0, "Yes", 2, 1000);
  seedSide(8, 0, "Yes", 1, 50_000);
}

describe("buildBotHoldings", () => {
  it("还没拍过快照:什么都没有", () => {
    expect(buildBotHoldings(db, NOW)).toEqual({
      snapshotAt: null,
      stale: false,
      walletsInPlay: 0,
      total: 0,
      markets: [],
    });
  });

  it("拍成功了但没人持仓:快照时刻取那一轮的结束时刻(与 /api/holdings 同)", () => {
    db.prepare("INSERT INTO config (key, value) VALUES ('smart_positions_run', ?)").run(
      JSON.stringify({
        startedAt: NOW - 700,
        finishedAt: NOW - 650,
        pool: 30,
        skippedMm: 2,
        ok: 28,
        failed: 0,
        truncated: 0,
        rows: 0,
        firstError: null,
      }),
    );
    expect(buildBotHoldings(db, NOW)).toMatchObject({ snapshotAt: NOW - 650, stale: false, total: 0, markets: [] });
  });

  it(`默认筛选(至少 ${DEFAULT_MIN_WALLETS} 个钱包押同一边),按人数、再按市值排,取前 ${BOT_HOLDINGS_TOP};结算进度跟着前列市场`, () => {
    seedBoard();
    seedSettlement(1, "proposed", "0", true);
    seedSettlement(3, "disputed", "1");
    const v = buildBotHoldings(db, NOW);
    expect(v.snapshotAt).toBe(snapAt);
    expect(v.walletsInPlay).toBe(19);
    expect(v.total).toBe(7);
    expect(v.markets.map((m) => m.conditionId)).toEqual([cid(1), cid(2), cid(3), cid(4), cid(5)]);
    expect(v.markets[0].sides.map((s) => [s.outcome, s.walletCount])).toEqual([
      ["Yes", 4],
      ["No", 1],
    ]);
    expect(v.markets[0].settlement).toMatchObject({ phase: "proposed", verdictOutcome: "Yes", contested: true });
    expect(v.markets[2].settlement).toMatchObject({ phase: "disputed", verdictOutcome: "No" });
    expect(v.markets[1].settlement).toBeNull();
    expect(buildBotHoldings(db, NOW, 2).markets).toHaveLength(2);
  });

  it(`快照比 ${STALE_AFTER_SEC / 3600} 小时还旧:标旧`, () => {
    seedSide(1, 0, "Yes", 2, 1000);
    expect(buildBotHoldings(db, snapAt + STALE_AFTER_SEC).stale).toBe(false);
    expect(buildBotHoldings(db, snapAt + STALE_AFTER_SEC + 1).stale).toBe(true);
  });
});

describe("formatBotHoldingsTg", () => {
  const FOOT =
    `口径：池内钱包（不含做市）每小时一张持仓快照；一个钱包在一个市场只算一边，` +
    `至少 ${DEFAULT_MIN_WALLETS} 个钱包押的那一边才上榜，按人数、再按市值排。只展示，不是信号。`;

  it("还没拍过快照:说清楚怎么来,不编数字", () => {
    const html = formatBotHoldingsTg(buildBotHoldings(db, NOW), { nowSec: NOW, publicUrl: `${BASE}/` });
    expect(html).toBe(
      [
        "🐋 <b>聪明钱持仓榜</b>\n还没有持仓快照：引擎每小时给池内钱包拍一次，第一张拍好之后这里就有了。",
        `${FOOT}\n🔗 <a href="${BASE}/holdings">完整持仓榜</a>`,
      ].join("\n\n"),
    );
  });

  it("没有上榜的市场:照报快照时刻,明说现在没有", () => {
    seedSide(8, 0, "Yes", 1, 50_000);
    const html = formatBotHoldingsTg(buildBotHoldings(db, NOW), { nowSec: NOW });
    expect(html.split("\n\n")).toEqual([
      `🐋 <b>聪明钱持仓榜</b>\n快照 ${stampOf(snapAt)} UTC · 1 个池内钱包在场 · 上榜市场 0 个`,
      `现在没有至少 ${DEFAULT_MIN_WALLETS} 个池内钱包押同一边的市场。`,
      FOOT,
    ]);
  });

  it("前 5 个:领先那一边、另一边、结算进度各一行;标题链到站内市场页", () => {
    seedBoard();
    seedSettlement(1, "proposed", "0", true);
    seedSettlement(2, "resolved", "split");
    seedSettlement(3, "disputed", "1");
    seedSettlement(4, "challenged", null);
    seedSettlement(5, "pending", null);
    const html = formatBotHoldingsTg(buildBotHoldings(db, NOW), { nowSec: NOW, publicUrl: BASE });
    const blocks = html.split("\n\n");
    expect(blocks).toHaveLength(7);
    expect(blocks[0]).toBe(
      `🐋 <b>聪明钱持仓榜 · 前 5</b>\n快照 ${stampOf(snapAt)} UTC · 19 个池内钱包在场 · 上榜市场 7 个`,
    );
    expect(blocks[1]).toBe(
      [
        `1. <a href="${BASE}/market/${cid(1)}">Market 1</a>`,
        "   <b>Yes</b> · 4 个钱包 · 现值 $20K · 均价 40¢ → 现价 50¢",
        "   另一边 No · 1 个钱包 · $3K",
        "   ⚖️ 挑战期 · 提议 Yes（重新提议）",
      ].join("\n"),
    );
    expect(blocks[2].split("\n").at(-1)).toBe("   ⚖️ 链上已结算：五五开");
    expect(blocks[3]).toBe(
      [
        `3. <a href="${BASE}/market/${cid(3)}">Market 3</a>`,
        "   <b>No</b> · 2 个钱包 · 现值 $18K · 均价 40¢ → 现价 50¢",
        "   ⚖️ UMA 投票中",
      ].join("\n"),
    );
    expect(blocks[4].split("\n").at(-1)).toBe("   ⚖️ 被质疑 · 等重新提议");
    // 还没人提议:不标
    expect(blocks[5]).not.toContain("⚖️");
    expect(blocks[6]).toBe(`${FOOT}\n🔗 <a href="${BASE}/holdings">完整持仓榜</a>`);
    expect(html).not.toContain("Market 6");
  });

  it("快照旧了提醒引擎可能停过;没配 publicUrl 不出链接;标题和结果名里的 HTML 转义", () => {
    seedSide(1, 0, "<Yes> & more", 2, 1000, "Will <script> & co win?");
    const nowSec = snapAt + STALE_AFTER_SEC + 1;
    const html = formatBotHoldingsTg(buildBotHoldings(db, nowSec), { nowSec });
    expect(html.split("\n\n")[0].split("\n")[2]).toBe("⚠️ 快照已经 3 小时没更新，引擎可能停过");
    expect(html).toContain("1. Will &lt;script&gt; &amp; co win?\n   <b>&lt;Yes&gt; &amp; more</b> · 2 个钱包");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<script>");
  });
});
