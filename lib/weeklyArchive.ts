import type { DB } from "./db";
import { utcWeekStart } from "./followAnalysis";
import {
  getFollowDisplaySettings,
  isStrategyVisible,
} from "./followDisplaySettings";
import { shadowSql } from "./shadowStrategy";
import { strategyEn } from "./xComposer";
import { buildWeeklyReport, type WeeklyReport } from "./xWeekly";

// 周报存档(下一轮脑暴 W15):每周一把上一周(周一 0 点到下周一 0 点,UTC)的周报成绩单冻结一份,
// 给公开页 /weekly/<周一的日期>、分享图 /api/og/weekly?week=<日期>,Telegram 周报和 X 周报也读它、
// 链到那一页。
//
// 为什么冻结:成绩单本来是发帖那一刻往回数 7 天现算的,同一周在 Telegram、X 和网页上会是三个窗口。
// 冻结以后一周就是一份数,页面是固定地址,搜索引擎收得进去。
//
//   - 周一 01:00 UTC 以后冻上一周(留一小时给周日深夜结算的仓位入账)。
//   - 只存有结算的周:空周没有页面(Telegram 和 X 的空周本来也不发)。
//   - 第一次跑的时候往回补 8 周(仓位表一直留着,补得出来)。
//   - 冻结以后不改:晚到的结算、公开页露出档的调整,都不回头改已经冻上的周。
//   - 一周一行,永久留(PERMANENT_TABLES)。

const WEEK_SEC = 7 * 86_400;
/** 周一 0 点以后多久冻上一周。 */
export const FREEZE_AFTER_SEC = 3600;
/** 第一次跑往回补几周。 */
export const BACKFILL_WEEKS = 8;
/** 存档里列几笔结算(按盈亏绝对值)。 */
export const TOP_POSITIONS = 10;
const MARKER_KEY = "weekly_archive_through";

export function initializeWeeklyArchiveSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS weekly_reports (
      week_start INTEGER PRIMARY KEY,
      frozen_at INTEGER NOT NULL,
      report_json TEXT NOT NULL
    );
  `);
}

export interface WeeklyPosition {
  strategy: string;
  strategyEn: string;
  conditionId: string;
  title: string;
  outcome: string;
  entryPrice: number | null;
  exitPrice: number | null;
  sizeUsd: number;
  pnlUsd: number;
}

export interface WeeklyArchive {
  /** 这一周的周一 0 点(UTC)。 */
  weekStart: number;
  /** 下一周的周一 0 点(不含)。 */
  weekEnd: number;
  frozenAt: number;
  /** 和 Telegram、X 周报同一份成绩单;weekLabel 是「Dec 1–Dec 7」。 */
  report: WeeklyReport;
  /** 这一周盈亏最大(绝对值)的几笔结算。 */
  positions: WeeklyPosition[];
}

export interface WeeklySummary {
  weekStart: number;
  label: string;
  settled: number;
  winRatePct: number | null;
  pnlUsd: number;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const dayLabel = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

/** 地址里的那一段:周一的日期 YYYY-MM-DD。 */
export function weekSlug(weekStart: number): string {
  return new Date(weekStart * 1000).toISOString().slice(0, 10);
}

/** 地址里的日期 → 周一 0 点;不是日期、不是周一的一律 null。 */
export function parseWeekSlug(slug: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slug)) return null;
  const ms = Date.parse(`${slug}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  const sec = ms / 1000;
  if (weekSlug(sec) !== slug || utcWeekStart(sec) !== sec) return null;
  return sec;
}

/** 算一周的存档(不写库)。窗口 [weekStart, weekStart + 7 天)。 */
export function buildWeeklyArchive(
  db: DB,
  weekStart: number,
  nowSec: number,
): WeeklyArchive {
  const weekEnd = weekStart + WEEK_SEC;
  const report = buildWeeklyReport(db, weekEnd);
  const { visibleCodes } = getFollowDisplaySettings(db);
  const rows = db
    .prepare(
      `SELECT s.name AS strategy, p.condition_id AS conditionId, COALESCE(p.title, '') AS title,
              COALESCE(p.outcome, '') AS outcome, p.entry_price AS entryPrice, p.exit_price AS exitPrice,
              COALESCE(p.size_usd, 0) AS sizeUsd, COALESCE(p.realized_pnl, 0) AS pnlUsd
         FROM follow_positions p
         JOIN follow_strategies s ON s.id = p.strategy_id
        WHERE p.status = 'settled' AND p.exit_ts >= ? AND p.exit_ts < ?
          AND ${shadowSql("s")} = 0
        ORDER BY ABS(COALESCE(p.realized_pnl, 0)) DESC, p.id`,
    )
    .all(weekStart, weekEnd) as Omit<WeeklyPosition, "strategyEn">[];
  const positions = rows
    .filter((r) => isStrategyVisible(r.strategy, visibleCodes))
    .slice(0, TOP_POSITIONS)
    .map((r) => ({ ...r, strategyEn: strategyEn(r.strategy) }));
  return {
    weekStart,
    weekEnd,
    frozenAt: nowSec,
    report: {
      ...report,
      weekLabel: `${dayLabel(weekStart)}–${dayLabel(weekEnd - 86_400)}`,
    },
    positions,
  };
}

/**
 * 到点就冻上一周;第一次跑往回补 BACKFILL_WEEKS 周。返回这一次新存了几周。
 * 用 config 里的标记记到哪一周查过,所以每 30 秒调一次也只在周一查一回。
 */
export function freezeWeeklyReports(db: DB, nowSec: number): number {
  const thisMonday = utcWeekStart(nowSec);
  const target =
    nowSec >= thisMonday + FREEZE_AFTER_SEC
      ? thisMonday - WEEK_SEC
      : thisMonday - 2 * WEEK_SEC;
  const marker = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(MARKER_KEY) as { value: string } | undefined;
  const through = marker ? Number(marker.value) : null;
  if (through != null && through >= target) return 0;
  const from =
    through == null
      ? target - (BACKFILL_WEEKS - 1) * WEEK_SEC
      : through + WEEK_SEC;
  let stored = 0;
  const insert = db.prepare(
    "INSERT OR IGNORE INTO weekly_reports(week_start, frozen_at, report_json) VALUES(?, ?, ?)",
  );
  db.transaction(() => {
    for (let w = from; w <= target; w += WEEK_SEC) {
      const a = buildWeeklyArchive(db, w, nowSec);
      if (a.report.settled === 0 || a.report.rows.length === 0) continue;
      stored += insert.run(
        w,
        nowSec,
        JSON.stringify({ report: a.report, positions: a.positions }),
      ).changes;
    }
    db.prepare(
      "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(MARKER_KEY, String(target));
  })();
  return stored;
}

export function getWeeklyArchive(
  db: DB,
  weekStart: number,
): WeeklyArchive | null {
  const row = db
    .prepare(
      "SELECT frozen_at, report_json FROM weekly_reports WHERE week_start = ?",
    )
    .get(weekStart) as { frozen_at: number; report_json: string } | undefined;
  if (!row) return null;
  const body = JSON.parse(row.report_json) as Pick<
    WeeklyArchive,
    "report" | "positions"
  >;
  return {
    weekStart,
    weekEnd: weekStart + WEEK_SEC,
    frozenAt: row.frozen_at,
    ...body,
  };
}

/** 存档里所有的周,新的在前。 */
export function listWeeklyArchives(db: DB): WeeklySummary[] {
  const rows = db
    .prepare(
      "SELECT week_start, report_json FROM weekly_reports ORDER BY week_start DESC",
    )
    .all() as {
    week_start: number;
    report_json: string;
  }[];
  return rows.map((r) => {
    const { report } = JSON.parse(r.report_json) as { report: WeeklyReport };
    return {
      weekStart: r.week_start,
      label: report.weekLabel,
      settled: report.settled,
      winRatePct: report.winRatePct,
      pnlUsd: report.pnlUsd,
    };
  });
}

/** Telegram 和 X 发周报的那一周(周一发的是上一周):有存档就用存档。 */
export function archiveForPost(db: DB, nowSec: number): WeeklyArchive | null {
  return getWeeklyArchive(db, utcWeekStart(nowSec) - WEEK_SEC);
}
