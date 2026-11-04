import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logBigWinSightings } from "./bigWinSightings";
import type { BigWin } from "./bigWinners";
import { openDb, type DB } from "./db";
import { listDiscordEvents } from "./discordEvents";
import { buildOiBoard } from "./oiSnapshot";
import { RESEARCH_FOOTER, RESEARCH_LABEL } from "./researchCopy";
import { SIGNAL_DISCLAIMER } from "./signalPush";
import {
  DIGEST_PAGES,
  buildDailyDigest,
  buildWeeklyDigest,
  composeMovesMessage,
  composeMovesPlain,
  digestHasContent,
  digestView,
  leadText,
  oiWindow,
} from "./smartMoneyDigest";
import { runTgContentCycle } from "./tgContent";

const DAY = 86_400;
// 2026-11-04(周三)14:05 UTC:日报写的是 11-03。
const NOW = Math.floor(Date.UTC(2026, 10, 4, 14, 5) / 1000);
const TODAY = Math.floor(NOW / DAY) * DAY;
const Y = TODAY - DAY;
const BASE = "https://ww.test";
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const W = (n: number) => `0xee${n.toString(16).padStart(38, "0")}`;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
});

function move(o: {
  ts: number;
  wallet: string;
  c: string;
  kind: "open" | "add" | "reduce" | "exit";
  usd: number;
  idx?: number;
  title?: string;
  outcome?: string;
  confirmedAt?: number | null;
}) {
  db.prepare(
    `INSERT INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind,
       size_before, size_after, cost_before, cost_after, price, usd, outcome, title, slug, event_slug,
       end_date, name, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 100, 0, 50, 0.5, ?, ?, ?, '', '', NULL, NULL, ?)`,
  ).run(
    o.ts,
    o.ts - 3600,
    o.wallet,
    o.c,
    o.idx ?? 0,
    o.kind,
    o.usd,
    o.outcome ?? "Yes",
    o.title ?? `Market ${o.c.slice(-2)}`,
    o.kind === "exit" ? (o.confirmedAt === undefined ? o.ts + 3600 : o.confirmedAt) : null,
  );
}

const snapAt = (day: string) => Date.parse(`${day}T01:00:00Z`) / 1000;
function oi(day: string, c: string, value: number, negRisk: number | null = 0) {
  db.prepare(
    "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, ?)",
  ).run(day, c, value, snapAt(day), negRisk);
}
function daily(day: string, c: string, volume: number, title = `Market ${c.slice(-2)}`) {
  db.prepare(
    `INSERT INTO market_daily (day, condition_id, title, slug, event_slug, trades, volume_usd, wallet_count)
     VALUES (?, ?, ?, '', '', 1, ?, 1)`,
  ).run(day, c, title, volume);
}

function comboFill(o: { key: string; combo: string; usd: number; ts: number; pos?: string; wallet?: string; name?: string | null }) {
  db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name, seen_at)
     VALUES (?, 'tx', ?, ?, ?, 'BUY', ?, 0.2, ?, ?, 'A AND B', ?, ?)`,
  ).run(o.key, o.wallet ?? W(9), o.combo, o.pos ?? "yes-1", o.usd * 4.5, o.usd, o.ts, o.name ?? "parlay_pro", o.ts);
}
function combo(id: string, legs: { q: string; outcome: string }[], legsTotal = legs.length) {
  db.prepare(
    `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, first_fetched_at, fetched_at, attempts)
     VALUES (?, ?, 'yes-1', 'no-1', ?, ?, 0)`,
  ).run(id, legsTotal, Y + 100, Y + 100);
  legs.forEach((l, i) =>
    db
      .prepare(
        `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, outcome, question)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, i, `p${i}`, cid(100 + i), l.outcome, l.q),
  );
}

const win = (over: Partial<BigWin>): BigWin => ({
  rank: 1,
  kind: "market",
  wallet: W(1),
  name: "lucky_one",
  pnlUsd: 100_000,
  costUsd: 20_000,
  payoutUsd: 120_000,
  resolvedAt: Y + 20 * 3600,
  conditionId: cid(11),
  eventSlug: "ev",
  title: "Will it rain?",
  ...over,
});
function settledMeta(c: string, winIdx: 0 | 1) {
  db.prepare("INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)").run(
    c,
    JSON.stringify({ conditionId: c, closed: true, umaDisputed: false, outcomePrices: winIdx === 1 ? [0, 1] : [1, 0] }),
    NOW,
  );
}

/** 四段都有东西的一天(11-03)。 */
function seedDay() {
  // 持仓变动:cid(1) Yes 两个钱包新开 / 加仓;cid(2) No 一个钱包清仓(已确认)、一个减仓;
  // 一笔没确认的清仓不算;窗口外一笔不算。
  move({ ts: Y + 3600, wallet: W(1), c: cid(1), kind: "open", usd: 50_000, title: "Fed cuts in Dec?" });
  move({ ts: Y + 7200, wallet: W(2), c: cid(1), kind: "add", usd: 30_000, title: "Fed cuts in Dec?" });
  move({ ts: Y + 7200, wallet: W(3), c: cid(2), idx: 1, kind: "exit", usd: 40_000, outcome: "No" });
  move({ ts: Y + 9000, wallet: W(4), c: cid(2), idx: 1, kind: "reduce", usd: 5_000, outcome: "No" });
  move({ ts: Y + 10_800, wallet: W(5), c: cid(3), kind: "exit", usd: 99_000, confirmedAt: null });
  move({ ts: TODAY + 60, wallet: W(6), c: cid(4), kind: "open", usd: 500_000 });
  // 未平仓量:cid(21) 新钱进场,cid(22) 只是换手。
  oi("2026-11-03", cid(21), 100_000);
  oi("2026-11-04", cid(21), 400_000);
  oi("2026-11-03", cid(22), 50_000);
  oi("2026-11-04", cid(22), 80_000);
  daily("2026-11-03", cid(21), 200_000, "Will BTC close above 100k?");
  daily("2026-11-03", cid(22), 500_000);
  // 组合单:c1 查到腿;c2 更大但腿没查到;窗口外一笔不算。
  combo("c1", [
    { q: "Lakers win", outcome: "Yes" },
    { q: "Over 220.5", outcome: "Over" },
    { q: "Celtics win", outcome: "No" },
    { q: "MVP scores 30+", outcome: "Yes" },
  ]);
  db.prepare("INSERT INTO combos (combo_id, legs_total, attempts) VALUES ('c2', 3, 0)").run();
  comboFill({ key: "f1", combo: "c1", usd: 25_000, ts: Y + 5000 });
  comboFill({ key: "f2", combo: "c2", usd: 40_000, ts: Y + 6000 });
  comboFill({ key: "f3", combo: "c1", usd: 90_000, ts: TODAY + 10 });
  // 大赢家:A 结算前 3 天有告警(赢的那一边)→ 报过;B 没记录 → 没报过;C 组合单不判;
  // D 结算在窗口外。
  const resolvedA = Y + 20 * 3600;
  logBigWinSightings(
    db,
    [
      win({ wallet: W(1), pnlUsd: 120_000, resolvedAt: resolvedA, conditionId: cid(11) }),
      win({ wallet: W(2), name: null, pnlUsd: 80_000, resolvedAt: Y + 10 * 3600, conditionId: cid(12), title: "Will it snow?" }),
      win({ wallet: W(3), kind: "combo", conditionId: null, pnlUsd: 60_000, title: "A AND B" }),
      win({ wallet: W(4), pnlUsd: 999_000, resolvedAt: TODAY + 3600, conditionId: cid(13) }),
    ],
    { period: "day", category: "overall" },
    NOW - 600,
  );
  settledMeta(cid(11), 1);
  settledMeta(cid(12), 0);
  db.prepare("INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'k1', ?, ?)").run(
    JSON.stringify({ proxyWallet: W(1), side: "BUY", conditionId: cid(11), outcomeIndex: 1, price: 0.42, title: "Will it rain?" }),
    resolvedA - 3 * DAY,
  );
}

describe("buildDailyDigest", () => {
  it("空库四段全空,不发", () => {
    const d = buildDailyDigest(db, NOW);
    expect(d).toMatchObject({ fromDay: "2026-11-03", lastDay: "2026-11-03", days: 1, oiPending: false });
    expect(digestHasContent(d)).toBe(false);
  });

  it("持仓变动:按市场的一边合计;没确认的清仓不算、单独数;窗口外的不算", () => {
    seedDay();
    const h = buildDailyDigest(db, NOW).holdings!;
    expect(h).toMatchObject({ moves: 4, wallets: 4, unconfirmedExits: 1 });
    expect(h.byKind).toEqual({
      open: { moves: 1, usd: 50_000 },
      add: { moves: 1, usd: 30_000 },
      reduce: { moves: 1, usd: 5_000 },
      exit: { moves: 1, usd: 40_000 },
    });
    expect(h.added).toEqual([
      { conditionId: cid(1), outcomeIndex: 0, title: "Fed cuts in Dec?", outcome: "Yes", usd: 80_000, wallets: 2, moves: 2 },
    ]);
    expect(h.trimmed.map((s) => [s.conditionId, s.outcomeIndex, s.usd, s.wallets])).toEqual([[cid(2), 1, 45_000, 2]]);
  });

  it("组合单:笔数和金额全算;最大的一笔只从查到腿的里挑", () => {
    seedDay();
    const c = buildDailyDigest(db, NOW).combos!;
    expect(c).toMatchObject({ fills: 2, usd: 65_000 });
    expect(c.largest).toMatchObject({ key: "f1", comboId: "c1", pick: "yes", usd: 25_000, legsTotal: 4, name: "parlay_pro" });
    expect(c.largest!.legs.map((l) => l.question)).toEqual(["Lakers win", "Over 220.5", "Celtics win", "MVP scores 30+"]);
  });

  it("大赢家:结算落在窗口里的才算,照 U7 的回溯标报过 / 没报过 / 组合单不判", () => {
    seedDay();
    const w = buildDailyDigest(db, NOW).winners!;
    expect(w).toMatchObject({ seen: 3, flagged: 1, missed: 1, unconfirmed: 0, notJudged: 1 });
    expect(w.top.map((x) => [x.wallet, x.backtrack?.status ?? null])).toEqual([
      [W(1), "flagged"],
      [W(2), "missed"],
      [W(3), null],
    ]);
    expect(w.top[0].backtrack!.leadSec).toBe(3 * DAY);
  });

  it("某一段读失败只丢那一段", () => {
    seedDay();
    db.exec("DROP TABLE combo_fills");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = buildDailyDigest(db, NOW);
    expect(d.combos).toBeNull();
    expect(d.holdings).not.toBeNull();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("oiWindow", () => {
  function seedPair() {
    const a = "2026-11-03";
    const b = "2026-11-04";
    // 1:新钱(+300k,成交 200k,比值 1.5);2:换手;3:成交不够但涨了 ≥$10k → 新钱;
    // 4、5:负风险盘 / 还不知道 → 不排;6:动静太小;7:撤出。
    for (const [n, v0, v1, nr] of [
      [1, 100_000, 400_000, 0],
      [2, 50_000, 80_000, 0],
      [3, 10_000, 60_000, 0],
      [4, 0, 900_000, 1],
      [5, 0, 900_000, null],
      [6, 10_000, 15_000, 0],
      [7, 300_000, 100_000, 0],
    ] as [number, number, number, number | null][]) {
      oi(a, cid(n), v0, nr);
      oi(b, cid(n), v1, nr);
    }
    daily(a, cid(1), 200_000);
    daily(a, cid(2), 500_000);
    daily(a, cid(6), 6_000);
    daily(a, cid(7), 100_000);
  }

  it("一天的窗口和 /pulse 第 06 页「涨得最多」里读成新钱进场的那几行一致", () => {
    seedPair();
    const mine = oiWindow(db, "2026-11-03", "2026-11-04", 1).oi!;
    const page = buildOiBoard(db, { nowSec: NOW });
    expect(page.day).toBe("2026-11-03");
    const expected = page.rising.filter((r) => r.reading === "new_money").slice(0, 3);
    expect(mine.newMoney.map((r) => [r.conditionId, r.change, r.volumeUsd])).toEqual(
      expected.map((r) => [r.conditionId, r.change, r.volumeUsd]),
    );
    expect(mine.newMoney.map((r) => r.conditionId)).toEqual([cid(1), cid(3)]);
    expect(mine).toMatchObject({ covered: page.covered, netChange: page.netChange, windowOff: false });
  });

  it("两头快照没齐、或那几天的成交还没聚合:pending;一张快照都没有:不提", () => {
    expect(oiWindow(db, "2026-11-03", "2026-11-04", 1)).toEqual({ oi: null, pending: false });
    oi("2026-11-03", cid(1), 100_000);
    expect(oiWindow(db, "2026-11-03", "2026-11-04", 1)).toEqual({ oi: null, pending: true });
    oi("2026-11-04", cid(1), 400_000);
    expect(oiWindow(db, "2026-11-03", "2026-11-04", 1)).toEqual({ oi: null, pending: true });
    daily("2026-11-03", cid(1), 200_000);
    expect(oiWindow(db, "2026-11-03", "2026-11-04", 1).oi?.newMoney).toHaveLength(1);
  });

  it("7 天的窗口:两头相减,成交是这 7 天的合计;快照相隔不像整天时标出来", () => {
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"];
    oi("2026-11-02", cid(1), 100_000);
    db.prepare(
      "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES ('2026-11-09', ?, 700000, ?, 0)",
    ).run(cid(1), snapAt("2026-11-09") + 10 * 3600);
    // 每天成交 100k,合计 700k;增减 600k → 比值 0.86,新钱。
    for (const d of days) daily(d, cid(1), 100_000);
    const r = oiWindow(db, "2026-11-02", "2026-11-09", 7).oi!;
    expect(r.newMoney).toEqual([
      { conditionId: cid(1), title: "Market 01", change: 600_000, changePct: 6, volumeUsd: 700_000 },
    ]);
    expect(r.windowOff).toBe(true);
    // 少一天的聚合就分不出新钱和换手。
    db.prepare("DELETE FROM market_daily WHERE day = '2026-11-05'").run();
    expect(oiWindow(db, "2026-11-02", "2026-11-09", 7)).toEqual({ oi: null, pending: true });
  });
});

describe("buildWeeklyDigest", () => {
  it("截到当天 0 点的 7 个整天", () => {
    const monday = Math.floor(Date.UTC(2026, 10, 9, 13, 5) / 1000);
    move({ ts: Math.floor(Date.UTC(2026, 10, 2, 5) / 1000), wallet: W(1), c: cid(1), kind: "open", usd: 5_000 });
    move({ ts: Math.floor(Date.UTC(2026, 10, 8, 23) / 1000), wallet: W(2), c: cid(1), kind: "add", usd: 7_000 });
    move({ ts: Math.floor(Date.UTC(2026, 10, 9, 1) / 1000), wallet: W(3), c: cid(1), kind: "add", usd: 9_000 });
    const d = buildWeeklyDigest(db, monday);
    expect(d).toMatchObject({ period: "week", days: 7, fromDay: "2026-11-02", lastDay: "2026-11-08" });
    expect(d.holdings!.added[0]).toMatchObject({ usd: 12_000, wallets: 2 });
  });
});

describe("文案", () => {
  it("leadText:两天以上按天,一小时以上按小时", () => {
    expect(leadText(3 * DAY + 5)).toBe("3 天");
    expect(leadText(30 * 3600)).toBe("30 小时");
    expect(leadText(120)).toBe("2 分钟");
  });

  it("Telegram:开头写研究读数,四段都在,标题转义,链接带上站点地址", () => {
    seedDay();
    move({ ts: Y + 100, wallet: W(7), c: cid(5), kind: "open", usd: 1_000_000, title: "A & B <win>?" });
    const html = composeMovesMessage(buildDailyDigest(db, NOW), BASE);
    expect(html.split("\n").slice(0, 2)).toEqual(["🧭 <b>聪明钱动向 2026-11-03</b>（UTC 日）", RESEARCH_LABEL]);
    for (const t of ["持仓变动", "未平仓量新钱进场", "组合单", "大赢家回溯"]) expect(html).toContain(`<b>${t}</b>`);
    expect(html).toContain("A &amp; B &lt;win&gt;?");
    expect(html).not.toContain("<win>");
    expect(html).toContain(`<a href="${BASE}/market/${cid(21)}">Will BTC close above 100k?</a>`);
    expect(html).toContain("本站提前 3 天报过（告警，当时 42¢）");
    expect(html).toContain("结算前本站没报过");
    expect(html).toContain("组合单，不判");
    expect(html).toContain("另有 1 笔清仓还没确认");
    expect(html).toContain("4 条腿的组合单");
    expect(html).toContain("另有 1 条腿");
    expect(html).toContain(RESEARCH_FOOTER);
    for (const p of DIGEST_PAGES) expect(html).toContain(`${BASE}${p.path}`);
    expect(html.length).toBeLessThan(4096);
  });

  it("未平仓量没齐时写明这一段没算;没有站点地址就不带链接", () => {
    move({ ts: Y + 100, wallet: W(1), c: cid(1), kind: "open", usd: 5_000 });
    oi("2026-11-03", cid(21), 100_000);
    const html = composeMovesMessage(buildDailyDigest(db, NOW), "");
    expect(html).toContain("这一天的快照或成交聚合还没齐，这一段没算");
    expect(html).not.toContain("<a ");
  });

  it("纯文本那份:不带链接,每段 2 行,装不下整行停下", () => {
    seedDay();
    const plain = composeMovesPlain(buildDailyDigest(db, NOW));
    expect(plain.startsWith(`【聪明钱动向 · ${RESEARCH_LABEL}】\n2026-11-03（UTC 日）`)).toBe(true);
    expect(plain).not.toMatch(/https?:/);
    expect(plain).not.toContain("<");
    expect(plain.length).toBeLessThanOrEqual(1_300);
    expect(plain.split("\n").at(-1)).toMatch(/^口径：/);
    // 标题很长的一天:整行整行地装,最后一行仍是口径。
    for (let i = 0; i < 40; i++) {
      move({ ts: Y + 200 + i, wallet: W(100 + i), c: cid(200 + i), kind: "open", usd: 10_000 + i, title: "长".repeat(200) });
    }
    db.prepare("DELETE FROM combo_fills").run();
    const long = composeMovesPlain(buildDailyDigest(db, NOW));
    expect(long.length).toBeLessThanOrEqual(1_300);
    expect(long.split("\n").at(-1)).toMatch(/^口径：/);
  });

  it("digestView 的 top 只管每段列几行,统计行不变", () => {
    seedDay();
    const v = digestView(buildDailyDigest(db, NOW), BASE, { top: 1, links: false });
    const winners = v.blocks.find((b) => b.title === "大赢家回溯")!;
    expect(winners.lines).toHaveLength(2);
    expect(JSON.stringify(v)).not.toContain(BASE);
  });
});

describe("出口", () => {
  it("Telegram:14:00 UTC 后发一次;同一天不重发;14:00 前不发;四段全空不发", async () => {
    const sent: string[] = [];
    const moves = async (html: string) => {
      sent.push(html);
    };
    const early = NOW - 2 * 3600;
    expect(await runTgContentCycle({ db, senders: { moves }, publicUrl: BASE, nowSec: NOW })).toBe(0);
    seedDay();
    expect(await runTgContentCycle({ db, senders: { moves }, publicUrl: BASE, nowSec: early })).toBe(0);
    expect(await runTgContentCycle({ db, senders: { moves }, publicUrl: BASE, nowSec: NOW })).toBe(1);
    expect(await runTgContentCycle({ db, senders: { moves }, publicUrl: BASE, nowSec: NOW + 60 })).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("聪明钱动向 2026-11-03");
  });

  it("Discord 和个人规则:moves 一天一条,尾巴是研究读数那句免责,不是信号那句", () => {
    vi.stubEnv("PUBLIC_URL", BASE);
    seedDay();
    const e = listDiscordEvents(db, NOW - 60, NOW).find((x) => x.kind === "moves")!;
    expect(e).toMatchObject({ eventKey: "moves:2026-11-03", emittedAt: TODAY + 14 * 3600, url: `${BASE}/holdings?view=moves` });
    expect(e.content.startsWith(`【聪明钱动向 · ${RESEARCH_LABEL}】`)).toBe(true);
    expect(e.content.endsWith(RESEARCH_FOOTER)).toBe(true);
    expect(e.content).not.toContain(SIGNAL_DISCLAIMER);
    expect(e.content.length).toBeLessThan(1_600);
    expect(e.discordContent).toContain("🧭 **聪明钱动向 · 2026-11-03（UTC 日）**");
    expect(e.discordContent).toContain(RESEARCH_LABEL);
    expect(e.discordContent!.trimEnd().endsWith(RESEARCH_FOOTER)).toBe(true);
    expect(e.discordContent!.length).toBeLessThanOrEqual(1_800);
    // 14:00 之前不出。
    expect(listDiscordEvents(db, NOW - 3 * 3600, NOW - 2 * 3600).some((x) => x.kind === "moves")).toBe(false);
  });

  it("四段全空的日子 Discord 也不出", () => {
    vi.stubEnv("PUBLIC_URL", BASE);
    expect(listDiscordEvents(db, NOW - 60, NOW).some((x) => x.kind === "moves")).toBe(false);
  });
});
