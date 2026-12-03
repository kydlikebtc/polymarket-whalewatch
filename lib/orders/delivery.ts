import { MAX_PUSHES_PER_CYCLE, SEND_MIN_GAP_MS } from "../alertEngine";
import type { DB } from "../db";
import { isPermanentSendError } from "../telegram";
import type { OrderMessageRef, OrderSender } from "../tgTargets";
import {
  formatOrderFold,
  formatOrderRoot,
  isSingleFill,
  renderedHash,
  type OrderChainView,
  type OrderMessageExtras,
} from "./format";
import { tierOf } from "./tiers";
import {
  loadOrderChainView,
  orderMessageExtras,
  type OrderRenderDeps,
} from "./view";

// 合单推送的 Telegram 投递（拆单聚合 S11，「推送管线」）。引擎只写 order_events，这里每轮读正式
// 模式（mode = live）的事件，发根消息、原地编辑：
//
// 1. 首发。open 事件按先后发，每轮最多 15 条（同逐笔路径的 MAX_PUSHES_PER_CYCLE）；超出的记
//    folded，合成一条「📦 本轮另有 N 张合单」。先抢占（push_state 从空改成 claimed）再发：瞬时失败
//    把抢占改回去、这一轮到此为止，下一轮重发；永久失败记 failed，合单留档。链上末笔成交已经
//    过去 30 分钟的首发不再发（同逐笔路径回补窗口的上限），记 failed。发出去的消息编号登记进
//    order_messages，读者已知的金额记成消息上的累计。
// 2. 定稿编辑。final 事件把根消息改成「已收单」，每轮最多 5 条；没轮到的留到下一轮，收单 30 分钟
//    后还没改成就放弃（记 failed）。单笔合单的消息和逐笔提醒一样，没有变化，不编辑。
// 3. 进行中的编辑。链的版本号比消息上的新、又没有待办的定稿时，改一次，每轮最多 5 条，同一条
//    消息两次编辑（或者发出后第一次编辑）至少隔 editMinGapSec。没轮到的不补，下一次变化或收单时
//    自然会被覆盖。
//
// 目标：只发给、只改现在收合单推送的目标（订阅了大额、没暂停、没删的，每轮读一次）。别的目标
// 上的旧消息不挑出来，不占限速器的位置；目标恢复后，跟进期里落后的消息照常改到链此刻的样子。
// 一个这样的目标都没有时和 Telegram 整体没配置一样，这一轮什么都不做，事件留着：之后有了目标，
// 链上末笔还在 30 分钟内的首发照发，更早的不再发，定稿同样 30 分钟后放弃。
//
// 限速：发送、编辑、汇总共用一个限速器，任意两次调用至少隔 3.2 秒（同 SEND_MIN_GAP_MS），
// 状态跨轮保留。一次调用是一个动作：发给全部目标、或者改全部目标里的同一条，和逐笔路径一样
// 逐个目标紧接着发。编辑不带「成交于」那一行（编辑不提醒读者，这一行会过时）；消息正文按
// 「不带这一行」的样子记哈希，内容没变就不调接口。

/** 每轮首发（和之后的跟进回复）最多几条。 */
export const ORDER_OPENS_PER_ROUND = MAX_PUSHES_PER_CYCLE;
/** 每轮定稿编辑最多几条。 */
export const ORDER_FINAL_EDITS_PER_ROUND = 5;
/** 每轮进行中的编辑最多几条。 */
export const ORDER_LIVE_EDITS_PER_ROUND = 5;
/** 收单后这么久还没改成「已收单」就放弃。 */
export const ORDER_FINAL_GIVE_UP_SEC = 30 * 60;
/** 链上末笔成交过去这么久，首发不再发（同逐笔路径回补窗口的上限）。 */
export const ORDER_OPEN_STALE_SEC = 30 * 60;

export interface OrderDeliveryDeps extends Omit<OrderRenderDeps, "db"> {
  db: DB;
  /** 每轮取一次发送器；undefined 是 Telegram 整体没配置（一个目标都没有）。 */
  sender: () => OrderSender | undefined;
  /** 一次发送（首发、汇总）外面包一层，记推送健康；默认直接跑。 */
  wrapPost?: <T>(run: () => Promise<T>) => Promise<T>;
  /** 任意两次调用至少隔多少毫秒，默认 SEND_MIN_GAP_MS。 */
  minGapMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** 毫秒时钟（限速和「成交于」用），默认 Date.now。 */
  clockMs?: () => number;
  budgets?: Partial<OrderDeliveryBudgets>;
}

export interface OrderDeliveryBudgets {
  opens: number;
  finals: number;
  edits: number;
}

export interface OrderDeliveryInput {
  /** 这一轮的时刻（引擎时钟）：判陈旧、放弃、编辑间隔。 */
  nowSec: number;
  /** 逐笔规则的门槛（全小单那句和汇总用）。 */
  minUsd: number;
  /** 同一条消息两次编辑至少隔多少秒（合单配置的 editMinGapSec）。 */
  editMinGapSec: number;
}

export interface OrderDeliveryResult {
  /** 发出的首发。 */
  sent: number;
  /** 超出每轮预算、并进汇总的首发。 */
  folded: number;
  /** 永久失败的首发（合单留档）。 */
  failed: number;
  /** 太晚了不再发的首发、放弃的定稿。 */
  expired: number;
  /** 做完的定稿（改成「已收单」，或者没有要改的）。 */
  finals: number;
  /** 进行中的编辑（调了接口的）。 */
  edits: number;
  /** 这一轮调了几次 Telegram（发送、编辑、汇总）。 */
  calls: number;
  /** 首发瞬时失败、这一轮提前停下时的错误。 */
  error?: unknown;
}

const emptyResult = (): OrderDeliveryResult => ({
  sent: 0,
  folded: 0,
  failed: 0,
  expired: 0,
  finals: 0,
  edits: 0,
  calls: 0,
});

interface EventRow {
  id: number;
  root_id: number;
  created_at: number;
}

interface MessageRow extends OrderMessageRef {
  renderedRev: number;
  renderedHash: string | null;
  /** 上一次发出或编辑的时刻。 */
  lastAt: number;
}

export class OrderDelivery {
  private readonly db: DB;
  private readonly minGapMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly clock: () => number;
  private readonly budgets: OrderDeliveryBudgets;
  /** 上一次调用结束的时刻（毫秒）；跨轮保留。 */
  private lastCallAtMs: number | null = null;

  constructor(private readonly deps: OrderDeliveryDeps) {
    this.db = deps.db;
    this.minGapMs = deps.minGapMs ?? SEND_MIN_GAP_MS;
    this.sleep =
      deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.clock = deps.clockMs ?? (() => Date.now());
    this.budgets = {
      opens: deps.budgets?.opens ?? ORDER_OPENS_PER_ROUND,
      finals: deps.budgets?.finals ?? ORDER_FINAL_EDITS_PER_ROUND,
      edits: deps.budgets?.edits ?? ORDER_LIVE_EDITS_PER_ROUND,
    };
  }

  /** 一轮投递。没有正式模式的事件时只是几次带索引的查询。 */
  async runRound(input: OrderDeliveryInput): Promise<OrderDeliveryResult> {
    const out = emptyResult();
    const sender = this.deps.sender();
    if (!sender) return out;
    const started = this.clock();
    // 发送那一刻（「成交于」用）：这一轮的时刻加上这一轮实际过去的秒数（等限速、查上游）。
    const sendNowSec = () =>
      input.nowSec + Math.max(0, Math.floor((this.clock() - started) / 1000));
    const active: ReadonlySet<string> = new Set(sender.activeKeys());
    if (active.size === 0) return out;
    const stopped = await this.opens(sender, input, sendNowSec, out);
    if (stopped) return out;
    const pendingFinals = await this.finals(sender, active, input, out);
    await this.liveEdits(sender, active, input, pendingFinals, out);
    return out;
  }

  // 限速器：离上一次调用结束不到 minGapMs 就先等；调用结束（成功或失败）记下时刻。
  private async call<T>(out: OrderDeliveryResult, run: () => Promise<T>) {
    if (this.lastCallAtMs != null) {
      const wait = this.lastCallAtMs + this.minGapMs - this.clock();
      if (wait > 0) await this.sleep(wait);
    }
    out.calls++;
    try {
      return await run();
    } finally {
      this.lastCallAtMs = this.clock();
    }
  }

  private post(sender: OrderSender, html: string) {
    const run = () => sender.post(html);
    return this.deps.wrapPost ? this.deps.wrapPost(run) : run();
  }

  private extras(
    v: OrderChainView,
    input: OrderDeliveryInput,
  ): Promise<OrderMessageExtras> {
    const { db, getSmart, getMarketMeta, getAges, publicUrl, ageWaitMs } =
      this.deps;
    return orderMessageExtras(
      { db, getSmart, getMarketMeta, getAges, publicUrl, ageWaitMs },
      v,
      { nowSec: input.nowSec, minUsd: input.minUsd },
    );
  }

  // 抢占：push_state 从 from 改成 to，改成了返回 true（两个进程各跑一遍也只有一个抢到）。
  private cas(id: number, from: string, to: string, nowSec?: number): boolean {
    return (
      this.db
        .prepare(
          `UPDATE order_events SET push_state = ?, claimed_at = COALESCE(?, claimed_at)
            WHERE id = ? AND push_state = ?`,
        )
        .run(to, nowSec ?? null, id, from).changes === 1
    );
  }

  // 一条链在现在收合单推送的目标里的根消息。
  private messages(rootId: number, active: ReadonlySet<string>): MessageRow[] {
    return (
      this.db
        .prepare(
          `SELECT id, target_key, chat_id, message_id, rendered_rev, rendered_hash,
                  COALESCE(edited_at, created_at) AS last_at
             FROM order_messages
            WHERE root_id = ? AND outlet = 'tg' AND role = 'root' AND state = 'live'
            ORDER BY id`,
        )
        .all(rootId) as {
        id: number;
        target_key: string;
        chat_id: string;
        message_id: string;
        rendered_rev: number;
        rendered_hash: string | null;
        last_at: number;
      }[]
    )
      .filter((r) => active.has(r.target_key))
      .map((r) => ({
        id: r.id,
        targetKey: r.target_key,
        chatId: r.chat_id,
        messageId: r.message_id,
        renderedRev: r.rendered_rev,
        renderedHash: r.rendered_hash,
        lastAt: r.last_at,
      }));
  }

  private markRendered(
    ids: readonly number[],
    rev: number,
    hash: string | null,
    editedAt: number | null,
  ): void {
    const up = this.db.prepare(
      `UPDATE order_messages
          SET rendered_rev = MAX(rendered_rev, ?), rendered_hash = COALESCE(?, rendered_hash),
              edited_at = COALESCE(?, edited_at)
        WHERE id = ?`,
    );
    for (const id of ids) up.run(rev, hash, editedAt, id);
  }

  // 把一条链的根消息改成此刻的样子。返回调了接口没有，以及有没有瞬时失败的消息。
  private async renderEdit(
    sender: OrderSender,
    v: OrderChainView,
    msgs: readonly MessageRow[],
    input: OrderDeliveryInput,
    out: OrderDeliveryResult,
  ): Promise<{ called: boolean; transient: boolean }> {
    const behind = msgs.filter((m) => m.renderedRev < v.rev);
    if (behind.length === 0) return { called: false, transient: false };
    // 单笔合单的消息和逐笔提醒逐字相同，之后也不编辑。
    if (isSingleFill(v)) {
      this.markRendered(
        behind.map((m) => m.id),
        v.rev,
        null,
        null,
      );
      return { called: false, transient: false };
    }
    const html = formatOrderRoot(v, await this.extras(v, input));
    const hash = renderedHash(html);
    const same = behind.filter((m) => m.renderedHash === hash);
    this.markRendered(
      same.map((m) => m.id),
      v.rev,
      null,
      null,
    );
    const todo = behind.filter((m) => m.renderedHash !== hash);
    if (todo.length === 0) return { called: false, transient: false };
    const results = await this.call(out, () => sender.edit(todo, html));
    const nowSec = input.nowSec;
    let transient = false;
    for (const m of todo) {
      const r = results.get(m.id);
      if (r === "ok" || r === "unchanged") {
        this.markRendered([m.id], v.rev, hash, nowSec);
      } else if (r === "failed") {
        transient = true;
      }
      // gone：发送器已经把登记行标成 dead。skipped：目标暂停了或者不再订阅大额，这次不碰。
    }
    return { called: true, transient };
  }

  // 1. 首发。返回 true 表示瞬时失败、这一轮到此为止。
  private async opens(
    sender: OrderSender,
    input: OrderDeliveryInput,
    sendNowSec: () => number,
    out: OrderDeliveryResult,
  ): Promise<boolean> {
    const rows = this.db
      .prepare(
        `SELECT id, root_id, created_at FROM order_events
          WHERE mode = 'live' AND push_state = '' AND kind = 'open'
          ORDER BY id`,
      )
      .all() as EventRow[];
    const folded: { usd: number; title: string }[] = [];
    let used = 0;
    for (const e of rows) {
      const v = loadOrderChainView(this.db, e.root_id);
      if (!v) {
        if (this.cas(e.id, "", "failed", input.nowSec)) out.failed++;
        continue;
      }
      if (input.nowSec - v.lastTs > ORDER_OPEN_STALE_SEC) {
        if (this.cas(e.id, "", "failed", input.nowSec)) {
          out.expired++;
          console.warn(
            `[orders] open for chain #${e.root_id} not sent: last fill ${input.nowSec - v.lastTs}s ago (> ${ORDER_OPEN_STALE_SEC}s)`,
          );
        }
        continue;
      }
      if (used >= this.budgets.opens) {
        if (this.cas(e.id, "", "folded", input.nowSec)) {
          folded.push({ usd: v.usd, title: v.title });
          out.folded++;
        }
        continue;
      }
      if (!this.cas(e.id, "", "claimed", input.nowSec)) continue;
      used++;
      try {
        // 资质和语境先查（钱包年龄最多等 1.5 秒，和限速的等待叠在一起），发送那一刻才定「成交于」。
        const x = await this.extras(v, input);
        const editForm = formatOrderRoot(v, x);
        const posted = await this.call(out, () =>
          this.post(
            sender,
            formatOrderRoot(v, { ...x, lagSec: sendNowSec() - v.lastTs }),
          ),
        );
        const hash = renderedHash(editForm);
        this.db.transaction(() => {
          const ins = this.db.prepare(
            `INSERT OR IGNORE INTO order_messages
               (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev,
                rendered_hash, state, created_at)
             VALUES (?, ?, 'tg', ?, ?, ?, 'root', ?, ?, 'live', ?)`,
          );
          for (const p of posted) {
            if (p.messageId == null) continue;
            ins.run(
              e.root_id,
              e.id,
              p.targetKey,
              p.chatId,
              String(p.messageId),
              v.rev,
              hash,
              input.nowSec,
            );
          }
          this.db
            .prepare(
              "UPDATE order_events SET push_state = 'sent' WHERE id = ? AND push_state = 'claimed'",
            )
            .run(e.id);
          // 读者已知的金额只在首发和回复时更新：记成这条消息上的累计。
          this.db
            .prepare(
              "UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ? WHERE root_id = ?",
            )
            .run(v.usd, tierOf(v.usd), input.nowSec, e.root_id);
        })();
        out.sent++;
      } catch (err) {
        if (isPermanentSendError(err)) {
          // 毒消息：重发也不会成，合单留档，不挡后面的。
          this.cas(e.id, "claimed", "failed");
          out.failed++;
          console.error(
            `[orders] permanent send failure for chain #${e.root_id} — kept, not retried:`,
            err,
          );
          continue;
        }
        // 瞬时失败：抢占改回去，下一轮重发。Telegram 多半整体不通，这一轮后面的都不再试。
        this.db
          .prepare(
            "UPDATE order_events SET push_state = '', claimed_at = NULL WHERE id = ? AND push_state = 'claimed'",
          )
          .run(e.id);
        out.error = err;
        console.error(
          `[orders] send failed for chain #${e.root_id} — will retry next round:`,
          err,
        );
        return true;
      }
    }
    if (folded.length > 0) {
      // 尽力而为：汇总发不出去只记日志，被折叠的合单都已入库。
      try {
        await this.call(out, () =>
          this.post(sender, formatOrderFold(folded, input.minUsd)),
        );
      } catch (err) {
        console.error(
          `[orders] fold summary send failed (${folded.length} folded, all recorded):`,
          err,
        );
      }
    }
    return false;
  }

  // 2. 定稿编辑。返回还留着没做的定稿属于哪些链（进行中的编辑不碰它们）。
  private async finals(
    sender: OrderSender,
    active: ReadonlySet<string>,
    input: OrderDeliveryInput,
    out: OrderDeliveryResult,
  ): Promise<Set<number>> {
    const rows = this.db
      .prepare(
        `SELECT id, root_id, created_at FROM order_events
          WHERE mode = 'live' AND push_state = '' AND kind = 'final'
          ORDER BY id`,
      )
      .all() as EventRow[];
    // 同一条链的几条定稿一起做：改一次就是链此刻的样子。
    const byRoot = new Map<number, EventRow[]>();
    for (const e of rows) {
      const list = byRoot.get(e.root_id);
      if (list) list.push(e);
      else byRoot.set(e.root_id, [e]);
    }
    const pending = new Set<number>();
    const openState = this.db.prepare(
      "SELECT push_state FROM order_events WHERE root_id = ? AND kind = 'open'",
    );
    let used = 0;
    for (const [rootId, events] of byRoot) {
      const done = (state: "sent" | "failed") => {
        let n = 0;
        for (const e of events) if (this.cas(e.id, "", state)) n++;
        return n;
      };
      const latest = Math.max(...events.map((e) => e.created_at));
      if (input.nowSec - latest > ORDER_FINAL_GIVE_UP_SEC) {
        out.expired += done("failed");
        continue;
      }
      const open = (openState.get(rootId) as { push_state: string } | undefined)
        ?.push_state;
      // 首发还没发出去（等着重发、正在发）：发的时候就是此刻的样子，定稿等它。
      if (open === "" || open === "claimed") {
        pending.add(rootId);
        continue;
      }
      const msgs = this.messages(rootId, active);
      const v = msgs.length > 0 ? loadOrderChainView(this.db, rootId) : null;
      // 没有可改的消息（首发被折叠、失败、全小单压着、没拿到编号，或者收到它的目标现在不收合单
      // 推送）：定稿没有要做的。
      if (!v) {
        out.finals += done("sent");
        continue;
      }
      const behind = msgs.some((m) => m.renderedRev < v.rev);
      if (behind && !isSingleFill(v) && used >= this.budgets.finals) {
        pending.add(rootId);
        continue;
      }
      try {
        const r = await this.renderEdit(sender, v, msgs, input, out);
        if (r.called) used++;
        if (r.transient) {
          pending.add(rootId);
          continue;
        }
        out.finals += done("sent");
      } catch (err) {
        pending.add(rootId);
        console.error(`[orders] final edit failed for chain #${rootId}:`, err);
      }
    }
    return pending;
  }

  // 3. 进行中的编辑。
  private async liveEdits(
    sender: OrderSender,
    active: ReadonlySet<string>,
    input: OrderDeliveryInput,
    pendingFinals: ReadonlySet<number>,
    out: OrderDeliveryResult,
  ): Promise<void> {
    const gapSec = Math.max(0, input.editMinGapSec);
    const roots = this.db
      .prepare(
        `SELECT m.root_id AS root_id, MIN(COALESCE(m.edited_at, m.created_at)) AS last_at
           FROM order_chains c
           JOIN order_messages m ON m.root_id = c.root_id AND m.outlet = 'tg' AND m.state = 'live'
          WHERE c.tracking_until > ? AND c.ended_reason IS NULL AND c.mode = 'live'
            AND m.role = 'root' AND m.rendered_rev < c.rev
            AND COALESCE(m.edited_at, m.created_at) <= ?
            AND m.target_key IN (SELECT value FROM json_each(?))
          GROUP BY m.root_id
          ORDER BY last_at, m.root_id`,
      )
      .all(
        input.nowSec,
        input.nowSec - gapSec,
        JSON.stringify([...active]),
      ) as {
      root_id: number;
      last_at: number;
    }[];
    let used = 0;
    for (const { root_id: rootId } of roots) {
      if (used >= this.budgets.edits) break;
      if (pendingFinals.has(rootId)) continue;
      const v = loadOrderChainView(this.db, rootId);
      if (!v) continue;
      // 同一条消息两次编辑至少隔 editMinGapSec（发出后的第一次编辑从发出时算）。
      const msgs = this.messages(rootId, active).filter(
        (m) => m.renderedRev < v.rev && m.lastAt <= input.nowSec - gapSec,
      );
      if (msgs.length === 0) continue;
      try {
        const r = await this.renderEdit(sender, v, msgs, input, out);
        if (r.called) {
          used++;
          out.edits++;
        }
      } catch (err) {
        console.error(`[orders] edit failed for chain #${rootId}:`, err);
      }
    }
  }
}
