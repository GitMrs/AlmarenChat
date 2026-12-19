import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleTouchFeedback, dragTarget, startsDrag, stepFollow, touchMood, startStroke, trackStroke } from './touch-feedback.mjs';

test('touch recoil responds immediately, is bounded and settles without changing a motion clock', () => {
  for (const region of ['head', 'face', 'body']) {
    const start = sampleTouchFeedback(0, region, 100, 1);
    assert.ok(Math.abs(start.ParamAngleZ) > 0);
    for (let i = 0; i < 60; i++) {
      for (const value of Object.values(sampleTouchFeedback(i / 100, region, 100, 1))) assert.ok(Number.isFinite(value) && Math.abs(value) <= 4.2);
    }
    assert.ok(Math.abs(sampleTouchFeedback(0.59, region).ParamAngleZ) < 0.02);
    assert.equal(sampleTouchFeedback(0.6, region), null);
  }
});

test('touch recoil mirrors direction and rejects invalid timing', () => {
  assert.equal(sampleTouchFeedback(0, 'face', 1, -1).ParamAngleZ, -sampleTouchFeedback(0, 'face', 1, 1).ParamAngleZ);
  assert.equal(sampleTouchFeedback(-1, 'head'), null);
  assert.equal(sampleTouchFeedback(NaN, 'head'), null);
});


test('drag follows displacement without introducing vertical motion and settles across frame rates', () => {
  assert.ok(!startsDrag(9, 100) && startsDrag(10, 100) && startsDrag(5, 150) && !startsDrag(3, 700));
  for (const fps of [30, 60, 120]) {
    const state = { currentX: 0, currentY: 0, ...dragTarget(15, 0, 390, 844) };
    assert.ok(state.targetX > 0 && state.targetY === 0);
    for (let i = 0; i < fps; i++) stepFollow(state, 1 / fps, 23);
    assert.ok(Math.abs(state.currentX - state.targetX) < 0.001 && state.currentY === 0);
    state.targetX = 0;
    for (let i = 0; i < fps; i++) stepFollow(state, 1 / fps, 12);
    assert.ok(Math.abs(state.currentX) < 0.001);
  }
});

test('recoil and mood vary independently by position and count', () => {
  assert.ok(sampleTouchFeedback(0, 'face', 1, 0, 1).ParamAngleY > 0);
  assert.ok(sampleTouchFeedback(0, 'face', 1, 0, -1).ParamAngleY < 0);
  assert.equal(new Set([0,1,2].map(i => touchMood('cheek', i))).size, 3);
  assert.equal(touchMood('nose', 0), touchMood('nose', 3));
});

test('only a head stroke with sufficient travel and a real reversal becomes petting', () => {
  assert.equal(startStroke({ region: 'face' }, 100, 100, 0), null);
  for (const scale of [22, 55, 125]) {
    const stroke = startStroke({ region: 'head', eyeSpacing: scale, centerX: 100 }, 100, 100, 0);
    assert.equal(trackStroke(stroke, 105, 103, 100), null);
    assert.equal(trackStroke(stroke, 100 + scale, 100, 180), null);
    assert.equal(trackStroke(stroke, 98 + scale, 100, 220), null);
    assert.equal(trackStroke(stroke, 100, 100, 310), 0);
    assert.ok(trackStroke(stroke, 100 - scale, 100, 400) < 0);
    assert.equal(trackStroke(stroke, 100, 100 + scale, 500), null);
    assert.equal(trackStroke(stroke, 100, 100, 600), null);
  }
  const swipe = startStroke({ region: 'head' }, 100, 100, 0);
  assert.equal(trackStroke(swipe, 126, 100, 30), null);
  assert.equal(trackStroke(swipe, 100, 100, 60), null);
});
