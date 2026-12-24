import type { DB } from "./db";
import { FIRST_HOUR_KEY } from "./seriesRollup";

const DAY_SEC = 86_400;

/**
 * 这个部署是不是还在第一天（下一轮优化 R16）：行情快照第一次卷成小时线的那个小时离现在不到一天，
 * 或者一个小时都还没卷过。首页据此说明哪些数字还读不出来。
 */
export function isFirstDay(db: DB, nowSec: number): boolean {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(FIRST_HOUR_KEY) as { value: string | null } | undefined;
  const first = Number(row?.value ?? NaN);
  return !(first > 0 && nowSec - first >= DAY_SEC);
}
