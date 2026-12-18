import type { DB } from "./db";

/**
 * 钱包关注夹（Y17，T40，lib/walletGroups.ts）的表，单独一个文件：db.ts 只引这里。
 * - user_wallet_groups：用户自建的钱包分组，每人最多 5 组。public = 1 时 share_token 的链接谁都能看（只读），
 *   默认关；每次打开分享都换一个新 token，关掉后旧链接失效。
 * - user_wallet_group_members：组里的钱包（小写），每组最多 50 个。
 * 账户删掉时分组一起删，分组删掉时成员一起删（触发器）。都是用户自己的设置，永久保留。
 */
export function initializeWalletGroupsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_wallet_groups(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, public INTEGER NOT NULL DEFAULT 0, share_token TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_user_wallet_groups_user ON user_wallet_groups(user_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_user_wallet_groups_token ON user_wallet_groups(share_token) WHERE share_token IS NOT NULL;
    CREATE TABLE IF NOT EXISTS user_wallet_group_members(group_id INTEGER NOT NULL, wallet TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY(group_id, wallet)) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS trg_user_wallet_groups_user_gone AFTER DELETE ON users BEGIN DELETE FROM user_wallet_groups WHERE user_id = OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS trg_user_wallet_group_members_group_gone AFTER DELETE ON user_wallet_groups BEGIN DELETE FROM user_wallet_group_members WHERE group_id = OLD.id; END;
  `);
}
