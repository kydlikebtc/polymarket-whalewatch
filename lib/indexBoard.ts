import type { DB } from "./db";
import { csvField } from "./datasetExport";
import { siteHostFrom } from "./siteDefaults";
import {
  INDEX_BY_SLUG,
  INDEX_DEFS,
  SITE_SCOPE,
  type IndexDef,
  type IndexId,
  type IndexUnit,
} from "./indexLabels";
import {
  dayStartSec,
  indexIsPublic,
  lastFreezableDay,
  readIndexCursor,
  readIndexScopes,
  readIndexSeries,
  utcDay,
} from "./indices";

// 指数页、嵌入卡、数据接口和 CSV 共用的读取层（Y27，T17）。全部只读 index_daily（每天定稿一次、之后不改），
// 零上游。四处读同一个函数，同一天的值在四处逐字相同（阶段 2 验收第 1 条）。
//
// 规则：
//   - 「新钱包押冷门数」的开关（index_fresh_public）关着时，它在这里就不存在：总览不列、详情和接口
//     都当没有这个指数（404）。
//   - 一天没有行就是缺（null），不是 0：那一天上游没读全、没有结算的市场，或者还没到定稿时刻。
//     frozenThrough 说定稿处理到了哪天，调用方据此分清「还没定稿」和「定稿了但没有数」。
//   - 窗口的最后一天是「最晚能定稿的那天」（lib/indices.ts lastFreezableDay），不是今天。

const DAY = 86_400;
/** 详情页最多往回画几天（日线从 2026-11 才开始有）。 */
export const INDEX_DETAIL_MAX_DAYS = 3650;
/** 总览卡上的小走势图画几天。 */
export const INDEX_SPARK_DAYS = 30;

/** 地址里的短名 → 定义；不认识的短名、或者没公开的指数，给 null。 */
export function publicIndexBySlug(db: DB, slug: string): IndexDef | null {
  const def = INDEX_BY_SLUG.get(slug);
  if (!def || !indexIsPublic(db, def.id)) return null;
  return def;
}

/** 现在公开的指数（按 INDEX_DEFS 的顺序）。 */
export function publicIndexDefs(db: DB): IndexDef[] {
  return INDEX_DEFS.filter((d) => indexIsPublic(db, d.id));
}

export interface IndexDayPoint {
  day: string;
  value: number | null;
  parts: Record<string, unknown> | null;
}

/** [from, to] 两天之间（含两头）的每一天。 */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const a = dayStartSec(from);
  const b = dayStartSec(to);
  for (let t = a; t <= b; t += DAY) out.push(utcDay(t));
  return out;
}

/** 一段日子的读数，一天一项，没有行的那天 value、parts 为 null。 */
function densePoints(
  db: DB,
  id: IndexId,
  scope: string,
  from: string,
  to: string,
): (IndexDayPoint & { frozenAt: number | null; version: number | null })[] {
  if (from > to) return [];
  const have = new Map(
    readIndexSeries(db, id, scope, { from, to }).map((p) => [p.day, p]),
  );
  return daysBetween(from, to).map((day) => {
    const p = have.get(day);
    return {
      day,
      value: p ? p.value : null,
      parts: p ? p.parts : null,
      frozenAt: p ? p.frozenAt : null,
      version: p ? p.version : null,
    };
  });
}

const shiftDay = (day: string, n: number) => utcDay(dayStartSec(day) + n * DAY);

/** 第一次有行是哪一天（这个范围）。 */
function firstRowDay(db: DB, id: IndexId, scope: string): string | null {
  return (
    db
      .prepare(
        "SELECT MIN(day) AS d FROM index_daily WHERE index_id = ? AND scope = ?",
      )
      .get(id, scope) as { d: string | null }
  ).d;
}

// ---------------------------------------------------------------- 总览

export interface IndexSummary {
  id: IndexId;
  /** 最近一个有值的天。 */
  latest: IndexDayPoint | null;
  /** latest 前一天的值；前一天没有行是 null（不跨着缺的天比）。 */
  prev: number | null;
  /** 最近 INDEX_SPARK_DAYS 个能定稿的天，一天一个值，缺的是 null。 */
  spark: (number | null)[];
  sparkFrom: string;
  lastFreezable: string;
  frozenThrough: string | null;
  /** 全站范围一共定稿了几天有值、从哪天起。 */
  rows: number;
  firstDay: string | null;
}

function latestRow(db: DB, id: IndexId, scope: string): IndexDayPoint | null {
  const r = db
    .prepare(
      "SELECT day FROM index_daily WHERE index_id = ? AND scope = ? ORDER BY day DESC LIMIT 1",
    )
    .get(id, scope) as { day: string } | undefined;
  if (!r) return null;
  const p = readIndexSeries(db, id, scope, { from: r.day, to: r.day })[0];
  return p ? { day: p.day, value: p.value, parts: p.parts } : null;
}

function prevValue(
  db: DB,
  id: IndexId,
  scope: string,
  day: string,
): number | null {
  const d = shiftDay(day, -1);
  return readIndexSeries(db, id, scope, { from: d, to: d })[0]?.value ?? null;
}

export function readIndexOverview(db: DB, nowSec: number): IndexSummary[] {
  return publicIndexDefs(db).map((def) => {
    const last = lastFreezableDay(def, nowSec);
    const sparkFrom = shiftDay(last, -(INDEX_SPARK_DAYS - 1));
    const latest = latestRow(db, def.id, SITE_SCOPE);
    const agg = db
      .prepare(
        "SELECT COUNT(*) AS n, MIN(day) AS first FROM index_daily WHERE index_id = ? AND scope = ?",
      )
      .get(def.id, SITE_SCOPE) as { n: number; first: string | null };
    return {
      id: def.id,
      latest,
      prev: latest ? prevValue(db, def.id, SITE_SCOPE, latest.day) : null,
      spark: densePoints(db, def.id, SITE_SCOPE, sparkFrom, last).map(
        (p) => p.value,
      ),
      sparkFrom,
      lastFreezable: last,
      frozenThrough: readIndexCursor(db, def.id),
      rows: agg.n,
      firstDay: agg.first,
    };
  });
}

// ---------------------------------------------------------------- 详情

export interface IndexDetail {
  id: IndexId;
  scope: string;
  /** 这个指数有过的范围：site 在最前，品类按名字排。 */
  scopes: string[];
  /** 从这个范围第一次有行的那天到最晚能定稿的那天，一天一项。 */
  points: IndexDayPoint[];
  latest: IndexDayPoint | null;
  prev: number | null;
  lastFreezable: string;
  frozenThrough: string | null;
}

/** 品类范围按名字找（不分大小写）；找不到给 null。site 原样。 */
export function resolveScope(
  db: DB,
  def: IndexDef,
  raw: string | null,
): string | null {
  if (raw == null || raw === "" || raw === SITE_SCOPE) return SITE_SCOPE;
  if (!def.byCategory) return null;
  const want = (raw.startsWith("cat:") ? raw : `cat:${raw}`).toLowerCase();
  return (
    readIndexScopes(db, def.id).find((s) => s.toLowerCase() === want) ?? null
  );
}

export function readIndexDetail(
  db: DB,
  def: IndexDef,
  scope: string,
  nowSec: number,
): IndexDetail {
  const last = lastFreezableDay(def, nowSec);
  const first = firstRowDay(db, def.id, scope);
  const from =
    first == null
      ? last
      : first < shiftDay(last, -(INDEX_DETAIL_MAX_DAYS - 1))
        ? shiftDay(last, -(INDEX_DETAIL_MAX_DAYS - 1))
        : first;
  const points =
    first == null
      ? []
      : densePoints(db, def.id, scope, from, last).map(
          ({ day, value, parts }) => ({ day, value, parts }),
        );
  const latest = latestRow(db, def.id, scope);
  return {
    id: def.id,
    scope,
    scopes: def.byCategory ? readIndexScopes(db, def.id) : [SITE_SCOPE],
    points,
    latest,
    prev: latest ? prevValue(db, def.id, scope, latest.day) : null,
    lastFreezable: last,
    frozenThrough: readIndexCursor(db, def.id),
  };
}

// ---------------------------------------------------------------- 数据接口

/** 接口里一个指数的说明（§23）。 */
export interface DataIndexMeta {
  /** 地址里的短名，比如 smart-buy-share。 */
  slug: string;
  /** 带版本的内部 id，比如 smart_buy_share_v1：口径换版本时换 id。 */
  indexId: IndexId;
  version: number;
  name: string;
  nameEn: string;
  /** share = 0–1 的比例；usd = 美元；count = 笔数。 */
  unit: IndexUnit;
  /** usd 带正负号（净流入）。 */
  signed: boolean;
  /** 值是下限（只数得到前 100 名持有人）。 */
  lowerBound: boolean;
  /** 有品类值（category 参数）。 */
  byCategory: boolean;
  /** 前一天的值在 UTC 几点定稿，「HH:MM」。 */
  freezesAtUtc: string;
  method: string;
  methodEn: string;
}

export interface DataIndexPoint {
  /** UTC 日子，YYYY-MM-DD。 */
  day: string;
  /** 这一天 0 点（UTC，秒）。 */
  ts: number;
  /** 没有行是 null（不是 0）：没读全、没有数，或者还没到定稿时刻（看 frozenThrough）。 */
  value: number | null;
  /** 分项，键见 §23 的表；没有行是 null。 */
  parts: Record<string, unknown> | null;
  /** 哪一刻定稿的；没有行是 null。 */
  frozenAt: number | null;
}

export interface DataIndexHistory {
  index: DataIndexMeta;
  /** site，或者 cat:<品类>。 */
  scope: string;
  /** 这一段的第一天和最后一天（含两头）。最后一天是最晚能定稿的那天。 */
  window: { from: string; to: string };
  /** 定稿处理到了哪一天（含）；还没开始是 null。比它晚的天是「还没定稿」，不是「没有数」。 */
  frozenThrough: string | null;
  /** 这个范围第一次有值是哪一天；还没有是 null。 */
  recordedSince: string | null;
  /** 一天一项，按日子升序。 */
  points: DataIndexPoint[];
}

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export function indexMeta(def: IndexDef): DataIndexMeta {
  return {
    slug: def.slug,
    indexId: def.id,
    version: def.version,
    name: def.name,
    nameEn: def.nameEn,
    unit: def.unit,
    signed: def.signed,
    lowerBound: def.lowerBound,
    byCategory: def.byCategory,
    freezesAtUtc: hhmm(def.freezeAtMin),
    method: def.method,
    methodEn: def.methodEn,
  };
}

export function readIndexHistory(
  db: DB,
  def: IndexDef,
  opts: { scope: string; days: number; nowSec: number },
): DataIndexHistory {
  const to = lastFreezableDay(def, opts.nowSec);
  const from = shiftDay(to, -(opts.days - 1));
  return {
    index: indexMeta(def),
    scope: opts.scope,
    window: { from, to },
    frozenThrough: readIndexCursor(db, def.id),
    recordedSince: firstRowDay(db, def.id, opts.scope),
    points: densePoints(db, def.id, opts.scope, from, to).map((p) => ({
      day: p.day,
      ts: dayStartSec(p.day),
      value: p.value,
      parts: p.parts,
      frozenAt: p.frozenAt,
    })),
  };
}

// ---------------------------------------------------------------- CSV

/** 第一行注释:许可和署名,署名里是本站的主机名(PUBLIC_URL)。 */
export function indexCsvLicenseLine(host: string = siteHostFrom(process.env)): string {
  return `# license: CC BY 4.0 — attribution: WhaleWatch (${host}/indices)`;
}

/**
 * 一个指数的全部定稿行（全部范围）→ CSV。头几行是 `#` 注释（许可、口径、生成时刻），pandas 用
 * comment="#" 读。只列有行的天：缺的天不写成 0，也不写空行。分项按定义里的顺序一列一个，最后一列
 * 是这一行的版本。
 */
export function buildIndexCsv(db: DB, def: IndexDef, nowSec: number): string {
  const rows = db
    .prepare(
      `SELECT day, scope, value, parts, version, frozen_at FROM index_daily
        WHERE index_id = ? ORDER BY day, scope = 'site' DESC, scope`,
    )
    .all(def.id) as {
    day: string;
    scope: string;
    value: number;
    parts: string;
    version: number;
    frozen_at: number;
  }[];
  const keys = def.parts.map((p) => p.key);
  const head = [
    "day_utc",
    "scope",
    "value",
    ...keys.map((k) => `parts_${k}`),
    "version",
    "frozen_at_utc",
  ];
  const lines = [
    indexCsvLicenseLine(),
    `# index: ${def.slug} (${def.id}), ${def.nameEn} / ${def.name}, unit ${def.unit}${def.lowerBound ? ", lower bound" : ""}`,
    `# method: ${def.methodEn}`,
    `# generated_at_utc: ${new Date(nowSec * 1000).toISOString()}`,
    head.join(","),
  ];
  for (const r of rows) {
    let parts: Record<string, unknown> = {};
    try {
      parts = JSON.parse(r.parts) as Record<string, unknown>;
    } catch {
      parts = {};
    }
    const partCell = (k: string) => {
      const v = parts[k];
      return typeof v === "number" ? v : "";
    };
    lines.push(
      [
        r.day,
        r.scope,
        r.value,
        ...keys.map(partCell),
        r.version,
        new Date(r.frozen_at * 1000).toISOString(),
      ]
        .map(csvField)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}
