'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Brain, Check, ChevronDown, ChevronRight, ChevronUp, Eye, LayoutGrid, Loader2, MessageCircle, Mic, MicOff, Pause, PhoneCall, Play, RotateCcw, SendHorizonal, Settings, Shirt, Sliders, Smile, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import CompanionStage, { type FramingMode, type StageHandle, type StageSnapshot, type TouchContact, type TouchRegion } from './CompanionStage';
import CallOverlay from './CallOverlay';
import { useCompanionCall } from './useCompanionCall';
import { VoiceRecognitionManager } from '@/lib/companion/call-audio';
import { companionCharacters, type CompanionCharacter, type CompanionSkin } from '@/lib/companion/catalog';
import { getRandomTapLine, getRapidTapLine, getRandomStartupLine, getRandomDragLine, getTouchVoiceLine, type VoiceLine } from '@/lib/companion/voice';
import '@/app/companion/companion.css';

import { getCompanionBehavior, type QuickPromptItem } from '@/lib/companion/behaviors';
import { getCompanionReplyReaction, type CompanionReply } from '@/lib/companion/reply';
import { primeChatAudio } from '@/lib/companion/chat-audio';
import { tts } from '@/lib/client/api';
import { cleanMarkdownForTTS } from '@/lib/tts/markdown-cleaner';
import MessageReasoning from '@/components/chat/MessageReasoning';
import { idleForMood, pickIdle, startStroke, trackStroke, startsDrag, touchMood, TOUCH_DRAG_SLOP, TOUCH_HOLD_MS, TOUCH_VOICE_GAP_MS, TOUCH_COMBO_MS } from '@/lib/companion/touch-feedback.mjs';

interface CompanionDisplayMessage {
  id: string;
  sender: 'user' | 'companion';
  text: string;
  reasoning?: string;
  isSticker?: boolean;
}

function getInitialMotion(charId: string): string {
  return getCompanionBehavior(charId).initialMotion;
}

function releaseAudio(audio: HTMLAudioElement) {
  audio.onplay = null;
  audio.onplaying = null;
  audio.onended = null;
  audio.onpause = null;
  audio.onerror = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

export interface CompanionPreviewProps {
  characterId?: string;
  embedded?: boolean;
  onBackToChat?: () => void;
  onCompanionSkinChange?: (skin: CompanionSkin) => void;
  externalMessages?: Array<{ id: string; role: 'user' | 'assistant' | 'system' | string; content: string; reasoning?: string }>;
  onSendMessage?: (content: string) => Promise<void | boolean>;
  onCancelReply?: () => void;
  onOpenContext?: () => void;
  isStreaming?: boolean;
  streamingContent?: string;
  streamingReasoning?: string;
  draftValue?: string;
  onDraftChange?: (value: string) => void;
  reply?: CompanionReply | null;
  voice?: string;
  keyboardOpen?: boolean;
}

export default function CompanionPreview({
  characterId: initialCharId,
  onBackToChat,
  onCompanionSkinChange,
  externalMessages,
  onSendMessage,
  onCancelReply,
  onOpenContext,
  isStreaming = false,
  streamingContent = '',
  streamingReasoning = '',
  draftValue = '',
  onDraftChange,
  reply,
  voice,
  keyboardOpen = false,
}: CompanionPreviewProps = {}) {
  const character = companionCharacters.find(candidate => candidate.id === initialCharId) ?? companionCharacters[0];
  return (
    <CompanionSession
      key={character.id}
      character={character}
      onBackToChat={onBackToChat}
      onCompanionSkinChange={onCompanionSkinChange}
      externalMessages={externalMessages}
      onSendMessage={onSendMessage}
      onCancelReply={onCancelReply}
      onOpenContext={onOpenContext}
      isStreaming={isStreaming}
      streamingContent={streamingContent}
      streamingReasoning={streamingReasoning}
      draftValue={draftValue}
      onDraftChange={onDraftChange}
      reply={reply}
      voice={voice}
      keyboardOpen={keyboardOpen}
    />
  );
}

interface CompanionSessionProps {
  character: CompanionCharacter;
  onBackToChat?: () => void;
  onCompanionSkinChange?: (skin: CompanionSkin) => void;
  externalMessages?: Array<{ id: string; role: 'user' | 'assistant' | 'system' | string; content: string; reasoning?: string }>;
  onSendMessage?: (content: string) => Promise<void | boolean>;
  onCancelReply?: () => void;
  onOpenContext?: () => void;
  isStreaming?: boolean;
  streamingContent?: string;
  streamingReasoning?: string;
  draftValue?: string;
  onDraftChange?: (value: string) => void;
  reply?: CompanionReply | null;
  voice?: string;
  keyboardOpen?: boolean;
}

function CompanionSession({
  character,
  onBackToChat,
  onCompanionSkinChange,
  externalMessages,
  onSendMessage,
  onCancelReply,
  onOpenContext,
  isStreaming = false,
  streamingContent = '',
  streamingReasoning = '',
  draftValue: messageText = '',
  onDraftChange,
  reply,
  voice,
  keyboardOpen = false,
}: CompanionSessionProps) {
  const router = useRouter();
  const stage = useRef<StageHandle>(null);
  // Only timestamps and interaction flags reach the renderer, never draft contents.
  const signals = useRef({
    typingUntil: 0, returnedAt: -Infinity, warmUntil: 0, pressed: false, hidden: false,
    mood: '', moodUntil: 0,
  });
  const stopListening = () => { signals.current.typingUntil = 0; };
  const editDraft = (value: string) => {
    signals.current.typingUntil = value.trim() ? performance.now() / 1000 + 2.8 : 0;
    onDraftChange?.(value);
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const mobileFollowRef = useRef(true);
  const desktopFollowRef = useRef(true);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [motionId, setMotionId] = useState(() => getInitialMotion(character.id));
  const [expressionId, setExpressionId] = useState('');
  const [showStickers, setShowStickers] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const backgroundLight = useRef<HTMLDivElement>(null);
  const blankPress = useRef<{ id: number; x: number; y: number; time: number; dragging: boolean; trailAt: number } | null>(null);
  const previousBlank = useRef<{ x: number; y: number; time: number } | null>(null);

  const activeMessages = useMemo(() => {
    const base: CompanionDisplayMessage[] = (externalMessages || [])
      .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.id !== 'greeting'))
      .slice(-10)
      .map((m) => ({
        id: m.id,
        sender: m.role === 'user' ? 'user' : 'companion',
        text: m.content,
        reasoning: m.role === 'assistant' ? m.reasoning : undefined,
      }));
    if (isStreaming && (streamingContent || streamingReasoning)) {
      base.push({
        id: 'streaming-assistant',
        sender: 'companion',
        text: streamingContent,
        reasoning: streamingReasoning,
      });
    }
    return base;
  }, [externalMessages, isStreaming, streamingContent, streamingReasoning]);

  const effectiveIsReplying = isStreaming;
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [autoIdle, setAutoIdle] = useState(true);
  const [autoBlink, setAutoBlink] = useState(true);
  const [lookAt, setLookAt] = useState(true);
  const [activePanel, setActivePanel] = useState<'wardrobe' | 'settings' | 'controls' | null>(null);
  const panelCollapsed = activePanel !== 'controls';
  const wardrobeOpen = activePanel === 'wardrobe';
  const settingsOpen = activePanel === 'settings';
  const openPanel = (panel: 'wardrobe' | 'settings' | 'controls', trigger: HTMLButtonElement) => {
    panelTriggerRef.current = trigger;
    setShowStickers(false);
    setActivePanel(panel);
  };
  const [framingMode, setFramingMode] = useState<FramingMode>('auto');
  const [focusOffsetY, setFocusOffsetY] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [isDebugOverride, setIsDebugOverride] = useState(false);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('debug') === '1' || params.get('dev') === '1') {
        setIsDebugOverride(true);
      }
    }
  }, []);
  const isDev = process.env.NODE_ENV === 'development' || isDebugOverride;

  const behavior = useMemo(() => getCompanionBehavior(character.id), [character.id]);

  const [currentSkinId, setCurrentSkinId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'original';
    return localStorage.getItem(`almaren_companion_skin_${character.id}`) || 'original';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = localStorage.getItem(`almaren_companion_skin_${character.id}`);
    setCurrentSkinId(saved || 'original');
  }, [character.id]);

  const activeSkin = useMemo(() => {
    if (!character.skins || character.skins.length === 0) return null;
    return character.skins.find(s => s.id === currentSkinId) ?? character.skins[0];
  }, [character.skins, currentSkinId]);

  const pendingEquipLineRef = useRef<VoiceLine | null>(null);

  useEffect(() => {
    if (activeSkin) onCompanionSkinChange?.(activeSkin);
  }, [activeSkin, onCompanionSkinChange]);

  const effectiveCharacter = useMemo<CompanionCharacter>(() => {
    if (!activeSkin) return character;
    return {
      ...character,
      modelRoot: activeSkin.modelRoot,
      assetDir: activeSkin.assetDir ?? character.assetDir,
      rig: activeSkin.rig,
      binary: activeSkin.binary,
      textures: activeSkin.textures,
      tuning: activeSkin.tuning ?? character.tuning,
      physics: activeSkin.physics ?? character.physics,
      pose: activeSkin.pose ?? character.pose,
      nativeDefaults: activeSkin.nativeDefaults ?? character.nativeDefaults,
      motions: activeSkin.motions ?? character.motions,
    };
  }, [character, activeSkin]);

  const handleSelectSkin = (skin: CompanionSkin) => {
    setActivePanel(null);
    if (skin.id === currentSkinId) return;
    pendingEquipLineRef.current = null;
    comboCountRef.current = 0;
    exhaustedUntilRef.current = 0;
    lastTapLineTextRef.current = undefined;
    signals.current.pressed = false;
    signals.current.warmUntil = 0;
    dragStartRef.current = null;
    lastHoldEndRef.current = -Infinity;
    pointerHitRef.current = null;
    if (holdTimerRef.current) clearSessionTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    holdFiredRef.current = false;
    pressVisualRef.current = false;
    setPressPoint(null);
    contactRef.current = null;
    visualRef.current = { lastReactionAt: -Infinity, counts: new Map() };
    setCurrentSkinId(skin.id);
    onCompanionSkinChange?.(skin);
    if (typeof window !== 'undefined') {
      localStorage.setItem(`almaren_companion_skin_${character.id}`, skin.id);
    }
    setGeneration(g => g + 1);
    setReady(false);
    const equipText = skin.interaction?.equipMessage ?? `换好【${skin.name}】啦！怎么样，好看吗？✨`;
    setTapBubble({
      text: equipText,
      id: Date.now(),
    });
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => {
      setTapBubble(null);
    }, 4500);

    const isOriginalSkin = skin.id === 'original' || skin.id === 'default';
    if (!isOriginalSkin && skin.interaction?.equipMessage) {
      pendingEquipLineRef.current = {
        id: `skin-${skin.id}-equip`,
        text: equipText,
        audioUrl: `/companion/audio/voice/${character.id}/skins/${skin.id}/equip.mp3`,
      };
    }
  };

  const sceneBg = behavior.defaultSceneBg ?? 'cherry_room';
  const [ready, setReady] = useState(false);
  const [motionLoading, setMotionLoading] = useState(true);
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);
  const [snapshot, setSnapshot] = useState<StageSnapshot>({ time: 0, duration: 0, fps: 0, meshes: 0 });
  const activeMotion = character.motions.find(motion => motion.id === motionId);
  const motionGroups = [...new Set(character.motions.map(motion => motion.group))];
  const usable = ready && !error;
  const chatStreamRef = useRef<HTMLDivElement>(null);
  const desktopChatStreamRef = useRef<HTMLDivElement>(null);
  const [desktopTab, setDesktopTab] = useState<'chat' | 'motion'>('chat');
  const [tapBubble, setTapBubble] = useState<{ text: string; id: number; combo?: number } | null>(null);
  const [tapParticles, setTapParticles] = useState<{ id: number; x: number; y: number; symbol: string; trail?: boolean }[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [chatVoiceNotice, setChatVoiceNotice] = useState<{ messageId: string; status: 'preparing' | 'blocked' | 'failed' } | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const val = localStorage.getItem('almaren_companion_voice_enabled');
    return val !== null ? val === 'true' : true;
  });
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const val = localStorage.getItem('almaren_companion_sfx_enabled');
    return val !== null ? val === 'true' : true;
  });

  const [isComposerMicRecording, setIsComposerMicRecording] = useState(false);
  const composerVoiceRecRef = useRef<VoiceRecognitionManager | null>(null);
  const call = useCompanionCall({
    characterId: character.id, voice, ready: usable, isStreaming, streamingContent, reply, sfxEnabled,
    onSendMessage, onCancelReply,
    beforeStart: () => {
      stopPlayback();
      composerVoiceRecRef.current?.stop();
      setIsComposerMicRecording(false);
      setShowStickers(false);
      setActivePanel(null);
      inputRef.current?.blur();
    },
    onListening: () => triggerListeningMotion(),
  });
  const callPhase = call.phase;
  const isCallCollapsed = call.collapsed;
  const canHideControls = usable && callPhase === 'idle' && !activePanel && !keyboardOpen && !isComposerMicRecording;
  useEffect(() => {
    if (!canHideControls) {
      stage.current?.focusBackground?.(0, 0, 0);
      blankPress.current = previousBlank.current = null;
      setImmersive(false);
    }
  }, [canHideControls]);

  useEffect(() => {
    if (!immersive) return;
    const desktop = window.matchMedia?.('(min-width: 1024px)');
    const restore = () => setImmersive(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') restore();
    };
    desktop?.addEventListener?.('change', restore);
    window.addEventListener('keydown', onKey);
    return () => {
      desktop?.removeEventListener?.('change', restore);
      window.removeEventListener('keydown', onKey);
    };
  }, [immersive]);
  useEffect(() => () => composerVoiceRecRef.current?.destroy(), []);
  useEffect(() => {
    if (call.speaking) stage.current?.speak(60000);
    else if (callPhase !== 'idle') stage.current?.stopSpeaking();
  }, [call.speaking, callPhase]);

  // The chat page owns the viewport. Panels use the browser's top layer so
  // opening them cannot resize the stage or leave background controls active.
  useEffect(() => {
    if (!activePanel) {
      panelTriggerRef.current?.focus({ preventScroll: true });
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal?.();
    return () => { if (dialog.open) dialog.close(); };
  }, [activePanel]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const resize = () => {
      input.style.height = 'auto';
      input.style.height = `${Math.max(44, Math.min(120, input.scrollHeight))}px`;
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    let previousWidth = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === previousWidth) return;
      previousWidth = input.clientWidth;
      resize();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [messageText]);

  useEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const resize = () => {
      const height = dock.getBoundingClientRect().height;
      if (height > 0) workspaceRef.current?.style.setProperty('--companion-dock-height', `${height}px`);
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resize);
    observer.observe(dock);
    return () => observer.disconnect();
  }, []);

  const toggleVoice = (enabled: boolean) => {
    setVoiceEnabled(enabled);
    voiceEnabledRef.current = enabled;
    if (!enabled) {
      stopPlayback();
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('almaren_companion_voice_enabled', String(enabled));
    }
  };

  const toggleSfx = (enabled: boolean) => {
    setSfxEnabled(enabled);
    if (typeof window !== 'undefined') {
      localStorage.setItem('almaren_companion_sfx_enabled', String(enabled));
    }
    if (!enabled && currentAudioRef.current && currentAudioRef.current !== chatAudioRef.current) {
      releaseAudio(currentAudioRef.current);
      currentAudioRef.current = null;
      isPlayingVoiceRef.current = false;
      if (tapBubbleTimerRef.current) clearSessionTimeout(tapBubbleTimerRef.current);
      setTapBubble(null);
      setIsSpeaking(false);
      stage.current?.stopSpeaking();
    }
  };

  const tapBubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapTimeRef = useRef<number>(0);
  const lastTouchRegionRef = useRef<TouchRegion>('body');
  const sceneGestures = ['nari', 'yume'].includes(character.id);
  const contactRef = useRef<TouchContact | null>(null);
  const visualRef = useRef({ lastReactionAt: -Infinity, counts: new Map<string, number>() });
  const lastTouchSideRef = useRef(1);
  const lastTouchVoiceAtRef = useRef(-Infinity);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdFiredRef = useRef(false);
  const pressVisualRef = useRef(false);
  const pointerLocationRef = useRef<{ x: number; y: number } | null>(null);
  const [pressPoint, setPressPoint] = useState<{ x: number; y: number; held: boolean } | null>(null);
  const interactionContextRef = useRef({ isStreaming, callPhase, sfxEnabled, motionId, usable });
  interactionContextRef.current = { isStreaming, callPhase, sfxEnabled, motionId, usable };
  const lastHoldEndRef = useRef(-Infinity);
  const pointerHitRef = useRef<boolean | null>(null);
  const lastTapLineTextRef = useRef<string | undefined>(undefined);
  const isPlayingVoiceRef = useRef<boolean>(false);
  const comboCountRef = useRef<number>(0);
  const exhaustedUntilRef = useRef<number>(0);
  const expressionResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const chatAudioRef = useRef<HTMLAudioElement | null>(null);
  const chatPlaybackRef = useRef(0);
  const chatObjectUrlRef = useRef<string | null>(null);
  const isComposingRef = useRef(false);
  const lastReplyIdRef = useRef(reply?.id);
  const voiceEnabledRef = useRef(voiceEnabled);
  const preparedTapVoicesRef = useRef(new Map<'tap' | 'rapid', { line: VoiceLine; audio: HTMLAudioElement }>());
  const dragStartRef = useRef<{ x: number; y: number; pointerId: number; stroke: ReturnType<typeof startStroke> } | null>(null);
  const lastDragParticleRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const isDraggingGazeRef = useRef(false);
  const lastDragEndRef = useRef(0);
  const dragStartTimeRef = useRef(0);
  const dragDistanceRef = useRef(0);
  const lastDragVoiceTimeRef = useRef(0);
  const pendingStartupLineRef = useRef<{ line: VoiceLine; options?: any } | null>(null);
  const lastStartupCharIdRef = useRef<string | null>(null);
  const isTransitioningMotionRef = useRef(false);
  const chatAbortControllerRef = useRef<AbortController | null>(null);
  const sessionActiveRef = useRef(true);
  const sessionTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const tapExpression = character.expressions.find(expression => expression.id === behavior.tapExpressionId)?.id ?? '';

  const setSessionTimeout = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
      sessionTimersRef.current.delete(timer);
      if (sessionActiveRef.current) callback();
    }, delay);
    sessionTimersRef.current.add(timer);
    return timer;
  };

  const clearSessionTimeout = (timer: ReturnType<typeof setTimeout>) => {
    clearTimeout(timer);
    sessionTimersRef.current.delete(timer);
  };

  const stopPlayback = () => {
    chatPlaybackRef.current++;
    chatAbortControllerRef.current?.abort();
    chatAbortControllerRef.current = null;
    const audio = currentAudioRef.current;
    currentAudioRef.current = null;
    if (audio) releaseAudio(audio);
    if (chatObjectUrlRef.current) URL.revokeObjectURL(chatObjectUrlRef.current);
    chatObjectUrlRef.current = null;
    isPlayingVoiceRef.current = false;
    pendingStartupLineRef.current = null;
    if (tapBubbleTimerRef.current) clearSessionTimeout(tapBubbleTimerRef.current);
    setTapBubble(null);
    setChatVoiceNotice(null);
    setIsSpeaking(false);
    stage.current?.stopSpeaking();
  };

  const primeReplyAudio = () => {
    stopPlayback();
    if (!voiceEnabledRef.current) return;
    const audio = chatAudioRef.current || new Audio();
    chatAudioRef.current = audio;
    primeChatAudio(audio);
  };

  const playPreparedReply = async (messageId: string) => {
    const audio = chatAudioRef.current;
    if (!audio || !chatObjectUrlRef.current || !voiceEnabledRef.current) return;
    const playback = chatPlaybackRef.current;
    isPlayingVoiceRef.current = true;
    setChatVoiceNotice({ messageId, status: 'preparing' });
    try {
      await audio.play();
    } catch {
      if (!sessionActiveRef.current || playback !== chatPlaybackRef.current) return;
      isPlayingVoiceRef.current = false;
      setIsSpeaking(false);
      stage.current?.stopSpeaking();
      setChatVoiceNotice({ messageId, status: 'blocked' });
    }
  };

  const playChatReply = async (message: CompanionReply) => {
    const text = cleanMarkdownForTTS(message.content);
    if (!voiceEnabledRef.current || !text) return;
    stopPlayback();
    const playback = chatPlaybackRef.current;
    const controller = new AbortController();
    chatAbortControllerRef.current = controller;
    isPlayingVoiceRef.current = true;
    setChatVoiceNotice({ messageId: message.id, status: 'preparing' });
    const isCurrent = () => sessionActiveRef.current && playback === chatPlaybackRef.current && voiceEnabledRef.current;
    const failed = () => {
      if (!isCurrent()) return;
      stopPlayback();
      setChatVoiceNotice({ messageId: message.id, status: 'failed' });
    };
    try {
      const blob = await tts.synthesizeBlob(text, { voice }, controller.signal);
      if (!isCurrent()) return;
      const audio = chatAudioRef.current || new Audio();
      chatAudioRef.current = audio;
      currentAudioRef.current = audio;
      const url = URL.createObjectURL(blob);
      chatObjectUrlRef.current = url;
      audio.src = url;
      audio.onplaying = () => {
        if (!isCurrent()) return;
        isPlayingVoiceRef.current = true;
        setChatVoiceNotice(null);
        setIsSpeaking(true);
        stage.current?.speak(Number.isFinite(audio.duration) ? audio.duration * 1000 : Math.max(2000, text.length * 180));
      };
      audio.onended = () => { if (isCurrent()) stopPlayback(); };
      audio.onpause = () => {
        if (!isCurrent()) return;
        setIsSpeaking(false);
        stage.current?.stopSpeaking();
      };
      audio.onerror = failed;
      await playPreparedReply(message.id);
    } catch {
      failed();
    } finally {
      if (chatAbortControllerRef.current === controller) chatAbortControllerRef.current = null;
    }
  };

  useEffect(() => {
    if (isStreaming && (currentAudioRef.current || chatAbortControllerRef.current)) stopPlayback();
  }, [isStreaming]);

  useEffect(() => {
    if (!ready || !reply || reply.id === lastReplyIdRef.current) return;
    lastReplyIdRef.current = reply.id;
    const reaction = getCompanionReplyReaction(character, reply.emotion);
    const mood = reply.emotion;
    const duration = mood === 'surprised' ? 7 : mood === 'angry' ? 12 : 24;
    signals.current.mood = mood;
    signals.current.moodUntil = performance.now() / 1000 + duration;
    signals.current.warmUntil = 0;
    if (reaction.motionId) {
      if (motionId === reaction.motionId) stage.current?.restart();
      setMotionId(reaction.motionId);
      setPlaying(true);
    }
    setExpressionId(reaction.expressionId);
    if (expressionResetTimerRef.current) clearSessionTimeout(expressionResetTimerRef.current);
    expressionResetTimerRef.current = setSessionTimeout(() => setExpressionId(''), 4000);
    if (callPhase === 'idle') void playChatReply(reply);
  }, [reply, ready, callPhase]);

  const selectTapLine = (kind: 'tap' | 'rapid' | 'surrender' | 'hold', region?: TouchRegion): VoiceLine => {
    // 换装皮肤优先使用专属录制的高保真本地音频与字幕反馈；默认初始外观使用基础角色配音库。
    const isOriginalSkin = !activeSkin || activeSkin.id === 'original' || activeSkin.id === 'default';
    const skinLines = !isOriginalSkin ? activeSkin.interaction?.tapLines : null;
    if (skinLines?.length) {
      const reactions = activeSkin?.interaction?.tapReactions;
      const validIndex = (index: number) => Number.isInteger(index) && index >= 0 && index < skinLines.length;
      const rapid = reactions?.rapid.filter(validIndex) ?? [];
      const surrender = reactions && validIndex(reactions.surrender) ? reactions.surrender : undefined;
      const all = skinLines.map((_, index) => index);
      const touch = activeSkin?.interaction?.touchLines;
      const regionIndices = (kind === 'hold' ? touch?.hold : kind === 'tap' && region ? touch?.[region] : undefined)?.filter(validIndex);
      let indices = kind === 'surrender' && surrender !== undefined ? [surrender]
        : kind === 'rapid' && rapid.length ? rapid
        : regionIndices?.length ? regionIndices
        : kind === 'tap' && reactions ? all.filter(index => !rapid.includes(index) && index !== surrender) : all;
      if (!indices.length) indices = all;
      const candidates = indices.filter(index => skinLines[index] !== lastTapLineTextRef.current);
      const pool = candidates.length ? candidates : indices;
      const lineIdx = pool[Math.floor(Math.random() * pool.length)];
      const text = skinLines[lineIdx];
      const filename = `tap_${String(lineIdx + 1).padStart(2, '0')}.mp3`;
      return {
        id: `skin-${activeSkin?.id ?? 'default'}-${kind}`,
        text,
        audioUrl: `/companion/audio/voice/${character.id}/skins/${activeSkin?.id}/${filename}`,
      };
    }
    if (['nari', 'yume'].includes(character.id) && (region || kind === 'hold')) {
      return getTouchVoiceLine(character.id, kind === 'hold' ? 'hold' : region!, lastTapLineTextRef.current);
    }
    return kind === 'tap'
      ? getRandomTapLine(character.id, lastTapLineTextRef.current)
      : getRapidTapLine(character.id, lastTapLineTextRef.current);
  };

  const prepareTapVoice = (kind: 'tap' | 'rapid') => {
    if (kind === 'tap' && ['nari', 'yume'].includes(character.id)) return;
    if (!voiceEnabled || !sfxEnabled || preparedTapVoicesRef.current.has(kind)) return;
    const line = selectTapLine(kind);
    if (!line.audioUrl) return;
    const audio = new Audio(line.audioUrl);
    audio.preload = 'auto';
    preparedTapVoicesRef.current.set(kind, { line, audio });
    audio.load();
  };

  useEffect(() => {
    if (ready) {
      prepareTapVoice('tap');
      prepareTapVoice('rapid');
    }
    return () => {
      preparedTapVoicesRef.current.forEach(({ audio }) => releaseAudio(audio));
      preparedTapVoicesRef.current.clear();
    };
  }, [ready, character.id, voiceEnabled, sfxEnabled]);

  useEffect(() => {
    sessionActiveRef.current = true;
    const timers = sessionTimersRef.current;
    return () => {
      sessionActiveRef.current = false;
      timers.forEach(timer => clearTimeout(timer));
      timers.clear();
      if (chatAbortControllerRef.current) {
        chatAbortControllerRef.current.abort();
      }
      const audio = currentAudioRef.current;
      currentAudioRef.current = null;
      if (audio) releaseAudio(audio);
      if (chatAudioRef.current && chatAudioRef.current !== audio) releaseAudio(chatAudioRef.current);
      chatAudioRef.current = null;
      if (chatObjectUrlRef.current) URL.revokeObjectURL(chatObjectUrlRef.current);
      chatObjectUrlRef.current = null;
      chatPlaybackRef.current++;
      isPlayingVoiceRef.current = false;
    };
  }, []);

  const handleSnapshot = (snap: StageSnapshot) => {
    // 仅在调试抽屉展开时更新 snapshot 状态，避免在伴侣沉浸交互与拖拽时引起不必要的全局重渲染
    if (!panelCollapsed) {
      setSnapshot(snap);
    }
  };

  const touchVisual = (region: TouchRegion, strength = 1) => {
    stage.current?.touch?.(region, lastTouchSideRef.current, strength, contactRef.current?.lift);
  };

  const fireHold = () => {
    if (!interactionContextRef.current.usable || holdFiredRef.current || !dragStartRef.current || isDraggingGazeRef.current) return;
    const point = pointerLocationRef.current;
    const region = point && stage.current?.hitTest ? stage.current.hitTest(point.x, point.y) : lastTouchRegionRef.current;
    if (!region) return;
    lastTouchRegionRef.current = region;
    holdFiredRef.current = true;
    comboCountRef.current = 0;
    lastTapTimeRef.current = 0;
    setPressPoint(point => point ? { ...point, held: true } : null);
    touchVisual(lastTouchRegionRef.current, 0.6);
    respondToTouch(1, true);
  };

  // Keep short-lived trail nodes outside React so dragging never rerenders the scene.
  const lightBackground = (e: React.PointerEvent, trail = false) => {
    const layer = backgroundLight.current;
    if (!layer || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
    const light = document.createElement('span');
    light.className = trail ? 'companion-light-trail' : 'companion-light-ripple';
    light.style.left = x + 'px';
    light.style.top = y + 'px';
    light.addEventListener('animationend', () => light.remove(), { once: true });
    light.addEventListener('animationcancel', () => light.remove(), { once: true });
    if (layer.childElementCount >= 18) layer.firstElementChild?.remove();
    layer.appendChild(light);
  };

  const handleScenePointerDown = (e: React.PointerEvent) => {
    if (blankPress.current) {
      stage.current?.focusBackground?.(0, 0, 0);
      blankPress.current = previousBlank.current = null;
      return;
    }
    if (!usable || dragStartRef.current || e.isPrimary === false || e.button > 0) {
      previousBlank.current = null;
      return;
    }
    const target = e.target as HTMLCanvasElement | null;
    if (showStickers && (target === e.currentTarget || target?.matches?.('canvas.companion-canvas, .companion-scene-backdrop'))) {
      setShowStickers(false);
    }
    if (!target?.matches?.('canvas.companion-canvas')) {
      previousBlank.current = null;
      return;
    }
    contactRef.current = sceneGestures ? stage.current?.contact?.(e.clientX, e.clientY) ?? null : null;
    const region = sceneGestures && stage.current?.contact
      ? contactRef.current?.region ?? null
      : stage.current?.hitTest ? stage.current.hitTest(e.clientX, e.clientY) : 'body';
    pointerHitRef.current = region !== null;
    if (!region) {
      if (canHideControls) {
        blankPress.current = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, dragging: false, trailAt: -Infinity };
        lightBackground(e);
        stage.current?.focusBackground?.(e.clientX, e.clientY, Infinity);
        try { target.setPointerCapture(e.pointerId); } catch { /* capture is optional */ }
      }
      return;
    }
    previousBlank.current = null;

    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // 容错处理
    }
    signals.current.pressed = true;
    dragStartRef.current = {
      x: e.clientX, y: e.clientY, pointerId: e.pointerId,
      stroke: startStroke(contactRef.current, e.clientX, e.clientY, Date.now()),
    };
    pointerLocationRef.current = { x: e.clientX, y: e.clientY };
    lastDragParticleRef.current = null;
    dragStartTimeRef.current = Date.now();
    dragDistanceRef.current = 0;
    isDraggingGazeRef.current = false;
    holdFiredRef.current = false;
    if (['nari', 'yume'].includes(character.id) && region) {
      lastTouchRegionRef.current = region;
      const canvasRect = target.getBoundingClientRect();
      lastDragEndRef.current = lastHoldEndRef.current = -Infinity;
      lastTouchSideRef.current = contactRef.current?.side ?? (e.clientX < canvasRect.left + canvasRect.width / 2 ? 1 : -1);
      stage.current?.follow?.(e.clientX, e.clientY, Infinity);
      touchVisual(region);
      pressVisualRef.current = true;
      const rect = e.currentTarget.getBoundingClientRect();
      setPressPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top, held: false });
      holdTimerRef.current = setSessionTimeout(fireHold, TOUCH_HOLD_MS);
    }
  };

  const handleScenePointerMove = (e: React.PointerEvent) => {
    const blank = blankPress.current;
    if (blank && blank.id === e.pointerId) {
      if (!blank.dragging && Math.hypot(e.clientX - blank.x, e.clientY - blank.y) <= 10) return;
      blank.dragging = true;
      previousBlank.current = null;
      stage.current?.focusBackground?.(e.clientX, e.clientY, Infinity);
      if (e.timeStamp - blank.trailAt >= 32) {
        blank.trailAt = e.timeStamp;
        lightBackground(e, true);
      }
      return;
    }
    if (!dragStartRef.current) {
      if (sceneGestures && usable && e.isPrimary && e.pointerType !== 'touch' && !e.buttons) {
        stage.current?.follow?.(e.clientX, e.clientY, 4500);
      }
      return;
    }
    if (dragStartRef.current.pointerId !== e.pointerId) return;
    pointerLocationRef.current = { x: e.clientX, y: e.clientY };
    const dist = Math.hypot(e.clientX - dragStartRef.current.x, e.clientY - dragStartRef.current.y);
    dragDistanceRef.current = Math.max(dragDistanceRef.current, dist);
    const now = Date.now();
    const engage = sceneGestures ? startsDrag(dist, now - dragStartTimeRef.current) : dist >= 6;
    if (!isDraggingGazeRef.current) {
      if (!engage) return;
      isDraggingGazeRef.current = true;
      if (holdTimerRef.current) clearSessionTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      setPressPoint(null);
    }
    if (sceneGestures) {
      const start = dragStartRef.current;
      const pet = trackStroke(start.stroke, e.clientX, e.clientY, now);
      if (pet !== null) {
        stage.current?.follow?.(e.clientX, e.clientY, Infinity, undefined, undefined, pet);
      } else {
        stage.current?.follow?.(e.clientX, e.clientY, Infinity, e.clientX - start.x, e.clientY - start.y);
      }
    }

    const last = lastDragParticleRef.current;
    if (last && (now - last.time < 60 || Math.hypot(e.clientX - last.x, e.clientY - last.y) < 10)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
    lastDragParticleRef.current = { x: e.clientX, y: e.clientY, time: now };
    const id = now + Math.random();
    const symbol = Math.random() < 0.3 ? '♡' : '✦';
    setTapParticles(prev => [...prev.slice(-11), { id, x, y, symbol, trail: true }]);
    setSessionTimeout(() => setTapParticles(prev => prev.filter(p => p.id !== id)), 700);
  };

  const handleScenePointerUp = (e?: React.PointerEvent) => {
    const blank = blankPress.current;
    if (blank && e?.pointerId === blank.id) {
      blankPress.current = null;
      const last = previousBlank.current;
      previousBlank.current = null;
      const released = e.type === 'pointerup' && canHideControls;
      stage.current?.focusBackground?.(e.clientX, e.clientY, released ? 1200 : 0);
      if (!released || blank.dragging || !window.matchMedia?.('(max-width: 1023px)').matches ||
        e.timeStamp - blank.time > 300 ||
        Math.hypot(e.clientX - blank.x, e.clientY - blank.y) > 10 ||
        stage.current?.hitTest?.(e.clientX, e.clientY)) return;
      if (last && e.timeStamp - last.time <= 360 && Math.hypot(last.x - blank.x, last.y - blank.y) <= 32) {
        inputRef.current?.blur();
        setShowStickers(false);
        setImmersive(value => !value);
      } else {
        previousBlank.current = { x: blank.x, y: blank.y, time: e.timeStamp };
      }
      return;
    }
    if (!dragStartRef.current || (e && dragStartRef.current.pointerId !== e.pointerId)) return;
    const now = Date.now();
    const wasDragging = isDraggingGazeRef.current;
    const wasPetted = dragStartRef.current.stroke?.active;
    signals.current.pressed = false;
    if (wasPetted && e?.type === 'pointerup') signals.current.warmUntil = performance.now() / 1000 + 8;
    if (sceneGestures) {
      const linger = e?.type === 'pointerup' ? (e.pointerType === 'touch' ? 1400 : 4500) : 0;
      stage.current?.follow?.(e?.clientX ?? 0, e?.clientY ?? 0, linger);
    }
    const dragDuration = now - dragStartTimeRef.current;
    const dragDist = dragDistanceRef.current;
    if (holdTimerRef.current) clearSessionTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    if (e?.type === 'pointerup' && !wasDragging && dragDuration >= TOUCH_HOLD_MS && ['nari', 'yume'].includes(character.id)) fireHold();
    const wasHolding = holdFiredRef.current;
    dragStartRef.current = null;
    lastDragParticleRef.current = null;
    isDraggingGazeRef.current = false;
    setPressPoint(null);
    if (wasHolding) lastHoldEndRef.current = now;
    if (e?.type !== 'pointerup') { pressVisualRef.current = false; pointerHitRef.current = false; }

    if (e && e.currentTarget) {
      try {
        const canvas = e.currentTarget.querySelector('canvas.companion-canvas');
        if (canvas?.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // 容错处理
      }
    }
    if (wasDragging) {
      lastDragEndRef.current = now;

      const modernTouch = ['nari', 'yume'].includes(character.id);
      if (!wasPetted && !wasHolding && e?.type === 'pointerup' && dragDuration >= (modernTouch ? 150 : 350) && dragDist >= (modernTouch ? TOUCH_DRAG_SLOP : 30)) {
        // 拖拽语音保护防连刷：至少间隔 3.5 秒且当前未在播放语音
        if (now - lastDragVoiceTimeRef.current > 3500 && !isPlayingVoiceRef.current && !isStreaming
          && !chatAbortControllerRef.current && callPhase === 'idle'
          && (!modernTouch || now - lastTouchVoiceAtRef.current >= TOUCH_VOICE_GAP_MS)) {
          lastDragVoiceTimeRef.current = now;
          if (modernTouch) lastTouchVoiceAtRef.current = now;
          playDragVoice();
        }
      }
    }
  };

  useEffect(() => {
    const cancelDrag = () => {
      signals.current.pressed = false;
      signals.current.typingUntil = 0;
      blankPress.current = previousBlank.current = null;
      stage.current?.focusBackground?.(0, 0, 0);
      stage.current?.follow?.(0, 0, 0);
      dragStartRef.current = null;
      lastDragParticleRef.current = null;
      isDraggingGazeRef.current = false;
      if (holdTimerRef.current) clearSessionTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      setPressPoint(null);
      pressVisualRef.current = false;
      lastDragEndRef.current = Date.now();
    };
    window.addEventListener('blur', cancelDrag);
    let awaySince: number | null = null;
    const visibility = () => {
      const now = performance.now() / 1000;
      const input = signals.current;
      input.hidden = document.hidden;
      if (input.hidden) {
        awaySince ??= now;
        input.warmUntil = 0;
        cancelDrag();
      } else if (awaySince !== null) {
        if (now - awaySince >= 30) input.returnedAt = now;
        awaySince = null;
      }
    };
    if (document.hidden) awaySince = performance.now() / 1000;
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', cancelDrag);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  // 待机动作自然轮巡：当一个待机动作结束时，平滑过渡到下一个自然待机动作
  const recentIdle = useRef<string[]>([]);
  const handleMotionEnded = () => {
    if (autoIdle) {
      if (isTransitioningMotionRef.current) return;
      isTransitioningMotionRef.current = true;
      const now = performance.now() / 1000;
      const input = signals.current;
      const mood = input.typingUntil > now ? 'thinking' : input.moodUntil > now ? input.mood : '';
      const pool = idleForMood(behavior.idlePool, mood);
      const nextId = pickIdle(pool, motionId, recentIdle.current);
      if (sceneGestures) recentIdle.current = [motionId, ...recentIdle.current].slice(0, 4);
      if (nextId === motionId) stage.current?.restart();
      else setMotionId(nextId);
      setPlaying(true);
      setSessionTimeout(() => {
        isTransitioningMotionRef.current = false;
      }, 1000);
    } else {
      if (!loop) setPlaying(false);
    }
  };

  // 核心语音播放通道（驱动口型、字幕气泡与动作表情联动）
  const playVisual = (options: { targetMotionId?: string; targetExpression?: string }) => {
    // 动作与表情联动
    if (options?.targetMotionId) {
      if (interactionContextRef.current.motionId === options.targetMotionId) stage.current?.restart();
      setMotionId(options.targetMotionId);
      setPlaying(true);
    }
    if (typeof options?.targetExpression === 'string') {
      const expression = character.expressions.some(item => item.id === options.targetExpression) ? options.targetExpression : '';
      setExpressionId(expression);
      if (expressionResetTimerRef.current) clearSessionTimeout(expressionResetTimerRef.current);
      // 3.2 秒后表情平滑回归自然
      if (expression) {
        expressionResetTimerRef.current = setSessionTimeout(() => {
          setExpressionId('');
        }, 3200);
      }
    }
  };

  const playVoice = (
    line: VoiceLine,
    options?: {
      targetMotionId?: string;
      targetExpression?: string;
      combo?: number;
      isTap?: boolean;
      isStartup?: boolean;
    }
  ) => {
    if (chatAbortControllerRef.current || currentAudioRef.current === chatAudioRef.current && currentAudioRef.current) stopPlayback();
    const now = Date.now();
    const fallbackDuration = (line.seconds ?? Math.max(1.8, line.text.length * 0.16)) * 1000;

    if (options) playVisual(options);

    // 弹出舞台台词字幕并联动发音（保持独立互动，不污染正常聊天流）
    if (tapBubbleTimerRef.current) clearSessionTimeout(tapBubbleTimerRef.current);
    setTapBubble(null);
    const showBubble = () => setTapBubble({ text: line.text, id: now, combo: options?.combo });

    const finishVoice = (bubbleDelay = 0) => {
      isPlayingVoiceRef.current = false;
      setIsSpeaking(false);
      stage.current?.stopSpeaking();
      if (options?.isTap) {
        const combo = comboCountRef.current;
        comboCountRef.current = 0;
        if (Date.now() - lastTapTimeRef.current < 1200 && combo >= 3) {
          playTapVoice(combo);
          return;
        }
      }
      if (bubbleDelay) {
        tapBubbleTimerRef.current = setSessionTimeout(() => setTapBubble(null), bubbleDelay);
      } else {
        setTapBubble(null);
      }
    };
    const playFallback = () => {
      isPlayingVoiceRef.current = true;
      showBubble();
      if (['nari', 'yume'].includes(character.id)) {
        setIsSpeaking(false);
        stage.current?.stopSpeaking();
      } else {
        setIsSpeaking(true);
        stage.current?.speak(fallbackDuration);
      }
      if (tapBubbleTimerRef.current) clearSessionTimeout(tapBubbleTimerRef.current);
      tapBubbleTimerRef.current = setSessionTimeout(() => finishVoice(), fallbackDuration);
    };

    if (!voiceEnabledRef.current || !interactionContextRef.current.sfxEnabled || !line.audioUrl) {
      playFallback();
      return;
    }

    if (line.audioUrl) {
      try {
        if (currentAudioRef.current) {
          chatPlaybackRef.current++;
          releaseAudio(currentAudioRef.current);
        }
        const prepared = [...preparedTapVoicesRef.current.entries()].find(([, entry]) => entry.line === line);
        const audio = prepared ? prepared[1].audio : new Audio(line.audioUrl);
        if (prepared) preparedTapVoicesRef.current.delete(prepared[0]);
        currentAudioRef.current = audio;
        isPlayingVoiceRef.current = true;
        let failed = false;
        const loadingTimer = setSessionTimeout(() => fallback(), 10000);
        const fallback = () => {
          if (failed || !sessionActiveRef.current || currentAudioRef.current !== audio) return;
          failed = true;
          clearSessionTimeout(loadingTimer);
          releaseAudio(audio);
          playFallback();
        };

        // 真实音频驱动口型与播放锁
        audio.onplaying = () => {
          if (!sessionActiveRef.current || currentAudioRef.current !== audio) return;
          clearSessionTimeout(loadingTimer);
          showBubble();
          isPlayingVoiceRef.current = true;
          setIsSpeaking(true);
        };
        audio.onended = () => {
          clearSessionTimeout(loadingTimer);
          if (tapBubbleTimerRef.current) clearSessionTimeout(tapBubbleTimerRef.current);
          finishVoice(500);
        };
        audio.onpause = () => {
          clearSessionTimeout(loadingTimer);
          isPlayingVoiceRef.current = false;
          setIsSpeaking(false);
          stage.current?.stopSpeaking();
        };
        audio.onerror = fallback;
        try {
          audio.play().then(() => {
            if (options?.isStartup) {
              pendingStartupLineRef.current = null;
            }
          }).catch(() => {
            if (options?.isStartup) {
              // 浏览器因自动播放策略拦截出声，保留待用户首次触摸屏幕时立即触发
              pendingStartupLineRef.current = { line, options };
            }
            fallback();
          });
        } catch {
          fallback();
        }
      } catch {
        playFallback();
      }
    } else {
      playFallback();
    }
  };

  // 播放初次载入欢迎问候语音
  const playStartupVoice = () => {
    const isOriginalSkin = !activeSkin || activeSkin.id === 'original' || activeSkin.id === 'default';
    const skinLines = !isOriginalSkin ? activeSkin?.interaction?.startupLines : null;
    let line: VoiceLine;
    if (skinLines?.length) {
      const text = skinLines[Math.floor(Math.random() * skinLines.length)];
      const lineIdx = skinLines.indexOf(text);
      const filename = `startup_${String(lineIdx + 1).padStart(2, '0')}.mp3`;
      line = {
        id: `skin-${activeSkin?.id ?? 'default'}-startup`,
        text,
        audioUrl: `/companion/audio/voice/${character.id}/skins/${activeSkin?.id}/${filename}`,
      };
    } else {
      line = getRandomStartupLine(character.id);
    }
    const { targetMotionId, targetExpression } = behavior.getStartupReaction(character);
    playVoice(line, { targetMotionId, targetExpression, isStartup: true });
  };

  // 播放拖拽反应趣味语音
  const playDragVoice = () => {
    const isOriginalSkin = !activeSkin || activeSkin.id === 'original' || activeSkin.id === 'default';
    const skinLines = !isOriginalSkin ? activeSkin?.interaction?.dragLines : null;
    let line: VoiceLine;
    if (skinLines?.length) {
      const text = skinLines[Math.floor(Math.random() * skinLines.length)];
      const lineIdx = skinLines.indexOf(text);
      const filename = `drag_${String(lineIdx + 1).padStart(2, '0')}.mp3`;
      line = {
        id: `skin-${activeSkin?.id ?? 'default'}-drag`,
        text,
        audioUrl: `/companion/audio/voice/${character.id}/skins/${activeSkin?.id}/${filename}`,
      };
    } else {
      line = getRandomDragLine(character.id);
    }
    if (sceneGestures) {
      playVoice(line);
      return;
    }
    const { targetMotionId, targetExpression } = behavior.getDragReaction(character, line);
    playVoice(line, { targetMotionId, targetExpression });
  };

  // Equip feedback waits for current speech/streaming, rather than an old reply object.
  useEffect(() => {
    if (!ready || isStreaming || isSpeaking || callPhase !== 'idle' || chatAbortControllerRef.current) return;
    const equipLine = pendingEquipLineRef.current;
    if (!equipLine) return;
    const timer = setSessionTimeout(() => {
      if (pendingEquipLineRef.current !== equipLine) return;
      pendingEquipLineRef.current = null;
      const reaction = getCompanionReplyReaction(character, 'happy');
      playVoice(equipLine, { targetMotionId: reaction.motionId, targetExpression: reaction.expressionId });
    }, 350);
    return () => clearSessionTimeout(timer);
  }, [ready, currentSkinId, isStreaming, isSpeaking, callPhase]);

  useEffect(() => {
    if (!ready || isStreaming || reply || pendingEquipLineRef.current) return;
    if (externalMessages?.some(message => message.id !== 'greeting') || lastStartupCharIdRef.current === character.id) return;
    lastStartupCharIdRef.current = character.id;

    const timer = setSessionTimeout(() => {
      playStartupVoice();
    }, 450);

    return () => clearSessionTimeout(timer);
  }, [ready, character.id, isStreaming, reply, externalMessages]);

  // 用户与模型交互时，补播被浏览器自动播放限制拦截的入场语音。
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleFirstUserInteraction = (event: Event) => {
      const target = event.target as Element | null;
      if (!target?.matches?.('canvas.companion-canvas')) return;
      if (pendingStartupLineRef.current) {
        const pending = pendingStartupLineRef.current;
        pendingStartupLineRef.current = null;
        playVoice(pending.line, pending.options);
      }
    };

    window.addEventListener('pointerdown', handleFirstUserInteraction, { capture: true, passive: true });
    window.addEventListener('keydown', handleFirstUserInteraction, { capture: true, passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleFirstUserInteraction, { capture: true });
      window.removeEventListener('keydown', handleFirstUserInteraction, { capture: true });
    };
  }, []);

  // 播放触碰反馈语音（支持日常问候、急促连击台词、求饶三种档位）
  const playTapVoice = (combo: number, hold = false) => {
    const now = Date.now();
    const kind = combo >= 3 ? 'rapid' : 'tap';
    const prepared = preparedTapVoicesRef.current.get(kind);
    if (combo < 5 && prepared && prepared.line.text === lastTapLineTextRef.current) {
      releaseAudio(prepared.audio);
      preparedTapVoicesRef.current.delete(kind);
    }
    let line: VoiceLine;
    let targetExpression = '';
    let targetMotionId = '';

    if (hold) {
      line = selectTapLine('hold', lastTouchRegionRef.current);
      const reaction = getCompanionReplyReaction(character, 'calm');
      targetExpression = reaction.expressionId;
      targetMotionId = reaction.motionId || '';
    } else if (combo >= 5) {
      // 🌟 Level 3: 连击 5 次以上，触发【求饶/娇嗔保护态】！
      const reaction = behavior.getSurrenderReaction(character, tapExpression);
      line = activeSkin?.interaction?.tapLines?.length && activeSkin.id !== 'original'
        ? selectTapLine('surrender')
        : reaction.line || { id: 'surrender', text: '好啦好啦，手下留情嘛~ 🌸', seconds: 2.2 };
      targetExpression = reaction.targetExpression || tapExpression;
      targetMotionId = reaction.targetMotionId || '';

      // 触发 2.4 秒求饶保护，防连点器刷屏
      exhaustedUntilRef.current = now + 2400;
      comboCountRef.current = 0;
    } else if (combo >= 3) {
      // 🌟 Level 2: 连点 3~4 次，触发【慌乱/连击专属台词】！
      line = preparedTapVoicesRef.current.get('rapid')?.line ?? selectTapLine('rapid');
      const reaction = behavior.getRapidTapReaction(character, tapExpression);
      targetExpression = reaction.targetExpression || tapExpression;
      targetMotionId = reaction.targetMotionId || '';
    } else {
      // 🌟 Level 1: 正常单次轻戳日常问候
      line = ['nari', 'yume'].includes(character.id)
        ? selectTapLine('tap', lastTouchRegionRef.current)
        : preparedTapVoicesRef.current.get('tap')?.line ?? selectTapLine('tap');
      const reaction = behavior.getRandomTapReaction(character, tapExpression);
      targetExpression = reaction.targetExpression || '';
      targetMotionId = reaction.targetMotionId || '';
    }

    lastTapLineTextRef.current = line.text;
    playVoice(line, sceneGestures ? { combo } : { targetMotionId, targetExpression, combo, isTap: !hold });
    if (combo < 5) prepareTapVoice(kind);
  };

  const respondToTouch = (combo: number, hold = false) => {
    const now = Date.now();
    const context = interactionContextRef.current;
    if (!context.usable || context.isStreaming || chatAbortControllerRef.current || context.callPhase !== 'idle'
      || now < exhaustedUntilRef.current) return;

    // Keep the authored clip and chat expression running under the touch pose.
    const visual = visualRef.current;
    if ((hold || now - visual.lastReactionAt >= 160) && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      const area = contactRef.current?.area ?? lastTouchRegionRef.current;
      const index = visual.counts.get(area) ?? 0;
      const mood = hold ? 'calm' : touchMood(area, index, lastTouchRegionRef.current);
      if (!hold) visual.counts.set(area, (index + 1) % 3);
      visual.lastReactionAt = now;
      stage.current?.reactToTouch?.(area, lastTouchSideRef.current, mood, combo, hold);
    }
    if (isPlayingVoiceRef.current || now - lastTouchVoiceAtRef.current < TOUCH_VOICE_GAP_MS) return;
    lastTouchVoiceAtRef.current = now;
    playTapVoice(combo, hold);
  };

  const handleCharacterTap = (e: React.MouseEvent) => {
    const target = e.target as Element;
    const isCanvasTarget = target.matches('canvas.companion-canvas');
    // canvas 覆盖整个舞台，透明区域的事件仍然会落到 canvas；未命中模型时视为背景点击。
    const isCanvasBackground = isCanvasTarget && pointerHitRef.current === false;
    const isSceneBackground = isCanvasBackground
      || target === e.currentTarget
      || Boolean(target.closest?.('.companion-scene-backdrop'));
    if (!usable || (!isCanvasTarget && !isSceneBackground)) return;
    if (isSceneBackground) {
      pointerHitRef.current = null;
      pressVisualRef.current = false;
      return;
    }
    if (sceneGestures) {
      // Retain the original contact even when recoil moved the mesh before click.
      if (!pressVisualRef.current) {
        contactRef.current = stage.current?.contact?.(e.clientX, e.clientY) ?? null;
        const region = contactRef.current?.region ?? (stage.current?.hitTest
          ? stage.current.hitTest(e.clientX, e.clientY) : 'body');
        if (!region) return;
        lastTouchRegionRef.current = region;
        lastTouchSideRef.current = contactRef.current?.side ?? 1;
      }
    }
    if (Date.now() - lastHoldEndRef.current < 400) return;

    // 若刚才是在按住拖拽视线引导（释放后 400ms 内），不误触发角色轻点对白与粒子
    if (Date.now() - lastDragEndRef.current < 400) {
      return;
    }

    const now = Date.now();
    const modernTouch = ['nari', 'yume'].includes(character.id);
    if (modernTouch) {
      if (!pressVisualRef.current) touchVisual(lastTouchRegionRef.current);
      pressVisualRef.current = false;
    }

    // 1. 生成点击位置的浮动心动粒子 (❤️ / 🌸 / ✨)
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(20, Math.min(rect.width - 20, e.clientX - rect.left));
    const y = Math.max(20, Math.min(rect.height - 20, e.clientY - rect.top));
    const symbols = activeSkin?.interaction?.tapSymbols?.length
      ? activeSkin.interaction.tapSymbols
      : behavior.tapSymbols;
    const symbol = symbols[Math.floor(Math.random() * symbols.length)];
    const pId = now + Math.random();
    setTapParticles(prev => [...prev.slice(-6), { id: pId, x, y, symbol }]);
    setSessionTimeout(() => {
      setTapParticles(prev => prev.filter(p => p.id !== pId));
    }, 850);

    // 2. 极限连点防刷保护态（求饶冷却中：轻微眨眼互动，保护引擎不被暴力狂刷）
    if (now < exhaustedUntilRef.current) {
      return;
    }

    // Modern touch only groups genuinely rapid taps; legacy characters keep their timing.
    const isConsecutive = now - lastTapTimeRef.current < (modernTouch ? TOUCH_COMBO_MS : 1400);
    const combo = isConsecutive ? comboCountRef.current + 1 : 1;
    comboCountRef.current = combo;
    lastTapTimeRef.current = now;
    if (combo >= 2 && (!modernTouch || lastTouchRegionRef.current === 'head')) {
      signals.current.warmUntil = performance.now() / 1000 + 8;
    }
    if (modernTouch) {
      respondToTouch(combo);
      return;
    }

    // 4. 核心：播放语音中，做禁用不要覆盖，只累计连击次数！
    if (isPlayingVoiceRef.current) {
      // 若连击数达到较高档位，给视觉微反馈（例如脸红），但不打断当前播放的语音
      if (combo >= 3 && !expressionId && signals.current.moodUntil <= performance.now() / 1000) {
        setExpressionId(tapExpression);
        if (expressionResetTimerRef.current) clearSessionTimeout(expressionResetTimerRef.current);
        expressionResetTimerRef.current = setSessionTimeout(() => setExpressionId(''), 3000);
      }
      return;
    }

    // 5. 当前没有播放语音，触发新语音播放
    playTapVoice(combo);
  };

  const recordChatScroll = (element: HTMLDivElement, follow: React.MutableRefObject<boolean>) => {
    follow.current = element.scrollHeight - element.clientHeight - element.scrollTop <= 32;
  };

  useEffect(() => {
    const mobile = chatStreamRef.current;
    const desktop = desktopChatStreamRef.current;
    if (mobile && mobileFollowRef.current) mobile.scrollTop = mobile.scrollHeight;
    if (desktop && desktopFollowRef.current) desktop.scrollTop = desktop.scrollHeight;
  }, [activeMessages, effectiveIsReplying, desktopTab, keyboardOpen]);

  const replay = () => {
    stage.current?.restart();
    setPlaying(true);
  };

  const triggerListeningMotion = (preferredMotion?: string) => {
    const listening = preferredMotion || behavior.listeningMotion;
    const matched = character.motions.find(m => m.id === listening || m.id.toLowerCase().includes(listening.toLowerCase()))
      || character.motions.find(m =>
        m.id.toLowerCase().includes('attentive') ||
        m.id.toLowerCase().includes('chat') ||
        m.id.toLowerCase().includes('idle')
      );
    if (matched) {
      setMotionId(matched.id);
      setPlaying(true);
    }
  };

  const handleSendMessage = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isComposingRef.current) return;
    const text = messageText.trim();
    if (!text || isStreaming || !usable || callPhase !== 'idle') return;
    stopListening();
    mobileFollowRef.current = true;
    desktopFollowRef.current = true;
    primeReplyAudio();
    setShowStickers(false);
    triggerListeningMotion();
    onSendMessage?.(text).catch(console.error);
  };

  const handleComposerKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (isComposingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSendMessage();
    }
  };

  const handleQuickPrompt = (item: QuickPromptItem) => {
    if (isStreaming || callPhase !== 'idle') return;
    mobileFollowRef.current = true;
    desktopFollowRef.current = true;
    primeReplyAudio();
    setShowStickers(false);
    triggerListeningMotion(item.motion);
    onSendMessage?.(item.userText).catch(console.error);
  };

  const handleToggleComposerMic = () => {
    if (callPhase !== 'idle') return;
    if (!VoiceRecognitionManager.isSupported()) {
      alert('当前浏览器未开放或不支持 Web Speech 语音识别，建议使用 Chrome / Edge 或 Safari 访问。');
      return;
    }
    if (isComposerMicRecording) {
      composerVoiceRecRef.current?.stop();
      setIsComposerMicRecording(false);
      return;
    }
    stopPlayback();
    triggerListeningMotion();
    if (!composerVoiceRecRef.current) {
      composerVoiceRecRef.current = new VoiceRecognitionManager({
        continuous: false,
        onInterimResult: (interim) => {
          onDraftChange?.(interim);
        },
        onFinalResult: (finalText) => {
          onDraftChange?.(finalText);
          setIsComposerMicRecording(false);
        },
        onEnd: () => {
          setIsComposerMicRecording(false);
        },
        onError: () => {
          setIsComposerMicRecording(false);
        },
      });
    }
    composerVoiceRecRef.current.start();
    setIsComposerMicRecording(true);
  };

  const retry = () => {
    setError('');
    setReady(false);
    setMotionLoading(true);
    setSnapshot({ time: 0, duration: 0, fps: 0, meshes: 0 });
    setGeneration(value => value + 1);
  };

  const handleScrollToControls = () => {
    const el = document.getElementById('companion-controls-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const retryReplyAudio = () => {
    if (!chatVoiceNotice || !reply) return;
    if (chatVoiceNotice.status === 'blocked') {
      void playPreparedReply(reply.id);
    } else {
      primeReplyAudio();
      if (callPhase === 'idle') void playChatReply(reply);
    }
  };

  const hasVoiceNotice = chatVoiceNotice && reply?.id === chatVoiceNotice.messageId;
  const voiceReplayButton = hasVoiceNotice ? (
    chatVoiceNotice.status === 'preparing' ? (
      <button type="button" className="companion-hud-chip companion-hud-chip--btn" onClick={stopPlayback}>
        <Volume2 size={14} /><span role="status">正在准备语音…</span>取消
      </button>
    ) : (
      <button type="button" className="companion-hud-chip companion-hud-chip--btn" onClick={retryReplyAudio}>
        <Volume2 size={14} />{chatVoiceNotice.status === 'blocked' ? '语音未播放，点此重试' : '语音生成失败，点此重试'}
      </button>
    )
  ) : null;

  return (
    <main
      className="companion-page companion-page--embedded"
      data-character={character.id}
      data-immersive={immersive}
      data-call-phase={callPhase}
      data-call-expanded={callPhase === 'dialing' || callPhase === 'answering' || (callPhase === 'connected' && !isCallCollapsed)}
    >
      <div
        ref={workspaceRef}
        className={`companion-workspace ${panelCollapsed ? 'is-collapsed' : ''}`}
        data-keyboard-open={keyboardOpen ? 'true' : 'false'}
      >
        <section
          className={`companion-scene ${sceneBg !== 'none' ? `has-custom-bg companion-scene--${sceneBg}` : ''}`}
          aria-label="角色预览"
          onPointerDown={handleScenePointerDown}
          onPointerMove={handleScenePointerMove}
          onPointerUp={handleScenePointerUp}
          onPointerCancel={handleScenePointerUp}
          onLostPointerCapture={handleScenePointerUp}
          onClick={handleCharacterTap}
        >
          {immersive && (
            <button type="button" className="companion-restore" onClick={() => setImmersive(false)}>
              退出纯陪伴模式
            </button>
          )}
          {/* 实景场景背景图：优先使用当前所选皮肤的专属背景壁纸 */}
          {activeSkin?.background ? (
            <div
              className="companion-scene-backdrop"
              style={{
                backgroundImage: `url(${activeSkin.background})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }}
              aria-hidden="true"
            />
          ) : (
            <>
              {sceneBg === 'cherry_room' && (
                <div className="companion-scene-backdrop companion-scene-backdrop--cherry" aria-hidden="true" />
              )}
              {sceneBg === 'ocean_room' && (
                <div className="companion-scene-backdrop companion-scene-backdrop--ocean" aria-hidden="true" />
              )}
            </>
          )}

          {/* PC 桌面端专属顶部舞台工具条 (左侧伴侣身份标，右侧场景氛围与视角模式) */}
          <div className="companion-stage-desktop-hud">
            <div className="companion-stage-badge">
              <span className="companion-stage-badge-avatar">{character.name[0]}</span>
              <div className="companion-stage-badge-text">
                <strong>{character.name}</strong>
                <span>{activeSkin?.name ? `【${activeSkin.name}】` : (character.title || '治愈伴侣')}</span>
              </div>
            </div>
            <div className="companion-hud-capsules">
              {voiceReplayButton}
              {character.skins && character.skins.length > 1 && (
                <button
                  type="button"
                  className={`companion-hud-chip companion-hud-chip--btn companion-hud-chip--compact companion-hud-chip--wardrobe ${wardrobeOpen ? 'is-active' : ''}`}
                  onClick={e => openPanel('wardrobe', e.currentTarget)}
                  title={`换装衣橱 · 当前【${activeSkin?.name || '经典初见'}】`}
                  aria-label={`打开换装衣橱，当前穿戴${activeSkin?.name || '经典初见'}`}
                  aria-pressed={wardrobeOpen}
                >
                  <Shirt size={15} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className={`companion-hud-chip companion-hud-chip--btn companion-hud-chip--compact ${!voiceEnabled ? 'is-muted' : ''}`}
                onClick={() => toggleVoice(!voiceEnabled)}
                title={voiceEnabled ? '伴侣对话语音已开启（点击静音）' : '伴侣对话语音已静音（点击开启）'}
                aria-label={voiceEnabled ? '伴侣对话语音已开启，点击静音' : '伴侣对话语音已静音，点击开启'}
              >
                {voiceEnabled ? (
                  <>
                    <Volume2 size={15} className="companion-hud-icon--active" />
                    <span className="companion-hud-text">语音开启</span>
                  </>
                ) : (
                  <>
                    <VolumeX size={15} className="companion-hud-icon--muted" />
                    <span className="companion-hud-text">已静音</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 移动端屏幕悬浮 HUD 标签 (右侧控制与设置) */}

          <div className="companion-floating-hud companion-floating-hud--right">
            {character.skins && character.skins.length > 1 && (
              <button
                type="button"
                className={`companion-stage-chip companion-stage-chip--icon ${wardrobeOpen ? 'is-active' : ''}`}
                onClick={e => openPanel('wardrobe', e.currentTarget)}
                title={`换装衣橱 · 当前穿戴【${activeSkin?.name || '经典初见'}】`}
                aria-label="换装衣橱"
              >
                <Shirt size={16} />
              </button>
            )}
            <button
              type="button"
              className={`companion-stage-chip companion-stage-chip--icon ${!voiceEnabled ? 'is-muted' : ''}`}
              onClick={() => toggleVoice(!voiceEnabled)}
              title={voiceEnabled ? '伴侣对话语音已开启（点击静音）' : '伴侣对话语音已静音（点击开启）'}
              aria-label={voiceEnabled ? '伴侣对话语音已开启，点击静音' : '伴侣对话语音已静音，点击开启'}
            >
              {voiceEnabled ? (
                <Volume2 size={16} className="companion-hud-icon--active" />
              ) : (
                <VolumeX size={16} className="companion-hud-icon--muted" />
              )}
            </button>
            <button
              type="button"
              className="companion-stage-chip companion-stage-chip--icon"
              onClick={e => openPanel('settings', e.currentTarget)}
              title="伴侣偏好设置"
              aria-label="伴侣偏好设置"
            >
              <Settings size={16} />
            </button>
            {onOpenContext && (
              <button
                type="button"
                className="companion-stage-chip companion-stage-chip--icon"
                disabled={isStreaming || callPhase !== 'idle'}
                onClick={() => { inputRef.current?.blur(); setShowStickers(false); onOpenContext(); }}
                aria-label="查看上下文与记忆"
                title="查看上下文与记忆"
              >
                <Brain size={17} />
              </button>
            )}
            {isDev && (
              <button
                type="button"
                className="companion-stage-chip companion-stage-chip--icon companion-stage-chip--sub"
                onClick={e => openPanel('controls', e.currentTarget)}
                title="打开伴侣动作与视角调节抽屉（开发者）"
                aria-label="打开伴侣动作与视角调节抽屉"
              >
                <LayoutGrid size={16} />
              </button>
            )}
          </div>

          <div className="companion-floor" aria-hidden="true" />
          <CompanionStage
            key={`${character.id}-${currentSkinId}-${generation}`}
            ref={stage}
            character={effectiveCharacter}
            motionId={motionId}
            expressionId={expressionId}
            playing={playing && !error}
            loop={autoIdle ? false : loop}
            speed={speed}
            zoom={zoom}
            focusOffsetY={focusOffsetY}
            framingMode={callPhase === 'dialing' || callPhase === 'answering' || callPhase === 'connected' ? 'half' : framingMode}
            autoBlink={autoBlink}
            sceneGestures={sceneGestures}
            presenceSignals={signals.current}
            idlePresence={autoIdle && !isStreaming && callPhase === 'idle' && !isComposerMicRecording && !activePanel && !expressionId}
            lookAt={lookAt}
            speaking={isSpeaking || call.speaking}
            onReady={() => setReady(true)}
            onError={setError}
            onEnded={handleMotionEnded}
            onMotionLoading={setMotionLoading}
            onSnapshot={handleSnapshot}
          />
          {(!ready || error) && (
            <div className="companion-stage-overlay" role="status" aria-live="polite">
              <div className="companion-loading-card">
                {error ? <><p>{error}</p><button onClick={retry}>重新加载</button></> : <><Loader2 size={24} className="companion-spinner" /><p>{character.name} 正在准备见你…</p><span>首次加载需要一点时间</span></>}
              </div>
            </div>
          )}

          <div ref={backgroundLight} aria-hidden="true" className="companion-background-light" />
          {/* 点击飘动的心动粒子 (Hearts & Petals) */}
          {pressPoint && (
            <span aria-hidden="true" className={`companion-press-feedback${pressPoint.held ? ' is-held' : ''}`}
              style={{ left: pressPoint.x, top: pressPoint.y }} />
          )}
          {tapParticles.map(p => (
            <span
              key={p.id}
              className={`companion-tap-particle${p.trail ? ' companion-drag-particle' : ''}`}
              style={{ left: `${p.x}px`, top: `${p.y}px` }}
              aria-hidden="true"
            >
              {p.symbol}
            </span>
          ))}

          {/* 角色触碰/戳一戳专属灵动台词气泡 */}
          {tapBubble && (
            <div
              key={tapBubble.id}
              className={`companion-tap-bubble ${tapBubble.combo && tapBubble.combo >= 3 ? 'companion-tap-bubble--combo' : ''}`}
              role="status"
            >
              <span className="companion-tap-bubble-speaker" aria-hidden="true">
                {behavior.speakerTag}
              </span>
              <span className="companion-tap-bubble-text">{tapBubble.text}</span>
            </div>
          )}

          {/* 左下侧对话层 (Chat Layer - 默认展示最近5条消息，对齐 NariYume 界面截图) */}
          {/* 左下侧对话层 (带顶部渐变遮罩与独立平滑滚动，展开快捷互动时平滑隐去) */}
          <div
            className={`companion-chat-layer ${showStickers ? 'is-hidden' : ''}`}
            role="log"
            aria-live="polite"
            aria-label="最近对话"
          >
            <div className="companion-chat-stream" ref={chatStreamRef} onScroll={e => recordChatScroll(e.currentTarget, mobileFollowRef)}>
              {activeMessages.map(msg => (
                <div
                  key={msg.id}
                  className={`companion-bubble-row companion-bubble-row--${msg.sender}`}
                >
                  <div
                    className={`companion-bubble companion-bubble--${msg.sender} ${msg.isSticker ? 'companion-bubble--sticker' : ''}`}
                    role="status"
                  >
                    <MessageReasoning reasoning={msg.reasoning} thinking={msg.id === 'streaming-assistant' && !msg.text} />
                    <span>{msg.text}</span>
                  </div>
                </div>
              ))}
              {effectiveIsReplying && !streamingContent && !streamingReasoning && (
                <div className="companion-bubble-row companion-bubble-row--companion">
                  <div className="companion-bubble companion-bubble--companion companion-bubble--typing">
                    <span className="companion-typing-dot" />
                    <span className="companion-typing-dot" />
                    <span className="companion-typing-dot" />
                  </div>
                </div>
              )}
            </div>
            {hasVoiceNotice && (
              <div className="companion-mobile-voice-notice" data-state={chatVoiceNotice.status}>
                <span className="companion-mobile-voice-status" role="status">
                  {chatVoiceNotice.status === 'preparing'
                    ? <Loader2 size={14} className="companion-spinner" aria-hidden="true" />
                    : <Volume2 size={14} aria-hidden="true" />}
                  {chatVoiceNotice.status === 'preparing' ? '准备语音…' : chatVoiceNotice.status === 'blocked' ? '待播放' : '生成失败'}
                </span>
                <button
                  type="button"
                  onClick={chatVoiceNotice.status === 'preparing' ? stopPlayback : retryReplyAudio}
                >
                  {chatVoiceNotice.status === 'preparing' ? '取消' : chatVoiceNotice.status === 'blocked' ? '播放' : '重试'}
                </button>
              </div>
            )}
          </div>

          <div
            id="companion-quick-reactions"
            className="companion-quick-reactions"
            role="region"
            aria-label="快捷互动"
            aria-hidden={!showStickers || !!activePanel}
          >
            <div className="companion-quick-scroll">
              {behavior.quickPrompts.map(item => (
                <button
                  key={item.label}
                  type="button"
                  className="companion-quick-chip"
                  onClick={() => handleQuickPrompt(item)}
                  disabled={!showStickers || !!activePanel || !usable || isStreaming || callPhase !== 'idle'}
                >
                  <span className="companion-quick-emoji">{item.emoji}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 通话全屏沉浸浮层与最小化顶部胶囊 */}
          <CallOverlay
            character={character}
            phase={callPhase}
            duration={call.duration}
            isMuted={call.muted}
            onToggleMute={call.toggleMute}
            onHangUp={call.hangUp}
            onInterrupt={call.interrupt}
            isCollapsed={isCallCollapsed}
            onToggleCollapse={call.toggleCollapse}
            hearingText={call.hearing}
            userText={call.userText}
            subtitleText={call.subtitle}
            isReplying={call.busy}
            isSpeaking={call.speaking}
            isPreparingAudio={call.preparing}
            activity={call.activity}
            error={call.error?.message}
            onRetry={call.retry}
            showInput={call.typing}
            onTypingChange={call.setTyping}
            onManualSend={call.submit}
            onUseText={call.useTextInstead}
          />

          <div ref={dockRef} className="companion-dockbar" role="toolbar" aria-label="伴侣快捷交互栏">
            <form className="companion-dock companion-composer" data-character={character.id} onSubmit={handleSendMessage}>
              <button
                type="button"
                className={`companion-composer-tool ${isComposerMicRecording ? 'is-recording' : ''}`}
                disabled={effectiveIsReplying || callPhase !== 'idle'}
                aria-label={isComposerMicRecording ? '结束录音' : '麦克风语音输入'}
                aria-pressed={isComposerMicRecording}
                onClick={() => { inputRef.current?.blur(); setShowStickers(false); handleToggleComposerMic(); }}
              >
                {isComposerMicRecording ? <MicOff size={19} /> : <Mic size={19} />}
              </button>
              <textarea
                ref={inputRef}
                rows={1}
                enterKeyHint="send"
                className="companion-composer-input"
                aria-label="聊天消息"
                placeholder={callPhase !== 'idle' ? '通话中，可先写下聊天草稿…' : effectiveIsReplying ? '可以先写下一句…' : isComposerMicRecording ? '正在倾听你说的话…' : `和${character.name}聊聊…`}
                value={messageText}
                onFocus={() => setShowStickers(false)}
                onChange={e => editDraft(e.target.value)} onBlur={stopListening}
                onCompositionStart={() => { isComposingRef.current = true; }}
                onCompositionEnd={() => { isComposingRef.current = false; }}
                onKeyDown={handleComposerKeyDown}
              />
              <button
                type="button"
                className="companion-composer-tool"
                aria-label={showStickers ? '显示聊天记录' : '快捷互动表情'}
                aria-expanded={showStickers}
                aria-controls="companion-quick-reactions"
                disabled={callPhase !== 'idle'}
                onClick={() => { inputRef.current?.blur(); setShowStickers(value => !value); }}
              >
                {showStickers ? <MessageCircle size={19} /> : <Smile size={19} />}
              </button>
              <button
                type="button"
                className="companion-composer-tool"
                disabled={!usable || isStreaming || callPhase !== 'idle' || !onSendMessage || !onCancelReply}
                onClick={call.start}
                aria-label="和伴侣语音通话"
              >
                <PhoneCall size={18} />
              </button>
              <button
                type="submit"
                className={`companion-dock-btn companion-dock-btn--send ${messageText.trim() && !effectiveIsReplying ? 'is-ready' : 'is-disabled'}`}
                disabled={!messageText.trim() || !usable || effectiveIsReplying || callPhase !== 'idle'}
                aria-label="发送消息"
                title={callPhase !== 'idle' ? '请先挂断电话再发送聊天消息' : effectiveIsReplying ? '正在回复，草稿会保留' : '发送消息'}
              >
                {effectiveIsReplying ? <Loader2 size={18} className="companion-spinner" /> : <SendHorizonal size={18} />}
              </button>
            </form>
          </div>
        </section>

        {/* ==================== PC 桌面端专属独立沉浸交互舱 (35% 独立右栏) ==================== */}
        <aside className="companion-desktop-console" aria-label="伴侣独立交互舱">
          {/* 1. 顶部角色名片与切换栏 */}
          <div className="companion-console-header">
            <div className="companion-console-profile">
              <div className="companion-console-avatar-wrap">
                <span className="companion-console-avatar">{character.name[0]}</span>
                <span className="companion-console-dot" />
              </div>
              <div className="companion-console-meta">
                <h3>{character.name}</h3>
                <p>在线 · 随时陪伴倾听</p>
              </div>
            </div>
            <div className="companion-console-header-actions">
              <button type="button" className="companion-hud-chip companion-hud-chip--btn"
                disabled={!usable || isStreaming || callPhase !== 'idle' || !onSendMessage || !onCancelReply}
                onClick={call.start} title="拨打语音电话" aria-label="拨打语音电话">
                <PhoneCall size={14} /><span className="companion-hud-text">打电话</span>
              </button>
              <button
                type="button"
                className="companion-hud-chip companion-hud-chip--btn"
                onClick={e => openPanel('settings', e.currentTarget)}
                disabled={callPhase !== 'idle'}
                title="伴侣偏好设置"
                aria-label="伴侣偏好设置"
              >
                <Settings size={15} />
                <span className="companion-hud-text">设置</span>
              </button>
            </div>
          </div>

          {/* 2. 交互 Tab 选项卡 (仅在开发模式显示，生产打包模式默认专属对话陪伴舱) */}
          {isDev && (
            <div className="companion-console-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={desktopTab === 'chat'}
                className={`companion-console-tab ${desktopTab === 'chat' ? 'is-active' : ''}`}
                onClick={() => setDesktopTab('chat')}
              >
                <MessageCircle size={15} />
                <span>交流对话</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={desktopTab === 'motion'}
                className={`companion-console-tab ${desktopTab === 'motion' ? 'is-active' : ''}`}
                onClick={() => setDesktopTab('motion')}
              >
                <Sparkles size={15} />
                <span>动作与表情</span>
                <span className="companion-console-tab-badge">{character.motions.length}</span>
              </button>
            </div>
          )}

          {/* 3. Tab 内容区 (打包模式下纯净沉浸式对话陪伴) */}
          {(!isDev || desktopTab === 'chat') ? (
            <div className="companion-desktop-chat-pane">
              {/* 消息滚动流 */}
              <div className="companion-desktop-chat-stream" ref={desktopChatStreamRef} onScroll={e => recordChatScroll(e.currentTarget, desktopFollowRef)}>
                {activeMessages.map(msg => (
                  <div key={msg.id} className={`companion-bubble-row companion-bubble-row--${msg.sender}`}>
                    <div className={`companion-bubble companion-bubble--${msg.sender} ${msg.isSticker ? 'companion-bubble--sticker' : ''}`}>
                      <MessageReasoning reasoning={msg.reasoning} thinking={msg.id === 'streaming-assistant' && !msg.text} />
                      <span>{msg.text}</span>
                    </div>
                  </div>
                ))}
                {effectiveIsReplying && !streamingContent && !streamingReasoning && (
                  <div className="companion-bubble-row companion-bubble-row--companion">
                    <div className="companion-bubble companion-bubble--companion companion-bubble--typing">
                      <span className="companion-typing-dot" />
                      <span className="companion-typing-dot" />
                      <span className="companion-typing-dot" />
                    </div>
                  </div>
                )}
              </div>

              {/* 灵感互动气泡 */}
              <div className="companion-desktop-quick-prompts">
                <div className="companion-desktop-quick-scroll">
                  {behavior.quickPrompts.map(item => (
                    <button
                      key={item.label}
                      type="button"
                      className="companion-quick-chip"
                      onClick={() => handleQuickPrompt(item)}
                      disabled={!usable || isStreaming || callPhase !== 'idle'}
                    >
                      <span className="companion-quick-emoji">{item.emoji}</span>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 桌面端高质感输入栏 */}
              <div className="companion-desktop-composer-box">
                <form onSubmit={handleSendMessage} className="companion-desktop-composer-form">
                  {onOpenContext && <button type="button" onClick={onOpenContext} disabled={isStreaming || callPhase !== 'idle'} className="companion-dock-btn mr-2" aria-label="查看上下文与记忆" title="查看上下文与记忆"><Brain size={16} /></button>}
                  <input
                    type="text"
                    className="companion-desktop-composer-input"
                    placeholder={callPhase !== 'idle' ? '通话中，可先写下聊天草稿…' : effectiveIsReplying ? `${character.name} 正在认真回复中…` : isComposerMicRecording ? '正在倾听你说的话...' : `和${character.name}聊聊... (按 Enter 发送)`}
                    value={messageText}
                    onChange={e => editDraft(e.target.value)} onBlur={stopListening}
                    onCompositionStart={() => { isComposingRef.current = true; }}
                    onCompositionEnd={() => { isComposingRef.current = false; }}
                    onKeyDown={handleComposerKeyDown}
                  />
                  <button
                    type="button"
                    className={`companion-dock-btn companion-dock-btn--mic mr-2 ${isComposerMicRecording ? 'is-recording' : ''}`}
                    onClick={handleToggleComposerMic}
                    disabled={isStreaming || callPhase !== 'idle'}
                    title={isComposerMicRecording ? '点击结束语音识别' : '麦克风语音输入'}
                    aria-label="麦克风语音输入"
                  >
                    {isComposerMicRecording ? <MicOff size={16} /> : <Mic size={16} />}
                  </button>
                  <button
                    type="submit"
                    className={`companion-desktop-send-btn ${messageText.trim() && !effectiveIsReplying ? 'is-ready' : ''}`}
                    disabled={!messageText.trim() || !usable || effectiveIsReplying || callPhase !== 'idle'}
                    title="发送消息 (Enter)"
                    aria-label="发送消息"
                  >
                    <SendHorizonal size={16} />
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="companion-desktop-motion-pane">
              {/* 状态与进度条 */}
              <div className="companion-drawer-status-chip">
                <span className={`companion-status-dot ${usable ? 'is-ready' : ''}`} />
                <span>
                  {error
                    ? '加载遇到问题'
                    : !ready
                      ? '正在加载角色模型…'
                      : motionLoading
                        ? '正在切换动作…'
                        : playing
                          ? `${autoIdle ? '动态待机 · ' : ''}正在播放：${activeMotion?.label || motionId}`
                          : '已暂停 · 可拖动进度预览'}
                </span>
              </div>

              <section className="companion-control-section companion-player">
                <div className="companion-playback-row">
                  <button className="companion-play-button" disabled={!usable} aria-label={playing ? '暂停动作' : '播放动作'} onClick={() => {
                    if (!playing && snapshot.time >= snapshot.duration) stage.current?.restart();
                    setPlaying(value => !value);
                  }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
                  <button className="companion-replay-button" disabled={!usable} onClick={replay}><RotateCcw size={14} />重播</button>
                  <label className="companion-speed-label">速度<select aria-label="播放速度" value={speed} onChange={event => setSpeed(Number(event.target.value))} disabled={!usable}><option value="0.5">0.5×</option><option value="1">1×</option><option value="1.5">1.5×</option></select></label>
                </div>
                <input className="companion-range" aria-label="动作进度" type="range" min="0" max={snapshot.duration || 1} step="0.01" value={snapshot.time} disabled={!usable} onChange={event => {
                  const time = Number(event.target.value);
                  stage.current?.seek(time);
                  setSnapshot(value => ({ ...value, time }));
                }} />
                <div className="companion-timeline"><span>{snapshot.time.toFixed(1)}s</span><span>{snapshot.duration.toFixed(1)}s</span></div>
                <div className="companion-options">
                  <label><input type="checkbox" checked={autoIdle} onChange={event => setAutoIdle(event.target.checked)} />动态待机轮巡</label>
                  <label><input type="checkbox" checked={loop} disabled={autoIdle} onChange={event => setLoop(event.target.checked)} />单动作循环</label>
                  <label><input type="checkbox" checked={autoBlink} onChange={event => setAutoBlink(event.target.checked)} />自然眨眼</label>
                  <label><input type="checkbox" checked={lookAt} onChange={event => setLookAt(event.target.checked)} />{sceneGestures ? '视线跟随与拖动转头' : '按住拖动视线跟随'}</label>
                </div>
              </section>

              {/* 全部动作列表 */}
              <section className="companion-control-section">
                <div className="companion-section-heading">
                  <h3>全部动作 · {character.motions.length} 个</h3>
                  <Link
                    href={`/companion/studio?character=${character.id}&motion=${encodeURIComponent(motionId)}`}
                    className="companion-text-button"
                    title="动作工坊：微调关键帧姿态与导出参数"
                  >
                    <Sliders size={12} />
                    <span>动作工坊</span>
                  </Link>
                </div>
                <div className="companion-motion-list" role="region" aria-label="全部动作" tabIndex={0}>
                  {motionGroups.map(group => (
                    <div className="companion-motion-group" key={group}>
                      <h4>{group}<span>{character.motions.filter(motion => motion.group === group).length}</span></h4>
                      <div className="companion-motion-grid">
                        {character.motions.filter(motion => motion.group === group).map(motion => (
                          <button
                            key={motion.id}
                            className={`companion-motion-button ${motionId === motion.id ? 'is-selected' : ''}`}
                            aria-pressed={motionId === motion.id}
                            title={motion.id}
                            disabled={!ready || !!error}
                            onClick={() => {
                              if (motionId === motion.id) replay();
                              else { setMotionId(motion.id); setPlaying(true); }
                            }}
                          >{motion.label}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 表情切换 */}
              <section className="companion-control-section">
                <div className="companion-section-heading"><h3>全部表情 · {character.expressions.length - 1} 个</h3><button className="companion-text-button" onClick={() => stage.current?.blink()} disabled={!usable}><Eye size={14} />眨眨眼</button></div>
                <div className="companion-expression-grid">
                  {character.expressions.map(expression => (
                    <button key={expression.id} className={expressionId === expression.id ? 'is-selected' : ''} aria-pressed={expressionId === expression.id} disabled={!usable} onClick={() => setExpressionId(expression.id)}>{expression.label}</button>
                  ))}
                </div>
              </section>

              {/* 镜头与视角调节 */}
              <section className="companion-control-section companion-view-controls">
                <div className="companion-section-heading">
                  <h3>构图与镜头</h3>
                  <span>参数微调</span>
                </div>
                <div className="companion-framing-switch" role="group" aria-label="构图模式">
                  <button type="button" aria-pressed={framingMode === 'auto'} onClick={() => setFramingMode('auto')}>自适应</button>
                  <button type="button" aria-pressed={framingMode === 'closeup'} onClick={() => setFramingMode('closeup')}>大特写</button>
                  <button type="button" aria-pressed={framingMode === 'half'} onClick={() => setFramingMode('half')}>半身</button>
                  <button type="button" aria-pressed={framingMode === 'full'} onClick={() => setFramingMode('full')}>全身</button>
                </div>

                <label htmlFor="companion-zoom-desk">画面大小 <span>{Math.round(zoom * 100)}%</span></label>
                <input id="companion-zoom-desk" className="companion-range" type="range" min="0.5" max="2.4" step="0.05" value={zoom} disabled={!usable} onChange={event => setZoom(Number(event.target.value))} />

                <label htmlFor="companion-focus-y-desk" style={{ marginTop: '14px' }}>
                  垂直镜头 <span>{focusOffsetY === 0 ? '默认' : focusOffsetY < 0 ? `向上 ${Math.round(-focusOffsetY * 100)}%` : `向下 ${Math.round(focusOffsetY * 100)}%`}</span>
                </label>
                <input id="companion-focus-y-desk" className="companion-range" type="range" min="-1" max="1" step="0.02" value={focusOffsetY} disabled={!usable} onChange={event => setFocusOffsetY(Number(event.target.value))} />

                <button className="companion-reset-button" disabled={!usable} onClick={() => {
                  stage.current?.reset();
                  setExpressionId('');
                  setZoom(1);
                  setFocusOffsetY(0);
                  setFramingMode('auto');
                  setSpeed(1);
                  setPlaying(false);
                }}><RotateCcw size={14} />重置镜头与姿态</button>
              </section>
            </div>
          )}
        </aside>

        {/* 抽屉毛玻璃遮罩 (Drawer Backdrop) - 仅在开发调试模式启用 */}
        {isDev && !panelCollapsed && (
          <div
            className="companion-drawer-backdrop"
            onClick={() => setActivePanel(null)}
            aria-hidden="true"
          />
        )}

        {isDev && (
          <aside
            id="companion-controls-section"
            className={`companion-controls companion-drawer ${panelCollapsed ? '' : 'is-open'}`}
            aria-label="伴侣控制台"
          >
            <div className="companion-drawer-drag-bar" aria-hidden="true" />
          <div className="companion-drawer-header">
            <div className="companion-drawer-title">
              <span className="companion-avatar">{character.name[0]}</span>
              <div>
                <h2>伴侣调节面板</h2>
                <p>{character.name} · 动作、表情与视角调节</p>
              </div>
            </div>
            <button
              type="button"
              className="companion-drawer-close"
              onClick={() => setActivePanel(null)}
              aria-label="关闭调节面板"
              title="关闭调节面板"
            >
              <X size={18} />
            </button>
          </div>

          {/* 引擎与动作状态条移入抽屉控制台 */}
          <div className="companion-drawer-status-chip">
            <span className={`companion-status-dot ${usable ? 'is-ready' : ''}`} />
            <span>
              {error
                ? '加载遇到问题'
                : !ready
                  ? '正在加载角色模型…'
                  : motionLoading
                    ? '正在切换动作…'
                    : playing
                      ? `${autoIdle ? '动态待机 · ' : ''}正在播放：${activeMotion?.label || motionId}`
                      : '已暂停 · 可拖动进度预览'}
            </span>
          </div>

          <section className="companion-control-section">
            <div className="companion-section-heading">
              <h3>此刻的动作 · {character.motions.length} 个</h3>
              <Link
                href={`/companion/studio?character=${character.id}&motion=${encodeURIComponent(motionId)}`}
                className="companion-text-button"
                title="动作工坊：微调关键帧姿态与导出参数"
              >
                <Sliders size={12} />
                <span>动作工坊</span>
              </Link>
            </div>
            <div className="companion-motion-list" role="region" aria-label="全部动作" tabIndex={0}>
              {motionGroups.map(group => (
                <div className="companion-motion-group" key={group}>
                  <h4>{group}<span>{character.motions.filter(motion => motion.group === group).length}</span></h4>
                  <div className="companion-motion-grid">
                    {character.motions.filter(motion => motion.group === group).map(motion => (
                      <button
                        key={motion.id}
                        className={`companion-motion-button ${motionId === motion.id ? 'is-selected' : ''}`}
                        aria-pressed={motionId === motion.id}
                        title={motion.id}
                        disabled={!ready || !!error}
                        onClick={() => {
                          if (motionId === motion.id) replay();
                          else { setMotionId(motion.id); setPlaying(true); }
                        }}
                      >{motion.label}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="companion-control-section">
            <div className="companion-section-heading"><h3>全部表情 · {character.expressions.length - 1} 个</h3><button className="companion-text-button" onClick={() => stage.current?.blink()} disabled={!usable}><Eye size={14} />眨眨眼</button></div>
            <div className="companion-expression-grid">
              {character.expressions.map(expression => (
                <button key={expression.id} className={expressionId === expression.id ? 'is-selected' : ''} aria-pressed={expressionId === expression.id} disabled={!usable} onClick={() => setExpressionId(expression.id)}>{expression.label}</button>
              ))}
            </div>
          </section>

          <section className="companion-control-section companion-player">
            <div className="companion-playback-row">
              <button className="companion-play-button" disabled={!usable} aria-label={playing ? '暂停动作' : '播放动作'} onClick={() => {
                if (!playing && snapshot.time >= snapshot.duration) stage.current?.restart();
                setPlaying(value => !value);
              }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
              <button className="companion-replay-button" disabled={!usable} onClick={replay}><RotateCcw size={14} />重播</button>
              <label className="companion-speed-label">速度<select aria-label="播放速度" value={speed} onChange={event => setSpeed(Number(event.target.value))} disabled={!usable}><option value="0.5">0.5×</option><option value="1">1×</option><option value="1.5">1.5×</option></select></label>
            </div>
            <input className="companion-range" aria-label="动作进度" type="range" min="0" max={snapshot.duration || 1} step="0.01" value={snapshot.time} disabled={!usable} onChange={event => {
              const time = Number(event.target.value);
              stage.current?.seek(time);
              setSnapshot(value => ({ ...value, time }));
            }} />
            <div className="companion-timeline"><span>{snapshot.time.toFixed(1)}s</span><span>{snapshot.duration.toFixed(1)}s</span></div>
            <div className="companion-options">
              <label><input type="checkbox" checked={autoIdle} onChange={event => setAutoIdle(event.target.checked)} />动态待机轮巡</label>
              <label><input type="checkbox" checked={loop} disabled={autoIdle} onChange={event => setLoop(event.target.checked)} />单动作循环</label>
              <label><input type="checkbox" checked={autoBlink} onChange={event => setAutoBlink(event.target.checked)} />自然眨眼</label>
              <label><input type="checkbox" checked={lookAt} onChange={event => setLookAt(event.target.checked)} />{sceneGestures ? '视线跟随与拖动转头' : '按住拖动视线跟随'}</label>
            </div>
          </section>



          <section className="companion-control-section companion-view-controls">
            <div className="companion-section-heading">
              <h3>构图与镜头</h3>
              <span>参数调节</span>
            </div>
            <div className="companion-framing-switch" role="group" aria-label="构图模式">
              <button type="button" aria-pressed={framingMode === 'auto'} onClick={() => setFramingMode('auto')}>自适应</button>
              <button type="button" aria-pressed={framingMode === 'closeup'} onClick={() => setFramingMode('closeup')}>大特写</button>
              <button type="button" aria-pressed={framingMode === 'half'} onClick={() => setFramingMode('half')}>半身</button>
              <button type="button" aria-pressed={framingMode === 'full'} onClick={() => setFramingMode('full')}>全身</button>
            </div>

            <label htmlFor="companion-zoom">画面大小 <span>{Math.round(zoom * 100)}%</span></label>
            <input id="companion-zoom" className="companion-range" type="range" min="0.5" max="2.4" step="0.05" value={zoom} disabled={!usable} onChange={event => setZoom(Number(event.target.value))} />

            <label htmlFor="companion-focus-y" style={{ marginTop: '14px' }}>
              垂直镜头 <span>{focusOffsetY === 0 ? '默认' : focusOffsetY < 0 ? `向上 ${Math.round(-focusOffsetY * 100)}%` : `向下 ${Math.round(focusOffsetY * 100)}%`}</span>
            </label>
            <input id="companion-focus-y" className="companion-range" type="range" min="-1" max="1" step="0.02" value={focusOffsetY} disabled={!usable} onChange={event => setFocusOffsetY(Number(event.target.value))} />

            <button className="companion-reset-button" disabled={!usable} onClick={() => {
              stage.current?.reset();
              setExpressionId('');
              setZoom(1);
              setFocusOffsetY(0);
              setFramingMode('auto');
              setSpeed(1);
              setPlaying(false);
            }}><RotateCcw size={14} />重置镜头与姿态</button>
          </section>

            <div className="companion-preview-note"><span>角色与动作预览</span><p>心动日常，温暖相伴。随时畅聊倾诉。</p><small>{ready ? `${snapshot.meshes} 个网格 · ${snapshot.fps || '—'} FPS` : '本地资源加载中'}</small></div>
        </aside>
        )}

        {/* ==================== 伴侣偏好设置弹窗 (Companion Preferences & Storage Modal) ==================== */}
        {settingsOpen && (
          <dialog ref={dialogRef} className="companion-modal companion-char-picker-backdrop companion-settings-backdrop"
            aria-labelledby="companion-settings-title"
            onCancel={e => { e.preventDefault(); setActivePanel(null); }}
            onClick={e => { if (e.target === e.currentTarget) setActivePanel(null); }}>
            <div className="companion-settings-card" onClick={e => e.stopPropagation()}>
              <div className="companion-settings-header">
                <div className="companion-settings-title-group">
                  <span className="companion-settings-icon-badge"><Settings size={18} /></span>
                  <div>
                    <h4 id="companion-settings-title">伴侣偏好设置</h4>
                    <p className="companion-settings-subtitle">个性化您的陪伴空间与交互体验</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="companion-char-picker-close"
                  onClick={() => setActivePanel(null)}
                  aria-label="关闭设置"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="companion-settings-body">
                {/* 1. 声音与语音 */}
                <div className="companion-settings-group">
                  <div className="companion-settings-group-header">
                    <h5 className="companion-settings-group-title">声音与语音</h5>
                  </div>

                  <div className="companion-setting-row">
                    <div className="companion-setting-info">
                      <div className="companion-setting-label-wrap">
                        <span className="companion-setting-label">伴侣对话语音朗读</span>
                        <span className={`companion-setting-badge ${voiceEnabled ? 'is-active' : 'is-muted'}`}>
                          {voiceEnabled ? '已开启' : '已静音'}
                        </span>
                      </div>
                      <p className="companion-setting-desc">
                        开启后角色回复时由专属 AI 语音轻声朗诵；关闭时保留文字气泡并节省流量。
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`companion-switch ${voiceEnabled ? 'is-on' : ''}`}
                      onClick={() => toggleVoice(!voiceEnabled)}
                      role="switch"
                      aria-checked={voiceEnabled}
                      aria-label="切换对话语音朗读"
                    >
                      <span className="companion-switch-thumb" />
                    </button>
                  </div>

                  <div className="companion-setting-row">
                    <div className="companion-setting-info">
                      <div className="companion-setting-label-wrap">
                        <span className="companion-setting-label">触摸与互动音效</span>
                        <span className={`companion-setting-badge ${sfxEnabled ? 'is-active' : 'is-muted'}`}>
                          {sfxEnabled ? '已开启' : '已静音'}
                        </span>
                      </div>
                      <p className="companion-setting-desc">
                        触摸、点击或拖拽伴侣时的动作音效与轻柔娇嗔语音反馈。
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`companion-switch ${sfxEnabled ? 'is-on' : ''}`}
                      onClick={() => toggleSfx(!sfxEnabled)}
                      role="switch"
                      aria-checked={sfxEnabled}
                      aria-label="切换触摸与互动音效"
                    >
                      <span className="companion-switch-thumb" />
                    </button>
                  </div>
                </div>

                {/* 2. 显示与镜头 */}
                <div className="companion-settings-group">
                  <div className="companion-settings-group-header">
                    <h5 className="companion-settings-group-title">显示与镜头</h5>
                  </div>
                  <p className="companion-immersive-hint">双击角色旁的空白处进入纯陪伴模式，再次双击空白处恢复操作栏。</p>
                  <div className="companion-setting-row companion-setting-row--stacked">
                    <div className="companion-setting-info">
                      <span className="companion-setting-label">角色构图</span>
                      <p className="companion-setting-desc">选择角色在舞台中的取景范围。</p>
                    </div>
                    <div className="companion-framing-switch companion-framing-switch--settings" role="group" aria-label="角色构图">
                      <button type="button" aria-pressed={framingMode === 'auto'} onClick={() => setFramingMode('auto')}>自适应</button>
                      <button type="button" aria-pressed={framingMode === 'closeup'} onClick={() => setFramingMode('closeup')}>大特写</button>
                      <button type="button" aria-pressed={framingMode === 'half'} onClick={() => setFramingMode('half')}>半身</button>
                      <button type="button" aria-pressed={framingMode === 'full'} onClick={() => setFramingMode('full')}>全身</button>
                    </div>
                  </div>
                </div>

                {/* 3. 模型与系统配置 */}
                <div className="companion-settings-footer-card">
                  <Link
                    href="/settings"
                    className="companion-settings-footer-link"
                    onClick={() => setActivePanel(null)}
                  >
                    <div className="companion-settings-footer-info">
                      <strong>系统大模型与 API 配置</strong>
                      <span>伴侣回复直接使用您在全局设置保存的专属模型与密钥</span>
                    </div>
                    <span className="companion-settings-footer-arrow">
                      <ChevronRight size={16} />
                    </span>
                  </Link>
                </div>
              </div>
            </div>
          </dialog>
        )}

        {/* 4. 换装衣橱弹窗 (Wardrobe Modal) */}
        {wardrobeOpen && character.skins && character.skins.length > 0 && (
          <dialog
            ref={dialogRef}
            className="companion-modal companion-settings-modal-backdrop companion-settings-backdrop"
            onCancel={e => { e.preventDefault(); setActivePanel(null); }}
            onClick={e => { if (e.target === e.currentTarget) setActivePanel(null); }}
            aria-labelledby="companion-wardrobe-modal-title"
          >
            <div className="companion-wardrobe-card" onClick={(e) => e.stopPropagation()}>
              <div className="companion-settings-header">
                <div className="companion-settings-title-group">
                  <div className="companion-settings-icon-badge">
                    <Shirt size={20} />
                  </div>
                  <div>
                    <h4 id="companion-wardrobe-modal-title" className="companion-settings-title">
                      换装衣橱 · {character.name}
                    </h4>
                    <p className="companion-settings-subtitle">
                      自由切换伴侣外观服饰与专属场景背景
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="companion-settings-close-btn"
                  onClick={() => setActivePanel(null)}
                  aria-label="关闭换装衣橱"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="companion-wardrobe-grid">
                {character.skins.map((skin) => {
                  const isEquipped = skin.id === currentSkinId;
                  return (
                    <button
                      key={skin.id}
                      type="button"
                      className={`companion-wardrobe-item ${isEquipped ? 'is-active' : ''}`}
                      onClick={() => handleSelectSkin(skin)}
                    >
                      <div className="companion-wardrobe-preview">
                        <img
                          src={skin.card || skin.portrait || '/companion/wardrobe/cards/Nari.ears.webp'}
                          alt={skin.name}
                          className="companion-wardrobe-img"
                          loading="lazy"
                        />
                        {isEquipped && (
                          <div className="companion-wardrobe-badge">
                            <Check size={12} />
                            已穿戴
                          </div>
                        )}
                      </div>
                      <div className="companion-wardrobe-title">{skin.name}</div>
                      {skin.description && (
                        <div className="companion-wardrobe-desc">{skin.description}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </dialog>
        )}
      </div>
    </main>
  );
}
