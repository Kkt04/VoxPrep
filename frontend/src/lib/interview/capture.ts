/**
 * Captures one spoken answer from the candidate's microphone stream.
 *
 * - Voice activity: RMS per ~85 ms frame against a noise floor calibrated during the first
 *   ~0.6 s. Speech starts after 3 loud frames; the answer auto-ends after `silenceMs` of quiet
 *   once speech was heard. If nothing is said within `noSpeechMs`, `onNoSpeech` fires.
 * - Audio: mono PCM, downsampled to 16 kHz WAV (what the server-side ASR expects).
 * - Live captions: the browser SpeechRecognition API when present (Chrome/Edge/Safari). It is a
 *   preview only; the server transcribes the WAV with its own ASR when configured.
 * Muting the mic pauses the silence/no-speech timers instead of ending the answer.
 */
import { downsample, encodeWavPcm16 } from "../../hooks/useAudioRecorder";

export interface CaptureCallbacks {
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
  onCaption?: (text: string) => void;
  onAutoEnd?: (reason: "silence" | "max_length") => void;
  onNoSpeech?: () => void;
  isMuted?: () => boolean;
}

export interface CaptureResult {
  blob: Blob | null;
  durationS: number;
  speechDetected: boolean;
  transcript: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function browserCaptionsAvailable() {
  return recognitionCtor() !== null;
}

const TARGET_RATE = 16000;

export type VadEvent = "speech_start" | "silence" | "no_speech" | "max_length" | null;

/**
 * Pure end-of-speech detector over per-frame RMS values (unit-tested without audio APIs).
 * The quietest of the first ~0.6 s of frames is the noise floor; speech = 3 consecutive frames
 * above max(0.012, 3.2 × floor). Muted frames advance no timers.
 */
export class VoiceActivityDetector {
  private floor = 0;
  private calibrated = 0;
  private loud = 0;
  private quietMs = 0;
  private waitedMs = 0;
  private elapsedMs = 0;
  private noSpeechFired = false;
  private done = false;
  speech = false;
  private silenceMs: number;
  private noSpeechMs: number;
  private maxMs: number;

  constructor(o: { silenceMs?: number; noSpeechMs?: number; maxS?: number } = {}) {
    this.silenceMs = o.silenceMs ?? 1600;
    this.noSpeechMs = o.noSpeechMs ?? 12000;
    this.maxMs = (o.maxS ?? 180) * 1000;
  }

  push(rms: number, frameMs: number, muted = false): VadEvent {
    if (this.done) return null;
    this.elapsedMs += frameMs;
    if (this.calibrated * frameMs < 600) {
      this.floor = this.calibrated === 0 ? rms : Math.min(this.floor, rms);
      this.calibrated++;
    }
    const threshold = Math.max(0.012, this.floor * 3.2);
    let ev: VadEvent = null;
    if (!muted && rms > threshold) {
      this.loud++;
      this.quietMs = 0;
      if (!this.speech && this.loud >= 3) {
        this.speech = true;
        ev = "speech_start";
      }
    } else {
      this.loud = 0;
      if (!this.speech && rms < threshold * 0.6) this.floor = this.floor * 0.97 + rms * 0.03;
      if (!muted) this.quietMs += frameMs;
    }
    if (ev) return ev;
    if (muted) return null;
    if (this.speech && this.quietMs >= this.silenceMs) {
      this.done = true;
      return "silence";
    }
    if (!this.speech) {
      this.waitedMs += frameMs;
      if (!this.noSpeechFired && this.waitedMs >= this.noSpeechMs) {
        this.noSpeechFired = true;
        return "no_speech";
      }
    }
    if (this.elapsedMs >= this.maxMs) {
      this.done = true;
      return "max_length";
    }
    return null;
  }
}

export class AnswerCapture {
  private ctx: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private rate = 48000;
  private rec: SpeechRecognitionLike | null = null;
  private finals = "";
  private interim = "";
  private active = false;
  private startedAt = 0;
  speechDetected = false;

  constructor(
    private stream: MediaStream,
    private cb: CaptureCallbacks = {},
    private opts: { silenceMs?: number; noSpeechMs?: number; maxS?: number; captions?: boolean; lang?: string } = {}
  ) {}

  get transcript() {
    return `${this.finals} ${this.interim}`.replace(/\s+/g, " ").trim();
  }

  async start() {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume().catch(() => undefined);
    this.ctx = ctx;
    this.rate = ctx.sampleRate;
    this.src = ctx.createMediaStreamSource(this.stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    this.node = node;
    const frameMs = (4096 / this.rate) * 1000;
    const vad = new VoiceActivityDetector({ silenceMs: this.opts.silenceMs, noSpeechMs: this.opts.noSpeechMs, maxS: this.opts.maxS });
    this.active = true;
    this.startedAt = performance.now();

    node.onaudioprocess = (e) => {
      if (!this.active) return;
      const input = e.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(input));
      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      this.cb.onLevel?.(Math.min(1, rms * 9));
      const ev = vad.push(rms, frameMs, this.cb.isMuted?.() ?? false);
      if (ev === "speech_start") {
        this.speechDetected = true;
        this.cb.onSpeechStart?.();
      } else if (ev === "no_speech") this.cb.onNoSpeech?.();
      else if (ev === "silence" || ev === "max_length") {
        this.active = false;
        this.cb.onAutoEnd?.(ev);
      }
    };
    this.src.connect(node);
    // ScriptProcessor only runs when connected to the destination; route through a muted gain.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink);
    sink.connect(ctx.destination);

    if (this.opts.captions !== false) this.startRecognition();
  }

  private startRecognition() {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = this.opts.lang ?? "en-US";
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) this.finals = `${this.finals} ${r[0].transcript}`;
          else interim += r[0].transcript;
        }
        this.interim = interim;
        this.cb.onCaption?.(this.transcript);
      };
      rec.onerror = () => undefined;
      rec.onend = () => {
        // Chrome ends recognition after its own silence window; keep it alive while capturing.
        if (this.rec === rec && this.ctx) {
          this.finals = `${this.finals} ${this.interim}`;
          this.interim = "";
          try {
            rec.start();
          } catch {
            /* ignore */
          }
        }
      };
      rec.start();
      this.rec = rec;
    } catch {
      this.rec = null;
    }
  }

  private teardown() {
    this.active = false;
    const rec = this.rec;
    this.rec = null;
    try {
      rec?.stop();
    } catch {
      /* ignore */
    }
    this.node?.disconnect();
    this.src?.disconnect();
    if (this.node) this.node.onaudioprocess = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }

  /** Stops and returns the answer. Waits briefly for the last caption result to land. */
  async stop(): Promise<CaptureResult> {
    const durationS = (performance.now() - this.startedAt) / 1000;
    this.teardown();
    if (recognitionCtor()) await new Promise((r) => setTimeout(r, 350));
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    let blob: Blob | null = null;
    if (total > 0) {
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of this.chunks) {
        merged.set(c, off);
        off += c.length;
      }
      blob = encodeWavPcm16(downsample(merged, this.rate, TARGET_RATE), TARGET_RATE);
    }
    this.chunks = [];
    return { blob, durationS, speechDetected: this.speechDetected, transcript: this.transcript };
  }

  cancel() {
    this.teardown();
    this.chunks = [];
  }
}
