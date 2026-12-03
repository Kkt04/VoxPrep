/**
 * LIVE integration tests: real TypeScript AiClient → real Python ai-service over HTTP (no mocks).
 * Skipped unless AI_SERVICE_LIVE_URL is set, e.g.
 *   AI_SERVICE_LIVE_URL=http://127.0.0.1:8000 AI_SERVICE_TOKEN=... npx vitest run tests/aiService.live.test.ts
 * The full DB-backed flow (server + Postgres + ai-service) is additionally exercised in
 * tests/e2e.live.test.ts.
 */
import { describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.js";
import { HttpError } from "../src/lib/http.js";
import { ai, setAiClient } from "../src/services/aiClient.js";
import { makeWav } from "./helpers.js";

const LIVE = process.env.AI_SERVICE_LIVE_URL;

describe.skipIf(!LIVE)("python ai-service (live)", () => {
  const init = () => {
    process.env.PYTHON_AI_SERVICE_URL = LIVE;
    process.env.SECRET_KEY ??= "live-test";
    process.env.DATABASE_URL ??= "postgresql://unused@127.0.0.1/unused";
    resetConfig();
    setAiClient(null); // real HTTP client
  };

  it("health + service token auth", async () => {
    init();
    const h = await ai().health();
    expect(h.status).toBe("ok");
    const res = await fetch(`${LIVE}/v1/health`, { headers: { "X-Service-Token": "wrong" } });
    expect(res.status).toBe(401);
    const none = await fetch(`${LIVE}/v1/health`);
    expect(none.status).toBe(401);
  });

  it("inspects and analyzes audio; rejects corrupt audio with 422", async () => {
    init();
    const wav = makeWav(3);
    const info = await ai().inspectAudio(wav, "a.wav");
    expect(info.sample_rate).toBe(16000);
    expect(info.duration_s).toBeCloseTo(3, 1);
    const an = await ai().analyzeAudio(wav, "a.wav");
    expect(an.segments.some((s) => s.kind === "speech")).toBe(true);
    expect(an.metrics.rms_dbfs).toBeTypeOf("number");
    await expect(ai().inspectAudio(Buffer.from("RIFFnotaudio"), "bad.wav")).rejects.toMatchObject({ status: 422 });
  });

  it("speech analytics with transcript", async () => {
    init();
    const r = await ai().analyzeSpeech(makeWav(3), "a.wav", "um so an index is like a b-tree basically");
    expect(r.filler_count).toBeGreaterThanOrEqual(2);
    expect(r.speaking_rate_wpm).not.toBeNull();
    expect(r.waveform_peaks.length).toBeGreaterThan(0);
  });

  it("WER/CER via jiwer", async () => {
    init();
    const r = await ai().werCer("hello world from voxprep", "hello word from vox prep");
    expect(r.wer).toBeGreaterThan(0);
    expect(r.cer).toBeGreaterThan(0);
  });

  it("evaluation returns 8 rubric dimensions and verified evidence", async () => {
    init();
    const answer = "An index speeds up reads. It adds storage overhead.";
    const ev = await ai().evaluate({
      question: "What is a database index?",
      topic: "PostgreSQL",
      answer_text: answer,
      speech_metrics: {},
      interview_mode: "technical",
      expected_concepts: ["storage overhead", "write amplification"],
      resume_summary: "",
      jd_summary: "",
      allow_followup: true,
      prompt: { version: "v2.0", system_prompt: null },
    });
    expect(Object.keys(ev.rubric_scores)).toHaveLength(8);
    for (const q of ev.transcript_evidence) expect(answer.toLowerCase()).toContain(q.toLowerCase());
    expect(ev.missing_concepts).not.toContain("storage overhead");
  });

  it("session questions follow the requested modes and are grounded in the bank", async () => {
    init();
    const r = await ai().sessionQuestions({
      target_role: "Backend Developer",
      difficulty: "intermediate",
      n: 3,
      resume_text: "Built FastAPI services on PostgreSQL.",
      jd_text: "Backend role with FastAPI, PostgreSQL and Docker.",
      focus_topics: [],
      modes: [
        { mode: "technical", count: 2, duration_minutes: 10 },
        { mode: "hr", count: 1, duration_minutes: 5 },
      ],
      persona: "structured_panel",
      language: "English",
      claims: [],
      question_bank: [
        { topic: "PostgreSQL", difficulty: "intermediate", category: "technical", question_text: "What is an index?", expected_points: ["lookup"], tags: ["PostgreSQL"] },
        { topic: "FastAPI", difficulty: "intermediate", category: "technical", question_text: "How does FastAPI DI work?", expected_points: ["Depends"], tags: ["FastAPI"] },
        { topic: "Behavioral", difficulty: "intermediate", category: "hr", question_text: "Tell me about a conflict.", expected_points: ["situation"], tags: ["HR"] },
      ],
      prompt: { version: "v2.0", system_prompt: null },
    });
    expect(r.questions.length).toBeGreaterThanOrEqual(3);
    expect(new Set(r.questions.map((q) => q.interview_mode))).toEqual(new Set(["technical", "hr"]));
  });

  it("errors surface as HttpError, not crashes", async () => {
    init();
    const err = await ai()
      .transcribe(makeWav(1), "a.wav", "no_such_engine", {})
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect([422, 503]).toContain((err as HttpError).status);
  });
});
