// 持仓行的 metadata(Y3,2026-12-17)。上游 2026-12-15 起在 /v2/positions 每行加了 `metadata`:
// `module`(v1_ctf / binary / neg_risk / combo / directional)、`module_id`(0–4),directional 盘再带
// `instrument`(kind、index、bucket_count)。PR 金丝雀 12-17 读到 107 行全带 module(binary 2、v1_ctf 105),
// 没有 instrument。
//
// 这一步只读不用:本站认组合单仍靠推断(condition 以 0x03 开头、outcome_index 999 或 outcome 空串,
// 见 lib/polymarket.ts isUnlabeledTrade),这里把两种判断放在一起数,不一致的计数,管理页显示比例。
// 行为切换等读数稳定后另起任务。
//
// 每条 /v2/positions 行都经 lib/dataApiV2.ts positionRowToV1,在那里记一笔(进程内累加,不打库);
// 引擎每轮顺手落盘(内部 60 秒节流,自己吞异常)。表 position_meta_day 一天一行,留 90 天。

import type { DB } from "./db";

export const POSITION_META_KEEP_DAYS = 90;
export const POSITION_META_FLUSH_MS = 60_000;
const SAMPLE_CAP = 5;

export interface PositionMetaCounts {
  rows: number;
  /** 带 metadata 对象的行。 */
  withMeta: number;
  /** 带非空 module 的行。 */
  withModule: number;
  /** metadata 说是组合单(module = combo)的行。 */
  comboByMeta: number;
  /** 本站推断是组合单的行。 */
  comboInferred: number;
  /** 带 module 的行里两种判断不一致的行。 */
  mismatch: number;
  modules: Record<string, number>;
  /** 带 instrument 的行(只有 directional 盘该有)。 */
  withInstrument: number;
  /** 前几行不一致的样本(condition、module、outcome_index、outcome)。 */
  samples: {
    conditionId: string;
    module: string;
    outcomeIndex: unknown;
    outcome: unknown;
  }[];
}

const emptyCounts = (): PositionMetaCounts => ({
  rows: 0,
  withMeta: 0,
  withModule: 0,
  comboByMeta: 0,
  comboInferred: 0,
  mismatch: 0,
  modules: {},
  withInstrument: 0,
  samples: [],
});

const asObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

export interface PositionMetadata {
  module: string | null;
  moduleId: number | null;
  instrument: {
    kind: string | null;
    index: number | null;
    bucketCount: number | null;
  } | null;
}

const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/** 一行 /v2/positions(或改过名的 v1 形状,metadata 键不变)的 metadata;没有就是 null。 */
export function readPositionMetadata(row: unknown): PositionMetadata | null {
  const m = asObj(asObj(row)?.metadata);
  if (!m) return null;
  const ins = asObj(m.instrument);
  return {
    module: strOrNull(m.module),
    moduleId: numOrNull(m.module_id),
    instrument: ins
      ? {
          kind: strOrNull(ins.kind),
          index: numOrNull(ins.index),
          bucketCount: numOrNull(ins.bucket_count),
        }
      : null,
  };
}

/** 本站现在的推断:0x03 开头的 condition、outcome_index 999、或者 outcome 空串,就当组合单。 */
export function inferredComboPosition(row: unknown): boolean {
  const r = asObj(row);
  if (!r) return false;
  const cid = String(r.condition_id ?? r.conditionId ?? "").toLowerCase();
  const idx = r.outcome_index ?? r.outcomeIndex;
  const outcome = r.outcome;
  return (
    cid.startsWith("0x03") ||
    idx === 999 ||
    idx === "999" ||
    (typeof outcome === "string" && outcome.trim() === "")
  );
}

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const pending = new Map<string, PositionMetaCounts>();
let lastFlushMs = 0;

/** 记一行(进程内,不打库)。从不抛。 */
export function notePositionRow(
  row: unknown,
  nowMs: number = Date.now(),
): void {
  try {
    const r = asObj(row);
    if (!r) return;
    const day = utcDay(nowMs);
    let c = pending.get(day);
    if (!c) pending.set(day, (c = emptyCounts()));
    c.rows++;
    const meta = readPositionMetadata(r);
    const inferred = inferredComboPosition(r);
    if (inferred) c.comboInferred++;
    if (!meta) return;
    c.withMeta++;
    if (meta.instrument) c.withInstrument++;
    if (!meta.module) return;
    c.withModule++;
    c.modules[meta.module] = (c.modules[meta.module] ?? 0) + 1;
    const byMeta = meta.module === "combo";
    if (byMeta) c.comboByMeta++;
    if (byMeta !== inferred) {
      c.mismatch++;
      if (c.samples.length < SAMPLE_CAP)
        c.samples.push({
          conditionId: String(r.condition_id ?? r.conditionId ?? ""),
          module: meta.module,
          outcomeIndex: r.outcome_index ?? r.outcomeIndex ?? null,
          outcome: r.outcome ?? null,
        });
    }
  } catch {
    // 记账不能影响读持仓
  }
}

/** 测试用:进程内还没落盘的。 */
export function pendingPositionMeta(): Map<string, PositionMetaCounts> {
  return pending;
}

export function resetPositionMetaForTest(): void {
  pending.clear();
  lastFlushMs = 0;
}

export function initializePositionMetaSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS position_meta_day (
      day TEXT PRIMARY KEY, rows INTEGER NOT NULL DEFAULT 0, with_meta INTEGER NOT NULL DEFAULT 0,
      with_module INTEGER NOT NULL DEFAULT 0, combo_by_meta INTEGER NOT NULL DEFAULT 0,
      combo_inferred INTEGER NOT NULL DEFAULT 0, mismatch INTEGER NOT NULL DEFAULT 0,
      with_instrument INTEGER NOT NULL DEFAULT 0, modules TEXT NOT NULL DEFAULT '{}',
      samples TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL
    );
  `);
}

const parseJson = <T>(s: unknown, fallback: T): T => {
  try {
    return typeof s === "string" ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** 把进程内的计数加到表上(60 秒节流);返回落了几天。自己吞异常。 */
export function maybeFlushPositionMeta(
  db: DB,
  nowMs: number = Date.now(),
  force = false,
): number {
  if (!force && nowMs - lastFlushMs < POSITION_META_FLUSH_MS) return 0;
  lastFlushMs = nowMs;
  if (pending.size === 0) return 0;
  try {
    const days = [...pending.entries()];
    const nowSec = Math.floor(nowMs / 1000);
    const get = db.prepare(
      "SELECT modules, samples FROM position_meta_day WHERE day = ?",
    );
    const up = db.prepare(`
      INSERT INTO position_meta_day (day, rows, with_meta, with_module, combo_by_meta, combo_inferred, mismatch, with_instrument, modules, samples, updated_at)
      VALUES (@day, @rows, @withMeta, @withModule, @comboByMeta, @comboInferred, @mismatch, @withInstrument, @modules, @samples, @at)
      ON CONFLICT(day) DO UPDATE SET rows = rows + @rows, with_meta = with_meta + @withMeta, with_module = with_module + @withModule,
        combo_by_meta = combo_by_meta + @comboByMeta, combo_inferred = combo_inferred + @comboInferred, mismatch = mismatch + @mismatch,
        with_instrument = with_instrument + @withInstrument, modules = @modules, samples = @samples, updated_at = @at`);
    const cutoff = utcDay(nowMs - POSITION_META_KEEP_DAYS * 86_400_000);
    db.transaction(() => {
      for (const [day, c] of days) {
        const prev = get.get(day) as
          | { modules: string; samples: string }
          | undefined;
        const modules = parseJson<Record<string, number>>(prev?.modules, {});
        for (const [k, n] of Object.entries(c.modules))
          modules[k] = (modules[k] ?? 0) + n;
        const samples = [
          ...parseJson<PositionMetaCounts["samples"]>(prev?.samples, []),
          ...c.samples,
        ].slice(0, SAMPLE_CAP);
        up.run({
          day,
          rows: c.rows,
          withMeta: c.withMeta,
          withModule: c.withModule,
          comboByMeta: c.comboByMeta,
          comboInferred: c.comboInferred,
          mismatch: c.mismatch,
          withInstrument: c.withInstrument,
          modules: JSON.stringify(modules),
          samples: JSON.stringify(samples),
          at: nowSec,
        });
      }
      db.prepare("DELETE FROM position_meta_day WHERE day < ?").run(cutoff);
    })();
    pending.clear();
    return days.length;
  } catch (e) {
    console.error("[position-meta] flush failed", e);
    return 0;
  }
}

export interface PositionMetaSummary extends Omit<
  PositionMetaCounts,
  "samples"
> {
  days: number;
  since: string | null;
  /** 不一致占带 module 的行的比例;没有带 module 的行为 null。 */
  mismatchRate: number | null;
  samples: PositionMetaCounts["samples"];
}

/** 近 days 天(含今天)合计。 */
export function readPositionMeta(
  db: DB,
  days = 7,
  nowMs: number = Date.now(),
): PositionMetaSummary {
  const from = utcDay(nowMs - (days - 1) * 86_400_000);
  const rows = db
    .prepare("SELECT * FROM position_meta_day WHERE day >= ? ORDER BY day")
    .all(from) as {
    day: string;
    rows: number;
    with_meta: number;
    with_module: number;
    combo_by_meta: number;
    combo_inferred: number;
    mismatch: number;
    with_instrument: number;
    modules: string;
    samples: string;
  }[];
  const out: PositionMetaSummary = {
    ...emptyCounts(),
    days: rows.length,
    since: rows[0]?.day ?? null,
    mismatchRate: null,
  };
  for (const r of rows) {
    out.rows += r.rows;
    out.withMeta += r.with_meta;
    out.withModule += r.with_module;
    out.comboByMeta += r.combo_by_meta;
    out.comboInferred += r.combo_inferred;
    out.mismatch += r.mismatch;
    out.withInstrument += r.with_instrument;
    for (const [k, n] of Object.entries(
      parseJson<Record<string, number>>(r.modules, {}),
    ))
      out.modules[k] = (out.modules[k] ?? 0) + n;
    for (const s of parseJson<PositionMetaCounts["samples"]>(r.samples, []))
      if (out.samples.length < SAMPLE_CAP) out.samples.push(s);
  }
  out.mismatchRate = out.withModule > 0 ? out.mismatch / out.withModule : null;
  return out;
}
