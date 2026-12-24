import type { DB } from "./db";
import { categoriesForChunked, readGamePhases } from "./gamePhaseRead";
import {
  deriveSegments,
  gradeRule,
  pickRules,
  PINNED_RULE,
  ruleKey,
  ruleLabel,
  SEGMENT_RULES,
  type SegmentRow,
  type SegmentRule,
  type SegmentSample,
  type SegmentStat,
} from "./segmentEdge";
import { SEGMENT_RULE_KEEP_DAYS } from "./segmentSchema";

// 分段重推的读库、落库和每周一轮（R8，检验办法在 lib/segmentEdge.ts）。
//
// 每 7 天用最近 50 天的聪明钱买入重推一次：通过的规则进「分段优选」档，从那一刻起纸面跟单；在用的规则
// 结算满 100 笔、赢的不多于买入价该赢的，就停用。推送开不开是另一回事：这一档和别的新档一样，推送
// 默认关着，要等纸面跟单自己跑出成绩。

export const SEGMENT_RUN_KEY = "segment_last_run";
export const SEGMENT_EVERY_SEC = 7 * 86_400;
/** 在用的规则结算满这么多笔再判要不要停用。 */
export const SEGMENT_REVIEW_MIN = 100;

const DAY = 86_400;

/** 聪明钱买入的样本，按时间从早到晚；只要结算了的。 */
export function readSegmentSamples(
  db: DB,
  fromSec: number,
  toSec: number,
): SegmentSample[] {
  const rows = db
    .prepare(
      `SELECT a.created_at AS ts,
              json_extract(a.payload, '$.price') AS price,
              json_extract(a.payload, '$.size') * json_extract(a.payload, '$.price') AS usd,
              json_extract(a.payload, '$.conditionId') AS cid,
              json_extract(a.payload, '$.outcome') AS outcome,
              json_extract(a.payload, '$.eventSlug') AS eventSlug,
              o.won AS won
         FROM alerts a JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND a.created_at < ? AND +a.type = 'smart'
          AND o.won IS NOT NULL AND json_valid(a.payload)
          AND COALESCE(json_extract(a.payload, '$.side'), 'BUY') = 'BUY'
        ORDER BY a.created_at ASC, a.id ASC`,
    )
    .all(fromSec, toSec) as {
    ts: number;
    price: number | null;
    usd: number | null;
    cid: string | null;
    outcome: string | null;
    eventSlug: string | null;
    won: number;
  }[];
  const ok = rows.filter(
    (r) =>
      r.cid != null &&
      r.outcome != null &&
      typeof r.price === "number" &&
      r.price > 0 &&
      r.price < 1 &&
      typeof r.usd === "number" &&
      r.usd >= SEGMENT_RULES.floorUsd,
  );
  const cats = categoriesForChunked(
    db,
    ok.map((r) => r.eventSlug),
  );
  const phases = readGamePhases(
    db,
    ok.map((r) => ({
      conditionId: r.cid,
      eventSlug: r.eventSlug,
      ts: r.ts,
    })),
    { cats },
  );
  return ok.map((r, i) => ({
    ts: r.ts,
    price: r.price!,
    usd: r.usd!,
    won: r.won === 1,
    category: (r.eventSlug && cats[r.eventSlug]?.category) || null,
    phase: phases[i]?.phase ?? null,
    key: `${r.cid}|${r.outcome}`,
    event: r.eventSlug || r.cid!,
  }));
}

export interface LiveSegment {
  id: number;
  rule: SegmentRule;
  train: SegmentStat;
  valid: SegmentStat;
  addedAt: number;
}

const parse = <T>(s: string): T | null => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};

export function readLiveSegments(db: DB): LiveSegment[] {
  const rows = db
    .prepare(
      `SELECT id, rule_json, train_json, valid_json, added_at FROM segment_rules
        WHERE removed_at IS NULL ORDER BY id`,
    )
    .all() as {
    id: number;
    rule_json: string;
    train_json: string;
    valid_json: string;
    added_at: number;
  }[];
  return rows.flatMap((r) => {
    const rule = parse<SegmentRule>(r.rule_json);
    const train = parse<SegmentStat>(r.train_json);
    const valid = parse<SegmentStat>(r.valid_json);
    return rule && train && valid
      ? [{ id: r.id, rule, train, valid, addedAt: r.added_at }]
      : [];
  });
}

/** 在用的规则，给策略循环每轮读一次。 */
export const liveSegmentRules = (db: DB): SegmentRule[] =>
  readLiveSegments(db).map((s) => s.rule);

export interface SegmentRun {
  at: number;
  from: number;
  samples: number;
  events: number;
  tried: number;
  trainPassed: number;
  passed: number;
  rows: SegmentRow[];
  /** 70–80¢、全部品类：校准页里最先看到的那一段，过不过都列出来。 */
  pinned: SegmentRow;
  added: string[];
  removed: string[];
}

export function readSegmentRun(db: DB): SegmentRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(SEGMENT_RUN_KEY) as { value: string | null } | undefined;
  return row?.value ? parse<SegmentRun>(row.value) : null;
}

/** 重推一次并落库；不到 7 天（或样本读不出来）返回 null。 */
export function runSegmentPass(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  opts: { force?: boolean } = {},
): SegmentRun | null {
  const last = readSegmentRun(db);
  if (!opts.force && last && nowSec - last.at < SEGMENT_EVERY_SEC) return null;
  const mid = nowSec - SEGMENT_RULES.validDays * DAY;
  const from = mid - SEGMENT_RULES.trainDays * DAY;
  const live = readLiveSegments(db);
  const oldest = Math.min(from, ...live.map((l) => l.addedAt));
  const all = readSegmentSamples(db, oldest, nowSec);
  const samples = all.filter((s) => s.ts >= from);

  // 在用的先复查：启用之后的样本单独算。
  const removed: { id: number; rule: SegmentRule; stat: SegmentStat }[] = [];
  const kept: SegmentRule[] = [];
  for (const l of live) {
    const stat = gradeRule(all, l.rule, l.addedAt, nowSec);
    if (stat.n >= SEGMENT_REVIEW_MIN && stat.wins <= stat.implied)
      removed.push({ id: l.id, rule: l.rule, stat });
    else kept.push(l.rule);
  }

  const verdict = deriveSegments(samples, nowSec);
  const gone = new Set(removed.map((r) => ruleKey(r.rule)));
  const added = pickRules(
    verdict.rows.filter((r) => r.pass && !gone.has(r.key)),
    kept,
    samples,
  );
  const pinnedKey = ruleKey(PINNED_RULE);
  const run: SegmentRun = {
    at: nowSec,
    from,
    samples: samples.length,
    events: new Set(samples.map((s) => s.event)).size,
    tried: verdict.tried,
    trainPassed: verdict.trainPassed,
    passed: verdict.passed,
    rows: verdict.rows,
    pinned: verdict.rows.find((r) => r.key === pinnedKey) ?? {
      key: pinnedKey,
      rule: PINNED_RULE,
      train: gradeRule(samples, PINNED_RULE, from, mid),
      valid: gradeRule(samples, PINNED_RULE, mid, nowSec),
      trainPass: false,
      pass: false,
    },
    added: added.map((r) => ruleLabel(r.rule)),
    removed: removed.map((r) => ruleLabel(r.rule)),
  };

  db.transaction(() => {
    const drop = db.prepare(
      "UPDATE segment_rules SET removed_at = ?, removed_reason = ? WHERE id = ? AND removed_at IS NULL",
    );
    for (const r of removed)
      drop.run(
        nowSec,
        `启用后 ${r.stat.n} 笔赢 ${r.stat.wins}，按价该赢 ${r.stat.implied.toFixed(1)}`,
        r.id,
      );
    const ins = db.prepare(
      `INSERT OR IGNORE INTO segment_rules (key, rule_json, train_json, valid_json, added_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const r of added)
      ins.run(
        r.key,
        JSON.stringify(r.rule),
        JSON.stringify(r.train),
        JSON.stringify(r.valid),
        nowSec,
      );
    db.prepare("DELETE FROM segment_rules WHERE removed_at < ?").run(
      nowSec - SEGMENT_RULE_KEEP_DAYS * DAY,
    );
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      SEGMENT_RUN_KEY,
      JSON.stringify(run),
    );
  }).immediate();
  return run;
}

/** 规则有进有出时给运维群的一条消息；没有变化返回 null。 */
export function renderSegmentMessage(run: SegmentRun): string | null {
  if (run.added.length === 0 && run.removed.length === 0) return null;
  const lines = ["🧭 <b>分段重推</b>：「分段优选」档的规则有变化。"];
  for (const l of run.added)
    lines.push(`· 启用：${l}（前 35 天和后 15 天都成立）`);
  for (const l of run.removed)
    lines.push(`· 停用：${l}（启用后没有赢过买入价）`);
  lines.push("只影响纸面跟单，不推送。明细在管理页「阈值重推 → 信号健康度」。");
  return lines.join("\n");
}

export interface SegmentReport {
  rules: typeof SEGMENT_RULES;
  everyDays: number;
  run: SegmentRun | null;
  live: (LiveSegment & { label: string; since: SegmentStat })[];
}

export function loadSegmentReport(db: DB, nowSec: number): SegmentReport {
  const live = readLiveSegments(db);
  const all =
    live.length > 0
      ? readSegmentSamples(db, Math.min(...live.map((l) => l.addedAt)), nowSec)
      : [];
  return {
    rules: SEGMENT_RULES,
    everyDays: SEGMENT_EVERY_SEC / DAY,
    run: readSegmentRun(db),
    live: live.map((l) => ({
      ...l,
      label: ruleLabel(l.rule),
      since: gradeRule(all, l.rule, l.addedAt, nowSec),
    })),
  };
}
