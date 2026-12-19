export const TOUCH_DRAG_SLOP = 10;
export const TOUCH_HOLD_MS = 700;
export const TOUCH_VOICE_GAP_MS = 3500;
export const TOUCH_COMBO_MS = 650;

// A short additive recoil; it never restarts a long motion or controls speech.
export function sampleTouchFeedback(age, region, strength = 1, side = 1, lift = -1) {
  if (!Number.isFinite(age) || age < 0 || age >= 0.6) return null;
  const amplitude = Math.exp(-age / 0.12) * Math.cos(age * 18) * Math.max(0, Math.min(1.4, strength));
  const angle = region === 'head' ? 3 : region === 'face' ? 2 : 1.3;
  return {
    ParamAngleZ: amplitude * angle * side,
    ParamAngleX: amplitude * side * 2.6,
    ParamAngleY: amplitude * lift * 2.8,
    ParamBodyAngleX: amplitude * (region === 'body' ? 1.2 : 0.3) * side,
  };
}

export function startsDrag(distance, elapsed) {
  return distance >= TOUCH_DRAG_SLOP || (elapsed >= 150 && distance >= 5);
}

const reactions = {
  crown: ['happy', 'shy', 'loving'], hair: ['thinking', 'happy', 'shy'],
  forehead: ['shy', 'thinking', 'happy'], cheek: ['shy', 'loving', 'surprised'],
  nose: ['surprised', 'happy', 'shy'], mouth: ['shy', 'surprised', 'thinking'],
  chin: ['thinking', 'shy', 'happy'], neck: ['surprised', 'shy', 'calm'],
  shoulder: ['thinking', 'happy', 'calm'], arm: ['surprised', 'thinking', 'happy'],
  hand: ['happy', 'loving', 'shy'], chest: ['surprised', 'shy', 'thinking'],
  belly: ['happy', 'surprised', 'shy'], hips: ['surprised', 'thinking', 'shy'],
  legs: ['thinking', 'surprised', 'calm'], feet: ['surprised', 'happy', 'thinking'],
};

export function touchMood(area, index, region) {
  return reactions[area]?.[index % 3] ?? (region === 'head' ? 'happy' : region === 'face' ? 'shy' : 'surprised');
}

export function dragTarget(dx, dy, width, height) {
  const clamp = n => Math.max(-1, Math.min(1, n));
  return { targetX: clamp(dx / Math.max(1, width * 0.39)), targetY: clamp(-dy / Math.max(1, height * 0.3)) };
}

// Exact critically damped spring step. Carry velocity across direction changes.
export function stepFollow(state, delta, rate) {
  const decay = Math.exp(-rate * delta);
  for (const axis of ['X', 'Y']) {
    const diff = state['current' + axis] - state['target' + axis];
    const velocity = state['velocity' + axis] ?? 0;
    const change = (velocity + rate * diff) * delta;
    state['current' + axis] = state['target' + axis] + (diff + change) * decay;
    state['velocity' + axis] = (velocity - rate * change) * decay;
  }
}

// Prefer clips that have not played in the previous four selections.
export function pickIdle(pool, current, recent, random = Math.random) {
  const candidates = pool.filter(id => id !== current);
  const fresh = candidates.filter(id => !recent.includes(id));
  const choices = fresh.length ? fresh : candidates;
  return choices[Math.floor(random() * choices.length)] ?? pool[0];
}
