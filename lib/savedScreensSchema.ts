import type { DB } from "./db";

/**
 * 保存的机会榜筛选(Y23 / T14,2026-12-17,lib/savedScreens.ts)。一个用户一行一条,每人最多 10 条;
 * params 是机会榜顶上全局筛选条的那三样(JSON)。账户删掉时触发器一起删。
 * 单独一个文件:db.ts 只引这里,不引 lib/savedScreens.ts 的读写和校验。
 */
export function initializeSavedScreensSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS saved_screens(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, preset TEXT NOT NULL, params TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_saved_screens_user ON saved_screens(user_id,id);
    CREATE TRIGGER IF NOT EXISTS trg_saved_screens_user_gone AFTER DELETE ON users BEGIN DELETE FROM saved_screens WHERE user_id = OLD.id; END;
  `);
}
