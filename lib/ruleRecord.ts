import type { DB } from "./db";
import { parseTrackable } from "./alertOutcomes";
import {
  listWatchRules,
  matchWatchRule,
  type NotificationEvent,
  type WatchRule,
} from "./notifications";
import { inRanges, readPushAlertIds } from "./orders/config";
import { consensusFoldKey } from "./outcomeStats";

// 我的提醒战绩（Z9，/me「监控规则」页签，GET /api/me/rule-record）。
//
// user_notifications 不记是哪条规则命中的（一个事件同时命中几条规则只存一行），所以按现在的规则把这个用户近
// 30 天收到的通知重新对一遍：和投递前的复核同一个口径（matchWatchRule），存下来的事件没有两路标记、也没有入队
// 时的追价读数，只会更宽。按合单的通知只给按合单的规则；合单推送开着那些轮里逐笔规则记下的大额行只给按成交的
// 规则，和入队时一样（lib/discordEvents.ts 的 fillStream）。规则保存时 starts_at 会重置，所以一条规则的战绩
// 从它最后一次保存起算；停用的规则照样算到现在（停用也是一次保存）。
//
// 能打分的只有大额（含聪明钱）、共识、同批出生这三类：它们有告警时的成交价，验证循环在 alert_outcomes 里回填了
// 推后 1 小时、24 小时的价格和结算。按合单的通知一条链只算一次，用链上第一笔有告警的成交打分；共识、同批出生的
// 升档重推只算最早那条，而且是每一格先挑能打分的、再合并（和 lib/outcomeStats.ts 的 summarizeOutcomes 一样：
// 三个读数各自回填，最早那条还没有读数时不能把整组删掉）。零上游。

export const RULE_RECORD_DAYS = 30;
/** 每一格样本少于这个数，读数不给（页面写「样本不足（n 条）」）。 */
export const RULE_RECORD_MIN_N = 10;
/** 最多看最近这么多条通知（够一个付费用户 30 天的量；超了给 capped）。 */
export const RULE_RECORD_NOTICE_CAP = 5000;
/** 能打分的通知类别（规则里一个都没有，那几格写「这类提醒没有价格读数」）。 */
export const RECORD_KINDS: readonly string[] = ["large", "consensus", "cohort"];

const DAY = 86_400;

/** 一格：样本数，和样本够了才给的读数（不够是 null）。 */
export interface RecordCell {
  n: number;
  value: number | null;
}

export interface RuleRecordRow {
  id: number;
  name: string;
  kinds: string[];
  active: boolean;
  /** 这条规则从什么时候算起：最后一次保存和 30 天前取晚的。 */
  from: number;
  /** 收件箱里这条规则命中的通知条数（每一类都算）。 */
  pushes: number;
  /** 规则里有没有能打分的类别。 */
  graded: boolean;
  /** 推后 1 小时、24 小时往提醒方向走了多少美分（中位数，0.1¢）。 */
  move1h: RecordCell;
  move24h: RecordCell;
  /** 已结算、不是平局的里面赢的比例（0–1）。 */
  win: RecordCell;
  /** 规则的单注（美元），没设是 null。 */
  stakeUsd: number | null;
  /** 按单注跟到结算的盈亏合计（美元）；没设单注是 null。 */
  follow: RecordCell | null;
}

export interface RuleRecord {
  days: number;
  minN: number;
  asOf: number;
  /** 通知超过 RULE_RECORD_NOTICE_CAP 条，只看了最近的那些。 */
  capped: boolean;
  rows: RuleRecordRow[];
}

interface NoticeRow {
  event_key: string;
  kind: string;
  event_json: string;
  emitted_at: number;
}

/** 一条能打分的样本：一条告警和它的回填。 */
export interface RecordSample {
  alertId: number;
  createdAt: number;
  foldKey: string | null;
  side: "BUY" | "SELL";
  price: number;
  price1h: number | null;
  price24h: number | null;
  resolved: boolean;
  resolutionPrice: number | null;
  won: boolean | null;
}

interface AlertRow {
  id: number;
  type: string;
  dedup_key: string | null;
  payload: string | null;
  created_at: number;
}

interface OutcomeRow {
  price_1h: number | null;
  price_24h: number | null;
  resolved: number | null;
  resolution_price: number | null;
  won: number | null;
}

/** 通知键指向的告警：`large:<去重键或编号>`、`consensus:…`、`cohort:…`，或者一条合单链 `order:<根>…`。 */
type AlertRef =
  | { kind: "alert"; types: readonly string[]; key: string }
  | { kind: "order"; rootId: number };

export function alertRefOf(eventKey: string, kind: string): AlertRef | null {
  const order = /^order:(\d+)(?::|$)/.exec(eventKey);
  if (order)
    return kind === "large"
      ? { kind: "order", rootId: Number(order[1]) }
      : null;
  if (!RECORD_KINDS.includes(kind) || !eventKey.startsWith(`${kind}:`))
    return null;
  const key = eventKey.slice(kind.length + 1);
  if (!key) return null;
  return {
    kind: "alert",
    types: kind === "large" ? ["large", "smart"] : [kind],
    key,
  };
}

/** 中位数；空的是 null。 */
export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * 按单注跟到结算的盈亏：买入按告警价买进，卖出当作按 1 − 告警价买进另一边，都持有到结算，不算手续费和滑点。
 * 价格在 (0, 1) 以外算不出来，给 null。
 */
export function followPnl(
  side: "BUY" | "SELL",
  entry: number,
  resolutionPrice: number,
  stakeUsd: number,
): number | null {
  if (side === "BUY") {
    if (!(entry > 0 && entry < 1)) return null;
    return stakeUsd * (resolutionPrice / entry - 1);
  }
  if (!(entry > 0 && entry < 1)) return null;
  return stakeUsd * ((1 - resolutionPrice) / (1 - entry) - 1);
}

/** 共识、同批出生的升档重推只留最早那条；大额一笔一条。 */
function foldEarliest(samples: readonly RecordSample[]): RecordSample[] {
  const earliest = new Map<string, RecordSample>();
  const out: RecordSample[] = [];
  for (const s of samples) {
    if (!s.foldKey) {
      out.push(s);
      continue;
    }
    const prev = earliest.get(s.foldKey);
    if (
      !prev ||
      s.createdAt < prev.createdAt ||
      (s.createdAt === prev.createdAt && s.alertId < prev.alertId)
    ) {
      earliest.set(s.foldKey, s);
    }
  }
  return [...out, ...earliest.values()];
}

const cell = (
  values: readonly number[],
  value: (v: readonly number[]) => number | null,
): RecordCell => ({
  n: values.length,
  value: values.length >= RULE_RECORD_MIN_N ? value(values) : null,
});
const round = (x: number | null, digits: number) =>
  x == null ? null : Number(x.toFixed(digits));

/** 一条规则的几格：每一格先挑能打分的，再合并升档重推。 */
export function recordCells(
  samples: readonly RecordSample[],
  stakeUsd: number | null,
) {
  const moves = (pick: (s: RecordSample) => number | null) =>
    foldEarliest(samples.filter((s) => pick(s) != null)).map(
      (s) => (pick(s)! - s.price) * 100 * (s.side === "SELL" ? -1 : 1),
    );
  const settled = foldEarliest(
    samples.filter((s) => s.resolved && s.won != null),
  ).map((s) => (s.won ? 1 : 0));
  const follow =
    stakeUsd == null
      ? null
      : foldEarliest(
          samples.filter(
            (s) =>
              s.resolved &&
              s.resolutionPrice != null &&
              followPnl(s.side, s.price, s.resolutionPrice, stakeUsd) != null,
          ),
        ).map((s) => followPnl(s.side, s.price, s.resolutionPrice!, stakeUsd)!);
  return {
    move1h: cell(
      moves((s) => s.price1h),
      (v) => round(median(v), 1),
    ),
    move24h: cell(
      moves((s) => s.price24h),
      (v) => round(median(v), 1),
    ),
    win: cell(settled, (v) => v.reduce((a, b) => a + b, 0) / v.length),
    follow:
      follow == null
        ? null
        : cell(follow, (v) =>
            round(
              v.reduce((a, b) => a + b, 0),
              2,
            ),
          ),
  };
}

/**
 * 一个用户的提醒战绩：每条规则一行（没有规则是空表）。nowSec 是读数时刻；只看已经露出来的通知
 * （available_at 到了、不是还没渲染的延迟档合单通知）。
 */
export function readRuleRecord(
  db: DB,
  userId: number,
  nowSec: number,
): RuleRecord {
  const rules = listWatchRules(db, userId);
  const base = {
    days: RULE_RECORD_DAYS,
    minN: RULE_RECORD_MIN_N,
    asOf: nowSec,
  };
  if (!rules.length) return { ...base, capped: false, rows: [] };
  const since = nowSec - RULE_RECORD_DAYS * DAY;
  const notices = db
    .prepare(
      "SELECT event_key,kind,event_json,emitted_at FROM user_notifications WHERE owner_user_id=? AND emitted_at>=? AND emitted_at<=? AND available_at<=? AND render_due IS NULL ORDER BY emitted_at DESC,id DESC LIMIT ?",
    )
    .all(
      userId,
      since,
      nowSec,
      nowSec,
      RULE_RECORD_NOTICE_CAP + 1,
    ) as NoticeRow[];
  const capped = notices.length > RULE_RECORD_NOTICE_CAP;
  if (capped) notices.length = RULE_RECORD_NOTICE_CAP;

  const pushRanges = readPushAlertIds(db);
  const byKey = db.prepare(
    "SELECT id,type,dedup_key,payload,created_at FROM alerts WHERE type=? AND dedup_key=?",
  );
  const byId = db.prepare(
    "SELECT id,type,dedup_key,payload,created_at FROM alerts WHERE id=?",
  );
  const firstOfChain = db.prepare(
    "SELECT a.id,a.type,a.dedup_key,a.payload,a.created_at FROM order_fills f JOIN alerts a ON a.type IN ('large','smart') AND a.dedup_key=f.dedup_key WHERE f.root_id=? ORDER BY f.ts,f.dedup_key,a.id LIMIT 1",
  );
  const outcomeOf = db.prepare(
    "SELECT price_1h,price_24h,resolved,resolution_price,won FROM alert_outcomes WHERE alert_id=?",
  );
  const alertCache = new Map<string, AlertRow | null>();
  const lookup = (ref: AlertRef): AlertRow | null => {
    const id =
      ref.kind === "order"
        ? `order:${ref.rootId}`
        : `${ref.types.join("|")}:${ref.key}`;
    if (alertCache.has(id)) return alertCache.get(id)!;
    let row: AlertRow | null = null;
    if (ref.kind === "order")
      row = (firstOfChain.get(ref.rootId) as AlertRow | undefined) ?? null;
    else {
      for (const t of ref.types) {
        row = (byKey.get(t, ref.key) as AlertRow | undefined) ?? null;
        if (row) break;
      }
      // 告警没有去重键时，事件键里是告警编号。
      if (!row && /^\d+$/.test(ref.key)) {
        const r = byId.get(Number(ref.key)) as AlertRow | undefined;
        row = r && ref.types.includes(r.type ?? "") ? r : null;
      }
    }
    alertCache.set(id, row);
    return row;
  };
  const sampleCache = new Map<number, RecordSample | null>();
  const sampleOf = (a: AlertRow): RecordSample | null => {
    if (sampleCache.has(a.id)) return sampleCache.get(a.id)!;
    const t = parseTrackable(a.type, a.payload);
    let s: RecordSample | null = null;
    if (t) {
      const o = outcomeOf.get(a.id) as OutcomeRow | undefined;
      s = {
        alertId: a.id,
        createdAt: a.created_at,
        foldKey:
          a.type === "consensus" || a.type === "cohort"
            ? consensusFoldKey(a.dedup_key)
            : null,
        side: t.side,
        price: t.price,
        price1h: o?.price_1h ?? null,
        price24h: o?.price_24h ?? null,
        resolved: !!o?.resolved,
        resolutionPrice: o?.resolution_price ?? null,
        won: o?.won == null ? null : o.won === 1,
      };
    }
    sampleCache.set(a.id, s);
    return s;
  };

  // 每条通知读一次：事件、它指向的告警、它当时走的是哪一路。
  const parsed: {
    event: NotificationEvent;
    ref: AlertRef | null;
    alert: AlertRow | null;
  }[] = [];
  for (const n of notices) {
    let event: NotificationEvent;
    try {
      event = JSON.parse(n.event_json) as NotificationEvent;
    } catch {
      continue;
    }
    if (!event || typeof event !== "object") continue;
    event = {
      ...event,
      kind: n.kind as NotificationEvent["kind"],
      emittedAt: n.emitted_at,
      eventKey: n.event_key,
      wallets: Array.isArray(event.wallets) ? event.wallets : [],
    };
    const ref = alertRefOf(n.event_key, n.kind);
    const alert = ref ? lookup(ref) : null;
    if (n.kind === "large") {
      // 两路（S22）：合单通知只给按合单的规则；合单推送开着那些轮里记下的逐笔行只给按成交的规则；其余两边都给。
      const stream =
        ref?.kind === "order"
          ? "order"
          : alert && inRanges(pushRanges, alert.id)
            ? "fill"
            : undefined;
      if (stream) event.stream = stream;
    }
    parsed.push({ event, ref, alert });
  }

  const rows: RuleRecordRow[] = rules.map((rule: WatchRule) => {
    const asActive = { ...rule, active: true };
    let pushes = 0;
    const samples = new Map<number, RecordSample>();
    for (const p of parsed) {
      if (!matchWatchRule(asActive, p.event)) continue;
      pushes += 1;
      if (!p.alert) continue;
      const s = sampleOf(p.alert);
      if (s) samples.set(s.alertId, s);
    }
    const graded = rule.kinds.some((k) => RECORD_KINDS.includes(k));
    const cells = recordCells([...samples.values()], rule.stakeUsd ?? null);
    return {
      id: rule.id,
      name: rule.name,
      kinds: [...rule.kinds],
      active: rule.active,
      from: Math.max(rule.startsAt, since),
      pushes,
      graded,
      ...cells,
      stakeUsd: rule.stakeUsd ?? null,
    };
  });
  return { ...base, capped, rows };
}
