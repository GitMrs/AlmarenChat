import { syncNotifications } from '../../lib/notifications/store.mjs';
import { sendPlatformQQ } from '../../lib/platform-notifications/qq.mjs';
import { FOLLOW_UP_QQ_PREFIX, isMarketQQNotification } from '../../lib/space/follow-up-notification-policy.mjs';
import { sqliteDate } from '../../lib/qq-assistant/policy.mjs';

const MACRO_BACKFILL_WINDOW_MS = 72 * 60 * 60_000;
const beijingDateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hour12: false,
});

// Older workers queued macro updates together with position alerts. Retain
// actionable trade entries when draining a pre-upgrade mixed digest.
function sentinelDeliveryContent(reminder, now) {
  const key = reminder.idempotencyKey || '';
  if (!key.startsWith('crypto-sentinel:')) return reminder.content;
  if (key.startsWith('crypto-sentinel:macro:')) {
    const scheduledAt = Number(key.split(':')[2]);
    const elapsed = now.getTime() - scheduledAt;
    if (!Number.isSafeInteger(scheduledAt) || scheduledAt <= 0 || elapsed > MACRO_BACKFILL_WINDOW_MS) return '';
    if (elapsed < 0) return reminder.content;
    const title = reminder.content.match(/^⏳【决战倒计时】(.+) 仅剩 .+！$/mu)?.[1] || '宏观事件';
    return `【鹰眼·宏观提醒补发】${title}\n预定公布时间为北京时间 ${beijingDateTime.format(scheduledAt)}。`;
  }
  const macroTitle = /^(?:⏳【决战倒计时】|🌊【事件早期观察】|✅【事件复盘就绪】)/u;
  const lines = reminder.content.split('\n');
  if (macroTitle.test(lines[1] || '')) return '';
  if (!lines[0].includes('盘面异动汇总')) return reminder.content;
  const items = reminder.content.split(/\n\n(?=\d+\. )/u).slice(1)
    .map(item => item.replace(/^\d+\. /u, '').split('\n\n请前往空间')[0]);
  const trades = items.filter(item => !macroTitle.test(item));
  if (trades.length === items.length) return reminder.content;
  return trades.length ? '🦅【加密合约作战室·盘面告警】\n' + trades.join('\n\n') : '';
}

export function selectPlatformReminders(db, now = new Date()) {
  const timestamp = sqliteDate(now);
  // 旧 PERSONAL_QQ 队列也由平台通道处理；未配置的用户不占用发送名额。
  return db.prepare(`SELECT r.* FROM "AssistantReminder" r JOIN "PlatformNotification" p ON p."userId" = r."userId"
    WHERE p."enabled" = 1 AND r."status" = 'PENDING' AND r."dueTime" <= ?
      AND r."qqDeliveredAt" IS NULL AND r."qqDeliveryAttempts" < 3
      AND (r."qqNextAttemptAt" IS NULL OR r."qqNextAttemptAt" <= ?)
    ORDER BY r."dueTime" LIMIT 20`).all(timestamp, timestamp);
}

export async function deliverPlatformNotifications(db, sender = sendPlatformQQ, clock = () => new Date()) {
  await syncNotifications(db, { now: clock() });
  const now = sqliteDate(clock());
  db.prepare(`UPDATE "AssistantReminder" SET "status" = CASE
      WHEN "idempotencyKey" LIKE 'crypto-follow-up:%' OR "idempotencyKey" LIKE 'crypto-sentinel:%' OR "idempotencyKey" LIKE 'space-automation:%' THEN 'FAILED'
      ELSE "status" END, "qqNextAttemptAt" = NULL,
    "qqDeliveryError" = '平台通知已达到3次投递上限', "updatedAt" = ?
    WHERE "status" = 'PENDING' AND "qqDeliveredAt" IS NULL AND "qqDeliveryAttempts" >= 3 AND ("qqDeliveryError" IS NULL OR "qqNextAttemptAt" IS NOT NULL)
      AND ("qqNextAttemptAt" IS NULL OR "qqNextAttemptAt" <= ?)` ).run(now, now);
  const reminders = selectPlatformReminders(db, clock());
  for (const reminder of reminders) {
    const attempts = reminder.qqDeliveryAttempts + 1;
    const claimed = db.prepare(`UPDATE "AssistantReminder" SET "qqNextAttemptAt" = ?, "updatedAt" = ?, "qqDeliveryAttempts" = "qqDeliveryAttempts" + 1
      WHERE "id" = ? AND "status" = 'PENDING' AND "qqDeliveredAt" IS NULL AND "qqDeliveryAttempts" = ?
        AND ("qqNextAttemptAt" IS NULL OR "qqNextAttemptAt" <= ?)`)
      .run(sqliteDate(new Date(clock().getTime() + 5 * 60_000)), now, reminder.id, reminder.qqDeliveryAttempts, now);
    if (!claimed.changes) continue;
    const config = db.prepare('SELECT * FROM "PlatformNotification" WHERE "userId" = ? AND "enabled" = 1').get(reminder.userId);
    const followUp = reminder.idempotencyKey?.startsWith(FOLLOW_UP_QQ_PREFIX);
    const valid = !followUp || (process.env.ENABLE_SPACE_FOLLOW_UPS !== 'false' && db.prepare(`
      SELECT f."id" FROM "SpaceFollowUp" f JOIN "Space" s ON s."id" = f."spaceId"
      JOIN "AssistantReminder" r ON r."id" = f."qqReminderId"
      WHERE r."id" = ? AND r."status" = 'PENDING' AND s."userId" = ? AND f."status" = 'COMPLETED'
        AND s."runtimeType" <> 'PI_CODING' AND s."cryptoAutonomyEnabled" = 1 AND s."cryptoFollowUpQQEnabled" = 1
        AND julianday(f."completedAt") >= julianday(?)
    `).get(reminder.id, reminder.userId, sqliteDate(new Date(clock().getTime() - 30 * 60_000))));
    const content = sentinelDeliveryContent(reminder, clock());
    if (!config || !valid || !content) {
      db.prepare(`UPDATE "AssistantReminder" SET "status" = 'CANCELLED', "qqNextAttemptAt" = NULL,
        "qqDeliveryError" = ?, "updatedAt" = ? WHERE "id" = ? AND "status" = 'PENDING' AND "qqDeliveryAttempts" = ?`).run(content ? '平台通知已停用或跟进已失效' : '宏观提醒已失效', now, reminder.id, attempts);
      continue;
    }
    const message = isMarketQQNotification(reminder) || reminder.idempotencyKey?.startsWith('space-automation:')
      ? content : `【平台待办提醒】${reminder.content}\n\n请在个人助理的待办列表中处理此提醒。`;
    try {
      const result = await sender(config, message);
      db.prepare(`UPDATE "AssistantReminder" SET "qqDeliveredAt" = ?, "qqMessageId" = ?, "qqNextAttemptAt" = NULL,
        "qqDeliveryError" = NULL, "updatedAt" = ? WHERE "id" = ? AND "status" = 'PENDING' AND "qqDeliveredAt" IS NULL AND "qqDeliveryAttempts" = ?`)
        .run(sqliteDate(clock()), result.messageId, sqliteDate(clock()), reminder.id, attempts);
    } catch {
      db.prepare(`UPDATE "AssistantReminder" SET "status" = ?, "qqNextAttemptAt" = ?, "qqDeliveryError" = ?, "updatedAt" = ?
        WHERE "id" = ? AND "status" = 'PENDING' AND "qqDeliveredAt" IS NULL AND "qqDeliveryAttempts" = ?`)
        .run(attempts >= 3 && (isMarketQQNotification(reminder) || reminder.idempotencyKey?.startsWith('space-automation:')) ? 'FAILED' : 'PENDING', attempts >= 3 ? null : sqliteDate(new Date(clock().getTime() + 60_000 * attempts)),
          attempts >= 3 ? '平台通知发送失败，已达到3次投递上限' : '平台通知发送失败，等待重试', sqliteDate(clock()), reminder.id, attempts);
    }
  }
  await syncNotifications(db, { now: clock() });
}
