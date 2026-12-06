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

// ---------------------------------------------------------------- voice preferences

export type VoiceAccent = "en-IN" | "en-US" | "en-GB" | "any";
export const ACCENTS: Array<{ id: VoiceAccent; label: string }> = [
  { id: "en-IN", label: "Indian English" },
  { id: "en-US", label: "American English" },
  { id: "en-GB", label: "British English" },
  { id: "any", label: "Any English voice" },
];
export interface VoicePrefs {
  accent: VoiceAccent;
  /** SpeechSynthesisVoice.voiceURI chosen by the user, or null for the best match for the accent. */
  voiceURI: string | null;
  /** 0.7 - 1.4 */
  rate: number;
  /** "server" uses the configured server TTS (if any); "browser" always uses the device voice. */
  source: "browser" | "server";
}
// "server" only takes effect when server TTS is configured; otherwise the device voice is used.
export const DEFAULT_VOICE_PREFS: VoicePrefs = { accent: "en-IN", voiceURI: null, rate: 1, source: "server" };
const PREFS_KEY = "voxprep.voice.v1";

export function loadVoicePrefs(): VoicePrefs {
  if (typeof window === "undefined") return DEFAULT_VOICE_PREFS;
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_KEY) || "null") as Partial<VoicePrefs> | null;
    if (!raw) return DEFAULT_VOICE_PREFS;
    return {
      accent: ACCENTS.some((a) => a.id === raw.accent) ? (raw.accent as VoiceAccent) : DEFAULT_VOICE_PREFS.accent,
      voiceURI: typeof raw.voiceURI === "string" ? raw.voiceURI : null,
      rate: clampRate(Number(raw.rate ?? 1)),
      source: raw.source === "server" ? "server" : "browser",
    };
  } catch {
    return DEFAULT_VOICE_PREFS;
  }
}

export function saveVoicePrefs(p: VoicePrefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode: preference lasts for this page only */
  }
}

export function clampRate(r: number) {
  return Number.isFinite(r) ? Math.min(1.4, Math.max(0.7, Math.round(r * 20) / 20)) : 1;
}

const langOf = (v: SpeechSynthesisVoice) => (v.lang || "").replace("_", "-").toLowerCase();

/** Device voices for an accent (English only). Empty until the browser has loaded its voice list. */
export function voicesFor(accent: VoiceAccent): SpeechSynthesisVoice[] {
  if (!browserVoiceAvailable()) return [];
  const all = window.speechSynthesis.getVoices().filter((v) => langOf(v).startsWith("en"));
  const pool = accent === "any" ? all : all.filter((v) => langOf(v) === accent.toLowerCase());
  return [...pool].sort((a, b) => Number(quality(b)) - Number(quality(a)) || a.name.localeCompare(b.name));
}

const quality = (v: SpeechSynthesisVoice) => /natural|neural|premium|enhanced|google/i.test(v.name);

/** Subscribe to the (async) voice list; returns an unsubscribe function. */
export function onVoicesChanged(cb: () => void): () => void {
  if (!browserVoiceAvailable()) return () => undefined;
  const synth = window.speechSynthesis;
  synth.addEventListener?.("voiceschanged", cb);
  const t = window.setTimeout(cb, 250); // some browsers populate without firing the event
  return () => {
    synth.removeEventListener?.("voiceschanged", cb);
    clearTimeout(t);
  };
}

/** The voice that will actually be used for these preferences (exact choice, else best for the accent). */
export function resolveVoice(p: VoicePrefs): SpeechSynthesisVoice | null {
  if (!browserVoiceAvailable()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  if (p.voiceURI) {
    const exact = voices.find((v) => v.voiceURI === p.voiceURI);
    if (exact) return exact;
  }
  const accentPool = voicesFor(p.accent);
  if (accentPool.length) return accentPool[0];
  const en = voicesFor("any");
  return en.find((v) => v.default) || en[0] || voices.find((v) => v.default) || voices[0];
}

export class InterviewerVoice {
  private ctx: AudioContext | null = null;
  private abort: AbortController | null = null;
  private source: AudioBufferSourceNode | null = null;
  private raf = 0;
  private finish: (() => void) | null = null;
  private serverDisabled = false;
  private prefs: VoicePrefs = loadVoicePrefs();

  /** Apply the candidate's voice choice; used for every following utterance. */
  setPrefs(p: VoicePrefs) {
    this.prefs = { ...p, rate: clampRate(p.rate) };
  }

  get currentPrefs() {
    return this.prefs;
  }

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

    if (opts.fetchAudio && this.prefs.source === "server" && !this.serverDisabled && this.ctx) {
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
    src.playbackRate.value = this.prefs.rate;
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
    const v = resolveVoice(this.prefs);
    if (v) {
      u.voice = v;
      u.lang = v.lang;
    } else if (this.prefs.accent !== "any") {
      u.lang = this.prefs.accent;
    }
    const rate = opts.rate ?? this.prefs.rate;
    u.rate = rate;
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
    }, 2500 + ((words / 2.2) * 1000) / rate);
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
