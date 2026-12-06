import { tts } from '@/lib/client/api';
import { primeChatAudio } from './chat-audio';
import { cleanMarkdownForTTS } from '@/lib/tts/markdown-cleaner';

interface SpeechSegment { text: string; audio?: Promise<Blob> }
interface CallSpeechOptions {
  voice?: string;
  audio?: HTMLAudioElement;
  onPreparing: () => void;
  onPlaying: (text: string) => void;
  onIdle: () => void;
  onError: (error: unknown) => void;
}

/** One cancellable turn. Only complete sentences are spoken while text is arriving. */
export class CallSpeechPlayer {
  private controller = new AbortController();
  private queue: SpeechSegment[] = [];
  private consumed = '';
  private running = false;
  private stopped = false;
  private audio: HTMLAudioElement;
  private objectUrl: string | null = null;

  constructor(private options: CallSpeechOptions) {
    this.audio = options.audio || new Audio();
    if (!options.audio) primeChatAudio(this.audio);
  }

  append(text: string, final = false) {
    if (this.stopped || !text.startsWith(this.consumed)) return;
    let rest = text.slice(this.consumed.length);
    while (rest) {
      const sentence = rest.match(/^[\s\S]*?[。！？!?；;\n](?:[”’」』"]|\s)*/)?.[0];
      let part = sentence && sentence.length <= 140 ? sentence : '';
      if (!part && rest.length >= 140) {
        const prefix = rest.slice(0, 140);
        const boundary = Math.max(prefix.lastIndexOf('，'), prefix.lastIndexOf(','), prefix.lastIndexOf(' '));
        part = rest.slice(0, boundary >= 40 ? boundary + 1 : 140);
      }
      if (!part && final) part = rest;
      if (!part) break;
      this.consumed += part;
      rest = rest.slice(part.length);
      const spoken = cleanMarkdownForTTS(part).trim();
      if (spoken) this.queue.push({ text: spoken });
    }
    this.prepareNext();
    void this.pump();
  }

  private prepareNext() {
    const next = this.queue[0];
    if (!next || next.audio || this.stopped) return;
    next.audio = tts.synthesizeBlob(next.text, { voice: this.options.voice }, this.controller.signal);
    // Prefetch one sentence while the previous one plays; pump handles failures.
    void next.audio.catch(() => {});
  }

  private async pump() {
    if (this.running || this.stopped) return;
    if (!this.queue.length) {
      this.options.onIdle();
      return;
    }
    this.running = true;
    try {
      while (this.queue.length && !this.stopped) {
        this.options.onPreparing();
        this.prepareNext();
        const segment = this.queue.shift()!;
        const blob = await segment.audio!;
        if (this.stopped) return;
        this.prepareNext();
        const url = URL.createObjectURL(blob);
        this.objectUrl = url;
        this.audio.src = url;
        try {
          await new Promise<void>((resolve, reject) => {
            const playing = () => { if (!this.stopped) this.options.onPlaying(segment.text); };
            const ended = () => done();
            const failed = () => done(new Error('语音播放失败'));
            const aborted = () => done(new DOMException('Aborted', 'AbortError'));
            const cleanup = () => {
              this.controller.signal.removeEventListener('abort', aborted);
              if (this.audio.onplaying === playing) this.audio.onplaying = null;
              if (this.audio.onended === ended) this.audio.onended = null;
              if (this.audio.onerror === failed) this.audio.onerror = null;
            };
            const done = (error?: unknown) => { cleanup(); error ? reject(error) : resolve(); };
            this.controller.signal.addEventListener('abort', aborted, { once: true });
            this.audio.onplaying = playing;
            this.audio.onended = ended;
            this.audio.onerror = failed;
            void this.audio.play().catch(done);
          });
        } finally {
          URL.revokeObjectURL(url);
          if (this.objectUrl === url) this.objectUrl = null;
        }
      }
    } catch (error) {
      if (!this.stopped) { this.stop(); this.options.onError(error); }
    } finally {
      this.running = false;
    }
    if (!this.stopped && !this.queue.length) this.options.onIdle();
  }

  stop() {
    this.stopped = true;
    this.queue = [];
    this.controller.abort();
    this.audio.onplaying = null;
    this.audio.onended = null;
    this.audio.onerror = null;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }
}
