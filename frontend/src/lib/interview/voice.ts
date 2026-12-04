/**
 * The interviewer's voice. Two honest backends:
 *   - "server": audio synthesised by the ai-service TTS provider (credential-dependent), played
 *     through an AnalyserNode so the avatar's mouth follows the real waveform.
 *   - "browser": the OS voice via speechSynthesis. No waveform is exposed, so the mouth level is
 *     driven from word-boundary events (approximate, and labelled as such in the UI).
 * Every utterance is cancellable; `speak` resolves when playback ends or is cancelled.
 */
export type VoiceBackend = "server" | "browser" | "none";

export interface SpeakOptions {
  /** Fetches server audio for this utterance; return null/throw to fall back to the browser voice. */
  fetchAudio?: (signal: AbortSignal) => Promise<Blob | null>;
  onLevel?: (level: number) => void;
  onBackend?: (b: VoiceBackend) => void;
  rate?: number;
}

export function browserVoiceAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const en = voices.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  const pool = en.length ? en : voices;
  return (
    pool.find((v) => /natural|neural|premium|enhanced/i.test(v.name)) ||
    pool.find((v) => /samantha|aria|jenny|google us english|serena|karen/i.test(v.name)) ||
    pool.find((v) => v.default) ||
    pool[0]
  );
}

export class InterviewerVoice {
  private ctx: AudioContext | null = null;
  private abort: AbortController | null = null;
  private source: AudioBufferSourceNode | null = null;
  private raf = 0;
  private finish: (() => void) | null = null;
  private serverDisabled = false;

  /** Call from a user gesture (e.g. the "Start" click) so autoplay policies allow audio. */
  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) this.ctx = new Ctx();
    }
    void this.ctx?.resume().catch(() => undefined);
    if (browserVoiceAvailable()) window.speechSynthesis.getVoices();
  }

  /** After a 503 (TTS not configured) we stop asking the server for the rest of the session. */
  disableServer() {
    this.serverDisabled = true;
  }

  get speaking() {
    return this.finish !== null;
  }

  cancel() {
    this.abort?.abort();
    this.abort = null;
    try {
      this.source?.stop();
    } catch {
      /* already stopped */
    }
    this.source = null;
    if (browserVoiceAvailable()) window.speechSynthesis.cancel();
    cancelAnimationFrame(this.raf);
    const f = this.finish;
    this.finish = null;
    f?.();
  }

  async speak(text: string, opts: SpeakOptions = {}): Promise<VoiceBackend> {
    this.cancel();
    const abort = new AbortController();
    this.abort = abort;
    const done = new Promise<void>((resolve) => (this.finish = resolve));

    if (opts.fetchAudio && !this.serverDisabled && this.ctx) {
      try {
        const blob = await opts.fetchAudio(abort.signal);
        if (abort.signal.aborted) return "none";
        if (blob && blob.size > 44) {
          const buf = await this.ctx.decodeAudioData(await blob.arrayBuffer());
          if (abort.signal.aborted) return "none";
          opts.onBackend?.("server");
          this.playBuffer(buf, opts.onLevel);
          await done;
          opts.onLevel?.(0);
          return "server";
        }
      } catch (err) {
        if (abort.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return "none";
        // fall through to the browser voice
      }
    }

    if (!browserVoiceAvailable()) {
      // No voice at all: the caption is the only channel. Leave a short reading pause.
      opts.onBackend?.("none");
      const t = window.setTimeout(() => this.end(), Math.min(9000, 1200 + text.length * 45));
      abort.signal.addEventListener("abort", () => clearTimeout(t));
      await done;
      return "none";
    }

    opts.onBackend?.("browser");
    this.speakBrowser(text, opts);
    await done;
    opts.onLevel?.(0);
    return "browser";
  }

  private end() {
    cancelAnimationFrame(this.raf);
    const f = this.finish;
    this.finish = null;
    this.abort = null;
    f?.();
  }

  private playBuffer(buf: AudioBuffer, onLevel?: (l: number) => void) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    analyser.connect(ctx.destination);
    this.source = src;
    const data = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      onLevel?.(Math.min(1, Math.sqrt(sum / data.length) * 4));
      this.raf = requestAnimationFrame(tick);
    };
    src.onended = () => {
      if (this.source === src) this.source = null;
      this.end();
    };
    src.start();
    if (onLevel) this.raf = requestAnimationFrame(tick);
  }

  private speakBrowser(text: string, opts: SpeakOptions) {
    const synth = window.speechSynthesis;
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = opts.rate ?? 1;
    u.pitch = 1;
    let pulse = 0;
    const decay = () => {
      pulse *= 0.86;
      // A gentle carrier keeps the mouth moving between boundary events while audio plays.
      opts.onLevel?.(Math.min(1, 0.18 + pulse + Math.random() * 0.12));
      this.raf = requestAnimationFrame(decay);
    };
    u.onstart = () => {
      if (opts.onLevel) this.raf = requestAnimationFrame(decay);
    };
    u.onboundary = () => {
      pulse = 0.55 + Math.random() * 0.3;
    };
    // Watchdog: some browsers never fire onend (or have no voices at all). Never hang the turn.
    const words = text.split(/\s+/).length;
    const watchdog = window.setTimeout(() => {
      if (this.finish) {
        synth.cancel();
        this.end();
      }
    }, 2500 + (words / 2.2) * 1000 / (opts.rate ?? 1));
    u.onend = () => {
      clearTimeout(watchdog);
      this.end();
    };
    u.onerror = () => {
      clearTimeout(watchdog);
      this.end();
    };
    synth.cancel();
    synth.speak(u);
    // Chrome can stall long utterances; resume() nudges it.
    const keepAlive = window.setInterval(() => {
      if (!this.finish) return clearInterval(keepAlive);
      if (synth.paused) synth.resume();
    }, 5000);
  }
}
