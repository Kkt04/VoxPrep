/** /api/live-interviews — real PostgreSQL; the Python AI service is the FakeAi test double (a MOCK). */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { db } from "../src/db/client.js";
import {
  candidateProfiles,
  interviewSessions,
  interviewTurns,
  liveInterviewMessages,
  liveInterviewSessions,
  resumeClaims,
  resumeDocuments,
} from "../src/db/schema/index.js";
import type { AiHealth, InterviewerPlanReq } from "../src/services/aiClient.js";
import { purgeExpiredLiveRecordings, resetCapabilitiesCache } from "../src/services/liveInterview.js";
import { FakeAi } from "./fakeAi.js";
import { makeWav, setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

class LiveFake extends FakeAi {
  serverAsr = false;
  async health(): Promise<AiHealth> {
    return { status: "ok", groq_configured: false, groq_model: "", asr_providers: { mock: true, groq_whisper: this.serverAsr }, tts_configured: this.ttsEnabled };
  }
}

let ctx: TestCtx;
let fake: LiveFake;
let cand: { h: Headers; id: number };
let other: { h: Headers; id: number };

const BASE = {
  target_role: "Backend Engineer",
  interview_type: "project",
  difficulty: "intermediate",
  duration_minutes: 10,
  focus_skills: ["PostgreSQL"],
  areas_of_interest: ["search"],
};
const LONG = "The pipeline splits documents into passages and indexes them with BM25 so exact part numbers match well, then the top passages go to the model as context.";

async function create(h: Headers, extra: Record<string, unknown> = {}) {
  const r = await request(ctx.app).post("/api/live-interviews").set(h).send({ ...BASE, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function started(h: Headers, extra: Record<string, unknown> = {}) {
  const s = await create(h, extra);
  const st = await request(ctx.app).post(`/api/live-interviews/${s.id}/start`).set(h);
  expect(st.status).toBe(200);
  return st.body;
}
const lastSeq = (state: { messages: Array<{ seq: number }> }) => state.messages[state.messages.length - 1].seq;
function respond(h: Headers, id: number, seq: number, fields: Record<string, string> = {}, audio?: Buffer, filename = "answer.wav") {
  let req = request(ctx.app).post(`/api/live-interviews/${id}/respond`).set(h).field("expected_seq", String(seq));
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  if (audio) req = req.attach("audio", audio, filename);
  return req;
}

beforeAll(async () => {
  fake = new LiveFake();
  ctx = await setupTestDb({ ai: fake });
  cand = await signup(ctx.app);
  other = await signup(ctx.app);
  // Real candidate context: profile, resume with a claim, and a weak topic from an earlier mock interview.
  await db()
    .update(candidateProfiles)
    .set({ targetRole: "Backend Engineer", skills: ["Node.js"], goals: "Work on search infrastructure" })
    .where(eq(candidateProfiles.userId, cand.id));
  const [resume] = await db()
    .insert(resumeDocuments)
    .values({ userId: cand.id, filename: "cv.pdf", storagePath: "/nope", fileSize: 10, parsedSkills: ["React", "PostgreSQL"], parsedProjects: ["RAG document QA"], extractedText: "RAG BM25" })
    .returning();
  await db().insert(resumeClaims).values({ resumeId: resume.id, userId: cand.id, title: "RAG document QA", claimText: "Built RAG QA with BM25 retrieval", technologies: ["RAG", "BM25"] });
  const [old] = await db().insert(interviewSessions).values({ userId: cand.id, title: "old", status: "completed" }).returning();
  await db().insert(interviewTurns).values({ sessionId: old.id, turnIndex: 1, questionText: "q", topic: "Caching", technicalScore: 35 });
});
afterAll(teardownTestDb);
beforeEach(() => {
  fake.serverAsr = false;
  fake.ttsEnabled = false;
  resetCapabilitiesCache();
});

describe("setup and personalisation", () => {
  it("requires auth and validates input", async () => {
    expect((await request(ctx.app).get("/api/live-interviews")).status).toBe(401);
    expect((await request(ctx.app).post("/api/live-interviews").set(cand.h).send({ ...BASE, interview_type: "nope" })).status).toBe(422);
    expect((await request(ctx.app).post("/api/live-interviews").set(cand.h).send({ ...BASE, duration_minutes: 2 })).status).toBe(422);
    const noConsent = await request(ctx.app).post("/api/live-interviews").set(cand.h).send({ ...BASE, record_audio: true });
    expect(noConsent.status).toBe(422);
    expect(JSON.stringify(noConsent.body)).toContain("consent");
  });

  it("reports which engines will run", async () => {
    let caps = (await request(ctx.app).get("/api/live-interviews/capabilities").set(cand.h)).body;
    expect(caps).toMatchObject({ ai_service: "ok", llm: "heuristic", asr: "browser", tts: "browser", retention_days: 30 });
    fake.serverAsr = true;
    fake.ttsEnabled = true;
    resetCapabilitiesCache();
    caps = (await request(ctx.app).get("/api/live-interviews/capabilities").set(cand.h)).body;
    expect(caps).toMatchObject({ asr: "groq_whisper", tts: "server" });
  });

  it("builds the plan from the candidate's own resume, profile, focus skills and history", async () => {
    const before = fake.calls.length;
    const s = await create(cand.h);
    const call = fake.calls.slice(before).find((c) => c.method === "interviewerPlan")!.args as InterviewerPlanReq;
    expect(call.candidate.claims[0]).toMatchObject({ title: "RAG document QA", technologies: ["RAG", "BM25"] });
    expect(call.candidate.skills).toEqual(expect.arrayContaining(["React", "PostgreSQL", "Node.js"]));
    expect(call.candidate.focus_skills).toEqual(["PostgreSQL"]);
    expect(call.candidate.weak_topics).toContain("Caching");
    expect(call.candidate.goals).toContain("search");
    expect(call.question_bank.length).toBeGreaterThan(0);
    // The plan is visible, the questions are not.
    expect(s.topics[0]).toEqual({ title: "RAG document QA", kind: "project", grounded_in: expect.stringContaining("BM25"), source: "resume" });
    expect(JSON.stringify(s.topics)).not.toContain("opening_question");
    expect(s.status).toBe("ready");
    const ctxRes = await request(ctx.app).get("/api/live-interviews/context").set(cand.h);
    expect(ctxRes.body.summary).toMatchObject({ resume_filename: "cv.pdf", claims: 1 });
  });

  it("rejects another user's resume", async () => {
    const [res] = await db().select().from(resumeDocuments).where(eq(resumeDocuments.userId, cand.id));
    const r = await request(ctx.app).post("/api/live-interviews").set(other.h).send({ ...BASE, resume_id: res.id });
    expect(r.status).toBe(404);
  });
});

describe("conversation", () => {
  it("runs a full interview: greeting, follow-up, next topic, close, report", async () => {
    let st = await started(cand.h);
    expect(st.status).toBe("active");
    expect(st.messages.map((m: { kind: string }) => m.kind)).toEqual(["greeting", "question"]);
    expect(st.messages[0].text).toContain("AI interviewer");

    // Start is idempotent (reload / reconnect).
    const again = await request(ctx.app).post(`/api/live-interviews/${st.id}/start`).set(cand.h);
    expect(again.body.messages).toHaveLength(2);

    let r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: "I used BM25" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.action).toBe("follow_up");
    expect(r.body.interviewer_message.text).toContain("You mentioned bm25");
    expect(r.body.candidate_message).not.toHaveProperty("analysis"); // evaluation stays private
    expect(r.body.transcript_source).toBe("browser");

    st = (await request(ctx.app).get(`/api/live-interviews/${st.id}`).set(cand.h)).body;
    expect(JSON.stringify(st.messages)).not.toContain("relevance");
    r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG, typed: "1" });
    expect(r.body.action).toBe("next_topic");
    expect(r.body.candidate_message.transcript_source).toBe("typed");
    expect(r.body.progress.current_topic_index).toBe(1);

    // Ask to repeat: a meta turn that doesn't count as an answer.
    r = await respond(cand.h, st.id, r.body.interviewer_message.seq, { client_transcript: "could you repeat that please" });
    expect(r.body.action).toBe("repeat");
    expect(r.body.candidate_message.kind).toBe("meta");

    // Skip, then answer the last topic until the interviewer closes.
    r = await respond(cand.h, st.id, r.body.interviewer_message.seq, { request: "skip" });
    expect(r.body.action).toBe("next_topic");
    r = await respond(cand.h, st.id, r.body.interviewer_message.seq, { client_transcript: LONG });
    expect(r.body.action).toBe("close");
    expect(r.body.status).toBe("closing");
    expect((await respond(cand.h, st.id, r.body.interviewer_message.seq, { client_transcript: LONG })).status).toBe(409);

    // Report not available until ended.
    expect((await request(ctx.app).get(`/api/live-interviews/${st.id}/report`).set(cand.h)).status).toBe(409);
    const before = fake.calls.length;
    const end = await request(ctx.app).post(`/api/live-interviews/${st.id}/end`).set(cand.h);
    expect(end.status).toBe(200);
    expect(end.body.session.status).toBe("completed");
    const rep = fake.calls.slice(before).find((c) => c.method === "interviewerReport")!.args as { exchanges: Array<{ answer: string; question: string }> };
    expect(rep.exchanges.map((e) => e.answer)).toEqual(["I used BM25", LONG, "", LONG]); // the repeat request is excluded
    expect(rep.exchanges[0].question).toContain("RAG document QA");

    const report = await request(ctx.app).get(`/api/live-interviews/${st.id}/report`).set(cand.h);
    expect(report.status).toBe(200);
    expect(report.body.report.overall_score).toBe(report.body.session.overall_score);
    expect(report.body.transcript.find((m: { role: string }) => m.role === "candidate").analysis).toHaveProperty("relevance");
    // End is idempotent.
    expect((await request(ctx.app).post(`/api/live-interviews/${st.id}/end`).set(cand.h)).body.report).toEqual(report.body.report);
  });

  it("rejects stale or duplicate answers without creating a second one", async () => {
    const st = await started(cand.h);
    const seq = lastSeq(st);
    const first = await respond(cand.h, st.id, seq, { client_transcript: "I used BM25" });
    expect(first.status).toBe(200);
    const dup = await respond(cand.h, st.id, seq, { client_transcript: "I used BM25" });
    expect(dup.status).toBe(409);
    expect(dup.body.detail.current_seq).toBe(first.body.interviewer_message.seq);
    const rows = await db().select().from(liveInterviewMessages).where(eq(liveInterviewMessages.sessionId, st.id));
    expect(rows.filter((m) => m.role === "candidate")).toHaveLength(1);
  });

  it("asks again after silence, then moves on", async () => {
    const st = await started(cand.h);
    const r1 = await respond(cand.h, st.id, lastSeq(st), { client_transcript: "" });
    expect(r1.body.action).toBe("clarify");
    const r2 = await respond(cand.h, st.id, r1.body.interviewer_message.seq, { client_transcript: "" });
    expect(r2.body.action).toBe("next_topic");
  });

  it("a clarification restates the question, but the engine and report use the original wording", async () => {
    const st = await started(cand.h);
    const original = st.messages.find((m: { kind: string }) => m.kind === "question").text;
    const r1 = await respond(cand.h, st.id, lastSeq(st), { client_transcript: "" });
    expect(r1.body.action).toBe("clarify");
    fake.calls.length = 0;
    await respond(cand.h, st.id, r1.body.interviewer_message.seq, { client_transcript: "An index trades write cost for faster reads" });
    const sent = fake.calls.find((c) => c.method === "interviewerNext")!.args as { current_question: string };
    expect(sent.current_question).toBe(original);
    await request(ctx.app).post(`/api/live-interviews/${st.id}/end`).set(cand.h).expect(200);
    const rep = fake.calls.find((c) => c.method === "interviewerReport")!.args as { exchanges: Array<{ question: string }> };
    expect(rep.exchanges.map((e) => e.question)).toEqual([original]);
  });

  it("pauses and resumes; paused time is not interview time", async () => {
    const st = await started(cand.h);
    expect((await request(ctx.app).post(`/api/live-interviews/${st.id}/pause`).set(cand.h)).body.status).toBe("paused");
    const blocked = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG });
    expect(blocked.status).toBe(409);
    await db().update(liveInterviewSessions).set({ pausedAt: new Date(Date.now() - 120_000) }).where(eq(liveInterviewSessions.id, st.id));
    const resumed = await request(ctx.app).post(`/api/live-interviews/${st.id}/resume`).set(cand.h);
    expect(resumed.body.status).toBe("active");
    expect(resumed.body.elapsed_s).toBeLessThan(10);
    expect((await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG })).status).toBe(200);
  });

  it("is invisible to other users", async () => {
    const st = await started(cand.h);
    for (const [method, path] of [
      ["get", `/api/live-interviews/${st.id}`],
      ["post", `/api/live-interviews/${st.id}/start`],
      ["post", `/api/live-interviews/${st.id}/end`],
      ["get", `/api/live-interviews/${st.id}/report`],
      ["delete", `/api/live-interviews/${st.id}`],
      ["delete", `/api/live-interviews/${st.id}/recordings`],
    ] as const) {
      expect((await request(ctx.app)[method](path).set(other.h)).status, path).toBe(404);
    }
    expect((await respond(other.h, st.id, lastSeq(st), { client_transcript: LONG })).status).toBe(404);
    const list = await request(ctx.app).get("/api/live-interviews").set(other.h);
    expect(list.body.items).toHaveLength(0);
  });
});

describe("audio, consent and retention", () => {
  const liveFiles = (uid: number) => {
    const dir = join(config().storageDir, "live-interviews", String(uid));
    return existsSync(dir) ? readdirSync(dir) : [];
  };

  it("analyses audio in memory and never stores it without consent", async () => {
    const st = await started(cand.h, { record_audio: false });
    const before = liveFiles(cand.id).length;
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG }, makeWav(2));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.candidate_message.has_audio).toBe(false);
    expect(r.body.candidate_message.audio_duration_s).toBeCloseTo(2, 1);
    expect(liveFiles(cand.id).length).toBe(before);
    const [row] = await db().select().from(liveInterviewMessages).where(eq(liveInterviewMessages.id, r.body.candidate_message.id));
    expect(row.audioPath).toBeNull();
    expect(row.delivery).toHaveProperty("wpm");
  });

  it("stores consented audio for the owner only, and deletes it on request", async () => {
    const st = await started(cand.h, { record_audio: true, recording_consent: true });
    expect(st.consent_at).toBeTruthy();
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG }, makeWav(1.5));
    expect(r.body.candidate_message.has_audio).toBe(true);
    const url = `/api/live-interviews/${st.id}/messages/${r.body.candidate_message.id}/audio`;
    const play = await request(ctx.app).get(url).set(cand.h);
    expect(play.status).toBe(200);
    expect(play.headers["content-type"]).toContain("audio/wav");
    expect((await request(ctx.app).get(url).set(other.h)).status).toBe(404);

    const del = await request(ctx.app).delete(`/api/live-interviews/${st.id}/recordings`).set(cand.h);
    expect(del.body.deleted).toBe(1);
    expect((await request(ctx.app).get(url).set(cand.h)).status).toBe(404);
  });

  it("sets a retention deadline at the end and the purge job enforces it", async () => {
    const st = await started(cand.h, { record_audio: true, recording_consent: true });
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG }, makeWav(1));
    const end = await request(ctx.app).post(`/api/live-interviews/${st.id}/end`).set(cand.h);
    const expires = new Date(end.body.session.recordings_expire_at).getTime();
    expect(expires - Date.now()).toBeGreaterThan(29 * 86_400_000);
    const [msg] = await db().select().from(liveInterviewMessages).where(eq(liveInterviewMessages.id, r.body.candidate_message.id));
    expect(existsSync(msg.audioPath!)).toBe(true);

    await db().update(liveInterviewSessions).set({ recordingsExpireAt: new Date(Date.now() - 1000) }).where(eq(liveInterviewSessions.id, st.id));
    expect(await purgeExpiredLiveRecordings()).toBe(1);
    expect(existsSync(msg.audioPath!)).toBe(false);
    expect(await purgeExpiredLiveRecordings()).toBe(0);
  });

  it("prefers server transcription when available and rejects non-WAV audio", async () => {
    fake.serverAsr = true;
    fake.asrText.groq_whisper = "server heard an answer about indexes";
    resetCapabilitiesCache();
    const st = await started(cand.h);
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: "browser guess" }, makeWav(1));
    expect(r.body.transcript).toBe("server heard an answer about indexes");
    expect(r.body.transcript_source).toBe("groq_whisper");
    const bad = await respond(cand.h, st.id, r.body.interviewer_message.seq, {}, Buffer.from("x"), "a.mp3");
    expect(bad.status).toBe(415);
  });

  it("falls back to the browser transcript if server ASR fails", async () => {
    fake.serverAsr = true;
    delete fake.asrText.groq_whisper;
    resetCapabilitiesCache();
    const st = await started(cand.h);
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG }, makeWav(1));
    expect(r.status).toBe(200);
    expect(r.body.transcript_source).toBe("browser");
    expect(r.body.note).toContain("browser");
  });

  it("serves interviewer speech when TTS is configured, 503 otherwise", async () => {
    const st = await started(cand.h);
    const q = st.messages[1];
    const url = `/api/live-interviews/${st.id}/messages/${q.id}/speech`;
    expect((await request(ctx.app).post(url).set(cand.h)).status).toBe(503);
    fake.ttsEnabled = true;
    const ok = await request(ctx.app).post(url).set(cand.h);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("audio/wav");
    expect((await request(ctx.app).post(url).set(other.h)).status).toBe(404);
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG });
    expect((await request(ctx.app).post(`/api/live-interviews/${st.id}/messages/${r.body.candidate_message.id}/speech`).set(cand.h)).status).toBe(404);
  });

  it("deletes a whole interview with its recordings", async () => {
    const st = await started(cand.h, { record_audio: true, recording_consent: true });
    const r = await respond(cand.h, st.id, lastSeq(st), { client_transcript: LONG }, makeWav(1));
    const [msg] = await db().select().from(liveInterviewMessages).where(eq(liveInterviewMessages.id, r.body.candidate_message.id));
    expect((await request(ctx.app).delete(`/api/live-interviews/${st.id}`).set(cand.h)).body.deleted).toBe(true);
    expect(existsSync(msg.audioPath!)).toBe(false);
    expect((await request(ctx.app).get(`/api/live-interviews/${st.id}`).set(cand.h)).status).toBe(404);
  });
});
