'use client';

import { useEffect, useRef, useState } from 'react';
import { CallSoundManager, VoiceRecognitionManager } from '@/lib/companion/call-audio';
import { CallSpeechPlayer } from '@/lib/companion/call-speech';
import { primeChatAudio } from '@/lib/companion/chat-audio';
import type { CompanionReply } from '@/lib/companion/reply';
import type { CallPhase } from './CallOverlay';

export type CallActivity = 'permission' | 'ready' | 'listening' | 'recognizing' | 'thinking' | 'preparing' | 'speaking' | 'muted' | 'paused' | 'error';
interface CallError { kind: 'mic' | 'reply' | 'audio'; message: string }
interface Options {
  characterId: string;
  voice?: string;
  ready: boolean;
  isStreaming: boolean;
  streamingContent: string;
  reply?: CompanionReply | null;
  sfxEnabled: boolean;
  onSendMessage?: (text: string) => Promise<void | boolean>;
  onCancelReply?: () => void;
  beforeStart: () => void;
  onListening: () => void;
}

function microphoneError(error: any) {
  switch (error?.error || error?.name) {
    case 'unsupported': return '当前浏览器不支持语音识别，可以继续打字通话，或换用支持语音识别的浏览器。';
    case 'not-allowed': case 'service-not-allowed': case 'NotAllowedError': return '麦克风或语音识别权限未开启。请允许访问后重试，也可以先打字。';
    case 'audio-capture': case 'NotFoundError': return '没有可用的麦克风，请检查设备后重试，也可以先打字。';
    case 'network': return '语音识别连接失败，请重试，也可以先打字。';
    case 'timeout': return '等待麦克风响应超时，请检查权限后重试，也可以先打字。';
    default: return '收音暂时不可用，请重试，也可以先打字。';
  }
}

export function useCompanionCall(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [phase, setPhase] = useState<CallPhase>('idle');
  const phaseRef = useRef<CallPhase>('idle');
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const [typing, setTypingState] = useState(false);
  const typingRef = useRef(false);
  const [hearing, setHearing] = useState('');
  const [userText, setUserText] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [micActivity, setMicActivity] = useState<CallActivity>('ready');
  const [audioActivity, setAudioActivity] = useState<'idle' | 'preparing' | 'speaking'>('idle');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setErrorState] = useState<CallError | null>(null);
  const errorRef = useRef<CallError | null>(null);
  const [visible, setVisible] = useState(true);
  const visibleRef = useRef(true);
  const recognition = useRef<VoiceRecognitionManager | null>(null);
  const sounds = useRef<CallSoundManager | null>(null);
  const player = useRef<CallSpeechPlayer | null>(null);
  const callAudio = useRef<HTMLAudioElement | null>(null);
  const epoch = useRef(0);
  const generating = useRef(false);
  const ownsTurn = useRef(false);
  const lastReply = useRef(options.reply?.id);
  const speechText = useRef('');
  const lastUser = useRef('');
  const dialReady = useRef(false);
  const micReady = useRef(false);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const permissionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actions = useRef({ connect: () => {}, listen: () => {}, submit: (_text: string): boolean => false });

  const changePhase = (value: CallPhase) => { phaseRef.current = value; setPhase(value); };
  const changeBusy = (value: boolean) => { busyRef.current = value; setBusy(value); };
  const changeError = (value: CallError | null) => { errorRef.current = value; setErrorState(value); };
  const later = (callback: () => void, ms: number) => {
    const timer = setTimeout(() => { timers.current.delete(timer); callback(); }, ms);
    timers.current.add(timer);
    return timer;
  };
  const clearPermissionTimer = () => {
    if (permissionTimer.current) { clearTimeout(permissionTimer.current); timers.current.delete(permissionTimer.current); }
    permissionTimer.current = null;
  };
  const stopMic = () => { recognition.current?.stop(); setHearing(''); };
  const stopAudio = () => { player.current?.stop(); player.current = null; setAudioActivity('idle'); };

  const failMic = (reason: unknown) => {
    clearPermissionTimer();
    stopMic();
    changeError({ kind: 'mic', message: microphoneError(reason) });
    setMicActivity('error');
    micReady.current = true; // Keep the text fallback usable even when microphone setup fails.
    actions.current.connect();
  };

  const ensureRecognition = () => {
    if (recognition.current) return recognition.current;
    recognition.current = new VoiceRecognitionManager({
      continuous: true,
      onStart: () => {
        clearPermissionTimer();
        if (phaseRef.current === 'dialing') {
          micReady.current = true;
          stopMic();
          setMicActivity('ready');
          actions.current.connect();
        } else if (phaseRef.current === 'connected' && !busyRef.current && !mutedRef.current && !typingRef.current && visibleRef.current) {
          setMicActivity('listening');
        } else stopMic();
      },
      onInterimResult: text => {
        if (phaseRef.current !== 'connected' || busyRef.current || mutedRef.current || typingRef.current || !visibleRef.current) return;
        setHearing(text);
        setMicActivity('recognizing');
        latest.current.onListening();
      },
      onFinalResult: text => {
        if (phaseRef.current !== 'connected' || mutedRef.current || typingRef.current || !visibleRef.current) return;
        actions.current.submit(text);
      },
      onError: reason => { if (phaseRef.current !== 'idle') failMic(reason); },
    });
    return recognition.current;
  };

  const listen = () => {
    if (phaseRef.current !== 'connected' || busyRef.current || mutedRef.current || typingRef.current || !visibleRef.current || errorRef.current) return;
    if (!VoiceRecognitionManager.isSupported()) { failMic({ error: 'unsupported' }); return; }
    setMicActivity('permission');
    clearPermissionTimer();
    permissionTimer.current = later(() => failMic({ error: 'timeout' }), 12000);
    ensureRecognition().start();
  };

  const connect = () => {
    if (phaseRef.current !== 'dialing' || !dialReady.current || !micReady.current) return;
    clearPermissionTimer();
    sounds.current?.stopRing();
    if (latest.current.sfxEnabled) sounds.current?.playConnect();
    changePhase('answering');
    later(() => {
      if (phaseRef.current !== 'answering') return;
      changePhase('connected');
    }, 250);
  };

  const createPlayer = () => {
    stopAudio();
    const turn = epoch.current;
    const current = () => turn === epoch.current && phaseRef.current === 'connected';
    const speech = new CallSpeechPlayer({
      voice: latest.current.voice,
      audio: callAudio.current || undefined,
      onPreparing: () => { if (current()) setAudioActivity('preparing'); },
      onPlaying: text => { if (current()) { setAudioActivity('speaking'); setSubtitle(text); } },
      onIdle: () => {
        if (!current()) return;
        setAudioActivity('idle');
        if (!generating.current) { ownsTurn.current = false; changeBusy(false); }
      },
      onError: reason => {
        if (!current()) return;
        generating.current = false;
        ownsTurn.current = false;
        latest.current.onCancelReply?.();
        setAudioActivity('idle');
        changeBusy(false);
        setSubtitle(speechText.current);
        changeError({ kind: 'audio', message: (reason as any)?.name === 'NotAllowedError' ? '浏览器暂停了语音播放，点按重试即可继续。' : '语音暂时无法播放，文字已保留，可以重试播放。' });
      },
    });
    player.current = speech;
    return speech;
  };

  const submit = (text: string) => {
    text = text.trim();
    if (!text || phaseRef.current !== 'connected' || busyRef.current || latest.current.isStreaming || !latest.current.onSendMessage) return false;
    epoch.current++;
    stopMic();
    clearPermissionTimer();
    changeError(null);
    changeBusy(true);
    ownsTurn.current = true;
    generating.current = true;
    lastUser.current = text;
    lastReply.current = latest.current.reply?.id;
    setUserText(text);
    setSubtitle('');
    speechText.current = '';
    const turn = epoch.current;
    createPlayer();
    latest.current.onListening();
    void latest.current.onSendMessage(text).then(success => {
      if (success !== false || turn !== epoch.current || phaseRef.current !== 'connected') return;
      generating.current = false;
      ownsTurn.current = false;
      stopAudio();
      changeBusy(false);
      changeError({ kind: 'reply', message: '这次回复没有完成，你说的话已保留，可以重试。' });
    }).catch(() => {
      if (turn !== epoch.current || phaseRef.current !== 'connected') return;
      generating.current = false;
      ownsTurn.current = false;
      stopAudio();
      changeBusy(false);
      changeError({ kind: 'reply', message: '回复连接失败，你说的话已保留，可以重试。' });
    });
    return true;
  };
  actions.current = { connect, listen, submit };

  const interrupt = () => {
    epoch.current++;
    ownsTurn.current = false;
    generating.current = false;
    stopMic();
    stopAudio();
    latest.current.onCancelReply?.();
    changeBusy(false);
  };

  const hangUp = () => {
    changePhase('idle'); // Block all late callbacks before stopping asynchronous work.
    interrupt();
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
    permissionTimer.current = null;
    sounds.current?.stopAll();
    if (latest.current.sfxEnabled) sounds.current?.playHangUp();
    setCollapsed(false);
    typingRef.current = false;
    setTypingState(false);
    changeError(null);
  };

  const start = () => {
    if (phaseRef.current !== 'idle' || !latest.current.ready || latest.current.isStreaming || !latest.current.onSendMessage || !latest.current.onCancelReply) return false;
    latest.current.beforeStart();
    callAudio.current ||= new Audio();
    primeChatAudio(callAudio.current);
    epoch.current++;
    changePhase('dialing');
    setDuration(0);
    setUserText('');
    setSubtitle('');
    setHearing('');
    mutedRef.current = false;
    setMuted(false);
    changeBusy(false);
    changeError(null);
    setCollapsed(false);
    typingRef.current = false;
    setTypingState(false);
    dialReady.current = false;
    micReady.current = false;
    sounds.current ||= new CallSoundManager();
    if (latest.current.sfxEnabled) sounds.current.playRing();
    setMicActivity('permission');
    later(() => { dialReady.current = true; actions.current.connect(); }, 1200);
    if (!VoiceRecognitionManager.isSupported()) failMic({ error: 'unsupported' });
    else {
      permissionTimer.current = later(() => failMic({ error: 'timeout' }), 12000);
      ensureRecognition().start();
    }
    return true;
  };

  const retry = () => {
    const failure = errorRef.current;
    changeError(null);
    if (failure?.kind === 'audio' && speechText.current) {
      stopAudio();
      if (callAudio.current) primeChatAudio(callAudio.current);
      epoch.current++;
      changeBusy(true);
      createPlayer().append(speechText.current, true);
    } else if (failure?.kind === 'reply') submit(lastUser.current);
    else {
      typingRef.current = false;
      setTypingState(false);
      mutedRef.current = false;
      setMuted(false);
      listen(); // Called directly from the retry gesture for browser microphone permissions.
    }
  };

  useEffect(() => {
    if (phase !== 'connected') return;
    const startedAt = Date.now();
    const timer = setInterval(() => setDuration(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    const greeting = options.characterId === 'yume' ? '喂，是你呀。想聊点什么？' : '喂，我在呢。今天过得怎么样？';
    setSubtitle(greeting);
    // A failed microphone setup keeps a clear text fallback instead of playing over the error.
    if (!errorRef.current) {
      changeBusy(true);
      speechText.current = greeting;
      createPlayer().append(greeting, true);
    }
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (!ownsTurn.current || phase !== 'connected') return;
    speechText.current = options.streamingContent;
    player.current?.append(options.streamingContent);
  }, [options.streamingContent, phase]);

  useEffect(() => {
    const reply = options.reply;
    if (!reply || reply.id === lastReply.current) return;
    lastReply.current = reply.id;
    if (!ownsTurn.current || phaseRef.current !== 'connected') return;
    generating.current = false;
    speechText.current = reply.content;
    player.current?.append(reply.content, true);
  }, [options.reply]);

  useEffect(() => {
    if (phase !== 'connected') return;
    if (busy || muted || typing || error || !visible) { stopMic(); clearPermissionTimer(); }
    else actions.current.listen();
  }, [phase, busy, muted, typing, error, visible]);

  useEffect(() => {
    const changed = () => {
      visibleRef.current = !document.hidden;
      setVisible(!document.hidden);
      if (document.hidden) recognition.current?.stop();
    };
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);

  useEffect(() => () => {
    phaseRef.current = 'idle';
    epoch.current++;
    for (const timer of timers.current) clearTimeout(timer);
    recognition.current?.destroy();
    player.current?.stop();
    sounds.current?.stopAll();
    if (ownsTurn.current) latest.current.onCancelReply?.();
  }, []);

  const activity: CallActivity = error ? 'error' : audioActivity !== 'idle' ? audioActivity : busy ? 'thinking' : muted ? 'muted' : !visible || typing ? 'paused' : micActivity;
  return {
    phase, duration, muted, collapsed, hearing, userText, subtitle, busy, activity, error,
    speaking: audioActivity === 'speaking', preparing: audioActivity === 'preparing', typing,
    start, hangUp, interrupt, retry, submit,
    useTextInstead: () => {
      stopMic();
      clearPermissionTimer();
      changeError(null);
      mutedRef.current = true;
      setMuted(true);
      typingRef.current = true;
      setTypingState(true);
      micReady.current = true;
      connect();
    },
    toggleCollapse: () => setCollapsed(value => !value),
    toggleMute: () => {
      mutedRef.current = !mutedRef.current;
      setMuted(mutedRef.current);
      if (mutedRef.current) stopMic();
      else listen();
    },
    setTyping: (value: boolean) => { typingRef.current = value; setTypingState(value); if (value) stopMic(); },
  };
}
