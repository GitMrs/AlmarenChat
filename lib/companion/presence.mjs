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
  const nextGesture = () => (sunny ? 14 : 19) + random() * 10;
  return {
    sunny, random, nextGesture, time: 0, quiet: 0, gestureAt: nextGesture(),
    glanceAt: 3 + random() * 4, glance: 0, glanceSide: 1, gesture: 0,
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
    area, side: Math.abs(side) < 0.12 ? state.glanceSide : Math.sign(side),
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
export function advancePresence(state, model, dt, { idle, focused, speaking, dragging, blink, blinking, now, elapsed = dt }) {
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
  if (!free || focused) {
    if (state.quiet) {
      state.gestureAt = state.nextGesture();
      state.glanceAt = 3 + random() * 4;
    }
    state.quiet = 0;
  } else {
    state.quiet += dt;
    if (state.quiet >= state.gestureAt) {
      state.gesture = 2.5;
      state.gestureAt = state.quiet + state.nextGesture();
      state.glanceAt = state.quiet + 4;
    } else if (state.quiet >= state.glanceAt) {
      state.glance = 1.2;
      state.glanceSide = random() < 0.5 ? -1 : 1;
      state.glanceAt = state.quiet + 4 + random() * 5;
    }
  }
  const decay = free && !focused ? dt : dt * 12;
  state.glance = Math.max(0, state.glance - decay);
  state.gesture = Math.max(0, state.gesture - decay);
  const glance = ease((1.2 - state.glance) / 0.14) * ease(state.glance / 0.45) * state.glanceSide;
  const beat = Math.sin(Math.PI * state.gesture / 2.5) ** 2 * weight;
  add(model, 'ParamEyeBallX', glance * 0.35 * weight);
  add(model, 'ParamAngleX', (glance * weight * 2.4 + beat * 5 * state.glanceSide));
  add(model, 'ParamAngleZ', beat * (sunny ? 6 : -5) * state.glanceSide);
  add(model, 'ParamAngleY', beat * (sunny ? 4 * Math.sin(state.gesture * 5) : -5));
  if (!speaking) add(model, 'ParamMouthForm', beat * 0.34);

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
