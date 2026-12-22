import { dataApiV2Url } from "./dataApiV2";
import type { DB } from "./db";
import { fetchWithRetry, TRANSIENT_STATUS } from "./fetchWithRetry";
import { gammaJsonArray, gammaNumber, parseGammaTs } from "./gamma";
import { gammaPages, type GammaFetcher, type GammaRow } from "./gammaClient";
import { mapLimit } from "./mapLimit";
import {
  HOLDERS_PER_SIDE,
  NEG_RISK_NO_BURN_ADDRESS,
  parseHoldersBody,
  type RawHolder,
  type RawHolderGroup,
} from "./marketHolders";
import { parseSnapshotRow } from "./marketSnapshot";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";

// 结算清零记录(Coinglass 方向第一期 ③,2026-11-10)。
//
// 预测市场没有杠杆,也就没有爆仓;最接近的是结算:输的一侧手里的份额一文不值,建仓花的
// 钱归零。这里给每个结算了的市场记一行:输的一侧有多少人、多少份额、多少建仓成本清了
// 零,再记清零最多的几个钱包。以后的「结算清零榜」读它。
//
// 为什么是结算之后读,而不是结算之前存持有人快照(方案里原来的写法):2026-11-10 实测,
// /v2/holders 对已结算的市场照样作答,输的一侧的持有人和建仓成本都还在(现价、现值是 0,
// 未实现盈亏 = −建仓成本),四周前结算的市场也是。输家手里的份额没有东西可赎,所以一直
// 留在名单上;赢的一侧随着赎回一点点走空。结算后读一次,读到的正是「结算那一刻还拿着
// 的人」,不用猜哪个市场快结算了(gamma 的 endDate 和真正的结算时刻能差几个月),也不用
// 每 6 小时存一轮没人读的快照。上游哪天不再给已结算市场的持有人,金丝雀的
// holders-resolved 探针会报,那时再改回结算前存快照。
//
// 怎么读:
//   1. gamma /markets/keyset?closed=true&order=closedTime&ascending=false&volume_num_min=…
//      按真正的结算时刻从新到旧列出结算了的市场(早赢家发现用的是同一个列表,金丝雀有
//      探针)。每 10 分钟列一次,从游标(config.wipeout_cursor)往前多看 2 小时:gamma 上
//      一个市场变成 closed 的时刻可以比它的 closedTime 晚。
//   2. 该记、还没记的市场(按结算时间从旧到新,一轮最多 30 个),各问一次
//      /v2/holders?condition=…&include_pnl=true&limit=100,取输的那个结果的一组。
//   3. 一个市场记一行 settle_wipeout,清零成本最多的 10 个钱包记进 settle_wipeout_loser。
//
// 记哪些市场:累计成交不少于 $100,000、正好一个结果的结算价是 1 另一个是 0(五五开、
// 退款的不记;价格只是贴近 1 和 0 的不算结算价,那可能是收盘了还没出结果)、不在 UMA
// 争议中、不是短周期盘(5 分钟、15 分钟、整点涨跌盘:一天几百个,和行情快照同一条线)。
// 实测这样的市场一小时结算十来个。
//
// 口径(读这两张表的页面要写清楚):
//   - 名单是上游按份额排的前 100 名。给满 100 条(capped = 1)说明名单外还有人,人数、
//     份额、成本都只是前 100 名的合计,是下限。
//   - 成本是 entry_cost_usdc(不含手续费,和市场卡持有人表同一个口径)。上游没给成本、
//     或者成本是 0 的持有人(转账、拆分、负风险转换得来的份额)算人数和份额,不算成本;
//     cost_holders / cost_shares 是成本已知的那部分。
//   - 只看输的这一侧。同一个钱包可能在另一侧赚了(对冲、做市);读的那一刻它还在赢的
//     一侧的名单上就标 both_sides = 1,但赢的一侧会赎走,所以这个标记是下限。两边都持有、
//     并且已经赎回的钱包,输的那一侧的份额也一起销掉了,不在名单上。
//   - 负风险盘的 No 一侧剔除 NegRiskAdapter 的销毁地址(同市场卡)。
//   - holders 为 NULL 的行 = 这个市场问满了次数还是读不到名单,不是没有人被清零。
//
// 失败怎么办:不原地重试。上游没答(超时、5xx、429)的市场留给下一轮,游标停在它那里;
// 一轮里没答满 6 次就收手。上游答了但用不了(空的、两边对不上、4xx)的,问满 4 次记一行
// 没有名单的。名单上输的一侧还标着不低的现值(爆冷的结果,持有人接口还没把它改成 0)
// 的,等它改过来再记,和一直没答的一样最多问 36 次(6 小时),到头也记一行没有名单的,
// 免得一个市场把游标永远卡住。
//
// 记录从哪里开始、中间缺哪几段,自己记着(config.wipeout_since / wipeout_gaps,
// readWipeoutCoverage):第一轮往回补 24 小时,那之前的结算不在表里;引擎停了好几天,
// 列表翻完 10 页(1,000 行)还没翻到上次的游标,中间那一段就没列到,记成一段缺口。按天
// 加总的页面要拿这两样把不完整的日子标出来,不能把缺的当成那天没有人被清零。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。**不打心跳。**

export const WIPEOUT_LIST_LABEL = "wipeoutList";
export const WIPEOUT_HOLDERS_LABEL = "wipeoutHolders";
/** 两轮之间隔多久(秒)。 */
export const WIPEOUT_STEP_SEC = 600;
/** 只记累计成交不少于这么多美元的市场。 */
export const WIPEOUT_MIN_VOLUME_USD = 100_000;
/** 第一次跑(还没有游标)往回补多久。 */
export const WIPEOUT_BACKFILL_SEC = 24 * HOUR_SEC;
/** 每轮从游标往前多看这么久:晚出现在列表里的市场靠它捡回来。 */
export const WIPEOUT_OVERLAP_SEC = 2 * HOUR_SEC;
export const WIPEOUT_PAGE_SIZE = 100;
/** 一轮最多翻几页列表;翻完还没到游标就是有一段没读到(引擎停了好几天)。 */
export const WIPEOUT_MAX_PAGES = 10;
/** 一轮最多读几个市场的持有人。 */
export const WIPEOUT_PER_PASS = 30;
export const WIPEOUT_CONCURRENCY = 2;
/** 一轮最多花这么久:过了就不再发新请求。 */
export const WIPEOUT_BUDGET_MS = 120_000;
/** 一轮里上游没答满这么多次就收手。 */
export const WIPEOUT_ABORT_AFTER = 6;
/** 上游答了但用不了,一个市场最多问几次。 */
export const WIPEOUT_MAX_TRIES = 4;
/**
 * 上游一直没答、或者名单上输的一侧还没被标成 0,一个市场最多问几次(一轮一次,36 次是
 * 6 小时)。
 */
export const WIPEOUT_MAX_ERRORS = 36;
/** 每个市场记清零成本最多的几个钱包。 */
export const WIPEOUT_TOP_LOSERS = 10;
/** 钱包明细留多少天;每个市场的那一行一直留。 */
export const WIPEOUT_LOSER_KEEP_DAYS = 400;

/** 结算价和 1、0 最多差这么多才认。挂单簿上最小的一档是 0.0001,成交价到不了这里。 */
export const WIPEOUT_SETTLED_EPS = 1e-6;

export const WIPEOUT_CURSOR_KEY = "wipeout_cursor";
export const WIPEOUT_RUN_KEY = "wipeout_run_at";
/** 记录从哪个结算时刻开始是全的(第一轮定下来,以后不动)。 */
export const WIPEOUT_SINCE_KEY = "wipeout_since";
/** 没列到的那几段:JSON `[[from, to], …]`,从旧到新,只留最近 20 段。 */
export const WIPEOUT_GAPS_KEY = "wipeout_gaps";
export const WIPEOUT_GAPS_KEPT = 20;

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

function writeInt(db: DB, key: string, value: number): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    String(value),
  );
}

/** 一段没列到的结算:结算时刻在 (from, to) 之间的市场不在表里。 */
export interface WipeoutGap {
  from: number;
  to: number;
}

function readGaps(db: DB): WipeoutGap[] {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(WIPEOUT_GAPS_KEY) as { value: string | null } | undefined;
  if (!row?.value) return [];
  try {
    const raw: unknown = JSON.parse(row.value);
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((g): WipeoutGap[] =>
      Array.isArray(g) &&
      Number.isInteger(g[0]) &&
      Number.isInteger(g[1]) &&
      g[1] > g[0]
        ? [{ from: g[0], to: g[1] }]
        : [],
    );
  } catch {
    return [];
  }
}

/**
 * 记录的范围:从哪个结算时刻开始(null = 还没跑过),中间缺哪几段(从旧到新)。读这两张表
 * 的页面用它标出不完整的日子。
 */
export function readWipeoutCoverage(db: DB): {
  since: number | null;
  gaps: WipeoutGap[];
} {
  return { since: readInt(db, WIPEOUT_SINCE_KEY), gaps: readGaps(db) };
}

// ---------------------------------------------------------------- 列表

/** 一个结算了、该记一行的市场。 */
export interface ClosedMarket {
  conditionId: string;
  /** gamma 的 closedTime(真正的结算时刻,unix 秒)。 */
  closedAt: number;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  /** 输的那个结果的序号:结算价是 0 的那个。 */
  loser: 0 | 1;
  loserName: string | null;
  winnerName: string | null;
  negRisk: boolean;
  /** 累计成交(美元)。 */
  volume: number;
  /** 两个结果的 token,和结果同序;这一行没给就是 null。 */
  tokenIds: [string, string] | null;
}

export type WipeoutSkip = "small" | "short" | "disputed" | "no_loser";

export type ClosedRow =
  | { kind: "market"; market: ClosedMarket }
  | {
      kind: "skip";
      reason: WipeoutSkip;
      conditionId: string;
      closedAt: number;
    };

/**
 * gamma 已结算列表里的一行 → 该记的市场,或者不记的原因。读不出 conditionId、
 * closedTime,或者这一行自己说还没 closed,是 null(这一行不看)。
 */
export function parseClosedRow(
  row: GammaRow,
  minVolume: number = WIPEOUT_MIN_VOLUME_USD,
): ClosedRow | null {
  const s = parseSnapshotRow(row);
  if (!s || row.closed !== true) return null;
  const closedAt = parseGammaTs(
    typeof row.closedTime === "string" ? row.closedTime : null,
  );
  if (closedAt == null) return null;
  const skip = (reason: WipeoutSkip): ClosedRow => ({
    kind: "skip",
    reason,
    conditionId: s.conditionId,
    closedAt,
  });
  if (s.volTotal == null || s.volTotal < minVolume) return skip("small");
  if (s.shortWindow) return skip("short");
  if (s.umaStatus === "disputed") return skip("disputed");

  // 结算价直接读 outcomePrices:SnapshotRow.price 在缺价时会退到最后成交价,这里不能用。
  const prices = gammaJsonArray(row.outcomePrices).map((p) => gammaNumber(p));
  if (prices.length !== 2) return skip("no_loser");
  const [p0, p1] = prices;
  const settled = (win: number | null, lose: number | null): boolean =>
    win != null &&
    lose != null &&
    win >= 1 - WIPEOUT_SETTLED_EPS &&
    lose <= WIPEOUT_SETTLED_EPS;
  let loser: 0 | 1;
  if (settled(p0, p1)) loser = 1;
  else if (settled(p1, p0)) loser = 0;
  else return skip("no_loser");

  const tokens = gammaJsonArray(row.clobTokenIds).map((t) => String(t));
  const names = [s.outcome0, s.outcome1];
  return {
    kind: "market",
    market: {
      conditionId: s.conditionId,
      closedAt,
      slug: s.slug,
      title: s.title,
      eventSlug: s.eventSlug,
      eventTitle: s.eventTitle,
      loser,
      loserName: names[loser],
      winnerName: names[1 - loser],
      negRisk: s.negRisk,
      volume: s.volTotal,
      tokenIds:
        tokens.length === 2 && tokens[0] !== "" && tokens[1] !== ""
          ? [tokens[0], tokens[1]]
          : null,
    },
  };
}

export interface ClosedListing {
  /** 结算时刻不早于 sinceSec 的行,从新到旧;同一个市场只留一次。 */
  rows: ClosedRow[];
  /** 翻到了 sinceSec 之前,或者列表到头了。false = 页数用完了还没翻到。 */
  reachedSince: boolean;
  pages: number;
  /** 看到的最旧一行的结算时刻(可以比 sinceSec 早);一行都没看到是 null。 */
  oldestSeenAt: number | null;
}

/** 按结算时刻从新到旧列出结算了的市场,翻到 sinceSec 为止。gamma 两条路都不通就抛。 */
export async function listClosedMarkets(opts: {
  sinceSec: number;
  minVolume?: number;
  pageSize?: number;
  maxPages?: number;
  fetcher?: GammaFetcher;
}): Promise<ClosedListing> {
  const {
    sinceSec,
    minVolume = WIPEOUT_MIN_VOLUME_USD,
    pageSize = WIPEOUT_PAGE_SIZE,
    maxPages = WIPEOUT_MAX_PAGES,
    fetcher,
  } = opts;
  const out: ClosedListing = {
    rows: [],
    reachedSince: false,
    pages: 0,
    oldestSeenAt: null,
  };
  const seen = new Set<string>();
  const pages = gammaPages(
    "markets",
    {
      closed: true,
      order: "closedTime",
      ascending: false,
      volume_num_min: minVolume > 0 ? minVolume : null,
    },
    {
      label: WIPEOUT_LIST_LABEL,
      fetcher,
      pageSize,
      maxPages,
      timeoutMs: 15_000,
    },
  );
  for await (const pg of pages) {
    out.pages = pg.page + 1;
    let stale = false;
    for (const raw of pg.rows) {
      const row = parseClosedRow(raw, minVolume);
      if (!row) continue;
      const { conditionId, closedAt } =
        row.kind === "market" ? row.market : row;
      if (out.oldestSeenAt == null || closedAt < out.oldestSeenAt) {
        out.oldestSeenAt = closedAt;
      }
      if (closedAt < sinceSec) {
        stale = true; // 从新到旧:再往下都更旧
        continue;
      }
      if (seen.has(conditionId)) continue;
      seen.add(conditionId);
      out.rows.push(row);
    }
    if (stale || pg.last) {
      out.reachedSince = true;
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- 持有人

export type HoldersFetcher = (url: string) => Promise<Response>;

const defaultHoldersFetcher: HoldersFetcher = (url) =>
  fetchWithRetry(url, {
    // 不原地重试:失败的留给 10 分钟后的下一轮。
    attempts: 1,
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: WIPEOUT_HOLDERS_LABEL,
  });

/** 上游答了非 2xx。 */
export class HoldersHttpError extends Error {
  constructor(readonly status: number) {
    super(`holders ${status}`);
    this.name = "HoldersHttpError";
  }
}

/**
 * 一个结算了的市场每边按份额前 100 名的持有人(带成本),一次请求。`cacheBust` 是整轮
 * 共用的 `_cb`:要的是此刻的名单。上游答非 2xx 抛 HoldersHttpError。
 */
export async function fetchClosedHolders(
  conditionId: string,
  cacheBust: string,
  fetcher: HoldersFetcher = defaultHoldersFetcher,
): Promise<RawHolderGroup[]> {
  const res = await fetcher(
    dataApiV2Url("/holders", {
      condition: conditionId,
      include_pnl: true,
      limit: HOLDERS_PER_SIDE,
      _cb: cacheBust,
    }),
  );
  if (!res.ok) throw new HoldersHttpError(res.status);
  return parseHoldersBody(await res.json());
}

export interface WipeoutLoser {
  wallet: string;
  shares: number;
  /** 建仓成本(美元,不含手续费);上游没给或者是 0 就是 null。 */
  cost: number | null;
  /** 读的那一刻它也在赢的一侧的名单上。 */
  bothSides: boolean;
}

/** 输的一侧的名单汇总。金额、份额都没取整。 */
export interface WipeoutReading {
  holders: number;
  /** 上游这一侧给满了条数:名单外还有人。 */
  capped: boolean;
  shares: number;
  /** 成本已知的持有人的成本合计、人数、份额。 */
  cost: number;
  costHolders: number;
  costShares: number;
  /** 清零成本最多的几个,成本从大到小(成本不知道的排在后面,按份额)。 */
  losers: WipeoutLoser[];
}

export type LosingSide =
  | { ok: true; reading: WipeoutReading }
  /**
   * empty = 上游没给这个市场任何一边;mismatch = token 和持有人行上的结果序号对不上;
   * unsettled = 「输的一侧」的现值还超过份额的一半:持有人接口还没把它标成 0(刚结算、
   * 结果爆冷),或者两边认反了。哪一种都不记,晚点再读。
   */
  | { ok: false; reason: "empty" | "mismatch" | "unsettled" };

const knownCost = (h: RawHolder): number | null =>
  h.entryCostUsd != null && h.entryCostUsd > 0 ? h.entryCostUsd : null;

/**
 * 从 /v2/holders 的分组里取输的那一侧,汇总。纯函数。
 *
 * 哪一组是输的一侧:先按 gamma 的 clobTokenIds(和结果同序)认 token,没有 token 时
 * 用持有人行上的 outcome_index。两个都有而且对不上就不认(mismatch);「输的一侧」的
 * 现值超过份额的一半(结算后应该是 0)也不认(unsettled)。宁可晚点再读,也不把赢的
 * 一侧记成清零。上游只给了赢的一侧:输的一侧没有人,是一行全 0 的读数,不是失败。
 */
export function summarizeLosingSide(
  groups: RawHolderGroup[],
  market: Pick<ClosedMarket, "loser" | "tokenIds">,
  limitPerSide: number = HOLDERS_PER_SIDE,
): LosingSide {
  let lose: RawHolderGroup | undefined;
  let win: RawHolderGroup | undefined;
  for (const g of groups) {
    const t = market.tokenIds ? market.tokenIds.indexOf(g.tokenId) : -1;
    const byToken = t === 0 || t === 1 ? t : null;
    const rowIdx =
      g.holders.find((h) => h.outcomeIndex != null)?.outcomeIndex ?? null;
    const byRow = rowIdx === 0 || rowIdx === 1 ? rowIdx : null;
    if (byToken != null && byRow != null && byToken !== byRow) {
      return { ok: false, reason: "mismatch" };
    }
    const idx = byToken ?? byRow;
    if (idx == null) continue;
    if (idx === market.loser) lose = g;
    else win = g;
  }
  if (!lose && !win) return { ok: false, reason: "empty" };

  const holders = (lose?.holders ?? []).filter(
    (h) => h.wallet !== NEG_RISK_NO_BURN_ADDRESS,
  );
  let shares = 0;
  let value = 0;
  let cost = 0;
  let costHolders = 0;
  let costShares = 0;
  for (const h of holders) {
    shares += h.shares;
    value += h.valueUsd ?? 0;
    const c = knownCost(h);
    if (c != null) {
      cost += c;
      costHolders += 1;
      costShares += h.shares;
    }
  }
  if (shares > 0 && value > shares / 2) {
    return { ok: false, reason: "unsettled" };
  }

  const winners = new Set((win?.holders ?? []).map((h) => h.wallet));
  const losers = [...holders]
    .sort(
      (a, b) =>
        (knownCost(b) ?? -1) - (knownCost(a) ?? -1) || b.shares - a.shares,
    )
    .slice(0, WIPEOUT_TOP_LOSERS)
    .map((h) => ({
      wallet: h.wallet,
      shares: h.shares,
      cost: knownCost(h),
      bothSides: winners.has(h.wallet),
    }));
  return {
    ok: true,
    reading: {
      holders: holders.length,
      capped: (lose?.served ?? 0) >= limitPerSide,
      shares,
      cost,
      costHolders,
      costShares,
      losers,
    },
  };
}

// ---------------------------------------------------------------- 一轮

/**
 * 进程内:每个市场已经问过几次(重启清零,最多多问几次)。refused = 上游答了但用不了;
 * waited = 上游没答,或者名单上输的一侧还没被标成 0。
 */
const tries = new Map<string, { refused: number; waited: number }>();

/** 测试用:清掉进程内的次数记录。 */
export function resetWipeoutState(): void {
  tries.clear();
}

export interface WipeoutDeps {
  nowSec?: () => number;
  /** 毫秒时钟,只用来算这一轮花了多久。 */
  nowMs?: () => number;
  listFetcher?: GammaFetcher;
  holdersFetcher?: HoldersFetcher;
  perPass?: number;
  budgetMs?: number;
  maxPages?: number;
}

export interface WipeoutPassResult {
  /** 这一轮从哪个结算时刻往后列的。 */
  sinceSec: number;
  pages: number;
  /** 列表里的行数(含不记的)。 */
  listed: number;
  /** 列表里不记的行,按原因。 */
  skipped: Record<WipeoutSkip, number>;
  /** 该记、这一轮开始时还没记的。 */
  due: number;
  /** 这一轮问了几个。 */
  asked: number;
  /** 读到名单并记下的。 */
  recorded: number;
  /** 问满了次数还是读不到名单,记了一行没有名单的。 */
  unreadable: number;
  /** 这一轮没读成、留给下一轮的(问了的)。 */
  failed: number;
  /** 这一轮之后还没记的(含没轮到问的)。 */
  pending: number;
  /** 列表翻完了页数还没翻到上次读到的地方:中间这一段结算没列到,不在表里。 */
  gap: WipeoutGap | null;
  /** 上游没答的次数太多,提前收手了。 */
  aborted: boolean;
  lastError: string | null;
  /** 这一轮之后的游标;没动过是原来的值(可能是 null)。 */
  cursor: number | null;
  pruned: number;
  ms: number;
}

/**
 * 一轮:列出新结算的市场,给还没记的各读一次输的一侧的持有人,记下来。读到的在这一轮
 * 末尾一个事务里写;列表读不到会抛(什么都不写,游标不动)。
 */
export async function runWipeoutPass(
  db: DB,
  deps: WipeoutDeps = {},
): Promise<WipeoutPassResult> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const perPass = deps.perPass ?? WIPEOUT_PER_PASS;
  const budgetMs = deps.budgetMs ?? WIPEOUT_BUDGET_MS;

  const startedMs = nowMs();
  const startSec = nowSec();
  const prevCursor = readInt(db, WIPEOUT_CURSOR_KEY);
  const sinceSec =
    prevCursor == null
      ? startSec - WIPEOUT_BACKFILL_SEC
      : prevCursor - WIPEOUT_OVERLAP_SEC;

  const listing = await listClosedMarkets({
    sinceSec,
    fetcher: deps.listFetcher,
    maxPages: deps.maxPages,
  });
  // 上次读到了哪里:游标;一直没有该记的市场时是上一轮开始的时刻(那一轮列到了头)。
  const coveredTo = prevCursor ?? readInt(db, WIPEOUT_RUN_KEY);
  const gap: WipeoutGap | null =
    coveredTo != null &&
    !listing.reachedSince &&
    listing.oldestSeenAt != null &&
    listing.oldestSeenAt > coveredTo
      ? { from: coveredTo, to: listing.oldestSeenAt }
      : null;

  const result: WipeoutPassResult = {
    sinceSec,
    pages: listing.pages,
    listed: listing.rows.length,
    skipped: { small: 0, short: 0, disputed: 0, no_loser: 0 },
    due: 0,
    asked: 0,
    recorded: 0,
    unreadable: 0,
    failed: 0,
    pending: 0,
    gap,
    aborted: false,
    lastError: null,
    cursor: prevCursor,
    pruned: 0,
    ms: 0,
  };

  const isKnown = db.prepare(
    "SELECT 1 FROM settle_wipeout WHERE condition_id = ?",
  );
  const due: ClosedMarket[] = [];
  let newestAt: number | null = null;
  for (const row of listing.rows) {
    const closedAt = row.kind === "market" ? row.market.closedAt : row.closedAt;
    if (newestAt == null || closedAt > newestAt) newestAt = closedAt;
    if (row.kind === "skip") {
      result.skipped[row.reason] += 1;
      continue;
    }
    if (!isKnown.get(row.market.conditionId)) due.push(row.market);
  }
  // 从旧到新:游标只能停在最旧的那个没记的市场上。
  due.sort(
    (a, b) =>
      a.closedAt - b.closedAt || a.conditionId.localeCompare(b.conditionId),
  );
  result.due = due.length;
  const batch = due.slice(0, perPass);

  const done: {
    m: ClosedMarket;
    reading: WipeoutReading | null;
    at: number;
  }[] = [];
  const cacheBust = String(startSec);
  let noAnswer = 0;
  try {
    await mapLimit(batch, WIPEOUT_CONCURRENCY, async (m) => {
      if (noAnswer >= WIPEOUT_ABORT_AFTER || nowMs() - startedMs > budgetMs) {
        if (noAnswer >= WIPEOUT_ABORT_AFTER) result.aborted = true;
        return;
      }
      result.asked += 1;
      const t = tries.get(m.conditionId) ?? { refused: 0, waited: 0 };
      tries.set(m.conditionId, t);
      let why: string;
      try {
        const side = summarizeLosingSide(
          await fetchClosedHolders(
            m.conditionId,
            cacheBust,
            deps.holdersFetcher,
          ),
          m,
        );
        if (side.ok) {
          done.push({ m, reading: side.reading, at: nowSec() });
          return;
        }
        // 还没标成 0 的慢慢等(上游答了,不算进「没答」的次数);别的问几次就算了。
        if (side.reason === "unsettled") t.waited += 1;
        else t.refused += 1;
        why = `holders ${side.reason}`;
      } catch (e) {
        why = e instanceof Error ? e.message : String(e);
        if (e instanceof HoldersHttpError && !TRANSIENT_STATUS.has(e.status)) {
          t.refused += 1;
        } else {
          t.waited += 1;
          noAnswer += 1;
        }
      }
      result.lastError = why;
      if (t.refused >= WIPEOUT_MAX_TRIES || t.waited >= WIPEOUT_MAX_ERRORS) {
        done.push({ m, reading: null, at: nowSec() });
      } else {
        result.failed += 1;
      }
    });
  } finally {
    if (done.length > 0) {
      const written = writeRecords(db, done);
      result.recorded = written.recorded;
      result.unreadable = written.unreadable;
    }
    for (const d of done) tries.delete(d.m.conditionId);
  }

  const handled = new Set(done.map((d) => d.m.conditionId));
  const left = due.filter((m) => !handled.has(m.conditionId));
  result.pending = left.length;
  // 游标:还有没记的,停在其中最旧的那个;都记完了,走到列表里最新的那一行。
  const cursor =
    left.length > 0
      ? left[0].closedAt
      : newestAt != null
        ? Math.max(prevCursor ?? 0, newestAt)
        : prevCursor;
  result.cursor = cursor;
  // 游标、缺口、起点、跑过的时刻一起写:游标过了缺口,缺口就得已经记下。
  db.transaction(() => {
    if (cursor != null && cursor !== prevCursor) {
      writeInt(db, WIPEOUT_CURSOR_KEY, cursor);
    }
    if (gap) {
      const gaps = [...readGaps(db), gap].slice(-WIPEOUT_GAPS_KEPT);
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
      ).run(WIPEOUT_GAPS_KEY, JSON.stringify(gaps.map((g) => [g.from, g.to])));
    }
    if (readInt(db, WIPEOUT_SINCE_KEY) == null) {
      // 第一轮:列到了 24 小时前就从那里算;页数用完了没列到,从列到的最旧一行算。
      writeInt(
        db,
        WIPEOUT_SINCE_KEY,
        listing.reachedSince ? sinceSec : (listing.oldestSeenAt ?? startSec),
      );
    }
    writeInt(db, WIPEOUT_RUN_KEY, startSec);
  })();
  result.pruned = pruneWipeoutLosers(db, startSec);
  result.ms = nowMs() - startedMs;
  return result;
}

/** 一轮读到的,一个事务写下去。已经有这个市场的行(并发、重启)就不动它。 */
function writeRecords(
  db: DB,
  done: { m: ClosedMarket; reading: WipeoutReading | null; at: number }[],
): { recorded: number; unreadable: number } {
  const marketId = db.prepare(
    "SELECT id FROM series_market WHERE condition_id = ?",
  );
  const ins = db.prepare(
    `INSERT OR IGNORE INTO settle_wipeout
       (condition_id, closed_at, read_at, market_id, slug, title, event_slug, event_title,
        loser, loser_name, winner_name, neg_risk, vol,
        holders, capped, shares, cost, cost_holders, cost_shares)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insLoser = db.prepare(
    `INSERT OR REPLACE INTO settle_wipeout_loser
       (closed_at, wipeout_id, rank, wallet, shares, cost, both_sides)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const out = { recorded: 0, unreadable: 0 };
  db.transaction(() => {
    for (const { m, reading: r, at } of done) {
      const dict = marketId.get(m.conditionId) as { id: number } | undefined;
      const info = ins.run(
        m.conditionId,
        m.closedAt,
        at,
        dict?.id ?? null,
        m.slug,
        m.title,
        m.eventSlug,
        m.eventTitle,
        m.loser,
        m.loserName,
        m.winnerName,
        m.negRisk ? 1 : 0,
        Math.round(m.volume),
        r ? r.holders : null,
        r?.capped ? 1 : 0,
        r ? Math.round(r.shares) : null,
        r ? Math.round(r.cost) : null,
        r ? r.costHolders : null,
        r ? Math.round(r.costShares) : null,
      );
      if (info.changes === 0) continue;
      if (!r) {
        out.unreadable += 1;
        continue;
      }
      out.recorded += 1;
      const id = Number(info.lastInsertRowid);
      r.losers.forEach((l, i) => {
        insLoser.run(
          m.closedAt,
          id,
          i + 1,
          l.wallet,
          Math.round(l.shares),
          l.cost == null ? null : Math.round(l.cost),
          l.bothSides ? 1 : 0,
        );
      });
    }
  })();
  return out;
}

/** 钱包明细里比 400 天还旧的,从表头删,一次最多一天的量。每个市场的那一行不删。 */
export function pruneWipeoutLosers(db: DB, nowSec: number): number {
  const cutoff = nowSec - WIPEOUT_LOSER_KEEP_DAYS * DAY_SEC;
  const oldest = (
    db
      .prepare("SELECT MIN(closed_at) AS t FROM settle_wipeout_loser")
      .get() as {
      t: number | null;
    }
  ).t;
  if (oldest == null || oldest >= cutoff) return 0;
  return db
    .prepare("DELETE FROM settle_wipeout_loser WHERE closed_at < ?")
    .run(Math.min(cutoff, oldest + DAY_SEC)).changes;
}

// ---------------------------------------------------------------- 日志

const iso = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 16) + "Z";

/** 出了问题的轮次打一行警告;别的轮次是 null。 */
export function wipeoutWarnLine(r: WipeoutPassResult): string | null {
  if (r.failed === 0 && r.unreadable === 0 && !r.gap && !r.aborted) return null;
  return (
    `[wipeout] ${r.recorded} recorded` +
    (r.unreadable > 0
      ? ` · ${r.unreadable} given up without a holder list`
      : "") +
    (r.failed > 0 ? ` · ${r.failed} to retry (${r.lastError ?? "?"})` : "") +
    (r.aborted ? " · stopped early" : "") +
    (r.gap
      ? ` · the closed list ran out of pages: markets settled between ${iso(r.gap.from)} and ${iso(r.gap.to)} were not listed and are not recorded`
      : "") +
    ` · ${r.pending} still queued · ${(r.ms / 1000).toFixed(1)}s`
  );
}

/**
 * [hour, hour + 1h) 里记下的市场的一行小结(按读到的时刻算);一个都没有是 null。先按结算
 * 时刻的索引圈出近 7 天的行再数:补记更早的结算时这一行会少算,它只是日志。
 */
export function wipeoutHourLine(db: DB, hour: number): string | null {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(holders IS NULL) AS unreadable, SUM(cost) AS cost
         FROM settle_wipeout
        WHERE closed_at >= ? AND read_at >= ? AND read_at < ?`,
    )
    .get(hour - 7 * DAY_SEC, hour, hour + HOUR_SEC) as {
    n: number;
    unreadable: number | null;
    cost: number | null;
  };
  if (row.n === 0) return null;
  const at = new Date(hour * 1000).toISOString().slice(0, 13);
  return (
    `[wipeout] ${at}h: ${row.n} settled market(s) recorded` +
    ` · $${Math.round(row.cost ?? 0).toLocaleString("en-US")} of listed cost wiped` +
    ((row.unreadable ?? 0) > 0
      ? ` · ${row.unreadable} without a holder list`
      : "")
  );
}
