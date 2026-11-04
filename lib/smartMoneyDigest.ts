import { comboPick } from "./comboFills";
import { COMBO_MIN_USD } from "./comboRules";
import type { DB } from "./db";
import { MOVE_FLOOR_USD, MOVE_KINDS, type MoveKind } from "./holdingsRules";
import {
  OI_MIN_CHANGE_USD,
  OI_MIN_VOLUME_USD,
  OI_NEW_MONEY_RATIO,
  oiReading,
} from "./oiRules";
import { RESEARCH_FOOTER, RESEARCH_LABEL } from "./researchCopy";
import { cents, esc, escAttr, usdCompact } from "./tgFormat";
import {
  loadBacktracks,
  type BacktrackSource,
  type WinnerBacktrack,
} from "./winnerBacktrack";

// 聪明钱动向(第二轮 N2,2026-11-04)。把四样只展示的数据按一个 UTC 日(或 7 天)汇总成
// 一条:
//   1. 持仓变动:smart_position_moves(U1,每小时快照比出来的新开 / 加仓 / 减仓 / 清仓,
//      ≥ $1k),按「市场的一边」合计,列加得最多和减得最多的几边。清仓只算已确认的
//      (confirmed_at,U1 的清仓在那个钱包下一次比过持仓之前可能被撤回)。
//   2. 未平仓量新钱进场:market_oi 两张日快照相减,只排二元市场;增减 ÷ 窗口里的成交(单笔 ≥ $2k 的合计)
//      ≥ 0.5(或成交不够但增加 ≥ $10k)记新钱进场 —— 和 /pulse 第 06 页同一套 oiReading,
//      一天的窗口出来的就是那一页「涨得最多」里读成新钱进场的那几行。
//   3. 组合单:combo_fills(≥ $1k)的笔数和金额,加上查到腿的最大一笔。
//   4. 大赢家回溯:结算落在窗口里、本站在大赢家榜上看到过的大赢(big_win_sightings),
//      用 U7 的回溯(lib/winnerBacktrack)照实标结算前报过没有。
// 全部读本地表。出口三个:Telegram 内容帖(lib/tgContent,kind moves)、Discord 频道和
// 个人规则(lib/discordEvents,kind moves),一天一条;X 周报的第二张图(/api/og/weekly-moves)
// 用 7 天那一份。都是研究读数:开头写「研究读数，不是信号」,不进 /record、不算战绩。

const DAY_SEC = 86_400;
/** 每一段默认列几行(Telegram 那份);Discord 和纯文本那份更短,见 digestView 的 top。 */
export const DIGEST_TOP_N = 3;
/** 组合单最多列几条腿。 */
const LEGS_SHOWN = 3;
/** 大赢家一次最多回溯这么多笔(按赢利从大到小),统计也只数这些。 */
const WINNERS_MAX = 200;
/** 两张快照相隔与整天数差出这么多小时,就标「不像整天」(一天的窗口即 21–27 小时)。 */
const WINDOW_SLACK_HOURS = 3;

export type DigestPeriod = "day" | "week";

export interface DigestSide {
  conditionId: string;
  outcomeIndex: number;
  title: string;
  outcome: string;
  usd: number;
  wallets: number;
  moves: number;
}

export interface DigestHoldings {
  /** 算进来的变动笔数(未确认的清仓不算)。 */
  moves: number;
  wallets: number;
  byKind: Record<MoveKind, { moves: number; usd: number }>;
  /** 新开 + 加仓合计最多的几边。 */
  added: DigestSide[];
  /** 减仓 + 清仓合计最多的几边。 */
  trimmed: DigestSide[];
  /** 窗口里还没确认的清仓(没算进来)。 */
  unconfirmedExits: number;
}

export interface DigestOiRow {
  conditionId: string;
  title: string | null;
  change: number;
  changePct: number | null;
  /** 窗口里单笔 ≥ $2k 成交的合计(市场日聚合)。 */
  volumeUsd: number;
}

export interface DigestOi {
  fromDay: string;
  toDay: string;
  days: number;
  /** 两头都有读数的二元市场。 */
  covered: number;
  netChange: number;
  newMoney: DigestOiRow[];
  windowOff: boolean;
}

export interface DigestComboLeg {
  conditionId: string | null;
  question: string | null;
  outcome: string | null;
}

export interface DigestCombo {
  key: string;
  comboId: string;
  wallet: string;
  name: string | null;
  side: "BUY" | "SELL";
  pick: "yes" | "no" | null;
  usd: number;
  /** 这一边赢了的赔付(股数)。 */
  size: number;
  ts: number;
  legsTotal: number;
  legs: DigestComboLeg[];
}

export interface DigestCombos {
  fills: number;
  usd: number;
  /** 查到腿的最大一笔;一笔腿都没查到时 null。 */
  largest: DigestCombo | null;
}

export interface DigestWinner {
  wallet: string;
  name: string | null;
  kind: "market" | "combo";
  conditionId: string | null;
  title: string;
  pnlUsd: number;
  resolvedAt: number;
  /** 组合单不判(null)。 */
  backtrack: WinnerBacktrack | null;
}

export interface DigestWinners {
  seen: number;
  flagged: number;
  missed: number;
  unconfirmed: number;
  /** 组合单:不是真市场,不判。 */
  notJudged: number;
  top: DigestWinner[];
}

export interface SmartMoneyDigest {
  period: DigestPeriod;
  /** 窗口 [fromSec, toSec),UTC 整天。 */
  fromSec: number;
  toSec: number;
  fromDay: string;
  /** 窗口里最后一天。 */
  lastDay: string;
  days: number;
  holdings: DigestHoldings | null;
  oi: DigestOi | null;
  /** 有未平仓量快照,但这个窗口的两头还没齐(或那几天的成交还没聚合)。 */
  oiPending: boolean;
  combos: DigestCombos | null;
  winners: DigestWinners | null;
}

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- 持仓变动

interface MoveAggRow {
  condition_id: string;
  outcome_index: number;
  kind: string;
  usd: number;
  wallet: string;
  title: string | null;
  outcome: string | null;
  confirmed_at: number | null;
}

interface SideAcc {
  conditionId: string;
  outcomeIndex: number;
  title: string;
  outcome: string;
  buy: { usd: number; wallets: Set<string>; moves: number };
  sell: { usd: number; wallets: Set<string>; moves: number };
}

function holdingsSection(db: DB, from: number, to: number, top: number): DigestHoldings | null {
  const rows = db
    .prepare(
      `SELECT condition_id, outcome_index, kind, usd, wallet, title, outcome, confirmed_at
       FROM smart_position_moves WHERE ts >= ? AND ts < ?
       ORDER BY ts, wallet, condition_id, outcome_index`,
    )
    .all(from, to) as MoveAggRow[];
  const byKind = Object.fromEntries(
    MOVE_KINDS.map((k) => [k, { moves: 0, usd: 0 }]),
  ) as Record<MoveKind, { moves: number; usd: number }>;
  const wallets = new Set<string>();
  const sides = new Map<string, SideAcc>();
  let unconfirmedExits = 0;
  for (const r of rows) {
    if (!(MOVE_KINDS as readonly string[]).includes(r.kind)) continue;
    const kind = r.kind as MoveKind;
    if (kind === "exit" && r.confirmed_at == null) {
      unconfirmedExits++;
      continue;
    }
    byKind[kind].moves++;
    byKind[kind].usd += r.usd;
    wallets.add(r.wallet);
    const key = `${r.condition_id}:${r.outcome_index}`;
    let s = sides.get(key);
    if (!s) {
      s = {
        conditionId: r.condition_id,
        outcomeIndex: r.outcome_index,
        title: "",
        outcome: "",
        buy: { usd: 0, wallets: new Set(), moves: 0 },
        sell: { usd: 0, wallets: new Set(), moves: 0 },
      };
      sides.set(key, s);
    }
    // 按快照时刻排过:后面的覆盖前面的,标题取最近一次的写法。
    if (r.title) s.title = r.title;
    if (r.outcome) s.outcome = r.outcome;
    const acc = kind === "open" || kind === "add" ? s.buy : s.sell;
    acc.usd += r.usd;
    acc.wallets.add(r.wallet);
    acc.moves++;
  }
  const moves = MOVE_KINDS.reduce((a, k) => a + byKind[k].moves, 0);
  if (moves === 0) return null;
  const rank = (which: "buy" | "sell"): DigestSide[] =>
    [...sides.values()]
      .filter((s) => s[which].moves > 0)
      .sort(
        (a, b) =>
          b[which].usd - a[which].usd ||
          a.conditionId.localeCompare(b.conditionId) ||
          a.outcomeIndex - b.outcomeIndex,
      )
      .slice(0, top)
      .map((s) => ({
        conditionId: s.conditionId,
        outcomeIndex: s.outcomeIndex,
        title: s.title,
        outcome: s.outcome,
        usd: s[which].usd,
        wallets: s[which].wallets.size,
        moves: s[which].moves,
      }));
  return {
    moves,
    wallets: wallets.size,
    byKind,
    added: rank("buy"),
    trimmed: rank("sell"),
    unconfirmedExits,
  };
}

// ---------------------------------------------------------------- 未平仓量

interface OiPair {
  cid: string;
  v0: number;
  v1: number;
  r0: number;
  r1: number;
  nr: number | null;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * fromDay、toDay 两张日快照相减(toDay 那张是窗口最后一天结束时的读数)。成交取
 * [fromDay, toDay) 每一天的市场日聚合合计;有一天还没聚合就分不出新钱和换手,
 * 记 pending。只排二元市场(负风险盘的读数跟价格动)。
 */
export function oiWindow(
  db: DB,
  fromDay: string,
  toDay: string,
  days: number,
  top = DIGEST_TOP_N,
): { oi: DigestOi | null; pending: boolean } {
  if (!db.prepare("SELECT 1 AS x FROM market_oi LIMIT 1").get()) {
    return { oi: null, pending: false };
  }
  const has = db.prepare("SELECT 1 AS x FROM market_oi WHERE snap_day = ? LIMIT 1");
  if (!has.get(fromDay) || !has.get(toDay)) return { oi: null, pending: true };
  const aggregated = (
    db
      .prepare(
        "SELECT COUNT(DISTINCT day) AS n FROM market_daily WHERE day >= ? AND day < ?",
      )
      .get(fromDay, toDay) as { n: number }
  ).n;
  if (aggregated < days) return { oi: null, pending: true };

  const pairs = db
    .prepare(
      `SELECT e.condition_id AS cid, s.value AS v0, e.value AS v1,
              s.read_at AS r0, e.read_at AS r1,
              COALESCE(e.neg_risk, s.neg_risk) AS nr
       FROM market_oi e
       JOIN market_oi s ON s.snap_day = ? AND s.condition_id = e.condition_id
       WHERE e.snap_day = ?`,
    )
    .all(fromDay, toDay) as OiPair[];
  const binary = pairs.filter((p) => p.nr === 0);
  const volume = new Map(
    (
      db
        .prepare(
          `SELECT condition_id AS cid, SUM(volume_usd) AS v FROM market_daily
           WHERE day >= ? AND day < ? GROUP BY condition_id`,
        )
        .all(fromDay, toDay) as { cid: string; v: number }[]
    ).map((r) => [r.cid, r.v]),
  );
  const rows = binary.map((p) => {
    const change = p.v1 - p.v0;
    const volumeUsd = volume.get(p.cid) ?? 0;
    return {
      conditionId: p.cid,
      change,
      changePct: p.v0 > 0 ? change / p.v0 : null,
      volumeUsd,
      reading: oiReading(change, volumeUsd),
    };
  });
  const newMoney: DigestOiRow[] = rows
    .filter((r) => r.change >= OI_MIN_CHANGE_USD && r.reading === "new_money")
    .sort((a, b) => b.change - a.change || a.conditionId.localeCompare(b.conditionId))
    .slice(0, top)
    .map((r) => ({
      conditionId: r.conditionId,
      title: null,
      change: r.change,
      changePct: r.changePct,
      volumeUsd: r.volumeUsd,
    }));
  if (newMoney.length === 0) return { oi: null, pending: false };
  const lastTitle = db.prepare(
    `SELECT title FROM market_daily WHERE condition_id = ? AND title IS NOT NULL
     ORDER BY day DESC LIMIT 1`,
  );
  for (const r of newMoney) {
    r.title = (lastTitle.get(r.conditionId) as { title: string } | undefined)?.title ?? null;
  }
  const r0 = median(binary.map((p) => p.r0));
  const r1 = median(binary.map((p) => p.r1));
  const hours = r0 != null && r1 != null ? (r1 - r0) / 3600 : null;
  return {
    oi: {
      fromDay,
      toDay,
      days,
      covered: binary.length,
      netChange: rows.reduce((a, r) => a + r.change, 0),
      newMoney,
      windowOff: hours != null && Math.abs(hours - days * 24) > WINDOW_SLACK_HOURS,
    },
    pending: false,
  };
}

// ---------------------------------------------------------------- 组合单

interface ComboTopRow {
  key: string;
  wallet: string;
  combo_id: string;
  position_id: string;
  side: string;
  size: number;
  usd: number;
  ts: number;
  name: string | null;
  legs_total: number | null;
  yes_position_id: string | null;
  no_position_id: string | null;
}

function comboSection(db: DB, from: number, to: number): DigestCombos | null {
  const t = db
    .prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(usd), 0) AS usd FROM combo_fills WHERE ts >= ? AND ts < ?",
    )
    .get(from, to) as { n: number; usd: number };
  if (t.n === 0) return null;
  const r = db
    .prepare(
      `SELECT f.key, f.wallet, f.combo_id, f.position_id, f.side, f.size, f.usd, f.ts, f.name,
              c.legs_total, c.yes_position_id, c.no_position_id
       FROM combo_fills f JOIN combos c ON c.combo_id = f.combo_id
       WHERE f.ts >= ? AND f.ts < ?
         AND EXISTS (SELECT 1 FROM combo_legs l WHERE l.combo_id = f.combo_id)
       ORDER BY f.usd DESC, f.key LIMIT 1`,
    )
    .get(from, to) as ComboTopRow | undefined;
  let largest: DigestCombo | null = null;
  if (r) {
    const legs = (
      db
        .prepare(
          `SELECT condition_id, question, outcome FROM combo_legs
           WHERE combo_id = ? ORDER BY leg_index`,
        )
        .all(r.combo_id) as {
        condition_id: string | null;
        question: string | null;
        outcome: string | null;
      }[]
    ).map((l) => ({ conditionId: l.condition_id, question: l.question, outcome: l.outcome }));
    largest = {
      key: r.key,
      comboId: r.combo_id,
      wallet: r.wallet,
      name: r.name,
      side: r.side === "SELL" ? "SELL" : "BUY",
      pick: comboPick(r.position_id, r.yes_position_id, r.no_position_id),
      usd: r.usd,
      size: r.size,
      ts: r.ts,
      legsTotal: Math.max(r.legs_total ?? 0, legs.length),
      legs,
    };
  }
  return { fills: t.n, usd: t.usd, largest };
}

// ---------------------------------------------------------------- 大赢家

interface WinRow {
  wallet: string;
  kind: string;
  condition_id: string | null;
  title: string | null;
  name: string | null;
  pnl_usd: number;
  resolved_at: number;
}

function winnersSection(db: DB, from: number, to: number, top: number): DigestWinners | null {
  const rows = db
    .prepare(
      `SELECT wallet, kind, condition_id, title, name, pnl_usd, resolved_at
       FROM big_win_sightings WHERE resolved_at >= ? AND resolved_at < ?
       ORDER BY pnl_usd DESC, win_key LIMIT ?`,
    )
    .all(from, to, WINNERS_MAX) as WinRow[];
  if (rows.length === 0) return null;
  const wins = rows.map((r) => ({
    kind: (r.kind === "combo" ? "combo" : "market") as "market" | "combo",
    wallet: r.wallet,
    conditionId: r.condition_id,
    resolvedAt: r.resolved_at,
  }));
  const judged = loadBacktracks(db, wins);
  let flagged = 0;
  let missed = 0;
  let unconfirmed = 0;
  let notJudged = 0;
  for (const b of judged) {
    if (!b) notJudged++;
    else if (b.status === "flagged") flagged++;
    else if (b.status === "missed") missed++;
    else unconfirmed++;
  }
  return {
    seen: rows.length,
    flagged,
    missed,
    unconfirmed,
    notJudged,
    top: rows.slice(0, top).map((r, i) => ({
      wallet: r.wallet,
      name: r.name,
      kind: wins[i].kind,
      conditionId: r.condition_id,
      title: r.title ?? "",
      pnlUsd: r.pnl_usd,
      resolvedAt: r.resolved_at,
      backtrack: judged[i],
    })),
  };
}

// ---------------------------------------------------------------- 汇总

function attempt<T>(name: string, f: () => T): T | null {
  try {
    return f();
  } catch (e) {
    // 某一段读失败只丢那一段,其余照常。
    console.error(
      `[smartMoneyDigest] ${name} unavailable:`,
      e instanceof Error ? e.message : String(e),
    );
    return null;
  }
}

/**
 * 截到 nowSec 所在 UTC 日 0 点为止的一天(period = day)或 7 天(week)。各段没有数据就是
 * null;全 null 时 digestHasContent 为假,调用方不发。
 */
export function buildDigest(
  db: DB,
  period: DigestPeriod,
  nowSec: number,
  top = DIGEST_TOP_N,
): SmartMoneyDigest {
  const days = period === "day" ? 1 : 7;
  const to = Math.floor(nowSec / DAY_SEC) * DAY_SEC;
  const from = to - days * DAY_SEC;
  const fromDay = utcDay(from);
  const oi = attempt("oi", () => oiWindow(db, fromDay, utcDay(to), days, top)) ?? {
    oi: null,
    pending: false,
  };
  return {
    period,
    fromSec: from,
    toSec: to,
    fromDay,
    lastDay: utcDay(to - DAY_SEC),
    days,
    holdings: attempt("holdings", () => holdingsSection(db, from, to, top)),
    oi: oi.oi,
    oiPending: oi.pending,
    combos: attempt("combos", () => comboSection(db, from, to)),
    winners: attempt("winners", () => winnersSection(db, from, to, top)),
  };
}

export const buildDailyDigest = (db: DB, nowSec: number): SmartMoneyDigest =>
  buildDigest(db, "day", nowSec);
export const buildWeeklyDigest = (db: DB, nowSec: number): SmartMoneyDigest =>
  buildDigest(db, "week", nowSec);

export function digestHasContent(d: SmartMoneyDigest): boolean {
  return Boolean(d.holdings || d.oi || d.combos || d.winners);
}

// ---------------------------------------------------------------- 文案

/** 一行里的一段:纯文本,或带链接的文本(链接为 null 就只显示文本)。 */
export type DigestSeg = string | { text: string; href: string | null };
export type DigestLine = DigestSeg[];
export interface DigestBlock {
  title: string;
  lines: DigestLine[];
}
export interface DigestView {
  /** 「2026-11-03」或「2026-10-27 至 2026-11-02」。 */
  label: string;
  blocks: DigestBlock[];
  scope: string;
}

export const DIGEST_SCOPE =
  `持仓变动来自每小时的持仓快照，清仓只算已确认的；未平仓量是两张日快照相减，只排二元市场，` +
  `增减 ÷ 成交（单笔 ≥$2k 的合计）≥ ${OI_NEW_MONEY_RATIO} 记新钱进场；大赢家只算本站在榜上看到过的`;

/** 网站上对应的几页(Telegram 那份的结尾)。 */
export const DIGEST_PAGES: { label: string; path: string }[] = [
  { label: "持仓变动", path: "/holdings?view=moves" },
  { label: "未平仓量", path: "/pulse?board=oi" },
  { label: "组合单", path: "/combos" },
  { label: "大赢家", path: "/discovery" },
];

const clean = (v: string): string =>
  v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
function clip(v: string, max: number): string {
  const chars = Array.from(clean(v));
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}
const shortWallet = (w: string): string => `${w.slice(0, 6)}…${w.slice(-4)}`;
const who = (name: string | null, wallet: string): string =>
  name && clean(name) ? clip(name, 32) : shortWallet(wallet);
const plus = (n: number): string => `${n >= 0 ? "+" : ""}${usdCompact(n)}`;

const SOURCE_LABEL: Record<BacktrackSource, string> = {
  alert: "告警",
  consensus: "共识",
  holdings: "持仓榜",
};

/** 提前量:两天以上按天,一小时以上按小时,再短按分钟。 */
export function leadText(sec: number): string {
  if (sec >= 2 * DAY_SEC) return `${Math.floor(sec / DAY_SEC)} 天`;
  if (sec >= 3600) return `${Math.round(sec / 3600)} 小时`;
  return `${Math.max(1, Math.round(sec / 60))} 分钟`;
}

function verdictText(b: WinnerBacktrack | null): string {
  if (!b) return "组合单，不判";
  if (b.status === "missed") return "结算前本站没报过";
  if (b.status === "unconfirmed") return "本站有记录，还没读到结算，先不判";
  const at = b.first?.price != null && b.first.price > 0 && b.first.price < 1
    ? `，当时 ${cents(b.first.price)}`
    : "";
  return `本站提前 ${leadText(b.leadSec ?? 0)}报过（${SOURCE_LABEL[b.first?.source ?? "alert"]}${at}）`;
}

/**
 * 三个出口共用的内容:Telegram(带链接,每段 3 行)、Discord 和纯文本(不带行内链接,
 * 每段 2 行 —— 它们一条只装得下 1,400–1,800 个字)。
 */
export function digestView(
  d: SmartMoneyDigest,
  base: string,
  opts: { top?: number; links?: boolean } = {},
): DigestView {
  const top = opts.top ?? DIGEST_TOP_N;
  const links = opts.links ?? true;
  const href = (path: string): string | null => (links && base ? `${base}${path}` : null);
  const market = (cid: string) => href(`/market/${encodeURIComponent(cid)}`);
  const span = d.days === 1 ? "这一天" : `这 ${d.days} 天`;
  const blocks: DigestBlock[] = [];

  const h = d.holdings;
  if (h) {
    const k = h.byKind;
    const lines: DigestLine[] = [
      [
        `${span}池内 ${h.wallets} 个钱包、${h.moves} 笔 ≥${usdCompact(MOVE_FLOOR_USD)} 的变动：` +
          `新开 ${k.open.moves} · 加仓 ${k.add.moves} · 减仓 ${k.reduce.moves} · 清仓 ${k.exit.moves}`,
      ],
    ];
    const side = (s: DigestSide, i: number, verb: string): DigestLine => [
      `${i + 1}. `,
      { text: clip(s.title || s.conditionId.slice(0, 10), 80), href: market(s.conditionId) },
      ` — ${clip(s.outcome || "结果未知", 40)}：${s.wallets} 个钱包${verb}，合计 ${usdCompact(s.usd)}`,
    ];
    if (h.added.length > 0) {
      lines.push(["加得最多："], ...h.added.slice(0, top).map((s, i) => side(s, i, "新开或加仓")));
    }
    if (h.trimmed.length > 0) {
      lines.push(["减得最多："], ...h.trimmed.slice(0, top).map((s, i) => side(s, i, "减仓或清仓")));
    }
    if (h.unconfirmedExits > 0) {
      lines.push([`另有 ${h.unconfirmedExits} 笔清仓还没确认（等那个钱包下一次取到持仓），没算进来`]);
    }
    blocks.push({ title: "持仓变动", lines });
  }

  if (d.oi) {
    const o = d.oi;
    const lines: DigestLine[] = [
      [
        o.days === 1
          ? `二元市场 ${o.fromDay} 一天的增减（两头都有读数的 ${o.covered} 个，合计 ${plus(o.netChange)}）`
          : `二元市场 ${o.fromDay} 到 ${o.toDay} 这 ${o.days} 天的增减（两头都有读数的 ${o.covered} 个，合计 ${plus(o.netChange)}）`,
      ],
      ...o.newMoney.slice(0, top).map((r, i): DigestLine => [
        `${i + 1}. `,
        { text: clip(r.title ?? r.conditionId.slice(0, 10), 80), href: market(r.conditionId) },
        `：未平仓量 ${plus(r.change)}${r.changePct != null ? `（${r.changePct >= 0 ? "+" : ""}${Math.round(r.changePct * 100)}%）` : ""}，` +
          (r.volumeUsd >= OI_MIN_VOLUME_USD
            ? `成交 ${usdCompact(r.volumeUsd)}`
            : `成交不到 ${usdCompact(OI_MIN_VOLUME_USD)}`),
      ]),
    ];
    if (o.windowOff) {
      lines.push(["两张快照相隔不像整天（引擎当时多半停过），只作参考"]);
    }
    blocks.push({ title: "未平仓量新钱进场", lines });
  } else if (d.oiPending) {
    blocks.push({
      title: "未平仓量新钱进场",
      lines: [[`${span}的快照或成交聚合还没齐，这一段没算`]],
    });
  }

  const c = d.combos;
  if (c) {
    const lines: DigestLine[] = [
      [`${span}收到 ${c.fills} 笔 ≥${usdCompact(COMBO_MIN_USD)} 的组合单成交，合计 ${usdCompact(c.usd)}`],
    ];
    const l = c.largest;
    if (l) {
      const pick = l.pick === "yes" ? "「全中」那一边" : l.pick === "no" ? "「不全中」那一边" : "";
      lines.push([
        "最大的一笔：",
        { text: `${l.legsTotal} 条腿的组合单`, href: href("/combos") },
        `，${who(l.name, l.wallet)} ${l.side === "SELL" ? "卖出" : "买入"}${pick} ${usdCompact(l.usd)}，这一边赢了赔付 ${usdCompact(l.size)}`,
      ]);
      for (const leg of l.legs.slice(0, LEGS_SHOWN)) {
        lines.push([`· ${clip(leg.question ?? "未知市场", 70)} — ${clip(leg.outcome ?? "结果未知", 30)}`]);
      }
      if (l.legsTotal > LEGS_SHOWN) lines.push([`另有 ${l.legsTotal - LEGS_SHOWN} 条腿`]);
    }
    blocks.push({ title: "组合单", lines });
  }

  const w = d.winners;
  if (w) {
    const tail = [
      w.unconfirmed > 0 ? `还没读到结算 ${w.unconfirmed} 笔` : null,
      w.notJudged > 0 ? `组合单 ${w.notJudged} 笔不判` : null,
    ].filter(Boolean);
    const lines: DigestLine[] = [
      [
        `结算在${span}、本站在大赢家榜上看到过的大赢 ${w.seen} 笔：结算前报过 ${w.flagged} 笔，没报过 ${w.missed} 笔` +
          (tail.length ? `，${tail.join("，")}` : ""),
      ],
      ...w.top.slice(0, top).map((x, i): DigestLine => [
        `${i + 1}. `,
        { text: who(x.name, x.wallet), href: href(`/wallet/${encodeURIComponent(x.wallet)}`) },
        ` 赢 ${usdCompact(x.pnlUsd)}：`,
        {
          text: clip(x.title || (x.kind === "combo" ? "组合单" : "未知市场"), 80),
          href: x.kind === "market" && x.conditionId ? market(x.conditionId) : null,
        },
        ` — ${verdictText(x.backtrack)}`,
      ]),
    ];
    blocks.push({ title: "大赢家回溯", lines });
  }

  return {
    label: d.days === 1 ? d.fromDay : `${d.fromDay} 至 ${d.lastDay}`,
    blocks,
    scope: DIGEST_SCOPE,
  };
}

/** 标题后面那一小段:一天是「（UTC 日）」,7 天是「（UTC，7 天）」。 */
export const spanNote = (d: SmartMoneyDigest): string =>
  d.days === 1 ? "（UTC 日）" : `（UTC，${d.days} 天）`;

/** Telegram 频道那一份(HTML;每段 3 行,带链接)。 */
export function composeMovesMessage(d: SmartMoneyDigest, publicUrl: string): string {
  const v = digestView(d, publicUrl);
  const seg = (s: DigestSeg): string =>
    typeof s === "string"
      ? esc(s)
      : s.href
        ? `<a href="${escAttr(s.href)}">${esc(s.text)}</a>`
        : esc(s.text);
  const out: string[] = [
    `🧭 <b>聪明钱动向 ${esc(v.label)}</b>${spanNote(d)}`,
    RESEARCH_LABEL,
  ];
  for (const b of v.blocks) {
    out.push("", `<b>${esc(b.title)}</b>`, ...b.lines.map((l) => l.map(seg).join("")));
  }
  out.push("", `口径：${esc(v.scope)}`, RESEARCH_FOOTER);
  if (publicUrl) {
    out.push(
      DIGEST_PAGES.map((p) => `<a href="${escAttr(publicUrl + p.path)}">${esc(p.label)} →</a>`).join(" · "),
    );
  }
  return out.join("\n");
}

/** 纯文本那份正文最多这么长(调用方在后面接事件时间、链接和免责,总长 1,400 以内)。 */
const PLAIN_MAX = 1_300;

/**
 * 站内信和个人 Telegram 私信那一份(纯文本,不带行内链接,每段 2 行)。整行整行地装,
 * 装不下停在「更多明细见网站」,不切半行。
 */
export function composeMovesPlain(d: SmartMoneyDigest): string {
  const v = digestView(d, "", { top: 2, links: false });
  const text = (l: DigestLine) => l.map((s) => (typeof s === "string" ? s : s.text)).join("");
  const head = [`【聪明钱动向 · ${RESEARCH_LABEL}】`, `${v.label}${spanNote(d)}`];
  const scope = `口径：${v.scope}`;
  const out = [...head];
  let used = head.join("\n").length + scope.length + 2;
  let cut = false;
  for (const b of v.blocks) {
    for (const line of [`${b.title}：`, ...b.lines.map(text)]) {
      if (cut) break;
      if (used + line.length + 1 > PLAIN_MAX) {
        out.push("… 更多明细见网站");
        cut = true;
        break;
      }
      out.push(line);
      used += line.length + 1;
    }
  }
  out.push(scope);
  return out.join("\n");
}
