import { accumPlainLines, listAccumAlerts } from "./accumAlerts";
import { loadBigWinSightings } from "./bigWinSightings";
import { readFreshClarifications } from "./clarifications";
import { comboPick } from "./comboFills";
import type { DB } from "./db";
import { discordPublicUrl } from "./discordConfig";
import { composeDiscordResearch } from "./discordMessages";
import { verdictFromCode, type SettlePhase } from "./holdingsSettlement";
import type { MoveKind } from "./holdingsRules";
import type { NotificationEvent, ResearchKind } from "./notifications";
import { RESEARCH_FOOTER, RESEARCH_LABEL } from "./researchCopy";
import { readCachedMarketBits } from "./settlementRadar";
import { majorSideIndex } from "./settlementAlign";
import { loadHoldingsAggregate, type HoldingMarket } from "./smartPositions";

// 个人规则的研究读数事件(第二轮 N1,2026-11-04)。四类,全部读本地表:
//   - holding_move 持仓变动:smart_position_moves(lib/positionMoves,每小时快照比出来的
//     新开 / 加仓 / 减仓 / 清仓,≥ $1k)。清仓是暂定的,要等那个钱包下一次取到并比过
//     持仓(confirmed_at)才推,事件时刻就是确认的那一刻;别的变动不会撤回,快照时刻就推。
//   - settlement 结算进度:settlement_changes(lib/holdingsSettlement,持仓榜前 50 个市场的
//     UMA 进度每一次变化),只推挑战期、被质疑、UMA 投票、链上已结算四种。本站第一次查到
//     就已结算的不推(那不是看到的变化,多半早就结了);第一次查到就在挑战期 / 争议里的照推,
//     写明是第一次查到。
//   - combo 组合单:combo_fills(≥ $1k)连上 combos / combo_legs。腿要按钱包查到才知道
//     碰了哪些市场,所以等第一次查到腿(first_fetched_at)才推:规则填的市场 ID 碰到
//     任何一条腿都算。时刻取本站收到这笔成交(seen_at)和查到腿里晚的那个 —— 不用上游的
//     成交时刻,晚到几分钟的成交才不会落在通知游标后面。
//   - big_winner 大赢家:big_win_sightings(lib/bigWinSightings,每一笔大赢第一次被看到)。
//   - accumulation 拆单累计(第二轮 U12,2026-11-05):accum_alerts(lib/accumAlerts,引擎每轮
//     看一个钱包拆单买入的留存成本过没过档),记下那一刻就推;和 Telegram 的同名类型同一份记录。
//
// kyd 11-04 定的口径:可以推,但每条都标「研究读数，不是信号」,不进 /record、不算战绩。
// 这些事件只进个人规则(lib/notificationDelivery),频道路由(discordEvents)不收。
//
// 每一类都按「事件时刻」落在 [since, now] 里取 —— 与 listDiscordEvents 同一个窗口约定,
// 个人通知的游标(notifications_cursor)往回多看 120 秒,重叠的部分靠 event_key 去重。

export { RESEARCH_LABEL };

const LABELS: Record<ResearchKind, string> = {
  holding_move: "持仓变动",
  settlement: "结算进度",
  combo: "组合单",
  big_winner: "大赢家",
  accumulation: "拆单累计",
  clarification: "结算说明",
};

const MOVE_LABELS: Record<MoveKind, string> = {
  open: "新开",
  add: "加仓",
  reduce: "减仓",
  exit: "清仓",
};

/** 清仓最晚 24 小时内定下来(行清掉就不再比);多看一天留余量。 */
const EXIT_LOOKBACK_SEC = 2 * 86_400;
/** 组合单的腿最晚两个多小时内查到(5 次、间隔递增);多看两天留余量。 */
const COMBO_LOOKBACK_SEC = 2 * 86_400;
/** 一条组合单消息最多列几条腿。 */
const LEGS_SHOWN = 5;

const PUSHED_PHASES: ReadonlySet<SettlePhase> = new Set([
  "proposed",
  "challenged",
  "disputed",
  "resolved",
]);

/**
 * 纯文本那份(Telegram 不带 parse_mode、收件箱按文本渲染)只去掉控制字符、压空白、截长;
 * 名字里的下划线这些照留。Discord 那份另由 composeDiscordResearch 转义。
 */
const clean = (v: string) =>
  v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
const money = (v: number) =>
  `$${Math.round(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const cents = (p: number) => `${(p * 100).toFixed(1)}¢`;
const shares = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: 0 });
/** 「2026-11-04 13:05 UTC」:Telegram 和收件箱是纯文本;Discord 那份换成本地时间。 */
const utc = (sec: number) =>
  `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

function marketUrl(base: string, conditionId: string | null): string | null {
  return base && conditionId
    ? `${base}/market/${encodeURIComponent(conditionId)}`
    : null;
}

/** 按事件 slug 查分类;同一轮里一个 slug 只查一次。 */
function categoryLookup(db: DB): (eventSlug: string | null) => string | null {
  const sel = db.prepare("SELECT category FROM event_category WHERE event_slug = ?");
  const memo = new Map<string, string | null>();
  return (slug) => {
    if (!slug) return null;
    if (!memo.has(slug)) {
      const row = sel.get(slug) as { category: string | null } | undefined;
      memo.set(slug, row?.category ?? null);
    }
    return memo.get(slug) ?? null;
  };
}

/**
 * 一条研究读数事件。头一行写明是研究读数,第二行是市场(或组合单、钱包),尾巴是事件时刻、
 * 链接和免责。content 是 Telegram 和收件箱那份(纯文本,不带 Markdown);discordContent
 * 是 Discord 私信那份(加粗、转义、链接不展开预览)。
 */
function researchEvent(
  base: string,
  data: Omit<NotificationEvent, "content" | "discordContent" | "title" | "strategyId"> & {
    kind: ResearchKind;
    title: string;
    headline: string;
    lines: (string | null)[];
    linkLabel: string;
  },
): NotificationEvent {
  const { lines, headline, linkLabel, ...rest } = data;
  const head = `${LABELS[data.kind]} · ${RESEARCH_LABEL}`;
  const body = lines.filter((l): l is string => Boolean(l));
  const core = [`【${head}】`, headline, ...body].join("\n").slice(0, 1400);
  return {
    ...rest,
    title: data.title || LABELS[data.kind],
    strategyId: null,
    content: [core, `事件时间 ${utc(data.emittedAt)}`, data.url, RESEARCH_FOOTER]
      .filter(Boolean)
      .join("\n"),
    discordContent: composeDiscordResearch(
      { head, title: headline, lines: body, disclaimer: RESEARCH_FOOTER },
      { emittedAt: data.emittedAt, publicUrl: base, url: data.url, linkLabel },
    ),
  };
}

// ---------------------------------------------------------------- 持仓变动

interface MoveRow {
  ts: number;
  wallet: string;
  condition_id: string;
  outcome_index: number;
  kind: string;
  size_before: number;
  size_after: number;
  cost_before: number;
  cost_after: number;
  price: number | null;
  usd: number;
  outcome: string | null;
  title: string | null;
  event_slug: string | null;
  name: string | null;
  confirmed_at: number | null;
}

function holdingMoveEvents(
  db: DB,
  since: number,
  now: number,
  base: string,
  categoryOf: (slug: string | null) => string | null,
): NotificationEvent[] {
  const rows = db
    .prepare(
      `SELECT ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
              cost_before, cost_after, price, usd, outcome, title, event_slug, name, confirmed_at
       FROM smart_position_moves
       WHERE (kind <> 'exit' AND ts >= ? AND ts <= ?)
          OR (kind = 'exit' AND ts >= ? AND confirmed_at >= ? AND confirmed_at <= ?)
       ORDER BY ts, wallet, condition_id, outcome_index`,
    )
    .all(since, now, since - EXIT_LOOKBACK_SEC, since, now) as MoveRow[];
  return rows.map((r) => {
    const kind = (r.kind in MOVE_LABELS ? r.kind : "open") as MoveKind;
    const at = kind === "exit" ? (r.confirmed_at ?? r.ts) : r.ts;
    const dSize = r.size_after - r.size_before;
    const tradePrice =
      (kind === "open" || kind === "add") && dSize > 0
        ? (r.cost_after - r.cost_before) / dSize
        : null;
    const priceLine =
      tradePrice != null && Number.isFinite(tradePrice) && tradePrice > 0
        ? `这次加进来的均价 ${cents(tradePrice)}`
        : r.price != null
          ? `现价约 ${cents(r.price)}`
          : null;
    const who = r.name ? clean(r.name) : "池内钱包";
    return researchEvent(base, {
      eventKey: `holding_move:${r.ts}:${r.wallet}:${r.condition_id}:${r.outcome_index}`,
      kind: "holding_move",
      emittedAt: at,
      title: r.title ?? "",
      url: marketUrl(base, r.condition_id),
      conditionId: r.condition_id,
      wallets: [r.wallet],
      category: categoryOf(r.event_slug),
      usd: r.usd,
      walletCount: 1,
      headline: clean(r.title ?? "未知市场"),
      linkLabel: "查看市场",
      lines: [
        `${who} ${MOVE_LABELS[kind]} ${clean(r.outcome ?? "结果未知")} · 约 ${money(r.usd)}`,
        [`股数 ${shares(r.size_before)} → ${shares(r.size_after)}`, priceLine]
          .filter(Boolean)
          .join(" · "),
        `钱包 ${clean(r.wallet)}`,
        `每小时一张持仓快照比出来的变动，快照时刻 ${utc(r.ts)}`,
        kind === "exit"
          ? "清仓等这个钱包下一次取到持仓、确认没有漏读才推，所以会晚一点。"
          : null,
      ],
    });
  });
}

// ---------------------------------------------------------------- 结算进度

interface ChangeRow {
  condition_id: string;
  at: number;
  from_phase: string | null;
  to_phase: string;
  verdict: string | null;
  contested: number;
  title: string | null;
  expected_at: number | null;
  cur_phase: string | null;
}

function boardLine(m: HoldingMarket): string {
  return `持仓榜上：${m.sides
    .slice(0, 2)
    .map((s) => `${clean(s.outcome)} ${s.walletCount} 个钱包 ${money(s.valueUsd)}`)
    .join(" · ")}`;
}

function settlementEvents(
  db: DB,
  since: number,
  now: number,
  base: string,
  categoryOf: (slug: string | null) => string | null,
): NotificationEvent[] {
  const rows = (
    db
      .prepare(
        `SELECT c.condition_id, c.at, c.from_phase, c.to_phase, c.verdict, c.contested, c.title,
                w.expected_at, w.phase AS cur_phase
         FROM settlement_changes c
         LEFT JOIN settlement_watch w ON w.condition_id = c.condition_id
         WHERE c.at >= ? AND c.at <= ?
         ORDER BY c.at, c.id`,
      )
      .all(since, now) as ChangeRow[]
  ).filter(
    (r) =>
      PUSHED_PHASES.has(r.to_phase as SettlePhase) &&
      !(r.from_phase == null && r.to_phase === "resolved"),
  );
  if (rows.length === 0) return [];
  const board = new Map(
    loadHoldingsAggregate(db).markets.map((m) => [m.conditionId.toLowerCase(), m]),
  );
  const bits = readCachedMarketBits(
    db,
    rows.map((r) => r.condition_id),
  );
  return rows.map((r) => {
    const cid = r.condition_id.toLowerCase();
    const m = board.get(cid) ?? null;
    const verdict = verdictFromCode(r.verdict);
    let v = "结果未知";
    if (verdict?.kind === "split") v = "五五开";
    else if (verdict?.kind === "outcome") {
      const side = m?.sides.find((s) => s.outcomeIndex === verdict.index);
      v = clean(
        side?.outcome ??
          bits.get(cid)?.outcomes?.[verdict.index] ??
          `第 ${verdict.index + 1} 个结果`,
      );
    }
    const phase = r.to_phase as SettlePhase;
    let what: string;
    if (phase === "proposed") {
      what = r.contested
        ? `重新提议：${v}。挑战期内还能被质疑`
        : `挑战期：已有人提议 ${v}，挑战期内还能被质疑`;
      if (r.cur_phase === "proposed" && r.expected_at != null) {
        what += `；上游预计 ${utc(r.expected_at)} 结算（估计，不是保证）`;
      }
    } else if (phase === "challenged") {
      what = `被质疑：提议（${v}）被质疑了，等有人重新提议`;
    } else if (phase === "disputed") {
      what = `UMA 投票：重新提议（${v}）又被质疑，交给 UMA 投票裁决`;
    } else {
      what = `链上已结算：${v}`;
    }
    const major = m ? majorSideIndex(m.sides) : null;
    const align =
      major == null || verdict?.kind !== "outcome"
        ? null
        : `${phase === "resolved" ? "结果" : "提议"}落在持仓榜上人${
            verdict.index === major ? "多" : "少"
          }的那一边`;
    const wallets = m
      ? [
          ...new Set([
            ...m.sides.flatMap((s) => s.wallets.map((w) => w.wallet)),
            ...m.hedged.map((h) => h.wallet),
          ]),
        ]
      : [];
    return researchEvent(base, {
      eventKey: `settlement:${cid}:${r.at}:${phase}`,
      kind: "settlement",
      emittedAt: r.at,
      title: r.title ?? m?.title ?? "",
      url: marketUrl(base, cid),
      conditionId: cid,
      wallets,
      category: categoryOf(m?.eventSlug ?? null),
      usd: m ? m.sides.reduce((a, s) => a + s.valueUsd, 0) : null,
      walletCount: m ? m.sides.reduce((a, s) => a + s.walletCount, 0) : null,
      headline: clean(r.title ?? m?.title ?? "未知市场"),
      linkLabel: "查看市场",
      lines: [
        what,
        r.from_phase == null
          ? "本站第一次查到这个市场时它已经在这一步（之前不在持仓榜前 50，或刚开始查）"
          : null,
        align,
        m ? boardLine(m) : "这个市场现在不在持仓榜上",
        phase === "resolved"
          ? "本站的结算判定看 gamma，战绩回填可能晚一些。"
          : "提议不是结果，战绩和本站的结算判定都不看它。",
      ],
    });
  });
}

// ---------------------------------------------------------------- 结算说明

/** 行情快照里这么近看到过的市场算「在快照里」(快照每 5 分钟一轮,前 1,000 个)。 */
const SNAPSHOT_RECENT_SEC = 3600;
/** 一条结算说明的正文在消息里最多放多长。 */
const CLARIFY_TEXT_MAX = 600;

interface LatestBits {
  title: string | null;
  event_slug: string | null;
  seen_at: number;
}

/** 生效规则点了名的市场(小写 condition id)。 */
function ruleNamedMarkets(db: DB): Set<string> {
  const out = new Set<string>();
  const rows = db
    .prepare("SELECT definition FROM watch_rules WHERE active = 1")
    .all() as { definition: string }[];
  for (const r of rows) {
    try {
      const cid = (JSON.parse(r.definition) as { conditionId?: unknown }).conditionId;
      if (typeof cid === "string" && cid.trim() !== "") out.add(cid.trim().toLowerCase());
    } catch {
      // 坏规则不影响别的
    }
  }
  return out;
}

/**
 * 结算说明(W3):本站看到贴出来的时刻落在窗口里的说明,只给本站关注的市场 —— 最近一小时
 * 行情快照里有的、持仓榜上的、或者有生效规则点了名的。金额按持仓榜上的持仓算(和结算进度
 * 一样),不在持仓榜上的是 null。
 */
function clarificationEvents(
  db: DB,
  since: number,
  now: number,
  base: string,
  categoryOf: (slug: string | null) => string | null,
): NotificationEvent[] {
  const rows = readFreshClarifications(db, since, now);
  if (rows.length === 0) return [];
  const board = new Map(
    loadHoldingsAggregate(db).markets.map((m) => [m.conditionId.toLowerCase(), m]),
  );
  const named = ruleNamedMarkets(db);
  const latest = db.prepare(
    "SELECT title, event_slug, seen_at FROM market_latest WHERE condition_id = ?",
  );
  const out: NotificationEvent[] = [];
  for (const c of rows) {
    const cid = (c.conditionId ?? "").toLowerCase();
    if (!cid) continue;
    const l = latest.get(cid) as LatestBits | undefined;
    const m = board.get(cid) ?? null;
    const inSnapshot = l != null && l.seen_at >= now - SNAPSHOT_RECENT_SEC;
    if (!inSnapshot && !m && !named.has(cid)) continue;
    const title = l?.title ?? m?.title ?? "";
    const text =
      c.content.length > CLARIFY_TEXT_MAX
        ? `${c.content.slice(0, CLARIFY_TEXT_MAX)}…`
        : c.content;
    out.push(
      researchEvent(base, {
        eventKey: `clarification:${c.id}`,
        kind: "clarification",
        emittedAt: c.visibleAt,
        title,
        url: marketUrl(base, cid),
        conditionId: cid,
        wallets: m
          ? [
              ...new Set([
                ...m.sides.flatMap((s) => s.wallets.map((w) => w.wallet)),
                ...m.hedged.map((h) => h.wallet),
              ]),
            ]
          : [],
        category: categoryOf(l?.event_slug ?? m?.eventSlug ?? null),
        usd: m ? m.sides.reduce((a, s) => a + s.valueUsd, 0) : null,
        walletCount: m ? m.sides.reduce((a, s) => a + s.walletCount, 0) : null,
        headline: clean(title || "未知市场"),
        linkLabel: "查看市场",
        lines: [
          "Polymarket 给这个市场贴了一条结算说明（怎么才算哪边赢）：",
          // 正文可以分段:每段单独压空白、去控制字符,不整体截到 240 字。
          text
            .split("\n")
            .map((p) => p.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .join("\n"),
          `上游记的贴出时间 ${utc(c.postedAt)}`,
          m ? boardLine(m) : null,
          "说明以 Polymarket 市场页上的原文为准；本站只是转述，不改战绩和结算判定。",
        ],
      }),
    );
  }
  return out;
}

// ---------------------------------------------------------------- 组合单

interface ComboRow {
  key: string;
  wallet: string;
  combo_id: string;
  position_id: string;
  side: string;
  size: number;
  usd: number;
  ts: number;
  seen_at: number;
  title: string | null;
  name: string | null;
  first_fetched_at: number;
  yes_position_id: string | null;
  no_position_id: string | null;
}

interface LegRow {
  combo_id: string;
  condition_id: string | null;
  outcome: string | null;
  question: string | null;
  event_slug: string | null;
}

function comboEvents(
  db: DB,
  since: number,
  now: number,
  base: string,
  categoryOf: (slug: string | null) => string | null,
): NotificationEvent[] {
  const rows = db
    .prepare(
      `SELECT f.key, f.wallet, f.combo_id, f.position_id, f.side, f.size, f.usd, f.ts,
              COALESCE(f.seen_at, f.ts) AS seen_at,
              f.title, f.name, c.first_fetched_at, c.yes_position_id, c.no_position_id
       FROM combo_fills f JOIN combos c ON c.combo_id = f.combo_id
       WHERE c.first_fetched_at IS NOT NULL AND f.ts >= ?
         AND MAX(COALESCE(f.seen_at, f.ts), c.first_fetched_at) >= ?
         AND MAX(COALESCE(f.seen_at, f.ts), c.first_fetched_at) <= ?
       ORDER BY f.ts, f.key`,
    )
    .all(since - COMBO_LOOKBACK_SEC, since, now) as ComboRow[];
  if (rows.length === 0) return [];
  const legsSel = db.prepare(
    `SELECT combo_id, condition_id, outcome, question, event_slug
     FROM combo_legs WHERE combo_id = ? ORDER BY leg_index`,
  );
  const legsOf = new Map<string, LegRow[]>();
  for (const r of rows) {
    if (!legsOf.has(r.combo_id)) {
      legsOf.set(r.combo_id, legsSel.all(r.combo_id) as LegRow[]);
    }
  }
  const out: NotificationEvent[] = [];
  for (const r of rows) {
    const legs = legsOf.get(r.combo_id) ?? [];
    if (legs.length === 0) continue; // 查到了组合单却没有腿:说不清碰了哪些市场,不推
    const pick = comboPick(r.position_id, r.yes_position_id, r.no_position_id);
    const pickText =
      pick === "yes" ? "「全中」那一边" : pick === "no" ? "「不全中」那一边" : "（方向没查到）";
    const cats = [...new Set(legs.map((l) => categoryOf(l.event_slug)))];
    const who = r.name ? clean(r.name) : "钱包";
    const shown = legs.slice(0, LEGS_SHOWN).map(
      (l, i) =>
        `${i + 1}. ${clean(l.question ?? "未知市场")} — ${clean(l.outcome ?? "结果未知")}`,
    );
    out.push(
      researchEvent(base, {
        eventKey: `combo:${r.key}`,
        kind: "combo",
        emittedAt: Math.max(r.seen_at, r.first_fetched_at),
        title: r.title ?? `${legs.length} 条腿的组合单`,
        url: base ? `${base}/combos` : null,
        conditionId: null,
        conditionIds: legs
          .map((l) => l.condition_id?.toLowerCase())
          .filter((c): c is string => Boolean(c)),
        wallets: [r.wallet],
        // 各条腿同一个分类才算它的分类;跨分类的组合单不匹配填了分类的规则。
        category: cats.length === 1 ? cats[0] : null,
        usd: r.usd,
        walletCount: 1,
        headline: clean(r.title ?? `${legs.length} 条腿的组合单`),
        linkLabel: "查看组合单",
        lines: [
          `${legs.length} 条腿的组合单（串关，全中才赔）`,
          `${who} ${r.side === "SELL" ? "卖出" : "买入"}${pickText} · ${money(r.usd)} · 这一边赢了赔付 ${money(r.size)}`,
          ...shown,
          legs.length > LEGS_SHOWN ? `另有 ${legs.length - LEGS_SHOWN} 条腿，完整明细见网站。` : null,
          `钱包 ${clean(r.wallet)}`,
          `成交时间 ${utc(r.ts)}；腿要按钱包查到才知道，所以推送晚于成交。`,
        ],
      }),
    );
  }
  return out;
}

// ---------------------------------------------------------------- 大赢家

const BOARD_LABEL: Record<string, string> = {
  "day:overall": "今天 · 全站",
  "day:esports": "今天 · 电竞",
  "day:combos": "今天 · 组合单",
  "week:overall": "本周 · 全站",
  "week:esports": "本周 · 电竞",
  "week:combos": "本周 · 组合单",
};

function bigWinnerEvents(
  db: DB,
  since: number,
  now: number,
  base: string,
  categoryOf: (slug: string | null) => string | null,
): NotificationEvent[] {
  return loadBigWinSightings(db, since, now).map((w) => {
    const who = w.name ? clean(w.name) : "这个钱包";
    return researchEvent(base, {
      eventKey: `big_winner:${w.winKey}`,
      kind: "big_winner",
      emittedAt: w.firstSeenAt,
      title: w.title,
      url: base ? `${base}/wallet/${encodeURIComponent(w.wallet)}` : null,
      conditionId: w.conditionId,
      wallets: [w.wallet],
      category: categoryOf(w.eventSlug),
      usd: w.pnlUsd,
      walletCount: 1,
      headline: clean(w.title || (w.kind === "combo" ? "组合单" : "未知市场")),
      linkLabel: "查看钱包",
      lines: [
        `${who} 上了大赢家榜（${BOARD_LABEL[w.board] ?? w.board}，第 ${w.rank} 名）：单笔赢利 ${money(w.pnlUsd)}（成本 ${money(w.costUsd)} → 结算 ${money(w.payoutUsd)}）`,
        `结算于 ${utc(w.resolvedAt)}；本站 ${utc(w.firstSeenAt)} 第一次在榜上看到`,
        `钱包 ${clean(w.wallet)}`,
        "单笔大赢运气成分大，不代表这个钱包会继续赢。",
      ],
    });
  });
}

// ---------------------------------------------------------------- 拆单累计

function accumulationEvents(
  db: DB,
  since: number,
  now: number,
  base: string,
  categoryOf: (slug: string | null) => string | null,
): NotificationEvent[] {
  return listAccumAlerts(db, since, now).map((a) =>
    researchEvent(base, {
      eventKey: `accumulation:${a.id}`,
      kind: "accumulation",
      emittedAt: a.createdAt,
      title: a.title,
      url: marketUrl(base, a.conditionId),
      conditionId: a.conditionId,
      wallets: [a.wallet],
      category: categoryOf(a.eventSlug || null),
      usd: a.exposureUsd,
      walletCount: 1,
      headline: clean(`${a.title || "未知市场"} · ${a.outcome || "结果未知"}`),
      linkLabel: "查看市场",
      lines: accumPlainLines(a).map(clean),
    }),
  );
}

// ---------------------------------------------------------------- 汇总

/**
 * 事件时刻落在 [sinceSec, nowSec] 里的研究读数事件,按时刻排好。窗口最多往回 7 天
 * (与 listDiscordEvents 同一条上限)。某一类读失败只丢那一类,打日志,其余照常。
 */
export function listPersonalEvents(
  db: DB,
  sinceSec: number,
  nowSec: number,
): NotificationEvent[] {
  const since = Math.max(Math.floor(sinceSec), nowSec - 7 * 86_400);
  if (since > nowSec) return [];
  const base = discordPublicUrl();
  const categoryOf = categoryLookup(db);
  const out: NotificationEvent[] = [];
  const sources: [ResearchKind, typeof holdingMoveEvents][] = [
    ["holding_move", holdingMoveEvents],
    ["settlement", settlementEvents],
    ["combo", comboEvents],
    ["big_winner", bigWinnerEvents],
    ["accumulation", accumulationEvents],
    ["clarification", clarificationEvents],
  ];
  for (const [kind, build] of sources) {
    try {
      out.push(...build(db, since, nowSec, base, categoryOf));
    } catch (e) {
      console.error(
        `[notifications] ${kind} events unavailable:`,
        e instanceof Error ? e.message : String(e),
      );
    }
  }
  return out
    .filter((e) => e.emittedAt >= since && e.emittedAt <= nowSec)
    .sort((a, b) => a.emittedAt - b.emittedAt || a.eventKey.localeCompare(b.eventKey));
}
