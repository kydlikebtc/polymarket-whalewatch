import type { DB } from "./db";

// 分段重推的表（R8，读写在 lib/segmentPass.ts）。

/** 停用的规则留多久。 */
export const SEGMENT_RULE_KEEP_DAYS = 400;

export function initializeSegmentSchema(db: DB): void {
  // segment_rules：通过检验、进了「分段优选」的规则。removed_at 空着就是在用；train_json、valid_json 是
  //   启用那一刻前 35 天和后 15 天的成绩，之后不改。
  db.exec(`
    CREATE TABLE IF NOT EXISTS segment_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, rule_json TEXT NOT NULL, train_json TEXT NOT NULL, valid_json TEXT NOT NULL, added_at INTEGER NOT NULL, removed_at INTEGER, removed_reason TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_segment_rules_live ON segment_rules(key) WHERE removed_at IS NULL;
  `);
}
