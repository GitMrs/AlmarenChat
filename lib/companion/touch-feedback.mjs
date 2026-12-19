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

// Use only clips already approved for this character's idle rotation.
export function idleForMood(pool, mood) {
  if (!mood || mood === 'happy') return pool;
  const quiet = pool.filter(id => id === 'Idle' || /_chat_/.test(id));
  if (mood === 'loving') {
    const gentle = pool.filter(id => quiet.includes(id) || id.includes('_mood_loving_'));
    if (gentle.length) return gentle;
  }
  return quiet.length ? quiet : pool;
}

// Prefer clips that have not played in the previous four selections.
export function pickIdle(pool, current, recent, random = Math.random) {
  const candidates = pool.filter(id => id !== current);
  const fresh = candidates.filter(id => !recent.includes(id));
  const choices = fresh.length ? fresh : candidates;
  return choices[Math.floor(random() * choices.length)] ?? pool[0];
}

// Freeze the projected head position at press time so the pose cannot move its own hit zone.
export function startStroke(contact, x, y, now) {
  if (contact?.region !== 'head') return null;
  const scale = contact.eyeSpacing || 45;
  return {
    center: contact.centerX ?? x, top: y, scale,
    travel: Math.max(10, Math.min(26, scale * 0.38)),
    extreme: x, direction: 0, started: now, last: now, active: false, disabled: false,
  };
}

export function trackStroke(stroke, x, y, now) {
  if (!stroke || stroke.disabled) return null;
  const offset = (x - stroke.center) / stroke.scale;
  if (Math.abs(offset) > 2.15 || Math.abs(y - stroke.top) > Math.max(14, stroke.scale * 0.62)) {
    stroke.disabled = true;
    return null;
  }
  if (now - stroke.last > 850 && !stroke.active) {
    stroke.direction = 0;
    stroke.extreme = x;
    stroke.started = now;
  }
  stroke.last = now;
  const dx = x - stroke.extreme;
  if (stroke.direction && Math.sign(dx) === stroke.direction) {
    stroke.extreme = x;
  } else if (Math.abs(dx) >= stroke.travel) {
    if (stroke.direction && now - stroke.started >= 140) stroke.active = true;
    stroke.direction = Math.sign(dx);
    stroke.extreme = x;
  }
  return stroke.active ? Math.tanh(offset) : null;
}
