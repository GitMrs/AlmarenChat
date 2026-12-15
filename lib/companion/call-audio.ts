'use client';

/**
 * 伴侣通话音效管理器 (复用经过 CC0 许可的电话音效)
 */
export class CallSoundManager {
  private ringAudio: HTMLAudioElement | null = null;
  private connectAudio: HTMLAudioElement | null = null;
  private hangUpAudio: HTMLAudioElement | null = null;

  private getAudio(src: string): HTMLAudioElement {
    const audio = new Audio(src);
    audio.preload = 'auto';
    return audio;
  }

  playRing() {
    this.stopAll();
    try {
      if (!this.ringAudio) {
        this.ringAudio = this.getAudio('/companion/audio/sounds/ringback.mp3');
        this.ringAudio.loop = true;
      }
      this.ringAudio.currentTime = 0;
      void this.ringAudio.play().catch(e => console.warn('[CallSound] Ring blocked or failed:', e));
    } catch (e) {
      console.warn('[CallSound] Error starting ring:', e);
    }
  }

  stopRing() {
    if (this.ringAudio) {
      this.ringAudio.pause();
      this.ringAudio.currentTime = 0;
    }
  }

  playConnect() {
    this.stopRing();
    try {
      if (!this.connectAudio) {
        this.connectAudio = this.getAudio('/companion/audio/sounds/connect.ogg');
      }
      this.connectAudio.currentTime = 0;
      void this.connectAudio.play().catch(e => console.warn('[CallSound] Connect tone failed:', e));
    } catch (e) {
      console.warn('[CallSound] Error playing connect tone:', e);
    }
  }

  playHangUp() {
    this.stopRing();
    try {
      if (!this.hangUpAudio) {
        this.hangUpAudio = this.getAudio('/companion/audio/sounds/hang-up.mp3');
      }
      this.hangUpAudio.currentTime = 0;
      void this.hangUpAudio.play().catch(e => console.warn('[CallSound] HangUp tone failed:', e));
    } catch (e) {
      console.warn('[CallSound] Error playing hangup tone:', e);
    }
  }

  stopAll() {
    this.stopRing();
    if (this.connectAudio) {
      this.connectAudio.pause();
      this.connectAudio.currentTime = 0;
    }
    if (this.hangUpAudio) {
      this.hangUpAudio.pause();
      this.hangUpAudio.currentTime = 0;
    }
  }
}

/**
 * 浏览器原生语音识别 (Web Speech API) 管理器
 */
export interface VoiceRecognitionOptions {
  lang?: string;
  continuous?: boolean;
  onStart?: () => void;
  onInterimResult?: (transcript: string) => void;
  onFinalResult?: (transcript: string) => void;
  onError?: (error: any) => void;
  onEnd?: () => void;
}

export class VoiceRecognitionManager {
  private recognition: any = null;
  private options: VoiceRecognitionOptions;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: VoiceRecognitionOptions = {}) { this.options = options; }

  static isSupported(): boolean {
    return typeof window !== 'undefined' && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  }

  start() {
    if (this.recognition || this.restartTimer) return;
    const Engine = typeof window !== 'undefined' && ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    if (!Engine) {
      this.options.onError?.({ error: 'unsupported' });
      return;
    }
    const recognition = new Engine();
    this.recognition = recognition;
    const current = () => this.recognition === recognition;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = this.options.lang || 'zh-CN';
    recognition.onstart = () => { if (current()) this.options.onStart?.(); };
    recognition.onresult = (event: any) => {
      if (!current()) return;
      let interim = '', final = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) final += event.results[i][0].transcript;
        else interim += event.results[i][0].transcript;
      }
      if (interim) this.options.onInterimResult?.(interim);
      if (final.trim()) {
        this.stop(); // Ignore late results emitted by stop/abort or an older engine.
        this.options.onFinalResult?.(final.trim());
        this.options.onEnd?.();
      }
    };
    recognition.onerror = (event: any) => {
      if (!current()) return;
      if (event.error === 'no-speech') return;
      this.stop();
      this.options.onError?.(event);
      this.options.onEnd?.();
    };
    recognition.onend = () => {
      if (!current()) return;
      this.recognition = null;
      if (this.options.continuous !== false) {
        this.restartTimer = setTimeout(() => { this.restartTimer = null; this.start(); }, 250);
      } else this.options.onEnd?.();
    };
    try { recognition.start(); }
    catch (error) {
      this.stop();
      this.options.onError?.(error);
      this.options.onEnd?.();
    }
  }

  stop() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const recognition = this.recognition;
    this.recognition = null;
    if (!recognition) return;
    recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
    try { recognition.abort ? recognition.abort() : recognition.stop(); } catch { /* Already stopped. */ }
  }

  destroy() { this.stop(); }
}
