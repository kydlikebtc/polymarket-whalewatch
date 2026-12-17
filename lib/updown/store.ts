import { gzipSync } from "node:zlib";
import type { DB } from "../db";
import { parseFeeSchedule } from "../fees";
import type { CycleResult } from "./cycle";
import type { DiscoveredMarket } from "./discovery";
import type {
  CycleStatus,
  Duration,
  FeeInfo,
  Fill,
  MarketStatus,
  Side,
  Trigger,
  Variant,
} from "./types";

export interface UpdownMarketRow {
  condition_id: string;
  slug: string;
  coin: string;
  duration: Duration;
  window_start: number;
  window_end: number;
  up_token: string;
  down_token: string;
  fees_enabled: number;
  fee_json: string | null;
  status: MarketStatus;
  winner: number | null;
  downtime_sec: number;
  msg_count: number;
  /** 每秒路径 JSON(PathJson)的 gzip;null = 无路径(void / 已按保留期裁剪)。读侧见 read.getCycleDetail。 */
  path_gz: Buffer | null;
  resolved_at: number | null;
  discovered_at: number;
}

export interface UpdownCycleRow {
  id: number;
  condition_id: string;
  variant: string;
  coin: string;
  duration: Duration;
  window_start: number;
  notional: number;
  shares: number;
  status: CycleStatus;
  fills_json: string;
  triggers_json: string;
  up_sold: number;
  down_sold: number;
  proceeds: number;
  fee_usd: number | null;
  fee_known: number;
  slippage_usd: number;
  redeem_usd: number | null;
  pnl_gross: number | null;
  pnl_net: number | null;
  scenario: string | null;
  flags_json: string;
  void_reason: string | null;
  created_at: number;
  settled_at: number | null;
  /**
   * 首个止损触发距窗口起点的秒数(3 位小数);NULL = 未触发。saveCycleProgress / settleMarket 与 triggers_json
   * 同步写,2026-10-14 加列之前的行由 backfillTriggerOffsets 回填。
   */
  trigger_offset_sec: number | null;
}

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function feeInfoOf(
  row: Pick<UpdownMarketRow, "fees_enabled" | "fee_json">,
): FeeInfo {
  let schedule = null;
  if (row.fee_json) {
    try {
      schedule = parseFeeSchedule(JSON.parse(row.fee_json));
    } catch {
      schedule = null;
    }
  }
  return { feesEnabled: row.fees_enabled === 1, schedule };
}

export function upsertMarket(db: DB, m: DiscoveredMarket, nowSec: number): boolean {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO updown_markets
         (condition_id, slug, coin, duration, window_start, window_end, up_token, down_token,
          fees_enabled, fee_json, status, discovered_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,'upcoming',?)`,
    )
    .run(
      m.conditionId,
      m.slug,
      m.coin,
      m.duration,
      m.windowStart,
      m.windowEnd,
      m.upToken,
      m.downToken,
      m.feesEnabled ? 1 : 0,
      m.feeSchedule ? JSON.stringify(m.feeSchedule) : null,
      nowSec,
    );
  return r.changes === 1;
}

export function getMarket(db: DB, conditionId: string): UpdownMarketRow | null {
  return (
    (db.prepare("SELECT * FROM updown_markets WHERE condition_id = ?").get(conditionId) as
      | UpdownMarketRow
      | undefined) ?? null
  );
}

export function getMarketBySlug(db: DB, slug: string): UpdownMarketRow | null {
  return (
    (db.prepare("SELECT * FROM updown_markets WHERE slug = ?").get(slug) as
      | UpdownMarketRow
      | undefined) ?? null
  );
}

export function listMarketsByStatus(db: DB, statuses: MarketStatus[]): UpdownMarketRow[] {
  if (statuses.length === 0) return [];
  const q = statuses.map(() => "?").join(",");
  return db
    .prepare(`SELECT * FROM updown_markets WHERE status IN (${q}) ORDER BY window_start`)
    .all(...statuses) as UpdownMarketRow[];
}

export function setMarketLive(db: DB, conditionId: string): void {
  db.prepare("UPDATE updown_markets SET status='live' WHERE condition_id = ? AND status='upcoming'").run(
    conditionId,
  );
}

export function openCycles(
  db: DB,
  m: UpdownMarketRow,
  variants: readonly Variant[],
  notional: number,
  nowSec: number,
): void {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO updown_cycles
       (condition_id, variant, coin, duration, window_start, notional, shares, status, created_at)
     VALUES (?,?,?,?,?,?,?,'armed',?)`,
  );
  db.transaction(() => {
    for (const v of variants) {
      ins.run(m.condition_id, v.code, m.coin, m.duration, m.window_start, notional, notional, nowSec);
    }
  })();
}

export function listCyclesOf(db: DB, conditionId: string, status?: CycleStatus): UpdownCycleRow[] {
  return status
    ? (db
        .prepare("SELECT * FROM updown_cycles WHERE condition_id = ? AND status = ? ORDER BY variant")
        .all(conditionId, status) as UpdownCycleRow[])
    : (db
        .prepare("SELECT * FROM updown_cycles WHERE condition_id = ? ORDER BY variant")
        .all(conditionId) as UpdownCycleRow[]);
}

/**
 * 首个触发距窗口起点的秒数(3 位小数)的 SQL 表达式;tsMsExpr 为 NULL 时整式为 NULL(= 未触发)。
 * window_start 取被更新那一行自己的列。写入(saveCycleProgress / settleMarket)与回填(backfillTriggerOffsets)
 * 共用这一个式子,两条路径算出的值逐位相同。
 */
const triggerOffsetSql = (tsMsExpr: string): string =>
  `ROUND(((${tsMsExpr}) - window_start * 1000) / 1000.0, 3)`;

/** 首个触发的毫秒时间戳;triggers 由 cycle.triggersOf 按时间升序产出,首个即最早。 */
const firstTriggerMs = (triggers: readonly Trigger[]): number | null => triggers[0]?.tsMs ?? null;

/** 触发/成交发生即落库(崩溃最多丢几秒);只写还在挂着的轮。trigger_offset_sec 与 triggers_json 同步写。 */
export function saveCycleProgress(
  db: DB,
  conditionId: string,
  variant: string,
  fills: Fill[],
  triggers: Trigger[],
): void {
  db.prepare(
    `UPDATE updown_cycles SET fills_json = ?, triggers_json = ?, trigger_offset_sec = ${triggerOffsetSql("?")}
      WHERE condition_id = ? AND variant = ? AND status = 'armed'`,
  ).run(JSON.stringify(fills), JSON.stringify(triggers), firstTriggerMs(triggers), conditionId, variant);
}

/**
 * 待回填的行:trigger_offset_sec 为空而 triggers_json 非空,且首个触发带数值 tsMs。坏 JSON / 缺 tsMs 的行
 * 不匹配、保持 NULL —— CASE 保证先 json_valid 再取值(json_extract / json_type 遇到非 JSON 直接抛
 * malformed JSON,一行坏数据就会让 openDb 失败;AND 不保证求值顺序,所以不用 AND 短路)。
 * 前两个条件与 schema.ts 的部分索引 idx_updown_cycles_offset_backfill 的 WHERE 逐字一致,查询计划才会走那个索引。
 */
const BACKFILL_WHERE = `trigger_offset_sec IS NULL AND triggers_json != '[]'
   AND (CASE WHEN json_valid(triggers_json) THEN json_type(triggers_json, '$[0].tsMs') END) IN ('integer', 'real')`;

/** 回填前的只读探测与回填语句本身(导出只为让测试钉住查询计划)。 */
export const BACKFILL_PROBE_SQL = `SELECT 1 FROM updown_cycles WHERE ${BACKFILL_WHERE} LIMIT 1`;
export const BACKFILL_TRIGGER_OFFSETS_SQL = `UPDATE updown_cycles
   SET trigger_offset_sec = ${triggerOffsetSql("CASE WHEN json_valid(triggers_json) THEN json_extract(triggers_json, '$[0].tsMs') END")}
 WHERE ${BACKFILL_WHERE}`;

/**
 * 一次性回填 2026-10-14 加列之前写下的轮(返回更新的行数)。幂等:补过的行不再匹配,再跑返回 0。
 * initializeUpdownSchema 每次都调(即每次 openDb、每个 API 请求一次),所以稳态必须又快又不拿写锁:
 * - 先只读探测 —— UPDATE 哪怕 0 行也要开写事务(WAL 写锁,与引擎的写事务互斥:对方持锁时等满 busy timeout
 *   再抛 SQLITE_BUSY),没有待回填的行就不碰它;
 * - 探测与 UPDATE 都走部分索引,无事可做时常数时间(30 万行轮表 —— 第一阶段 90 天保留量 —— 无索引整表扫实测约 27 ms)。
 */
export function backfillTriggerOffsets(db: DB): number {
  if (db.prepare(BACKFILL_PROBE_SQL).get() === undefined) return 0;
  return db.prepare(BACKFILL_TRIGGER_OFFSETS_SQL).run().changes;
}

/**
 * 路径按 gzip level 6 落库(path_gz):原 JSON 实测 5m 窗口 16–29 KB、15m 窗口 49–86 KB,约 100 MB/天;
 * 压缩 4.0–4.7 倍(设计 §7 实测表)。
 */
export const PATH_GZIP_LEVEL = 6;

export interface EndMarketInput {
  /** 路径 JSON 原文;endMarket 负责压缩进 path_gz。null = 不存路径。 */
  pathJson: string | null;
  msgCount: number;
  downtimeSec: number;
  nowSec: number;
  /** 非 null = 整窗所有轮 void(断线 / 引擎重启 / 停用)。 */
  voidReason: string | null;
}

const VOID_DAILY = `
INSERT INTO updown_daily (day, variant, coin, duration, n_void, updated_at)
VALUES (?,?,?,?,1,?)
ON CONFLICT(day, variant, coin, duration) DO UPDATE SET n_void = n_void + 1, updated_at = excluded.updated_at`;

export function endMarket(db: DB, conditionId: string, p: EndMarketInput): void {
  const row = getMarket(db, conditionId);
  if (!row) return;
  const pathGz = p.pathJson == null ? null : gzipSync(p.pathJson, { level: PATH_GZIP_LEVEL });
  db.transaction(() => {
    db.prepare(
      "UPDATE updown_markets SET status='ended', path_gz = ?, msg_count = ?, downtime_sec = ? WHERE condition_id = ? AND status IN ('upcoming','live')",
    ).run(pathGz, p.msgCount, p.downtimeSec, conditionId);
    if (p.voidReason) {
      const vars = db
        .prepare("SELECT variant FROM updown_cycles WHERE condition_id = ? AND status = 'armed'")
        .all(conditionId) as { variant: string }[];
      db.prepare(
        "UPDATE updown_cycles SET status='void', void_reason = ? WHERE condition_id = ? AND status = 'armed'",
      ).run(p.voidReason, conditionId);
      const bump = db.prepare(VOID_DAILY);
      const day = utcDay(row.window_start);
      for (const v of vars) bump.run(day, v.variant, row.coin, row.duration, p.nowSec);
    } else {
      db.prepare("UPDATE updown_cycles SET status='ended' WHERE condition_id = ? AND status = 'armed'").run(
        conditionId,
      );
    }
  })();
}

/** 结算循环读到的列:待结算 / stuck 复查的候选行。不含 path_gz 等大字段 —— 积压上千个市场时每拍都要整表列一遍。 */
export type SettleCandidate = Pick<
  UpdownMarketRow,
  "condition_id" | "slug" | "coin" | "duration" | "window_start" | "window_end" | "status"
>;
const CANDIDATE_COLS = "m.condition_id, m.slug, m.coin, m.duration, m.window_start, m.window_end, m.status";

/** 待结算 = 已结束且至少还有一轮 ended(全 void 的市场走 closeVoidMarket,不去问 gamma)。listSettleable 与 countSettleable 共用。 */
const SETTLEABLE_WHERE = `m.status = 'ended' AND m.window_end <= ?
          AND EXISTS (SELECT 1 FROM updown_cycles c WHERE c.condition_id = m.condition_id AND c.status = 'ended')`;

/** 全部待结算市场(只取 SettleCandidate 的列),按 window_end 升序;每拍取哪一批由 runner 按上次检查时间轮转决定。 */
export function listSettleable(db: DB, beforeSec: number): SettleCandidate[] {
  return db
    .prepare(`SELECT ${CANDIDATE_COLS} FROM updown_markets m WHERE ${SETTLEABLE_WHERE} ORDER BY m.window_end`)
    .all(beforeSec) as SettleCandidate[];
}

/** 待结算市场数(与 listSettleable 同一谓词,只数不取行):录制器状态行的「待结算」。 */
export function countSettleable(db: DB, beforeSec: number): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM updown_markets m WHERE ${SETTLEABLE_WHERE}`).get(beforeSec) as { n: number })
    .n;
}

/** 全部 stuck 市场(列同 listSettleable,不读 path_gz),按 window_end 升序:每小时复查的候选。 */
export function listStuck(db: DB): SettleCandidate[] {
  return db
    .prepare(`SELECT ${CANDIDATE_COLS} FROM updown_markets m WHERE m.status = 'stuck' ORDER BY m.window_end`)
    .all() as SettleCandidate[];
}

/** 已结束但没有任何 ended 轮(全部 void)的市场:直接收档,不查 gamma、不会被判 stuck。 */
export function listVoidOnly(db: DB, beforeSec: number): UpdownMarketRow[] {
  return db
    .prepare(
      `SELECT m.* FROM updown_markets m
        WHERE m.status = 'ended' AND m.window_end <= ?
          AND NOT EXISTS (SELECT 1 FROM updown_cycles c WHERE c.condition_id = m.condition_id AND c.status = 'ended')
        ORDER BY m.window_end`,
    )
    .all(beforeSec) as UpdownMarketRow[];
}

export function closeVoidMarket(db: DB, conditionId: string, nowSec: number): boolean {
  return (
    db
      .prepare("UPDATE updown_markets SET status='settled', resolved_at = ? WHERE condition_id = ? AND status = 'ended'")
      .run(nowSec, conditionId).changes === 1
  );
}

const SETTLE_CYCLE = `
UPDATE updown_cycles SET status='settled', fills_json = @fills, triggers_json = @triggers,
  trigger_offset_sec = ${triggerOffsetSql("@first_trigger_ms")},
  up_sold = @up_sold, down_sold = @down_sold, proceeds = @proceeds, fee_usd = @fee_usd, fee_known = @fee_known,
  slippage_usd = @slippage, redeem_usd = @redeem, pnl_gross = @pnl_gross, pnl_net = @pnl_net,
  scenario = @scenario, flags_json = @flags, settled_at = @now
WHERE condition_id = @cid AND variant = @variant AND status = 'ended'`;

const SETTLE_DAILY = `
INSERT INTO updown_daily (day, variant, coin, duration, n, n_no_trigger, n_loser_stopped, n_winner_stopped,
  n_both_stopped, n_fills, n_fee_unknown, n_unfilled_loss, pnl_net_sum, pnl_gross_sum, fee_sum, slippage_sum,
  win_sum, n_win, loss_sum, n_loss, updated_at)
VALUES (@day, @variant, @coin, @duration, 1, @no_trigger, @loser, @winner, @both, @fills, @fee_unknown,
  @unfilled_loss, @pnl_net, @pnl_gross, @fee, @slip, @win, @n_win, @loss, @n_loss, @now)
ON CONFLICT(day, variant, coin, duration) DO UPDATE SET
  n = n + 1,
  n_no_trigger = n_no_trigger + excluded.n_no_trigger,
  n_loser_stopped = n_loser_stopped + excluded.n_loser_stopped,
  n_winner_stopped = n_winner_stopped + excluded.n_winner_stopped,
  n_both_stopped = n_both_stopped + excluded.n_both_stopped,
  n_fills = n_fills + excluded.n_fills,
  n_fee_unknown = n_fee_unknown + excluded.n_fee_unknown,
  n_unfilled_loss = n_unfilled_loss + excluded.n_unfilled_loss,
  pnl_net_sum = pnl_net_sum + excluded.pnl_net_sum,
  pnl_gross_sum = pnl_gross_sum + excluded.pnl_gross_sum,
  fee_sum = fee_sum + excluded.fee_sum,
  slippage_sum = slippage_sum + excluded.slippage_sum,
  win_sum = win_sum + excluded.win_sum,
  n_win = n_win + excluded.n_win,
  loss_sum = loss_sum + excluded.loss_sum,
  n_loss = n_loss + excluded.n_loss,
  updated_at = excluded.updated_at`;

/**
 * 一次结清该市场全部 ended 轮。cycles 行 changes≠1 的(已结算 / void)跳过且不进日汇总
 * —— 重复调用不会把日汇总累加两次。返回实际结算的轮数。
 */
export function settleMarket(
  db: DB,
  conditionId: string,
  winner: Side,
  results: { variant: string; result: CycleResult }[],
  nowSec: number,
): number {
  const row = getMarket(db, conditionId);
  if (!row) return 0;
  const upd = db.prepare(SETTLE_CYCLE);
  const daily = db.prepare(SETTLE_DAILY);
  const day = utcDay(row.window_start);
  let settled = 0;
  db.transaction(() => {
    for (const { variant, result: r } of results) {
      const pnlForSums = r.pnlNet ?? r.pnlGross;
      const changed = upd.run({
        fills: JSON.stringify(r.fills),
        triggers: JSON.stringify(r.triggers),
        first_trigger_ms: firstTriggerMs(r.triggers),
        up_sold: r.upSold,
        down_sold: r.downSold,
        proceeds: r.proceeds,
        fee_usd: r.feeUsd,
        fee_known: r.feeUsd == null ? 0 : 1,
        slippage: r.slippageUsd,
        redeem: r.redeemUsd,
        pnl_gross: r.pnlGross,
        pnl_net: r.pnlNet,
        scenario: r.scenario,
        flags: JSON.stringify(r.flags),
        now: nowSec,
        cid: conditionId,
        variant,
      }).changes;
      if (changed !== 1) continue;
      settled++;
      // 经济口径按「赢方是否被卖出」而不是结局标签:赢方卖出 = 反转亏损(那些份额不再赎回);
      // 赢方未卖、输方卖出 = 盈利(哪怕标签是 both_stopped);都没卖 = 与持有到结算相同。
      const winnerSold = winner === "up" ? r.upSold : r.downSold;
      const loserSold = winner === "up" ? r.downSold : r.upSold;
      const isLoss = winnerSold > 0;
      const isWin = !isLoss && loserSold > 0;
      const lossScenario = r.scenario === "winner_stopped" || r.scenario === "both_stopped";
      daily.run({
        day,
        variant,
        coin: row.coin,
        duration: row.duration,
        // 三个结局计数按标签记(与 n_no_trigger 一起恰好划分 n);盈亏两边才按赢方是否卖出。
        no_trigger: r.scenario === "no_trigger" ? 1 : 0,
        loser: r.scenario === "loser_stopped" ? 1 : 0,
        winner: r.scenario === "winner_stopped" ? 1 : 0,
        both: r.scenario === "both_stopped" ? 1 : 0,
        fills: r.fills.length,
        fee_unknown: r.feeUsd == null ? 1 : 0,
        // 亏损结局里赢方始终没成交的轮:盈亏与持有到结算(或盈利)相同,不能算进反转率。
        unfilled_loss: lossScenario && !isLoss ? 1 : 0,
        pnl_net: pnlForSums,
        pnl_gross: r.pnlGross,
        fee: r.feeUsd ?? 0,
        slip: r.slippageUsd,
        win: isWin ? pnlForSums : 0,
        n_win: isWin ? 1 : 0,
        loss: isLoss ? pnlForSums : 0,
        n_loss: isLoss ? 1 : 0,
        now: nowSec,
      });
    }
    db.prepare(
      "UPDATE updown_markets SET status='settled', winner = ?, resolved_at = ? WHERE condition_id = ? AND status IN ('ended','stuck')",
    ).run(winner === "up" ? 0 : 1, nowSec, conditionId);
  })();
  return settled;
}

export function markStuck(db: DB, conditionId: string): void {
  db.prepare("UPDATE updown_markets SET status='stuck' WHERE condition_id = ? AND status='ended'").run(
    conditionId,
  );
}

export function pruneRetention(
  db: DB,
  nowSec: number,
  days: { path: number; cycle: number },
): { paths: number; cycles: number; markets: number; metas: number; sessions: number } {
  const pathBefore = nowSec - days.path * 86_400;
  const cycleBefore = nowSec - days.cycle * 86_400;
  // 一个事务:中途失败不会留下「市场删了、轮还在」之类的半截状态。
  return db.transaction(() => {
    const paths = db
      .prepare("UPDATE updown_markets SET path_gz = NULL WHERE path_gz IS NOT NULL AND window_end < ?")
      .run(pathBefore).changes;
    // 到期窗口的轮不论状态一起删(stuck 市场下永远 ended 的轮、从未挂起的 upcoming 市场都不能成为孤儿)。
    const cycles = db
      .prepare("DELETE FROM updown_cycles WHERE window_start < ?")
      .run(cycleBefore).changes;
    // 每次结算查询都给 market_meta 留一行永久缓存的 closed 行(lib/gamma getMarketMeta,约 3000 行/天),
    // 没有别处会删:随到期市场一起删,必须在删 updown_markets 之前(子查询靠它找 condition_id)。
    // 但 market_meta 是共享表,有读者直接读表、不会重拉:lib/channelScorecard.ts 全表读 meta、按告警
    // payload.conditionId 关联费率(行没了那条告警就成 fee-unknown,永久剔出战绩),lib/seo.ts 按 condition_id
    // 读单行 —— 所以被告警引用的 condition_id 一律保留。json_valid 先挡住坏 payload:json_extract 遇到非 JSON
    // 直接抛 malformed JSON,一行坏数据就会让每小时的整次裁剪失败回滚(channelScorecard 本身也按坏 payload 防御)。
    const metas = db
      .prepare(
        `DELETE FROM market_meta
          WHERE condition_id IN (SELECT condition_id FROM updown_markets WHERE window_end < ?)
            AND condition_id NOT IN (
              SELECT cid FROM (
                SELECT CASE WHEN json_valid(payload) THEN json_extract(payload, '$.conditionId') END AS cid FROM alerts
              ) WHERE cid IS NOT NULL
            )`,
      )
      .run(cycleBefore).changes;
    const markets = db
      .prepare("DELETE FROM updown_markets WHERE window_end < ?")
      .run(cycleBefore).changes;
    const sessions = db.prepare("DELETE FROM updown_sessions WHERE opened_at < ?").run(nowSec - 7 * 86_400)
      .changes;
    return { paths, cycles, markets, metas, sessions };
  })();
}

/**
 * 开连接时落一行会话。conditionId = 这条连接所属的市场(每个市场一条连接);windowStart = 该市场的窗口起点。
 * 旧版(每 5 分钟窗口一条连接)留下的行 condition_id 为 NULL。
 */
export function openSessionRow(
  db: DB,
  p: { conditionId: string; windowStart: number; openedAt: number; assets: number },
): number {
  return Number(
    db
      .prepare("INSERT INTO updown_sessions (condition_id, window_start, opened_at, assets) VALUES (?,?,?,?)")
      .run(p.conditionId, p.windowStart, p.openedAt, p.assets).lastInsertRowid,
  );
}

/**
 * 录制器最近一次断线(RecorderSession.status().lastClose)→ 会话行 last_close 的文本:「<code> <reason>」,
 * 判死(code 为 null)与空 reason 都写成「-」,如 "1013 slow consumer"、"- silent";从没断过线为 null。
 */
export function lastCloseText(lc: { code: number | null; reason: string } | null): string | null {
  return lc ? `${lc.code ?? "-"} ${lc.reason || "-"}` : null;
}

/**
 * 关连接时落库会话计数;errors / skipped 是录制器的错误数与预筛跳过数(RecorderSession.status()),
 * lastClose 是最近一次断线(lastCloseText 的格式;整段没断过线为 null)。
 */
export function closeSessionRow(
  db: DB,
  id: number,
  p: {
    closedAt: number;
    msgs: number;
    reconnects: number;
    downtimeMs: number;
    errors: number;
    skipped: number;
    error: string | null;
    lastClose: string | null;
    /** 盘口编号的漏更新 / 过期丢弃 / 等全量毫秒(RecorderSession.status().seq);缺省 0。 */
    seqGaps?: number;
    seqStale?: number;
    resyncMs?: number;
  },
): void {
  db.prepare(
    "UPDATE updown_sessions SET closed_at = ?, msgs = ?, reconnects = ?, downtime_ms = ?, errors = ?, skipped = ?, error = ?, last_close = ?, seq_gaps = ?, seq_stale = ?, resync_ms = ? WHERE id = ?",
  ).run(
    p.closedAt,
    p.msgs,
    p.reconnects,
    Math.round(p.downtimeMs),
    p.errors,
    p.skipped,
    p.error,
    p.lastClose,
    p.seqGaps ?? 0,
    p.seqStale ?? 0,
    Math.round(p.resyncMs ?? 0),
    id,
  );
}

/**
 * 收尾上个引擎进程留下的未关闭会话行(引擎没有优雅退出钩子,进程一死行就停在 closed_at IS NULL)。
 * 不分行是谁开的:只能在本进程开出任何连接之前调用(runner 的第一拍,不论录制开没开)。
 * 计数列不动 —— 那些数从没落库,保持建表默认的 0;error 记原因,运营页据此把计数显示成「—」。
 */
export function closeStaleSessions(db: DB, nowSec: number, reason: string): number {
  return db
    .prepare("UPDATE updown_sessions SET closed_at = ?, error = ? WHERE closed_at IS NULL")
    .run(nowSec, reason).changes;
}

export interface RecorderStatus {
  enabled: boolean;
  updatedAt: number;
  lastTickSec: number;
  /** 在线连接,每个市场一条(2026-10-14 起;此前是每 5 分钟窗口一条)。 */
  sessions: {
    /** 所属市场的窗口起点。 */
    windowStart: number;
    /** 所属市场(可选:每 5 分钟窗口一条连接时的旧状态行没有)。 */
    conditionId?: string;
    slug?: string;
    connected: boolean;
    msgs: number;
    reconnects: number;
    lastMsgMs: number | null;
  }[];
  liveMarkets: number;
  pendingSettlement: number;
  msgsPerSec: number;
  /** 发现层连续没找到市场的批次数(可选:旧状态行没有)。 */
  discoveryFailStreak?: number;
  /** 发现层停滞秒数(0 = 正常;可选)。 */
  discoveryStallSec?: number;
  /** 单独关闭的策略键(settings.disabledKeys,如 `btc_5m`;可选:2026-10-14 之前的状态行没有)。 */
  disabledKeys?: string[];
}

const STATUS_KEY = "updown_recorder_status";

/** 录制器实时状态走 config 表:页面只读库,不读进程内存(ARCHITECTURE「只在 SQLite 相遇」)。 */
export function setRecorderStatus(db: DB, s: RecorderStatus): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(STATUS_KEY, JSON.stringify(s));
}

export function getRecorderStatus(db: DB): RecorderStatus | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(STATUS_KEY) as
    | { value: string | null }
    | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as RecorderStatus;
  } catch {
    return null;
  }
}
