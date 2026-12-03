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
  type DiscordMessageContext,
} from "../discordMessages";
import { getOrderEngineConfig } from "./config";
import { isSingleFill, renderedHash } from "./format";
import { cachedOrderMessageExtras, loadOrderChainView } from "./view";

// 合单消息在 Discord 频道路由里的样子（拆单聚合 S11）。合单推送开着时：
// - 事件来源：推送开着的时段里，大额的逐笔行不再出事件（lib/discordEvents.ts），改出这里列的合单
//   事件，类别仍是 large，事件键 order:<root_id>:<kind>:<seq>。路由的最小金额按事件发生时的链累计比。
//   之前已经入队的逐笔事件照常发完。
// - 投递时渲染：内容按链此刻的样子生成（只读库和缓存，不调上游），有延迟的路由拿到的是投递时的
//   数字。投递成功后把消息编号登记进 order_messages（outlet = discord）。
// - 编辑：投递循环每轮多做一步，链最近 30 分钟里有变化、消息上的版本落后的，原地改。有延迟的路由
//   不改（投递时的数字就是它该看到的，编辑会把实时的数字带进延迟频道）。单笔合单不改。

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
 * 正式模式的合单事件，按事件时刻落在 [since, now] 里的。这一版只有 open（之后的改动加 add、exit、
 * flip）；全小单压着的首发（held）不出，放出来之后照常出。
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
          AND e.mode = 'live' AND e.kind = 'open' AND e.push_state != 'held'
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
  /** 不带「成交于」那个样子的哈希（编辑时比对）。 */
  hash: string;
  /** 只有一笔成交：之后不编辑。 */
  single: boolean;
}

/**
 * 按链此刻的样子渲染一条 Discord 合单消息；链不在库里是 null。send 为真（投递那一刻）时带
 * 「成交于」，编辑时不带。只读库和缓存。
 */
export function renderOrderDiscord(
  db: DB,
  rootId: number,
  opts: { nowSec: number; ctx: DiscordMessageContext; send: boolean },
): RenderedOrderDiscord | null {
  const v = loadOrderChainView(db, rootId);
  if (!v) return null;
  const x = cachedOrderMessageExtras(db, v, {
    nowSec: opts.nowSec,
    minUsd: getAlertConditions(db).minUsd,
    publicUrl: opts.ctx.publicUrl || undefined,
  });
  const edit = composeDiscordOrder(v, x, opts.ctx);
  return {
    content: opts.send
      ? composeDiscordOrder(
          v,
          { ...x, lagSec: opts.nowSec - v.lastTs },
          opts.ctx,
        )
      : edit,
    rev: v.rev,
    hash: renderedHash(edit),
    single: isSingleFill(v),
  };
}

/** 投递成功后登记消息编号（同一事件、同一目标只登记一次）。 */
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
  },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO order_messages
       (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev,
        rendered_hash, state, created_at)
     VALUES (?, ?, 'discord', ?, ?, ?, 'root', ?, ?, 'live', ?)`,
  ).run(
    m.rootId,
    m.eventId,
    discordOrderTargetKey(m.targetId),
    m.channelId,
    m.messageId,
    m.rev,
    m.hash,
    m.nowSec,
  );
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
      send: false,
    });
    if (!out || out.single || out.hash === r.rendered_hash) {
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
