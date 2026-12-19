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
    reaction: null, pose: {}, activity: 0,
  };
}

export function react(state, area, side, mood, combo, hold) {
  state.reaction = {
    area, side: Math.abs(side) < 0.12 ? state.glanceSide : Math.sign(side),
    mood, hold, age: 0, duration: (state.sunny ? 1.45 : 1.9) + (hold ? 0.45 : 0),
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
  const shy = r.mood === 'shy' || r.area === 'cheek';
  return {
    ParamAngleX: (yaw + tilt) * head * r.side,
    ParamAngleY: pitch * head - (shy ? 3 : 0) * torso,
    ParamAngleZ: (roll + tilt) * head * r.side,
    ParamBodyAngleX: body * torso * r.side,
    ParamBodyAngleZ: roll * torso * 0.26 * r.side,
    ParamShoulder: (r.area === 'shoulder' ? 8 : 2) * torso,
    ParamBodyAngleY: (r.area === 'shoulder' ? 3 : pitch * 0.16) * torso,
    ParamEyeBallX: -r.side * 0.25 * ease(t / 0.05) * (1 - ease(t / 0.44)),
    ParamEyeBallY: pitch * 0.035 * head,
    ParamEyeLSmile: smile * 0.38, ParamEyeRSmile: smile * 0.38,
    ParamMouthForm: smile * (r.mood === 'surprised' ? -0.12 : r.mood === 'happy' ? 0.6 : 0.32),
    [sunny ? 'Param31' : 'Param39']: shy ? smile * 0.85 : 0,
    closure: lid * squint,
  };
}

function add(model, id, amount) {
  const index = model.paramIndex.get(id);
  if (index === undefined || !amount) return;
  const { min, max } = model.man.parameters[index];
  model.setParameter(id, Math.max(min, Math.min(max, model.params[index] + amount)));
}

// Apply after the authored pose, before physics. Never change clip time or mouth opening.
export function advancePresence(state, model, dt, { idle, focused, speaking, dragging, blink, blinking }) {
  const { sunny, random } = state;
  state.time += dt;
  const t = state.time;
  const free = idle && !speaking && !dragging && !state.reaction;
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

  if (dragging) state.reaction = null;
  const r = state.reaction;
  if (r) r.age += dt;
  const next = r ? sampleReaction(r, sunny) : null;
  if (r && r.age >= r.duration) state.reaction = null;
  // Blend from the last displayed pose on repeated taps, never queue clicks.
  if (next || state.pose.closure !== undefined) {
    const alpha = 1 - Math.exp(-dt * (dragging ? 24 : 40));
    for (const id of Object.keys(next ?? state.pose)) {
      const prev = state.pose[id] ?? 0;
      const value = prev + ((next?.[id] ?? 0) - prev) * alpha;
      state.pose[id] = value;
      if (id !== 'closure' && !(speaking && id === 'ParamMouthForm')) add(model, id, value);
    }
    if (!next && !dragging) state.pose = {};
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
