import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceGaze, advanceAttention, createAttention, advancePresence, createPresence, react, setPetting } from './presence.mjs';
import { idleForMood, pickIdle } from './touch-feedback.mjs';

const ids = ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen',
  'ParamMouthForm', 'ParamMouthOpenY', 'ParamBreath', 'ParamEyeBallX', 'cheeck_puff', 'Param39'];
const model = {
  params: [], paramIndex: new Map(ids.map((id, i) => [id, i])),
  man: { parameters: ids.map(id => id.includes('Angle') ? { min: -30, max: 30 } : { min: -1, max: 1 }) },
  setParameter(id, value) { this.params[this.paramIndex.get(id)] = value; },
  getParameter(id) { return this.params[this.paramIndex.get(id)]; },
};
function frame(state, options = {}) {
  model.params = [0,0,0,1,1,0,0.35,0,0,0,0];
  const blink = advancePresence(state, model, 1 / 60, { blink: true, ...options });
  assert.ok(model.params.every(Number.isFinite));
  assert.equal(model.getParameter('ParamMouthOpenY'), 0.35);
  return blink;
}

test('local poses react within 100 ms, mirror and release without driving speech', () => {
  for (const character of ['nari','yume']) {
    for (const area of ['hair','crown','forehead','nose','mouth','chin','cheek','neck',
      'shoulder','arm','hand','chest','belly','hips','legs','feet']) {
      for (const side of [-1, 1]) {
        const state = createPresence(character);
        react(state, area, side, 'shy', 1, false);
        for (let i = 0; i < 6; i++) frame(state, { speaking: true });
        assert.ok(Math.hypot(...model.params.slice(0, 3)) > 0.1, area);
        if (area === 'cheek') assert.equal(Math.sign(model.params[0]), side);
        assert.equal(model.getParameter('ParamMouthForm'), 0);
        for (let i = 0; i < 140; i++) frame(state);
        assert.equal(state.reaction, null);
        assert.deepEqual(model.params.slice(0,3), [0,0,0]);
      }
    }
  }
});

test('rapid touches replace the pose and drag releases it', () => {
  const state = createPresence('nari');
  for (let i = 0; i < 20; i++) {
    react(state, 'cheek', i % 2 ? 1 : -1, 'happy', i+1, false);
    for (let k = 0; k < 10; k++) frame(state);
    assert.ok(Math.abs(model.params[0]) < 13);
  }
  for (let i = 0; i < 30; i++) frame(state, { dragging: true });
  assert.ok(Math.abs(model.params[0]) < 0.001);
  assert.equal(state.reaction, null);
});

test('idle breath, glances and gestures yield to attention and avoid authored blinks', () => {
  const state = createPresence('nari', () => 0.5);
  let gesture = false, glance = false, blink = false;
  for (let i = 0; i < 2400; i++) {
    if (frame(state, { idle: true })) blink = true;
    gesture ||= state.attention.action === 'attend';
    glance ||= state.attention.action === 'glance';
    assert.ok(model.getParameter('ParamBreath') > 0);
  }
  assert.ok(gesture && glance && blink);
  for (let i = 0; i < 2400; i++) frame(state, { idle: true, focused: true });
  assert.equal(state.attention.quiet, 0);
  assert.equal(state.attention.action, '');
  state.blinkIn = 0;
  assert.equal(frame(state, { blinking: true }), false);
  assert.equal(pickIdle(['a','b','c','d','e','f'], 'a', ['b','c','d','e']), 'f');
});

test('petting softens the eyes, follows the stroke and lingers before fading', () => {
  for (const character of ['nari', 'yume']) {
    const state = createPresence(character);
    react(state, 'cheek', 1, 'happy', 5, false);
    for (let i = 0; i < 60; i++) {
      setPetting(state, i < 20 ? 0.6 : -0.6);
      frame(state);
    }
    assert.equal(state.reaction, null);
    assert.ok(state.pose.ParamAngleX < -2 && state.pose.closure > 0.65);
    assert.ok(model.getParameter('ParamMouthForm') > 0.4);
    setPetting(state, undefined);
    for (let i = 0; i < 9; i++) frame(state);
    assert.ok(state.pose.closure > 0.6);
    for (let i = 0; i < 90; i++) frame(state);
    assert.equal(state.pet, null);
    assert.deepEqual(state.pose, {});
    setPetting(state, 1);
    frame(state);
    setPetting(state, undefined, true);
    assert.equal(state.pet, null);
  }
});

test('repeated cheek taps build character-specific emotion, then decay without a timer', () => {
  for (const character of ['nari', 'yume']) {
    const state = createPresence(character);
    for (let i = 0; i < 4; i++) {
      react(state, 'cheek', 1, 'happy', i + 1, false, i * 0.25);
      assert.equal(state.reaction.level, i);
      for (let j = 0; j < 15; j++) frame(state);
    }
    for (let i = 0; i < 30; i++) frame(state);
    if (character === 'nari') {
      assert.ok(model.getParameter('cheeck_puff') > 0.7);
      frame(state, { speaking: true });
      assert.equal(model.getParameter('cheeck_puff'), 0);
    } else {
      assert.ok(state.pose.closure > 0.8 && state.pose.ParamAngleX > 12);
    }
    for (let i = 0; i < 55; i++) frame(state);
    assert.ok(state.pose.ParamEyeBallX < -0.15, 'looks back before returning to neutral');
    react(state, 'cheek', 1, 'happy', 1, false, 12);
    assert.equal(state.reaction.level, 0);
    assert.equal(state.reaction.mood, character === 'nari' ? 'thinking' : 'shy');
  }
});

test('pet release uses real time even with a capped physics timestep', () => {
  const state = createPresence('nari');
  setPetting(state, 0.7, false, 10);
  advancePresence(state, model, 0.05, { now: 10.55, elapsed: 0.55, blink: true });
  assert.ok(state.pose.closure > 0.6);
  setPetting(state, undefined, false, 10.6);
  for (let i = 1; i <= 6; i++) {
    advancePresence(state, model, 0.05, { now: 10.6 + i * 0.25, elapsed: 0.25, blink: true });
  }
  assert.equal(state.pet, null);
  assert.deepEqual(state.pose, {});
});

test('a slow frame between pointer moves does not end an ongoing stroke', () => {
  const state = createPresence('yume');
  for (let i = 0; i < 8; i++) {
    setPetting(state, Math.sin(i), false, i * 2);
    advancePresence(state, model, 0.05, { now: i * 2 + 1.9, elapsed: 2, blink: true });
    assert.equal(state.pet.released, null);
    assert.ok(state.pose.closure > 0.7);
  }
});

test('quiet time alternates short rests and stretches, never closes eyes with blinking disabled', () => {
  for (const blink of [true, false]) {
    const state = createPresence('yume', () => 0.25);
    const actions = [];
    for (let i = 0; i < 60 * 155; i++) {
      frame(state, { idle: true, blink });
      const action = state.attention.action;
      if (action && action !== actions.at(-1)) actions.push(action);
      if (!blink) assert.equal(model.getParameter('ParamEyeLOpen'), 1);
    }
    assert.deepEqual(actions.slice(0, 6), ['glance', 'attend', blink ? 'rest' : 'stretch', 'glance', 'attend', 'stretch']);
  }
});

test('return nod is brief, rate limited and discarded while busy', () => {
  const state = createPresence('nari');
  const signals = { returnedAt: 31, typingUntil: 0, warmUntil: 0 };
  const show = (now, options = {}) => frame(state, { idle: true, now, signals, ...options });
  for (let i = 0; i < 60; i++) show(31 + i / 60);
  assert.equal(state.attention.action, 'welcome');
  assert.ok(model.getParameter('ParamMouthForm') > 0.3);
  for (let i = 0; i < 120; i++) show(32 + i / 60);
  assert.equal(state.attention.action, '');
  signals.returnedAt = 80;
  show(80);
  assert.equal(state.attention.action, '');
  signals.returnedAt = 150;
  show(150, { speaking: true });
  show(150.1);
  assert.equal(state.attention.action, '');
  signals.returnedAt = 210;
  show(210);
  assert.equal(state.attention.action, 'welcome');
  show(210.1, { dragging: true });
  assert.equal(state.attention.action, '');
});

test('typing interrupts idle, fades after a pause and warmth never overrides touch or speech', () => {
  const state = createPresence('nari', () => 0);
  for (let i = 0; i < 520; i++) frame(state, { idle: true });
  assert.equal(state.attention.action, 'glance');
  const signals = { typingUntil: 12, returnedAt: -Infinity, warmUntil: 17 };
  const show = (now, options = {}) => frame(state, { now, signals, idle: true, ...options });
  for (let i = 0; i < 60; i++) show(9 + i / 60);
  assert.equal(state.attention.action, '');
  assert.ok(state.attention.listening > 0.95);
  for (let i = 0; i < 120; i++) show(12 + i / 60);
  assert.ok(state.attention.listening < 0.01);
  assert.ok(model.getParameter('ParamMouthForm') > 0.35);
  for (const busy of [{ focused: true }, { speaking: true }, { idle: false }]) {
    show(14, busy);
    assert.equal(model.getParameter('ParamMouthForm'), 0);
  }
  for (let i = 0; i < 300; i++) show(14 + i / 60);
  assert.ok(model.getParameter('ParamMouthForm') < 0.005);
});


test('fresh mood blends over the clip, yields to speech and fades on the monotonic clock', () => {
  const state = createPresence('nari');
  const signals = { mood: 'happy', moodUntil: 24, warmUntil: 0, typingUntil: 0, returnedAt: -Infinity };
  const show = (now, options = {}) => frame(state, { idle: true, signals, now, ...options });
  for (let i = 0; i < 60; i++) show(i / 60);
  assert.ok(model.getParameter('ParamMouthForm') > 0.3);
  show(1, { speaking: true });
  assert.equal(model.getParameter('ParamMouthForm'), 0);
  signals.mood = 'sad';
  show(1.1);
  assert.ok(model.getParameter('ParamMouthForm') > 0, 'no single-frame flip');
  for (let i = 0; i < 60; i++) show(2 + i / 60);
  assert.ok(model.getParameter('ParamMouthForm') < 0);
  assert.ok(model.getParameter('ParamAngleY') < -1);
  for (let i = 0; i < 90; i++) show(25 + i / 60);
  assert.equal(model.getParameter('ParamMouthForm'), 0);
});

test('interrupted resting pose opens gradually, without queued idle actions', () => {
  const state = createAttention();
  Object.assign(state, { action: 'rest', age: 2, duration: 4 });
  const pose = {};
  const step = available => advanceAttention(state, 1/60, 5, undefined, available, true,
    (id, value) => { pose[id] = value; });
  for (let i = 0; i < 20; i++) step(true);
  assert.ok(pose.ParamEyeLOpen < -0.9);
  step(false);
  assert.ok(pose.ParamEyeLOpen < -0.5 && pose.ParamEyeLOpen > -0.9);
  for (let i = 0; i < 45; i++) step(false);
  assert.equal(state.channels.size, 0);
  assert.equal(state.action, '');
});

test('Cubism eye lead settles without doubling native focus', () => {
  const eyes = { x: 0, y: 0 };
  const focus = { targetX: 0.8, targetY: -0.4, x: 0, y: 0 };
  const pose = {};
  const step = () => advanceGaze(eyes, focus, 1/60, (id, value) => { pose[id] = value; });
  step();
  assert.ok(pose.ParamEyeBallX > 0 && pose.ParamEyeBallY < 0);
  focus.x = focus.targetX;
  focus.y = focus.targetY;
  for (let i = 0; i < 60; i++) step();
  assert.ok(Math.abs(pose.ParamEyeBallX) < 0.0001);
  assert.ok(Math.abs(pose.ParamEyeBallY) < 0.0001);
});

test('quiet moods avoid exuberant clips and fall back only to available clips', () => {
  const pool = ['Yume_idle_13_victory', 'Yume_chat_02_listen_tilt', 'Yume_mood_loving_soft'];
  assert.deepEqual(idleForMood(pool, 'sad'), [pool[1]]);
  assert.deepEqual(idleForMood(pool, 'loving'), pool.slice(1));
  assert.deepEqual(idleForMood(['Idle','TapBody_1'], 'angry'), ['Idle']);
  assert.deepEqual(idleForMood(['custom'], 'thinking'), ['custom']);
  assert.equal(idleForMood(pool, ''), pool);
});
