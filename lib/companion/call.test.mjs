import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { parseHTML } from 'linkedom';

const require = createRequire(import.meta.url);
async function load(path, mocks = {}) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, window: globalThis.window, document: globalThis.document, Audio: globalThis.Audio,
    AbortController, DOMException, URL, Blob, Date, setTimeout, clearTimeout, setInterval, clearInterval, console,
    require: name => { if (name in mocks) return mocks[name]; if (name.startsWith('react')) return require(name); if (name === 'lucide-react') return new Proxy({}, { get: () => () => null }); throw new Error('Unexpected import: ' + name); },
  });
  return exports;
}
function dom() {
  const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  return { window, root: createRoot(document.getElementById('root')) };
}

test('recognition ignores late events, never loops after permission errors, and stops pending restarts', async t => {
  const { window } = dom();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engines = [], finals = [], errors = [];
  window.SpeechRecognition = class {
    constructor() { engines.push(this); }
    start() { this.starts = (this.starts || 0) + 1; this.onstart?.(); }
    abort() { this.aborted = true; this.onend?.(); }
  };
  const { VoiceRecognitionManager } = await load('./call-audio.ts');
  const manager = new VoiceRecognitionManager({ onFinalResult: text => finals.push(text), onError: error => errors.push(error.error) });
  manager.start(); manager.start();
  assert.equal(engines.length, 1, 'starting twice must not open two microphones');
  const stale = engines[0].onresult;
  engines[0].onerror({ error: 'not-allowed' });
  t.mock.timers.tick(1000);
  assert.deepEqual(errors, ['not-allowed']);
  assert.equal(engines.length, 1, 'permission failures require an explicit retry');
  stale({ resultIndex: 0, results: [Object.assign([{ transcript: '迟到的识别' }], { isFinal: true })] });
  assert.deepEqual(finals, []);
  manager.start(); engines[1].onend(); manager.stop(); t.mock.timers.tick(1000);
  assert.equal(engines.length, 2, 'stop must cancel an armed restart');
  manager.start();
  engines[2].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: '这句话完成了' }], { isFinal: true })] });
  assert.deepEqual(finals, ['这句话完成了']);
  assert.ok(engines[2].aborted);
  manager.destroy();
});

test('call speech starts at sentence boundaries before final output, advances captions on playback, and cancels prefetch', async () => {
  dom();
  const audios = [], requests = [], captions = [];
  globalThis.Audio = class {
    constructor() { audios.push(this); }
    async play() { this.onplaying?.(); }
    pause() {} removeAttribute() {} load() {}
  };
  let idle = 0;
  const { CallSpeechPlayer } = await load('./call-speech.ts', {
    '@/lib/client/api': { tts: { synthesizeBlob: async (text, _options, signal) => { requests.push({ text, signal }); return new Blob(['audio']); } } },
    './chat-audio': { primeChatAudio() {} }, '@/lib/tts/markdown-cleaner': { cleanMarkdownForTTS: text => text },
  });
  const player = new CallSpeechPlayer({ onPreparing() {}, onPlaying: text => captions.push(text), onIdle: () => idle++, onError: error => assert.fail(String(error)) });
  player.append('这是还没说完的');
  assert.equal(requests.length, 0);
  player.append('这是还没说完的第一句。后面还在生成');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(captions, ['这是还没说完的第一句。']);
  player.append('这是还没说完的第一句。后面还在生成，现在第二句完成了。');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2, 'prefetch only the next sentence while the current one plays');
  assert.equal(captions.length, 1, 'prefetch must not advance subtitles');
  audios[0].onended();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(captions.length, 2);
  player.append('这是还没说完的第一句。后面还在生成，现在第二句完成了。最后几个字', true);
  const idleBeforeStop = idle;
  player.stop();
  assert.ok(requests.every(request => request.signal.aborted));
  assert.equal(audios[0].onended, null);
  assert.equal(idle, idleBeforeStop, 'cancelled speech must not resume the microphone');
});

async function hookFixture(t, { supported = true, microphoneStarts = true } = {}) {
  const { root } = dom();
  globalThis.Audio = class { pause() {} removeAttribute() {} load() {} };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
  const microphones = [], players = [], sends = [];
  let cancelled = 0, call, props;
  class Recognition {
    static isSupported() { return supported; }
    constructor(options) { this.options = options; microphones.push(this); }
    start() { this.active = true; if (microphoneStarts) this.options.onStart?.(); }
    stop() { this.active = false; }
    destroy() { this.stop(); }
  }
  class Player {
    constructor(options) { this.options = options; this.chunks = []; players.push(this); }
    append(text, final) { this.chunks.push({ text, final }); this.options.onPreparing(); }
    stop() { this.stopped = true; }
  }
  const { useCompanionCall } = await load('../../components/companion/useCompanionCall.ts', {
    '@/lib/companion/call-audio': { VoiceRecognitionManager: Recognition, CallSoundManager: class { playRing() {} stopRing() {} playConnect() {} stopAll() {} playHangUp() {} } },
    '@/lib/companion/call-speech': { CallSpeechPlayer: Player },
    '@/lib/companion/chat-audio': { primeChatAudio() {} },
  });
  function Harness() { call = useCompanionCall(props); return null; }
  props = { characterId: 'nari', ready: true, isStreaming: false, streamingContent: '', reply: null, sfxEnabled: false,
    beforeStart() {}, onListening() {}, onSendMessage: async text => { sends.push(text); return true; }, onCancelReply: () => cancelled++ };
  const render = async changes => { props = { ...props, ...changes }; await act(async () => root.render(React.createElement(Harness))); };
  await render({});
  const tick = async ms => { await act(async () => t.mock.timers.tick(ms)); };
  const connect = async () => { await tick(1200); await tick(250); };
  return { root, microphones, players, sends, render, tick, connect, get call() { return call; }, get cancelled() { return cancelled; } };
}

test('call guards dialing and duplicate sends, streams speech once, cancels turns, and ignores old playback after redial', async t => {
  const f = await hookFixture(t);
  try {
    await act(async () => f.call.start());
    assert.equal(f.call.phase, 'dialing');
    await act(async () => f.microphones[0].options.onFinalResult('拨号中不发送'));
    assert.equal(f.sends.length, 0);
    assert.equal(f.microphones[0].active, false, 'permission probe must stop before connection');
    await f.connect();
    assert.equal(f.call.phase, 'connected');
    await act(async () => f.players[0].options.onIdle());
    assert.equal(f.call.activity, 'listening');
    await act(async () => {
      assert.equal(f.call.submit('第一句话'), true);
      assert.equal(f.call.submit('重复提交'), false);
    });
    assert.deepEqual(f.sends, ['第一句话']);
    await f.render({ isStreaming: true, streamingContent: '第一句回复。' });
    assert.ok(f.players.at(-1).chunks.some(chunk => chunk.text === '第一句回复。'));
    await f.render({ isStreaming: false, streamingContent: '', reply: { id: 'reply-1', content: '第一句回复。第二句回复。' } });
    assert.equal(f.players.at(-1).chunks.at(-1).final, true);
    const old = f.players.at(-1);
    await act(async () => f.call.hangUp());
    assert.equal(f.cancelled, 1);
    assert.equal(f.call.phase, 'idle');
    assert.ok(old.stopped);
    await act(async () => f.call.start());
    await f.connect();
    const subtitle = f.call.subtitle;
    await act(async () => { old.options.onPlaying('旧电话的迟到字幕'); old.options.onIdle(); });
    assert.equal(f.call.subtitle, subtitle);
    assert.equal(f.call.busy, true, 'old completion must not release the new call microphone');
    await act(async () => f.call.interrupt());
    assert.equal(f.cancelled, 2);
    assert.equal(f.call.busy, false);
  } finally { await act(async () => f.root.unmount()); }
});

test('unsupported microphones and permission timeouts offer text fallback without pretending to listen', async t => {
  const f = await hookFixture(t, { supported: false });
  try {
    await act(async () => f.call.start()); await f.connect();
    assert.equal(f.call.phase, 'connected');
    assert.match(f.call.error.message, /不支持/);
    assert.equal(f.call.activity, 'error');
    assert.equal(f.players.length, 0);
    await act(async () => f.call.useTextInstead());
    assert.equal(f.call.typing, true);
    assert.equal(f.call.muted, true);
    await act(async () => assert.equal(f.call.submit('用文字聊'), true));
    assert.deepEqual(f.sends, ['用文字聊']);
  } finally { await act(async () => f.root.unmount()); }
});

test('microphone setup timeout can be cancelled and remains visible as a recovery state', async t => {
  const f = await hookFixture(t, { microphoneStarts: false });
  try {
    await act(async () => f.call.start());
    await f.tick(12000); await f.tick(250);
    assert.equal(f.call.phase, 'connected');
    assert.match(f.call.error.message, /超时/);
    assert.equal(f.microphones[0].active, false);
    await act(async () => f.call.hangUp());
    await f.tick(20000);
    assert.equal(f.call.phase, 'idle');
  } finally { await act(async () => f.root.unmount()); }
});

test('call text input keeps blocked drafts and respects IME composition', async () => {
  const { root, window } = dom();
  const runtime = require('react/jsx-runtime');
  let inputProps, formProps, accepted = false;
  const { default: Overlay } = await load('../../components/companion/CallOverlay.tsx', {
    'react/jsx-runtime': { ...runtime, jsx: (type, props, key) => { if (type === 'input') inputProps = props; if (type === 'form') formProps = props; return runtime.jsx(type, props, key); }, jsxs: (type, props, key) => { if (type === 'form') formProps = props; return runtime.jsxs(type, props, key); } },
  });
  const base = { character: { id: 'nari', name: 'Sunny' }, phase: 'connected', duration: 0, isMuted: false,
    onToggleMute() {}, onHangUp() {}, onInterrupt() {}, isCollapsed: false, onToggleCollapse() {}, hearingText: '', userText: '', subtitleText: '',
    isReplying: true, isSpeaking: false, isPreparingAudio: false, activity: 'thinking', onRetry() {}, showInput: true, onTypingChange() {}, onUseText() {}, onManualSend: () => accepted };
  try {
    await act(async () => root.render(React.createElement(Overlay, base)));
    await act(async () => inputProps.onChange({ target: { value: '保留这句草稿' } }));
    assert.equal(document.querySelector('.companion-call-text-send').disabled, true);
    await act(async () => formProps.onSubmit({ preventDefault() {} }));
    assert.equal(inputProps.value, '保留这句草稿');
    await act(async () => root.render(React.createElement(Overlay, { ...base, isReplying: false })));
    inputProps.onCompositionStart();
    await act(async () => formProps.onSubmit({ preventDefault() {} }));
    assert.equal(inputProps.value, '保留这句草稿');
    inputProps.onCompositionEnd();
    await act(async () => formProps.onSubmit({ preventDefault() {} }));
    assert.equal(inputProps.value, '保留这句草稿', 'rejected submission must keep its draft');
    accepted = true;
    await act(async () => formProps.onSubmit({ preventDefault() {} }));
    assert.equal(inputProps.value, '');
  } finally { await act(async () => root.unmount()); }
});
