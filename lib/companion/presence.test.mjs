import test from 'node:test';
import assert from 'node:assert/strict';
import { advancePresence, createPresence, react } from './presence.mjs';
import { pickIdle } from './touch-feedback.mjs';

const ids = ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen',
  'ParamMouthForm', 'ParamMouthOpenY', 'ParamBreath', 'ParamEyeBallX'];
const model = {
  params: [], paramIndex: new Map(ids.map((id, i) => [id, i])),
  man: { parameters: ids.map(id => id.includes('Angle') ? { min: -30, max: 30 } : { min: -1, max: 1 }) },
  setParameter(id, value) { this.params[this.paramIndex.get(id)] = value; },
  getParameter(id) { return this.params[this.paramIndex.get(id)]; },
};
function frame(state, options = {}) {
  model.params = [0,0,0,1,1,0,0.35,0,0];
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
