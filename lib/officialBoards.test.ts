import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import type { LeaderboardRow } from "./leaderboard";
import {
  BOARD_ROWS,
  BOARDS_RUN_KEY,
  boardsLogLine,
  boardsNeedWarn,
  readBoardsRun,
  readStoredBoards,
  runBoardsPass,
  type BoardPeriod,
} from "./officialBoards";

const row = (
  rank: number,
  wallet: string,
  over: Partial<LeaderboardRow> = {},
): LeaderboardRow => ({
  rank,
  proxyWallet: wallet,
  userName: "",
  vol: 1000 * rank,
  pnl: 100_000 / rank,
  ...over,
});

const clock = (startSec: number) => {
  let ms = startSec * 1000;
  return {
    nowSec: () => Math.floor(ms / 1000),
    nowMs: () => {
      ms += 250;
      return ms;
    },
  };
};

describe("runBoardsPass", () => {
  it("writes each board it read and records the run", async () => {
    const db = openDb(":memory:");
    const asked: BoardPeriod[] = [];
    const run = await runBoardsPass(db, {
      ...clock(1_800_000_000),
      fetchBoard: async (p) => {
        asked.push(p);
        return [
          row(1, "0xAAA", { userName: "  Whale One  ", pnl: 5000.5 }),
          row(2, "0xbbb", { userName: "", vol: Number.NaN }),
        ];
      },
    });
    expect(asked).toEqual(["day", "week", "month", "all"]);
    expect(run.ok).toEqual(["day", "week", "month", "all"]);
    expect(run.failed).toEqual([]);
    expect(run.rows).toBe(8);
    expect(run.error).toBeNull();
    expect(run.lastOkAt).toBe(1_800_000_000);
    expect(run.ms).toBeGreaterThan(0);
    expect(boardsNeedWarn(run)).toBe(false);
    expect(readBoardsRun(db)).toEqual(run);

    const stored = readStoredBoards(db);
    expect(stored.week).toHaveLength(2);
    expect(stored.week[0]).toMatchObject({
      period: "week",
      rank: 1,
      wallet: "0xaaa",
      name: "Whale One",
      pnl: 5000.5,
      volume: 1000,
    });
    // 名字空白存 NULL,成交不是数存 NULL。
    expect(stored.week[1]).toMatchObject({
      wallet: "0xbbb",
      name: null,
      volume: null,
    });
    expect(stored.week[0].readAt).toBeGreaterThanOrEqual(1_800_000_000);
  });

  it("keeps the previous board when a read fails or comes back empty", async () => {
    const db = openDb(":memory:");
    await runBoardsPass(db, {
      ...clock(1_800_000_000),
      fetchBoard: async () => [row(1, "0xaaa"), row(2, "0xbbb")],
    });
    const run = await runBoardsPass(db, {
      ...clock(1_800_000_600),
      fetchBoard: async (p) => {
        if (p === "day") throw new Error("HTTP 503 from upstream");
        if (p === "week") return [];
        return [row(1, "0xccc")];
      },
    });
    expect(run.ok).toEqual(["month", "all"]);
    expect(run.failed).toEqual(["day", "week"]);
    expect(run.error).toBe("day: HTTP 503 from upstream");
    expect(run.rows).toBe(2);
    expect(run.lastOkAt).toBe(1_800_000_600);
    expect(boardsNeedWarn(run)).toBe(true);
    expect(boardsLogLine(run)).toBe(
      `[boards] 2/4 boards read, 2 rows in ${run.ms} ms; not read: day, week (day: HTTP 503 from upstream)`,
    );

    const stored = readStoredBoards(db);
    // 没读到的两张留着上一份(连同上一份的读数时刻),读到的两张整张换掉。
    expect(stored.day.map((r) => r.wallet)).toEqual(["0xaaa", "0xbbb"]);
    expect(stored.week.map((r) => r.wallet)).toEqual(["0xaaa", "0xbbb"]);
    expect(stored.day[0].readAt).toBe(1_800_000_000);
    expect(stored.month.map((r) => r.wallet)).toEqual(["0xccc"]);
    expect(stored.month[0].readAt).toBe(1_800_000_600);
  });

  it("keeps lastOkAt from the previous run when nothing was read", async () => {
    const db = openDb(":memory:");
    await runBoardsPass(db, {
      ...clock(1_800_000_000),
      fetchBoard: async () => [row(1, "0xaaa")],
    });
    const run = await runBoardsPass(db, {
      ...clock(1_800_003_000),
      fetchBoard: async () => {
        throw new Error("timeout");
      },
    });
    expect(run.ok).toEqual([]);
    expect(run.failed).toHaveLength(4);
    expect(run.lastOkAt).toBe(1_800_000_000);
    expect(readStoredBoards(db).all).toHaveLength(1);
  });

  it("starts with no lastOkAt on a fresh database that cannot read", async () => {
    const db = openDb(":memory:");
    const run = await runBoardsPass(db, {
      ...clock(1_800_000_000),
      fetchBoard: async () => [],
    });
    expect(run.lastOkAt).toBeNull();
    expect(run.error).toBe("day: empty board");
    expect(readBoardsRun(db)?.lastOkAt).toBeNull();
  });

  it("stores at most BOARD_ROWS rows a board", async () => {
    const db = openDb(":memory:");
    const many = Array.from({ length: BOARD_ROWS + 20 }, (_, i) =>
      row(i + 1, `0x${(i + 1).toString(16).padStart(4, "0")}`),
    );
    const run = await runBoardsPass(db, {
      ...clock(1_800_000_000),
      fetchBoard: async () => many,
    });
    expect(run.rows).toBe(4 * BOARD_ROWS);
    expect(readStoredBoards(db).all).toHaveLength(BOARD_ROWS);
  });

  it("orders tied ranks by P/L, then wallet", async () => {
    const db = openDb(":memory:");
    await runBoardsPass(db, {
      ...clock(1_800_000_000),
      fetchBoard: async () => [
        row(2, "0xbbb", { pnl: 10 }),
        row(1, "0xaaa", { pnl: 20 }),
        row(1, "0xccc", { pnl: 30 }),
      ],
    });
    expect(readStoredBoards(db).day.map((r) => r.wallet)).toEqual([
      "0xccc",
      "0xaaa",
      "0xbbb",
    ]);
  });
});

describe("readBoardsRun", () => {
  it("returns null for a missing or malformed record", () => {
    const db = openDb(":memory:");
    expect(readBoardsRun(db)).toBeNull();
    const put = db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
    );
    put.run(BOARDS_RUN_KEY, "{not json");
    expect(readBoardsRun(db)).toBeNull();
    put.run(BOARDS_RUN_KEY, JSON.stringify({ startedAt: 0 }));
    expect(readBoardsRun(db)).toBeNull();
  });

  it("drops unknown periods and coerces odd fields", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      BOARDS_RUN_KEY,
      JSON.stringify({
        startedAt: 1_800_000_000,
        ms: "fast",
        ok: ["day", "year"],
        failed: "week",
        rows: 3,
        error: 42,
        lastOkAt: -1,
      }),
    );
    expect(readBoardsRun(db)).toEqual({
      startedAt: 1_800_000_000,
      ms: 0,
      ok: ["day"],
      failed: [],
      rows: 3,
      error: null,
      lastOkAt: null,
    });
  });
});

describe("boardsLogLine", () => {
  it("reads as one short line when every board was read", () => {
    expect(
      boardsLogLine({
        startedAt: 1,
        ms: 812,
        ok: ["day", "week", "month", "all"],
        failed: [],
        rows: 400,
        error: null,
        lastOkAt: 1,
      }),
    ).toBe("[boards] 4/4 boards read, 400 rows in 812 ms");
  });
});
