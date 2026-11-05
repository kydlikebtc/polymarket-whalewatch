import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { runAccumCycle } from "./accumAlerts";
import { logBigWinSightings } from "./bigWinSightings";
import type { BigWin } from "./bigWinners";
import { openDb, type DB } from "./db";
import { listPersonalEvents, RESEARCH_LABEL } from "./personalEvents";

const NOW = 1_800_000_000;
const SINCE = NOW - 300;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const W = (n: number) => `0xdd${n.toString(16).padStart(38, "0")}`;

let dir: string;
let db: DB;
beforeEach(() => {
  // 每个用例一个库文件:持仓汇总按「库文件 + 快照时刻 + 行数」记一份,内存库会串。
  dir = mkdtempSync(join(tmpdir(), "personal-events-"));
  db = openDb(join(dir, "t.sqlite"));
  vi.stubEnv("PUBLIC_URL", "https://whale.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const kinds = (events: { kind: string }[]) => events.map((e) => e.kind);
const utc = (sec: number) =>
  `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

function move(over: Record<string, unknown> = {}) {
  const r = {
    ts: NOW - 60,
    prev_ts: NOW - 3660,
    wallet: W(1),
    condition_id: cid(1),
    outcome_index: 0,
    kind: "add",
    size_before: 1000,
    size_after: 3000,
    cost_before: 500,
    cost_after: 1600,
    price: 0.56,
    usd: 1120,
    outcome: "Yes",
    title: "Will it rain?",
    slug: "rain",
    event_slug: "weather",
    end_date: null,
    name: "whale1",
    confirmed_at: null,
    ...over,
  };
  db.prepare(
    `INSERT INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, price, usd, outcome, title, slug, event_slug, end_date, name, confirmed_at)
     VALUES (@ts, @prev_ts, @wallet, @condition_id, @outcome_index, @kind, @size_before, @size_after, @cost_before, @cost_after, @price, @usd, @outcome, @title, @slug, @event_slug, @end_date, @name, @confirmed_at)`,
  ).run(r);
}

describe("持仓变动", () => {
  it("新开 / 加仓 / 减仓按快照时刻推;消息头写明是研究读数,带金额、加进来的均价和分类", () => {
    db.prepare("INSERT INTO event_category (event_slug, category) VALUES ('weather', 'climate')").run();
    move();
    move({ ts: NOW - 4000, condition_id: cid(2) }); // 窗口外
    const [e, ...rest] = listPersonalEvents(db, SINCE, NOW);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({
      eventKey: `holding_move:${NOW - 60}:${W(1)}:${cid(1)}:0`,
      kind: "holding_move",
      emittedAt: NOW - 60,
      title: "Will it rain?",
      conditionId: cid(1),
      wallets: [W(1)],
      category: "climate",
      usd: 1120,
      walletCount: 1,
      strategyId: null,
      url: `https://whale.example/market/${cid(1)}`,
    });
    expect(e.content.split("\n")[0]).toBe(`【持仓变动 · ${RESEARCH_LABEL}】`);
    expect(e.content).toContain("whale1 加仓 Yes · 约 $1,120");
    expect(e.content).toContain("股数 1,000 → 3,000 · 这次加进来的均价 55.0¢");
    expect(e.content).toContain("不进战绩");
    expect(e.content).not.toContain("**");
    expect(e.content).toContain(`快照时刻 ${utc(NOW - 60)}`);
  });

  it("Discord 私信那份:头一行加粗、市场名转义、时刻换成本地时间、链接不展开,免责不说「信号」", () => {
    move({ title: "Will *it* rain? [x](https://evil.example)", name: "@everyone" });
    const [e] = listPersonalEvents(db, SINCE, NOW);
    // 纯文本那份不动名字和标题(Telegram 不带 parse_mode)
    expect(e.content).toContain("Will *it* rain?");
    const d = e.discordContent ?? "";
    expect(d.split("\n")[0]).toBe(`**持仓变动 · ${RESEARCH_LABEL}**`);
    expect(d).not.toContain("https://evil.example");
    expect(d).not.toContain("@everyone");
    expect(d).toContain(`快照时刻 <t:${NOW - 60}:f>`);
    expect(d).toContain(`[查看市场](<https://whale.example/market/${cid(1)}>)`);
    expect(d).toContain(`记录 <t:${NOW - 60}:f>`);
    expect(d).toContain("不进战绩 · 非投资建议 · 只读非托管");
    expect(d).not.toContain("模拟信号");
    expect(d.length).toBeLessThanOrEqual(1800);
  });

  it("清仓等确认了才推,事件时刻是确认的那一刻;还没确认的不推", () => {
    move({ kind: "exit", ts: NOW - 3700, size_after: 0, cost_after: 0 }); // 快照在窗口外
    expect(listPersonalEvents(db, SINCE, NOW)).toEqual([]);
    db.prepare("UPDATE smart_position_moves SET confirmed_at = ?").run(NOW - 100);
    const [e] = listPersonalEvents(db, SINCE, NOW);
    expect(e).toMatchObject({
      eventKey: `holding_move:${NOW - 3700}:${W(1)}:${cid(1)}:0`,
      emittedAt: NOW - 100,
    });
    expect(e.content).toContain("whale1 清仓 Yes");
    expect(e.content).toContain("现价约 56.0¢");
    expect(e.content).toContain("确认没有漏读才推");
    // 同一笔在后面的窗口里不会再出来(事件时刻固定在确认那一刻)
    expect(listPersonalEvents(db, NOW + 1, NOW + 600)).toEqual([]);
  });
});

function seedBoard(n: number, sides: { oi: 0 | 1; outcome: string; wallets: number }[]) {
  const ins = db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, size, cost_usd, cur_price, value_usd, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ev', 10000, 4000, 0.5, 5000, ?)`,
  );
  let k = 0;
  for (const s of sides) {
    for (let i = 0; i < s.wallets; i++) {
      ins.run(W(n * 100 + k++), cid(n), s.oi, s.outcome, `Market ${n}`, `m-${n}`, NOW - 600);
    }
  }
}

function change(n: number, at: number, to: string, over: Record<string, unknown> = {}) {
  db.prepare(
    `INSERT INTO settlement_changes (condition_id, at, from_phase, to_phase, verdict, contested, title)
     VALUES (@cid, @at, @from, @to, @verdict, @contested, @title)`,
  ).run({
    cid: cid(n),
    at,
    from: null,
    to,
    verdict: "0",
    contested: 0,
    title: `Market ${n}`,
    ...over,
  });
}

describe("结算进度", () => {
  it("只推挑战期、被质疑、UMA 投票、链上已结算;钱包、金额、人数取持仓榜上这个市场", () => {
    seedBoard(1, [
      { oi: 0, outcome: "Yes", wallets: 3 },
      { oi: 1, outcome: "No", wallets: 1 },
    ]);
    db.prepare(
      `INSERT INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review, expected_at, phase_since, checked_at, next_check_at)
       VALUES (?, 'proposed', 'proposed', '1', 0, 0, ?, ?, ?, ?)`,
    ).run(cid(1), NOW + 7200, NOW - 120, NOW - 120, NOW + 480);
    change(1, NOW - 120, "proposed", { verdict: "1" });
    change(2, NOW - 110, "unknown");
    change(3, NOW - 100, "missing");
    change(4, NOW - 90, "pending");
    const events = listPersonalEvents(db, SINCE, NOW);
    expect(kinds(events)).toEqual(["settlement"]);
    const [e] = events;
    expect(e).toMatchObject({
      eventKey: `settlement:${cid(1)}:${NOW - 120}:proposed`,
      emittedAt: NOW - 120,
      conditionId: cid(1),
      usd: 20_000,
      walletCount: 4,
      title: "Market 1",
    });
    expect(e.wallets).toHaveLength(4);
    expect(e.content.split("\n")[0]).toBe(`【结算进度 · ${RESEARCH_LABEL}】`);
    expect(e.content).toContain("挑战期：已有人提议 No，挑战期内还能被质疑");
    expect(e.content).toContain(`上游预计 ${utc(NOW + 7200)} 结算`);
    expect(e.content).toContain("提议落在持仓榜上人少的那一边");
    expect(e.content).toContain("持仓榜上：Yes 3 个钱包 $15,000 · No 1 个钱包 $5,000");
    expect(e.content).toContain("提议不是结果");
  });

  it("被质疑、UMA 投票、已结算各有各的说法;两边一样多不比;不在榜上的照推、钱包为空", () => {
    seedBoard(1, [
      { oi: 0, outcome: "Yes", wallets: 2 },
      { oi: 1, outcome: "No", wallets: 2 },
    ]);
    change(1, NOW - 200, "challenged", { from: "proposed" });
    change(1, NOW - 150, "disputed", { from: "challenged", verdict: "split" });
    change(9, NOW - 100, "resolved", { from: "disputed", verdict: "0", title: "Gone market" });
    db.prepare("INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)").run(
      cid(9),
      JSON.stringify({ outcomes: ["Up", "Down"] }),
      NOW,
    );
    const [a, b, c] = listPersonalEvents(db, SINCE, NOW);
    expect(a.content).toContain("被质疑：提议（Yes）被质疑了，等有人重新提议");
    expect(a.content).not.toContain("那一边");
    expect(b.content).toContain("UMA 投票：重新提议（五五开）又被质疑");
    expect(c).toMatchObject({ conditionId: cid(9), wallets: [], usd: null, walletCount: null });
    expect(c.content).toContain("链上已结算：Up");
    expect(c.content).toContain("这个市场现在不在持仓榜上");
    expect(c.content).toContain("战绩回填可能晚一些");
    expect(a.content).not.toContain("第一次查到");
  });

  it("第一次查到就已结算的不推;第一次查到就在挑战期的照推,写明是第一次查到", () => {
    change(5, NOW - 100, "resolved");
    change(6, NOW - 90, "proposed");
    const events = listPersonalEvents(db, SINCE, NOW);
    expect(events.map((e) => e.conditionId)).toEqual([cid(6)]);
    expect(events[0].content).toContain("本站第一次查到这个市场时它已经在这一步");
  });
});

function combo(over: { first?: number | null; legs?: { cid: number; slug: string | null }[] } = {}) {
  db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
     VALUES ('k1', '0xtx', ?, '0x03c', '111', 'BUY', 20000, 0.1, 2000, ?, 'A AND B', 'parlayer')`,
  ).run(W(7), NOW - 900);
  db.prepare(
    `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, first_fetched_at, fetched_at)
     VALUES ('0x03c', ?, '111', NULL, ?, ?)`,
  ).run(over.legs?.length ?? 2, over.first === undefined ? NOW - 30 : over.first, NOW - 30);
  const legs = over.legs ?? [
    { cid: 21, slug: "nba" },
    { cid: 22, slug: "nba" },
  ];
  const ins = db.prepare(
    `INSERT INTO combo_legs (combo_id, leg_index, condition_id, outcome, question, event_slug)
     VALUES ('0x03c', ?, ?, 'Yes', ?, ?)`,
  );
  legs.forEach((l, i) => ins.run(i, cid(l.cid), `Leg ${i + 1}?`, l.slug));
}

describe("组合单", () => {
  it("第一次查到腿才推,时刻取成交和查到腿里晚的那个;各条腿的市场都能匹配,同一个分类才算分类", () => {
    db.prepare("INSERT INTO event_category (event_slug, category) VALUES ('nba', 'sports'), ('cpi', 'economy')").run();
    combo();
    const [e] = listPersonalEvents(db, SINCE, NOW);
    expect(e).toMatchObject({
      eventKey: "combo:k1",
      kind: "combo",
      emittedAt: NOW - 30,
      conditionId: null,
      conditionIds: [cid(21), cid(22)],
      wallets: [W(7)],
      usd: 2000,
      category: "sports",
      url: "https://whale.example/combos",
    });
    expect(e.content).toContain("parlayer 买入「全中」那一边 · $2,000 · 这一边赢了赔付 $20,000");
    expect(e.content).toContain("1. Leg 1? — Yes");
    expect(e.content.split("\n")[0]).toBe(`【组合单 · ${RESEARCH_LABEL}】`);
  });

  it("腿早就查到了的组合单:按本站收到这笔成交的时刻推,上游成交时刻早于窗口也不漏", () => {
    combo({ first: NOW - 3 * 86_400 });
    // 没有收到时刻(加列以前的行)就看成交时刻:NOW - 900 在窗口外
    expect(listPersonalEvents(db, SINCE, NOW)).toEqual([]);
    db.prepare("UPDATE combo_fills SET seen_at = ?").run(NOW - 20);
    const [e] = listPersonalEvents(db, SINCE, NOW);
    expect(e).toMatchObject({ eventKey: "combo:k1", emittedAt: NOW - 20 });
    expect(e.content).toContain(`成交时间 ${utc(NOW - 900)}`);
  });

  it("腿还没查到的不推;跨分类的没有分类;多于 5 条腿只列 5 条", () => {
    combo({ first: null });
    expect(listPersonalEvents(db, SINCE, NOW)).toEqual([]);
    db.prepare("DELETE FROM combo_fills").run();
    db.prepare("DELETE FROM combos").run();
    db.prepare("DELETE FROM combo_legs").run();
    db.prepare("INSERT INTO event_category (event_slug, category) VALUES ('nba', 'sports'), ('cpi', 'economy')").run();
    combo({
      legs: [
        { cid: 31, slug: "nba" },
        { cid: 32, slug: "cpi" },
        { cid: 33, slug: null },
        { cid: 34, slug: null },
        { cid: 35, slug: null },
        { cid: 36, slug: null },
      ],
    });
    const [e] = listPersonalEvents(db, SINCE, NOW);
    expect(e.category).toBeNull();
    expect(e.conditionIds).toHaveLength(6);
    expect(e.content).toContain("5. Leg 5?");
    expect(e.content).not.toContain("6. Leg 6?");
    expect(e.content).toContain("另有 1 条腿");
  });
});

const win = (over: Partial<BigWin> = {}): BigWin => ({
  rank: 3,
  kind: "market",
  wallet: W(9),
  name: "lucky",
  pnlUsd: 250_000,
  costUsd: 50_000,
  payoutUsd: 300_000,
  resolvedAt: NOW - 7200,
  conditionId: cid(40),
  eventSlug: "ev40",
  title: "Big market",
  ...over,
});

describe("大赢家", () => {
  it("按第一次看到的时刻推,链到钱包档案;同一笔再被看到不会再推", () => {
    logBigWinSightings(db, [win({ name: "lucky_one" })], { period: "day", category: "overall" }, NOW - 50);
    logBigWinSightings(db, [win()], { period: "week", category: "overall" }, NOW - 10);
    const events = listPersonalEvents(db, SINCE, NOW);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "big_winner",
      emittedAt: NOW - 50,
      conditionId: cid(40),
      wallets: [W(9)],
      usd: 250_000,
      url: `https://whale.example/wallet/${W(9)}`,
    });
    expect(events[0].content).toContain(
      "lucky_one 上了大赢家榜（今天 · 全站，第 3 名）：单笔赢利 $250,000（成本 $50,000 → 结算 $300,000）",
    );
    expect(events[0].content).toContain("运气成分大");
  });
});

describe("拆单累计", () => {
  it("引擎记下那一刻就推:钱包、市场、留存成本、过了哪一档,消息头写明是研究读数", async () => {
    let n = 0;
    const trades = Array.from({ length: 4 }, () => {
      n++;
      return {
        proxyWallet: W(7),
        side: "BUY" as const,
        asset: "tok-7",
        conditionId: cid(7),
        size: 7_000 / 0.4,
        price: 0.4,
        timestamp: NOW - 3600 + n,
        title: "Will it snow?",
        slug: "snow",
        eventSlug: "weather",
        outcome: "Yes",
        outcomeIndex: 0,
        transactionHash: `0x${n.toString(16).padStart(64, "0")}`,
      };
    });
    await runAccumCycle({ db, trades, nowSec: NOW - 30 });
    const events = listPersonalEvents(db, SINCE, NOW);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e).toMatchObject({
      kind: "accumulation",
      emittedAt: NOW - 30,
      conditionId: cid(7),
      wallets: [W(7)],
      walletCount: 1,
      url: `https://whale.example/market/${cid(7)}`,
    });
    expect(e.usd).toBeCloseTo(28_000, 6);
    expect(e.content.split("\n")[0]).toBe(`【拆单累计 · ${RESEARCH_LABEL}】`);
    expect(e.content).toContain("Will it snow? · Yes");
    expect(e.content).toContain("留存成本约 $28,000，过了 $25K 这一档");
    expect(e.content).toContain(`钱包 ${W(7)}`);
  });
});

describe("listPersonalEvents", () => {
  it("四类按时刻排好;一类读失败只丢那一类", () => {
    move({ ts: NOW - 40 });
    logBigWinSightings(db, [win()], { period: "day", category: "overall" }, NOW - 80);
    combo();
    expect(kinds(listPersonalEvents(db, SINCE, NOW))).toEqual(["big_winner", "holding_move", "combo"]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    db.prepare("DROP TABLE combo_legs").run();
    expect(kinds(listPersonalEvents(db, SINCE, NOW))).toEqual(["big_winner", "holding_move"]);
    expect(err).toHaveBeenCalledWith(
      "[notifications] combo events unavailable:",
      expect.any(String),
    );
  });

  it("没配 PUBLIC_URL 就不带链接;窗口最多往回 7 天", () => {
    vi.stubEnv("PUBLIC_URL", "");
    move({ ts: NOW - 8 * 86_400 });
    move({ ts: NOW - 60, condition_id: cid(5) });
    const events = listPersonalEvents(db, 0, NOW);
    expect(events).toHaveLength(1);
    expect(events[0].url).toBeNull();
  });
});
