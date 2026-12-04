import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { liveInterviewApi } from "../api/liveInterview";
import { downsample, encodeWavPcm16 } from "../../hooks/useAudioRecorder";

afterEach(() => vi.restoreAllMocks());

function mockFetch(res: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(res);
}

describe("liveInterviewApi", () => {
  it("sends a turn as multipart with expected_seq, transcript and WAV audio", async () => {
    const spy = mockFetch(new Response(JSON.stringify({ action: "follow_up" }), { status: 200, headers: { "content-type": "application/json" } }));
    const audio = new Blob([new Uint8Array(64)], { type: "audio/wav" });
    await liveInterviewApi.respond(7, { expectedSeq: 4, audio, clientTranscript: "I used Redis", request: "answer" });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/live-interviews\/7\/respond$/);
    expect(init.method).toBe("POST");
    const fd = init.body as FormData;
    expect(fd.get("expected_seq")).toBe("4");
    expect(fd.get("client_transcript")).toBe("I used Redis");
    expect(fd.get("request")).toBe("answer");
    expect((fd.get("audio") as File).name).toBe("answer.wav");
    expect(fd.get("typed")).toBeNull();
    // multipart: the browser must set the boundary, so no explicit Content-Type
    expect(new Headers(init.headers).get("content-type")).toBeNull();
  });

  it("marks typed answers and omits audio", async () => {
    const spy = mockFetch(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    await liveInterviewApi.respond(1, { expectedSeq: 2, clientTranscript: "typed answer", typed: true });
    const fd = (spy.mock.calls[0][1] as RequestInit).body as FormData;
    expect(fd.get("typed")).toBe("1");
    expect(fd.get("audio")).toBeNull();
  });

  it("surfaces a stale-turn 409 with current_seq in the detail", async () => {
    mockFetch(new Response(JSON.stringify({ detail: { message: "out of date", current_seq: 6 } }), { status: 409, headers: { "content-type": "application/json" } }));
    const err = await liveInterviewApi.respond(1, { expectedSeq: 2, clientTranscript: "" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(JSON.parse(err.detail).current_seq).toBe(6);
  });

  it("requests interviewer speech with POST and returns a blob; 503 means use the browser voice", async () => {
    const spy = mockFetch(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/wav" } }));
    const blob = await liveInterviewApi.speech(3, 11);
    expect(blob.size).toBe(3);
    expect((spy.mock.calls[0][1] as RequestInit).method).toBe("POST");
    spy.mockResolvedValue(new Response("{}", { status: 503 }));
    const err = await liveInterviewApi.speech(3, 11).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(503);
  });
});

describe("answer audio encoding", () => {
  it("downsamples to 16 kHz and writes a valid mono PCM16 WAV header", async () => {
    const input = new Float32Array(48000).map((_, i) => Math.sin(i / 10) * 0.5); // 1 s @ 48 kHz
    const pcm = downsample(input, 48000, 16000);
    expect(pcm.length).toBe(16000);
    const wav = encodeWavPcm16(pcm, 16000);
    const view = new DataView(await wav.arrayBuffer());
    const tag = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((k) => view.getUint8(o + k)));
    expect(tag(0)).toBe("RIFF");
    expect(tag(8)).toBe("WAVE");
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16); // bits
    expect(view.getUint32(40, true)).toBe(16000 * 2);
  });
});

import { VoiceActivityDetector, type VadEvent } from "../interview/capture";

function feed(vad: VoiceActivityDetector, frames: Array<[number, number]>, frameMs = 85, muted = false) {
  const evs: Array<{ ev: VadEvent; t: number }> = [];
  let t = 0;
  for (const [rms, n] of frames)
    for (let i = 0; i < n; i++) {
      t += frameMs;
      const ev = vad.push(rms, frameMs, muted);
      if (ev) evs.push({ ev, t });
    }
  return evs;
}

describe("VoiceActivityDetector", () => {
  it("detects speech after the noise floor, then ends after the silence window", () => {
    const vad = new VoiceActivityDetector({ silenceMs: 1600 });
    const evs = feed(vad, [[0.003, 10], [0.08, 30], [0.003, 30]]);
    expect(evs.map((e) => e.ev)).toEqual(["speech_start", "silence"]);
    const end = evs[1].t;
    expect(end - (10 + 30) * 85).toBeGreaterThanOrEqual(1600);
    expect(end - (10 + 30) * 85).toBeLessThan(1800);
  });

  it("short pauses inside an answer do not end the turn", () => {
    const vad = new VoiceActivityDetector({ silenceMs: 1600 });
    const evs = feed(vad, [[0.003, 8], [0.08, 20], [0.003, 12], [0.08, 20]]);
    expect(evs.map((e) => e.ev)).toEqual(["speech_start"]);
  });

  it("a noisy room raises the threshold instead of triggering speech", () => {
    const vad = new VoiceActivityDetector();
    expect(feed(vad, [[0.02, 60]]).map((e) => e.ev)).not.toContain("speech_start");
  });

  it("reports no speech once, and muting pauses the timers", () => {
    const vad = new VoiceActivityDetector({ noSpeechMs: 2000 });
    expect(feed(vad, [[0.0, 100]], 85, true)).toEqual([]);
    expect(feed(vad, [[0.0, 60]]).map((e) => e.ev)).toEqual(["no_speech"]);
  });

  it("caps very long answers", () => {
    const vad = new VoiceActivityDetector({ maxS: 3 });
    expect(feed(vad, [[0.003, 8], [0.08, 60]]).map((e) => e.ev)).toEqual(["speech_start", "max_length"]);
  });
});
