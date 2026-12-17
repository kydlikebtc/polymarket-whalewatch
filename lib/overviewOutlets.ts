import type { DB } from "./db";
import { logSwitch } from "./switchLog";

// 「全站总览外发」这个开关没有单独的配置键：开没开，看有没有没暂停的 Telegram 目标勾了 overview，或者
// 开着的 Discord overview 路由。开关总表（T2）的改动记录在这两处的写入函数外面包一层：写之前、写之后各
// 读一次，变了就记一行。直接查表，不引用 tgTargets / discordConfig（它们反过来要引用这里）。

/** 「开（Telegram 1 · Discord 0）」或者「关」；表读不到（老库、测试库）是 null。 */
export function overviewOutletValue(db: DB): string | null {
  try {
    const rows = db
      .prepare("SELECT kinds FROM tg_targets WHERE paused = 0")
      .all() as { kinds: string | null }[];
    let tg = 0;
    for (const r of rows) {
      try {
        if (JSON.parse(r.kinds ?? "{}")?.overview === true) tg++;
      } catch {
        // 坏的 kinds 按没勾算（tgTargets 的 parseKinds 也是回落默认，默认关）
      }
    }
    const dc = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM discord_routes WHERE kind = 'overview' AND enabled = 1",
        )
        .get() as { n: number }
    ).n;
    return tg + dc > 0 ? `开（Telegram ${tg} · Discord ${dc}）` : "关";
  } catch {
    return null;
  }
}

/** 包一层写入：前后读数不一样就记一行 overview_outlets。 */
export function trackOverviewOutlets<T>(db: DB, write: () => T): T {
  const before = overviewOutletValue(db);
  const out = write();
  const after = overviewOutletValue(db);
  if (before != null && after != null)
    logSwitch(db, "overview_outlets", before, after);
  return out;
}
