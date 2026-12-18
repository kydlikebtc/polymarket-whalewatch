import type { DB } from "../db";
import { notificationLimits, type NotificationEvent } from "../notifications";

// 永续两类个人提醒（T28 资金费率、T30 大户动作）共用的入队：规则都在自己的一人一条表里（不在 watch_rules），
// 所以不走 lib/notificationDelivery 的匹配，判断完直接写 user_notifications 和 notification_jobs。投递时
// lib/notifications.ts 的 currentRecipient 再按各自的表核一遍（关了、换了渠道就不发）。

export type OwnRuleChannel = "inbox" | "telegram" | "discord";

/** 入队一条；同一个 eventKey 已经有了返回 false。事件时刻不晚于规则的起点也不入队。 */
export function enqueueOwnNotice(
  db: DB,
  userId: number,
  rule: { channels: readonly OwnRuleChannel[]; startsAt: number },
  event: NotificationEvent,
  nowSec: number,
): boolean {
  if (event.emittedAt <= rule.startsAt) return false;
  const limits = notificationLimits(db, userId, nowSec);
  return db.transaction(() => {
    const inserted = db
      .prepare(
        "INSERT OR IGNORE INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at,render_due) VALUES(?,?,?,?,?,?,NULL)",
      )
      .run(
        userId,
        event.eventKey,
        event.kind,
        JSON.stringify(event),
        event.emittedAt,
        event.emittedAt + limits.delaySec,
      ).changes;
    if (!inserted) return false;
    const n = db
      .prepare(
        "SELECT id, available_at FROM user_notifications WHERE owner_user_id=? AND event_key=?",
      )
      .get(userId, event.eventKey) as { id: number; available_at: number };
    if (limits.privateChannels) {
      for (const c of rule.channels) {
        if (c === "inbox") continue;
        db.prepare(
          "INSERT OR IGNORE INTO notification_jobs(notification_id,channel,due_at) VALUES(?,?,?)",
        ).run(n.id, c, n.available_at);
      }
    }
    return true;
  })();
}
