import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BigWin } from "./bigWinners";
import {
  BIG_WIN_KEEP_DAYS,
  BIG_WIN_REFRESH_MIN,
  bigWinnersWanted,
  loadBigWinSightings,
  logBigWinSightings,
  refreshBigWinSightings,
  winSightingKey,
} from "./bigWinSightings";
import { openDb, type DB } from "./db";
import { addTarget, setPaused } from "./tgTargets";
import { DEFAULT_X_KINDS, setXKindSwitches } from "./xSettings";

const NOW = 1_800_000_000;
const W = (n: number) => `0xee${n.toString(16).padStart(38, "0")}`;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const win = (over: Partial<BigWin> = {}): BigWin => ({
  rank: 1,
  kind: "market",
  wallet: W(1),
  name: "lucky",
  pnlUsd: 100_000,
  costUsd: 20_000,
  payoutUsd: 120_000,
  resolvedAt: NOW - 3600,
  conditionId: cid(1),
  eventSlug: "ev1",
  title: "Market 1",
  ...over,
});

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function rule(kinds: string[], active = 1) {
  db.prepare(
    `INSERT INTO watch_rules (owner_user_id, definition, active, created_at, starts_at)
     VALUES (1, ?, ?, ?, ?)`,
  ).run(JSON.stringify({ name: "r", kinds }), active, NOW, NOW);
}

describe("winSightingKey", () => {
  it("同一笔在不同榜上是同一个键;组合单没有市场 id,用标题;钱包大小写不算", () => {
    expect(winSightingKey(win())).toBe(winSightingKey(win({ rank: 7, wallet: W(1).toUpperCase().replace("0X", "0x") })));
    expect(winSightingKey(win({ kind: "combo", conditionId: null, title: "A AND B" }))).toBe(
      `${W(1)}:combo:A AND B:${NOW - 3600}`,
    );
    expect(winSightingKey(win({ resolvedAt: NOW - 60 }))).not.toBe(winSightingKey(win()));
  });
});

describe("logBigWinSightings / loadBigWinSightings", () => {
  it("第一次看到的时刻、那一份榜和名次都不改;返回新记的条数;按看到的时刻取", () => {
    expect(logBigWinSightings(db, [win(), win({ wallet: W(2), rank: 2 })], { period: "day", category: "overall" }, NOW - 100)).toBe(2);
    // 本周榜上又看到第一笔(名次不同),再加一笔新的
    expect(
      logBigWinSightings(db, [win({ rank: 5 }), win({ wallet: W(3), rank: 6 })], { period: "week", category: "overall" }, NOW - 10),
    ).toBe(1);
    const all = loadBigWinSightings(db, 0, NOW);
    expect(all.map((s) => [s.wallet, s.board, s.rank, s.firstSeenAt])).toEqual([
      [W(1), "day:overall", 1, NOW - 100],
      [W(2), "day:overall", 2, NOW - 100],
      [W(3), "week:overall", 6, NOW - 10],
    ]);
    expect(all[0]).toMatchObject({
      winKey: winSightingKey(win()),
      kind: "market",
      conditionId: cid(1),
      eventSlug: "ev1",
      title: "Market 1",
      name: "lucky",
      pnlUsd: 100_000,
      costUsd: 20_000,
      payoutUsd: 120_000,
      resolvedAt: NOW - 3600,
    });
    expect(loadBigWinSightings(db, NOW - 50, NOW).map((s) => s.wallet)).toEqual([W(3)]);
  });

  it(`留 ${BIG_WIN_KEEP_DAYS} 天:更早第一次看到的顺手删掉`, () => {
    logBigWinSightings(db, [win()], { period: "day", category: "overall" }, NOW - BIG_WIN_KEEP_DAYS * 86_400 - 1);
    logBigWinSightings(db, [win({ wallet: W(2) })], { period: "day", category: "overall" }, NOW);
    expect(loadBigWinSightings(db, 0, NOW).map((s) => s.wallet)).toEqual([W(2)]);
  });
});

describe("bigWinnersWanted", () => {
  it("只看生效的规则;坏的定义不算", () => {
    expect(bigWinnersWanted(db)).toBe(false);
    rule(["large", "big_winner"], 0);
    rule(["consensus"]);
    db.prepare(
      `INSERT INTO watch_rules (owner_user_id, definition, active, created_at, starts_at)
       VALUES (1, 'not json', 1, ?, ?)`,
    ).run(NOW, NOW);
    expect(bigWinnersWanted(db)).toBe(false);
    rule(["big_winner"]);
    expect(bigWinnersWanted(db)).toBe(true);
  });

  // 每日聪明钱动向(N2)有一段大赢家回溯,也从这张表取:它的出口开着就要取数。
  it("订了每日聪明钱动向的个人规则也算", () => {
    rule(["moves"]);
    expect(bigWinnersWanted(db)).toBe(true);
  });

  it("Telegram:没暂停、勾了聪明钱动向的目标才算", () => {
    const id = addTarget(db, { label: "群", botToken: "1:abc", chatId: "-100", kinds: { large: true } });
    expect(bigWinnersWanted(db)).toBe(false);
    const on = addTarget(db, { label: "动向", botToken: "1:abc", chatId: "-200", kinds: { moves: true } });
    expect(bigWinnersWanted(db)).toBe(true);
    setPaused(db, on, true);
    expect(bigWinnersWanted(db)).toBe(false);
    db.prepare("UPDATE tg_targets SET kinds = 'not json' WHERE id = ?").run(id);
    expect(bigWinnersWanted(db)).toBe(false);
  });

  it("Discord:启用的聪明钱动向路由、频道没暂停才算(建好时是关的)", () => {
    const target = Number(
      db
        .prepare(
          `INSERT INTO discord_targets (label, guild_id, channel_id, audience, paused, created_at)
           VALUES ('简报', '111111111111111111', '222222222222222222', 'public', 0, ?)`,
        )
        .run(NOW).lastInsertRowid,
    );
    const route = (kind: string, enabled: number) =>
      db
        .prepare("INSERT INTO discord_routes (target_id, kind, enabled, created_at) VALUES (?, ?, ?, ?)")
        .run(target, kind, enabled, NOW);
    route("pulse", 1);
    route("moves", 0);
    expect(bigWinnersWanted(db)).toBe(false);
    db.prepare("UPDATE discord_routes SET enabled = 1 WHERE kind = 'moves'").run();
    expect(bigWinnersWanted(db)).toBe(true);
    db.prepare("UPDATE discord_targets SET paused = 1 WHERE id = ?").run(target);
    expect(bigWinnersWanted(db)).toBe(false);
  });

  it("X:周报和第二张图都开着才算", () => {
    expect(DEFAULT_X_KINDS.weekly).toBe(true);
    expect(bigWinnersWanted(db)).toBe(false);
    setXKindSwitches(db, { ...DEFAULT_X_KINDS, weeklyMoves: true });
    expect(bigWinnersWanted(db)).toBe(true);
    setXKindSwitches(db, { ...DEFAULT_X_KINDS, weekly: false, weeklyMoves: true });
    expect(bigWinnersWanted(db)).toBe(false);
  });
});

describe("refreshBigWinSightings", () => {
  it("没人订就一个请求都不打", async () => {
    const fetcher = vi.fn();
    expect(await refreshBigWinSightings(db, { nowSec: NOW, fetcher })).toEqual({ status: "skipped", reason: "no_rule" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it(`有人订:取「今天 · 全站」记下,窗口外的旧行不记;${BIG_WIN_REFRESH_MIN} 分钟内不再取;失败也隔这么久`, async () => {
    rule(["big_winner"]);
    const fetcher = vi.fn(async () => [win(), win({ wallet: W(2), resolvedAt: NOW - 9 * 86_400 })]);
    expect(await refreshBigWinSightings(db, { nowSec: NOW, fetcher })).toEqual({ status: "ok", wins: 1, added: 1 });
    expect(fetcher).toHaveBeenCalledWith("day", "overall");
    expect(loadBigWinSightings(db, 0, NOW).map((s) => [s.wallet, s.board])).toEqual([[W(1), "day:overall"]]);

    expect(await refreshBigWinSightings(db, { nowSec: NOW + BIG_WIN_REFRESH_MIN * 60 - 1, fetcher })).toEqual({
      status: "skipped",
      reason: "not_due",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const down = vi.fn(async () => {
      throw new Error("biggest-winners 503");
    });
    expect(await refreshBigWinSightings(db, { nowSec: NOW + BIG_WIN_REFRESH_MIN * 60, fetcher: down })).toEqual({
      status: "failed",
      error: "biggest-winners 503",
    });
    expect(await refreshBigWinSightings(db, { nowSec: NOW + BIG_WIN_REFRESH_MIN * 60 + 60, fetcher })).toEqual({
      status: "skipped",
      reason: "not_due",
    });
  });
});
