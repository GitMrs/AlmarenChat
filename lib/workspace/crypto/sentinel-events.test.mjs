import * as release from './event-release.ts';
import * as timeframe from './timeframe-analysis.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as temporal from './event-temporal.ts';

async function runObservation(snapshot, minutes = 20, eventOverrides = {}, plans = [], spaceId = 'isolated', extraEvents = []) {
  const clock = Date.parse('2026-10-23T14:00:00Z') + minutes * 60_000;
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const writes = [];
  const messages = [];
  const reminders = [];
  const memoryWrites = [];
  const memoryStore = new Proxy({}, { get: (_, method) => async () => { memoryWrites.push(method); return {}; } });
  const event = { id: 'isolated', title: 'CPI', category: 'macro',
    timestamp: '2026-10-23T14:00:00Z', impactCoins: ['ALL'], volatilityTier: 3, forecast: '2.0%', ...eventOverrides };
  const source = await readFile(new URL('./sentinel-service.ts', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports, console, Date: ClockDate, globalThis: {}, process: { env: {} },
    require(name) {
      if (name === '@/app/api/_lib/db') return { default: {
        space: { findUnique: async () => ({ id: spaceId, userId: 'owner', templateSnapshot: {sentinelState:{ambushPlans:plans}} }), update: async () => ({}) },
        spaceMessage: { upsert: async ({ create }) => { messages.push(create); return create; } },
        platformNotification: { findFirst: async () => ({ enabled: true, qqOpenId: 'fixture' }) },
        assistantReminder: { upsert: async ({ create }) => { reminders.push(create); return create; } },
        assistantMemoryItem: memoryStore, agentMemoryItem: memoryStore,
        assistantExperience: memoryStore, agentExperience: memoryStore,
      } };
      if (name === '../../space/follow-up-watch-service') return { checkFollowUpWatches: async () => ({}) };
      if (name === './okx-service') return { getCryptoMarketData: async () => snapshot };
      if (name === './event-release.ts') return release;
      if (name === './event-release-collector.ts') return { collectNextEventRelease: async () => ({ status: 'idle' }) };
      if (name === './event-market-collector.ts') return { collectNextEventMarketWindow: () => assert.fail('must not collect during room checks') };
      if (name === 'node:crypto') return { randomUUID: () => 'isolated-test' };
      if (name === '../../core/scheduler.mjs') return { createScheduler: () => assert.fail('must not start scheduler') };
      if (name === './timeframe-analysis.mjs') return timeframe;
      if (name === './trade-lifecycle') return { isPlanExpired: () => false };
      if (name === './event-temporal.ts') return temporal;
      if (name === './event-sync.ts') return {
        readCryptoEventsFromDisk: async () => [event, ...extraEvents.map(extra => ({ ...event, ...extra }))],
        persistEventImpact: async (...args) => { writes.push(args); return true; },
      };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  const result = await exports.checkSentinelForSpace(spaceId);
  return { result, writes, messages, reminders, memoryWrites };
}

const snapshot = {
  price: 100.8, priceDelta15mPercent: 0.8,
  realtimeFetchedAt: '2026-10-23T14:20:00Z',
  dataQuality: { ticker: true, candles15m: true },
  candles15m: [{ startTimeMs: Date.parse('2026-10-23T14:15:00Z'), open: 100 }],
};

test('market alerts stay in space messages and reminder delivery without creating personal memory', async () => {
  const { result, messages, reminders, memoryWrites } = await runObservation(snapshot, -20);
  assert.equal(result.alerts.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].spaceId, 'isolated');
  assert.equal(messages[0].speakerAgentId, 'crypto-ticker-sentinel');
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].userId, 'owner');
  assert.match(reminders[0].content, /盘面告警/);
  assert.deepEqual(memoryWrites, []);
});

test('only upcoming events in the countdown window produce notices even when old observations are complete', async () => {
  const complete = { status: 'complete', returnPct: 0.25 };
  for (const minutes of [-36, -35, -10, -9, 0, 20, 40, 1460]) {
    const { messages, reminders, writes } = await runObservation(null, minutes, {
      marketObservation: { stages: { '5m': complete, '1h': complete, '24h': complete } },
    });
    const expected = minutes === -35 || minutes === -10 ? 1 : 0;
    assert.equal(messages.length, expected);
    assert.equal(reminders.length, expected);
    assert.equal(writes.length, 0);
  }
});

test('upcoming events have separate messages and account-wide reminder keys across rooms', async () => {
  const extra = [{ id: 'jobs', title: 'Jobs report' }, { id: 'old', title: 'Old PMI', timestamp: '2026-09-01T12:00:00Z' }];
  const first = await runObservation(null, -20, {}, [], 'room-a', extra);
  const second = await runObservation(null, -18, {}, [], 'room-b', extra);
  assert.equal(first.messages.length, 2);
  assert.equal(first.reminders.length, 2);
  assert.ok(first.reminders.every(r => !/汇总|Old PMI/.test(r.content)));
  const keys = records => records.map(item => item.idempotencyKey);
  assert.equal(new Set(keys(first.reminders)).size, 2);
  assert.deepEqual(keys(first.reminders), keys(second.reminders));
  assert.notEqual(first.messages[0].sourceKey, second.messages[0].sourceKey);
});

test('market collection uses the existing scheduler and runs independently of empty rooms', async () => {
  const tasks = new Map();
  let schedulerCreations = 0;
  let starts = 0;
  let collections = 0;
  let watchChecks = 0;
  let releaseCollections = 0;
  const source = await readFile(new URL('./sentinel-service.ts', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports, console: { log() {}, warn() {} }, Date, globalThis: {}, process: { env: { NODE_ENV: 'production' } },
    require(name) {
      if (name === '@/app/api/_lib/db') return { default: { space: { findMany: async () => [] } } };
      if (name === '../../space/follow-up-watch-service') return { checkFollowUpWatches: async () => { watchChecks++; } };
      if (name === './okx-service') return { getCryptoMarketData: () => assert.fail('no room needs realtime quotes') };
      if (name === './event-release.ts') return release;
      if (name === './event-release-collector.ts') return { collectNextEventRelease: async () => { releaseCollections++; return { status: 'idle' }; } };
      if (name === './event-market-collector.ts') return { collectNextEventMarketWindow: async () => { collections++; } };
      if (name === 'node:crypto') return { randomUUID: () => 'test' };
      if (name === '../../core/scheduler.mjs') return { createScheduler: (options) => {
        schedulerCreations++;
        assert.equal(options.pollMs, 30_000);
        return { register: (name, handler) => tasks.set(name, handler), start: () => starts++ };
      } };
      if (name === './timeframe-analysis.mjs') return timeframe;
      if (name === './trade-lifecycle') return { isPlanExpired: () => false };
      if (name === './event-temporal.ts') return temporal;
      if (name === './event-sync.ts') return { readCryptoEventsFromDisk: async () => [] };
      throw new Error(name);
    },
  });
  exports.startCryptoSentinelScheduler();
  exports.startCryptoSentinelScheduler();
  assert.equal(schedulerCreations, 1);
  assert.equal(starts, 1);
  assert.equal(tasks.size, 5);
  await tasks.get('follow-up-watches')();
  assert.equal(watchChecks, 1, 'follow-up watches run even without accepted plans or positions');
  await tasks.get('check-spaces')();
  assert.equal(collections, 0);
  await tasks.get('collect-event-market')();
  assert.equal(collections, 1);
  await tasks.get('collect-event-releases')();
  assert.equal(releaseCollections, 1);
});

test('sentinel separates region touches from confirmed execution and respects close invalidation', async () => {
  const base=Date.parse('2026-10-23T14:00:00Z');
  const plan={id:'execution',symbol:'BTC',name:'条件计划',direction:'LONG',entryMin:99,entryMax:103,
    stopLoss:90,invalidationPrice:95,takeProfit1:110,createdAt:new Date(base-3600000).toISOString(),
    executionCondition:{period:'15m',kind:'CLOSE_BREAKOUT',level:100,afterMs:base-900000}};
  const snap={...snapshot,price:102,candles15m:[
    {startTimeMs:base-900000,close:99,isClosed:true},
    {startTimeMs:base,close:101,isClosed:true}]};
  const confirmed=await runObservation(snap,20,{},[plan]);
  assert.ok(confirmed.result.alerts.some(a=>a.title.includes('执行收线条件满足')));
  const unclosed=await runObservation({...snap,candles15m:[snap.candles15m[0],{...snap.candles15m[1],isClosed:false}]},20,{},[plan]);
  assert.ok(!unclosed.result.alerts.some(a=>a.title.includes('执行收线条件满足')));
  const legacy=await runObservation(snap,20,{},[{...plan,executionCondition:undefined}]);
  assert.ok(legacy.result.alerts.some(a=>a.content.includes('未设置执行条件')));
  const closeOnly=await runObservation({...snap,price:94,candles1h:[]},20,{},[{...plan,invalidationMode:'CLOSE_1H'}]);
  assert.ok(!closeOnly.result.alerts.some(a=>a.type==='INVALIDATION'));
  const invalid=await runObservation({...snap,price:94,candles1h:[{startTimeMs:base-3600000,close:94,isClosed:true}]},20,{},[{...plan,invalidationMode:'CLOSE_1H'}]);
  assert.ok(invalid.result.alerts.some(a=>a.type==='INVALIDATION'));
});
