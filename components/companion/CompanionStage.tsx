'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { KoroModel, type KoroRig } from '@/lib/companion/vendor/koro-core.js';
import type { CompanionCharacter, CompanionExpression } from '@/lib/companion/catalog';
import { CubismStage } from './CubismStage';
import {
  advancePlayback,
  applyMotion,
  blendSnapshot,
  advanceLookAt,
  applyLookAt,
  createLookAtState,
  type CompanionMotion,
  type LookAtState,
} from '@/lib/companion/motion';
import { PhysicsPlayer, type CompanionPhysics } from '@/lib/companion/physics';
import { createPresence, advancePresence, setPetting, react as reactToContact } from '@/lib/companion/presence.mjs';
import { hitCharacter, contactAt, eyeLocator } from '@/lib/companion/touch-hit.mjs';
import { sampleTouchFeedback, dragTarget, stepFollow, TOUCH_DRAG_SLOP } from '@/lib/companion/touch-feedback.mjs';

export type FramingMode = 'auto' | 'closeup' | 'half' | 'full';
export type TouchRegion = 'head' | 'face' | 'body';

export interface StageSnapshot {
  time: number;
  duration: number;
  fps: number;
  meshes: number;
}

export interface TouchContact {
  area: string;
  region: TouchRegion;
  side: number;
  lift: number;
  centerX?: number;
  eyeSpacing?: number;
}

interface Attention {
  background?: boolean;
  x: number;
  y: number;
  until: number;
}

export interface StageHandle {
  restart(): void;
  reset(): void;
  seek(time: number): void;
  blink(durationSec?: number): void;
  speak(durationMs?: number): void;
  stopSpeaking(): void;
  setParameter(id: string, value: number): void;
  getParameter(id: string): number | undefined;
  hitTest?(clientX: number, clientY: number): TouchRegion | null;
  contact?(x: number, y: number): TouchContact | null;
  focusBackground?(x: number, y: number, duration: number): void;
  follow?(x: number, y: number, duration: number, dx?: number, dy?: number, pet?: number): void;
  reactToTouch?(area: string, side: number, mood: string, combo: number, hold: boolean): void;
  touch?(region: TouchRegion, side?: number, strength?: number, lift?: number): void;
}

export interface StageProps {
  character: CompanionCharacter;
  motionId: string;
  expressionId: string;
  playing: boolean;
  loop: boolean;
  speed: number;
  zoom: number;
  focusOffsetY?: number;
  framingMode?: FramingMode;
  autoBlink: boolean;
  lookAt?: boolean;
  sceneGestures?: boolean;
  idlePresence?: boolean;
  presenceSignals?: {
    mood: string; moodUntil: number;
    typingUntil: number; returnedAt: number; warmUntil: number; pressed: boolean; hidden: boolean;
  };
  speaking?: boolean;
  customMotion?: CompanionMotion | null;
  seekTime?: number;
  paramOverrides?: Record<string, number>;
  onReady(): void;
  onError(message: string): void;
  onEnded(): void;
  onMotionLoading(loading: boolean): void;
  onSnapshot(snapshot: StageSnapshot): void;
}

interface BlinkState {
  openness: number;
  phase: 'idle' | 'closing' | 'holding' | 'opening';
  holdRemaining: number;
  queued: number;
}

function createBlinkState(): BlinkState {
  return {
    openness: 1,
    phase: 'idle',
    holdRemaining: 0,
    queued: 0,
  };
}

function triggerBlink(state: BlinkState) {
  if (state.phase === 'idle') {
    state.phase = 'closing';
    state.holdRemaining = 0.055;
  } else if (state.phase === 'opening') {
    state.phase = 'closing';
    state.holdRemaining = 0.045;
    state.queued = Math.min(state.queued + 1, 3);
  } else {
    state.queued = Math.min(state.queued + 1, 3);
    state.holdRemaining = Math.max(state.holdRemaining, 0.045);
  }
}

function updateBlink(state: BlinkState, delta: number): number {
  if (state.phase === 'idle') {
    return 1;
  }

  const isRapid = state.queued > 0;
  const closeRate = isRapid ? 32.0 : 25.0;
  const openRate = isRapid ? 16.0 : 12.0;
  const nextHold = isRapid ? 0.040 : 0.050;

  if (state.phase === 'closing') {
    state.openness = Math.max(0, state.openness - delta * closeRate);
    if (state.openness <= 0) {
      state.openness = 0;
      state.phase = 'holding';
    }
  } else if (state.phase === 'holding') {
    state.holdRemaining -= delta;
    state.openness = 0;
    if (state.holdRemaining <= 0) {
      state.phase = 'opening';
    }
  } else if (state.phase === 'opening') {
    state.openness = Math.min(1, state.openness + delta * openRate);
    if (state.openness >= 1) {
      state.openness = 1;
      if (state.queued > 0) {
        state.queued--;
        state.phase = 'closing';
        state.holdRemaining = nextHold;
      } else {
        state.phase = 'idle';
      }
    }
  }

  return state.openness;
}

function takeSnapshot(model: KoroModel, basePose?: Float32Array): Float32Array {
  if (basePose) return basePose.slice();
  const snapshot = new Float32Array(model.params);
  for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) {
    const idx = model.paramIndex.get(id);
    if (idx !== undefined) snapshot[idx] = 1.0;
  }
  for (const id of ['ParamMouthOpenY']) {
    const idx = model.paramIndex.get(id);
    if (idx !== undefined) snapshot[idx] = 0.0;
  }
  return snapshot;
}

interface StageRuntime {
  model: KoroModel | null;
  motion: CompanionMotion | null;
  expression: CompanionExpression | null;
  time: number;
  elapsed: number;
  blink: BlinkState;
  lastAutoBlinkAt: number;
  resting: boolean;
  settlePhysics?: boolean;
  blendSnapshot: Float32Array | null;
  basePose?: Float32Array;
  blendDuration: number;
  blendProgress: number;
  lookAt: LookAtState;
  isDragging?: boolean;
  eyes: LookAtState;
  attention?: Attention;
  presence?: ReturnType<typeof createPresence>;
  contact?: StageHandle['contact'];
  speakingTime: number;
  mouthOpen: number;
  manualSpeakUntil: number;
  endedFired: boolean;
  uncompressedHeight?: number;
  cameraHalfHeight?: number;
  cameraCenterY?: number;
  hitTest?: (clientX: number, clientY: number) => TouchRegion | null;
  touchPulse?: { age: number; region: TouchRegion; side: number; lift: number; strength: number };
}

const resourceJsonCache = new Map<string, any>();

function resolveResourceUrl(character: CompanionCharacter, path: string): string {
  if (path.startsWith('/') || path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  return `${character.modelRoot}/${path}`;
}

async function resource(character: CompanionCharacter, path: string, signal: AbortSignal) {
  const url = resolveResourceUrl(character, path);
  let response = await fetch(url, { signal });
  if (!response.ok && character.modelRoot.startsWith('/companion/skins/')) {
    const fallbackUrl = `/companion/models/${character.id}/${path}`;
    try {
      const fallback = await fetch(fallbackUrl, { signal });
      if (fallback.ok) response = fallback;
    } catch {
      // ignore fallback error and throw original status below
    }
  }
  if (!response.ok) throw new Error(`模型资源加载失败（${response.status}）: ${path}`);
  return response;
}

async function cachedJsonResource<T = any>(character: CompanionCharacter, path: string, signal: AbortSignal): Promise<T> {
  const primaryUrl = resolveResourceUrl(character, path);
  if (resourceJsonCache.has(primaryUrl)) {
    return resourceJsonCache.get(primaryUrl) as T;
  }
  let response = await fetch(primaryUrl, { signal });
  let cacheKey = primaryUrl;
  if (!response.ok && character.modelRoot.startsWith('/companion/skins/')) {
    const fallbackUrl = `/companion/models/${character.id}/${path}`;
    if (resourceJsonCache.has(fallbackUrl)) {
      return resourceJsonCache.get(fallbackUrl) as T;
    }
    try {
      const fallback = await fetch(fallbackUrl, { signal });
      if (fallback.ok) {
        response = fallback;
        cacheKey = fallbackUrl;
      }
    } catch {
      // ignore fallback error and throw original status below
    }
  }
  if (!response.ok) throw new Error(`模型资源加载失败（${response.status}）: ${path}`);
  const data = await response.json();
  resourceJsonCache.set(cacheKey, data);
  return data as T;
}

function projectionFor(model: KoroModel) {
  let minimumX = Infinity;
  let maximumX = -Infinity;
  let minimumY = Infinity;
  let maximumY = -Infinity;
  for (const mesh of model.man.art_meshes) {
    if (mesh._opacity <= 0.001) continue;
    for (let index = 0; index < mesh._world.length; index += 2) {
      minimumX = Math.min(minimumX, mesh._world[index]);
      maximumX = Math.max(maximumX, mesh._world[index]);
      minimumY = Math.min(minimumY, mesh._world[index + 1]);
      maximumY = Math.max(maximumY, mesh._world[index + 1]);
    }
  }
  if (![minimumX, maximumX, minimumY, maximumY].every(Number.isFinite) || minimumX >= maximumX || minimumY >= maximumY) {
    throw new Error('模型的显示范围无效');
  }
  return { minimumX, maximumX, minimumY, maximumY };
}

const KoroStage = forwardRef<StageHandle, StageProps>(function KoroStage(props, ref) {
  const { character } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const options = useRef(props);
  options.current = props;
  const runtime = useRef<StageRuntime>({
    model: null,
    motion: null,
    expression: null,
    time: 0,
    elapsed: 0,
    blink: createBlinkState(),
    lastAutoBlinkAt: 0,
    resting: false,
    blendSnapshot: null,
    blendDuration: 0.45,
    blendProgress: 1,
    lookAt: createLookAtState(),
    eyes: createLookAtState(),
    speakingTime: 0,
    mouthOpen: 0,
    manualSpeakUntil: -Infinity,
    endedFired: false,
  });
  const [ready, setReady] = useState(false);

  useImperativeHandle(ref, () => ({
    restart() {
      if (runtime.current.model) {
        runtime.current.blendSnapshot = takeSnapshot(runtime.current.model, runtime.current.basePose);
        runtime.current.blendDuration = 0.35;
        runtime.current.blendProgress = 0;
      }
      runtime.current.time = 0;
      runtime.current.resting = false;
      runtime.current.settlePhysics = true;
      runtime.current.endedFired = false;
    },
    reset() {
      if (runtime.current.model) {
        runtime.current.blendSnapshot = takeSnapshot(runtime.current.model, runtime.current.basePose);
        runtime.current.blendDuration = 0.45;
        runtime.current.blendProgress = 0;
      }
      runtime.current.time = 0;
      runtime.current.elapsed = 0;
      runtime.current.blink = createBlinkState();
      runtime.current.lastAutoBlinkAt = 0;
      runtime.current.speakingTime = 0;
      runtime.current.mouthOpen = 0;
      runtime.current.manualSpeakUntil = -Infinity;
      runtime.current.resting = true;
      runtime.current.settlePhysics = true;
      runtime.current.endedFired = false;
    },
    seek(time) {
      runtime.current.blendSnapshot = null;
      runtime.current.time = Math.max(0, Math.min(runtime.current.motion?.Meta.Duration ?? 0, time));
      runtime.current.resting = false;
      runtime.current.settlePhysics = true;
      runtime.current.endedFired = false;
    },
    blink(_durationSec?: number) {
      triggerBlink(runtime.current.blink);
    },
    speak(durationMs = 2200) {
      runtime.current.manualSpeakUntil = performance.now() + durationMs;
    },
    stopSpeaking() {
      runtime.current.manualSpeakUntil = -Infinity;
      runtime.current.speakingTime = 0;
    },
    setParameter(id: string, value: number) {
      runtime.current.model?.setParameter(id, value);
    },
    getParameter(id: string) {
      return runtime.current.model?.getParameter(id);
    },
    hitTest(clientX: number, clientY: number) {
      return runtime.current.hitTest?.(clientX, clientY) ?? null;
    },
    contact(x, y) {
      return runtime.current.contact?.(x, y) ?? null;
    },
    focusBackground(x, y, duration) {
      const state = runtime.current;
      if (!duration) {
        if (state.attention?.background) state.attention.until = 0;
        return;
      }
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return;
      state.attention = {
        background: true, until: performance.now() + duration,
        x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height,
      };
    },
    follow(x, y, duration, dx, dy, pet) {
      const state = runtime.current;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return;
      state.attention = duration > 0 ? {
        x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height,
        until: performance.now() + duration,
      } : undefined;
      state.isDragging = dx !== undefined;
      if (state.isDragging || pet !== undefined) state.touchPulse = undefined;
      if (state.presence) setPetting(state.presence, pet, duration === 0 || state.isDragging, performance.now() / 1000);
      Object.assign(state.lookAt, dragTarget(dx ?? 0, dy ?? 0, rect.width, rect.height));
    },
    reactToTouch(area, side, mood, combo, hold) {
      const state = runtime.current;
      if (state.presence && !state.isDragging) reactToContact(state.presence, area, side, mood, combo, hold, performance.now() / 1000);
    },
    touch(region: TouchRegion, side = 1, strength = 1, lift = -1) {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      runtime.current.touchPulse = { age: 0, region, side, lift, strength: Math.min(1.4, strength) };
    },
  }), []);

  useEffect(() => {
    if (props.customMotion !== undefined) {
      if (props.customMotion) {
        runtime.current.motion = props.customMotion;
        runtime.current.time = props.seekTime ?? 0;
        runtime.current.resting = false;
        runtime.current.endedFired = false;
      } else {
        runtime.current.motion = null;
        runtime.current.endedFired = false;
      }
      options.current.onMotionLoading(false);
      return;
    }

    if (!props.motionId) {
      runtime.current.motion = null;
      runtime.current.endedFired = false;
      options.current.onMotionLoading(false);
      return;
    }

    const controller = new AbortController();
    options.current.onMotionLoading(true);
    const assetFolder = character.assetDir ?? (character.rig ? character.rig.split('/')[0] : character.name);
    const motionPath = character.motions.find(motion => motion.id === props.motionId)?.path
      ?? `${assetFolder}/motions/${props.motionId}.komo.json`;
    cachedJsonResource<CompanionMotion>(character, motionPath, controller.signal)
      .then((motion: CompanionMotion) => {
        if (controller.signal.aborted) return;
        if (motion.Version !== 3 || !(motion.Meta?.Duration > 0) || !Array.isArray(motion.Curves)) throw new Error('动作格式无效');
        if (runtime.current.model) {
          runtime.current.blendSnapshot = takeSnapshot(runtime.current.model, runtime.current.basePose);
          const fadeInTime = typeof motion.Meta?.FadeInTime === 'number' && motion.Meta.FadeInTime > 0
            ? Math.min(Math.max(motion.Meta.FadeInTime, 0.25), 0.6)
            : 0.45;
          runtime.current.blendDuration = fadeInTime;
          runtime.current.blendProgress = 0;
        }
        runtime.current.motion = motion;
        runtime.current.time = props.seekTime ?? 0;
        runtime.current.resting = false;
        runtime.current.endedFired = false;
        options.current.onMotionLoading(false);
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          options.current.onMotionLoading(false);
          options.current.onError(error instanceof Error ? error.message : '动作加载失败');
        }
      });
    return () => controller.abort();
  }, [character, props.motionId, props.customMotion]);

  useEffect(() => {
    const controller = new AbortController();
    const assetFolder = character.assetDir ?? (character.rig ? character.rig.split('/')[0] : character.name);
    if (props.expressionId) {
      cachedJsonResource<CompanionExpression>(character, `${assetFolder}/expressions/${props.expressionId}.koexp.json`, controller.signal)
        .then((expression: CompanionExpression) => {
          if (!controller.signal.aborted) {
            if (runtime.current.model) {
              runtime.current.blendSnapshot = takeSnapshot(runtime.current.model, runtime.current.basePose);
              runtime.current.blendDuration = 0.35;
              runtime.current.blendProgress = 0;
            }
            runtime.current.expression = expression;
          }
        })
        .catch(error => {
          if (!controller.signal.aborted) options.current.onError(error instanceof Error ? error.message : '表情加载失败');
        });
    } else {
      if (runtime.current.model) {
        runtime.current.blendSnapshot = takeSnapshot(runtime.current.model, runtime.current.basePose);
        runtime.current.blendDuration = 0.35;
        runtime.current.blendProgress = 0;
      }
      runtime.current.expression = null;
    }
    return () => controller.abort();
  }, [character, props.expressionId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) {
      options.current.onError('当前浏览器无法启用 WebGL2，请开启硬件加速后重试。');
      return;
    }

    const controller = new AbortController();
    const textures: WebGLTexture[] = [];
    let model: KoroModel | null = null;
    let animationFrame = 0;
    let lastFrame = 0;
    let snapshotAt = 0;
    let frameCount = 0;
    let active = true;
    let firstFrame = true;

    const fail = (error: unknown) => {
      if (active && !controller.signal.aborted) options.current.onError(error instanceof Error ? error.message : '模型播放失败');
    };
    const contextLost = (event: Event) => {
      event.preventDefault();
      cancelAnimationFrame(animationFrame);
      fail(new Error('图形上下文已中断，点击重新加载即可恢复。'));
    };
    canvas.addEventListener('webglcontextlost', contextLost);

    let isPointerDown = false;
    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let cachedRect: DOMRect | null = null;

    const onPointerDown = (event: PointerEvent) => {
      if (!canvas || !active) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      if (['nari', 'yume'].includes(character.id) && !runtime.current.hitTest?.(event.clientX, event.clientY)) return;
      isPointerDown = true;
      isDragging = false;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      cachedRect = canvas.getBoundingClientRect();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!canvas || !active || !isPointerDown) return;
      if (!isDragging) {
        const dist = Math.hypot(event.clientX - dragStartX, event.clientY - dragStartY);
        if (dist >= (['nari', 'yume'].includes(character.id) ? TOUCH_DRAG_SLOP : 6)) {
          isDragging = true;
          runtime.current.isDragging = true;
        }
      }
      if (isDragging) {
        const rect = cachedRect || canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const aspect = rect.width / rect.height;
        const settings = options.current;
        const isCloseup = settings.framingMode === 'closeup' || (settings.framingMode !== 'half' && settings.framingMode !== 'full' && aspect < 0.65);
        const baseHeadRatio = isCloseup ? 0.28 : 0.38;
        const headCenterRatio = Math.max(0.1, Math.min(0.9, baseHeadRatio - (settings.focusOffsetY ?? 0) * 0.22));
        const headCenterX = rect.left + rect.width / 2;
        const headCenterY = rect.top + rect.height * headCenterRatio;
        const rx = (event.clientX - headCenterX) / (rect.width * 0.45);
        const ry = -(event.clientY - headCenterY) / (rect.height * 0.35);
        runtime.current.lookAt.targetX = Math.max(-1, Math.min(1, rx));
        runtime.current.lookAt.targetY = Math.max(-1, Math.min(1, ry));
      }
    };

    const onPointerUp = () => {
      cachedRect = null;
      if (isPointerDown) {
        isPointerDown = false;
        isDragging = false;
        runtime.current.isDragging = false;
        runtime.current.lookAt.targetX = 0;
        runtime.current.lookAt.targetY = 0;
      }
    };

    // The companion scene already owns pointer capture, hold and drag classification.
    if (!options.current.sceneGestures) {
      canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerUp, { passive: true });
      window.addEventListener('pointercancel', onPointerUp, { passive: true });
      window.addEventListener('blur', onPointerUp);
    }

    const resize = () => {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
      const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const load = async () => {
      if (!character.rig || !character.binary || !character.tuning || !character.textures) {
        throw new Error('Koro 格式模型缺少必要的资产配置');
      }
      const [rig, binary, tuning, pose, physicsData] = await Promise.all([
        resource(character, character.rig, controller.signal).then(response => response.json()) as Promise<KoroRig>,
        resource(character, character.binary, controller.signal).then(response => response.arrayBuffer()),
        resource(character, character.tuning, controller.signal).then(response => response.json()),
        character.pose ? resource(character, character.pose, controller.signal).then(response => response.json()) : null,
        character.physics ? resource(character, character.physics, controller.signal).then(response => response.json()) as Promise<CompanionPhysics> : null,
      ]);
      if (rig.format !== 'korig/1') throw new Error('模型格式不受支持');
      for (const texturePath of character.textures) {
        const response = await resource(character, texturePath, controller.signal);
        const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'premultiply' });
        try {
          if (!active) return;
          const texture = gl.createTexture();
          if (!texture) throw new Error('无法分配贴图');
          textures.push(texture);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        } finally {
          bitmap.close();
        }
      }
      if (!active) return;
      model = new KoroModel(gl, rig, binary, textures);
      runtime.current.model = model;
      model.applyTuning(tuning);
      if (pose) model.applyPose(pose);
      if (character.nativeDefaults) {
        for (const [id, value] of Object.entries(character.nativeDefaults)) {
          if (Number.isFinite(value)) model.setParameter(id, value);
        }
      }
      const physics = physicsData ? new PhysicsPlayer(physicsData, character.physicsWindSettings) : null;
      if (physics) physics.settle(model);
      runtime.current.settlePhysics = true;
      const basePartOpacity = new Float32Array(model.partOpacity);
      model.update();
      const bounds = projectionFor(model);
      const projection = new Float32Array(16);
      projection[10] = projection[15] = 1;
      const hitProjection = new Float32Array(16);
      if (options.current.sceneGestures) {
        runtime.current.presence = createPresence(character.id);
        runtime.current.basePose = new Float32Array(model.params);
      }
      const locateEyes = eyeLocator(character.id, model.man.art_meshes, bounds);
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      runtime.current.contact = (clientX, clientY) => {
        const rect = canvas.getBoundingClientRect();
        if (!active || !rect.width || !rect.height) return null;
        const point = { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
        const eyes = locateEyes();
        const hit = contactAt(point, hitProjection, bounds, model!.man.art_meshes, eyes) as TouchContact | null;
        if (hit?.region === 'head') {
          hit.centerX = rect.left + (1 + hitProjection[0] * eyes.x + hitProjection[12]) * rect.width / 2;
          hit.eyeSpacing = Math.abs(hitProjection[0] * eyes.spacing) * rect.width / 2;
        }
        return hit;
      };
      runtime.current.hitTest = (clientX, clientY) => {
        if (options.current.sceneGestures) return runtime.current.contact?.(clientX, clientY)?.region ?? null;
        const rect = canvas.getBoundingClientRect();
        if (!active || !rect.width || !rect.height) return null;
        return hitCharacter({ x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height }, hitProjection, bounds, model!.man.art_meshes);
      };

      const frame = (now: number) => {
        if (!active || !model || gl.isContextLost()) return;
        if (document.hidden) {
          lastFrame = now;
          animationFrame = requestAnimationFrame(frame);
          return;
        }
        // Physics needs bounded steps, but touch release must not stall on slow devices.
        const elapsed = lastFrame ? Math.max(0, (now - lastFrame) / 1000) : 0;
        const delta = Math.min(elapsed, 0.05);
        lastFrame = now;
        const settings = options.current;
        const state = runtime.current;
        try {
          model.man.parameters.forEach((parameter, index) => { model!.params[index] = parameter.default; });
          model.partOpacity.set(basePartOpacity);
          if (settings.seekTime !== undefined && !settings.playing) {
            state.time = settings.seekTime;
          }
          if (settings.playing && state.motion) {
            state.resting = false;
            state.elapsed += delta * settings.speed;
            const next = advancePlayback(state.time, delta * settings.speed, state.motion.Meta.Duration, settings.loop);
            state.time = next.time;
            if (next.ended) {
              if (!state.endedFired) {
                state.endedFired = true;
                settings.onEnded();
              }
            } else {
              state.endedFired = false;
            }
          }
          if (state.motion && !state.resting) applyMotion(model, state.motion, state.time);
          if (settings.paramOverrides) {
            for (const [id, value] of Object.entries(settings.paramOverrides)) {
              model.setParameter(id, value);
            }
          }
          for (const parameter of state.expression?.params ?? []) {
            const previous = model.getParameter(parameter.id);
            if (previous === undefined) continue;
            const value = parameter.blend === 'Overwrite' ? parameter.value
              : parameter.blend === 'Multiply' ? previous * parameter.value : previous + parameter.value;
            model.setParameter(parameter.id, value);
          }
          if (state.blendSnapshot && state.blendProgress < 1) {
            state.blendProgress = Math.min(1, state.blendProgress + (delta * (settings.speed || 1)) / (state.blendDuration || 0.45));
            blendSnapshot(model.params, state.blendSnapshot, state.blendProgress);
            if (state.blendProgress >= 1) {
              state.blendSnapshot = null;
            }
          }
          // Blend only the authored pose. Gaze, lip sync and contact are applied once below.
          state.basePose?.set(model.params);
          const isSpeaking = Boolean(settings.speaking || (settings.speaking !== false && now < state.manualSpeakUntil));
          if (state.presence && !reduced?.matches) {
            const shouldBlink = advancePresence(state.presence, model, delta, {
              now: now / 1000, elapsed,
              idle: settings.idlePresence && settings.playing,
              signals: settings.presenceSignals,
              moodEnabled: settings.idlePresence && settings.playing && !state.isDragging,
              focused: state.attention?.until > now,
              speaking: isSpeaking,
              dragging: state.isDragging,
              blink: settings.autoBlink,
              blinking: state.blink.phase !== 'idle',
            });
            if (shouldBlink) triggerBlink(state.blink);
          } else if (settings.autoBlink && state.blink.phase === 'idle' && state.elapsed - state.lastAutoBlinkAt > 4.5) {
            state.lastAutoBlinkAt = state.elapsed;
            triggerBlink(state.blink);
          }

          const blinkOpenness = updateBlink(state.blink, delta);

          if (blinkOpenness < 0.999) {
            for (const id of ['ParamEyeLOpen', 'ParamEyeROpen']) {
              const currentVal = model.getParameter(id) ?? 1;
              model.setParameter(id, currentVal * blinkOpenness);
            }
          }

          // 说话口型动画联动 (Lip Sync / Mouth Flap)
          if (settings.speaking === false) {
            state.manualSpeakUntil = -Infinity;
          }
          if (isSpeaking) {
            state.speakingTime += delta;
            const t = state.speakingTime;
            // 自然音节节律：主音节频率约 4.8Hz，次谐波辅音变化，辅以包络动态起伏
            const envelope = 0.58 + 0.38 * Math.sin(t * 7.2);
            const flap = Math.pow(Math.max(0, Math.sin(t * 22.0)), 1.4);
            const subFlap = 0.22 * Math.max(0, Math.sin(t * 36.0 + 1.2));
            const targetMouth = Math.min(0.92, flap * envelope + subFlap);
            // 平滑插值，避免突兀阶跃
            state.mouthOpen = state.mouthOpen * 0.35 + targetMouth * 0.65;
          } else {
            state.speakingTime = 0;
            // 停止说话时自然平滑闭合
            state.mouthOpen = Math.max(0, state.mouthOpen - delta * 9.0);
          }

          if (state.mouthOpen > 0.002) {
            model.setParameter('ParamMouthOpenY', state.mouthOpen);
            // 说话时轻微上扬嘴角，展现可爱元气的交流神态
            const currentForm = model.getParameter('ParamMouthForm') ?? 0;
            if (currentForm > -0.2) {
              model.setParameter('ParamMouthForm', Math.max(currentForm, 0.22 * Math.min(1, state.mouthOpen * 1.6)));
            }
          }
          const lookSpeed = state.isDragging ? 16.0 : 8.5;
          if (settings.sceneGestures) {
            const focus = state.attention;
            const enabled = settings.lookAt !== false && !reduced?.matches;
            if (enabled && focus && focus.until > now && hitProjection[0]) {
              const eyes = locateEyes();
              const eyeX = (1 + hitProjection[0] * eyes.x + hitProjection[12]) / 2;
              const eyeY = (1 - hitProjection[5] * eyes.y - hitProjection[13]) / 2;
              state.eyes.targetX = Math.tanh((focus.x - eyeX) * 3);
              state.eyes.targetY = Math.tanh((eyeY - focus.y) * 3);
            } else {
              state.eyes.targetX = state.eyes.targetY = 0;
            }
            // Lead with the eyes, then turn the head slightly without applying drag force.
            if (focus && !state.isDragging) {
              const strength = focus.background ? 0.48 : state.presence?.pet || state.presence?.reaction ? 0 : 0.18;
              state.lookAt.targetX = state.eyes.targetX * strength;
              state.lookAt.targetY = state.eyes.targetY * strength * 0.65;
            }
            if (!enabled) state.lookAt.targetX = state.lookAt.targetY = 0;
            stepFollow(state.eyes, delta, focus && focus.until > now ? 34 : 12);
            stepFollow(state.lookAt, delta, state.isDragging ? 23 : 12);
            applyLookAt(model, state.lookAt, 1, state.eyes);
          } else if (settings.lookAt !== false) {
            advanceLookAt(state.lookAt, delta, lookSpeed);
            applyLookAt(model, state.lookAt);
          } else {
            state.lookAt.targetX = 0;
            state.lookAt.targetY = 0;
            advanceLookAt(state.lookAt, delta, lookSpeed);
            if (Math.abs(state.lookAt.currentX) > 0.001 || Math.abs(state.lookAt.currentY) > 0.001) {
              applyLookAt(model, state.lookAt);
            }
          }
          if (state.touchPulse) {
            const pulse = sampleTouchFeedback(state.touchPulse.age, state.touchPulse.region, state.touchPulse.strength, state.touchPulse.side, state.touchPulse.lift);
            state.touchPulse.age += delta;
            if (!pulse) state.touchPulse = undefined;
            else for (const [id, amount] of Object.entries(pulse)) {
              const current = model.getParameter(id);
              if (current !== undefined) model.setParameter(id, current + amount);
            }
          }
          if (physics) {
            if (state.settlePhysics) physics.settle(model);
            else {
              // 待机轻柔自然微风：双频正弦叠加，模拟室内温和气流，让发丝与丝带随时随地轻柔自然飘动
              const breezeX = Math.sin(state.elapsed * 1.5) * 0.12 + Math.sin(state.elapsed * 2.8) * 0.05;
              const breezeY = Math.cos(state.elapsed * 1.1) * 0.03;
              physics.setWind({ X: breezeX, Y: breezeY });
              physics.update(model, delta * (settings.speed || 1));
            }
            state.settlePhysics = false;
          }
          if (character.nativeDefaults) {
            for (const [id, value] of Object.entries(character.nativeDefaults)) {
              if (Number.isFinite(value)) model.setParameter(id, value);
            }
          }
          model.update();

          const isInputActive = typeof document !== 'undefined' && Boolean(
            document.activeElement &&
            (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')
          );

          // 记录未被移动端软键盘挤压时的真实完整画布高度
          if (!isInputActive || !state.uncompressedHeight) {
            if (!state.uncompressedHeight || canvas.height >= state.uncompressedHeight * 0.85) {
              state.uncompressedHeight = canvas.height;
            }
          }

          const effectiveNormalHeight = Math.max(canvas.height, state.uncompressedHeight || canvas.height);
          const compressionRatio = Math.max(0.4, Math.min(1, canvas.height / effectiveNormalHeight));
          const isCompressed = compressionRatio < 0.95;

          // 构图与特写判定使用未挤压的基础高宽比，防止软键盘弹起时角色从近景特写突变/退化为全身远景
          const layoutAspect = canvas.width / effectiveNormalHeight;
          const currentAspect = canvas.width / canvas.height;

          const modelHeight = bounds.maximumY - bounds.minimumY;
          const modelWidth = bounds.maximumX - bounds.minimumX;

          // 构图基准模式与参数调节
          const defaultCenterY = (bounds.maximumY + bounds.minimumY) / 2;
          const defaultHalfHeight = Math.max(modelHeight / 2, modelWidth / (2 * layoutAspect)) * 1.08;

          const closeupCenterY = bounds.minimumY + modelHeight * 0.20;
          const closeupHalfHeight = modelHeight * 0.25;

          const halfBodyCenterY = bounds.minimumY + modelHeight * 0.27;
          const halfBodyHalfHeight = modelHeight * 0.34;

          let baseCenterY: number;
          let baseHalfHeight: number;

          const mode = settings.framingMode || 'auto';
          if (mode === 'closeup') {
            baseCenterY = closeupCenterY;
            baseHalfHeight = closeupHalfHeight;
          } else if (mode === 'half') {
            baseCenterY = halfBodyCenterY;
            baseHalfHeight = halfBodyHalfHeight;
          } else if (mode === 'full') {
            baseCenterY = defaultCenterY;
            baseHalfHeight = defaultHalfHeight;
          } else {
            // 'auto': PC 端适中居中，移动端自动切为舒适半身中景（告别过度突脸与过大问题）
            const portraitFactor = Math.max(0, Math.min(1, (0.85 - layoutAspect) / 0.35));
            const portraitHalfHeight = character.id === 'yume' ? modelHeight * 0.35 : halfBodyHalfHeight;
            const portraitCenterY = character.id === 'yume' ? bounds.minimumY + modelHeight * 0.28 : halfBodyCenterY;
            baseHalfHeight = defaultHalfHeight * (1 - portraitFactor) + portraitHalfHeight * portraitFactor;
            baseCenterY = defaultCenterY * (1 - portraitFactor) + portraitCenterY * portraitFactor;
          }

          // 用户垂直镜头位置微调 (focusOffsetY: -1.0 ~ +1.0)
          const focusOffset = (settings.focusOffsetY ?? 0) * baseHalfHeight * 0.75;

          // 核心防缩放算法：利用 compressionRatio 补偿 halfHeight，保证像素级渲染尺度 100% 恒定，键盘挤压绝不缩水
          const targetHalfHeight = (baseHalfHeight / settings.zoom) * compressionRatio;
          const centerX = (bounds.maximumX + bounds.minimumX) / 2;

          let targetCenterY = baseCenterY + focusOffset;
          if (isCompressed) {
            // 软键盘弹起时焦点平滑保持在面部与眼神区域，保证眼神对视自然留在剩余视口中
            const faceY = bounds.minimumY + modelHeight * 0.16;
            targetCenterY = faceY + (baseCenterY - faceY) * compressionRatio + focusOffset;
          }

          // 构图切换（例如通话时从全身切到半身）使用相机插值，避免一帧内跳变。
          if (runtime.current.cameraHalfHeight === undefined || runtime.current.cameraCenterY === undefined) {
            runtime.current.cameraHalfHeight = targetHalfHeight;
            runtime.current.cameraCenterY = targetCenterY;
          } else {
            const cameraEase = 1 - Math.exp(-delta / 0.22);
            runtime.current.cameraHalfHeight += (targetHalfHeight - runtime.current.cameraHalfHeight) * cameraEase;
            runtime.current.cameraCenterY += (targetCenterY - runtime.current.cameraCenterY) * cameraEase;
          }
          const halfHeight = runtime.current.cameraHalfHeight;
          const halfWidth = halfHeight * currentAspect;
          const centerY = runtime.current.cameraCenterY;

          projection[0] = 1 / halfWidth;
          projection[5] = -1 / halfHeight;
          projection[12] = -centerX / halfWidth;
          projection[13] = centerY / halfHeight;
          hitProjection.set(projection);
          const translation = (model.man as any).model_translation;
          if (translation?.format === 'koro-model-translation/1') {
            const gain = translation.gain_parameter && model.paramIndex.has(translation.gain_parameter)
              ? Math.max(0, Math.min(1, model.getParameter(translation.gain_parameter) ?? 0)) : 1;
            const shift = Math.max(-translation.max_y, Math.min(translation.max_y, (model.getParameter(translation.parameter) ?? 0) * translation.scale_y)) * gain;
            if (Number.isFinite(shift)) hitProjection[13] += projection[5] * shift;
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          model.draw(projection);
          if (firstFrame) {
            if (gl.getError() !== gl.NO_ERROR) throw new Error('模型首次绘制失败');
            firstFrame = false;
            setReady(true);
            settings.onReady();
          }
          frameCount++;
          if (now - snapshotAt >= 250) {
            settings.onSnapshot({
              time: state.time,
              duration: state.motion?.Meta.Duration ?? 0,
              fps: snapshotAt ? Math.round(frameCount * 1000 / (now - snapshotAt)) : 0,
              meshes: model.man.art_meshes.length,
            });
            frameCount = 0;
            snapshotAt = now;
          }
          animationFrame = requestAnimationFrame(frame);
        } catch (error) {
          fail(error);
        }
      };
      animationFrame = requestAnimationFrame(frame);
    };
    load().catch(fail);

    return () => {
      active = false;
      controller.abort();
      cancelAnimationFrame(animationFrame);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', contextLost);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('blur', onPointerUp);
      runtime.current.model = null;
      runtime.current.hitTest = undefined;
      runtime.current.contact = undefined;
      if (model) model.dispose();
      else textures.forEach(texture => gl.deleteTexture(texture));
      if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [character]);

  return <canvas ref={canvasRef} className="companion-canvas" aria-label={`${character.name} 动态角色`} data-model-ready={ready}
    onContextMenu={event => { if (['nari', 'yume'].includes(character.id)) event.preventDefault(); }} />;
});

const CompanionStage = forwardRef<StageHandle, StageProps>(function CompanionStage(props, ref) {
  if (props.character.engine === 'cubism') {
    return <CubismStage ref={ref} {...props} />;
  }
  return <KoroStage ref={ref} {...props} />;
});

export default CompanionStage;
