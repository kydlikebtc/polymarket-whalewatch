import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  DEFAULT_FOLLOW_DISPLAY,
  setFollowDisplaySettings,
} from "./followDisplaySettings";
import {
  BACKFILL_WEEKS,
  FREEZE_AFTER_SEC,
  TOP_POSITIONS,
  archiveForPost,
  buildWeeklyArchive,
  freezeWeeklyReports,
  getWeeklyArchive,
  listWeeklyArchives,
  parseWeekSlug,
  weekSlug,
} from "./weeklyArchive";

const DAY = 86_400;
const WEEK = 7 * DAY;
// 2026-08-10 和 2026-08-17 都是周一。
const AUG10 = Date.UTC(2026, 7, 10) / 1000;
const AUG17 = AUG10 + WEEK;

let seq = 0;
function seedPosition(
  db: DB,
  strategyName: string,
  pnl: number,
  exitTs: number,
  sizeUsd = 500,
) {
  const s = db
    .prepare("SELECT id FROM follow_strategies WHERE name = ?")
    .get(strategyName) as { id: number } | undefined;
  if (!s) throw new Error(`no seed strategy ${strategyName}`);
  seq += 1;
  db.prepare(
    `INSERT INTO follow_positions (strategy_id, condition_id, outcome, title, entry_ts, entry_price, size_usd, shares, status, exit_ts, exit_price, realized_pnl)
     VALUES (?, ?, 'Yes', ?, ?, 0.5, ?, ?, 'settled', ?, 1, ?)`,
  ).run(
    s.id,
    `0xfake${seq}`,
    `Market ${seq}`,
    exitTs - 3600,
    sizeUsd,
    sizeUsd / 0.5,
    exitTs,
    pnl,
  );
}

describe("weekSlug / parseWeekSlug", () => {
  it("周一的日期来回一致,别的一律 null", () => {
    expect(weekSlug(AUG10)).toBe("2026-08-10");
    expect(parseWeekSlug("2026-08-10")).toBe(AUG10);
    expect(parseWeekSlug("2026-08-11")).toBeNull(); // 周二
    expect(parseWeekSlug("2026-02-30")).toBeNull(); // 不存在的日子
    expect(parseWeekSlug("2026-8-10")).toBeNull();
    expect(parseWeekSlug("latest")).toBeNull();
    expect(parseWeekSlug("2026-08-10T00:00")).toBeNull();
  });
});

describe("buildWeeklyArchive", () => {
  it("窗口是周一 0 点到下周一 0 点,标签是周一到周日", () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, AUG10 + 2 * DAY);
    seedPosition(db, "超级巨鲸", -250, AUG17 - 1);
    seedPosition(db, "巨鲸", 999, AUG17); // 下一周
    seedPosition(db, "巨鲸", 50, AUG10 - 1); // 上一周
    const a = buildWeeklyArchive(db, AUG10, AUG17 + 3600);
    expect(a.weekStart).toBe(AUG10);
    expect(a.weekEnd).toBe(AUG17);
    expect(a.frozenAt).toBe(AUG17 + 3600);
    expect(a.report.weekLabel).toBe("Aug 10–Aug 16");
    expect(a.report.settled).toBe(2);
    expect(a.report.pnlUsd).toBeCloseTo(-150, 6);
    // 按盈亏绝对值排。
    expect(a.positions.map((p) => [p.strategy, p.pnlUsd])).toEqual([
      ["超级巨鲸", -250],
      ["巨鲸", 100],
    ]);
    expect(a.positions[0]).toMatchObject({
      strategyEn: "Mega Whale",
      outcome: "Yes",
      sizeUsd: 500,
    });
    db.close();
  });

  it("未露出的档和影子档的仓位不进列表,也不进成绩单;最多列 TOP_POSITIONS 笔", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < TOP_POSITIONS + 3; i++)
      seedPosition(db, "巨鲸", 10 + i, AUG10 + DAY + i);
    seedPosition(db, "同批新钱包", 5_000, AUG10 + DAY);
    seedPosition(db, "超级巨鲸", 4_000, AUG10 + DAY);
    setFollowDisplaySettings(db, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: ["whale_follow", "mega_whale"],
    });
    db.prepare(
      `UPDATE follow_strategies SET params_json = json_set(COALESCE(params_json, '{}'), '$.shadow', json('true'))
        WHERE name = '超级巨鲸'`,
    ).run();
    const a = buildWeeklyArchive(db, AUG10, AUG17 + 3600);
    expect(a.positions).toHaveLength(TOP_POSITIONS);
    expect(new Set(a.positions.map((p) => p.strategy))).toEqual(
      new Set(["巨鲸"]),
    );
    expect(a.positions[0].pnlUsd).toBe(10 + TOP_POSITIONS + 2);
    expect(a.report.settled).toBe(TOP_POSITIONS + 3);
    db.close();
  });
});

describe("freezeWeeklyReports", () => {
  it("周一 01:00 以前冻上上周,以后冻上周;冻过的周不再改", () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, AUG10 + DAY); // 8-10 那周
    seedPosition(db, "巨鲸", 40, AUG10 - 2 * DAY); // 8-03 那周
    // 周一 00:30:上一周的周日深夜结算可能还没入账,先只冻 8-03 那周。
    expect(freezeWeeklyReports(db, AUG17 + 1800)).toBe(1);
    expect(getWeeklyArchive(db, AUG10 - WEEK)?.report.settled).toBe(1);
    expect(getWeeklyArchive(db, AUG10)).toBeNull();
    // 同一小时再调:标记挡住,不再查。
    expect(freezeWeeklyReports(db, AUG17 + 1900)).toBe(0);

    // 01:00 一到冻 8-10 那周。
    expect(freezeWeeklyReports(db, AUG17 + FREEZE_AFTER_SEC)).toBe(1);
    const frozen = getWeeklyArchive(db, AUG10);
    expect(frozen?.report.settled).toBe(1);
    expect(frozen?.frozenAt).toBe(AUG17 + FREEZE_AFTER_SEC);

    // 晚到的结算不回头改已经冻上的周。
    seedPosition(db, "巨鲸", 70, AUG10 + 3 * DAY);
    seedPosition(db, "巨鲸", 30, AUG17 + DAY); // 8-17 那周
    expect(freezeWeeklyReports(db, AUG17 + WEEK + FREEZE_AFTER_SEC)).toBe(1);
    expect(getWeeklyArchive(db, AUG10)).toEqual(frozen);
    expect(
      listWeeklyArchives(db).map((w) => [
        weekSlug(w.weekStart),
        w.settled,
        w.pnlUsd,
      ]),
    ).toEqual([
      ["2026-08-17", 1, 30],
      ["2026-08-10", 1, 100],
      ["2026-08-03", 1, 40],
    ]);
    db.close();
  });

  it("第一次跑往回补 BACKFILL_WEEKS 周,空周不存", () => {
    const db = openDb(":memory:");
    const target = AUG10; // 8-17 01:00 以后冻的是 8-10 那周
    const oldest = target - (BACKFILL_WEEKS - 1) * WEEK;
    seedPosition(db, "巨鲸", 10, oldest + DAY);
    seedPosition(db, "巨鲸", 20, oldest - WEEK + DAY); // 补不到
    seedPosition(db, "巨鲸", 30, target - 2 * WEEK + DAY);
    expect(freezeWeeklyReports(db, AUG17 + 2 * 3600)).toBe(2);
    expect(listWeeklyArchives(db).map((w) => w.weekStart)).toEqual([
      target - 2 * WEEK,
      oldest,
    ]);
    // 之后每周只看新的一周:更早的仓位再多也不补。
    seedPosition(db, "巨鲸", 50, oldest - 2 * WEEK);
    expect(freezeWeeklyReports(db, AUG17 + WEEK + 2 * 3600)).toBe(0);
    expect(listWeeklyArchives(db)).toHaveLength(2);
    db.close();
  });

  it("空库也记下标记,不会每 30 秒补一遍", () => {
    const db = openDb(":memory:");
    expect(freezeWeeklyReports(db, AUG17 + 2 * 3600)).toBe(0);
    const marker = db
      .prepare("SELECT value FROM config WHERE key = 'weekly_archive_through'")
      .get() as {
      value: string;
    };
    expect(Number(marker.value)).toBe(AUG10);
    db.close();
  });
});

describe("archiveForPost", () => {
  it("周一发的周报读上一周的存档;没存档给 null", () => {
    const db = openDb(":memory:");
    const monday13 = AUG17 + 13 * 3600;
    expect(archiveForPost(db, monday13)).toBeNull();
    seedPosition(db, "巨鲸", 100, AUG10 + DAY);
    freezeWeeklyReports(db, AUG17 + FREEZE_AFTER_SEC);
    expect(archiveForPost(db, monday13)?.weekStart).toBe(AUG10);
    db.close();
  });
});
