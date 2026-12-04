import { DEFAULT_CONDITIONS } from "../../alertConditions";
import { runAlertCycle } from "../../alertEngine";
import type { DB } from "../../db";
import { runNotificationsCycle } from "../../notificationDelivery";
import { saveWatchRule } from "../../notifications";
import type { Trade } from "../../types";
import { grantPlan, upsertUserByTgChat } from "../../users";
import { runAlertRound } from "../alertRound";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  markPushAlertIds,
  setOrderEngineConfig,
} from "../config";
import { OrderEngine } from "../engine";
import { CASE_TAKER_FEED } from "./cases";

// 个人规则按合单（拆单聚合 S22，P20）的验收场景：逐笔规则和合单引擎按 4 秒一轮跑一段成交流（成交流晚
// 5 秒，和 worker 一样走 runAlertRound，逐笔规则开跑之前记下这一轮推不推），通知循环每 32 秒跑一轮，
// 假 Telegram 收下私信。只用 P20 之前就有的接口：同一份场景在改动前的代码上跑出来的结果存成
// personal-golden.json（老规则逐字节相同那一条验收拿它比）。

/** 通知循环相隔几秒（4 秒一轮的引擎，每 8 轮跑一次）。 */
export const PERSONAL_RUN_EVERY = 32;

/** 一条 Telegram 私信。 */
export interface PersonalSent {
  at: number;
  chatId: string;
  text: string;
}

/**
 * 跑一段成交流：start 之前把合单推送设成 push（引擎从库里读开关），每 4 秒一轮，到 until 为止；通知循环
 * 从 start 起每 PERSONAL_RUN_EVERY 秒一轮（引擎那一轮跑完之后）。fetchFn 收下 Telegram 私信（要先设
 * TELEGRAM_BOT_TOKEN）。onCycle 在每一轮通知循环之后调。只用 P20 之前就有的接口（cycle 除外，老代码上不给）。
 */
export async function runPersonal(
  db: DB,
  o: {
    feed: readonly Trade[];
    start: number;
    until: number;
    push: "on" | "off";
    onCycle?: (nowSec: number) => void | Promise<void>;
    /** 换一种跑法的通知循环（比如带上盘口读数）；没给时 runNotificationsCycle(db, { nowSec, fetchFn, healthy: true })。 */
    cycle?: (nowSec: number, fetchFn: typeof fetch) => Promise<unknown>;
  },
): Promise<PersonalSent[]> {
  setOrderEngineConfig(
    db,
    { ...DEFAULT_ORDER_ENGINE, push: o.push },
    o.start - 100,
  );
  const engine = new OrderEngine({ db });
  engine.start(o.start, DEFAULT_ORDER_ENGINE.maxSpanSec, o.start);
  const sent: PersonalSent[] = [];
  let clock = o.start;
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      chat_id?: string;
      text?: string;
    };
    if (String(url).includes("api.telegram.org")) {
      sent.push({
        at: clock,
        chatId: String(body.chat_id),
        text: String(body.text),
      });
      return Response.json({ ok: true, result: { message_id: sent.length } });
    }
    return Response.json({
      id: String(900000000000000000n + BigInt(sent.length)),
    });
  }) as typeof fetch;
  for (let now = o.start; now <= o.until; now += 4) {
    clock = now;
    const trades: Trade[] = o.feed
      .filter((t) => t.timestamp + 5 <= now)
      .sort((a, b) => b.timestamp - a.timestamp);
    const round = await runAlertRound({
      engine,
      conditions: DEFAULT_CONDITIONS,
      orderConfig: getOrderEngineConfig(db),
      baseFloorUsd: DEFAULT_CONDITIONS.minUsd,
      fetchTrades: async () => [...trades],
      runAlert: ({ fetchTrades, onMatched }) =>
        runAlertCycle({
          db,
          fetchTrades,
          conditions: DEFAULT_CONDITIONS,
          getAges: async () => ({}),
          minTimestamp: o.start,
          nowSec: now,
          onMatched,
        }),
      notePushMode: (live) => markPushAlertIds(db, live, now),
      nowSec: now,
      startAt: () => ({ startTs: o.start, lookbackSec: 0 }),
    });
    if (!round.alert.ok) throw round.alert.error;
    if (round.orders.status === "error") throw round.orders.error;
    if ((now - o.start) % PERSONAL_RUN_EVERY === 0) {
      await (o.cycle
        ? o.cycle(now, fetchFn)
        : runNotificationsCycle(db, { nowSec: now, fetchFn, healthy: true }));
      await o.onCycle?.(now);
    }
  }
  return sent;
}

/** 老规则那一份场景的成交流：12 月 3 日样本五个案例的吃单成交（A、B、C、D 出大额行，E 都在 95¢ 以上）。 */
export const GOLDEN_FEED: readonly Trade[] = CASE_TAKER_FEED;
export const GOLDEN_START =
  Math.min(...GOLDEN_FEED.map((t) => t.timestamp)) - 10;
/** 最后一笔之后再跑 32 分钟：免费档的 30 分钟延迟到点。 */
export const GOLDEN_UNTIL =
  Math.max(...GOLDEN_FEED.map((t) => t.timestamp)) + 32 * 60;

/**
 * 老规则那一份场景：付费用户（Telegram 101）一条「大额」规则，站内和 Telegram；免费用户（Telegram 102）一条
 * 「大额 5 万」规则，只有站内（30 分钟延迟）。规则只填 P20 之前就有的字段，在成交流之前建好。
 */
export async function runGolden(
  db: DB,
  push: "on" | "off",
): Promise<{ sent: PersonalSent[]; notices: unknown[]; jobs: unknown[] }> {
  const at = GOLDEN_START - 50;
  const paid = upsertUserByTgChat(db, { chatId: "101" }, at);
  grantPlan(db, { id: paid.id, plan: "paid", days: 30 }, at);
  saveWatchRule(
    db,
    paid.id,
    { name: "大额", kinds: ["large"], channels: ["inbox", "telegram"] },
    at,
  );
  const free = upsertUserByTgChat(db, { chatId: "102" }, at);
  saveWatchRule(
    db,
    free.id,
    {
      name: "大额 5 万",
      kinds: ["large"],
      minUsd: 50_000,
      channels: ["inbox"],
    },
    at,
  );
  const sent = await runPersonal(db, {
    feed: GOLDEN_FEED,
    start: GOLDEN_START,
    until: GOLDEN_UNTIL,
    push,
  });
  return { sent, ...dumpPersonal(db) };
}

/** 通知和投递两张表里比得上的那几列（按编号排）。 */
export function dumpPersonal(db: DB): {
  notices: unknown[];
  jobs: unknown[];
} {
  return {
    notices: db
      .prepare(
        `SELECT id, owner_user_id, event_key, kind, event_json, emitted_at, available_at, read_at
           FROM user_notifications ORDER BY id`,
      )
      .all(),
    jobs: db
      .prepare(
        `SELECT id, notification_id, channel, status, attempts, due_at, sent_at
           FROM notification_jobs ORDER BY id`,
      )
      .all(),
  };
}
