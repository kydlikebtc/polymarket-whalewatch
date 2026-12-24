import type { DB } from "./db";

// 提醒延迟量测（Y25，T8，2026-12-17）：从成交到读者收到提醒实际要多久。先量，不改采集方式。
//
// 每发出去一条提醒（发送成功那一刻）记一行 alert_latency：成交时间（上游只精确到秒）、引擎读到的
// 时间、出口、发出的时间。延迟拆两段：成交到读到（上游和轮询），读到到发出（富化、限速、排队）。
// 写入点：
// - Telegram 逐笔大额 / 聪明钱提醒：lib/alertEngine.ts，一组成交一条消息，成交时间取这一组最后一笔
//   （和消息里「成交于 N 前」同一个口径），读到时间取这一轮读完成交流的那一刻。
// - Telegram 合单首发：lib/orders/delivery.ts，成交时间取发出时合单的末笔，读到时间取这一轮的时刻。
// - Discord：lib/discordDelivery.ts，成交时间是事件的 emittedAt，读到时间是入队时间。有延迟的路由
//   （到期时间晚于入队）记 delayed = 1，读数里单独一行，不混进实时出口。
//
// 记一行失败只打日志，不影响投递。保留 90 天（lib/storageLedger.ts）。

export const ALERT_LATENCY_KEEP_DAYS = 90;
/** 读数默认看最近几天。 */
export const ALERT_LATENCY_WINDOW_DAYS = 7;

export type LatencyKind = "large" | "smart" | "order";
export type LatencyOutlet = "telegram" | "discord";

export interface LatencyRow {
  alertId?: number | null;
  /** 同一条提醒在同一个出口只记一次。 */
  alertKey: string;
  kind: LatencyKind;
  outlet: LatencyOutlet;
  tradeTs: number;
  seenAt: number | null;
  sentAt: number;
  delayed?: boolean;
}

export function initializeAlertLatencySchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS alert_latency (id INTEGER PRIMARY KEY AUTOINCREMENT, alert_id INTEGER, alert_key TEXT NOT NULL, kind TEXT NOT NULL, outlet TEXT NOT NULL, trade_ts INTEGER NOT NULL, seen_at INTEGER, sent_at INTEGER NOT NULL, delayed INTEGER NOT NULL DEFAULT 0, UNIQUE (alert_key, outlet));
    CREATE INDEX IF NOT EXISTS idx_alert_latency_sent ON alert_latency (sent_at);
  `);
}

/** 记一行；同一条提醒同一个出口第二次不记。从不抛错。 */
export function recordLatency(db: DB, r: LatencyRow): void {
  try {
    if (!Number.isFinite(r.tradeTs) || !Number.isFinite(r.sentAt)) return;
    db.prepare(
      `INSERT OR IGNORE INTO alert_latency (alert_id, alert_key, kind, outlet, trade_ts, seen_at, sent_at, delayed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      r.alertId ?? null,
      r.alertKey,
      r.kind,
      r.outlet,
      Math.floor(r.tradeTs),
      r.seenAt == null ? null : Math.floor(r.seenAt),
      Math.floor(r.sentAt),
      r.delayed ? 1 : 0,
    );
  } catch (e) {
    console.error(
      "[alert-latency] record failed:",
      e instanceof Error ? e.message : e,
    );
  }
}

export function pruneAlertLatency(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM alert_latency WHERE sent_at < ?")
    .run(nowSec - ALERT_LATENCY_KEEP_DAYS * 86_400).changes;
}

/** 分位数（最近秩，p 在 0–1）；空数组 null。 */
export function quantile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const i = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1),
  );
  return sorted[i];
}

export interface LatencyStat {
  n: number;
  /** 成交到发出，秒。 */
  totalP50: number | null;
  totalP90: number | null;
  /** 成交到读到（只算有读到时间的行）。 */
  readP50: number | null;
  /** 读到到发出。 */
  sendP50: number | null;
}

export interface LatencyLine extends LatencyStat {
  /** large / smart / order，延迟档那一行是 delayed。 */
  key: LatencyKind | "delayed";
  label: string;
  /** 近 24 小时的同一行：改了采集以后不用等一整周就能看出变没变快。 */
  day: LatencyStat;
}

export interface LatencyReport {
  days: number;
  since: number;
  /** 实时出口按三类分开，再加延迟档一行。 */
  lines: LatencyLine[];
  /** 按出口拆开（管理页用）：出口 × 类别 × 实时/延迟。 */
  byOutlet: (LatencyStat & {
    outlet: LatencyOutlet;
    kind: LatencyKind;
    delayed: boolean;
  })[];
  /** 最早一行的发出时间（null = 还没有样本）。 */
  firstSentAt: number | null;
}

export const LATENCY_LABEL: Record<LatencyKind | "delayed", string> = {
  large: "名单外大额",
  smart: "聪明钱",
  order: "合单",
  delayed: "延迟档（Discord 有意延后的频道）",
};

function stat(
  rows: { trade_ts: number; seen_at: number | null; sent_at: number }[],
): LatencyStat {
  const total = rows
    .map((r) => Math.max(0, r.sent_at - r.trade_ts))
    .sort((a, b) => a - b);
  const seen = rows.filter((r) => r.seen_at != null);
  const read = seen
    .map((r) => Math.max(0, (r.seen_at as number) - r.trade_ts))
    .sort((a, b) => a - b);
  const send = seen
    .map((r) => Math.max(0, r.sent_at - (r.seen_at as number)))
    .sort((a, b) => a - b);
  return {
    n: rows.length,
    totalP50: quantile(total, 0.5),
    totalP90: quantile(total, 0.9),
    readP50: quantile(read, 0.5),
    sendP50: quantile(send, 0.5),
  };
}

export function readLatency(
  db: DB,
  nowSec: number,
  days: number = ALERT_LATENCY_WINDOW_DAYS,
): LatencyReport {
  const since = nowSec - days * 86_400;
  const rows = db
    .prepare(
      `SELECT kind, outlet, trade_ts, seen_at, sent_at, delayed FROM alert_latency WHERE sent_at >= ?`,
    )
    .all(since) as {
    kind: LatencyKind;
    outlet: LatencyOutlet;
    trade_ts: number;
    seen_at: number | null;
    sent_at: number;
    delayed: number;
  }[];
  const live = rows.filter((r) => !r.delayed);
  const daySince = nowSec - 86_400;
  const line = (key: LatencyLine["key"], of: typeof rows): LatencyLine => ({
    key,
    label: LATENCY_LABEL[key],
    ...stat(of),
    day: stat(of.filter((r) => r.sent_at >= daySince)),
  });
  const lines: LatencyLine[] = (["large", "smart", "order"] as const).map((k) =>
    line(
      k,
      live.filter((r) => r.kind === k),
    ),
  );
  lines.push(
    line(
      "delayed",
      rows.filter((r) => r.delayed),
    ),
  );
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.outlet}|${r.kind}|${r.delayed}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const byOutlet = [...groups.entries()]
    .map(([k, g]) => {
      const [outlet, kind, delayed] = k.split("|");
      return {
        outlet: outlet as LatencyOutlet,
        kind: kind as LatencyKind,
        delayed: delayed === "1",
        ...stat(g),
      };
    })
    .sort((a, b) =>
      a.outlet === b.outlet
        ? Number(a.delayed) - Number(b.delayed) || a.kind.localeCompare(b.kind)
        : a.outlet.localeCompare(b.outlet),
    );
  const first = db
    .prepare("SELECT MIN(sent_at) AS t FROM alert_latency")
    .get() as {
    t: number | null;
  };
  return { days, since, lines, byOutlet, firstSentAt: first.t };
}

/** 秒 → 「8 秒」「1 分 12 秒」「—」。 */
export function fmtLatency(sec: number | null): string {
  if (sec == null) return "—";
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s ? `${m} 分 ${s} 秒` : `${m} 分`;
  const h = Math.floor(m / 60);
  return `${h} 小时 ${m % 60} 分`;
}

/**
 * Discord 事件归哪一类：合单事件是 order；逐笔大额事件看钱包在不在聪明钱名单里，在的是 smart，不在的
 * 是 large，和 Telegram 同一个分法（2026-12-24 之前 Discord 上全记成 large，两个出口的「大额」不是一
 * 回事）；别的（共识、日报、策略……）不量。
 */
export function latencyKindOf(event: {
  kind: string;
  order?: unknown;
  smart?: boolean;
}): LatencyKind | null {
  if (event.order) return "order";
  if (event.kind === "large") return event.smart ? "smart" : "large";
  return null;
}

let lastPruneSec = 0;

/** 引擎每轮调一次，一小时最多真删一次 90 天以前的行。从不抛错。 */
export function maybePruneAlertLatency(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  if (nowSec - lastPruneSec < 3600) return;
  lastPruneSec = nowSec;
  try {
    pruneAlertLatency(db, nowSec);
  } catch (e) {
    console.error(
      "[alert-latency] prune failed:",
      e instanceof Error ? e.message : e,
    );
  }
}
