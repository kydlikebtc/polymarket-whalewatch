import { accumResolution, type AccumMetaGetter } from "./accumOutcomes";
import type { AbilityFetch } from "./abilityPositions";
import {
  ABILITY_BET_KEEP_DAYS,
  ABILITY_WALLET_KEEP_DAYS,
} from "./abilitySchema";
import { passFdr, runAbilityTest } from "./abilityTest";
import type { DB } from "./db";
import { clusteredMean, type CohortStat } from "./followVerdict";
import { mapLimit } from "./mapLimit";
import type { SmartTag } from "./smartWallets";
import { logSwitch } from "./switchLog";
import { dedupKey, notionalUsd } from "./trades";
import type { Trade } from "./types";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 能力名单（R6，2026-12-24）：按「成绩明显好于运气」选聪明钱，和现在的聪明钱池并排跑。
//
// 现在的池子按赚了多少选（排行榜、评分的 40% 是净盈亏），赢家里有不少只是运气好：上线以来
// 7,105 条已结算的聪明钱提醒赢了 3,764 条，按买入价本来就该赢 3,762.5 条。这里换一把尺子：
//   1. 候选：现在的池子，加上共识窗口里至少 3 天出过 $2,000 以上买入的钱包（做市商不算）；
//   2. 检验：读它近一年的持仓，跑两道随机检验（lib/abilityTest.ts），30 个独立事件起；
//   3. 名单：所有检验过的一起过一次错误率控制（混进来的运气账户平均不超过 10%），还要近 30 天
//      出过手；每 7 天重测一次；
//   4. 并排跑：两份名单上的钱包，每个结果的第一笔 $2,000 以上买入各记一行，记下那一刻在哪份
//      名单上，结算后比「赢的比例减买入价」。
// 默认只是并排记录，不动提醒、评分、共识和任何已发布的数字。并排满 30 天、新名单超出现在的池子
// 而且超过运气能解释的范围，才该打开开关 ability_list_live：打开后「聪明钱」提醒按能力名单认
// （共识和策略信号仍按现在的池子投票，它们有自己的战绩口径）。

export const ABILITY_RULES = {
  /** 候选和并排记录都看这么大以上的买入（共识窗口的抓取下限）。 */
  floorUsd: 2_000,
  /** 池子外的钱包至少几天出过这样的买入才检验。 */
  minFillDays: 3,
  /** 至少几个独立事件才下结论。 */
  minEvents: 30,
  /** 混进来的运气账户平均不超过这个比例。 */
  fdr: 0.1,
  /** 近几天出过手才留在名单上。 */
  activeDays: 30,
  /** 多久重测一次；没读到的隔 retrySec 再试。 */
  retestSec: 7 * 86_400,
  retrySec: 6 * 3_600,
  /** 检验结果超过这么久不再算数。 */
  resultMaxAgeSec: 21 * 86_400,
  /** 每轮测几个钱包、同时几个。 */
  perPass: 12,
  concurrency: 2,
  /** 并排记录的买入价区间：太靠边的一注说明不了选得准不准。 */
  priceMin: 0.05,
  priceMax: 0.95,
  /** 并排几天、每份名单至少几个已结算的事件才下结论。 */
  compareDays: 30,
  compareMinEvents: 30,
  /** 只处理成交时间早于「抓窗口的时刻 − 这么多秒」的（等晚到的成交）。 */
  lagSec: 600,
  /** 一轮最多查几个市场的结算，没结算的隔多久再查。 */
  settleMarkets: 200,
  settleRecheckSec: 3_600,
  /** 名单比这更旧（引擎停了）就不拿来认提醒。 */
  liveMaxAgeSec: 48 * 3_600,
  /** 名单上不足这么多个钱包时不拿来认提醒。 */
  liveMinWallets: 20,
} as const;

export const ABILITY_THROUGH_KEY = "ability_through";
/** 第一次有名单的时刻：并排从这里开始算。 */
export const ABILITY_SINCE_KEY = "ability_since";
export const ABILITY_RUN_KEY = "ability_run";
export const ABILITY_LIVE_KEY = "ability_list_live";

const DAY_SEC = 86_400;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

function readConfig(db: DB, key: string): string | null {
  const r = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    { value: string | null } | undefined;
  return r?.value ?? null;
}
function writeConfig(db: DB, key: string, value: string): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    value,
  );
}

/** 现在的聪明钱池（小写），做市商除外。 */
function poolWallets(db: DB): Set<string> {
  const rows = db
    .prepare(
      `SELECT lower(sw.address) AS w FROM smart_wallets sw
         LEFT JOIN wallet_stats ws ON ws.wallet = lower(sw.address)
        WHERE COALESCE(ws.markets_traded, 0) < ?`,
    )
    .all(MARKET_MAKER_MIN_MARKETS) as { w: string }[];
  return new Set(rows.map((r) => r.w));
}

function listedWallets(db: DB): Set<string> {
  const rows = db
    .prepare("SELECT wallet FROM ability_wallets WHERE listed = 1")
    .all() as { wallet: string }[];
  return new Set(rows.map((r) => r.wallet));
}

// ---------------------------------------------------------------------------
// 共识窗口的消费者：记候选、记并排

export interface AbilityNoteInput {
  db: DB;
  trades: readonly Trade[];
  windowAtSec: number;
  effectiveSinceSec: number;
  sideFailed: boolean;
}

export interface AbilityNoteResult {
  fills: number;
  bets: number;
  claimedElsewhere: boolean;
}

/**
 * 共识循环里的一轮，不加请求：把 [上次处理到, 抓窗口的时刻 − 600 秒) 里 $2,000 以上的买入记进候选，
 * 两份名单上的钱包再记并排。处理到哪里记在 config，写库时按读到的标记认领（两个引擎同库也只算一次）；
 * 买卖有一边没抓到的窗口跳过。
 */
export function noteAbilityTrades(input: AbilityNoteInput): AbilityNoteResult {
  const idle = { fills: 0, bets: 0, claimedElsewhere: false };
  if (input.sideFailed) return idle;
  const { db } = input;
  const seen = readConfig(db, ABILITY_THROUGH_KEY);
  const parsed = Number(seen);
  const through = seen != null && parsed > 0 ? parsed : null;
  const to = input.windowAtSec - ABILITY_RULES.lagSec;
  if (through != null && to <= through) return idle;
  const from = Math.max(through ?? 0, input.effectiveSinceSec);

  const keys = new Set<string>();
  const buys: Trade[] = [];
  for (const t of input.trades) {
    if (t.side !== "BUY" || t.timestamp < from || t.timestamp >= to) continue;
    if (notionalUsd(t) < ABILITY_RULES.floorUsd) continue;
    const k = dedupKey(t);
    if (keys.has(k)) continue;
    keys.add(k);
    buys.push(t);
  }
  buys.sort((a, b) => a.timestamp - b.timestamp);

  const touch = db.prepare(
    `INSERT INTO ability_wallets (wallet, first_seen, last_seen, last_day, fill_days, fills, usd)
     VALUES (@w, @ts, @ts, @day, 1, 1, @usd)
     ON CONFLICT(wallet) DO UPDATE SET
       last_seen = MAX(last_seen, excluded.last_seen),
       fill_days = fill_days + (excluded.last_day > last_day),
       last_day = MAX(last_day, excluded.last_day),
       fills = fills + 1, usd = usd + excluded.usd`,
  );
  const bet = db.prepare(
    `INSERT OR IGNORE INTO ability_bets
       (wallet, asset, condition_id, outcome_index, event_slug, ts, price, usd, in_pool, in_ability)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  return db
    .transaction((): AbilityNoteResult => {
      const claimed =
        seen == null
          ? db
              .prepare(
                `INSERT INTO config (key, value) VALUES (?, ?)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value IS NULL`,
              )
              .run(ABILITY_THROUGH_KEY, String(to)).changes
          : db
              .prepare(
                "UPDATE config SET value = ? WHERE key = ? AND value = ?",
              )
              .run(String(to), ABILITY_THROUGH_KEY, seen).changes;
      if (claimed === 0) return { ...idle, claimedElsewhere: true };
      const pool = poolWallets(db);
      const listed = listedWallets(db);
      let bets = 0;
      for (const t of buys) {
        const w = t.proxyWallet.toLowerCase();
        const usd = notionalUsd(t);
        touch.run({ w, ts: t.timestamp, day: utcDay(t.timestamp), usd });
        const inPool = pool.has(w);
        const inList = listed.has(w);
        if (!inPool && !inList) continue;
        if (
          t.price < ABILITY_RULES.priceMin ||
          t.price > ABILITY_RULES.priceMax
        )
          continue;
        if (t.outcomeIndex == null || t.outcomeIndex > 1) continue;
        bets += bet.run(
          w,
          t.asset,
          t.conditionId.toLowerCase(),
          t.outcomeIndex,
          t.eventSlug ?? null,
          t.timestamp,
          t.price,
          usd,
          inPool ? 1 : 0,
          inList ? 1 : 0,
        ).changes;
      }
      return { fills: buys.length, bets, claimedElsewhere: false };
    })
    .immediate();
}

// ---------------------------------------------------------------------------
// 检验：挑钱包、读持仓、写结果、重排名单

/** 这一轮测谁：没测过的先（池子里的在前），其余按上次测的时刻从早到晚。 */
export function pickAbilityWallets(
  db: DB,
  nowSec: number,
  limit: number = ABILITY_RULES.perPass,
): string[] {
  const rows = db
    .prepare(
      `WITH pool AS (
         SELECT lower(sw.address) AS w FROM smart_wallets sw
       ), cand AS (
         SELECT w, 1 AS inpool FROM pool
         UNION
         SELECT wallet AS w, 0 AS inpool FROM ability_wallets
          WHERE (fill_days >= @days OR listed = 1) AND last_seen >= @active
            AND wallet NOT IN (SELECT w FROM pool)
       )
       SELECT c.w AS w FROM cand c
         LEFT JOIN ability_wallets a ON a.wallet = c.w
         LEFT JOIN wallet_stats ws ON ws.wallet = c.w
        WHERE COALESCE(ws.markets_traded, 0) < @mm
          AND (a.tested_at IS NULL
               OR a.tested_at <= CASE a.status WHEN 'error' THEN @retry ELSE @retest END)
        ORDER BY a.tested_at IS NOT NULL, a.tested_at, c.inpool DESC, a.usd DESC, c.w
        LIMIT @limit`,
    )
    .all({
      days: ABILITY_RULES.minFillDays,
      active: nowSec - ABILITY_RULES.activeDays * DAY_SEC,
      mm: MARKET_MAKER_MIN_MARKETS,
      retry: nowSec - ABILITY_RULES.retrySec,
      retest: nowSec - ABILITY_RULES.retestSec,
      limit,
    }) as { w: string }[];
  return rows.map((r) => r.w);
}

/** 重排名单：够格的结果一起过一次错误率控制，还要近 30 天出过手。返回名单上几个。 */
export function relistAbility(db: DB, nowSec: number): number {
  const rows = db
    .prepare(
      `SELECT wallet, p, last_entry_at, last_seen, listed FROM ability_wallets
        WHERE status = 'ok' AND events >= ? AND tested_at >= ? AND p IS NOT NULL`,
    )
    .all(ABILITY_RULES.minEvents, nowSec - ABILITY_RULES.resultMaxAgeSec) as {
    wallet: string;
    p: number;
    last_entry_at: number | null;
    last_seen: number;
    listed: number;
  }[];
  const pass = passFdr(
    rows.map((r) => r.p),
    ABILITY_RULES.fdr,
  );
  const active = nowSec - ABILITY_RULES.activeDays * DAY_SEC;
  const on = new Set<string>();
  rows.forEach((r, i) => {
    if (pass.has(i) && Math.max(r.last_entry_at ?? 0, r.last_seen) >= active)
      on.add(r.wallet);
  });
  const before = listedWallets(db);
  const add = db.prepare(
    "UPDATE ability_wallets SET listed = 1, listed_at = ? WHERE wallet = ?",
  );
  const drop = db.prepare(
    "UPDATE ability_wallets SET listed = 0, listed_at = NULL WHERE wallet = ?",
  );
  db.transaction(() => {
    for (const w of on) if (!before.has(w)) add.run(nowSec, w);
    for (const w of before) if (!on.has(w)) drop.run(w);
    if (on.size > 0 && readConfig(db, ABILITY_SINCE_KEY) == null)
      writeConfig(db, ABILITY_SINCE_KEY, String(nowSec));
  })();
  return on.size;
}

export interface AbilityRun {
  at: number;
  tested: number;
  failed: number;
  listed: number;
  ms: number;
}

export interface AbilityPassDeps {
  db: DB;
  fetchPositions: (wallet: string, nowSec: number) => Promise<AbilityFetch>;
  nowSec?: number;
  limit?: number;
  test?: typeof runAbilityTest;
}

/** 引擎里的一轮：测这一轮的钱包、重排名单、清旧行。没有要测的返回 null。 */
export async function runAbilityPass(
  deps: AbilityPassDeps,
): Promise<AbilityRun | null> {
  const { db } = deps;
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const t0 = Date.now();
  const wallets = pickAbilityWallets(db, nowSec, deps.limit);
  const save = db.prepare(
    `INSERT INTO ability_wallets
       (wallet, first_seen, last_seen, last_day, fill_days, tested_at, status, events, positions, cost, pnl, p_sign, p_fair, p, from_ts, last_entry_at)
     VALUES (@w, @now, 0, '', 0, @now, @status, @events, @positions, @cost, @pnl, @pSign, @pFair, @p, @from, @last)
     ON CONFLICT(wallet) DO UPDATE SET tested_at = @now, status = @status, events = @events,
       positions = @positions, cost = @cost, pnl = @pnl, p_sign = @pSign, p_fair = @pFair, p = @p,
       from_ts = @from, last_entry_at = @last`,
  );
  // 没读到的只记试过的时刻和 error，上一次的结果留着；名单只认 status = ok 的，所以会暂时离开名单
  // 的只有连续没读到的钱包，6 小时后就再试。
  const fail = db.prepare(
    `INSERT INTO ability_wallets (wallet, first_seen, last_seen, last_day, fill_days, tested_at, status)
     VALUES (@w, @now, 0, '', 0, @now, 'error')
     ON CONFLICT(wallet) DO UPDATE SET tested_at = @now, status = 'error' WHERE listed = 0`,
  );
  let failed = 0;
  await mapLimit(wallets, ABILITY_RULES.concurrency, async (w) => {
    try {
      const f = await deps.fetchPositions(w, nowSec);
      const r = await (deps.test ?? runAbilityTest)(w, f.positions);
      // 取不完而且只看到不到 90 天：近乎天天自动下单的账户，不是在挑方向。
      const busy = f.truncated && nowSec - f.from < 90 * DAY_SEC;
      save.run({
        w,
        now: nowSec,
        status: busy
          ? "busy"
          : r.events < ABILITY_RULES.minEvents
            ? "thin"
            : "ok",
        events: r.events,
        positions: r.positions,
        cost: r.cost,
        pnl: r.pnl,
        pSign: r.pSign,
        pFair: r.pFair,
        p: r.p,
        from: f.from,
        last: f.lastEntryAt,
      });
    } catch (e) {
      failed++;
      fail.run({ w, now: nowSec });
      console.warn(
        `[ability] ${w} failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  });
  const listed = relistAbility(db, nowSec);
  db.prepare(
    `DELETE FROM ability_wallets WHERE listed = 0 AND last_seen < ? AND COALESCE(tested_at, 0) < ?
        AND wallet NOT IN (SELECT lower(address) FROM smart_wallets)`,
  ).run(
    nowSec - ABILITY_WALLET_KEEP_DAYS * DAY_SEC,
    nowSec - ABILITY_WALLET_KEEP_DAYS * DAY_SEC,
  );
  db.prepare("DELETE FROM ability_bets WHERE ts < ?").run(
    nowSec - ABILITY_BET_KEEP_DAYS * DAY_SEC,
  );
  const run: AbilityRun = {
    at: nowSec,
    tested: wallets.length - failed,
    failed,
    listed,
    ms: Date.now() - t0,
  };
  writeConfig(db, ABILITY_RUN_KEY, JSON.stringify(run));
  return wallets.length === 0 ? null : run;
}

// ---------------------------------------------------------------------------
// 结算：和拆单累计同一套办法（lib/accumOutcomes.ts），骑结果回填循环

export async function settleAbilityBets(
  db: DB,
  getMeta: AccumMetaGetter,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<{ markets: number; settled: number }> {
  const cids = (
    db
      .prepare(
        `SELECT condition_id AS c, MIN(COALESCE(checked_at, 0)) AS k, MIN(ts) AS t
           FROM ability_bets
          WHERE resolved = 0 AND (checked_at IS NULL OR checked_at <= ?)
          GROUP BY condition_id ORDER BY k, t LIMIT ?`,
      )
      .all(
        nowSec - ABILITY_RULES.settleRecheckSec,
        ABILITY_RULES.settleMarkets,
      ) as { c: string }[]
  ).map((r) => r.c);
  if (cids.length === 0) return { markets: 0, settled: 0 };
  const metas = await getMeta(cids);
  const byCid = new Map(
    Object.entries(metas).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const rows = db.prepare(
    "SELECT wallet, asset, outcome_index AS oi FROM ability_bets WHERE condition_id = ? AND resolved = 0",
  );
  const settle = db.prepare(
    `UPDATE ability_bets SET resolved = 1, resolution_price = ?, checked_at = ?
      WHERE wallet = ? AND asset = ? AND resolved = 0`,
  );
  const touch = db.prepare(
    "UPDATE ability_bets SET checked_at = ? WHERE condition_id = ? AND resolved = 0",
  );
  let settled = 0;
  db.transaction(() => {
    for (const cid of cids) {
      for (const r of rows.all(cid) as {
        wallet: string;
        asset: string;
        oi: number;
      }[]) {
        const rp = accumResolution(byCid.get(cid), r.oi);
        if (rp != null)
          settled += settle.run(rp, nowSec, r.wallet, r.asset).changes;
      }
      touch.run(nowSec, cid);
    }
  })();
  return { markets: cids.length, settled };
}

// ---------------------------------------------------------------------------
// 读数

/** 一份名单的并排成绩：超额 = 结算价 − 买入价的平均（概率点），区间按事件聚簇。 */
export interface AbilitySide {
  wallets: number;
  /** 记下的买入；其中已结算的看 excess.n。 */
  bets: number;
  /** 赢的条数、按买入价本来该赢的条数（已结算的）。 */
  won: number;
  expected: number;
  excess: CohortStat;
}

export type AbilityVerdict =
  "none" | "early" | "thin" | "better" | "worse" | "luck";

export interface AbilityCompare {
  since: number | null;
  days: number;
  ability: AbilitySide;
  pool: AbilitySide;
  /** 超额之差（新名单 − 现在的池子）和 95% 区间。 */
  diff: number | null;
  lo: number | null;
  hi: number | null;
  verdict: AbilityVerdict;
}

function sideOf(
  rows: readonly {
    wallet: string;
    k: string;
    price: number;
    resolved: number;
    rp: number | null;
  }[],
): AbilitySide {
  const wallets = new Set(rows.map((r) => r.wallet));
  const done = rows.filter((r) => r.resolved === 1 && r.rp != null);
  let won = 0;
  let expected = 0;
  for (const r of done) {
    won += r.rp!;
    expected += r.price;
  }
  return {
    wallets: wallets.size,
    bets: rows.length,
    won,
    expected,
    excess: clusteredMean(
      done.map((r) => ({ cluster: r.k, v: r.rp! - r.price })),
    ),
  };
}

const seOf = (s: CohortStat): number | null =>
  s.lo == null || s.hi == null ? null : (s.hi - s.lo) / (2 * 1.96);

/** 并排成绩：从第一次有名单那一刻起，记在两份名单上的买入各算一遍。 */
export function compareAbility(db: DB, nowSec: number): AbilityCompare {
  const sinceText = readConfig(db, ABILITY_SINCE_KEY);
  const since = Number(sinceText) > 0 ? Number(sinceText) : null;
  const rows =
    since == null
      ? []
      : (db
          .prepare(
            `SELECT wallet, COALESCE(event_slug, condition_id) AS k, price, resolved,
                    resolution_price AS rp, in_pool AS ip, in_ability AS ia
               FROM ability_bets WHERE ts >= ?`,
          )
          .all(since) as {
          wallet: string;
          k: string;
          price: number;
          resolved: number;
          rp: number | null;
          ip: number;
          ia: number;
        }[]);
  const ability = sideOf(rows.filter((r) => r.ia === 1));
  const pool = sideOf(rows.filter((r) => r.ip === 1));
  const days = since == null ? 0 : Math.floor((nowSec - since) / DAY_SEC);
  const sa = seOf(ability.excess);
  const sp = seOf(pool.excess);
  let diff: number | null = null;
  let lo: number | null = null;
  let hi: number | null = null;
  if (ability.excess.ret != null && pool.excess.ret != null) {
    diff = ability.excess.ret - pool.excess.ret;
    if (sa != null && sp != null) {
      // 两份名单有重叠的钱包时，真实的误差比这小，这里偏保守。
      const se = Math.sqrt(sa * sa + sp * sp);
      lo = diff - 1.96 * se;
      hi = diff + 1.96 * se;
    }
  }
  const enough =
    ability.excess.markets >= ABILITY_RULES.compareMinEvents &&
    pool.excess.markets >= ABILITY_RULES.compareMinEvents;
  const verdict: AbilityVerdict =
    since == null
      ? "none"
      : days < ABILITY_RULES.compareDays
        ? "early"
        : !enough || lo == null || hi == null
          ? "thin"
          : lo > 0
            ? "better"
            : hi < 0
              ? "worse"
              : "luck";
  return { since, days, ability, pool, diff, lo, hi, verdict };
}

export interface AbilityWalletRow {
  wallet: string;
  inPool: boolean;
  events: number;
  cost: number;
  pnl: number;
  p: number;
  listedAt: number | null;
}

export interface AbilityReport {
  live: boolean;
  lastRun: AbilityRun | null;
  candidates: number;
  tested: number;
  status: { ok: number; thin: number; busy: number; error: number };
  listed: number;
  /** 名单里同时在现在的池子里的。 */
  overlap: number;
  /** 现在的池子（不含做市商）几个，其中检验过、够 30 个事件的几个。 */
  pool: number;
  poolTested: number;
  rows: AbilityWalletRow[];
  compare: AbilityCompare;
  rules: typeof ABILITY_RULES;
}

export const ABILITY_REPORT_ROWS = 50;

export function loadAbilityReport(db: DB, nowSec: number): AbilityReport {
  const pool = poolWallets(db);
  const all = db
    .prepare(
      `SELECT wallet, status, events, cost, pnl, p, listed, listed_at AS listedAt, tested_at AS testedAt,
              fill_days AS days FROM ability_wallets`,
    )
    .all() as {
    wallet: string;
    status: string | null;
    events: number | null;
    cost: number | null;
    pnl: number | null;
    p: number | null;
    listed: number;
    listedAt: number | null;
    testedAt: number | null;
    days: number;
  }[];
  const status = { ok: 0, thin: 0, busy: 0, error: 0 };
  let tested = 0;
  let poolTested = 0;
  let candidates = pool.size;
  for (const r of all) {
    if (!pool.has(r.wallet) && r.days >= ABILITY_RULES.minFillDays)
      candidates++;
    if (r.testedAt == null) continue;
    tested++;
    if (r.status != null && r.status in status)
      status[r.status as keyof typeof status]++;
    if (r.status === "ok" && pool.has(r.wallet)) poolTested++;
  }
  const listed = all.filter((r) => r.listed === 1);
  listed.sort((a, b) => (a.p ?? 1) - (b.p ?? 1) || (b.pnl ?? 0) - (a.pnl ?? 0));
  let lastRun: AbilityRun | null = null;
  try {
    lastRun = JSON.parse(readConfig(db, ABILITY_RUN_KEY) ?? "null");
  } catch {
    lastRun = null;
  }
  return {
    live: getAbilityLive(db),
    lastRun,
    candidates,
    tested,
    status,
    listed: listed.length,
    overlap: listed.filter((r) => pool.has(r.wallet)).length,
    pool: pool.size,
    poolTested,
    rows: listed.slice(0, ABILITY_REPORT_ROWS).map((r) => ({
      wallet: r.wallet,
      inPool: pool.has(r.wallet),
      events: r.events ?? 0,
      cost: r.cost ?? 0,
      pnl: r.pnl ?? 0,
      p: r.p ?? 1,
      listedAt: r.listedAt,
    })),
    compare: compareAbility(db, nowSec),
    rules: ABILITY_RULES,
  };
}

// ---------------------------------------------------------------------------
// 开关：聪明钱提醒按能力名单认

export function getAbilityLive(db: DB): boolean {
  return readConfig(db, ABILITY_LIVE_KEY) === "1";
}

export function setAbilityLive(db: DB, on: boolean, actor?: string): void {
  logSwitch(
    db,
    ABILITY_LIVE_KEY,
    getAbilityLive(db) ? "开" : "关",
    on ? "开" : "关",
    actor,
  );
  writeConfig(db, ABILITY_LIVE_KEY, on ? "1" : "0");
}

/** 名单现在能不能拿来认提醒：开关开着、引擎还在更新、够 20 个钱包。 */
export function abilityListUsable(db: DB, nowSec: number): boolean {
  if (!getAbilityLive(db)) return false;
  let at = 0;
  try {
    at = JSON.parse(readConfig(db, ABILITY_RUN_KEY) ?? "null")?.at ?? 0;
  } catch {
    return false;
  }
  if (nowSec - at > ABILITY_RULES.liveMaxAgeSec) return false;
  const n = db
    .prepare("SELECT COUNT(*) AS n FROM ability_wallets WHERE listed = 1")
    .get() as { n: number };
  return n.n >= ABILITY_RULES.liveMinWallets;
}

/**
 * 提醒循环认聪明钱用的标签。开关关着（默认）或名单用不了时原样返回现在的池子；开着时只留名单上的
 * 钱包，名单上、池子里没有的补一个只带盈亏的标签。
 */
export function alertSmartTags(
  db: DB,
  wallets: string[],
  base: (db: DB, wallets: string[]) => Record<string, SmartTag>,
  nowSec: number = Math.floor(Date.now() / 1000),
): Record<string, SmartTag> {
  const tags = base(db, wallets);
  if (wallets.length === 0 || !abilityListUsable(db, nowSec)) return tags;
  const out: Record<string, SmartTag> = {};
  const get = db.prepare(
    "SELECT pnl FROM ability_wallets WHERE wallet = ? AND listed = 1",
  );
  for (const w of new Set(wallets.map((x) => x.toLowerCase()))) {
    const hit = get.get(w) as { pnl: number | null } | undefined;
    if (!hit) {
      // 人工加进来的白名单钱包照常认。
      if (tags[w]?.isWhitelist) out[w] = tags[w];
      continue;
    }
    out[w] = tags[w] ?? {
      score: null,
      winRate: null,
      netPnl: hit.pnl,
      isWhitelist: false,
    };
  }
  return out;
}
