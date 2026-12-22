import { z } from "zod";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { fetchGammaPage, GAMMA_API, gammaQuery } from "./gammaClient";

// 结算说明(下一轮脑暴 W3,2026-12-11)。
//
// Polymarket 在市场开始交易以后,会在市场上贴「说明」(clarification):这个市场到底按什么
// 结算、哪种情况算哪边。2026-11-25 起 gamma 有了公开的列表接口 `GET /market-clarifications`
// (不要鉴权;按 market_id / event_id / question_id 过滤,也可以不过滤,limit ≤ 100 + offset
// 翻页,order + ascending 排序)。说明会改变一个市场「怎么才算赢」,持仓的人应该第一时间知道。
//
// 引擎每 10 分钟读一轮最新的说明(不过滤,按 id 从新到旧,一页 100 条,最多 5 页,碰到
// 已经存过的那一页就停),存进 market_clarifications,一条说明一行:
//   - 市场 id(gamma 的数字 id)对到 condition id:先看行情快照的 market_latest.gamma_id(12-18 之前
//     误对的是 market_latest.market_id,那是本站字典的 id,两者从来对不上,全靠下面的按 id 问 gamma);
//     对不上的(不在快照里的小市场),每轮挑最近 7 天里没对上的最多 20 条,按 id 问一次
//     gamma /markets(开着的、已关的各一次),最多试 3 轮;
//   - 第一轮(库里一条都没有)只是铺底:读到的全记成 primed,不出事件 —— 那些是以前的说明,
//     不是「刚贴的」;之后 id 比库里最大的那条还大的才算新的。翻页碰到比最大 id 小、又没存过
//     的(上游晚补的、排序变了)也只记成 primed;
//   - 「看得见」= state 是 success(或上游没给 state),showInFrontend 不是 false。看得见的那一刻
//     记在 visible_at:pending / queued 的先存着,等哪一轮变成 success 才算贴出来。
//
// 用到的地方,全是读本地表:
//   - 市场卡「结算说明」那一块(/api/market/[cid]/clarifications);
//   - 个人规则的「结算说明」事件(lib/personalEvents.ts):只给本站关注的市场 —— 这一轮
//     行情快照里的(成交最大的 1,000 个,日历和 /markets 就是它们)、持仓榜上的、或者有
//     生效规则点了名的。研究读数,不是信号;不进 /record、不算战绩,频道路由不收;
//   - /manage 健康度的行情快照卡上一行运行状态。
//
// 留 365 天(按第一次看到的时刻),每轮顺手清。上游有全部历史,删了可以重读,所以不算存档。
// 刻意不打心跳:只喂展示和个人规则,理由与行情快照相同(worker/embeddedEngine.ts)。

/** 每 10 分钟一轮。 */
export const CLARIFY_STEP_SEC = 600;
/** 一页多少条(上游上限 100)。 */
export const CLARIFY_PAGE = 100;
/** 一轮最多翻几页:平时第一页就碰到存过的。 */
export const CLARIFY_MAX_PAGES = 5;
/** 按第一次看到的时刻留多少天。 */
export const CLARIFY_KEEP_DAYS = 365;
/** 对不上市场的,每轮按 id 问 gamma 最多几条、往回看几天、每条最多试几轮。 */
export const CLARIFY_LOOKUP_MAX = 20;
export const CLARIFY_LOOKUP_DAYS = 7;
export const CLARIFY_LOOKUP_TRIES = 3;
/**
 * 试满三轮还对不上的,之后每 6 小时再问一次,直到第一次看到满 7 天:12-11 的金丝雀看到最新的几条说明
 * 指着 gamma 按 id、按事件都还查不到的市场,而同一批 id 早一点的那一轮查到过一部分,像是 gamma 晚一些
 * 才收录;三轮(半小时)就放弃会把这些说明永远挂在没有市场的状态。
 */
export const CLARIFY_LOOKUP_RETRY_SEC = 6 * 3600;
/** 上一轮成功的读数比这还旧(连着三轮没读到):/manage 标琥珀。 */
export const CLARIFY_STALE_AFTER_SEC = 40 * 60;
export const CLARIFY_RUN_KEY = "clarifications_run";
/** 上游调用的标签(/manage 的上游调用卡按它分)。 */
export const CLARIFY_LABEL = "clarifications";
/** 一条说明的正文最多存多长(上游的说明一般几百字)。 */
const CONTENT_MAX = 4000;

const optNum = z.number().int().nullable().optional().catch(null);
const optStr = z.string().nullable().optional().catch(null);
const optBool = z.boolean().nullable().optional().catch(null);

const RowSchema = z.object({
  id: z.number().int().positive(),
  marketId: optNum,
  eventId: optNum,
  questionId: optStr,
  content: optStr,
  state: optStr,
  showInFrontend: optBool,
  txHash: optStr,
  createdAt: optStr,
  txTimestamp: optStr,
});

export interface Clarification {
  id: number;
  marketId: number | null;
  eventId: number | null;
  questionId: string | null;
  content: string;
  /** 小写;上游没给就 null。 */
  state: string | null;
  showInFrontend: boolean | null;
  txHash: string | null;
  createdAt: number | null;
  txAt: number | null;
}

const isoSec = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

/** 控制字符换成空格、压掉多余的空白、截长;换行保留(说明常分段)。 */
export function cleanContent(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, CONTENT_MAX);
}

/** 上游的一页(裸数组)→ 说明。坏行单独跳过;正文是空的也跳过(没什么可看)。 */
export function parseClarifications(body: unknown): Clarification[] | null {
  if (!Array.isArray(body)) return null;
  const out: Clarification[] = [];
  for (const raw of body) {
    const p = RowSchema.safeParse(raw);
    if (!p.success) continue;
    const r = p.data;
    const content = cleanContent(r.content ?? "");
    if (content === "") continue;
    out.push({
      id: r.id,
      marketId: r.marketId ?? null,
      eventId: r.eventId ?? null,
      questionId: r.questionId?.trim() || null,
      content,
      state: r.state?.trim().toLowerCase() || null,
      showInFrontend: r.showInFrontend ?? null,
      txHash: r.txHash?.trim() || null,
      createdAt: isoSec(r.createdAt),
      txAt: isoSec(r.txTimestamp),
    });
  }
  return out;
}

/** 看得见:state 是 success 或没给,showInFrontend 不是 false。 */
export function isVisible(c: {
  state: string | null;
  showInFrontend: boolean | null;
}): boolean {
  return (
    (c.state == null || c.state === "success") && c.showInFrontend !== false
  );
}

export function clarificationsUrl(
  offset: number,
  limit = CLARIFY_PAGE,
): string {
  return `${GAMMA_API}/market-clarifications?${gammaQuery({
    limit,
    offset,
    order: "id",
    ascending: false,
  })}`;
}

export type ClarifyFetcher = (url: string) => Promise<Response>;

const defaultFetcher: ClarifyFetcher = (url) =>
  fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 12_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: CLARIFY_LABEL,
  });

/** 一页最新的说明。非 2xx、形状认不出都抛。 */
export async function fetchClarificationsPage(
  offset: number,
  fetcher: ClarifyFetcher = defaultFetcher,
): Promise<Clarification[]> {
  const res = await fetcher(clarificationsUrl(offset));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = parseClarifications(await res.json());
  if (rows == null) throw new Error("unrecognized response shape");
  return rows;
}

/**
 * gamma 数字 id → condition id(小写)。查不到的不在结果里。eventOf 是市场 id → 说明上写的事件 id:
 * 按市场 id 查不到的,再按事件 id 问一遍,从事件里挂的市场里找。
 */
export type MarketIdLookup = (
  ids: number[],
  eventOf?: ReadonlyMap<number, number>,
) => Promise<Map<number, string>>;

const CID_RE = /^0x[0-9a-fA-F]{64}$/;

/**
 * 按 id 问 gamma /markets:先开着的,缺的再 closed=true(和按 condition id 查同一个做法)。还缺的,
 * 按说明上的事件 id 问 gamma /events(同样先开着的、再 closed=true),从事件挂的市场里按 id 找:
 * 12-11 线上看到最新几条说明的市场 id 按 id 问 /markets 一个都查不到(探针 market-clarifications)。
 */
export const lookupMarketIds: MarketIdLookup = async (ids, eventOf) => {
  const out = new Map<number, string>();
  const take = (rows: Record<string, unknown>[]) => {
    for (const r of rows) {
      const id = Number(r.id);
      const cid = typeof r.conditionId === "string" ? r.conditionId : "";
      if (Number.isInteger(id) && CID_RE.test(cid)) {
        out.set(id, cid.toLowerCase());
      }
    }
  };
  if (ids.length === 0) return out;
  const open = await fetchGammaPage(
    "markets",
    { id: ids.map(String), limit: ids.length },
    { label: CLARIFY_LABEL },
  );
  take(open.rows);
  const rest = ids.filter((id) => !out.has(id));
  if (rest.length > 0) {
    const closed = await fetchGammaPage(
      "markets",
      { id: rest.map(String), closed: true, limit: rest.length },
      { label: CLARIFY_LABEL },
    );
    take(closed.rows);
  }
  const missing = new Set(ids.filter((id) => !out.has(id)));
  const eventIds = [
    ...new Set(
      [...missing]
        .map((id) => eventOf?.get(id))
        .filter((v): v is number => v != null),
    ),
  ];
  if (eventIds.length > 0) {
    const takeEvents = (rows: Record<string, unknown>[]) => {
      for (const ev of rows) {
        const markets = Array.isArray(ev.markets) ? ev.markets : [];
        take(
          (markets as Record<string, unknown>[]).filter(
            (m) => m != null && missing.has(Number(m.id)),
          ),
        );
      }
    };
    const seen = new Set<number>();
    const open = await fetchGammaPage(
      "events",
      { id: eventIds.map(String), limit: eventIds.length },
      { label: CLARIFY_LABEL },
    );
    for (const ev of open.rows) seen.add(Number(ev.id));
    takeEvents(open.rows);
    const restEvents = eventIds.filter((id) => !seen.has(id));
    if (restEvents.length > 0) {
      const closed = await fetchGammaPage(
        "events",
        { id: restEvents.map(String), closed: true, limit: restEvents.length },
        { label: CLARIFY_LABEL },
      );
      takeEvents(closed.rows);
    }
  }
  return out;
};

// ---------------------------------------------------------------- 一轮

export interface ClarifyRun {
  startedAt: number;
  ms: number;
  /** 这一轮读了几页、读到几条(去掉坏行)。 */
  pages: number;
  read: number;
  /** 这一轮新存的、其中算「刚贴的」(不是铺底)的、状态或正文变了的。 */
  added: number;
  fresh: number;
  updated: number;
  /** 这一轮新对上市场的、按 id 问 gamma 的条数。 */
  mapped: number;
  lookedUp: number;
  /** 清掉的旧行。 */
  pruned: number;
  /** 这一轮是铺底(库里原来一条都没有)。 */
  primed: boolean;
  /** 第一个报错(只给运营页看)。 */
  error: string | null;
  /** 最近一轮至少读到一页的时刻;null = 还没读到过。 */
  lastOkAt: number | null;
}

export interface ClarifyDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  fetcher?: ClarifyFetcher;
  lookup?: MarketIdLookup;
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

export function readClarifyRun(db: DB): ClarifyRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CLARIFY_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<ClarifyRun>;
    if (!(num(r.startedAt) > 0)) return null;
    return {
      startedAt: num(r.startedAt),
      ms: num(r.ms),
      pages: num(r.pages),
      read: num(r.read),
      added: num(r.added),
      fresh: num(r.fresh),
      updated: num(r.updated),
      mapped: num(r.mapped),
      lookedUp: num(r.lookedUp),
      pruned: num(r.pruned),
      primed: r.primed === true,
      error: typeof r.error === "string" ? r.error : null,
      lastOkAt: num(r.lastOkAt) > 0 ? num(r.lastOkAt) : null,
    };
  } catch {
    return null;
  }
}

const errorText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).slice(0, 200);

interface StoredBits {
  state: string | null;
  show: number | null;
  content: string;
  visible_at: number | null;
}

/** 读一轮:翻最新的说明、存新的、更新变了的、对市场、清旧的。 */
export async function runClarifyPass(
  db: DB,
  deps: ClarifyDeps = {},
): Promise<ClarifyRun> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const fetcher = deps.fetcher ?? defaultFetcher;
  const lookup = deps.lookup ?? lookupMarketIds;
  const startMs = nowMs();
  const startedAt = nowSec();
  const prev = readClarifyRun(db);
  const run: ClarifyRun = {
    startedAt,
    ms: 0,
    pages: 0,
    read: 0,
    added: 0,
    fresh: 0,
    updated: 0,
    mapped: 0,
    lookedUp: 0,
    pruned: 0,
    primed: false,
    error: null,
    lastOkAt: prev?.lastOkAt ?? null,
  };
  const maxRow = db
    .prepare("SELECT MAX(id) AS id FROM market_clarifications")
    .get() as { id: number | null };
  const maxBefore = maxRow.id;
  run.primed = maxBefore == null;
  const get = db.prepare(
    "SELECT state, show, content, visible_at FROM market_clarifications WHERE id = ?",
  );
  const ins = db.prepare(
    `INSERT INTO market_clarifications (id, market_id, event_id, question_id, condition_id, content, state, show, tx_hash, created_at, tx_at, first_seen_at, visible_at, primed, updated_at, lookup_tries)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  );
  const upd = db.prepare(
    `UPDATE market_clarifications SET content = ?, state = ?, show = ?, tx_hash = ?, tx_at = ?, visible_at = ?, updated_at = ? WHERE id = ?`,
  );
  for (let page = 0; page < CLARIFY_MAX_PAGES; page++) {
    let rows: Clarification[];
    try {
      rows = await fetchClarificationsPage(page * CLARIFY_PAGE, fetcher);
    } catch (e) {
      run.error ??= `page ${page + 1}: ${errorText(e)}`;
      break;
    }
    run.pages += 1;
    run.read += rows.length;
    const at = nowSec();
    let unseen = 0;
    db.transaction(() => {
      for (const c of rows) {
        const show = c.showInFrontend == null ? null : c.showInFrontend ? 1 : 0;
        const visible = isVisible(c);
        const old = get.get(c.id) as StoredBits | undefined;
        if (!old) {
          unseen += 1;
          const primed = run.primed || maxBefore == null || c.id <= maxBefore;
          ins.run(
            c.id,
            c.marketId,
            c.eventId,
            c.questionId,
            c.content,
            c.state,
            show,
            c.txHash,
            c.createdAt,
            c.txAt,
            at,
            visible ? at : null,
            primed ? 1 : 0,
            at,
          );
          run.added += 1;
          if (!primed) run.fresh += 1;
          continue;
        }
        if (
          old.state === c.state &&
          old.show === show &&
          old.content === c.content
        ) {
          continue;
        }
        upd.run(
          c.content,
          c.state,
          show,
          c.txHash,
          c.txAt,
          old.visible_at ?? (visible ? at : null),
          at,
          c.id,
        );
        run.updated += 1;
      }
    })();
    // 这一页一条新的都没有,或者不满一页(后面没了):不用再翻。铺底那一轮翻满为止。
    if (rows.length < CLARIFY_PAGE) break;
    if (!run.primed && unseen === 0) break;
  }
  if (run.pages > 0) run.lastOkAt = startedAt;

  // 对市场:先本地(行情快照的 market_latest.gamma_id;market_id 是本站字典的 id,不能拿来对),再按 id
  // 问 gamma。
  run.mapped += db
    .prepare(
      `UPDATE market_clarifications
       SET condition_id = (SELECT lower(l.condition_id) FROM market_latest l WHERE l.gamma_id = market_clarifications.market_id LIMIT 1)
       WHERE condition_id IS NULL AND market_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM market_latest l WHERE l.gamma_id = market_clarifications.market_id)`,
    )
    .run().changes;
  const pending = db
    .prepare(
      `SELECT market_id AS id, MAX(event_id) AS eventId FROM market_clarifications
       WHERE condition_id IS NULL AND market_id IS NOT NULL
         AND first_seen_at >= ?
         AND (lookup_tries < ? OR lookup_at IS NULL OR lookup_at <= ?)
       GROUP BY market_id
       ORDER BY MIN(lookup_tries) ASC, market_id DESC LIMIT ?`,
    )
    .all(
      startedAt - CLARIFY_LOOKUP_DAYS * 86_400,
      CLARIFY_LOOKUP_TRIES,
      startedAt - CLARIFY_LOOKUP_RETRY_SEC,
      CLARIFY_LOOKUP_MAX,
    ) as { id: number; eventId: number | null }[];
  if (pending.length > 0) {
    const ids = pending.map((p) => p.id);
    const eventOf = new Map<number, number>();
    for (const p of pending)
      if (p.eventId != null) eventOf.set(p.id, p.eventId);
    run.lookedUp = ids.length;
    try {
      const found = await lookup(ids, eventOf);
      const set = db.prepare(
        "UPDATE market_clarifications SET condition_id = ? WHERE market_id = ? AND condition_id IS NULL",
      );
      const tried = db.prepare(
        "UPDATE market_clarifications SET lookup_tries = lookup_tries + 1, lookup_at = ? WHERE market_id = ? AND condition_id IS NULL",
      );
      db.transaction(() => {
        for (const id of ids) {
          const cid = found.get(id);
          if (cid) run.mapped += set.run(cid, id).changes;
          else tried.run(startedAt, id);
        }
      })();
    } catch (e) {
      run.error ??= `lookup: ${errorText(e)}`;
    }
  }

  run.pruned = db
    .prepare("DELETE FROM market_clarifications WHERE first_seen_at < ?")
    .run(startedAt - CLARIFY_KEEP_DAYS * 86_400).changes;
  run.ms = Math.max(0, nowMs() - startMs);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    CLARIFY_RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

/** 一页都没读到、或者按 id 问 gamma 出错:每轮一行警告。 */
export function clarifyNeedsWarn(r: ClarifyRun): boolean {
  return r.error != null;
}

export function clarifyLogLine(r: ClarifyRun): string {
  const head = `[clarifications] ${r.pages} page(s), ${r.read} read, ${r.added} new (${r.fresh} fresh${r.primed ? ", priming" : ""}), ${r.updated} updated, ${r.mapped} mapped in ${r.ms} ms`;
  return r.error ? `${head}; ${r.error}` : head;
}

// ---------------------------------------------------------------- 读

export interface StoredClarification {
  id: number;
  conditionId: string | null;
  marketId: number | null;
  content: string;
  /** 上游给的贴出时刻(链上时刻优先,其次创建时刻);都没有用本站第一次看到的时刻。 */
  postedAt: number;
  /** 本站看到它贴出来的时刻。 */
  visibleAt: number;
  /** 铺底那一轮读到的(本站开始读之前就有的)。 */
  primed: boolean;
}

interface Row {
  id: number;
  condition_id: string | null;
  market_id: number | null;
  content: string;
  created_at: number | null;
  tx_at: number | null;
  first_seen_at: number;
  visible_at: number;
  primed: number;
}

const toStored = (r: Row): StoredClarification => ({
  id: r.id,
  conditionId: r.condition_id,
  marketId: r.market_id,
  content: r.content,
  postedAt: r.tx_at ?? r.created_at ?? r.first_seen_at,
  visibleAt: r.visible_at,
  primed: r.primed === 1,
});

/** 一个市场看得见的说明,新的在前,最多 `limit` 条。 */
export function readMarketClarifications(
  db: DB,
  conditionId: string,
  limit = 20,
): StoredClarification[] {
  return (
    db
      .prepare(
        `SELECT id, condition_id, market_id, content, created_at, tx_at, first_seen_at, visible_at, primed
         FROM market_clarifications
         WHERE condition_id = ? AND visible_at IS NOT NULL
         ORDER BY COALESCE(tx_at, created_at, first_seen_at) DESC, id DESC
         LIMIT ?`,
      )
      .all(conditionId.toLowerCase(), limit) as Row[]
  ).map(toStored);
}

/** 本站看到贴出来的时刻落在 [since, now] 里、不是铺底的、对上了市场的说明(给个人规则)。 */
export function readFreshClarifications(
  db: DB,
  since: number,
  now: number,
): StoredClarification[] {
  return (
    db
      .prepare(
        `SELECT id, condition_id, market_id, content, created_at, tx_at, first_seen_at, visible_at, primed
         FROM market_clarifications
         WHERE visible_at >= ? AND visible_at <= ? AND primed = 0 AND condition_id IS NOT NULL
         ORDER BY visible_at, id`,
      )
      .all(since, now) as Row[]
  ).map(toStored);
}
