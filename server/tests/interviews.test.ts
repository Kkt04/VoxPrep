/** /api/interviews/* against real PostgreSQL (AI service mocked by FakeAi). Ported from the Python interview tests. */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { db } from "../src/db/client.js";
import {
  auditLogs,
  interviewBookmarks,
  interviewNotes,
  interviewSessions,
  interviewTurns,
  reviewerAssignments,
  jobDescriptions,
  models,
  modelVersions,
  resumeClaims,
  resumeDocuments,
} from "../src/db/schema/index.js";
import type { EvaluateReq, Evaluation, Json, SessionQuestionsReq, SessionQuestionsRes } from "../src/services/aiClient.js";
import { FakeAi } from "./fakeAi.js";
import { makeWav, setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

/** FakeAi that grounds claim-based questions like the real service and can be told to fail evaluation. */
class InterviewFakeAi extends FakeAi {
  failEvaluate = false;
  async sessionQuestions(req: SessionQuestionsReq): Promise<SessionQuestionsRes> {
    const res = await super.sessionQuestions(req);
    let ci = 0;
    res.questions = res.questions.map((q) =>
      ["project_deep_dive", "resume_based"].includes(q.interview_mode) && req.claims[ci]
        ? { ...q, grounded_in: `Resume claim: ${req.claims[ci++].title}` }
        : q
    );
    return res;
  }
  async evaluate(req: EvaluateReq): Promise<Evaluation> {
    if (this.failEvaluate) throw new Error("evaluator exploded");
    return super.evaluate(req);
  }
}

const fake = new InterviewFakeAi();
let ctx: TestCtx;
let alice: { h: Headers; id: number };
let bob: { h: Headers; id: number };
let reviewer: { h: Headers; id: number };

beforeAll(async () => {
  ctx = await setupTestDb({ ai: fake });
  alice = await signup(ctx.app);
  bob = await signup(ctx.app);
  reviewer = await signup(ctx.app, "reviewer");
});
afterAll(teardownTestDb);

const api = () => request(ctx.app);
async function createInterview(h: Headers, body: Record<string, unknown> = {}) {
  const r = await api()
    .post("/api/interviews")
    .set(h)
    .send({ title: "Backend Systems Practice", target_role: "Backend Engineer", difficulty: "intermediate", question_count: 2, ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
const audioFiles = () => {
  const dir = join(config().storageDir, "interviews");
  if (!existsSync(dir)) return [] as string[];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);
};

describe("create + answer + complete end to end", () => {
  it("runs the Python end-to-end flow", async () => {
    const session = await createInterview(alice.h, { focus_topics: ["FastAPI", "PostgreSQL"] });
    expect(session.turns).toHaveLength(2);
    expect(session.status).toBe("in_progress");
    expect(session.title).toBe("Backend Systems Practice");
    expect(session.rubric_version).toBe("v2.0");
    expect(session.evaluation_mode).toBe("question_bank_fallback");
    expect(session.turns[0].turn_index).toBe(1);
    const sid = session.id;
    const first = session.turns[0];

    // Python passed the question bank and active prompt to generation.
    const genCall = fake.calls.filter((c) => c.method === "sessionQuestions").at(-1)!.args as SessionQuestionsReq;
    expect(genCall.question_bank.length).toBeGreaterThan(0);
    expect(genCall.prompt.version).toBe("v2.0");
    expect(genCall.n).toBe(2);

    const text =
      "Um, basically to avoid blocking the FastAPI event loop, we use async endpoints for I/O and threadpool execution or background workers for CPU-bound audio analysis with connection pooling.";
    const ans = await api()
      .post(`/api/interviews/${sid}/turns/${first.id}/answer`)
      .set(alice.h)
      .attach("audio", makeWav(3), "answer1.wav")
      .field("answer_text", text)
      .field("transcript_text", text)
      .field(
        "reference_transcript",
        "to avoid blocking the FastAPI event loop we use async endpoints for IO and threadpool execution or background workers for CPU bound audio analysis with connection pooling"
      )
      .field("generate_followup", "true");
    expect(ans.status, JSON.stringify(ans.body)).toBe(200);
    const t1 = ans.body.turn;
    expect(t1.has_audio).toBe(true);
    expect(t1.filler_count).toBeGreaterThanOrEqual(2);
    expect(t1.speaking_rate_wpm).toBeGreaterThan(0);
    expect(["good", "fair", "poor"]).toContain(t1.audio_quality_status);
    expect(t1.wer).not.toBeNull();
    expect(t1.cer).not.toBeNull();
    expect(t1.waveform_peaks.length).toBeGreaterThan(10);
    expect(t1.overall_score).not.toBeNull();
    expect(t1.audio_duration_s).toBeCloseTo(3, 2);
    expect(t1.audio_filename).toBe("answer1.wav");
    expect(ans.body.session_duration_s).toBeCloseTo(3, 1);
    expect(ans.body.asr_note).toBeNull();

    // Adaptive follow-up inserted right after the answered turn; later turns shifted.
    const fu = ans.body.followup_turn;
    expect(fu).not.toBeNull();
    expect(fu.is_followup).toBe(true);
    expect(fu.parent_turn_id).toBe(first.id);
    expect(fu.turn_index).toBe(2);
    expect(fu.grounded_in).toBe("Adaptive follow-up to turn 1");
    const detail = (await api().get(`/api/interviews/${sid}`).set(alice.h)).body;
    expect(detail.turns.map((t: { turn_index: number }) => t.turn_index)).toEqual([1, 2, 3]);
    expect(detail.turns[2].id).toBe(session.turns[1].id);
    expect(detail.question_count).toBe(3);
    expect(detail.answered_count).toBe(1);
    expect(detail.has_recording).toBe(true);

    // Followups do not spawn further followups.
    const fuAns = await api()
      .post(`/api/interviews/${sid}/turns/${fu.id}/answer`)
      .set(alice.h)
      .type("form")
      .send({ answer_text: "short answer" });
    expect(fuAns.status).toBe(200);
    expect(fuAns.body.followup_turn).toBeNull();
    expect(fuAns.body.turn.wer).toBeNull(); // no verified reference → no WER

    // Duplicate answer → 409
    const dup = await api().post(`/api/interviews/${sid}/turns/${first.id}/answer`).set(alice.h).type("form").send({ answer_text: "again" });
    expect(dup.status).toBe(409);
    expect(dup.body.detail).toBe("This question has already been answered");

    // Audio replay for owner, 404 for others
    const audio = await api().get(`/api/interviews/${sid}/turns/${first.id}/audio`).set(alice.h);
    expect(audio.status).toBe(200);
    expect(audio.headers["content-disposition"]).toContain("answer1.wav");
    expect((await api().get(`/api/interviews/${sid}/turns/${first.id}/audio`).set(bob.h)).status).toBe(404);
    expect((await api().get(`/api/interviews/${sid}`).set(bob.h)).status).toBe(404);
    // reviewers may replay audio only for candidates assigned to them
    expect((await api().get(`/api/interviews/${sid}/turns/${first.id}/audio`).set(reviewer.h)).status).toBe(404);
    await db().insert(reviewerAssignments).values({ reviewerId: reviewer.id, candidateId: alice.id }).onConflictDoNothing();
    expect((await api().get(`/api/interviews/${sid}/turns/${first.id}/audio`).set(reviewer.h)).status).toBe(200);
    // no audio on unanswered turn
    expect((await api().get(`/api/interviews/${sid}/turns/${session.turns[1].id}/audio`).set(alice.h)).status).toBe(404);

    // Complete
    const comp = await api().post(`/api/interviews/${sid}/complete`).set(alice.h);
    expect(comp.status).toBe(200);
    expect(comp.body.status).toBe("completed");
    expect(comp.body.overall_score).not.toBeNull();
    expect(comp.body.report_summary).toBeTruthy();
    expect(comp.body.completed_at).toBeTruthy();
    expect(Object.keys(comp.body.skill_scores).length).toBeGreaterThan(0);
    expect(comp.body.duration_s).toBeGreaterThan(0);
    // idempotent
    const again = await api().post(`/api/interviews/${sid}/complete`).set(alice.h);
    expect(again.status).toBe(200);
    expect(again.body.completed_at).toBe(comp.body.completed_at);
    // answering after completion → 409
    const late = await api()
      .post(`/api/interviews/${sid}/turns/${session.turns[1].id}/answer`)
      .set(alice.h)
      .type("form")
      .send({ answer_text: "late" });
    expect(late.status).toBe(409);

    const audits = await db().select().from(auditLogs).where(eq(auditLogs.userId, alice.id));
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["interview_started", "interview_completed", "report_generated"]));

    // Markdown report
    const md = await api().get(`/api/interviews/${sid}/report?format=md`).set(alice.h);
    expect(md.status).toBe(200);
    expect(md.headers["content-type"]).toContain("text/markdown");
    expect(md.headers["content-disposition"]).toBe(`attachment; filename="voxprep-report-${sid}.md"`);
    expect(md.text).toContain("VoxPrep AI Evaluation Report");
    expect(md.text).toContain("## Question-by-Question Breakdown");
    expect(md.text).toContain("Not answered");
    const json = await api().get(`/api/interviews/${sid}/report`).set(alice.h);
    expect(json.status).toBe(200);
    expect(json.body.turns).toHaveLength(3);
    expect((await api().get(`/api/interviews/${sid}/report?format=md`).set(bob.h)).status).toBe(404);
  });

  it("text-only answer accumulates duration, complete needs an answered turn", async () => {
    const s = await createInterview(alice.h, { question_count: 1 });
    expect((await api().post(`/api/interviews/${s.id}/complete`).set(alice.h)).status).toBe(422);
    const empty = await api().post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`).set(alice.h).type("form").send({});
    expect(empty.status).toBe(422);
    const r = await api()
      .post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`)
      .set(alice.h)
      .type("form")
      .send({ answer_text: "Indexes add storage overhead.", generate_followup: "false" });
    expect(r.status).toBe(200);
    expect(r.body.followup_turn).toBeNull();
    expect(r.body.session_duration_s).toBe(30);
    expect(r.body.turn.has_audio).toBe(false);
    expect(r.body.turn.waveform_peaks).toEqual([]);
  });
});

describe("validation", () => {
  it("rejects bad difficulty, unknown mode and out-of-range fields", async () => {
    const base = { target_role: "Backend Engineer" };
    const d = await api().post("/api/interviews").set(alice.h).send({ ...base, difficulty: "insane" });
    expect(d.status).toBe(422);
    expect(d.body.detail).toBe("difficulty must be easy, intermediate, or hard");
    const m = await api()
      .post("/api/interviews")
      .set(alice.h)
      .send({ ...base, modes: [{ mode: "karaoke", count: 1, duration_minutes: 5 }] });
    expect(m.status).toBe(422);
    expect(m.body.detail).toBe("Unknown interview mode 'karaoke'");
    for (const bad of [
      { target_role: "x" },
      { ...base, question_count: 16 },
      { ...base, planned_duration_minutes: 4 },
      { ...base, modes: [{ mode: "technical", count: 11 }] },
      { ...base, interviewer_persona: "p".repeat(61) },
    ]) {
      expect((await api().post("/api/interviews").set(alice.h).send(bad)).status).toBe(422);
    }
    expect((await api().post("/api/interviews").send(base)).status).toBe(401);
    expect((await api().post("/api/interviews").set(alice.h).send({ ...base, resume_id: 999999 })).status).toBe(404);
    expect((await api().post("/api/interviews").set(alice.h).send({ ...base, job_description_id: 999999 })).status).toBe(404);
  });

  it("rejects unsupported audio type (415) and corrupt audio (422) without leaving a file", async () => {
    const s = await createInterview(alice.h, { question_count: 1 });
    const before = audioFiles().length;
    const t415 = await api()
      .post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`)
      .set(alice.h)
      .attach("audio", Buffer.from("abc"), "x.ogg")
      .field("answer_text", "hello");
    expect(t415.status).toBe(415);
    const bad = await api()
      .post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`)
      .set(alice.h)
      .attach("audio", Buffer.from("this is not really a wav file at all, just text padding ........"), "broken.wav")
      .field("answer_text", "hello");
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toBe("Corrupted or undecodable audio recording");
    expect(audioFiles().length).toBe(before);
    const [t] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, s.turns[0].id));
    expect(t.answeredAt).toBeNull();
  });
});

describe("multi-mode, claims, replay studio, reviewer, compare", () => {
  it("ports the Python enhancements flow", async () => {
    const [resume] = await db()
      .insert(resumeDocuments)
      .values({ userId: alice.id, filename: "r.txt", storagePath: "/nope", fileSize: 10, extractedText: "Python FastAPI", summary: "Backend dev" })
      .returning();
    const [claim] = await db()
      .insert(resumeClaims)
      .values({ resumeId: resume.id, userId: alice.id, title: "FastAPI latency", claimText: "Improved FastAPI latency by 45%", technologies: ["FastAPI"] })
      .returning();
    const [bobResume] = await db()
      .insert(resumeDocuments)
      .values({ userId: bob.id, filename: "b.txt", storagePath: "/nope", fileSize: 1 })
      .returning();
    const [jd] = await db()
      .insert(jobDescriptions)
      .values({ userId: alice.id, title: "Staff", company: "Acme Audio", rawText: "Python FastAPI Kubernetes", analysisSummary: "jd summary" })
      .returning();
    // cannot use another user's resume
    expect((await api().post("/api/interviews").set(alice.h).send({ target_role: "Backend", resume_id: bobResume.id })).status).toBe(404);

    const s1 = await createInterview(alice.h, {
      title: "",
      target_role: "Backend Developer",
      modes: [
        { mode: "technical", count: 1, duration_minutes: 10 },
        { mode: "project_deep_dive", count: 1, duration_minutes: 10 },
        { mode: "hr", count: 1, duration_minutes: 5 },
      ],
      interviewer_persona: "staff_engineer",
      interview_language: "English",
      planned_duration_minutes: 25,
      selected_claim_ids: [claim.id],
      job_description_id: jd.id,
    });
    expect(s1.title).toBe("Backend Developer (Acme Audio)");
    expect(s1.resume_id).toBe(resume.id); // latest resume picked automatically
    expect(s1.job_description_id).toBe(jd.id);
    expect(s1.interviewer_persona).toBe("staff_engineer");
    expect(s1.modes).toHaveLength(3);
    expect(s1.turns.map((t: { interview_mode: string }) => t.interview_mode)).toEqual(["technical", "project_deep_dive", "hr"]);
    const genReq = fake.calls.filter((c) => c.method === "sessionQuestions").at(-1)!.args as SessionQuestionsReq;
    expect(genReq.claims.map((c) => c.title)).toEqual(["FastAPI latency"]);
    expect(genReq.persona).toBe("staff_engineer");
    expect(genReq.jd_text).toContain("Kubernetes");

    const t1 = s1.turns[0];
    const text = "We use async endpoints for I/O and threadpool execution for CPU-bound work because blocking the event loop stalls concurrency.";
    const ans = await api()
      .post(`/api/interviews/${s1.id}/turns/${t1.id}/answer`)
      .set(alice.h)
      .attach("audio", makeWav(2), "turn1.wav")
      .field("answer_text", text)
      .field("transcript_text", text)
      .field("generate_followup", "false");
    expect(ans.status).toBe(200);
    const tr = ans.body.turn;
    expect(Object.keys(tr.rubric_scores)).toHaveLength(8);
    expect(tr.transcript_evidence.length).toBeGreaterThanOrEqual(1);
    expect(tr.word_timestamps.length).toBeGreaterThan(0);
    expect(tr.prompt_version).toBe("v2.0");
    const evReq = fake.calls.filter((c) => c.method === "evaluate").at(-1)!.args as EvaluateReq;
    // Privacy: resume context only for resume-grounded questions; the JD goes in as requirements.
    expect(evReq.resume_summary).toBe("");
    expect(evReq.jd_requirements).toMatch(/^Role: /);
    expect(evReq.allow_followup).toBe(false);
    expect(evReq.difficulty).toBe(t1.difficulty);
    expect(tr.evaluation_status).toBe("evaluated");

    // Claim-grounded turn bumps practiced_count
    const t2 = s1.turns[1];
    expect(t2.grounded_in).toBe("Resume claim: FastAPI latency");
    const a2 = await api()
      .post(`/api/interviews/${s1.id}/turns/${t2.id}/answer`)
      .set(alice.h)
      .type("form")
      .send({ answer_text: "storage overhead and write amplification were the trade-offs", generate_followup: "false" });
    expect(a2.status).toBe(200);
    const [cl] = await db().select().from(resumeClaims).where(eq(resumeClaims.id, claim.id));
    expect(cl.practicedCount).toBe(1);
    expect(cl.verifiedExplained).toBe(a2.body.turn.technical_score >= 75);

    // Notes & bookmarks
    const note = await api()
      .post(`/api/interviews/${s1.id}/notes`)
      .set(alice.h)
      .send({ turn_id: t1.id, timestamp_s: 0.8, note_text: "  Clarify worker queue sizing here " });
    expect(note.status).toBe(201);
    expect(note.body.note_text).toBe("Clarify worker queue sizing here");
    expect((await api().post(`/api/interviews/${s1.id}/notes`).set(alice.h).send({ turn_id: t1.id, note_text: "" })).status).toBe(422);
    expect((await api().post(`/api/interviews/${s1.id}/notes`).set(alice.h).send({ turn_id: t1.id, timestamp_s: -1, note_text: "x" })).status).toBe(422);
    const bm = await api()
      .post(`/api/interviews/${s1.id}/bookmarks`)
      .set(alice.h)
      .send({ turn_id: t1.id, label: "Async event loop", needs_revision: true });
    expect(bm.status).toBe(200);
    expect(bm.body.needs_revision).toBe(true);
    const bm2 = await api().post(`/api/interviews/${s1.id}/bookmarks`).set(alice.h).send({ turn_id: t1.id, label: "  " });
    expect(bm2.body.id).toBe(bm.body.id); // upsert
    expect(bm2.body.label).toBe("Key Answer");
    expect(bm2.body.needs_revision).toBe(false);
    await api().post(`/api/interviews/${s1.id}/bookmarks`).set(alice.h).send({ turn_id: t1.id, needs_revision: true });
    const det = (await api().get(`/api/interviews/${s1.id}`).set(alice.h)).body;
    expect(det.turns[0].bookmarked).toBe(true);
    expect(det.turns[0].needs_revision).toBe(true);
    expect(det.turns[0].notes).toHaveLength(1);
    expect(det.turns[0].notes[0].timestamp_s).toBe(0.8);

    // Cross-user isolation on notes / bookmarks
    expect((await api().post(`/api/interviews/${s1.id}/notes`).set(bob.h).send({ turn_id: t1.id, note_text: "x" })).status).toBe(404);
    expect((await api().delete(`/api/interviews/${s1.id}/notes/${note.body.id}`).set(bob.h)).status).toBe(404);
    expect((await api().post(`/api/interviews/${s1.id}/bookmarks`).set(bob.h).send({ turn_id: t1.id })).status).toBe(404);
    expect((await api().delete(`/api/interviews/${s1.id}/bookmarks/${t1.id}`).set(bob.h)).status).toBe(404);
    // turn from another session
    const other = await createInterview(alice.h, { question_count: 1 });
    expect((await api().post(`/api/interviews/${s1.id}/notes`).set(alice.h).send({ turn_id: other.turns[0].id, note_text: "x" })).status).toBe(404);

    // Reviewer review: candidate 403, reviewer OK, reviewer own 403, bad body 422
    const review = { human_review_score: 84.0, human_review_comment: "Good intuition on event loop blocking." };
    expect((await api().patch(`/api/interviews/${s1.id}/turns/${t1.id}/review`).set(alice.h).send(review)).status).toBe(403);
    expect((await api().patch(`/api/interviews/${s1.id}/turns/${t1.id}/review`).set(bob.h).send(review)).status).toBe(403);
    await db().insert(reviewerAssignments).values({ reviewerId: reviewer.id, candidateId: alice.id }).onConflictDoNothing();
    const rev = await api().patch(`/api/interviews/${s1.id}/turns/${t1.id}/review`).set(reviewer.h).send(review);
    expect(rev.status).toBe(200);
    expect(rev.body).toEqual({ turn_id: t1.id, human_review_score: 84, human_review_comment: review.human_review_comment });
    const [rt] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, t1.id));
    expect(rt.humanReviewerId).toBe(reviewer.id);
    expect((await api().patch(`/api/interviews/${s1.id}/turns/${t1.id}/review`).set(reviewer.h).send({ ...review, human_review_score: 101 })).status).toBe(422);
    expect((await api().patch(`/api/interviews/${s1.id}/turns/${t1.id}/review`).set(reviewer.h).send({ ...review, human_review_comment: "x" })).status).toBe(422);
    const own = await createInterview(reviewer.h, { question_count: 1 });
    const ownRev = await api().patch(`/api/interviews/${own.id}/turns/${own.turns[0].id}/review`).set(reviewer.h).send(review);
    expect(ownRev.status).toBe(403);
    expect(ownRev.body.detail).toBe("Reviewers cannot review their own interview turns");
    // reviewer can read alice's session
    expect((await api().get(`/api/interviews/${s1.id}`).set(reviewer.h)).status).toBe(200);
    expect(det.turns[0].human_review_score).toBeNull();

    // Delete note / bookmark
    expect((await api().delete(`/api/interviews/${s1.id}/notes/${note.body.id}`).set(alice.h)).body).toEqual({ deleted: true });
    expect((await api().delete(`/api/interviews/${s1.id}/notes/${note.body.id}`).set(alice.h)).status).toBe(404);

    // Compare
    expect((await api().post(`/api/interviews/${s1.id}/complete`).set(alice.h)).status).toBe(200);
    const iv2 = await createInterview(alice.h, { title: "Follow-up Session 2", target_role: "Backend Developer", question_count: 1 });
    await api()
      .post(`/api/interviews/${iv2.id}/turns/${iv2.turns[0].id}/answer`)
      .set(alice.h)
      .type("form")
      .send({ answer_text: "Detailed explanation covering storage overhead and connection pooling trade-offs.", generate_followup: "false" });
    await api().post(`/api/interviews/${iv2.id}/complete`).set(alice.h);
    const cmp = await api().get(`/api/interviews/compare?session_a=${s1.id}&session_b=${iv2.id}`).set(alice.h);
    expect(cmp.status).toBe(200);
    expect(cmp.body.rubric_compatible).toBe(true);
    expect(cmp.body.compatibility_note).toBe("");
    expect(Object.keys(cmp.body.session_a.rubric_averages)).toHaveLength(8);
    expect(cmp.body.session_a.avg_wpm).not.toBeNull();
    expect(typeof cmp.body.deltas.technical_score).toBe("number");
    expect(typeof cmp.body.deltas.fillers).toBe("number");
    expect((await api().get(`/api/interviews/compare?session_a=${s1.id}&session_b=${iv2.id}`).set(bob.h)).status).toBe(404);
    expect((await api().get(`/api/interviews/compare?session_a=${s1.id}`).set(alice.h)).status).toBe(422);

    // Question history
    const hist = await api().get("/api/interviews/question-history").set(alice.h);
    expect(hist.status).toBe(200);
    expect(hist.body.length).toBeGreaterThanOrEqual(3);
    expect(hist.body.some((h: { has_audio: boolean }) => h.has_audio)).toBe(true);
    expect((await api().get("/api/interviews/question-history?topic=zzzz").set(alice.h)).body).toEqual([]);
    expect((await api().get("/api/interviews/question-history").set(bob.h)).body).toEqual([]);
  });
});

describe("list, filters and pagination", () => {
  it("lists only own sessions with filters, sort and pagination", async () => {
    const carol = await signup(ctx.app);
    const a = await createInterview(carol.h, { title: "Alpha Kafka", difficulty: "easy", question_count: 1 });
    const b = await createInterview(carol.h, { title: "Beta Redis", difficulty: "hard", question_count: 1 });
    await createInterview(carol.h, { title: "Gamma", target_role: "Kafka Engineer", question_count: 1 });
    await api()
      .post(`/api/interviews/${b.id}/turns/${b.turns[0].id}/answer`)
      .set(carol.h)
      .type("form")
      .send({ answer_text: "storage overhead and write amplification", generate_followup: "false" });
    await api().post(`/api/interviews/${b.id}/complete`).set(carol.h);

    const all = (await api().get("/api/interviews").set(carol.h)).body;
    expect(all.total).toBe(3);
    expect(all.page).toBe(1);
    expect(all.page_size).toBe(15);
    expect(all.items[0].title).toBe("Gamma"); // newest first
    expect(all.items[0]).not.toHaveProperty("turns");
    expect(all.items[0].question_count).toBe(1);
    const oldest = (await api().get("/api/interviews?sort=oldest").set(carol.h)).body;
    expect(oldest.items[0].id).toBe(a.id);
    const byScore = (await api().get("/api/interviews?sort=score_desc").set(carol.h)).body;
    expect(byScore.items[0].id).toBe(b.id);
    expect((await api().get("/api/interviews?status=completed").set(carol.h)).body.total).toBe(1);
    expect((await api().get("/api/interviews?difficulty=easy").set(carol.h)).body.items[0].id).toBe(a.id);
    expect((await api().get("/api/interviews?q=kafka").set(carol.h)).body.total).toBe(2);
    const p2 = (await api().get("/api/interviews?page=2&page_size=2").set(carol.h)).body;
    expect(p2.items).toHaveLength(1);
    expect(p2.total).toBe(3);
    expect((await api().get("/api/interviews?page=0").set(carol.h)).status).toBe(422);
    expect((await api().get("/api/interviews?page_size=101").set(carol.h)).status).toBe(422);
    expect((await api().get("/api/interviews").set(bob.h)).body.items.every((s: { user_id: number }) => s.user_id === bob.id)).toBe(true);
  });
});

describe("registered ASR config", () => {
  it("uses the baseline enabled model version config and labels the provider", async () => {
    const [m] = await db().insert(models).values({ name: "mock-asr", provider: "mock" }).returning();
    await db().insert(modelVersions).values({ modelId: m.id, version: "newer", config: { default_text: "newer text" } });
    const [base] = await db()
      .insert(modelVersions)
      .values({ modelId: m.id, version: "base", config: { default_text: "baseline transcript here" }, isBaseline: true })
      .returning();
    await db().insert(modelVersions).values({ modelId: m.id, version: "off", config: { default_text: "disabled" }, isBaseline: true, enabled: false });
    const s = await createInterview(alice.h, { question_count: 1 });
    const r = await api()
      .post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`)
      .set(alice.h)
      .attach("audio", makeWav(2), "a.wav")
      .field("asr_provider", "mock")
      .field("reference_transcript", "baseline transcript here")
      .field("generate_followup", "false");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.turn.asr_provider).toBe(`mock#v${base.id}`);
    expect(r.body.turn.transcript_text).toBe("baseline transcript here");
    expect(r.body.turn.answer_text).toBe("baseline transcript here");
    expect(r.body.turn.wer).toBe(0);
    const call = fake.calls.filter((c) => c.method === "transcribe").at(-1)!.args as { cfg: Json };
    expect(call.cfg).toEqual({ default_text: "baseline transcript here" });

    // Unavailable provider → asr_note, answer still accepted with typed text
    const s2 = await createInterview(alice.h, { question_count: 1 });
    const r2 = await api()
      .post(`/api/interviews/${s2.id}/turns/${s2.turns[0].id}/answer`)
      .set(alice.h)
      .attach("audio", makeWav(1), "b.wav")
      .field("asr_provider", "vosk")
      .field("answer_text", "typed answer")
      .field("generate_followup", "false");
    expect(r2.status).toBe(200);
    expect(r2.body.asr_note).toMatch(/^Speech-to-text \(vosk\) failed: /);
    expect(r2.body.turn.asr_provider).toBe("");
  });
});

describe("transactions and cascades", () => {
  it("evaluation failure saves the answer as failed (no score, no followup) and retry evaluates it", async () => {
    const s = await createInterview(alice.h, { question_count: 2 });
    fake.failEvaluate = true;
    let turnId: number;
    try {
      const r = await api()
        .post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`)
        .set(alice.h)
        .attach("audio", makeWav(1), "a.wav")
        .field("answer_text", "indexes speed up reads but cost storage overhead");
      expect(r.status).toBe(200);
      expect(r.body.turn.evaluation_status).toBe("failed");
      expect(r.body.turn.overall_score).toBeNull();
      expect(r.body.evaluation_error).toMatch(/retry/i);
      expect(r.body.followup_turn).toBeNull();
      turnId = r.body.turn.id;
      // Completing with only failed evaluations is refused (nothing is counted as zero).
      const c = await api().post(`/api/interviews/${s.id}/complete`).set(alice.h);
      expect(c.status).toBe(422);
      expect(c.body.detail).toMatch(/Retry the failed evaluations/);
    } finally {
      fake.failEvaluate = false;
    }
    const turns = await db().select().from(interviewTurns).where(eq(interviewTurns.sessionId, s.id));
    expect(turns).toHaveLength(2);
    const retry = await api().post(`/api/interviews/${s.id}/turns/${turnId!}/evaluate`).set(alice.h);
    expect(retry.status).toBe(200);
    expect(retry.body.turn.evaluation_status).toBe("evaluated");
    expect(retry.body.turn.overall_score).toBeGreaterThan(0);
    const [row] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, turnId!));
    expect(row.answerText).toBe("indexes speed up reads but cost storage overhead");
    expect(row.evaluationError).toBe("");
  });

  it("audio with no transcript is rejected and never scored; the turn stays open and no file is kept", async () => {
    const s = await createInterview(alice.h, { question_count: 1 });
    const before = audioFiles().length;
    const r = await api()
      .post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`)
      .set(alice.h)
      .attach("audio", makeWav(1), "a.wav")
      .field("asr_provider", "faster_whisper"); // fake returns "" for this provider -> nothing recognised
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/nothing was scored/i);
    expect(fake.calls.filter((c) => c.method === "evaluate" && (c.args as EvaluateReq).answer_text.includes("without transcript"))).toHaveLength(0);
    const [t] = await db().select().from(interviewTurns).where(eq(interviewTurns.sessionId, s.id));
    expect(t.answeredAt).toBeNull();
    expect(t.overallScore).toBeNull();
    expect(audioFiles().length).toBe(before);
  });

  it("different answers get independent scores stored on their own turns, stable on reload", async () => {
    const s = await createInterview(alice.h, { question_count: 2 });
    const [t1, t2] = s.turns;
    const weak = await api().post(`/api/interviews/${s.id}/turns/${t1.id}/answer`).set(alice.h).type("form").send({ answer_text: "no idea", generate_followup: "false" });
    const strong = await api()
      .post(`/api/interviews/${s.id}/turns/${t2.id}/answer`)
      .set(alice.h)
      .type("form")
      .send({ answer_text: "It speeds reads with a B-tree, at the price of storage overhead and write amplification on every insert.", generate_followup: "false" });
    expect(weak.body.turn.overall_score).not.toBe(strong.body.turn.overall_score);
    const reload = await api().get(`/api/interviews/${s.id}`).set(alice.h);
    const byId = Object.fromEntries(reload.body.turns.map((t: { id: number; overall_score: number }) => [t.id, t.overall_score]));
    expect(byId[t1.id]).toBe(weak.body.turn.overall_score);
    expect(byId[t2.id]).toBe(strong.body.turn.overall_score);
  });

  it("follow-up evaluation receives the parent question and previous answer", async () => {
    const s = await createInterview(alice.h, { question_count: 1 });
    const a = await api().post(`/api/interviews/${s.id}/turns/${s.turns[0].id}/answer`).set(alice.h).type("form").send({ answer_text: "Indexes make reads faster." });
    const fu = a.body.followup_turn;
    expect(fu).toBeTruthy();
    await api().post(`/api/interviews/${s.id}/turns/${fu.id}/answer`).set(alice.h).type("form").send({ answer_text: "Writes must update every index." });
    const evReq = fake.calls.filter((c) => c.method === "evaluate").at(-1)!.args as EvaluateReq;
    expect(evReq.question).toBe(fu.question_text);
    expect(evReq.parent_question).toBe(s.turns[0].question_text);
    expect(evReq.parent_answer).toBe("Indexes make reads faster.");
    expect(evReq.allow_followup).toBe(false);
  });

  it("followups on consecutive turns keep turn_index unique and ordered", async () => {
    const s = await createInterview(alice.h, { question_count: 3 });
    const [t1, t2, t3] = s.turns;
    const a1 = await api().post(`/api/interviews/${s.id}/turns/${t2.id}/answer`).set(alice.h).type("form").send({ answer_text: "nothing relevant" });
    expect(a1.body.followup_turn.turn_index).toBe(3);
    const a2 = await api().post(`/api/interviews/${s.id}/turns/${t1.id}/answer`).set(alice.h).type("form").send({ answer_text: "nothing relevant" });
    expect(a2.body.followup_turn.turn_index).toBe(2);
    const rows = await db().select().from(interviewTurns).where(eq(interviewTurns.sessionId, s.id));
    const byIndex = rows.sort((x, y) => x.turnIndex - y.turnIndex);
    expect(byIndex.map((t) => t.turnIndex)).toEqual([1, 2, 3, 4, 5]);
    expect(byIndex.map((t) => t.id)).toEqual([t1.id, a2.body.followup_turn.id, t2.id, a1.body.followup_turn.id, t3.id]);
  });

  it("delete removes the session, turns, notes, bookmarks and audio; other users get 404", async () => {
    const s = await createInterview(alice.h, { question_count: 1 });
    const tid = s.turns[0].id;
    await api()
      .post(`/api/interviews/${s.id}/turns/${tid}/answer`)
      .set(alice.h)
      .attach("audio", makeWav(1), "del.wav")
      .field("answer_text", "x y z")
      .field("generate_followup", "false");
    await api().post(`/api/interviews/${s.id}/notes`).set(alice.h).send({ turn_id: tid, note_text: "n" });
    await api().post(`/api/interviews/${s.id}/bookmarks`).set(alice.h).send({ turn_id: tid });
    const [t] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, tid));
    expect(existsSync(t.audioPath!)).toBe(true);

    expect((await api().delete(`/api/interviews/${s.id}`).set(bob.h)).status).toBe(404);
    expect((await api().delete(`/api/interviews/${s.id}`).set(reviewer.h)).status).toBe(404);
    const del = await api().delete(`/api/interviews/${s.id}`).set(alice.h);
    expect(del.body).toEqual({ deleted: true });
    expect(await db().select().from(interviewTurns).where(eq(interviewTurns.sessionId, s.id))).toHaveLength(0);
    expect(await db().select().from(interviewNotes).where(eq(interviewNotes.sessionId, s.id))).toHaveLength(0);
    expect(await db().select().from(interviewBookmarks).where(eq(interviewBookmarks.sessionId, s.id))).toHaveLength(0);
    expect(existsSync(t.audioPath!)).toBe(false);
    expect((await api().get(`/api/interviews/${s.id}`).set(alice.h)).status).toBe(404);
    expect((await api().get(`/api/interviews/abc`).set(alice.h)).status).toBe(422);
  });

  it("does not serve audio paths outside storage", async () => {
    const s = await createInterview(alice.h, { question_count: 1 });
    await db().update(interviewTurns).set({ audioPath: "/etc/hosts" }).where(eq(interviewTurns.id, s.turns[0].id));
    expect((await api().get(`/api/interviews/${s.id}/turns/${s.turns[0].id}/audio`).set(alice.h)).status).toBe(404);
    const g = await api().get(`/api/interviews/${s.id}`).set(alice.h);
    expect(g.body.turns[0].has_audio).toBe(false);
  });
});
