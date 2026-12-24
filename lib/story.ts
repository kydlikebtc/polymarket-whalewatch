import { randomBytes } from "node:crypto";
import type { AccumMetaGetter } from "./accumOutcomes";
import { accumResolution } from "./accumOutcomes";
import type { DB } from "./db";
import { inLivePriceBand } from "./liveMarkets";
import {
  assetMetaReader,
  buildPositions,
  readBuildOrders,
  type PositionBuild,
} from "./orders/builds";
import {
  storyHeadline,
  storyPost,
  storyResult,
  type StoryFacts,
  type StoryOutcome,
  type StoryState,
} from "./storyText";
import { notionalUsd } from "./trades";
import type { Trade } from "./types";
import { parseSlug } from "./updown/slugs";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 每日鲸鱼故事（下一轮优化 R17，2026-12-24）：每天从过去 24 小时里挑一次最值得讲的大额买入，做成一页
// 网页（/story/<日期>）、中英两张分享图和两份可以直接发的文案，先发给运营者看，由他决定公开不公开。
// 没点「公开」之前，只有带预览码的地址打得开；系统自己不往任何对外的地方发。
//
// 挑法（STORY_RULES）：
//   1. 本站记下的买入合单，同一个钱包、同一个结果、相邻不超过 1 小时的并成一次出手。
//   2. 合计 $50,000 以上、均价 5–95¢、不是做市商、没有差不多大的反向单、没有卖掉一半以上；
//      5 分钟和 15 分钟的涨跌盘不算；同一个钱包 7 天、同一个事件 3 天内讲过的不再讲。
//   3. 按金额、拆的笔数、买得有多冷门打分。押对押错不加分也不减分：只挑赢的来讲，看的人会以为
//      跟着鲸鱼就能赚钱。
//   4. 分最高的五个，到 Polymarket 把这个钱包在这个市场上的成交重新读一遍，按读到的逐笔成交重算
//      金额、笔数、均价，再打一次分，取最高的。本站平时不抓 $2,000 以下的成交，拆得很碎的单子要重读
//      才数得清；公开出去的每个数也因此都对过上游。
//   一个都不够格的那天没有故事，不拿小单凑。
//
// 上游用量：一天最多 STORY_RULES.candidates 个钱包，每个 1–4 页；没结算的故事一小时查一次市场信息
// （和拆单累计共用本地缓存）。

export const STORY_RULES = {
  /** 每天几点（UTC）以后挑：1 点是新加坡上午 9 点。 */
  fromHourUtc: 1,
  /** 过了这个钟点还没挑成（上游一直不通）就算了，明天再来。 */
  untilHourUtc: 12,
  /** 没挑成的话隔多久再试。 */
  retrySec: 30 * 60,
  windowSec: 24 * 3_600,
  minUsd: 50_000,
  /** 相邻两笔（两张合单）最多隔多久还算同一次出手。 */
  gapSec: 3_600,
  /** 一次出手从头到尾最长多久。 */
  maxSpanSec: 12 * 3_600,
  /** 买了这么大比例的另一边、或者卖掉这么大比例，就不算一个方向上的下注。 */
  undonePct: 50,
  sameWalletDays: 7,
  sameEventDays: 3,
  /** 一天最多到上游核对几个。 */
  candidates: 5,
  /** 逐笔列表最多存几笔。 */
  maxFills: 300,
  /** 没结算的故事隔多久查一次、最多追多少天。 */
  recheckSec: 3_600,
  trackDays: 180,
} as const;

/** 开关：运营者不想要每天这条消息时关掉（config 表，默认开）。 */
export const STORY_DAILY_KEY = "story_daily";
const PICK_KEY = "story_pick";

export type StoryStatus = "draft" | "published" | "skipped";

/** 一笔买入：[时刻, 金额, 价格]。 */
export type StoryFill = [ts: number, usd: number, price: number];

export interface StoryBody extends StoryFacts {
  v: 1;
  wallet: string;
  conditionId: string;
  outcomeIndex: number;
  slug: string | null;
  eventSlug: string | null;
  category: string | null;
  subcategory: string | null;
  maxFillUsd: number;
  minPrice: number;
  maxPrice: number;
  /** 当时在不在本站的聪明钱名单里。 */
  smart: boolean;
  /** 这个钱包到那天为止的净盈亏；本站没有它的读数是 null。 */
  walletPnl: number | null;
  /** 它参与过几个市场。 */
  walletMarkets: number | null;
  rows: StoryFill[];
}

export interface Story {
  day: string;
  status: StoryStatus;
  previewKey: string;
  body: StoryBody;
  createdAt: number;
  decidedAt: number | null;
  outcome: StoryOutcome;
}

const DAY = 86_400;
export const storyDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 地址里的日期；认不出来是 null。 */
export const parseStoryDay = (raw: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const at = Date.parse(`${raw}T00:00:00Z`);
  return Number.isFinite(at) && storyDay(at / 1000) === raw ? raw : null;
};

// ---------------------------------------------------------------- 挑

export interface StoryCandidate {
  wallet: string;
  asset: string;
  conditionId: string;
  outcome: string;
  outcomeIndex: number;
  title: string;
  slug: string | null;
  eventSlug: string | null;
  usd: number;
  vwap: number;
  fills: number;
  firstTs: number;
  lastTs: number;
  smart: boolean;
  score: number;
}

/** 越大、拆得越碎、买得越冷门，越值得讲。不看输赢。 */
export function storyScore(c: {
  usd: number;
  vwap: number;
  fills: number;
}): number {
  const size = Math.min(5, Math.log2(c.usd / STORY_RULES.minUsd));
  const split = c.fills >= 30 ? 3 : c.fills >= 20 ? 2 : c.fills >= 10 ? 1 : 0;
  const cold = c.vwap <= 0.25 ? 2 : c.vwap <= 0.4 ? 1 : 0;
  return size + split + cold;
}

const undone = (part: number, whole: number): boolean =>
  part * 100 >= whole * STORY_RULES.undonePct;

/** 本地合单里够格的，按分数从高到低。零上游。 */
export function storyCandidates(db: DB, nowSec: number): StoryCandidate[] {
  const since = nowSec - STORY_RULES.windowSec;
  // 多读一段：跨过窗口起点的那一次出手要看得到开头。
  const builds = buildPositions(
    readBuildOrders(db, null, since - STORY_RULES.maxSpanSec),
    nowSec,
    {
      gapSec: STORY_RULES.gapSec,
      maxSpanSec: STORY_RULES.maxSpanSec,
      exitPct: STORY_RULES.undonePct,
    },
  );
  const meta = assetMetaReader(db);
  const statsOf = db.prepare(
    "SELECT markets_traded AS n FROM wallet_stats WHERE wallet = ?",
  );
  const orderOf = db.prepare("SELECT fills, smart FROM orders WHERE id = ?");
  const told = toldBefore(db, nowSec);
  const out: StoryCandidate[] = [];
  for (const b of builds) {
    if (b.lastTs < since || b.exited) continue;
    if (b.usd < STORY_RULES.minUsd) continue;
    if (b.vwap == null || !inLivePriceBand(b.vwap)) continue;
    const m = meta(b);
    if (!m.conditionId || !m.outcome || m.outcomeIndex == null || !m.title)
      continue;
    if (parseSlug(m.slug ?? "") || parseSlug(m.eventSlug ?? "")) continue;
    if (told.wallets.has(b.wallet)) continue;
    if (m.eventSlug && told.events.has(m.eventSlug)) continue;
    const stats = statsOf.get(b.wallet) as { n: number | null } | undefined;
    if (stats?.n != null && stats.n >= MARKET_MAKER_MIN_MARKETS) continue;
    let fills = 0;
    let smart = false;
    for (const o of b.members) {
      const row = o.key.startsWith("order:")
        ? (orderOf.get(Number(o.key.slice(6))) as
            { fills: number; smart: number } | undefined)
        : undefined;
      fills += row?.fills ?? 1;
      if (row?.smart) smart = true;
    }
    const c = {
      wallet: b.wallet,
      asset: b.asset,
      conditionId: m.conditionId,
      outcome: m.outcome,
      outcomeIndex: m.outcomeIndex,
      title: m.title,
      slug: m.slug,
      eventSlug: m.eventSlug,
      usd: b.usd,
      vwap: b.vwap,
      fills,
      firstTs: b.firstTs,
      lastTs: b.lastTs,
      smart,
    };
    out.push({ ...c, score: storyScore(c) });
  }
  return out
    .filter((c) => !hedged(c, builds, meta))
    .sort((a, b) => b.score - a.score || b.usd - a.usd);
}

/** 同一个钱包在同一个市场上买过差不多大的另一边。 */
function hedged(
  c: StoryCandidate,
  builds: readonly PositionBuild[],
  meta: ReturnType<typeof assetMetaReader>,
): boolean {
  let other = 0;
  for (const b of builds) {
    if (b.wallet !== c.wallet || b.asset === c.asset) continue;
    if (meta(b).conditionId === c.conditionId) other += b.usd;
  }
  return undone(other, c.usd);
}

function toldBefore(
  db: DB,
  nowSec: number,
): { wallets: Set<string>; events: Set<string> } {
  const rows = db
    .prepare(
      "SELECT wallet, event_slug AS ev, created_at AS at FROM whale_stories WHERE created_at >= ?",
    )
    .all(
      nowSec -
        Math.max(STORY_RULES.sameWalletDays, STORY_RULES.sameEventDays) * DAY,
    ) as { wallet: string; ev: string | null; at: number }[];
  const within = (at: number, days: number) => at >= nowSec - days * DAY;
  return {
    wallets: new Set(
      rows
        .filter((r) => within(r.at, STORY_RULES.sameWalletDays))
        .map((r) => r.wallet),
    ),
    events: new Set(
      rows
        .filter((r) => r.ev && within(r.at, STORY_RULES.sameEventDays))
        .map((r) => r.ev as string),
    ),
  };
}

// ---------------------------------------------------------------- 核对

export type StoryNumbers = Pick<
  StoryBody,
  | "usd"
  | "shares"
  | "vwap"
  | "fills"
  | "firstTs"
  | "lastTs"
  | "maxFillUsd"
  | "minPrice"
  | "maxPrice"
  | "rows"
>;

/**
 * 按上游读到的逐笔成交重算这一次出手。trades 是这个钱包在这个市场上的全部成交（吃单和挂单都要）。
 * 同一笔链上交易里的几行算一笔。重算以后不够格（不到门槛、买了另一边、卖掉了一半以上）是 null。
 */
export function storyNumbers(
  c: Pick<StoryCandidate, "asset" | "conditionId" | "firstTs" | "lastTs">,
  trades: readonly Trade[],
): StoryNumbers | null {
  const byTx = new Map<string, { ts: number; usd: number; shares: number }>();
  let i = 0;
  for (const t of trades) {
    if (t.conditionId.toLowerCase() !== c.conditionId) continue;
    if (t.side !== "BUY" || t.asset !== c.asset) continue;
    const key = t.transactionHash || `row:${i++}`;
    const cur = byTx.get(key);
    if (cur) {
      cur.usd += notionalUsd(t);
      cur.shares += t.size;
    } else {
      byTx.set(key, { ts: t.timestamp, usd: notionalUsd(t), shares: t.size });
    }
  }
  const buys = [...byTx.values()]
    .filter((b) => b.shares > 0)
    .sort((a, b) => a.ts - b.ts);
  const runs: (typeof buys)[] = [];
  for (const b of buys) {
    const run = runs[runs.length - 1];
    if (
      run &&
      b.ts - run[run.length - 1].ts <= STORY_RULES.gapSec &&
      b.ts - run[0].ts <= STORY_RULES.maxSpanSec
    )
      run.push(b);
    else runs.push([b]);
  }
  const sum = (xs: readonly { usd: number }[]) =>
    xs.reduce((s, x) => s + x.usd, 0);
  // 和本地那一次有重叠的里面最大的。
  const run = runs
    .filter(
      (r) => r[0].ts <= c.lastTs + 60 && r[r.length - 1].ts >= c.firstTs - 60,
    )
    .sort((a, b) => sum(b) - sum(a))[0];
  if (!run) return null;
  const usd = sum(run);
  const shares = run.reduce((s, x) => s + x.shares, 0);
  const vwap = usd / shares;
  if (usd < STORY_RULES.minUsd || !inLivePriceBand(vwap)) return null;
  const firstTs = run[0].ts;
  let other = 0;
  let sold = 0;
  for (const t of trades) {
    if (t.conditionId.toLowerCase() !== c.conditionId) continue;
    if (t.asset !== c.asset && t.side === "BUY") other += notionalUsd(t);
    if (t.asset === c.asset && t.side === "SELL" && t.timestamp >= firstTs)
      sold += t.size;
  }
  if (undone(other, usd) || undone(sold, shares)) return null;
  const prices = run.map((r) => r.usd / r.shares);
  return {
    usd,
    shares,
    vwap,
    fills: run.length,
    firstTs,
    lastTs: run[run.length - 1].ts,
    maxFillUsd: Math.max(...run.map((r) => r.usd)),
    minPrice: Math.min(...prices),
    maxPrice: Math.max(...prices),
    rows: run
      .slice(0, STORY_RULES.maxFills)
      .map((r) => [
        r.ts,
        Math.round(r.usd * 100) / 100,
        Math.round((r.usd / r.shares) * 10_000) / 10_000,
      ]),
  };
}

/** 读一个钱包在一个市场上的成交（真引擎传 getWalletTrades）。truncated 时这个候选不用。 */
export type StoryTradesReader = (q: {
  wallet: string;
  conditionId: string;
  start: number;
  end: number;
}) => Promise<{ rows: Trade[]; truncated: boolean }>;

export interface StoryPick {
  body: StoryBody | null;
  /** 看了几个、上游几次没读到。 */
  checked: number;
  failed: number;
}

export async function pickStory(
  db: DB,
  readTrades: StoryTradesReader,
  nowSec: number,
): Promise<StoryPick> {
  const list = storyCandidates(db, nowSec).slice(0, STORY_RULES.candidates);
  let checked = 0;
  let failed = 0;
  let best: { c: StoryCandidate; n: StoryNumbers; score: number } | null = null;
  for (const c of list) {
    checked++;
    let got: { rows: Trade[]; truncated: boolean };
    try {
      got = await readTrades({
        wallet: c.wallet,
        conditionId: c.conditionId,
        start: c.firstTs - STORY_RULES.maxSpanSec,
        end: nowSec,
      });
    } catch (e) {
      failed++;
      console.warn(`[story] trades for ${c.wallet} not read:`, e);
      continue;
    }
    if (got.truncated) continue;
    const n = storyNumbers(c, got.rows);
    if (!n) continue;
    const score = storyScore(n);
    if (!best || score > best.score) best = { c, n, score };
  }
  return { body: best && storyBody(db, best.c, best.n), checked, failed };
}

function storyBody(db: DB, c: StoryCandidate, n: StoryNumbers): StoryBody {
  const stats = db
    .prepare(
      "SELECT realized_pnl AS pnl, markets_traded AS n FROM wallet_stats WHERE wallet = ?",
    )
    .get(c.wallet) as { pnl: number | null; n: number | null } | undefined;
  const cat = db
    .prepare(
      "SELECT category, subcategory FROM event_category WHERE event_slug = ?",
    )
    .get(c.eventSlug ?? "") as
    { category: string | null; subcategory: string | null } | undefined;
  return {
    v: 1,
    wallet: c.wallet,
    conditionId: c.conditionId,
    outcome: c.outcome,
    outcomeIndex: c.outcomeIndex,
    title: c.title,
    slug: c.slug,
    eventSlug: c.eventSlug,
    category: cat?.category ?? null,
    subcategory: cat?.subcategory ?? null,
    smart: c.smart,
    walletPnl: stats?.pnl ?? null,
    walletMarkets: stats?.n ?? null,
    ...n,
  };
}

// ---------------------------------------------------------------- 存、读、公开

interface StoryRow {
  day: string;
  status: string;
  preview_key: string;
  body: string;
  result: string | null;
  result_price: number | null;
  created_at: number;
  decided_at: number | null;
}

const ROW =
  "SELECT day, status, preview_key, body, result, result_price, created_at, decided_at FROM whale_stories";

const STATUSES: readonly StoryStatus[] = ["draft", "published", "skipped"];

/** 行情快照里买的那一边现在多少钱；快照停了一小时以上当作不知道。 */
function livePrice(db: DB, b: StoryBody, nowSec: number): number | null {
  const m = db
    .prepare(
      `SELECT outcome0, outcome1, price, price1 FROM market_latest
        WHERE condition_id = ? AND seen_at >= ?`,
    )
    .get(b.conditionId, nowSec - 3_600) as
    | {
        outcome0: string | null;
        outcome1: string | null;
        price: number | null;
        price1: number | null;
      }
    | undefined;
  if (!m) return null;
  const same = (o: string | null) =>
    o != null && o.trim().toLowerCase() === b.outcome.trim().toLowerCase();
  if (same(m.outcome0)) return m.price;
  if (same(m.outcome1))
    return m.price1 ?? (m.price == null ? null : 1 - m.price);
  return null;
}

function toStory(db: DB, r: StoryRow, nowSec: number): Story | null {
  let body: StoryBody;
  try {
    body = JSON.parse(r.body) as StoryBody;
  } catch {
    return null;
  }
  const settled = r.result as StoryState | null;
  const price = settled ? r.result_price : livePrice(db, body, nowSec);
  return {
    day: r.day,
    status: STATUSES.find((s) => s === r.status) ?? "draft",
    previewKey: r.preview_key,
    body,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
    outcome: { state: settled ?? (price == null ? "unknown" : "open"), price },
  };
}

/** 一天的故事。公开的谁都能读；草稿和不发的只有带对预览码才读得到。 */
export function getStory(
  db: DB,
  day: string,
  key: string | null,
  nowSec: number,
): Story | null {
  const r = db.prepare(`${ROW} WHERE day = ?`).get(day) as StoryRow | undefined;
  if (!r) return null;
  if (r.status !== "published" && r.preview_key !== key) return null;
  return toStory(db, r, nowSec);
}

/** 管理页用：不分状态，新的在前。 */
export function listStories(db: DB, nowSec: number, limit = 30): Story[] {
  const rows = db
    .prepare(`${ROW} ORDER BY day DESC LIMIT ?`)
    .all(limit) as StoryRow[];
  return rows
    .map((r) => toStory(db, r, nowSec))
    .filter((s): s is Story => s != null);
}

export interface StoryListItem {
  day: string;
  body: StoryFacts;
  outcome: StoryOutcome;
}

/** 公开过的，新的在前。 */
export function publishedStories(
  db: DB,
  nowSec: number,
  limit = 60,
): StoryListItem[] {
  const rows = db
    .prepare(`${ROW} WHERE status = 'published' ORDER BY day DESC LIMIT ?`)
    .all(limit) as StoryRow[];
  return rows.flatMap((r) => {
    const s = toStory(db, r, nowSec);
    if (!s) return [];
    const { title, outcome, usd, shares, vwap, fills, firstTs, lastTs } =
      s.body;
    return [
      {
        day: s.day,
        body: { title, outcome, usd, shares, vwap, fills, firstTs, lastTs },
        outcome: s.outcome,
      },
    ];
  });
}

export function setStoryStatus(
  db: DB,
  day: string,
  status: StoryStatus,
  nowSec: number,
): boolean {
  return (
    db
      .prepare(
        "UPDATE whale_stories SET status = ?, decided_at = ? WHERE day = ?",
      )
      .run(status, status === "draft" ? null : nowSec, day).changes > 0
  );
}

export function insertStory(
  db: DB,
  day: string,
  body: StoryBody,
  nowSec: number,
  status: StoryStatus = "draft",
): string | null {
  const key = randomBytes(8).toString("hex");
  const n = db
    .prepare(
      `INSERT OR IGNORE INTO whale_stories (day, status, preview_key, wallet, condition_id, event_slug, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      day,
      status,
      key,
      body.wallet,
      body.conditionId,
      body.eventSlug,
      JSON.stringify(body),
      nowSec,
    ).changes;
  return n > 0 ? key : null;
}

export const storyDailyOn = (db: DB): boolean =>
  (
    db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(STORY_DAILY_KEY) as { value: string } | undefined
  )?.value !== "0";

export function setStoryDaily(db: DB, on: boolean): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    STORY_DAILY_KEY,
    on ? "1" : "0",
  );
}

// ---------------------------------------------------------------- 地址和消息

const withQuery = (path: string, q: Record<string, string | null>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
};

/** 故事页的地址；还没公开的带预览码。base 结尾不带 /。 */
export const storyUrl = (
  base: string,
  day: string,
  lang: "zh" | "en",
  key: string | null = null,
): string =>
  withQuery(`${base}${lang === "en" ? "/en" : ""}/story/${day}`, { key });

export const storyImageUrl = (
  base: string,
  day: string,
  lang: "zh" | "en",
  key: string | null = null,
): string => withQuery(`${base}/api/og/story`, { day, lang, key });

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface StoryMessage {
  html: string;
  /** 消息上面那张大图从哪个网页取。 */
  preview: string | null;
  buttons: { text: string; url: string }[];
}

/** 发给运营者看的那条消息：一句话、结果、两份能直接复制的文案，和去公开的按钮。 */
export function storyMessage(s: Story, base: string): StoryMessage {
  const topic = s.body;
  const head = [
    `🐋 <b>今天的鲸鱼故事</b>（还没公开，只有你看得到）`,
    `<b>${esc(storyHeadline(s.body, "zh"))}</b>`,
    `${esc(s.body.title)}，买的是 ${esc(s.body.outcome)}`,
    esc(storyResult(s.body, s.outcome, "zh")),
  ];
  if (!base) {
    return {
      html: [...head, "", "去管理页「对外产出 → 鲸鱼故事」看图和文案。"].join(
        "\n",
      ),
      preview: null,
      buttons: [],
    };
  }
  const post = (lang: "zh" | "en") =>
    `<pre>${esc(storyPost(s.body, s.outcome, lang, storyUrl(base, s.day, lang), topic))}</pre>`;
  return {
    html: [
      ...head,
      "",
      "想发的话先点下面的按钮公开网页，再复制文案（没公开之前里面的链接打不开）。不想发就不用管。",
      "",
      post("zh"),
      post("en"),
    ].join("\n"),
    preview: storyUrl(base, s.day, "zh", s.previewKey),
    buttons: [
      {
        text: "看预览（中文）",
        url: storyUrl(base, s.day, "zh", s.previewKey),
      },
      {
        text: "Preview (English)",
        url: storyUrl(base, s.day, "en", s.previewKey),
      },
      { text: "去管理页公开", url: `${base}/manage` },
    ],
  };
}

// ---------------------------------------------------------------- 每天一次

interface PickState {
  day: string;
  at: number;
  done: boolean;
  note: string;
}

export function storyPickState(db: DB): PickState | null {
  const r = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PICK_KEY) as { value: string } | undefined;
  try {
    return r ? (JSON.parse(r.value) as PickState) : null;
  } catch {
    return null;
  }
}

const savePick = (db: DB, s: PickState) =>
  db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(PICK_KEY, JSON.stringify(s));

export interface StoryDeps {
  readTrades: StoryTradesReader;
  getMeta: AccumMetaGetter;
  /** 站点地址，结尾不带 /；没配是空串。 */
  base: string;
  /** 给运营者的消息；没有出口时照样存草稿，管理页看得到。 */
  send?: (m: StoryMessage) => Promise<void>;
}

/** 引擎每轮调用：到点了、今天还没挑过就挑一次。返回挑到的那一天；没到点、已经挑过、没够格的是 null。 */
export async function maybeDailyStory(
  db: DB,
  deps: StoryDeps,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<string | null> {
  const day = storyDay(nowSec);
  const hour = Math.floor((nowSec % DAY) / 3_600);
  if (hour < STORY_RULES.fromHourUtc || hour >= STORY_RULES.untilHourUtc)
    return null;
  const due = (s: PickState | null) =>
    !s || s.day !== day || (!s.done && nowSec - s.at >= STORY_RULES.retrySec);
  if (!due(storyPickState(db)) || !storyDailyOn(db)) return null;
  // 先占住这一次再去读上游：两个进程开着同一个库时只有一个会去。
  const mine = db
    .transaction(() => {
      if (!due(storyPickState(db))) return false;
      savePick(db, { day, at: nowSec, done: false, note: "正在挑" });
      return true;
    })
    .immediate();
  if (!mine) return null;

  const pick = await pickStory(db, deps.readTrades, nowSec);
  if (!pick.body) {
    const broken = pick.failed > 0;
    savePick(db, {
      day,
      at: nowSec,
      done: !broken,
      note: broken
        ? `核对成交时上游 ${pick.failed} 次没读到，半小时后再试`
        : pick.checked > 0
          ? `看了 ${pick.checked} 个，核对以后都不够格`
          : "过去 24 小时没有够格的",
    });
    return null;
  }
  const key = insertStory(db, day, pick.body, nowSec);
  savePick(db, { day, at: nowSec, done: true, note: "挑好了" });
  if (!key) return null;
  try {
    await settleStories(db, deps.getMeta, nowSec);
  } catch (e) {
    console.warn("[story] settlement not read:", e);
  }
  const story = getStory(db, day, key, nowSec);
  if (story && deps.send) await deps.send(storyMessage(story, deps.base));
  return day;
}

/** 没结算的故事补结果：一小时查一次，追 180 天。返回补上几个。 */
export async function settleStories(
  db: DB,
  getMeta: AccumMetaGetter,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<number> {
  const rows = db
    .prepare(
      `SELECT day, condition_id AS cid, body FROM whale_stories
        WHERE result IS NULL AND status != 'skipped' AND created_at >= ?
          AND (checked_at IS NULL OR checked_at <= ?)`,
    )
    .all(
      nowSec - STORY_RULES.trackDays * DAY,
      nowSec - STORY_RULES.recheckSec,
    ) as { day: string; cid: string; body: string }[];
  if (rows.length === 0) return 0;
  const metas = new Map(
    Object.entries(await getMeta([...new Set(rows.map((r) => r.cid))])).map(
      ([k, v]) => [k.toLowerCase(), v],
    ),
  );
  const write = db.prepare(
    "UPDATE whale_stories SET result = ?, result_price = ?, checked_at = ? WHERE day = ?",
  );
  let n = 0;
  for (const r of rows) {
    const body = JSON.parse(r.body) as StoryBody;
    const px = accumResolution(metas.get(r.cid), body.outcomeIndex);
    const result: StoryState | null =
      px == null ? null : px >= 0.99 ? "won" : px <= 0.01 ? "lost" : "split";
    write.run(result, px, nowSec, r.day);
    if (result) n++;
  }
  return n;
}
