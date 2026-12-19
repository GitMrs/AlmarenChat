// Offsets are relative to the current clip. Horizontal values mirror about the contact.
const gestures = {
  // yaw, pitch, roll, torso, lid closure
  crown:    [ 2, -9,  5,  1, 0.72],
  hair:     [-5, -2,  9, -1, 0.18],
  forehead: [ 3, -6, -2,  1, 0.86],
  cheek:    [10, -3,  6,  2, 0.48],
  nose:     [ 2,  8, -3,  0, 0.98],
  mouth:    [ 6, -4,  3,  1, 0.36],
  chin:     [-3,  9,  4, -1, 0.22],
  neck:     [ 7, -5,  8,  2, 0.58],
  shoulder: [-9, -3, -4, -3, 0.24],
  arm:      [-7, -5,  3, -3, 0.14],
  hand:     [-8, -8,  5, -2, 0.12],
  chest:    [ 3,  3, -3,  2, 0.30],
  belly:    [ 5, -7,  4,  2, 0.46],
  hips:     [ 4, -3, -5,  4, 0.22],
  legs:     [-5, -8,  3, -2, 0.18],
  feet:     [-3,-10, -3, -1, 0.26],
};

function ease(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export function createPresence(character, random = Math.random) {
  const sunny = character === 'nari';
  return {
    sunny, random, time: 0, attention: createAttention(random),
    blinkIn: 2 + random() * 3, double: false, lidRest: 0, lastYaw: 0,
    reaction: null, pose: {}, activity: 0, pet: null,
    excitement: 0, lastTap: -Infinity,
  };
}

// Only movement builds affection. A stationary finger lets the pose relax.
export function setPetting(state, offset, cancel = false, now = state.time) {
  if (cancel) {
    state.pet = null;
    return;
  }
  if (offset === undefined) {
    if (state.pet && state.pet.released === null) state.pet.released = now;
    return;
  }
  if (!state.pet || state.pet.released !== null) {
    state.pet = { age: 0, offset, still: 0, released: null };
    state.reaction = null;
    state.excitement = 0;
  }
  state.pet.offset = offset;
  state.pet.still = 0;
}

function samplePet(state, dt, time) {
  const { pet, sunny } = state;
  pet.age += dt;
  // Slow rendering coalesces pointer moves. Never infer a pause from one long frame.
  pet.still += Math.min(dt, 0.1);
  if (pet.still > 0.65 && pet.released === null) pet.released = time;
  const release = pet.released === null ? 0 : time - pet.released;
  const strength = ease(pet.age / (sunny ? 0.52 : 0.76)) * (1 - ease((release - 0.14) / 0.78));
  const lean = strength * pet.offset;
  const nuzzle = ease((pet.age - 0.32) / 0.72) * strength;
  if (release >= 0.92) state.pet = null;
  return {
    ParamAngleX: lean * (sunny ? 8 : 6),
    ParamAngleY: strength * -4 + nuzzle * (5 + 1.4 * Math.sin(pet.age * 5)),
    ParamAngleZ: -lean * 6 + nuzzle * Math.sin(pet.age * 4) * (sunny ? 3 : 1.8),
    ParamBodyAngleX: lean * 1.7,
    ParamBodyAngleY: nuzzle * 1.2,
    ParamEyeBallY: 0.48 * (1 - ease(pet.age / 0.55)),
    ParamEyeLSmile: strength * 0.74, ParamEyeRSmile: strength * 0.74,
    ParamMouthForm: strength * (sunny ? 0.76 : 0.54),
    [sunny ? 'Param31' : 'Param39']: nuzzle * (sunny ? 0.27 : 0.6),
    closure: strength * (sunny ? 0.72 : 0.86),
  };
}

export function react(state, area, side, mood, combo, hold, now = state.time) {
  state.pet = null;
  // Keep this separate from the short voice combo window. Decay even after a hidden tab.
  state.excitement = hold ? 0 : Math.min(5, 1 + Math.max(0, state.excitement - (now - state.lastTap) * 0.65));
  state.lastTap = now;
  const level = Math.min(3, Math.floor(state.excitement - 0.45));
  if (area === 'cheek' && !hold) {
    mood = (state.sunny ? ['thinking', 'happy', 'loving', 'angry'] : ['shy', 'shy', 'surprised', 'angry'])[level];
  }
  state.reaction = {
    area, side: Math.abs(side) < 0.12 ? state.attention.side : Math.sign(side),
    mood, hold, level: Math.max(0, level), age: 0,
    duration: (state.sunny ? 1.45 : 1.9) + (hold ? 0.45 : level === 3 ? 0.72 : 0),
    gain: (state.sunny ? 1 : 0.8) * (hold ? 0.75 : 1 + Math.min(3, combo - 1) * 0.09),
  };
}

function sampleReaction(r, sunny) {
  const [yaw, pitch, roll, body, lid] = gestures[r.area] ?? gestures.shoulder;
  const t = r.age / r.duration;
  // Eyes lead, then the head turns, then the shoulders catch up.
  const head = ease(t / 0.14) * (1 - ease((t - 0.26) / 0.74)) * r.gain;
  const torso = ease((t - 0.04) / 0.21) * (1 - ease((t - 0.38) / 0.62)) * r.gain;
  const smile = ease(t / 0.22) * (1 - ease((t - 0.45) / 0.55));
  const squint = ease(t / 0.055) * (1 - ease((t - 0.07) / (lid > 0.8 ? 0.09 : 0.34)));
  const tilt = r.area === 'crown' ? 4 * Math.sin(9 * t) : 0;
  const shy = r.mood === 'shy' || (!sunny && r.area === 'cheek');
  const dodge = r.level >= 2 ? ease(t / 0.16) * (1 - ease((t - 0.52) / 0.48)) : 0;
  const protest = r.level === 3;
  const peek = protest ? ease((t - 0.5) / 0.18) * (1 - ease((t - 0.73) / 0.27)) : 0;
  const blush = shy ? Math.min(1, 0.45 + r.level * 0.27) : 0;
  return {
    ParamAngleX: ((yaw + tilt) * head * (1 - 0.55 * dodge) + dodge * (sunny ? 5 : 13)) * r.side,
    ParamAngleY: pitch * head - (shy ? 3 : 0) * torso,
    ParamAngleZ: ((roll + tilt) * head + dodge * (sunny ? 5 : -3)) * r.side,
    ParamBodyAngleX: body * torso * r.side,
    ParamBodyAngleZ: roll * torso * 0.26 * r.side,
    ParamShoulder: (r.area === 'shoulder' ? 8 : 2) * torso,
    ParamBodyAngleY: (r.area === 'shoulder' ? 3 : pitch * 0.16) * torso,
    ParamEyeBallX: -r.side * (0.25 * ease(t / 0.05) * (1 - ease(t / 0.44)) + peek * 0.56),
    ParamEyeBallY: pitch * 0.035 * head,
    ParamEyeLSmile: smile * 0.38, ParamEyeRSmile: smile * 0.38,
    cheeck_puff: sunny && protest ? dodge * 0.85 : 0,
    ParamMouthForm: smile * (protest ? -0.55 : r.mood === 'surprised' ? -0.12 : r.mood === 'happy' ? 0.6 : 0.32),
    [sunny ? 'Param31' : 'Param39']: smile * blush,
    closure: Math.max(lid * squint, !sunny && protest ? 0.94 * dodge * (1 - ease((t - 0.4) / 0.18)) : 0),
  };
}

function add(model, id, amount) {
  const index = model.paramIndex.get(id);
  if (index === undefined || !amount) return;
  const { min, max } = model.man.parameters[index];
  model.setParameter(id, Math.max(min, Math.min(max, model.params[index] + amount)));
}

// Apply after the authored pose, before physics. Never change clip time or mouth opening.
export function advancePresence(state, model, dt, { idle, focused, speaking, dragging, blink, blinking, now, signals, moodEnabled = idle, elapsed = dt }) {
  const { sunny, random } = state;
  state.time += dt;
  const t = state.time;
  const free = idle && !speaking && !dragging && !state.reaction && !state.pet;
  state.activity += (Number(free) - state.activity) * (1 - Math.exp(-dt * 6));
  const weight = state.activity * (sunny ? 1 : 0.72);
  const breath = t * (sunny ? 1.59 : 1.36) + 0.16 * Math.sin(t * 0.78);
  const sway = Math.sin(t * 0.91) + 0.4 * Math.sin(t * 1.73);
  if (idle) {
    add(model, 'ParamBreath', (0.38 + 0.31 * Math.sin(breath)) * (dragging ? 0.4 : 1));
    add(model, 'ParamBodyAngleY', 0.85 * Math.sin(breath - 0.2) * weight);
    add(model, 'ParamShoulder', 1.6 * Math.sin(breath - 0.3) * weight);
    add(model, 'ParamBodyAngleX', sway * 0.8 * weight);
    add(model, 'ParamAngleZ', (1.4 * Math.sin(t * 1.12) - sway) * weight);
    add(model, 'ParamAngleY', 1.5 * Math.sin(breath - 0.6) * weight);
  }
  advanceAttention(state.attention, dt, now ?? t, signals, free && !focused, blink,
    (id, offset, center = 0) => add(model, id, offset - center * (model.getParameter(id) ?? 0)),
    moodEnabled && !state.reaction && !state.pet, speaking);

  if (dragging) state.pet = state.reaction = null;
  const r = state.reaction;
  if (r) r.age += Math.min(elapsed, 0.12);
  const next = state.pet ? samplePet(state, elapsed, now ?? state.time) : r ? sampleReaction(r, sunny) : null;
  if (r && r.age >= r.duration) state.reaction = null;
  // Blend from the last displayed pose on repeated taps, never queue clicks.
  // Retain outgoing channels (e.g. blush) until they have faded, even when
  // the next gesture controls a different set of parameters.
  if (next || state.pose.closure !== undefined) {
    const rate = dragging ? 24 : state.pet ? 13 : next ? 40 : 18;
    const alpha = 1 - Math.exp(-elapsed * rate);
    let peak = 0;
    if (next) for (const id in next) state.pose[id] ??= 0;
    for (const id in state.pose) {
      const prev = state.pose[id];
      const value = prev + ((next?.[id] ?? 0) - prev) * alpha;
      state.pose[id] = value;
      peak = Math.max(peak, Math.abs(value));
      if (id === 'closure' || (speaking && (id === 'ParamMouthForm' || id === 'cheeck_puff'))) continue;
      add(model, id, value);
    }
    if (!next && peak < 0.001) state.pose = {};
  }

  const yaw = model.getParameter('ParamAngleX') ?? 0;
  const turning = Math.abs(yaw - state.lastYaw) > dt * 65;
  state.lastYaw = yaw;
  const closure = state.pose.closure ?? 0;
  const lids = Math.min(model.getParameter('ParamEyeLOpen') ?? 1, model.getParameter('ParamEyeROpen') ?? 1);
  state.lidRest = lids < 0.86 || blinking || closure > 0.1 ? 0 : state.lidRest + dt;
  if (blink && closure > 0) {
    for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) add(model, id, -closure * (model.getParameter(id) ?? 1));
  }
  if (!blink || blinking || dt <= 0) return false;
  state.blinkIn -= dt;
  if (turning && state.blinkIn < 0.75) state.blinkIn = 0;
  if (state.blinkIn > 0 || state.lidRest < (state.double ? 0.1 : 0.35)) return false;
  state.double = !state.double && random() < (sunny ? 0.15 : 0.09);
  state.blinkIn = state.double ? 0.18 : 2.3 + random() * 3.2;
  return true;
}

// A local, interruptible layer over the current clip. Times are monotonic seconds.
export function createAttention(random = Math.random) {
  return { random, quiet: 0, next: 8 + random() * 5, step: 0, side: 1,
    action: '', age: 0, duration: 0, lastRest: '', listening: 0, smile: 0,
    seenReturn: -Infinity, greeted: -Infinity, channels: new Map() };
}

const neutral = { returnedAt: -Infinity, typingUntil: 0, warmUntil: 0, pressed: false, hidden: false };

// Keep the outgoing local pose separate from authored clips, touch recoil and lip sync.
// Blend both additive offsets and gaze centering, including when a gesture is interrupted.
export function advanceAttention(s, dt, now, signals = neutral, available, blink, apply,
  moodEnabled = available, speaking = false) {
  const target = (id, offset, center = 0) => {
    let channel = s.channels.get(id);
    if (!channel) {
      channel = { value: 0, center: 0, target: 0, weight: 0 };
      s.channels.set(id, channel);
    }
    channel.target += offset;
    channel.weight = Math.max(channel.weight, center);
  };
  const mood = moodEnabled && !signals.hidden && now < signals.moodUntil ? signals.mood : '';
  const amount = mood ? ease((signals.moodUntil - now) / 6) : 0;
  const subdued = mood === 'sad' || mood === 'angry' || mood === 'thinking';
  sampleAttention(s, dt, now, signals, available, blink, target, subdued);
  if (amount) {
    const warm = mood === 'happy' || mood === 'loving' || mood === 'shy';
    if (warm) {
      target('ParamEyeLSmile', 0.26 * amount);
      target('ParamEyeRSmile', 0.26 * amount);
      target('ParamMouthForm', (mood === 'happy' ? 0.32 : 0.21) * amount);
    }
    if (available && !signals.pressed) {
      if (mood === 'shy' || mood === 'sad') {
        target('ParamAngleY', -3.5 * amount);
        target('ParamEyeBallY', -0.18 * amount);
      }
      if (mood === 'shy' || mood === 'thinking') target('ParamAngleZ', 3.5 * amount);
      if (mood === 'loving') target('ParamAngleZ', -2.5 * amount);
      if (mood === 'angry') target('ParamAngleX', -4 * amount);
      if (mood === 'surprised') target('ParamAngleY', 3 * amount);
    }
    if (mood === 'angry' || mood === 'sad') target('ParamMouthForm', -0.16 * amount);
  }
  for (const [id, c] of s.channels) {
    const eyes = id.startsWith('ParamEyeBall');
    const alpha = 1 - Math.exp(-dt * (eyes ? 32 : available ? 10 : 17));
    c.value += (c.target - c.value) * alpha;
    c.center += (c.weight - c.center) * alpha;
    c.target = c.weight = 0;
    if (Math.abs(c.value) + c.center < 0.0001) {
      s.channels.delete(id);
      continue;
    }
    if (id === 'ParamMouthForm' && (speaking || !available)) continue;
    if (!blink && id.endsWith('Open')) continue;
    apply(id, c.value, c.center);
  }
}

function sampleAttention(s, dt, now, signals, available, blink, apply, subdued) {
  const returned = signals.returnedAt > s.seenReturn;
  s.seenReturn = signals.returnedAt;
  const typing = signals.typingUntil > now;
  const resetQuiet = () => {
    if (s.quiet) s.next = 8 + s.random() * 5;
    s.step = s.quiet = 0;
    s.action = '';
  };
  if (!available || signals.pressed || signals.hidden) {
    resetQuiet();
    s.listening = s.smile = 0;
    return;
  }
  if (typing || returned) resetQuiet();
  if (returned && !typing && now - signals.returnedAt < 2 && now - s.greeted >= 90) {
    s.greeted = now;
    s.action = 'welcome';
    s.duration = 2.5;
    s.age = 0;
  }
  if (!typing && !s.action) {
    s.quiet += dt;
    if (s.quiet >= s.next) {
      s.side = s.random() < 0.5 ? -1 : 1;
      s.age = 0;
      if (s.step === 0) {
        s.action = 'glance';
        s.duration = 2;
        s.next = s.quiet + 15 + s.random() * 9;
      } else if (s.step === 1) {
        s.action = 'attend';
        s.duration = 3.2;
        s.next = s.quiet + 22 + s.random() * 13;
      } else {
        s.action = blink && (s.lastRest === 'stretch' || (!s.lastRest && s.random() < 0.5)) ? 'rest' : 'stretch';
        s.lastRest = s.action;
        s.duration = 4.2;
        s.next = s.quiet + 12 + s.random() * 10;
      }
      s.step = (s.step + 1) % 3;
    }
  }
  s.listening += (Number(typing) - s.listening) * (1 - Math.exp(-dt * (typing ? 6 : 3)));
  const warm = Math.max(0, Math.min(1, (signals.warmUntil - now) / 3));
  s.smile += (warm - s.smile) * (1 - Math.exp(-dt * 3));
  const { action, side } = s;
  s.age += dt;
  const t = action ? s.age / s.duration : 0;
  const pose = action ? ease(t / 0.3) * ease((1 - t) / 0.4) : 0;
  if (action && t >= 1) s.action = '';
  const welcome = action === 'welcome' ? pose : 0;
  const attention = s.listening + (action === 'attend' ? pose : welcome);
  const smile = Math.min(1, s.smile + (subdued ? 0 : welcome + attention * 0.25));
  if (action === 'glance') {
    apply('ParamEyeBallX', side * 0.48 * ease(t / 0.12) * ease((1 - t) / 0.46));
    apply('ParamAngleX', side * (subdued ? 3 : 6) * pose);
  } else if (action === 'rest') {
    if (blink) for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) apply(id, -pose);
    apply('ParamAngleY', -7 * pose);
    apply('ParamAngleZ', side * 5 * pose);
  } else if (action === 'stretch') {
    apply('ParamBodyAngleY', 4 * pose);
    apply('ParamShoulder', 6 * pose);
    apply('ParamAngleY', 9 * pose);
    apply('ParamAngleZ', side * 7 * pose * Math.sin(t * Math.PI * 2));
  }
  if (attention > 0.001) {
    apply('ParamEyeBallX', 0, attention);
    apply('ParamAngleX', 0, attention * 0.7);
    const nod = welcome * 4 * Math.sin(t * 2 * Math.PI);
    apply('ParamAngleY', attention * 3 + nod);
    apply('ParamAngleZ', side * 5 * attention);
    apply('ParamEyeBallY', -0.12 * s.listening, attention);
    apply('ParamBodyAngleY', 1.5 * attention);
  }
  if (smile > 0.001) {
    apply('ParamEyeLSmile', smile * 0.45);
    apply('ParamEyeRSmile', smile * 0.45);
    apply('ParamMouthForm', smile * 0.45);
  }
}

// Cubism has already applied focus.x/y to the pupils. Add only the difference.
export function advanceGaze(eyes, focus, dt, apply) {
  const alpha = 1 - Math.exp(-dt * 24);
  if (!Number.isFinite(focus.targetX) || !Number.isFinite(focus.targetY)) return;
  eyes.x += (focus.targetX - eyes.x) * alpha;
  eyes.y += (focus.targetY - eyes.y) * alpha;
  apply('ParamEyeBallX', (eyes.x - focus.x) * 0.65);
  apply('ParamEyeBallY', (eyes.y - focus.y) * 0.65);
}
