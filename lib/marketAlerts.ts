import type { DB } from "./db";
import { discordPublicUrl } from "./discordConfig";
import { composeDiscordResearch } from "./discordMessages";
import {
  fetchGammaPage,
  KEYSET_MAX_LIMIT,
  type GammaFetcher,
  type GammaRow,
} from "./gammaClient";
import {
  crossAbove,
  inAnyMarketPool,
  isMarketAlertKind,
  keepState,
  MARKET_ALERT_LIST_MAX,
  MARKET_ALERT_LOOKUP_BUDGET_MS,
  MARKET_ALERT_LOOKUPS_PER_ROUND,
  MARKET_ALERT_QUOTE_KEEP_SEC,
  MARKET_ALERT_STATE_KEEP_SEC,
  moveHit,
  movePpOf,
  OI_ALERT_HOURS,
  oiChangeOf,
  oiHit,
  passesFilters,
  stepAlert,
  surgeHit,
  surgeOf,
  type AlertFire,
  type AlertReading,
  type AlertState,
  type MarketAlertKind,
} from "./marketAlertRules";
import { parseSnapshotRow, type SnapshotRow } from "./marketSnapshot";
import { BOARD_OI_FRESH_SEC } from "./marketsBoard";
import {
  enqueueNotifications,
  listWatchRules,
  notificationLimits,
  type NotificationEvent,
  type WatchRule,
} from "./notifications";
import { MARKET_ALERT_LABEL, RESEARCH_FOOTER } from "./researchCopy";
import { HOUR_SEC, hourOf } from "./seriesRollup";
import { getUser } from "./users";

// 个人规则的三类行情提醒(Coinglass 方向第四期 G27,2026-11-11),跟在每一轮行情快照
// 后面跑(worker/embeddedEngine.ts 的 marketSnapshotLoop,快照和补品类之后):
//
//   1. 这一轮(series_sweep 最新一行)评估过就什么都不做:同一轮只评估一次。
//   2. 规则点名、这一轮前 1,000 里又没有的市场,按 conditionId 问 gamma(一次 20 个,
//      最多 100 个、20 秒),存进 market_alert_quotes。gamma 默认只回开着的市场:结算了的
//      问不到,也就不会再提醒。
//   3. 一个事务里:每条规则、每一类、每个市场拿这一轮的读数和上一轮记下的状态比
//      (lib/marketAlertRules.ts 的 stepAlert),翻转了就推;一条规则一类一轮最多一条消息,
//      列出这一轮翻转的市场。消息走个人通知同一条路(enqueueNotifications:收件箱、
//      Telegram、Discord 私信,会员档的延迟和每小时条数照旧),状态写回,这一轮记成评估过。
//
// 口径(都在 lib/marketAlertRules.ts):规则刚存、刚改、刚恢复之后的第一轮只记状态不推;
// 同一条规则同一个市场推过之后一小时内不再推;读不到的市场这一轮不动它的状态。
//
// 未平仓量变化(G28,2026-11-12)走同一套:读数是 market_latest 上逐小时那条循环写的 oi / oi_at
// (BOARD_OI_FRESH_SEC 以内,和总表一样),拿来比的是 series_market_1h 上读数所在的小时往回数
// 1、4、24 个小时那一根的 oi。有规则要这一类的时候才去读小时线。gamma 的市场行不带未平仓量,
// 所以只有这一类的规则点名的市场不补查。
//
// 只是行情读数:不进告警、战绩、评分、信号总线,频道路由也不收。

/** 补查的上游计量标签(运营页的计量表按它分)。 */
export const ALERT_LOOKUP_LABEL = "marketAlerts";
const LOOKUP_CHUNK = 20;
const LOOKUP_TIMEOUT_MS = 5_000;
const ROUND_KEY = "market_alerts_round";
/** 补查轮到哪了:上一轮问到的最后一个 conditionId。 */
const LOOKUP_CURSOR_KEY = "market_alerts_lookup_after";

// ---------------------------------------------------------------- 读

interface Round {
  /** 5 分钟格(series_sweep.ts)。 */
  ts: number;
  /** 这一轮开始读的时刻:这一轮写下的 market_latest 行 seen_at 都不早于它。 */
  startedAt: number;
}

function headRound(db: DB): Round | null {
  const row = db
    .prepare(
      "SELECT ts, started_at AS startedAt FROM series_sweep ORDER BY ts DESC LIMIT 1",
    )
    .get() as Round | undefined;
  return row ?? null;
}

/** 规则里有行情提醒、账户正常、在会员档的条数以内的规则(和 enqueueNotifications 同一个口径)。 */
export function activeMarketRules(db: DB, nowSec: number): WatchRule[] {
  const owners = db
    .prepare(
      "SELECT DISTINCT owner_user_id AS id FROM watch_rules WHERE active=1 ORDER BY owner_user_id",
    )
    .all() as { id: number }[];
  const out: WatchRule[] = [];
  for (const { id } of owners) {
    const user = getUser(db, id);
    if (!user || user.status !== "active") continue;
    const limits = notificationLimits(db, id, nowSec);
    for (const rule of listWatchRules(db, id)
      .filter((r) => r.active)
      .slice(0, limits.rules)) {
      if (rule.kinds.some(isMarketAlertKind)) out.push(rule);
    }
  }
  return out;
}

/** 规则点名的市场(小写);没点名的规则扫整张总表。 */
const ruleMarket = (rule: WatchRule): string | null => {
  const cid = rule.conditionId?.trim().toLowerCase();
  return cid ? cid : null;
};

interface LatestRow {
  condition_id: string;
  market_id: number | null;
  rank: number;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  outcome0: string | null;
  outcome1: string | null;
  category: string | null;
  price: number | null;
  price1: number | null;
  ch1h: number | null;
  vol24: number | null;
  vol1w: number | null;
  vol_total: number | null;
  short_window: number;
  oi: number | null;
  oi_at: number | null;
  neg_risk: number;
}

const NO_OI_REFS: readonly (number | null)[] = OI_ALERT_HOURS.map(() => null);

const toReading = (r: LatestRow, rank: number | null): AlertReading => ({
  conditionId: r.condition_id,
  title: r.title,
  slug: r.slug,
  eventSlug: r.event_slug,
  outcome0: r.outcome0,
  outcome1: r.outcome1,
  category: r.category,
  price: r.price,
  price1: r.price1,
  ch1h: r.ch1h,
  vol24: r.vol24,
  vol1w: r.vol1w,
  volTotal: r.vol_total,
  shortWindow: r.short_window === 1,
  rank,
  oi: null,
  oiAt: null,
  oiRefs: NO_OI_REFS,
});

/**
 * 这一轮的读数:前 1,000(market_latest)在前,补查的只补前 1,000 里没有的。oi 给了时刻(有
 * 规则要未平仓量变化),再给读数新鲜的二元市场带上未平仓量和 1、4、24 小时前那几根小时线。
 */
export function roundReadings(
  db: DB,
  startedAt: number,
  oi: { nowSec: number } | null = null,
): Map<string, AlertReading> {
  const out = new Map<string, AlertReading>();
  const latest = db
    .prepare(
      `SELECT condition_id, market_id, rank, title, slug, event_slug, outcome0, outcome1, category,
              price, price1, ch1h, vol24, vol1w, vol_total, short_window, oi, oi_at, neg_risk
         FROM market_latest WHERE seen_at >= ?`,
    )
    .all(startedAt) as LatestRow[];
  const bar = oi
    ? db.prepare(
        "SELECT oi FROM series_market_1h WHERE market_id = ? AND ts = ?",
      )
    : null;
  for (const r of latest) {
    const reading = toReading(r, r.rank);
    if (
      bar &&
      oi &&
      r.market_id != null &&
      r.oi != null &&
      r.oi_at != null &&
      r.oi_at >= oi.nowSec - BOARD_OI_FRESH_SEC &&
      r.neg_risk !== 1 &&
      r.short_window !== 1
    ) {
      const hour = hourOf(r.oi_at);
      reading.oi = r.oi;
      reading.oiAt = r.oi_at;
      reading.oiRefs = OI_ALERT_HOURS.map(
        (h) =>
          (
            bar.get(r.market_id, hour - h * HOUR_SEC) as
              | { oi: number | null }
              | undefined
          )?.oi ?? null,
      );
    }
    out.set(r.condition_id, reading);
  }
  const quotes = db
    .prepare(
      `SELECT q.condition_id, NULL AS market_id, 0 AS rank, q.title, q.slug, q.event_slug,
              q.outcome0, q.outcome1, ec.category AS category, q.price, q.price1, q.ch1h,
              q.vol24, q.vol1w, q.vol_total, q.short_window, NULL AS oi, NULL AS oi_at,
              0 AS neg_risk
         FROM market_alert_quotes q
         LEFT JOIN event_category ec ON ec.event_slug = q.event_slug
        WHERE q.seen_at >= ?`,
    )
    .all(startedAt) as LatestRow[];
  for (const r of quotes) {
    if (!out.has(r.condition_id)) out.set(r.condition_id, toReading(r, null));
  }
  return out;
}

// ---------------------------------------------------------------- 补查

export type AlertLookup = (ids: string[]) => Promise<SnapshotRow[]>;

/** 补查回来的价格、成交用得上的几类(未平仓量变化用不上:gamma 的市场行不带未平仓量)。 */
const needsQuote = (k: string): boolean =>
  isMarketAlertKind(k) && k !== "oi_change";

export interface LookupDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  /** 测试用:代替 gamma。 */
  lookup?: AlertLookup;
  fetcher?: GammaFetcher;
  budgetMs?: number;
  /** 测试用:代替 MARKET_ALERT_LOOKUPS_PER_ROUND。 */
  maxLookups?: number;
}

/** 按 conditionId 问 gamma,一次 20 个;到了时间上限就不再问。关着的市场不要。 */
function gammaLookup(deps: LookupDeps): AlertLookup {
  const nowMs = deps.nowMs ?? Date.now;
  const budget = deps.budgetMs ?? MARKET_ALERT_LOOKUP_BUDGET_MS;
  return async (ids) => {
    const started = nowMs();
    const out: SnapshotRow[] = [];
    for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
      if (nowMs() - started > budget) break;
      const chunk = ids.slice(i, i + LOOKUP_CHUNK);
      try {
        const { rows } = await fetchGammaPage(
          "markets",
          { condition_ids: chunk, limit: KEYSET_MAX_LIMIT },
          {
            label: ALERT_LOOKUP_LABEL,
            timeoutMs: LOOKUP_TIMEOUT_MS,
            ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
          },
        );
        for (const raw of rows as GammaRow[]) {
          if (raw.closed === true) continue;
          const row = parseSnapshotRow(raw);
          if (row) out.push(row);
        }
      } catch (e) {
        console.warn(
          `[market-alerts] market lookup failed for ${chunk.length} ids: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }
    return out;
  };
}

export interface LookupResult {
  /** 规则点名、这一轮前 1,000 里没有的市场有几个。 */
  wanted: number;
  /** 这一轮问了几个(最多 MARKET_ALERT_LOOKUPS_PER_ROUND)。 */
  asked: number;
  /** 问到了几个(开着的)。 */
  found: number;
}

/**
 * 规则点名、这一轮前 1,000 里没有的市场,问 gamma 拿这一轮的读数,写进
 * market_alert_quotes。没有规则再点名的、过了一天没再问到的行删掉。
 */
export async function refreshAlertQuotes(
  db: DB,
  round: Round,
  rules: readonly WatchRule[],
  deps: LookupDeps = {},
): Promise<LookupResult> {
  const now = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const named: string[] = [];
  for (const rule of rules) {
    // 只要未平仓量变化的规则不补查:gamma 的市场行不带未平仓量。
    if (!rule.kinds.some(needsQuote)) continue;
    const cid = ruleMarket(rule);
    if (cid && /^0x[0-9a-f]{64}$/.test(cid) && !named.includes(cid))
      named.push(cid);
  }
  const inRound = db.prepare(
    "SELECT 1 FROM market_latest WHERE condition_id = ? AND seen_at >= ?",
  );
  const missing = named
    .filter((cid) => !inRound.get(cid, round.startedAt))
    .sort();
  // 点名的市场多过每轮的上限时轮着问:按 id 排好,从上一轮问到的地方往后接着问,绕回开头。
  // 不然总是排在前面的那一批占满名额,后面的规则永远读不到,也没有人知道。
  const max = deps.maxLookups ?? MARKET_ALERT_LOOKUPS_PER_ROUND;
  const cursor =
    (
      db
        .prepare("SELECT value FROM config WHERE key = ?")
        .get(LOOKUP_CURSOR_KEY) as { value: string } | undefined
    )?.value ?? "";
  const from = Math.max(
    0,
    missing.findIndex((cid) => cid > cursor),
  );
  const ask = [...missing.slice(from), ...missing.slice(0, from)].slice(0, max);
  const rows = ask.length ? await (deps.lookup ?? gammaLookup(deps))(ask) : [];
  const asked = new Set(ask);
  const upsert = db.prepare(
    `INSERT INTO market_alert_quotes
       (condition_id, seen_at, title, slug, event_slug, outcome0, outcome1,
        price, price1, ch1h, vol24, vol1w, vol_total, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(condition_id) DO UPDATE SET
       seen_at = excluded.seen_at, title = excluded.title, slug = excluded.slug,
       event_slug = excluded.event_slug, outcome0 = excluded.outcome0,
       outcome1 = excluded.outcome1, price = excluded.price, price1 = excluded.price1,
       ch1h = excluded.ch1h, vol24 = excluded.vol24, vol1w = excluded.vol1w,
       vol_total = excluded.vol_total, short_window = excluded.short_window`,
  );
  let found = 0;
  db.transaction(() => {
    for (const r of rows) {
      if (!asked.has(r.conditionId)) continue;
      upsert.run(
        r.conditionId,
        now,
        r.title,
        r.slug,
        r.eventSlug,
        r.outcome0,
        r.outcome1,
        r.price,
        r.price1,
        r.ch1h,
        r.vol24,
        r.vol1w,
        r.volTotal,
        r.shortWindow ? 1 : 0,
      );
      found++;
    }
    db.prepare(
      "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(
      LOOKUP_CURSOR_KEY,
      missing.length > ask.length ? ask[ask.length - 1] : "",
    );
    const keep = new Set(named);
    const old = db
      .prepare(
        "SELECT condition_id AS cid, seen_at AS seenAt FROM market_alert_quotes",
      )
      .all() as { cid: string; seenAt: number }[];
    const del = db.prepare(
      "DELETE FROM market_alert_quotes WHERE condition_id = ?",
    );
    for (const q of old) {
      if (!keep.has(q.cid) || q.seenAt < now - MARKET_ALERT_QUOTE_KEEP_SEC)
        del.run(q.cid);
    }
  })();
  return { wanted: missing.length, asked: ask.length, found };
}

// ---------------------------------------------------------------- 评估

interface StateRow {
  rule_id: number;
  kind: string;
  condition_id: string;
  on_line: number;
  fired_at: number | null;
  value: number | null;
  at: number;
}

const stateKey = (ruleId: number, kind: string, cid: string) =>
  `${ruleId}|${kind}|${cid}`;

/** 规则的起点标记(kind 和 condition_id 都是空串):value 记着规则的 starts_at,改了就重来。 */
const MARK = "";

interface Fired {
  r: AlertReading;
  fire: AlertFire;
  value: number | null;
  prev: number | null;
}

/** 这一轮读数 → 一条规则一类提醒的读数和是否成立。读不到是 null。 */
function readingOf(
  kind: MarketAlertKind,
  rule: WatchRule,
  r: AlertReading,
): { on: boolean; value: number | null } | null {
  if (kind === "price_cross") {
    if (rule.crossCents == null) return null;
    const on = crossAbove(r, rule.crossOutcome, rule.crossCents);
    const p = rule.crossOutcome === 1 ? r.price1 : r.price;
    return on == null ? null : { on, value: p == null ? null : p * 100 };
  }
  if (kind === "price_move") {
    const on = moveHit(r, rule.movePp, rule.moveDirection);
    return on == null ? null : { on, value: movePpOf(r) };
  }
  if (kind === "oi_change") {
    const on = oiHit(r, rule.oiHours, rule.oiPct, rule.oiDirection);
    return on == null
      ? null
      : { on, value: oiChangeOf(r, rule.oiHours)?.pct ?? null };
  }
  const on = surgeHit(r, rule.surgeRatio);
  return on == null ? null : { on, value: surgeOf(r) };
}

export interface EvaluateResult {
  round: number;
  rules: number;
  /** 这一轮刚开始看的规则(只记状态,不推)。 */
  primed: number;
  /** 推出去的消息条数(一条规则一类一条)和里面的市场数。 */
  messages: number;
  markets: number;
  /** 进了收件箱的通知条数(同一条已经有了的不算)。 */
  queued: number;
}

/**
 * 一个事务:每条规则拿这一轮的读数和记下的状态比,翻转了的拼成消息交给个人通知,状态写回,
 * 这一轮记成评估过。nowSec 是消息的事件时刻(规则的 starts_at 之后才算数)。
 */
export function evaluateMarketAlerts(
  db: DB,
  round: Round,
  rules: readonly WatchRule[],
  nowSec: number,
): EvaluateResult {
  const readings = roundReadings(
    db,
    round.startedAt,
    rules.some((r) => r.kinds.includes("oi_change")) ? { nowSec } : null,
  );
  const base = discordPublicUrl();
  const result: EvaluateResult = {
    round: round.ts,
    rules: rules.length,
    primed: 0,
    messages: 0,
    markets: 0,
    queued: 0,
  };
  db.transaction(() => {
    const states = new Map<string, StateRow>();
    for (const s of db
      .prepare("SELECT * FROM market_alert_state")
      .all() as StateRow[]) {
      states.set(stateKey(s.rule_id, s.kind, s.condition_id), s);
    }
    const put = db.prepare(
      `INSERT INTO market_alert_state (rule_id, kind, condition_id, on_line, fired_at, value, at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(rule_id, kind, condition_id) DO UPDATE SET
         on_line = excluded.on_line, fired_at = excluded.fired_at,
         value = excluded.value, at = excluded.at`,
    );
    const drop = db.prepare(
      "DELETE FROM market_alert_state WHERE rule_id = ? AND kind = ? AND condition_id = ?",
    );
    const dropRule = db.prepare(
      "DELETE FROM market_alert_state WHERE rule_id = ?",
    );
    const events: NotificationEvent[] = [];
    const live = new Set<number>();

    for (const rule of rules) {
      live.add(rule.id);
      const mark = states.get(stateKey(rule.id, MARK, MARK));
      const priming = !mark || mark.value !== rule.startsAt;
      if (priming) {
        dropRule.run(rule.id);
        for (const k of [...states.keys()]) {
          if (k.startsWith(`${rule.id}|`)) states.delete(k);
        }
        result.primed++;
      }
      const cid = ruleMarket(rule);
      for (const kind of rule.kinds.filter(isMarketAlertKind)) {
        const pool = cid
          ? [readings.get(cid)].filter(
              (r): r is AlertReading => r != null && passesFilters(r, rule),
            )
          : kind === "price_cross"
            ? []
            : [...readings.values()].filter((r) => inAnyMarketPool(r, rule));
        const fired: Fired[] = [];
        for (const r of pool) {
          const now = readingOf(kind, rule, r);
          if (!now) continue;
          const key = stateKey(rule.id, kind, r.conditionId);
          const row = states.get(key);
          const prev: AlertState | undefined = row
            ? {
                on: row.on_line === 1,
                firedAt: row.fired_at,
                value: row.value,
                at: row.at,
              }
            : undefined;
          const step = stepAlert({
            kind,
            prev,
            on: now.on,
            value: now.value,
            round: round.ts,
            crossDirection: rule.crossDirection,
            priming,
          });
          if (step.fire) {
            fired.push({
              r,
              fire: step.fire,
              value: now.value,
              prev: prev?.value ?? null,
            });
          }
          if (keepState(kind, step.next, round.ts)) {
            put.run(
              rule.id,
              kind,
              r.conditionId,
              step.next.on ? 1 : 0,
              step.next.firedAt,
              step.next.value,
              step.next.at,
            );
          } else if (row) {
            drop.run(rule.id, kind, r.conditionId);
          }
        }
        if (fired.length) {
          events.push(alertEvent(rule, kind, fired, round.ts, nowSec, base));
          result.messages++;
          result.markets += fired.length;
        }
      }
      put.run(rule.id, MARK, MARK, 0, null, rule.startsAt, round.ts);
    }

    // 规则删了、停了、改成别的类、超出会员档条数的,状态不留;很久没读到的市场也不留。
    const gone = new Set<number>();
    for (const s of states.values())
      if (!live.has(s.rule_id)) gone.add(s.rule_id);
    for (const id of gone) dropRule.run(id);
    db.prepare("DELETE FROM market_alert_state WHERE at < ? AND kind <> ?").run(
      round.ts - MARKET_ALERT_STATE_KEEP_SEC,
      MARK,
    );

    if (events.length) result.queued = enqueueNotifications(db, events, nowSec);
    db.prepare(
      "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(ROUND_KEY, String(round.ts));
  })();
  return result;
}

// ---------------------------------------------------------------- 消息

const clean = (v: string) =>
  v
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
const money = (v: number) =>
  `$${Math.round(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
/** 美分,最多一位小数:60¢、62.5¢。 */
const cents = (c: number) => `${Number(c.toFixed(1))}¢`;
/** 个百分点,带正负:+7.2、−6.1。 */
const pp = (v: number) =>
  `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`;
const utc = (sec: number) =>
  `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const nameOf = (r: AlertReading) =>
  clean(r.title || r.slug || r.conditionId) || r.conditionId;
const sideName = (r: AlertReading, outcome: number) =>
  clean((outcome === 1 ? r.outcome1 : r.outcome0) || "") ||
  (outcome === 1 ? "第二个结果" : "第一个结果");

const LABELS: Record<MarketAlertKind, string> = {
  price_cross: "价格穿越",
  price_move: "1 小时异动",
  volume_surge: "成交放量",
  oi_change: "未平仓量变化",
};

/** 百分比,带正负,一位小数:+23.5%、−12.0%。 */
const pctText = (v: number) => `${pp(v)}%`;

function sortFired(kind: MarketAlertKind, items: Fired[]): Fired[] {
  const size = (f: Fired) =>
    kind === "price_move" || kind === "oi_change"
      ? Math.abs(f.value ?? 0)
      : (f.value ?? 0);
  return [...items].sort(
    (a, b) =>
      size(b) - size(a) ||
      (b.r.vol24 ?? 0) - (a.r.vol24 ?? 0) ||
      (a.r.conditionId < b.r.conditionId ? -1 : 1),
  );
}

/** 一个市场的那一行:价格穿越写穿了哪条线,另外两类写变化和成交。 */
function marketLine(kind: MarketAlertKind, rule: WatchRule, f: Fired): string {
  const r = f.r;
  if (kind === "price_cross") {
    const verb = f.fire === "up" ? "涨破" : "跌破";
    const now = f.value == null ? "—" : cents(f.value);
    const prev = f.prev == null ? "" : `（上一轮 ${cents(f.prev)}）`;
    return `${sideName(r, rule.crossOutcome)} ${verb} ${cents(rule.crossCents ?? 0)}：现价 ${now}${prev}`;
  }
  const price =
    r.price == null ? null : `${sideName(r, 0)} ${cents(r.price * 100)}`;
  if (kind === "oi_change") {
    const c = oiChangeOf(r, rule.oiHours);
    return [
      c
        ? `未平仓量 ${rule.oiHours} 小时 ${pctText(c.pct)}（${money(c.ref)} → ${money(c.now)}）`
        : null,
      price,
    ]
      .filter(Boolean)
      .join("，");
  }
  if (kind === "price_move") {
    return [price, f.value == null ? null : `1 小时 ${pp(f.value)} 个百分点`]
      .filter(Boolean)
      .join("，");
  }
  return [
    r.vol24 == null ? null : `24h 成交 ${money(r.vol24)}`,
    f.value == null ? null : `7 日日均的 ${f.value.toFixed(1)} 倍`,
    price,
  ]
    .filter(Boolean)
    .join("，");
}

function headlineOf(
  kind: MarketAlertKind,
  rule: WatchRule,
  items: Fired[],
): string {
  if (items.length === 1) return nameOf(items[0].r);
  const n = items.length;
  if (kind === "price_move") {
    const verb =
      rule.moveDirection === "up"
        ? "涨了"
        : rule.moveDirection === "down"
          ? "跌了"
          : "变动";
    return `${n} 个市场 1 小时${verb} ${Number(rule.movePp.toFixed(1))} 个百分点以上`;
  }
  if (kind === "volume_surge") {
    return `${n} 个市场 24 小时成交到了 7 日日均的 ${Number(rule.surgeRatio.toFixed(1))} 倍以上`;
  }
  if (kind === "oi_change") {
    const verb =
      rule.oiDirection === "up"
        ? "增加"
        : rule.oiDirection === "down"
          ? "减少"
          : "变动";
    return `${n} 个市场未平仓量 ${rule.oiHours} 小时${verb} ${Number(rule.oiPct.toFixed(1))}% 以上`;
  }
  return `${n} 个市场穿过 ${cents(rule.crossCents ?? 0)}`;
}

function alertEvent(
  rule: WatchRule,
  kind: MarketAlertKind,
  fired: Fired[],
  round: number,
  nowSec: number,
  base: string,
): NotificationEvent {
  const items = sortFired(kind, fired);
  const shown = items.slice(0, MARKET_ALERT_LIST_MAX);
  const single = items.length === 1 ? items[0].r : null;
  const head = `${LABELS[kind]} · ${MARKET_ALERT_LABEL}`;
  const headline = headlineOf(kind, rule, items);
  // 只有一个市场的时候补一行 24h 成交(放量那一行里已经有了);未平仓量再补一行读到它的时刻。
  const extra = [
    single && kind !== "volume_surge" && single.vol24 != null
      ? `24h 成交 ${money(single.vol24)}`
      : null,
    single && kind === "oi_change" && single.oiAt != null
      ? `未平仓量读数 ${utc(single.oiAt)}`
      : null,
  ].filter((l): l is string => l != null);
  const lines = [
    ...shown.map((f) =>
      single
        ? marketLine(kind, rule, f)
        : `· ${nameOf(f.r)}：${marketLine(kind, rule, f)}`,
    ),
    ...extra,
    items.length > shown.length
      ? `另有 ${items.length - shown.length} 个`
      : null,
    `规则「${clean(rule.name)}」`,
  ].filter((l): l is string => Boolean(l));
  // 几个市场的消息链到总表;未平仓量变化链到未平仓量页(那里按增减排)。
  const url = single
    ? base
      ? `${base}/market/${encodeURIComponent(single.conditionId)}`
      : null
    : base
      ? `${base}${kind === "oi_change" ? "/oi" : "/markets"}`
      : null;
  const core = [`【${head}】`, headline, ...lines].join("\n").slice(0, 1400);
  return {
    eventKey: `market_alert:${kind}:${rule.id}:${round}`,
    kind,
    emittedAt: nowSec,
    title: headline,
    content: [core, `行情快照 ${utc(round)}`, url, RESEARCH_FOOTER]
      .filter(Boolean)
      .join("\n"),
    discordContent: composeDiscordResearch(
      {
        head,
        title: headline,
        lines: [...lines, `行情快照 ${utc(round)}`],
        disclaimer: RESEARCH_FOOTER,
      },
      {
        emittedAt: nowSec,
        publicUrl: base,
        url,
        linkLabel: single
          ? "查看市场"
          : kind === "oi_change"
            ? "查看未平仓量"
            : "查看总表",
      },
    ),
    url,
    conditionId: single?.conditionId ?? null,
    conditionIds: items.map((f) => f.r.conditionId),
    wallets: [],
    category: single?.category ?? null,
    usd: single?.vol24 ?? null,
    walletCount: null,
    strategyId: null,
    ruleId: rule.id,
  };
}

// ---------------------------------------------------------------- 一轮

export interface MarketAlertRun {
  /** 这一轮没做的原因:还没有行情快照、这一轮评估过了。 */
  skipped: "no_round" | "done" | null;
  round: number | null;
  rules: number;
  lookup: LookupResult | null;
  result: EvaluateResult | null;
}

/** 跟在行情快照后面:补查规则点名的市场,评估这一轮,推翻转了的。同一轮只做一次。 */
export async function runMarketAlerts(
  db: DB,
  deps: LookupDeps = {},
): Promise<MarketAlertRun> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const round = headRound(db);
  if (!round)
    return {
      skipped: "no_round",
      round: null,
      rules: 0,
      lookup: null,
      result: null,
    };
  const done = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ROUND_KEY) as { value: string } | undefined;
  if (done && Number(done.value) >= round.ts) {
    return {
      skipped: "done",
      round: round.ts,
      rules: 0,
      lookup: null,
      result: null,
    };
  }
  const rules = activeMarketRules(db, clock());
  const lookup = await refreshAlertQuotes(db, round, rules, deps);
  const result = evaluateMarketAlerts(db, round, rules, clock());
  return {
    skipped: null,
    round: round.ts,
    rules: rules.length,
    lookup,
    result,
  };
}

/** 引擎日志:推了、或者补查有没问到的才记一行。 */
export function marketAlertLogLine(r: MarketAlertRun): string | null {
  if (r.skipped || !r.result) return null;
  const missed = r.lookup ? r.lookup.asked - r.lookup.found : 0;
  if (r.result.messages === 0 && missed === 0) return null;
  const parts = [
    `[market-alerts] ${utc(r.round ?? 0)}: ${r.rules} 条规则`,
    `推 ${r.result.messages} 条（${r.result.markets} 个市场，新进收件箱 ${r.result.queued}）`,
  ];
  if (r.lookup && r.lookup.asked > 0) {
    parts.push(
      `补查 ${r.lookup.found}/${r.lookup.asked}${r.lookup.wanted > r.lookup.asked ? `（还有 ${r.lookup.wanted - r.lookup.asked} 个这一轮没问）` : ""}`,
    );
  }
  return parts.join(" · ");
}
