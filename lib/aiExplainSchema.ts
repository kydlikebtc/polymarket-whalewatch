import type { DB } from "./db";

/**
 * AI 解读（Y18，T41，lib/aiExplain.ts）的表，单独一个文件：db.ts 只引这里。
 * - ai_explains：每次调用模型一行（成功、数字核对没过、被拒、出错都记，花费照记），存输入摘要、输出、花费。保留 90 天。
 *   kind = move（大幅异动）| weekly（周报开头）；subject = 市场 condition id 或周一的日期。
 */
export function initializeAiExplainSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_explains(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, subject TEXT NOT NULL, created_at INTEGER NOT NULL, model TEXT NOT NULL, input_digest TEXT NOT NULL, input_summary TEXT NOT NULL, output TEXT, status TEXT NOT NULL, reason TEXT, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_ai_explains_created ON ai_explains(created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_explains_subject ON ai_explains(kind, subject, created_at);
  `);
}
