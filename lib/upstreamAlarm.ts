import type { DB } from "./db";

// 上游故障告警(下一轮脑暴 W9,2026-12-11)。
//
// 起因:2026-12-11 Polymarket 下线了 CLOB 的价格历史,接口一律答 410。引擎这一侧一声没吭:
// 取价失败只在日志里打 warn,读数留空,页面看起来像「还没回填」;是第二天的金丝雀(跑在 GitHub
// 上)先报的。这里补上引擎自己的那一道:上游调用计量(lib/upstreamMeter.ts)按调用点的标签、按
// 分钟记着每次尝试,其中答 4xx(429 除外)的单独计数。某个标签近一小时的请求大半被上游明确拒绝
// (4xx 不重试,不是网络抖动),多半是路径、参数改了或者接口下线:给运维出口推一条通知,
// /manage 健康度的上游调用卡上标红。
//
// 判定(ALARM_RULES,事先定好):
//   - 出事:近 windowMin 分钟这个标签的 4xx 至少 minClientErrors 次,而且占它全部请求的至少
//     minShare;
//   - 恢复:同一个窗口里至少 clearMinCalls 次请求,4xx 占比低于 clearShare;
//   - 两头都不够(请求太少):不改状态,不推。上游答 4xx 以后调用方常常退避、请求变少,
//     不能把「没人问了」读成「好了」。
// 同一个标签出事只推一条;还没恢复的,每 renotifySec 再提醒一次;恢复推一条。几个标签同一轮
// 出事合成一条(整个主机出事时不会刷屏)。没有运维出口时照样记状态(/manage 要显示),只是
// 「通知过」留空,以后配上了出口会补推。
//
// 只读本地的计量表,零上游。状态存 config 的 upstream_alarm_state(JSON)。

export const ALARM_RULES = {
  windowMin: 60,
  minClientErrors: 10,
  minShare: 0.5,
  clearMinCalls: 5,
  clearShare: 0.2,
  renotifySec: 24 * 3600,
} as const;

export const ALARM_STATE_KEY = "upstream_alarm_state";

const BUCKET_SEC = 60;

/** 一个标签在窗口里的读数。 */
export interface LabelWindow {
  label: string;
  calls: number;
  clientErrors: number;
  rateLimited: number;
  transient: number;
  errors: number;
  /** 窗口里最近一次 4xx(429 除外)的状态码;没有是 null。 */
  lastClientStatus: number | null;
}

export type LabelVerdict = "failing" | "ok" | "quiet";

/** 一个标签这一窗口的判定。纯函数。 */
export function judgeLabel(
  w: Pick<LabelWindow, "calls" | "clientErrors">,
): LabelVerdict {
  const share = w.calls > 0 ? w.clientErrors / w.calls : 0;
  if (
    w.clientErrors >= ALARM_RULES.minClientErrors &&
    share >= ALARM_RULES.minShare
  ) {
    return "failing";
  }
  if (w.calls >= ALARM_RULES.clearMinCalls && share < ALARM_RULES.clearShare) {
    return "ok";
  }
  return "quiet";
}

/** 近 windowMin 分钟每个标签的读数(只读计量表)。 */
export function readLabelWindows(
  db: DB,
  nowSec: number,
  windowMin: number = ALARM_RULES.windowMin,
): LabelWindow[] {
  const since =
    Math.floor(nowSec / BUCKET_SEC) * BUCKET_SEC - (windowMin - 1) * BUCKET_SEC;
  const rows = db
    .prepare(
      `SELECT label,
              SUM(calls) AS calls, SUM(client_errors) AS client_errors,
              SUM(rate_limited) AS rate_limited, SUM(transient) AS transient,
              SUM(errors) AS errors,
              (SELECT u2.last_client_status FROM upstream_calls u2
                WHERE u2.label = u.label AND u2.bucket >= ?
                  AND u2.last_client_status IS NOT NULL
                ORDER BY u2.bucket DESC LIMIT 1) AS last_client_status
         FROM upstream_calls u
        WHERE bucket >= ?
        GROUP BY label
        ORDER BY label`,
    )
    .all(since, since) as {
    label: string;
    calls: number;
    client_errors: number;
    rate_limited: number;
    transient: number;
    errors: number;
    last_client_status: number | null;
  }[];
  return rows.map((r) => ({
    label: r.label,
    calls: r.calls,
    clientErrors: r.client_errors,
    rateLimited: r.rate_limited,
    transient: r.transient,
    errors: r.errors,
    lastClientStatus: r.last_client_status,
  }));
}

/** 一个出事标签的记录。 */
export interface AlarmEntry {
  /** 第一次判为出事的时刻。 */
  since: number;
  /** 上一次推送的时刻;没推过(没有运维出口)是 null。 */
  notifiedAt: number | null;
}

export type AlarmState = Record<string, AlarmEntry>;

export function readAlarmState(db: DB): AlarmState {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ALARM_STATE_KEY) as { value: string | null } | undefined;
  if (!row?.value) return {};
  try {
    const raw = JSON.parse(row.value) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: AlarmState = {};
    for (const [label, v] of Object.entries(raw as Record<string, unknown>)) {
      const e = v as { since?: unknown; notifiedAt?: unknown } | null;
      if (!e || typeof e.since !== "number" || !Number.isFinite(e.since)) {
        continue;
      }
      out[label] = {
        since: e.since,
        notifiedAt:
          typeof e.notifiedAt === "number" && Number.isFinite(e.notifiedAt)
            ? e.notifiedAt
            : null,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export interface AlarmPlan {
  next: AlarmState;
  /** 这一轮新出事、或者到了再提醒时间的标签(要推)。 */
  failing: { w: LabelWindow; since: number; repeat: boolean }[];
  /** 这一轮恢复的标签(要推)。 */
  recovered: { w: LabelWindow; since: number }[];
}

/**
 * 按这一窗口的读数和上一轮的状态,算出这一轮要推什么、状态变成什么。纯函数。
 * canSend 为假(没有运维出口)时不推,出事的标签照样记下,「通知过」留空。
 */
export function planAlarms(
  windows: readonly LabelWindow[],
  state: AlarmState,
  nowSec: number,
  canSend: boolean,
): AlarmPlan {
  const next: AlarmState = { ...state };
  const failing: AlarmPlan["failing"] = [];
  const recovered: AlarmPlan["recovered"] = [];
  const byLabel = new Map(windows.map((w) => [w.label, w]));
  for (const w of windows) {
    if (judgeLabel(w) !== "failing") continue;
    const prev = state[w.label];
    if (!prev) {
      next[w.label] = { since: nowSec, notifiedAt: canSend ? nowSec : null };
      if (canSend) failing.push({ w, since: nowSec, repeat: false });
      continue;
    }
    const due =
      prev.notifiedAt == null ||
      nowSec - prev.notifiedAt >= ALARM_RULES.renotifySec;
    if (canSend && due) {
      next[w.label] = { since: prev.since, notifiedAt: nowSec };
      failing.push({ w, since: prev.since, repeat: prev.notifiedAt != null });
    }
  }
  for (const [label, prev] of Object.entries(state)) {
    const w = byLabel.get(label);
    if (!w || judgeLabel(w) !== "ok") continue;
    delete next[label];
    // 出事时没推过(没有出口),恢复也不推。
    if (canSend && prev.notifiedAt != null) {
      recovered.push({ w, since: prev.since });
    }
  }
  return { next, failing, recovered };
}

const pct = (n: number, d: number): string =>
  d > 0 ? `${Math.round((n / d) * 100)}%` : "—";

/** 「2 小时 10 分」;不到一分钟是「不到 1 分钟」。 */
export function lastedText(sec: number): string {
  const min = Math.floor(Math.max(0, sec) / 60);
  if (min < 1) return "不到 1 分钟";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} 分钟`;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
}

/** 出事的通知正文。 */
export function failingText(
  items: AlarmPlan["failing"],
  nowSec: number,
): string | null {
  if (items.length === 0) return null;
  const lines = [
    `⚠️ 上游接口可能变了：近 ${ALARM_RULES.windowMin} 分钟里，下面的调用大半被上游拒绝（答 4xx，不重试）`,
  ];
  for (const { w, since, repeat } of items) {
    const status =
      w.lastClientStatus != null ? `，最近一次答 ${w.lastClientStatus}` : "";
    const lasted = repeat ? `，已持续 ${lastedText(nowSec - since)}` : "";
    lines.push(
      `· ${w.label}：${w.calls} 次请求里 ${w.clientErrors} 次 4xx（${pct(w.clientErrors, w.calls)}）${status}${lasted}`,
    );
  }
  lines.push(
    "多半是路径、参数改了或者接口下线（2026-12-11 CLOB 价格历史就是答 410）。在 /manage 健康度的上游调用卡看是哪条，对照金丝雀 issue 和官方变更日志。",
  );
  return lines.join("\n");
}

/** 恢复的通知正文。 */
export function recoveredText(
  items: AlarmPlan["recovered"],
  nowSec: number,
): string | null {
  if (items.length === 0) return null;
  const lines = ["✅ 上游接口恢复了："];
  for (const { w, since } of items) {
    lines.push(
      `· ${w.label}：近 ${ALARM_RULES.windowMin} 分钟 ${w.calls} 次请求里 4xx 占 ${pct(w.clientErrors, w.calls)}（出事持续了 ${lastedText(nowSec - since)}）`,
    );
  }
  return lines.join("\n");
}

/**
 * 引擎每轮调一次:读窗口、判定、推送、存状态。哪一条推送失败,那一条涉及的标签退回上一轮的
 * 状态(下一轮再推),另一条照常记下。返回推了几条、现在出事的标签。只读本地表。
 */
export async function maybeUpstreamAlarm(
  db: DB,
  send: ((text: string) => unknown) | null | undefined,
  nowSec: number,
): Promise<{ sent: number; active: string[]; failed: number }> {
  const windows = readLabelWindows(db, nowSec);
  const state = readAlarmState(db);
  const plan = planAlarms(windows, state, nowSec, !!send);
  const next = { ...plan.next };
  let sent = 0;
  let failed = 0;
  if (send) {
    const failing = failingText(plan.failing, nowSec);
    if (failing) {
      try {
        await send(failing);
        sent++;
      } catch (e) {
        failed++;
        console.warn("[upstreamAlarm] send failed", e);
        // 记着出事,「通知过」退回去:新出事的留空,下一轮再推。
        for (const { w } of plan.failing) {
          next[w.label] = state[w.label] ?? { since: nowSec, notifiedAt: null };
        }
      }
    }
    const recovered = recoveredText(plan.recovered, nowSec);
    if (recovered) {
      try {
        await send(recovered);
        sent++;
      } catch (e) {
        failed++;
        console.warn("[upstreamAlarm] send failed", e);
        for (const { w } of plan.recovered) next[w.label] = state[w.label];
      }
    }
  }
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    ALARM_STATE_KEY,
    JSON.stringify(next),
  );
  return { sent, failed, active: Object.keys(next).sort() };
}

/** /manage 用:现在出事的标签,带窗口读数(状态里有、但这一窗口没有请求的,读数是 null)。 */
export interface ActiveAlarm {
  label: string;
  since: number;
  notifiedAt: number | null;
  window: LabelWindow | null;
}

export function readActiveAlarms(db: DB, nowSec: number): ActiveAlarm[] {
  const state = readAlarmState(db);
  const labels = Object.keys(state);
  if (labels.length === 0) return [];
  const byLabel = new Map(
    readLabelWindows(db, nowSec).map((w) => [w.label, w]),
  );
  return labels.sort().map((label) => ({
    label,
    since: state[label].since,
    notifiedAt: state[label].notifiedAt,
    window: byLabel.get(label) ?? null,
  }));
}
