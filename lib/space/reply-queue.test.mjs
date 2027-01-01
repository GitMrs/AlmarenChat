import assert from 'node:assert/strict';
import test from 'node:test';
import { continuingSpaceMember, replyQueueProgress, spaceReplyKind } from './reply-queue.mjs';

const chart = { id: 'crypto-chart-master' };
const sentinel = { id: 'crypto-ticker-sentinel' };
const risk = { id: 'risk' };
const host = { id: 'space-coordinator' };
const members = [chart, sentinel, risk];
const user = { role: 'user', content: '现在如何了' };
const reply = (agent, extra) => ({ role: 'assistant', speakerAgentId: agent.id, ...extra });
const alert = reply(sentinel, { sourceKey: 'crypto-sentinel:space:macro' });

function expectSpeaker(history, expected) {
  const original = structuredClone(history);
  assert.equal(continuingSpaceMember(history, members, host.id), expected);
  const sent = history.map(message => ({
    role: message.role, speakerAgentId: message.speakerAgentId,
    content: message.content, replyKind: spaceReplyKind(message),
  }));
  assert.equal(continuingSpaceMember(JSON.parse(JSON.stringify(sent)), members, host.id), expected);
  assert.deepEqual(history, original);
}

test('a sentinel alert between a chart reply and an overnight question does not take the turn', () => {
  expectSpeaker([
    { ...user, content: '@凌风 btc 行情如何呢' },
    reply(chart, { createdAt: '2026-12-30T17:53:00+08:00' }),
    { ...alert, createdAt: '2026-12-31T02:25:00+08:00' },
    { ...user, createdAt: '2026-12-31T17:02:00+08:00' },
  ], chart);
  expectSpeaker([user, reply(chart), alert, user, reply(chart), alert, user], chart);
});

test('a direct reply by the sentinel counts, an older bulletin does not', () => {
  expectSpeaker([user, reply(sentinel), alert, user], sentinel);
  expectSpeaker([user, reply(chart), reply(sentinel, { content: '🦅 **【鹰眼·离线后台哨兵速报】**' }), user], chart);
});

test('background reviews, automation and status updates do not interrupt a conversation', () => {
  for (const sourceKey of ['space-follow-up:1', 'space-follow-up-review:1:risk', 'automation-trigger:1',
    'automation-direct:1', 'automation-error:1', 'automation-notification-error:1', 'connector-action:1:done', 'action-decision:1']) {
    expectSpeaker([user, reply(chart), reply(risk, { sourceKey }), user], chart);
  }
  for (const type of ['run_result', 'idle_talk']) {
    expectSpeaker([user, reply(chart), reply(host, { attachments: [{ type }] }), { role: 'system' }, user], chart);
  }
});

test('normal coordinator, removed member and multi-speaker turns still fall back to the coordinator', () => {
  expectSpeaker([alert, user], null);
  expectSpeaker([user, reply(chart), user, reply(host), alert, user], null);
  expectSpeaker([user, reply({ id: 'removed' }), alert, user], null);
  expectSpeaker([user, reply(chart), alert, reply(risk), alert, user], null);
  expectSpeaker([user, reply(chart), alert, user, reply(risk), user], risk);
});

test('a peer awaiting clarification keeps the turn even after background messages', () => {
  const question = reply(risk, { attachments: [{ type: 'relay_handoff', awaitingUser: true }] });
  expectSpeaker([user, reply(chart), question, alert, user], risk);
});

test('a single reply followed by two handoffs keeps the first speaker and counts a returning speaker once', () => {
  const requests = [{ target: { id: 'chart' } }];
  requests.push({ target: { id: 'risk' } });
  assert.deepEqual(replyQueueProgress(requests, 1, 'host'), {
    agentIds: ['chart', 'risk'], index: 1, memberCount: 2,
  });
  requests.push({ target: { id: 'chart' } });
  assert.deepEqual(replyQueueProgress(requests, 2, 'host'), {
    agentIds: ['chart', 'risk', 'chart'], index: 2, memberCount: 2,
  });
});

test('the actual speaker replaces the initial default when the server routes the message', () => {
  const requests = [{ target: null, speakerAgentId: 'chart' }, { target: { id: 'risk' } }];
  assert.deepEqual(replyQueueProgress(requests, 0, 'host'), {
    agentIds: ['chart', 'risk'], index: 0, memberCount: 2,
  });
});

test('the coordinator opening and closing a discussion counts once', () => {
  const requests = [null, { id: 'chart' }, { id: 'risk' }, { id: 'host' }].map(target => ({ target }));
  assert.deepEqual(replyQueueProgress(requests, 3, 'host'), {
    agentIds: ['host', 'chart', 'risk', 'host'], index: 3, memberCount: 3,
  });
});
