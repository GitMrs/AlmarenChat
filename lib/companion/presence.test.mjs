import test from 'node:test';
import assert from 'node:assert/strict';
import { advancePresence, createPresence, react, setPetting } from './presence.mjs';
import { pickIdle } from './touch-feedback.mjs';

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
  for (let i = 0; i < 1500; i++) {
    if (frame(state, { idle: true })) blink = true;
    gesture ||= state.gesture > 0;
    glance ||= state.glance > 0;
    assert.ok(model.getParameter('ParamBreath') > 0);
  }
  assert.ok(gesture && glance && blink);
  for (let i = 0; i < 1500; i++) frame(state, { idle: true, focused: true });
  assert.equal(state.quiet, 0);
  assert.equal(state.glance, 0);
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
