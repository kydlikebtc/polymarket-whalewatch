import { getAlertConditions } from "../alertConditions";
import type { DB } from "../db";
import {
  DiscordApiError,
  editDiscordMessage,
  safeDiscordError,
  type DiscordClientDeps,
} from "../discordClient";
import {
  discordCredentials,
  discordPublicUrl,
  getDiscordSettings,
  listDiscordRoutes,
  listDiscordTargets,
} from "../discordConfig";
import {
  composeDiscordOrder,
  composeDiscordOrderAdd,
  composeDiscordOrderExit,
  type DiscordMessageContext,
} from "../discordMessages";
import { getSmartTags } from "../smartWallets";
import { getOrderEngineConfig } from "./config";
import { isStaticRoot, renderedHash } from "./format";
import { cachedOrderMessageExtras, loadOrderChainView } from "./view";

// 合单消息在 Discord 频道路由里的样子（拆单聚合 S11）。合单推送开着时：
// - 事件来源：逐笔规则那一轮没推的大额行（编号落在 order_push_alert_ids 的范围里）不再出事件
//   （lib/discordEvents.ts，和 Telegram 是同一个判断），改出这里列的合单事件，类别仍是 large，事件键
//   order:<root_id>:<kind>:<seq>。路由的最小金额按事件发生时的链累计比。之前已经入队的逐笔事件
//   照常发完。
// - 文案沿用 Discord 的大额提醒（composeDiscordOrder）：单笔合单和这一笔的大额提醒逐字相同。
// - 投递时渲染：内容按链此刻的样子生成（只读库和缓存，不调上游），有延迟的路由拿到的是投递时的
//   数字。投递成功后把消息编号登记进 order_messages（outlet = discord）。
// - 编辑：投递循环每轮多做一步，链最近 30 分钟里有变化、消息上的版本落后的，原地改。有延迟的路由
//   不改（投递时的数字就是它该看到的，编辑会把实时的数字带进延迟频道）。单笔合单不改，买入链卖出
//   以后除外（标题下多一行「已卖出 57%」）。
// - 跟进（S12）：反手链的首发（flip）回复在旧链在本频道的根消息下面。加码、撤退、清仓（add、
//   exit）按频道看：这条链在本频道还没有根消息（首发没过这条路由的最小金额，链长大以后才过）时，
//   发一张链此刻的全貌，登记成根消息，之后照常编辑；有根消息时发成它的回复，内容是事件那一刻的
//   快照，发出后不改。根消息是在事件之后才发的、或者同一条链后面又有了新的撤退，这条不发
//   （投递记 cancelled）。

/** 链最近一次变化之后多久内还去改它的 Discord 消息。 */
export const ORDER_DISCORD_EDIT_WINDOW_SEC = 30 * 60;
/** 每轮最多改几条。 */
export const ORDER_DISCORD_EDITS_PER_CYCLE = 5;

/** 一个 Discord 目标在 order_messages 里的键。 */
export const discordOrderTargetKey = (targetId: number): string =>
  `discord:${targetId}`;

/** 一条要给 Discord 出事件的合单事件。 */
export interface LiveOrderEvent {
  id: number;
  rootId: number;
  kind: string;
  seq: number;
  /** 事件发生时的链累计。 */
  usd: number;
  createdAt: number;
  wallet: string;
  side: string;
  conditionId: string;
  outcome: string | null;
  title: string | null;
  eventSlug: string | null;
  smart: boolean;
}

/**
 * 正式模式的合单事件，按事件时刻落在 [since, now] 里的：首发（open、反手的 flip）和跟进（add、
 * exit）。全小单压着的首发（held）不出，放出来之后照常出。Telegram 那边的投递状态不影响这里（两个
 * 出口各自判断有没有被根消息盖过去）。
 */
export function listLiveOrderEvents(
  db: DB,
  since: number,
  now: number,
): LiveOrderEvent[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.root_id, e.kind, e.seq, e.usd, e.created_at,
              o.wallet, o.side, o.condition_id, o.outcome, o.title, o.event_slug, o.smart
         FROM order_events e JOIN orders o ON o.id = e.root_id
        WHERE e.created_at >= ? AND e.created_at <= ?
          AND e.mode = 'live' AND e.kind IN ('open', 'flip', 'add', 'exit')
          AND e.push_state != 'held'
        ORDER BY e.id`,
    )
    .all(since, now) as {
    id: number;
    root_id: number;
    kind: string;
    seq: number;
    usd: number;
    created_at: number;
    wallet: string;
    side: string;
    condition_id: string;
    outcome: string | null;
    title: string | null;
    event_slug: string | null;
    smart: number;
  }[];
  return rows.map((r) => ({
    id: r.id,
    rootId: r.root_id,
    kind: r.kind,
    seq: r.seq,
    usd: r.usd,
    createdAt: r.created_at,
    wallet: r.wallet,
    side: r.side,
    conditionId: r.condition_id,
    outcome: r.outcome,
    title: r.title,
    eventSlug: r.event_slug,
    smart: r.smart === 1,
  }));
}

export interface RenderedOrderDiscord {
  content: string;
  /** 渲染时链的版本号。 */
  rev: number;
  /** 正文的哈希（编辑时比对，没变就不调接口）。 */
  hash: string;
  /** 根消息定型（单笔、买入链上没有卖出）：之后不编辑。 */
  frozen: boolean;
}

/**
 * 按链此刻的样子渲染一条 Discord 合单消息（投递和编辑用同一个样子：Discord 的大额提醒没有「成交于」）；
 * 链不在库里是 null。只读库和缓存。
 */
export function renderOrderDiscord(
  db: DB,
  rootId: number,
  opts: { nowSec: number; ctx: DiscordMessageContext },
): RenderedOrderDiscord | null {
  const v = loadOrderChainView(db, rootId);
  if (!v) return null;
  const x = cachedOrderMessageExtras(db, v, {
    nowSec: opts.nowSec,
    minUsd: getAlertConditions(db).minUsd,
    publicUrl: opts.ctx.publicUrl || undefined,
  });
  const content = composeDiscordOrder(v, x, opts.ctx);
  return {
    content,
    rev: v.rev,
    hash: renderedHash(content),
    frozen: isStaticRoot(v),
  };
}

/** 投递成功后登记消息编号（同一事件、同一目标只登记一次）。role 默认是根消息。 */
export function registerDiscordOrderMessage(
  db: DB,
  m: {
    rootId: number;
    eventId: number;
    targetId: number;
    channelId: string;
    messageId: string;
    rev: number;
    hash: string;
    nowSec: number;
    role?: "root" | "reply";
  },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO order_messages
       (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev,
        rendered_hash, state, created_at)
     VALUES (?, ?, 'discord', ?, ?, ?, ?, ?, ?, 'live', ?)`,
  ).run(
    m.rootId,
    m.eventId,
    discordOrderTargetKey(m.targetId),
    m.channelId,
    m.messageId,
    m.role ?? "root",
    m.rev,
    m.hash,
    m.nowSec,
  );
}

/** 一条合单事件在一个频道里该发什么。 */
export type DiscordOrderPlan =
  | {
      send: true;
      content: string;
      rev: number;
      hash: string;
      /** 登记成根消息（之后原地编辑）还是回复（不改）。 */
      role: "root" | "reply";
      /** 挂在这条消息下面（回复、反手链的首发）；没有是 null。 */
      replyTo: string | null;
    }
  | { send: false; reason: string };

interface EventRow {
  kind: string;
  usd: number;
  known_before: number | null;
  payload: string;
  created_at: number;
}

const numberOr = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

// 一条链在一个频道里的根消息（最早登记的那条）。
function rootMessageIn(
  db: DB,
  rootId: number,
  targetId: number,
): { message_id: string; state: string; created_at: number } | undefined {
  return db
    .prepare(
      `SELECT message_id, state, created_at FROM order_messages
        WHERE root_id = ? AND outlet = 'discord' AND target_key = ? AND role = 'root'
        ORDER BY id LIMIT 1`,
    )
    .get(rootId, discordOrderTargetKey(targetId)) as
    | { message_id: string; state: string; created_at: number }
    | undefined;
}

/**
 * 一条合单事件在一个频道里该发什么（见文件头「跟进」一条）。只读库和缓存；链或事件不在库里是
 * null（调用方退回入队时的正文）。
 */
export function planOrderDiscord(
  db: DB,
  order: { rootId: number; eventId: number },
  targetId: number,
  opts: { nowSec: number; ctx: DiscordMessageContext },
): DiscordOrderPlan | null {
  const e = db
    .prepare(
      "SELECT kind, usd, known_before, payload, created_at FROM order_events WHERE id = ?",
    )
    .get(order.eventId) as EventRow | undefined;
  if (!e) return null;
  const root = rootMessageIn(db, order.rootId, targetId);
  const card = (replyTo: string | null): DiscordOrderPlan | null => {
    const out = renderOrderDiscord(db, order.rootId, opts);
    return out
      ? {
          send: true,
          content: out.content,
          rev: out.rev,
          hash: out.hash,
          role: "root",
          replyTo,
        }
      : null;
  };
  if (e.kind === "open" || e.kind === "flip") {
    if (root)
      return {
        send: false,
        reason: "Chain already has a root message in this channel",
      };
    let replyTo: string | null = null;
    if (e.kind === "flip") {
      const flipOf = numberOr(parsePayload(e.payload).flipOf, NaN);
      const prev = Number.isSafeInteger(flipOf)
        ? rootMessageIn(db, flipOf, targetId)
        : undefined;
      if (prev?.state === "live") replyTo = prev.message_id;
    }
    return card(replyTo);
  }
  // 跟进。这个频道还没有这条链的根消息：根消息的任务还在排队（同一轮里开头和跟进一起来，或者它在
  // 等重试）时，它发出去就是此刻的全貌，这条跟进不发；否则发一张全貌，当根消息。
  if (!root) {
    const queued = db
      .prepare(
        `SELECT 1 FROM discord_jobs
          WHERE target_id = ? AND event_key IN (?, ?) AND status IN ('pending', 'sending')
          LIMIT 1`,
      )
      .get(
        targetId,
        `order:${order.rootId}:open:0`,
        `order:${order.rootId}:flip:0`,
      );
    if (queued) {
      return { send: false, reason: "Superseded by the chain's root message" };
    }
    return card(null);
  }
  if (root.created_at >= e.created_at) {
    return { send: false, reason: "Superseded by the chain's root message" };
  }
  if (
    e.kind === "exit" &&
    db
      .prepare(
        "SELECT 1 FROM order_events WHERE root_id = ? AND kind = 'exit' AND id > ? LIMIT 1",
      )
      .get(order.rootId, order.eventId) != null
  ) {
    return { send: false, reason: "Superseded by a later exit on the chain" };
  }
  const v = loadOrderChainView(db, order.rootId);
  if (!v) return null;
  const p = parsePayload(e.payload);
  let content: string;
  if (e.kind === "exit") {
    content = composeDiscordOrderExit(
      v,
      {
        level: numberOr(p.level, 0),
        exitUsd: numberOr(p.exitUsd, 0),
        exitShares: numberOr(p.exitShares, 0),
        shares: numberOr(p.shares, 0),
        usd: numberOr(p.usd, e.usd),
        sinceFirstSec: numberOr(p.sinceFirstSec, 0),
      },
      opts.ctx,
    );
  } else {
    let smart = null;
    try {
      smart = getSmartTags(db, [v.wallet])[v.wallet] ?? null;
    } catch {
      smart = null;
    }
    content = composeDiscordOrderAdd(
      v,
      {
        usd: e.usd,
        knownBefore: e.known_before ?? numberOr(p.knownBefore, 0),
        shares: numberOr(p.shares, 0),
        orders: numberOr(p.orders, 1),
        fills: numberOr(p.fills, 1),
        sinceFirstSec: numberOr(p.sinceFirstSec, 0),
      },
      { smart },
      opts.ctx,
    );
  }
  return {
    send: true,
    content,
    rev: v.rev,
    hash: renderedHash(content),
    role: "reply",
    replyTo: root.state === "live" ? root.message_id : null,
  };
}

function parsePayload(text: string): Record<string, unknown> {
  try {
    const p = JSON.parse(text) as unknown;
    return p && typeof p === "object" && !Array.isArray(p)
      ? (p as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

// discord_state 的读写（同 lib/discordDelivery.ts：频道级和全局的限流等待）。
function readState(db: DB, key: string): number {
  const row = db
    .prepare("SELECT value FROM discord_state WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return Number(row?.value ?? 0);
}
function writeState(db: DB, key: string, value: number): void {
  db.prepare(
    "INSERT INTO discord_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, String(value));
}

const marketUrl = (conditionId: string): string | null =>
  discordPublicUrl()
    ? `${discordPublicUrl()}/market/${encodeURIComponent(conditionId)}`
    : null;

/**
 * 投递循环每轮多做的一步：链最近 30 分钟里有变化、消息上的版本落后的，原地改，每轮最多 5 条，
 * 同一条消息两次编辑至少隔 editMinGapSec。消息不在了（404）或者没权限了（403）标 dead；被限流
 * 记下频道（或全局）的等待；其余失败下一轮按最新状态再改。返回改了几条。
 */
export async function processDiscordOrderEdits(
  db: DB,
  deps: DiscordClientDeps & { nowSec?: number; clock?: () => number } = {},
): Promise<number> {
  const time =
    deps.clock ?? (() => deps.nowSec ?? Math.floor(Date.now() / 1000));
  const now = time();
  if (!getDiscordSettings(db).enabled || readState(db, "global_retry_at") > now)
    return 0;
  const gapSec = Math.max(0, getOrderEngineConfig(db).editMinGapSec);
  const rows = db
    .prepare(
      `SELECT m.id, m.root_id, m.target_key, m.chat_id, m.message_id, m.rendered_hash,
              c.rev AS chain_rev, e.created_at AS emitted_at, o.condition_id
         FROM order_messages m
         JOIN order_chains c ON c.root_id = m.root_id
         JOIN order_events e ON e.id = m.event_id
         JOIN orders o ON o.id = m.root_id
        WHERE m.outlet = 'discord' AND m.state = 'live' AND m.role = 'root'
          AND m.rendered_rev < c.rev AND c.updated_at >= ?
          AND COALESCE(m.edited_at, m.created_at) <= ?
        ORDER BY COALESCE(m.edited_at, m.created_at), m.id
        LIMIT 50`,
    )
    .all(now - ORDER_DISCORD_EDIT_WINDOW_SEC, now - gapSec) as {
    id: number;
    root_id: number;
    target_key: string;
    chat_id: string;
    message_id: string;
    rendered_hash: string | null;
    chain_rev: number;
    emitted_at: number;
    condition_id: string;
  }[];
  if (rows.length === 0) return 0;
  const targets = new Map(listDiscordTargets(db).map((t) => [t.id, t]));
  const routes = listDiscordRoutes(db);
  const guildId = discordCredentials().guildId;
  const skipTo = db.prepare(
    "UPDATE order_messages SET rendered_rev = MAX(rendered_rev, ?) WHERE id = ?",
  );
  let edited = 0;
  for (const r of rows) {
    if (edited >= ORDER_DISCORD_EDITS_PER_CYCLE) break;
    const at = time();
    if (readState(db, "global_retry_at") > at) break;
    const targetId = Number(r.target_key.slice("discord:".length));
    const target = targets.get(targetId);
    const route = routes.find(
      (x) => x.targetId === targetId && x.kind === "large",
    );
    // 目标删了、暂停了、换了服务器，路由删了、关了或者有延迟：这一版不改，等下一次变化再看。
    if (
      !target ||
      target.paused ||
      target.guildId !== guildId ||
      !route ||
      !route.enabled ||
      route.delaySec > 0
    ) {
      skipTo.run(r.chain_rev, r.id);
      continue;
    }
    if (readState(db, `channel_retry:${targetId}`) > at) continue;
    const out = renderOrderDiscord(db, r.root_id, {
      nowSec: at,
      ctx: {
        emittedAt: r.emitted_at,
        publicUrl: discordPublicUrl(),
        url: marketUrl(r.condition_id),
      },
    });
    if (!out || out.frozen || out.hash === r.rendered_hash) {
      skipTo.run(out?.rev ?? r.chain_rev, r.id);
      continue;
    }
    try {
      await editDiscordMessage(r.chat_id, r.message_id, out.content, deps);
      db.prepare(
        "UPDATE order_messages SET rendered_rev = MAX(rendered_rev, ?), rendered_hash = ?, edited_at = ? WHERE id = ?",
      ).run(out.rev, out.hash, time(), r.id);
      edited++;
    } catch (e) {
      const api = e instanceof DiscordApiError ? e : null;
      if (api && (api.status === 404 || api.status === 403)) {
        db.prepare("UPDATE order_messages SET state = 'dead' WHERE id = ?").run(
          r.id,
        );
        continue;
      }
      if (api?.status === 429) {
        writeState(db, `channel_retry:${targetId}`, time() + api.retryAfterSec);
        if (api.global) {
          writeState(db, "global_retry_at", time() + api.retryAfterSec);
          break;
        }
        continue;
      }
      console.error(
        `[discord] order edit failed for chain #${r.root_id}: ${safeDiscordError(e)}`,
      );
    }
  }
  return edited;
}
