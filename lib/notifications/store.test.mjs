import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../../src/generated/prisma/client.ts';
import * as store from './store.mjs';
import { deliverPlatformNotifications } from '../../worker/runtime/platform-notifications.mjs';
import { PERSONAL_REMINDER_FILTER } from '../personal-assistant/reminder-scope.mjs';

const root = new URL('../../', import.meta.url);
const migrations = (await readdir(new URL('prisma/migrations/', root))).filter(name => /^\d/.test(name)).sort();
const sql = await Promise.all(migrations.map(name => readFile(new URL(`prisma/migrations/${name}/migration.sql`, root), 'utf8')));
async function fixture() {
  const folder = await mkdtemp(path.join(tmpdir(), 'almaren-inbox-'));
  const file = path.join(folder, 'test.db');
  const raw = new Database(file);
  for (const migration of sql) raw.exec(migration);
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  await db.user.createMany({ data: ['owner', 'other'].map(id => ({ id, email: `${id}@test.local`, name: id, passwordHash: 'fixture' })) });
  return { db, raw, close: async () => { raw.close(); await db.$disconnect(); await rm(folder, { recursive: true, force: true }); } };
}

test('personal reminder APIs exclude space notifications without deleting their delivery queue or inbox records', async () => {
  const f = await fixture();
  try {
    const dueTime = new Date(Date.now() - 1000);
    const keys = [null, 'assistant-reminders:web:0', 'qq-reminders:qq:0', 'crypto-follow-up:space:one', 'crypto-sentinel:space:one', 'space-automation:space:one'];
    const rows = [];
    for (const idempotencyKey of keys) rows.push(await f.db.assistantReminder.create({ data: {
      userId: 'owner', content: idempotencyKey || '手动待办', dueTime, idempotencyKey, notificationChannel: 'PLATFORM_QQ',
    } }));
    const foreign = await f.db.assistantReminder.create({ data: { userId: 'other', content: '其他用户', dueTime } });
    const source = await readFile(new URL('app/api/assistant/reminders/route.ts', root), 'utf8');
    const exports = {};
    const imports = {
      'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
      '@/app/api/_lib/db': { default: f.db },
      '@/lib/personal-assistant/reminder-scope.mjs': { PERSONAL_REMINDER_FILTER },
      '@/app/api/_lib/auth': { requireAuth() { return 'owner'; } },
    };
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
      { exports, URL, Date, require(name) { if (!(name in imports)) throw Error(name); return imports[name]; } });
    const request = (method, body) => new Request('http://localhost/assistant/reminders', { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const visible = await (await exports.GET(request('GET'))).json();
    assert.deepEqual(visible.reminders.map(row => row.id).sort(), rows.slice(0, 3).map(row => row.id).sort());
    for (const row of [...rows.slice(3), foreign]) {
      assert.equal((await exports.PATCH(request('PATCH', { id: row.id, status: 'DISMISSED' }))).status, 404);
      await exports.DELETE(request('DELETE', { id: row.id }));
      assert.equal((await f.db.assistantReminder.findUnique({ where: { id: row.id } })).status, 'PENDING');
    }
    assert.equal((await exports.PATCH(request('PATCH', { id: rows[0].id, status: 'COMPLETED' }))).status, 200);
    await exports.DELETE(request('DELETE', { id: rows[1].id }));
    assert.equal(await f.db.assistantReminder.findUnique({ where: { id: rows[1].id } }), null);
    await store.syncNotifications(f.db, { userId: 'owner' });
    for (const row of rows.slice(3)) assert.ok(await f.db.userNotification.findFirst({ where: { userId: 'owner', content: row.content } }));
  } finally { await f.close(); }
});

test('due reminders create one inbox entry without QQ, synchronize delivery, preserve read state and distinguish snoozed occurrences', async () => {
  const f = await fixture();
  try {
    const past = new Date(Date.now() - 60_000);
    const reminder = await f.db.assistantReminder.create({ data: { userId: 'owner', content: '提交报告', dueTime: past } });
    await f.db.assistantReminder.create({ data: { userId: 'owner', content: '尚未到期', dueTime: new Date(Date.now() + 86400_000) } });
    await store.syncNotifications(f.db, { userId: 'owner' });
    await store.syncNotifications(f.raw, { userId: 'owner' });
    let rows = await f.db.userNotification.findMany({ include: { deliveries: true } });
    assert.equal(rows.length, 1); assert.equal(rows[0].deliveries[0].status, 'NOT_CONFIGURED');
    await f.db.userNotification.update({ where: { id: rows[0].id }, data: { readAt: new Date() } });
    await f.db.platformNotification.create({ data: { userId: 'owner', baseUrl: 'https://qq.test', tokenCiphertext: 'encrypted', targetType: 'GROUP', targetId: '12345678' } });
    await deliverPlatformNotifications(f.raw, async () => ({ messageId: 'message-1' }));
    rows = await f.db.userNotification.findMany({ include: { deliveries: true } });
    assert.equal(rows.length, 1); assert.ok(rows[0].readAt); assert.equal(rows[0].deliveries[0].status, 'SENT');
    assert.equal((await f.db.assistantReminder.findUnique({ where: { id: reminder.id } })).status, 'PENDING');
    await f.db.assistantReminder.update({ where: { id: reminder.id }, data: { dueTime: new Date(past.getTime() + 1000), qqDeliveredAt: null, qqDeliveryAttempts: 0 } });
    await store.syncNotifications(f.db, { userId: 'owner' });
    assert.equal(await f.db.userNotification.count(), 2);
    assert.equal((await f.db.userNotificationDelivery.findFirst({ where: { notificationId: rows[0].id } })).status, 'SENT');
    await f.db.assistantReminder.delete({ where: { id: reminder.id } });
    assert.equal(await f.db.userNotification.count(), 2, 'archived messages survive removal of their source');
  } finally { await f.close(); }
});

test('recorded external events persist before sending, retain failure information and deduplicate channels', async () => {
  const f = await fixture();
  try {
    const input = { userId: 'owner', sourceKey: 'automation:one', kind: 'AUTOMATION', title: '自动化完成', content: '完整结果', sourceHref: '/spaces/example' };
    await assert.rejects(store.sendRecordedNotification(f.raw, null, input, async () => { throw Error('must not send'); }), /配置/);
    assert.equal((await f.db.userNotificationDelivery.findFirst()).status, 'NOT_CONFIGURED');
    await assert.rejects(store.sendRecordedNotification(f.raw, { enabled: true }, input, async () => { throw Error('private-token'); }), /发送失败/);
    assert.equal((await f.db.userNotificationDelivery.findFirst()).status, 'FAILED');
    assert.doesNotMatch((await f.db.userNotificationDelivery.findFirst()).error, /private-token/);
    let sent = 0;
    const sender = async () => { sent++; return { messageId: 'one' }; };
    await store.sendRecordedNotification(f.raw, { enabled: true }, input, sender);
    await store.sendRecordedNotification(f.raw, { enabled: true }, input, sender);
    assert.equal(sent, 1);
    await store.recordNotification(f.raw, { ...input, delivery: { channel: 'EMAIL', status: 'SENT', sentAt: new Date() } });
    assert.equal(await f.db.userNotification.count(), 1);
    assert.equal(await f.db.userNotificationDelivery.count(), 2);
  } finally { await f.close(); }
});

test('notification API scopes pagination, unread counts and read operations to the authenticated user', async () => {
  const f = await fixture();
  try {
    const source = await readFile(new URL('app/api/notifications/route.ts', root), 'utf8');
    const exports = {};
    const imports = {
      'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
      '@/app/api/_lib/db': { default: f.db }, '@/lib/notifications/store.mjs': store,
      '@/app/api/_lib/auth': { requireAuth(request) { const id = request.headers.get('x-user'); if (!id) throw Error('Unauthorized'); return id; } },
    };
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, URL, Date, require(name) { if (!(name in imports)) throw Error(name); return imports[name]; } });
    for (let i = 0; i < 21; i++) await store.recordNotification(f.db, { userId: 'owner', sourceKey: `fixture:${i}`, kind: 'SYSTEM', title: `消息 ${i}`, content: '内容' });
    const foreign = await store.recordNotification(f.db, { userId: 'other', sourceKey: 'private', kind: 'SYSTEM', title: '其他用户', content: '私人内容' });
    const get = url => exports.GET(new Request(`http://localhost/notifications${url}`, { headers: { 'x-user': 'owner' } }));
    const first = await (await get('')).json();
    assert.equal(first.notifications.length, 20); assert.equal(first.total, 21); assert.equal(first.unread, 21);
    const second = await (await get('?page=2')).json(); assert.equal(second.notifications.length, 1);
    const patch = body => exports.PATCH(new Request('http://localhost/notifications', { method: 'PATCH', headers: { 'x-user': 'owner' }, body: JSON.stringify(body) }));
    assert.equal((await (await patch({ action: 'read', id: foreign })).json()).changed, 0);
    await patch({ action: 'read', id: first.notifications[0].id });
    assert.equal((await (await get('?filter=UNREAD')).json()).unread, 20);
    await patch({ action: 'read-all' });
    assert.equal((await (await get('?filter=UNREAD')).json()).total, 0);
    assert.equal((await f.db.userNotification.findUnique({ where: { id: foreign } })).readAt, null);
    assert.equal((await exports.GET(new Request('http://localhost/notifications'))).status, 401);
    assert.equal((await get('?page=0')).status, 400);
  } finally { await f.close(); }
});

test('completed follow-up reports appear without any QQ setup and share one inbox item with their later delivery record', async () => {
  const f = await fixture();
  try {
    const now = new Date(Date.now() - 1000);
    await f.db.space.create({ data: { id: 'space', userId: 'owner', name: '研究空间' } });
    await f.db.spaceFollowUp.create({ data: { id: 'check', spaceId: 'space', agentId: 'analyst', title: '研究报告复核', prompt: '核验来源', context: '上下文', sourceKey: 'check', runAt: now, nextAttemptAt: now, status: 'COMPLETED', completedAt: now } });
    await f.db.spaceFollowUpReport.create({ data: { taskId: 'check', summary: '核验完成', content: '完整研究复核结果' } });
    await store.syncNotifications(f.db, { userId: 'owner' });
    let notification = await f.db.userNotification.findFirst({ include: { deliveries: true } });
    assert.equal(notification.kind, 'FOLLOW_UP'); assert.equal(notification.deliveries.length, 0);
    assert.equal(notification.sourceHref, '/spaces/space');
    const reminder = await f.db.assistantReminder.create({ data: { userId: 'owner', content: 'QQ 跟进摘要', dueTime: now, idempotencyKey: 'crypto-follow-up:space:check', qqDeliveredAt: now } });
    await f.db.spaceFollowUp.update({ where: { id: 'check' }, data: { qqReminderId: reminder.id } });
    await store.syncNotifications(f.raw, { userId: 'owner' });
    assert.equal(await f.db.userNotification.count(), 1);
    notification = await f.db.userNotification.findFirst({ include: { deliveries: true } });
    assert.equal(notification.content, '完整研究复核结果');
    assert.equal(notification.deliveries[0].status, 'SENT');
  } finally { await f.close(); }
});

test('QQ backfills queued macro reminders through 72 hours, expires older events and preserves legacy trade alerts', async () => {
  const f = await fixture();
  try {
    const now = new Date('2026-11-29T14:45:00Z');
    const dueTime = new Date(now.getTime() - 60_000);
    await f.db.platformNotification.create({ data: { userId: 'owner', baseUrl: 'https://qq.test', tokenCiphertext: 'fixture', targetType: 'GROUP', targetId: '12345678' } });
    const notices = [
      [`crypto-sentinel:macro:${now.getTime() + 600_000}:event:next:T30M`, '即将公布'],
      ...[0, 72 * 3600_000, 72 * 3600_000 + 1].map(age => [
        `crypto-sentinel:macro:${now.getTime() - age}:event:pmi:T30M`,
        '🦅【加密合约作战室·紧急盘面告警】\n⏳【决战倒计时】美国制造业 PMI 仅剩 20 分钟！\n请做好准备',
      ]),
      ['crypto-sentinel:a:event:old:REVIEW_READY', '🦅【加密合约作战室·紧急盘面告警】\n✅【事件复盘就绪】旧事件'],
      ['crypto-sentinel:a:legacy-mixed', '🦅【加密合约作战室·盘面异动汇总 (2笔)】\n\n1. 🌊【事件早期观察】旧事件\n旧行情\n\n2. BTC 触及止损\n请核对仓位\n\n请前往空间查看详细建议与盘面。'],
    ];
    await f.db.assistantReminder.createMany({ data: notices.map(([idempotencyKey, content]) => ({ userId: 'owner', dueTime, content, idempotencyKey })) });
    const sent = [];
    await deliverPlatformNotifications(f.raw, async (_config, msg) => { sent.push(msg); return { messageId: 'fixture' }; }, () => now);
    await deliverPlatformNotifications(f.raw, async () => assert.fail('delivered or expired reminders must not be replayed'), () => now);
    assert.equal(sent.length, 4);
    const backfills = sent.filter(text => text.includes('补发'));
    assert.equal(backfills.length, 2);
    assert.ok(backfills.every(text => text.includes('美国制造业 PMI') && !text.includes('仅剩')));
    assert.ok(backfills.some(text => text.includes('2026/11/26 22:45')));
    assert.ok(sent.includes('即将公布'));
    assert.ok(sent.some(text => text.includes('BTC 触及止损') && !text.includes('旧事件')));
    assert.equal(await f.db.assistantReminder.count({ where: { status: 'CANCELLED' } }), 2);
  } finally { await f.close(); }
});
