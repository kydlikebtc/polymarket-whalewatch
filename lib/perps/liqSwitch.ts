import type { DB } from "../db";

// 永续爆仓提醒（Z7）的站点开关，单独一个文件：爆仓页的读数（./liqBoard.ts，board.ts 引它）也要知道开没开，
// 而 ./liqChannel.ts 引 board.ts，从那边引会成环。

export const PERPS_LIQ_KEY = "perps_liq_alerts";
export const PERPS_LIQ_ON_AT_KEY = "perps_liq_on_at";

function configValue(db: DB, key: string): string | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

/** 站点开关，默认关。 */
export function getPerpsLiqAlerts(db: DB): boolean {
  return configValue(db, PERPS_LIQ_KEY) === "1";
}

/** 开关最近一次打开的时刻；没开过是 null。 */
export function perpsLiqOnAt(db: DB): number | null {
  const v = Number(configValue(db, PERPS_LIQ_ON_AT_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
}
