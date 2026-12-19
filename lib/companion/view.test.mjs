import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { parseHTML } from 'linkedom';
import { companionCharacters } from './catalog.ts';
import { getCompanionReplyReaction } from './reply.ts';
import { primeChatAudio } from './chat-audio.ts';
import * as protocol from './reply-protocol.mjs';
import * as reasoning from '../chat/reasoning.mjs';
import * as agentPrompt from '../chat/agent-prompt.mjs';
import * as continuity from '../chat/conversation-continuity.mjs';
import * as currentTime from '../agents/memory/current-time-context.mjs';
import * as contextDispatcher from '../memory/context-dispatcher.mjs';
import * as knowledgeContext from '../knowledge/context.ts';
import * as worldPolicy from '../world/agent-policy.ts';
import { nariBehavior } from './behaviors/nari.ts';
import * as touchFeedback from './touch-feedback.mjs';

const require = createRequire(import.meta.url);

function createDOM() {
  const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
  window.innerHeight = 900;
  window.location = { search: '' };
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollTo = () => {};
  Object.assign(globalThis, {
    window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: callback => { callback(); return 0; },
  });
  return { root: createRoot(document.getElementById('root')), window };
}

async function loadComponent(relativePath, mocks) {
  if (relativePath.endsWith('CompanionPreview.tsx') && !mocks['./useCompanionCall']) {
    mocks = { ...mocks, './useCompanionCall': await loadComponent('../../components/companion/useCompanionCall.ts', mocks) };
  }
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports, console, process, window, document, performance: { now: () => Date.now() }, URL, URLSearchParams, Blob, Date, Audio: globalThis.Audio,
    fetch: async () => ({ json: async () => ({ topics: [] }) }),
    localStorage: { getItem: (key) => key === 'token' ? 'mock-token' : null, setItem() {} },
    AbortController, TextDecoder, TextEncoder, setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    require(name) {
      if (name === '@/lib/companion/voice' && mocks[name]) {
        return { ...mocks[name], getTouchVoiceLine: mocks[name].getTouchVoiceLine || ((id, _region, previous) => mocks[name].getRandomTapLine(id, previous)) };
      }
      if (name in mocks) return mocks[name];
      if (name === 'react' || name === 'react/jsx-runtime') return require(name);
      if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
      if (name === '@/lib/chat/reasoning.mjs') return reasoning;
      if (name === '@/lib/chat/agent-prompt.mjs') return agentPrompt;
      if (name === '@/lib/chat/conversation-continuity.mjs') return continuity;
      if (name === '@/lib/agents/memory/current-time-context.mjs') return currentTime;
      if (name === '@/lib/memory/context-dispatcher.mjs') return contextDispatcher;
      if (name === '@/lib/knowledge/context') return knowledgeContext;
      if (name === '@/lib/world/agent-policy') return worldPolicy;
      if (name === '@/lib/companion/touch-feedback.mjs') return touchFeedback;
      if (name === './CallOverlay' || name.startsWith('@/components/')) return { default: () => null, MessageItem: () => null, CallOverlay: () => null };
      if (name === '@/lib/companion/call-audio') return {
        CallSoundManager: class { playRing(){} stopRing(){} playConnect(){} playHangUp(){} stopAll(){} },
        VoiceRecognitionManager: class { static isSupported(){return false;} start(){} stop(){} destroy(){} },
      };
      if (name === '@/lib/companion/chat-audio') return { primeChatAudio };
      if (name === '@/lib/companion/call-speech') return { CallSpeechPlayer: class {} };
      if (name === '@/lib/companion/stream-audio') return {
        playChunkedMp3: async () => () => {},
      };
      throw new Error('Unexpected import: ' + name);
    },
  });
  return exports.default || exports;
}

test('companion only plays fresh replies, stops on mute/new requests, and retries blocked audio', async () => {
  const { root, window } = createDOM();
  const audios = [];
  let plays = 0;
  let blockAudio = false;
  globalThis.Audio = class {
    constructor() { audios.push(this); this.duration = 2; }
    load() {}
    removeAttribute() { this.src = ''; }
    pause() { this.onpause?.(); }
    async play() {
      if (this.src?.startsWith('data:')) return;
      if (blockAudio) throw new Error('Autoplay blocked');
      plays++;
      this.onplaying?.();
    }
  };
  const synthesis = [];
  let pending;
  let synthesisFails = false;
  const inputs = new Map();
  let sceneHandlers;
  const sent = [];
  const jsxRuntime = require('react/jsx-runtime');
  let stageSettings;
  const stage = { speak() {}, stopSpeaking() {}, restart() {} };
  const Stage = React.forwardRef((props, ref) => {
    stageSettings = props;
    React.useImperativeHandle(ref, () => stage, []);
    React.useEffect(() => { props.onReady(); }, []);
    return React.createElement('canvas', { className: 'companion-canvas' });
  });
  const behavior = {
    initialMotion: 'Idle', listeningMotion: 'Idle', idlePool: ['Idle'], quickPrompts: [], tapSymbols: ['✨'],
    getStartupReaction: () => ({}),
  };
  const Component = await loadComponent('../../components/companion/CompanionPreview.tsx', {
    'react/jsx-runtime': { ...jsxRuntime, jsx: (type, props, key) => {
      if (['input', 'textarea'].includes(type) && props.className?.includes('composer-input')) inputs.set(props.className, props);
      if (type === 'section' && props.className?.startsWith('companion-scene ')) sceneHandlers = props;
      return jsxRuntime.jsx(type, props, key);
    }, jsxs: (type, props, key) => {
      if (type === 'section' && props.className?.startsWith('companion-scene ')) sceneHandlers = props;
      return jsxRuntime.jsxs(type, props, key);
    } },
    'next/link': { default: ({ children }) => React.createElement('span', null, children) },
    'next/navigation': { useRouter: () => ({}) },
    './CompanionStage': { default: Stage },
    '@/lib/companion/catalog': { companionCharacters },
    '@/lib/companion/behaviors': { getCompanionBehavior: () => behavior },
    '@/lib/companion/reply': { getCompanionReplyReaction },
    '@/lib/companion/chat-audio': { primeChatAudio },
    '@/lib/companion/voice': { getRandomTapLine: () => ({}), getRapidTapLine: () => ({}) },
    '@/lib/tts/markdown-cleaner': { cleanMarkdownForTTS: text => text },
    '@/app/companion/companion.css': {},
    '@/lib/client/api': { tts: { synthesizeBlob: async (text, options, signal) => {
      synthesis.push({ text, options, signal });
      if (synthesisFails) throw new Error('TTS unavailable');
      return pending ? pending : new Blob(['audio']);
    } } },
  });
  let props = { characterId: 'mao', voice: 'snapshot-voice', draftValue: '中文选词', onSendMessage: async text => { sent.push(text); }, externalMessages: [{ id: 'old', role: 'assistant', content: '历史' }], reply: { id: 'old', content: '历史', emotion: 'calm' } };
  const render = async changes => { props = { ...props, ...changes }; await act(async () => root.render(React.createElement(Component, props))); };
  try {
    let memoryOpens = 0;
    await render({ onOpenContext: () => { memoryOpens++; } });
    assert.equal(synthesis.length, 0, 'opening history must not speak');
    assert.equal(stageSettings.presenceSignals.mood, '', 'history must not set a fresh mood');
    const scene = document.querySelector('.companion-scene');
    const canvas = scene.querySelector('canvas');
    scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });
    let capturedPointer;
    canvas.setPointerCapture = id => { capturedPointer = id; };
    canvas.hasPointerCapture = id => capturedPointer === id;
    canvas.releasePointerCapture = () => { capturedPointer = undefined; };
    scene.setPointerCapture = () => assert.fail('capturing the whole scene would retarget model clicks to the UI container');
    const pointer = (changes = {}) => ({ target: canvas, currentTarget: scene, pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 100, clientY: 100, ...changes });
    const composer = scene.querySelector('.companion-composer');
    assert.equal(scene.querySelector('.companion-dock-actions'), null);
    assert.equal(composer.querySelector('[aria-label="麦克风语音输入"]').type, 'button');
    assert.equal(composer.querySelector('[aria-label="和伴侣语音通话"]').type, 'button');
    const toggle = composer.querySelector('[aria-controls="companion-quick-reactions"]');
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    await act(async () => scene.querySelector('.companion-floating-hud--right [aria-label="查看上下文与记忆"]').click());
    assert.equal(memoryOpens, 1);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(sent.length, 0);
    const settingsButton = document.querySelector('[aria-label="伴侣偏好设置"]');
    assert.ok(settingsButton, 'settings button should be available for camera controls');
    await act(async () => { settingsButton.dispatchEvent(new window.Event('click', { bubbles: true })); });
    for (const [label, mode] of [['大特写', 'closeup'], ['半身', 'half'], ['全身', 'full']]) {
      const button = [...document.querySelectorAll('.companion-framing-switch--settings button')].find(item => item.textContent === label);
      await act(async () => {
        sceneHandlers.onPointerDown(pointer({ target: button }));
        sceneHandlers.onPointerMove(pointer({ clientX: 150 }));
        button.dispatchEvent(new window.Event('click', { bubbles: true }));
      });
      assert.equal(stageSettings.framingMode, mode, 'camera controls must still change framing');
      assert.equal(document.querySelectorAll('.companion-tap-particle').length, 0, 'camera controls must not trigger model feedback');
    }
    for (const selector of ['.companion-stage-badge', '.companion-stage-badge-text strong', '.companion-hud-capsules', '.companion-bubble']) {
      const target = scene.querySelector(selector);
      assert.ok(target);
      await act(async () => {
        sceneHandlers.onPointerDown(pointer({ target }));
        sceneHandlers.onPointerMove(pointer({ clientX: 150 }));
        target.dispatchEvent(new window.Event('click', { bubbles: true }));
      });
      assert.equal(document.querySelectorAll('.companion-tap-particle').length, 0, 'labels, toolbar gaps and chat content must not interact with the model');
    }
    assert.equal(capturedPointer, undefined, 'functional UI must not capture the model gesture');
    assert.equal(synthesis.length, 0);
    assert.equal(inputs.size, 2, 'desktop and mobile composers must both be protected');
    for (const input of inputs.values()) {
      input.onCompositionStart();
      let prevented = false;
      input.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault: () => { prevented = true; } });
      assert.equal(prevented, true, 'candidate Enter must not submit the form');
      await act(async () => document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
      assert.equal(sent.length, 0, 'submitting while composing must not send');
      input.onCompositionEnd();
      for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
        prevented = false;
        input.onKeyDown({ key: 'Enter', nativeEvent, preventDefault: () => { prevented = true; } });
        assert.equal(prevented, true);
      }
      prevented = false;
      await act(async () => input.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault: () => { prevented = true; } }));
      assert.equal(prevented, true, 'confirmed Enter sends once without a second native form submission');
      assert.equal(sent.pop(), '中文选词');
    }
    await render({ reply: { id: 'new', content: '新回复', emotion: 'happy' } });
    assert.equal(stageSettings.presenceSignals.mood, 'happy');
    const moodUntil = stageSettings.presenceSignals.moodUntil;
    assert.equal(synthesis.length, 1);
    assert.equal(synthesis[0].options.voice, 'snapshot-voice');
    assert.equal(plays, 1);
    const trails = () => document.querySelectorAll('.companion-drag-particle').length;
    const speakingAudio = audios.find(audio => audio.src?.startsWith('blob:'));
    const speakingUrl = speakingAudio.src;
    await act(async () => {
      sceneHandlers.onPointerDown(pointer());
      sceneHandlers.onPointerUp(pointer({ type: 'pointerup' }));
      sceneHandlers.onClick(pointer());
    });
    assert.equal(document.querySelectorAll('.companion-tap-particle').length, 1, 'click feedback must remain available');
    await act(async () => {
      sceneHandlers.onPointerDown(pointer({ button: 2 }));
      sceneHandlers.onPointerMove(pointer({ clientX: 150 }));
      sceneHandlers.onPointerDown(pointer({ target: scene.querySelector('button') }));
      sceneHandlers.onPointerMove(pointer({ clientX: 150 }));
    });
    assert.equal(trails(), 0, 'right clicks and controls must not start a trail');
    await act(async () => {
      sceneHandlers.onPointerDown(pointer());
      sceneHandlers.onPointerMove(pointer({ pointerId: 2, clientX: 150 }));
    });
    assert.equal(trails(), 0, 'a second pointer must not control the active gesture');
    await act(async () => sceneHandlers.onPointerMove(pointer({ clientX: 150 })));
    assert.ok(trails() > 0, 'dragging must produce visible feedback');
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 360));
      sceneHandlers.onPointerMove(pointer({ clientX: 210 }));
      sceneHandlers.onPointerUp(pointer({ type: 'pointerup', clientX: 210 }));
    });
    assert.equal(speakingAudio.src, speakingUrl, 'drag feedback must not interrupt reply audio');
    const releasedCount = trails();
    await act(async () => sceneHandlers.onPointerMove(pointer({ clientX: 250 })));
    assert.equal(trails(), releasedCount, 'releasing must stop emitting particles');
    for (const eventName of ['onPointerCancel', 'onLostPointerCapture', 'blur']) {
      await act(async () => {
        sceneHandlers.onPointerDown(pointer());
        sceneHandlers.onPointerMove(pointer({ clientX: 150 }));
        if (eventName === 'blur') window.dispatchEvent(new window.Event('blur'));
        else sceneHandlers[eventName](pointer({ type: eventName === 'onPointerCancel' ? 'pointercancel' : 'lostpointercapture' }));
      });
      const cancelledCount = trails();
      await act(async () => sceneHandlers.onPointerMove(pointer({ clientX: 250 })));
      assert.equal(trails(), cancelledCount, 'cancelled gestures must stop emitting particles');
    }
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 720)); });
    assert.equal(document.querySelectorAll('.companion-tap-particle').length, 0, 'finished particles must be removed');
    assert.equal(plays, 1, 'dragging must not start any additional speech');
    await render({ reply: { ...props.reply } });
    assert.equal(synthesis.length, 1, 'rerender must not repeat synthesis');
    assert.equal(stageSettings.presenceSignals.moodUntil, moodUntil, 'rerender cannot prolong mood');
    await render({ isStreaming: true, reply: null });
    assert.ok(audios.every(audio => !audio.src));
    for (const input of inputs.values()) {
      assert.ok(!input.disabled, 'reply generation must leave draft editing available');
      await act(async () => input.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} }));
    }
    assert.equal(sent.length, 0, 'editing during generation must not send a second request');
    inputs.get('companion-composer-input').onKeyDown({ key: 'Enter', shiftKey: true, nativeEvent: {}, preventDefault: () => assert.fail('Shift+Enter must insert a newline') });
    const streams = [...document.querySelectorAll('.companion-chat-stream, .companion-desktop-chat-stream')];
    for (const stream of streams) {
      Object.defineProperties(stream, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 200, configurable: true } });
      stream.scrollTop = 0;
      await act(async () => stream.dispatchEvent(new window.Event('scroll')));
    }
    await render({ streamingContent: '新增回复' });
    assert.ok(streams.every(stream => stream.scrollTop === 0), 'new tokens must preserve reading positions away from the bottom');
    for (const stream of streams) {
      stream.scrollTop = 800;
      await act(async () => stream.dispatchEvent(new window.Event('scroll')));
    }
    await render({ streamingContent: '新增回复，继续更新' });
    assert.ok(streams.every(stream => stream.scrollTop === 1000), 'returning to the bottom must resume following the reply');

    let resolveAudio;
    pending = new Promise(resolve => { resolveAudio = resolve; });
    await render({ isStreaming: false, streamingContent: '', reply: { id: 'pending', content: '等待语音', emotion: 'shy' } });
    assert.ok(document.body.textContent.includes('正在准备语音'));
    const mobileNotice = document.querySelector('.companion-mobile-voice-notice');
    assert.ok(mobileNotice.closest('.companion-chat-layer'), 'mobile speech status belongs below the conversation');
    assert.equal(mobileNotice.querySelector('[role="status"]').textContent, '准备语音…');
    assert.equal(mobileNotice.querySelector('button').textContent, '取消');
    assert.equal(document.querySelector('.companion-floating-hud--right').textContent.includes('语音'), false, 'speech notices must not crowd the mobile toolbar');
    await act(async () => document.querySelector('button[aria-label="伴侣对话语音已开启，点击静音"]').dispatchEvent(new window.Event('click', { bubbles: true })));
    assert.equal(synthesis.at(-1).signal.aborted, true);
    assert.equal(document.body.textContent.includes('正在准备语音'), false);
    assert.equal(document.querySelector('.companion-mobile-voice-notice'), null);
    await act(async () => resolveAudio(new Blob(['late audio'])));
    assert.equal(plays, 1, 'late synthesis must not play after mute');

    await act(async () => document.querySelector('button[aria-label="伴侣对话语音已静音，点击开启"]').dispatchEvent(new window.Event('click', { bubbles: true })));
    pending = null;
    blockAudio = true;
    await render({ reply: { id: 'blocked', content: '重试语音', emotion: 'calm' } });
    const retry = document.querySelector('.companion-mobile-voice-notice button');
    assert.ok(retry);
    assert.equal(retry.textContent, '播放');
    const clip = audios.find(audio => audio.src?.startsWith('blob:'));
    assert.ok(clip, 'blocked playback must retain the prepared clip');
    const clipUrl = clip.src;
    const synthesisCount = synthesis.length;
    blockAudio = false;
    await act(async () => {
      retry.dispatchEvent(new window.Event('click', { bubbles: true }));
      assert.equal(plays, 2, 'retry must call play synchronously inside the click gesture');
    });
    assert.equal(plays, 2);
    assert.equal(synthesis.length, synthesisCount, 'retry must not request TTS again');
    assert.equal(clip.src, clipUrl, 'retry must use the same audio element and Blob URL');
    assert.equal(document.body.textContent.includes('点此重试'), false);
    assert.equal(document.querySelector('.companion-mobile-voice-notice'), null);
    await act(async () => clip.onended());
    assert.equal(clip.src, '', 'completed playback must release the clip');

    pending = new Promise(resolve => { resolveAudio = resolve; });
    await render({ reply: { id: 'cancel', content: '取消合成', emotion: 'calm' } });
    const cancel = document.querySelector('.companion-mobile-voice-notice button');
    assert.ok(cancel);
    await act(async () => cancel.dispatchEvent(new window.Event('click', { bubbles: true })));
    assert.equal(synthesis.at(-1).signal.aborted, true);
    await act(async () => resolveAudio(new Blob(['cancelled audio'])));
    assert.equal(plays, 2, 'cancelled synthesis must never start playback');
    assert.equal(document.body.textContent.includes('正在准备语音'), false);

    pending = null;
    synthesisFails = true;
    await render({ reply: { id: 'failure', content: '生成失败', emotion: 'calm' } });
    const regenerate = document.querySelector('.companion-mobile-voice-notice button');
    assert.ok(regenerate);
    assert.equal(regenerate.textContent, '重试');
    synthesisFails = false;
    await act(async () => regenerate.dispatchEvent(new window.Event('click', { bubbles: true })));
    assert.equal(synthesis.at(-1).text, '生成失败');
    assert.equal(plays, 3, 'a synthesis failure must be recoverable by regenerating');

    pending = new Promise(resolve => { resolveAudio = resolve; });
    await render({ reply: { id: 'leaving', content: '退出前合成', emotion: 'calm' } });
    await act(async () => root.unmount());
    assert.equal(synthesis.at(-1).signal.aborted, true);
    await act(async () => resolveAudio(new Blob(['unmounted audio'])));
    assert.equal(plays, 3, 'leaving must suppress late synthesis');
  } finally {
    await act(async () => root.unmount());
  }
  assert.ok(audios.every(audio => !audio.src), 'leaving companion must release audio');
});

test('legacy tap bursts stay serialized, consume combos once, and advance subtitles after audio failures', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.timers.tick(2000);
  const { root } = createDOM();
  let mode;
  let activeAudio;
  let plays = 0;
  let speeches = 0;
  globalThis.Audio = class {
    constructor(src) { this.src = src; }
    load() {}
    removeAttribute() { this.src = ''; }
    pause() { this.onpause?.(); }
    play() {
      activeAudio = this;
      plays++;
      if (mode === 'throw') throw new Error('Playback failed synchronously');
      if (mode === 'reject') return Promise.reject(new Error('Audio file missing'));
      if (mode === 'error') { this.onerror?.(); return Promise.reject(new Error('Decode failed')); }
      if (mode === 'loading') return new Promise(() => {});
      this.onplaying?.();
      return Promise.resolve();
    }
  };
  let selections = 0;
  const pickLine = (_characterId, previousText) => {
    selections++;
    const index = previousText === '第一句' ? 2 : 1;
    return { id: `tap-${index}`, text: index === 1 ? '第一句' : '第二句', seconds: 1, audioUrl: mode === 'silent' ? undefined : `/tap-${index}.mp3` };
  };
  const Stage = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ speak() { speeches++; }, stopSpeaking() {}, restart() {} }), []);
    React.useEffect(() => { props.onReady(); }, []);
    return React.createElement('canvas', { className: 'companion-canvas' });
  });
  const Component = await loadComponent('../../components/companion/CompanionPreview.tsx', {
    'next/link': { default: ({ children }) => React.createElement('span', null, children) },
    'next/navigation': { useRouter: () => ({}) },
    './CompanionStage': { default: Stage },
    '@/lib/companion/catalog': { companionCharacters },
    '@/lib/companion/behaviors': { getCompanionBehavior: () => ({ initialMotion: 'Idle', listeningMotion: 'Idle', idlePool: ['Idle'], quickPrompts: [], tapSymbols: ['✨'], getRandomTapReaction: () => ({}), getRapidTapReaction: () => ({}), getSurrenderReaction: () => ({ line: { id: 'surrender', text: '求饶台词', seconds: 1 } }) }) },
    '@/lib/companion/reply': { getCompanionReplyReaction },
    '@/lib/companion/chat-audio': { primeChatAudio },
    '@/lib/companion/voice': { getRandomTapLine: pickLine, getRapidTapLine: pickLine },
    '@/lib/tts/markdown-cleaner': { cleanMarkdownForTTS: text => text },
    '@/app/companion/companion.css': {},
    '@/lib/client/api': {},
  });
  try {
    for (const [scenario, extraClicks] of ['reject', 'error', 'throw', 'loading', 'success', 'silent'].flatMap(mode => [[mode, 2], [mode, 20]])) {
      mode = scenario;
      await act(async () => root.render(React.createElement(Component, { key: `${mode}-${extraClicks}`, characterId: 'mao', externalMessages: [{ id: 'history', role: 'assistant', content: '历史' }] })));
      const canvas = document.querySelector('canvas');
      const scene = document.querySelector('.companion-scene');
      scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });
      const before = selections;
      await act(async () => canvas.click());
      if (mode === 'loading') {
        assert.equal(document.querySelector('.companion-tap-bubble-text'), null);
        const playsWhileLoading = plays;
        await act(async () => { for (let i = 0; i < extraClicks; i++) canvas.click(); });
        assert.equal(plays, playsWhileLoading, 'clicks while loading must not start another audio');
        await act(async () => t.mock.timers.tick(10000));
        mode = 'reject';
      }
      const first = document.querySelector('.companion-tap-bubble-text').textContent;
      assert.equal(first, '第一句');
      assert.ok(selections > before, `${mode}: consuming the prepared line must select the next one (${before} -> ${selections}, audio: ${activeAudio?.src})`);
      const playsBeforeBurst = plays;
      const speechesBeforeBurst = speeches;
      const burstClicks = extraClicks + (scenario === 'loading' ? 1 : 0);
      await act(async () => { for (let i = 0; i < burstClicks; i++) canvas.click(); });
      assert.equal(plays, playsBeforeBurst, `${mode}: clicks during playback must not start another audio`);
      assert.equal(speeches, speechesBeforeBurst, `${mode}: clicks during fallback must not restart the mouth animation`);
      assert.equal(document.querySelector('.companion-tap-bubble-text').textContent, first);
      if (mode === 'success') await act(async () => activeAudio.onended());
      else await act(async () => t.mock.timers.tick(1000));
      assert.ok(document.querySelector('.companion-tap-bubble-text'), `${scenario}/${extraClicks}: expected a followup subtitle`);
      const followup = document.querySelector('.companion-tap-bubble-text').textContent;
      assert.notEqual(followup, first, `${mode}: a burst must produce one rapid or surrender reaction`);
      if (extraClicks >= 5) assert.equal(followup, '求饶台词');
      const playsAfterFollowup = plays;
      const speechesAfterFollowup = speeches;
      if (mode === 'success' && extraClicks < 5) await act(async () => activeAudio.onended());
      else await act(async () => t.mock.timers.tick(1000));
      await act(async () => t.mock.timers.tick(2000));
      await act(async () => t.mock.timers.tick(10000));
      assert.equal(plays, playsAfterFollowup, `${mode}: a consumed combo must not trigger another audio`);
      assert.equal(speeches, speechesAfterFollowup, `${mode}: a consumed combo must not repeat its fallback`);
      assert.equal(document.querySelector('.companion-tap-bubble-text'), null);
      await act(async () => canvas.click());
      assert.notEqual(document.querySelector('.companion-tap-bubble-text').textContent, followup, `${mode}: next click must change subtitles`);
    }
  } finally {
    await act(async () => root.unmount());
  }
});

test('skin equip survives old replies, cancels stale selections and keeps burst audio on the current skin', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.timers.tick(2000);
  const { root } = createDOM();
  const plays = [];
  let audio, settings;
  globalThis.Audio = class {
    constructor(src) { this.src = src; }
    load() {}
    removeAttribute() { this.src = ''; }
    pause() { this.onpause?.(); }
    play() { audio = this; plays.push(this.src); this.onplaying?.(); return Promise.resolve(); }
  };
  const Stage = React.forwardRef((props, ref) => {
    settings = props;
    React.useImperativeHandle(ref, () => ({ speak() {}, stopSpeaking() {}, restart() {} }), []);
    React.useEffect(() => { props.onReady(); }, []);
    return React.createElement('canvas', { className: 'companion-canvas' });
  });
  const Component = await loadComponent('../../components/companion/CompanionPreview.tsx', {
    'next/link': { default: ({ children }) => React.createElement('span', null, children) },
    'next/navigation': { useRouter: () => ({}) },
    './CompanionStage': { default: Stage },
    '@/lib/companion/catalog': { companionCharacters },
    '@/lib/companion/behaviors': { getCompanionBehavior: () => nariBehavior },
    '@/lib/companion/reply': { getCompanionReplyReaction },
    '@/lib/companion/chat-audio': { primeChatAudio },
    '@/lib/companion/voice': {
      getRandomTapLine: () => ({ id: 'base-tap', text: '基础点击' }),
      getRapidTapLine: () => ({ id: 'base-rapid', text: '基础连击' }),
    },
    '@/lib/tts/markdown-cleaner': { cleanMarkdownForTTS: text => text },
    '@/app/companion/companion.css': {},
    '@/lib/client/api': {},
  });
  const character = companionCharacters.find(c => c.id === 'nari');
  const skin = character.skins.find(s => s.id === 'rose-regalia');
  const props = {
    characterId: 'nari', reply: { id: 'old', content: '历史回复', emotion: 'calm' },
    externalMessages: [{ id: 'old', role: 'assistant', content: '历史回复' }],
  };
  try {
    await act(async () => root.render(React.createElement(Component, props)));
    assert.equal(plays.length, 0);
    await act(async () => document.querySelector('[aria-label="换装衣橱"]').click());
    const select = async id => {
      if (!document.querySelector('.companion-wardrobe-item')) {
        await act(async () => document.querySelector('[aria-label="换装衣橱"]').click());
      }
      const name = character.skins.find(s => s.id === id).name;
      await act(async () => [...document.querySelectorAll('.companion-wardrobe-item')].find(b => b.textContent.includes(name)).click());
    };
    await select('sakura-streetwear');
    await act(async () => t.mock.timers.tick(100));
    await select('rose-regalia');
    await act(async () => t.mock.timers.tick(350));
    assert.deepEqual(plays, ['/companion/audio/voice/nari/skins/rose-regalia/equip.mp3']);
    assert.equal(settings.expressionId, 'Stars');
    await act(async () => audio.onended());
    const scene = document.querySelector('.companion-scene');
    scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });
    const canvas = scene.querySelector('canvas');
    await act(async () => canvas.click());
    const normal = document.querySelector('.companion-tap-bubble-text').textContent;
    assert.ok(!skin.interaction.tapReactions.rapid.some(i => skin.interaction.tapLines[i] === normal));
    await act(async () => { for (let i = 0; i < 5; i++) canvas.click(); });
    const beforeEnd = plays.length;
    await act(async () => audio.onended());
    assert.equal(plays.length, beforeEnd, 'Nari must not replay a queued burst after speech ends');
    for (let i = 0; i < 6; i++) {
      await act(async () => t.mock.timers.tick(600));
      await act(async () => canvas.click());
    }
    assert.equal(document.querySelector('.companion-tap-bubble-text').textContent, skin.interaction.tapLines[skin.interaction.tapReactions.surrender]);
    assert.equal(plays.at(-1), '/companion/audio/voice/nari/skins/rose-regalia/tap_03.mp3');
    await act(async () => audio.onended());
    await act(async () => root.render(React.createElement(Component, { ...props, isStreaming: true })));
    const beforeStream = plays.length;
    await select('sakura-reverie');
    await act(async () => t.mock.timers.tick(500));
    assert.equal(plays.length, beforeStream, 'equip must wait while chat is streaming');
    await act(async () => root.render(React.createElement(Component, props)));
    await act(async () => t.mock.timers.tick(350));
    assert.equal(plays.at(-1), '/companion/audio/voice/nari/skins/sakura-reverie/equip.mp3');
    await act(async () => audio.onended());
    await select('sakura-streetwear');
    await select('original');
    const count = plays.length;
    await act(async () => t.mock.timers.tick(500));
    assert.equal(plays.length, count, 'returning to original must cancel pending skin audio');
    await select('afterglow');
    await act(async () => t.mock.timers.tick(500));
    assert.equal(settings.character.modelRoot, '/companion/skins/nari/afterglow');
    assert.equal(plays.length, count, 'a skin using base interaction audio must not request a nonexistent equip recording');
  } finally { await act(async () => root.unmount()); }
});

test('model hit regions and holds select matching skin audio without drag or release-click duplicates', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.timers.tick(3000);
  const { root } = createDOM();
  const plays = [];
  const touches = [];
  const attention = [], backgroundLooks = [];
  const localPoses = [];
  let restarts = 0;
  let audio, handlers, settings;
  globalThis.Audio = class {
    constructor(src) { this.src = src; }
    load() {}
    removeAttribute() { this.src = ''; }
    pause() { this.onpause?.(); }
    play() { audio = this; plays.push(this.src); this.onplaying?.(); return Promise.resolve(); }
  };
  const Stage = React.forwardRef((props, ref) => {
    settings = props;
    React.useImperativeHandle(ref, () => ({
      speak() {}, stopSpeaking() {}, restart() { restarts++; },
      touch(region) { touches.push(region); },
      follow(...args) { attention.push(args); },
      focusBackground(...args) { backgroundLooks.push(args); },
      reactToTouch(...args) { localPoses.push(args); },
      contact: (x, y) => x < 40 ? null : {
        region: y < 100 ? 'head' : y < 200 ? 'face' : 'body',
        area: y < 100 ? 'crown' : y < 200 ? 'cheek' : x > 150 ? 'feet' : 'chest',
        side: 1, lift: -1,
      },
      hitTest: (x, y) => x < 40 ? null : y < 100 ? 'head' : y < 200 ? 'face' : 'body',
    }), []);
    React.useEffect(() => { props.onReady(); }, []);
    return React.createElement('canvas', { className: 'companion-canvas' });
  });
  const jsxRuntime = require('react/jsx-runtime');
  const intercept = (fn, type, props, key) => {
    if (props?.className?.startsWith('companion-scene')) handlers = props;
    return fn(type, props, key);
  };
  const Component = await loadComponent('../../components/companion/CompanionPreview.tsx', {
    'react/jsx-runtime': { ...jsxRuntime, jsx: (...args) => intercept(jsxRuntime.jsx, ...args), jsxs: (...args) => intercept(jsxRuntime.jsxs, ...args) },
    'next/link': { default: ({ children }) => React.createElement('span', null, children) },
    'next/navigation': { useRouter: () => ({}) },
    './CompanionStage': { default: Stage },
    '@/lib/companion/catalog': { companionCharacters },
    '@/lib/companion/behaviors': { getCompanionBehavior: () => nariBehavior },
    '@/lib/companion/reply': { getCompanionReplyReaction },
    '@/lib/companion/chat-audio': { primeChatAudio },
    '@/lib/companion/voice': { getRandomTapLine: () => ({ text: '基础点击' }), getRapidTapLine: () => ({ text: '基础连击' }) },
    '@/lib/tts/markdown-cleaner': { cleanMarkdownForTTS: text => text },
    '@/app/companion/companion.css': {}, '@/lib/client/api': {},
  });
  const character = companionCharacters.find(c => c.id === 'nari');
  const skin = character.skins.find(s => s.id === 'rose-regalia');
  try {
    await act(async () => root.render(React.createElement(Component, {
      characterId: 'nari', externalMessages: [{ id: 'history', role: 'assistant', content: '历史' }],
    })));
    await act(async () => document.querySelector('[aria-label="换装衣橱"]').click());
    await act(async () => [...document.querySelectorAll('.companion-wardrobe-item')].find(b => b.textContent.includes(skin.name)).click());
    await act(async () => t.mock.timers.tick(350));
    await act(async () => audio.onended());
    plays.length = 0;
    const scene = document.querySelector('.companion-scene'), canvas = scene.querySelector('canvas');
    scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });
    canvas.setPointerCapture = () => {};
    const pointer = changes => ({ target: canvas, currentTarget: scene, pointerId: 1, isPrimary: true, pointerType: 'touch', button: 0, clientX: 100, clientY: 50, ...changes });
    await act(async () => handlers.onClick(pointer({ clientX: 10 })));
    assert.equal(plays.length, 0, 'blank canvas must not speak');
    assert.equal(document.querySelectorAll('.companion-tap-particle').length, 0);
    const page = document.querySelector('.companion-page');
    window.matchMedia = query => ({ matches: query === '(max-width: 1023px)' });
    const blankTap = async (time, move = false) => {
      await act(async () => {
        handlers.onPointerDown(pointer({ type: 'pointerdown', clientX: 10, timeStamp: time }));
        if (move) handlers.onPointerMove(pointer({ clientX: 135, timeStamp: time + 30 }));
        handlers.onPointerUp(pointer({ type: 'pointerup', clientX: 10, timeStamp: time + 60 }));
        handlers.onClick(pointer({ type: 'click', clientX: 10, timeStamp: time + 60 }));
      });
    };
    await blankTap(0);
    assert.deepEqual(backgroundLooks.slice(-2), [[10, 50, Infinity], [10, 50, 1200]]);
    const ripple = scene.querySelector('.companion-light-ripple');
    assert.ok(ripple);
    ripple.dispatchEvent(new window.Event('animationend'));
    assert.equal(ripple.isConnected, false);
    await blankTap(180, true);
    assert.deepEqual(backgroundLooks.at(-2), [135, 50, Infinity]);
    assert.ok(scene.querySelector('.companion-light-trail'));
    assert.equal(touches.length, 0, 'dragging across the character stays a background gesture');
    await blankTap(380);
    assert.equal(page.dataset.immersive, 'false', 'drag interrupts the pair');
    await blankTap(900);
    assert.equal(page.dataset.immersive, 'false', 'slow taps do not hide the controls');
    await blankTap(1100);
    assert.equal(page.dataset.immersive, 'true');
    await blankTap(1400);
    await blankTap(1580);
    assert.equal(page.dataset.immersive, 'false');
    await blankTap(2000);
    await blankTap(2200);
    await act(async () => {
      const escape = new window.Event('keydown');
      escape.key = 'Escape';
      window.dispatchEvent(escape);
    });
    assert.equal(page.dataset.immersive, 'false');
    window.matchMedia = () => ({ matches: false });
    await blankTap(3000);
    await blankTap(3150);
    assert.equal(page.dataset.immersive, 'false', 'desktop double tap stays in normal mode');
    assert.deepEqual(backgroundLooks.at(-1), [10, 50, 1200]);
    handlers.onPointerDown(pointer({ type: 'pointerdown', clientX: 10, timeStamp: 4000 }));
    handlers.onPointerCancel(pointer({ type: 'pointercancel', clientX: 10, timeStamp: 4010 }));
    assert.equal(backgroundLooks.at(-1)[2], 0);
    handlers.onClick(pointer({ clientX: 10 }));
    assert.equal(plays.length, 0, 'blank gestures stay silent');
    assert.equal(document.querySelectorAll('.companion-tap-particle').length, 0);
    const baseMotion = settings.motionId;
    for (const [clientY, region, mood] of [[50, 'head', 'happy'], [150, 'face', 'shy'], [250, 'body', 'surprised']]) {
      await act(async () => t.mock.timers.tick(4000));
      await act(async () => handlers.onClick(pointer({ clientY })));
      const text = document.querySelector('.companion-tap-bubble-text').textContent;
      const indices = skin.interaction.touchLines[region];
      assert.ok(indices.some(i => skin.interaction.tapLines[i] === text));
      const index = skin.interaction.tapLines.indexOf(text);
      assert.ok(plays.at(-1).endsWith(`tap_${String(index + 1).padStart(2, '0')}.mp3`));
      assert.equal(localPoses.at(-1)[2], mood);
      await act(async () => audio.onended());
    }
    const beforeQuiet = plays.length, beforeTouches = touches.length;
    await act(async () => handlers.onClick(pointer({ clientY: 250 })));
    await act(async () => handlers.onClick(pointer({ clientY: 250 })));
    assert.equal(plays.length, beforeQuiet, 'voice cooldown should not start another sentence');
    assert.equal(touches.length, beforeTouches + 2, 'quiet touches must still react immediately');
    await act(async () => t.mock.timers.tick(400));
    await act(async () => handlers.onClick(pointer({ clientY: 250 })));
    assert.equal(localPoses.at(-1)[2], 'shy', 'pose changes during speech cooldown');
    assert.equal(plays.length, beforeQuiet);
    await act(async () => t.mock.timers.tick(850));
    await act(async () => handlers.onClick(pointer({ clientY: 250 })));
    assert.equal(localPoses.at(-1)[2], 'thinking');
    assert.equal(plays.length, beforeQuiet);
    const beforeRestart = restarts;
    await act(async () => t.mock.timers.tick(4000));
    await act(async () => handlers.onClick(pointer({ clientY: 250 })));
    assert.equal(localPoses.at(-1)[2], 'surprised', 'fourth reaction wraps back to first');
    assert.equal(restarts, beforeRestart, 'changing motion should not restart the previous clip');
    await act(async () => t.mock.timers.tick(1300));
    await act(async () => handlers.onClick(pointer({ clientX: 180, clientY: 250 })));
    assert.equal(localPoses.at(-1)[0], 'feet');
    assert.equal(settings.motionId, baseMotion);
    assert.equal(restarts, 0, 'local reactions never restart the base motion');
    await act(async () => audio.onended());
    await act(async () => t.mock.timers.tick(4000));
    await act(async () => handlers.onPointerDown(pointer({ type: 'pointerdown' })));
    assert.ok(document.querySelector('.companion-press-feedback'), 'press feedback must appear before the hold threshold');
    await act(async () => t.mock.timers.tick(100));
    await act(async () => handlers.onPointerMove(pointer({ clientX: 108 })));
    await act(async () => t.mock.timers.tick(600));
    assert.ok(document.querySelector('.companion-press-feedback.is-held'), 'small finger jitter must not cancel the hold');
    assert.ok(skin.interaction.touchLines.hold.some(i => skin.interaction.tapLines[i] === document.querySelector('.companion-tap-bubble-text').textContent), 'hold must respond before release');
    await act(async () => handlers.onPointerUp(pointer({ type: 'pointerup' })));
    assert.ok(skin.interaction.touchLines.hold.some(i => skin.interaction.tapLines[i] === document.querySelector('.companion-tap-bubble-text').textContent));
    assert.equal(attention.at(-1)[2], 1400, 'touch gaze lingers on release');
    const afterHold = plays.length;
    await act(async () => handlers.onClick(pointer({ type: 'click' })));
    assert.equal(plays.length, afterHold, 'hold release click must not start another reaction');
    await act(async () => audio.onended());
    await act(async () => t.mock.timers.tick(4000));
    await act(async () => handlers.onPointerDown(pointer({ type: 'pointerdown' })));
    await act(async () => handlers.onPointerMove(pointer({ clientX: 120 })));
    assert.equal(document.querySelector('.companion-press-feedback'), null, 'drag must cancel hold progress');
    await act(async () => t.mock.timers.tick(200));
    await act(async () => handlers.onPointerUp(pointer({ type: 'pointerup', clientX: 120 })));
    assert.ok(plays.at(-1).includes('/drag_'), 'moving hold must become a drag reaction');
    const afterDrag = plays.length;
    await act(async () => handlers.onClick(pointer({ type: 'click', clientX: 120 })));
    assert.equal(plays.length, afterDrag);
    await act(async () => audio.onended());
    await act(async () => t.mock.timers.tick(1500));
    await act(async () => handlers.onPointerDown(pointer({ type: 'pointerdown', clientX: 10 })));
    await act(async () => handlers.onPointerUp(pointer({ type: 'pointerup' })));
    await act(async () => handlers.onClick(pointer({ type: 'click' })));
    assert.equal(plays.length, afterDrag, 'a gesture beginning outside the character must not become a tap');
    await act(async () => handlers.onPointerMove(pointer({ pointerType: 'mouse', buttons: 0 })));
    assert.equal(attention.at(-1)[2], 4500);
    await act(async () => handlers.onPointerDown(pointer({ type: 'pointerdown' })));
    await act(async () => t.mock.timers.tick(720));
    await act(async () => handlers.onPointerMove(pointer({ clientX: 115 })));
    assert.deepEqual(attention.at(-1).slice(3), [15, 0], 'hold can transition into a horizontal drag');
    await act(async () => handlers.onPointerCancel(pointer({ type: 'pointercancel' })));
    assert.equal(attention.at(-1)[2], 0, 'cancel clears gaze');
    await act(async () => t.mock.timers.tick(4000));
    const beforePet = plays.length;
    await act(async () => handlers.onPointerDown(pointer({ type: 'pointerdown' })));
    await act(async () => handlers.onPointerMove(pointer({ clientX: 124 })));
    await act(async () => t.mock.timers.tick(220));
    await act(async () => handlers.onPointerMove(pointer({ clientX: 86 })));
    assert.ok(attention.at(-1)[5] < 0);
    await act(async () => handlers.onPointerUp(pointer({ type: 'pointerup', clientX: 86 })));
    await act(async () => handlers.onClick(pointer({ type: 'click', clientX: 86 })));
    assert.equal(plays.length, beforePet, 'petting must not produce drag or click speech');
    assert.equal(settings.presenceSignals.warmUntil, Date.now() / 1000 + 8);
    const switchTab = async hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      await act(async () => document.dispatchEvent(new window.Event('visibilitychange')));
    };
    await switchTab(true);
    assert.equal(settings.presenceSignals.warmUntil, 0);
    await act(async () => t.mock.timers.tick(29000));
    await switchTab(false);
    assert.equal(settings.presenceSignals.returnedAt, -Infinity);
    await switchTab(true);
    await act(async () => t.mock.timers.tick(31000));
    await switchTab(false);
    assert.equal(settings.presenceSignals.returnedAt, Date.now() / 1000);
    assert.equal(plays.length, beforePet, 'returning does not speak');
  } finally { await act(async () => root.unmount()); }
});

test('ChatRoom isolates mode drafts and attachments while sharing the conversation and active reply', async () => {
  const { root } = createDOM();
  const captured = {};
  const record = name => props => { captured[name] = props; return null; };
  const requests = [];
  const saved = [];
  let imageRequests = 0;
  let pendingUpload;
  let responseStream;
  let pendingMessages;
  let params = new URLSearchParams();
  let Component;
  const render = () => root.render(React.createElement(Component, { agentId: 'companion-nari' }));
  const router = { replace: url => { params = new URLSearchParams(url.split('?')[1]); render(); } };
  const agent = { id: 'companion-nari', name: 'Sunny', companionCharacterId: 'nari', voice: 'fish-nari', systemPrompt: 'Sunny persona' };
  const attachment = { type: 'image', url: '/uploads/images/test.png' };
  const tts = { play() {}, stop() {} };
  const api = {
    trending: { query: async () => ({ success: true, data: [] }) },
    agents: { dailyStudy: async () => ({ items: [] }), searchKnowledge: async () => ({ hits: [] }), get: async () => ({ agent }), getMainConversation: async () => ({ conversation: { id: 'same-conversation', agentId: agent.id } }) },
    agentMemories: {
      context: async () => ({ context: '' }),
      extract: async () => ({ suggestions: [] }),
      add: async () => ({ memory: {} }),
    },
    user: { get: async () => ({ user: { imageModelEnabled: true, imageApiBaseUrl: 'test', imageApiKey: 'test', imageModelName: 'test' } }) },
    conversations: { list: async () => ({ conversations: [] }), getMessages: async () => pendingMessages || ({ messages: [] }), sendMessage: async (id, content, options) => { saved.push({ id, content, ...options }); return { message: { id: `saved-${saved.length}` } }; },
        prepareContext: async (_id, request) => ({ messages: [{ role: 'system', content: [request.requiredSystem, ...request.optional.map(item => item.content)].filter(Boolean).join('\n\n') }, { role: 'user', content: request.currentContent }], contextManifest: { hardInputBudget: 10000 } }) },
    uploads: { image: async () => pendingUpload || ({ attachment }) },
    generateConversationImage: async () => { imageRequests++; },
    streamChat: async data => {
      requests.push(data);
      data.onCompanionCue('happy');
      return { stream: responseStream || new Response('在线回复').body, conversationId: 'same-conversation' };
    },
  };
  Component = await loadComponent('../../components/chat/ChatRoom.tsx', {
    'next/navigation': { useRouter: () => router, useSearchParams: () => params },
    'react-markdown': { default: () => null }, 'remark-gfm': { default: () => null },
    '@/components/chat/AgentDetailsPanel': { default: record('details') },
    '@/components/chat/ChatComposer': { default: record('composer') },
    '@/components/companion/CompanionPreview': { default: record('companion') },
    '@/hooks/useTTS': { useTTS: () => tts },
    '@/lib/agents/data/agents-data': { getBuiltInAgents: async () => [agent] },
    '@/lib/companion/agents': { getCompanionCharacterId: () => 'nari' },
    '@/lib/companion/reply-protocol.mjs': protocol,
    '@/lib/client/api': api,
    '@/lib/web/browser-model': {
      DEFAULT_BROWSER_MODEL_CONFIG: {}, readBrowserModelConfigForScope: () => ({ source: 'ONLINE' }), saveBrowserModelConfig: config => config,
      streamBrowserModel: async () => new Response('本地回复[[companion:shy]]').body,
    },
    '@/lib/client/utils': { cn: (...values) => values.filter(value => typeof value === 'string').join(' ') },
    '@/types': { CATEGORY_COLORS: {} },
    '@/lib/personal-assistant/memory-intent.mjs': { shouldExtractMemorySuggestion: () => false },
  });
  try {
    await act(async () => render());
    await act(async () => captured.composer.onCompositionStart());
    const composingTarget = { value: '中'.repeat(2001) };
    await act(async () => captured.composer.onInput({ currentTarget: composingTarget, nativeEvent: { isComposing: true } }));
    assert.equal(captured.composer.draftValue, composingTarget.value, 'composition must not clear a long draft');
    assert.equal(captured.composer.pendingLargeTextMeta, null);
    await act(async () => captured.composer.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault: () => assert.fail('candidate Enter must be left to IME') }));
    await act(async () => captured.composer.onSend());
    assert.equal(requests.length, 0, 'send must not interrupt composition');
    await act(async () => captured.composer.onCompositionEnd({ currentTarget: { value: '中文输入' } }));
    assert.equal(captured.composer.draftValue, '中文输入');
    for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
      await act(async () => captured.composer.onKeyDown({ key: 'Enter', nativeEvent, preventDefault: () => assert.fail('candidate Enter must not send') }));
    }
    assert.equal(requests.length, 0);
    const longTarget = { value: '长'.repeat(2001) };
    await act(async () => captured.composer.onInput({ currentTarget: longTarget, nativeEvent: {} }));
    assert.equal(longTarget.value.length, 2001, 'normalization must not write to the textarea DOM');
    assert.equal(captured.composer.pendingLargeTextMeta.chars, 2001);
    await act(async () => captured.composer.onPaste({ clipboardData: { files: [], getData: () => '粘'.repeat(2002) }, preventDefault() {} }));
    assert.equal(captured.composer.pendingLargeTextMeta.chars, 2002);
    await act(async () => captured.composer.onInput({ currentTarget: { value: '未发送的草稿' }, nativeEvent: {} }));
    assert.equal(captured.composer.draftValue, '未发送的草稿', 'typing immediately after paste must not be discarded');
    assert.equal(captured.composer.pendingLargeTextMeta, null);
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(captured.companion.draftValue, '', 'Chat draft must not populate the companion composer');
    await act(async () => captured.companion.onDraftChange('陪伴里修改的草稿'));
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(captured.composer.draftValue, '未发送的草稿', 'companion editing must not overwrite the Chat draft');

    await act(async () => captured.composer.onModeChange('image'));
    await act(async () => captured.composer.onPaste({ clipboardData: { files: [], getData: () => '保留'.repeat(1500) }, preventDefault() {} }));
    await act(async () => captured.composer.onCompositionStart());
    let finishUpload;
    pendingUpload = new Promise(resolve => { finishUpload = resolve; });
    let uploading;
    await act(async () => { uploading = captured.composer.onImageSelect({ target: { files: [{ type: 'image/png' }], value: '' } }); });
    assert.equal(captured.composer.uploadingImage, true);
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(captured.companion.draftValue, '陪伴里修改的草稿', 'companion draft must survive mode changes');
    await act(async () => captured.companion.onSendMessage('陪伴里修改的草稿'));
    assert.equal(imageRequests, 0);
    assert.equal(requests.length, 1, 'Chat upload and IME state must not block a companion send');
    assert.equal(requests[0].conversationId, 'same-conversation');
    assert.equal(requests[0].companionMode, true);
    assert.equal(requests[0].message, '陪伴里修改的草稿');
    assert.equal(requests[0].attachments.length, 0);
    assert.equal(captured.companion.reply.emotion, 'happy');
    assert.equal(captured.companion.draftValue, '');
    await act(async () => { finishUpload({ attachment }); await uploading; });
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(captured.composer.pendingAttachment.url, attachment.url, 'hidden attachment must remain unsent');
    assert.equal(captured.composer.pendingLargeTextMeta.chars, 3000, 'companion send must preserve Chat long text');
    assert.equal(captured.composer.mode, 'image', 'companion send must preserve Chat generation mode');
    await act(async () => captured.composer.onClearAttachment());
    await act(async () => captured.composer.onInput({ currentTarget: { value: 'Chat 独立草稿' }, nativeEvent: {} }));

    await act(async () => captured.composer.onModelSourceChange('OLLAMA'));
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(captured.companion.reply, null, 'reentering must not replay a completed reply');
    await act(async () => captured.companion.onSendMessage('本地聊天'));
    assert.equal(captured.companion.reply.content, '本地回复');
    assert.equal(captured.companion.reply.emotion, 'shy');
    assert.equal(saved.at(-1).content, '本地回复');
    assert.equal(saved.at(-1).id, 'same-conversation');
    await act(async () => captured.companion.onDraftChange('Companion 独立草稿'));
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(captured.composer.draftValue, 'Chat 独立草稿', 'companion send must not clear Chat draft');
    await act(async () => captured.composer.onClearAttachment());
    await act(async () => captured.composer.onModeChange('chat'));
    await act(async () => captured.composer.onModelSourceChange('ONLINE'));
    await act(async () => captured.composer.onInput({ currentTarget: { value: '选词完成后发送' }, nativeEvent: {} }));
    let prevented = false;
    await act(async () => captured.composer.onKeyDown({ key: 'Enter', shiftKey: false, nativeEvent: {}, preventDefault: () => { prevented = true; } }));
    assert.equal(prevented, true);
    assert.equal(requests.length, 2, 'normal Enter must still send once');
    assert.equal(requests[1].companionMode, false, 'ordinary Chat must not enable companion controls');

    let controller;
    responseStream = new ReadableStream({ start(value) { controller = value; } });
    await act(async () => captured.composer.onInput({ currentTarget: { value: 'Chat 生成中切换' }, nativeEvent: {} }));
    let sending;
    await act(async () => { sending = captured.composer.onSend(); });
    const chatRequest = requests.at(-1);
    await act(async () => controller.enqueue(new TextEncoder().encode('持续生成')));
    assert.equal(captured.composer.isStreaming, true);
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(chatRequest.signal.aborted, false, 'mode changes must keep the current reply running');
    assert.equal(captured.companion.isStreaming, true);
    assert.equal(captured.companion.draftValue, 'Companion 独立草稿', 'Chat sends must not clear the companion draft');
    assert.equal(captured.companion.streamingContent, '持续生成', 'both modes must show the same live progress');
    await act(async () => captured.companion.onDraftChange('等待完成后发送'));
    const requestCount = requests.length;
    await act(async () => captured.companion.onSendMessage('等待完成后发送'));
    assert.equal(requests.length, requestCount, 'one shared conversation must keep generation ordered');
    assert.equal(captured.companion.draftValue, '等待完成后发送', 'blocked send must preserve the companion draft');
    await act(async () => { controller.close(); await sending; });
    assert.equal(captured.companion.isStreaming, false);
    assert.equal(captured.companion.reply, null, 'a Chat reply must not trigger companion audio');
    assert.equal(captured.companion.externalMessages.at(-1).content, '持续生成');

    responseStream = new ReadableStream({ start(value) { controller = value; } });
    await act(async () => { sending = captured.companion.onSendMessage('等待完成后发送'); });
    const companionRequest = requests.at(-1);
    assert.equal(companionRequest.companionMode, true);
    await act(async () => captured.details.onToggleCompanionView());
    await act(async () => controller.enqueue(new TextEncoder().encode('伴侣继续回复')));
    await act(async () => captured.details.onToggleCompanionView());
    assert.equal(companionRequest.signal.aborted, false);
    assert.equal(captured.companion.streamingContent, '伴侣继续回复');
    await act(async () => { controller.close(); await sending; });
    assert.equal(captured.companion.reply, null, 'leaving and returning during generation must suppress delayed companion audio');
    assert.equal(captured.companion.externalMessages.at(-1).content, '伴侣继续回复');

    responseStream = new ReadableStream({ start(value) { controller = value; } });
    await act(async () => { sending = captured.companion.onSendMessage('电话里等待回复'); });
    const cancelledRequest = requests.at(-1);
    await act(async () => controller.enqueue(new TextEncoder().encode('已收到的部分')));
    await act(async () => { captured.companion.onCancelReply(); await sending; });
    assert.equal(cancelledRequest.signal.aborted, true, 'hangup must abort the shared model request');
    assert.equal(captured.companion.isStreaming, false);
    assert.equal(captured.companion.reply, null, 'cancelled generation must never trigger speech');
    assert.equal(captured.companion.externalMessages.at(-1).content, '已收到的部分', 'already received text stays in the conversation');
    assert.throws(() => controller.enqueue(new TextEncoder().encode('挂断后的迟到内容')));
    responseStream = new ReadableStream({ start(value) { controller = value; } });
    await act(async () => { sending = captured.companion.onSendMessage('重拨后的新消息'); });
    await act(async () => cancelledRequest.onReasoning?.('旧请求的迟到思考'));
    assert.equal(captured.companion.isStreaming, true);
    assert.equal(captured.companion.streamingReasoning, '');
    await act(async () => { controller.enqueue(new TextEncoder().encode('新一轮回复')); controller.close(); await sending; });
    assert.equal(captured.companion.reply.content, '新一轮回复');

    let finishSync;
    responseStream = new ReadableStream({ start(value) { controller = value; } });
    await act(async () => { sending = captured.companion.onSendMessage('旧轮次即将完成'); });
    pendingMessages = new Promise(resolve => { finishSync = resolve; });
    await act(async () => { controller.enqueue(new TextEncoder().encode('旧轮次完成')); controller.close(); });
    assert.equal(captured.companion.isStreaming, false, 'server history sync may still be pending after generation');
    await act(async () => captured.companion.onCancelReply());
    pendingMessages = null;
    responseStream = new ReadableStream({ start(value) { controller = value; } });
    let nextSending;
    await act(async () => { nextSending = captured.companion.onSendMessage('重拨后不能被旧同步覆盖'); });
    await act(async () => { finishSync({ messages: [] }); await sending; });
    assert.equal(captured.companion.externalMessages.at(-1).content, '重拨后不能被旧同步覆盖');
    assert.equal(captured.companion.isStreaming, true, 'late cleanup from the old turn must not stop the new turn');
    await act(async () => { controller.enqueue(new TextEncoder().encode('新的完整回复')); controller.close(); await nextSending; });
  } finally {
    await act(async () => root.unmount());
  }
});

test('FX browser-model chat receives server world facts, degrades on failure and cancels pending context reads', async () => {
  const { root } = createDOM();
  const captured = {};
  const modelCalls = [];
  const saved = [];
  const contextCalls = [];
  let contextFails = false;
  let contextWaits = false;
  const agent = { id: 'fx-kurumi', name: '久留美', systemPrompt: '久留美原本人设' };
  const params = new URLSearchParams();
  const Component = await loadComponent('../../components/chat/ChatRoom.tsx', {
    'next/navigation': { useRouter: () => ({ replace() {} }), useSearchParams: () => params },
    'react-markdown': { default: () => null }, 'remark-gfm': { default: () => null },
    '@/components/chat/ChatComposer': { default: props => { captured.composer = props; return null; } },
    '@/hooks/useTTS': { useTTS: () => ({ play() {}, stop() {} }) },
    '@/lib/agents/data/agents-data': { getBuiltInAgents: async () => [agent] },
    '@/lib/companion/agents': { getCompanionCharacterId: () => null },
    '@/lib/companion/reply-protocol.mjs': protocol,
    '@/lib/client/api': {
      trending: { query: async () => ({ success: true, data: [] }) },
      agents: { dailyStudy: async () => ({ items: [] }), searchKnowledge: async () => ({ hits: [] }), get: async () => ({ agent }), getMainConversation: async () => ({ conversation: { id: 'fx-conversation', agentId: agent.id } }) },
      agentMemories: {
        context: async () => ({ context: '' }),
        extract: async () => ({ suggestions: [] }),
        add: async () => ({ memory: {} }),
      },
      user: { get: async () => ({ user: {} }) },
      conversations: {
        list: async () => ({ conversations: [] }), getMessages: async () => ({ messages: [] }),
        sendMessage: async (id, content, options) => { saved.push({ id, content, ...options }); return { message: { id: `saved-${saved.length}` } }; },
        prepareContext: async (_id, request) => ({ messages: [{ role: 'system', content: [request.requiredSystem, ...request.optional.map(item => item.content)].filter(Boolean).join('\n\n') }, { role: 'user', content: request.currentContent }], contextManifest: { hardInputBudget: 10000 } }),
        worldContext: async (id, query, signal) => {
          contextCalls.push({ id, query, signal });
          if (contextFails) throw new Error('context unavailable');
          if (contextWaits) await new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
            const error = new Error('Aborted'); error.name = 'AbortError'; reject(error);
          }, { once: true }));
          return { context: '【共享现实事件·财经】\n今晚20:15 ADP周度数据，实际公布值未知。' };
        },
      },
    },
    '@/lib/web/browser-model': {
      DEFAULT_BROWSER_MODEL_CONFIG: {}, readBrowserModelConfigForScope: () => ({ source: 'OLLAMA' }), saveBrowserModelConfig: config => config,
      streamBrowserModel: async options => { modelCalls.push(options); return new Response('普通回复').body; },
    },
    '@/lib/client/utils': { cn: (...values) => values.filter(value => typeof value === 'string').join(' ') },
    '@/types': { CATEGORY_COLORS: {} },
    '@/lib/personal-assistant/memory-intent.mjs': { shouldExtractMemorySuggestion: () => false },
  });
  const send = async text => {
    await act(async () => captured.composer.onInput({ currentTarget: { value: text }, nativeEvent: {} }));
    await act(async () => captured.composer.onSend());
  };
  try {
    await act(async () => root.render(React.createElement(Component, { agentId: agent.id })));
    await send('今晚有什么数据？');
    assert.equal(contextCalls.length, 1);
    assert.equal(contextCalls[0].id, 'fx-conversation');
    assert.match(modelCalls[0].messages[0].content, /久留美原本人设/);
    assert.match(modelCalls[0].messages[0].content, /20:15 ADP周度数据/);
    assert.equal(saved.at(-1).content, '普通回复');
    await send('今天吃什么？');
    assert.equal(contextCalls.length, 1);
    assert.doesNotMatch(modelCalls.at(-1).messages[0].content, /共享现实事件/);
    contextFails = true;
    await send('今晚ADP有什么影响？');
    assert.match(modelCalls.at(-1).messages[0].content, /资料暂不可用/);
    assert.equal(saved.at(-1).content, '普通回复');
    contextFails = false;
    contextWaits = true;
    await act(async () => captured.composer.onInput({ currentTarget: { value: '今晚的行情' }, nativeEvent: {} }));
    let sending;
    await act(async () => { sending = captured.composer.onSend(); });
    const before = modelCalls.length;
    await act(async () => { captured.composer.onStop(); await sending; });
    assert.equal(contextCalls.at(-1).signal.aborted, true);
    assert.equal(modelCalls.length, before);
  } finally {
    await act(async () => root.unmount());
  }
});
