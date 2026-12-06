/** /api/workspace/* against real PostgreSQL (AI service mocked by FakeAi). */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../src/db/client.js";
import {
  auditLogs,
  candidateProfiles,
  datasetSamples,
  datasets,
  experimentResults,
  experiments,
  interviewSessions,
  interviewTurns,
  models,
  modelVersions,
  preparationPlans,
  preparationTasks,
  readinessAssessments,
  resumeClaims,
  resumeDocuments,
} from "../src/db/schema/index.js";
import type { ResumeParse } from "../src/services/aiClient.js";
import { FakeAi } from "./fakeAi.js";
import { setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

/** FakeAi that can be told to return a resume parse whose claim violates NOT NULL (forces a mid-transaction failure). */
class FlakyAi extends FakeAi {
  breakClaims = false;
  async parseResume(file: Buffer, filename: string): Promise<ResumeParse> {
    const r = await super.parseResume(file, filename);
    if (this.breakClaims) {
      r.claims = [...r.claims, { claim_type: "project", title: "bad", claim_text: null as unknown as string, technologies: [], quantified_impact: "" }];
    }
    return r;
  }
}

let ctx: TestCtx;
const flaky = new FlakyAi();
let alice: { h: Headers; id: number };
let bob: { h: Headers; id: number };

beforeAll(async () => {
  ctx = await setupTestDb({ ai: flaky });
  alice = await signup(ctx.app);
  bob = await signup(ctx.app);
});
afterAll(teardownTestDb);

const api = () => request(ctx.app);
const resumeDir = (uid: number) => join(process.env.STORAGE_DIR!, "resumes", String(uid));
const filesIn = (uid: number) => (existsSync(resumeDir(uid)) ? readdirSync(resumeDir(uid)) : []);

describe("auth guard", () => {
  it("requires authentication", async () => {
    expect((await api().get("/api/workspace/dashboard")).status).toBe(401);
    expect((await api().get("/api/workspace/assessment/questions")).status).toBe(401);
  });
});

describe("dashboard empty state (no fabricated metrics)", () => {
  it("returns nulls and empty lists for a fresh user", async () => {
    const u = await signup(ctx.app);
    const r = await api().get("/api/workspace/dashboard").set(u.h);
    expect(r.status).toBe(200);
    const d = r.body;
    expect(d.overview).toEqual({
      total_interviews: 0,
      completed_interviews: 0,
      total_practice_hours: 0,
      avg_overall_score: null,
      avg_technical_score: null,
      avg_communication_score: null,
      questions_answered: 0,
      improvement_vs_previous: null,
    });
    expect(d.speech_snapshot).toEqual({
      avg_speaking_rate_wpm: null,
      total_filler_words: 0,
      avg_pause_s: null,
      audio_quality_status: "no_audio",
      transcription_accuracy_pct: null,
      avg_wer: null,
      has_verified_reference: false,
    });
    expect(d.readiness).toEqual({ completed: false, objective_quiz_score: null, recommended_difficulty: null, knowledge_gaps: [], suggested_modes: [] });
    expect(d.preparation_plan).toBeNull();
    expect(d.trends.score_trend).toEqual([]);
    expect(d.skill_gaps.suggested_next_session).toBeNull();
    expect(d.skill_gaps.recommended_questions).toEqual([]);
    expect(d.candidate).toMatchObject({ profile_completed: false, has_resume: false, has_jd: false, active_resume_name: null, claims_count: 0 });
    // register/login only: shown because there are <= 5 logs
    expect(d.recent_activity.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(["login", "register"]));

    const p = await api().get("/api/workspace/progress").set(u.h);
    expect(p.status).toBe(200);
    expect(Object.keys(p.body).sort()).toEqual(["overview", "preparation_plan", "readiness", "skill_gaps", "speech_snapshot", "trends"]);
  });
});

describe("profile", () => {
  it("defaults, upserts, validates", async () => {
    const u = await signup(ctx.app);
    const g = await api().get("/api/workspace/profile").set(u.h);
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ user_id: u.id, experience_level: "intermediate", readiness_completed: false });

    const r = await api()
      .put("/api/workspace/profile")
      .set(u.h)
      .send({
        headline: "  Backend & Speech ML Engineer ",
        target_role: "Senior ML Systems Engineer",
        experience_level: "senior",
        years_experience: 5.5,
        location: "San Francisco",
        skills: ["Python", " ", "FastAPI", "PostgreSQL", "Docker"],
        preferred_topics: ["System Design", "ASR"],
        preferred_languages: ["  "],
      });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      target_role: "Senior ML Systems Engineer",
      headline: "Backend & Speech ML Engineer",
      skills: ["Python", "FastAPI", "PostgreSQL", "Docker"],
      preferred_languages: ["English"],
      years_experience: 5.5,
    });
    expect(r.body.updated_at).toEqual(expect.any(String));
    const logs = await db().select().from(auditLogs).where(and(eq(auditLogs.userId, u.id), eq(auditLogs.action, "profile_updated")));
    expect(logs).toHaveLength(1);
    expect(logs[0].detail).toBe("Senior ML Systems Engineer");

    const bad = await api().put("/api/workspace/profile").set(u.h).send({ experience_level: "guru" });
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toBe("experience_level must be entry, intermediate, senior, or staff");
    expect((await api().put("/api/workspace/profile").set(u.h).send({ years_experience: 61 })).status).toBe(422);
    expect((await api().put("/api/workspace/profile").set(u.h).send({ headline: "x".repeat(201) })).status).toBe(422);

    const d = await api().get("/api/workspace/dashboard").set(u.h);
    expect(d.body.candidate.profile_completed).toBe(true);
  });
});

describe("resumes and claims", () => {
  const resumeTxt =
    "Alice Rivera\nSkills: Python, FastAPI, PostgreSQL, Docker, ASR\n" +
    "Experience\n- Improved FastAPI endpoint latency by 45% using PostgreSQL composite indexing.\n";
  let rid: number;
  let claimId: number;

  it("uploads, parses, stores file and claims", async () => {
    const up = await api().post("/api/workspace/resumes").set(alice.h).attach("file", Buffer.from(resumeTxt), { filename: "alice resume.txt", contentType: "text/plain" });
    expect(up.status).toBe(201);
    expect(up.body.parsed_skills).toEqual(expect.arrayContaining(["Python", "FastAPI"]));
    expect(up.body.filename).toBe("alice_resume.txt");
    expect(up.body.mime_type).toBe("text/plain");
    expect(up.body.file_size).toBe(Buffer.byteLength(resumeTxt));
    expect(up.body.is_active).toBe(true);
    expect(up.body.claims).toHaveLength(1);
    expect(up.body.claims[0]).toMatchObject({ resume_id: up.body.id, quantified_impact: "45%", practiced_count: 0, verified_explained: false });
    rid = up.body.id;
    claimId = up.body.claims[0].id;
    const [doc] = await db().select().from(resumeDocuments).where(eq(resumeDocuments.id, rid));
    expect(existsSync(doc.storagePath)).toBe(true);
    expect(doc.storagePath.startsWith(resumeDir(alice.id))).toBe(true);
  });

  it("rejects invalid type (415), missing file (422) and empty file (422)", async () => {
    const bad = await api().post("/api/workspace/resumes").set(alice.h).attach("file", Buffer.from("mz"), "bad.exe");
    expect(bad.status).toBe(415);
    expect(bad.body.detail).toBe("Unsupported resume file type '.exe'. Allowed: .pdf, .docx, .txt, .md");
    expect((await api().post("/api/workspace/resumes").set(alice.h).field("x", "y")).status).toBe(422);
    expect((await api().post("/api/workspace/resumes").set(alice.h).attach("file", Buffer.alloc(0), "empty.txt")).status).toBe(422);
  });

  it("isolates resumes across users (404) and downloads for owner", async () => {
    expect((await api().get(`/api/workspace/resumes/${rid}/download`).set(bob.h)).status).toBe(404);
    expect((await api().delete(`/api/workspace/resumes/${rid}`).set(bob.h)).status).toBe(404);
    expect((await api().get("/api/workspace/resumes").set(bob.h)).body).toEqual([]);
    expect((await api().get("/api/workspace/claims").set(bob.h)).body).toEqual([]);
    const dl = await api().get(`/api/workspace/resumes/${rid}/download`).set(alice.h).buffer(true);
    expect(dl.status).toBe(200);
    expect(dl.headers["content-type"]).toMatch(/text\/plain/);
    expect(dl.headers["content-disposition"]).toMatch(/^attachment; filename="?alice_resume.txt"?$/);
    expect(dl.text).toBe(resumeTxt);
    expect((await api().get(`/api/workspace/resumes/999999/download`).set(alice.h)).status).toBe(404);
  });

  it("refuses to serve paths outside storage", async () => {
    const [evil] = await db()
      .insert(resumeDocuments)
      .values({ userId: alice.id, filename: "passwd", storagePath: "/etc/passwd", fileSize: 1, isActive: false })
      .returning();
    expect((await api().get(`/api/workspace/resumes/${evil.id}/download`).set(alice.h)).status).toBe(404);
    expect((await api().delete(`/api/workspace/resumes/${evil.id}`).set(alice.h)).status).toBe(200);
    expect(existsSync("/etc/passwd")).toBe(true);
  });

  it("patches claims with ownership checks", async () => {
    expect((await api().patch(`/api/workspace/claims/${claimId}`).set(bob.h).send({ title: "Hacked" })).status).toBe(404);
    const p = await api()
      .patch(`/api/workspace/claims/${claimId}`)
      .set(alice.h)
      .send({ quantified_impact: " 45% latency reduction ", technologies: ["FastAPI", " "], verified_explained: true });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ quantified_impact: "45% latency reduction", technologies: ["FastAPI"], verified_explained: true });
    const list = await api().get("/api/workspace/claims").set(alice.h);
    expect(list.body.map((c: { id: number }) => c.id)).toContain(claimId);
    expect((await api().patch(`/api/workspace/claims/abc`).set(alice.h).send({})).status).toBe(422);
  });

  it("second upload deactivates the previous resume", async () => {
    const up = await api().post("/api/workspace/resumes").set(alice.h).attach("file", Buffer.from("Bob\nReact TypeScript\n"), "second.md");
    expect(up.status).toBe(201);
    const list = await api().get("/api/workspace/resumes").set(alice.h);
    expect(list.body[0].id).toBe(up.body.id);
    expect(list.body.filter((r: { is_active: boolean }) => r.is_active)).toHaveLength(1);
    expect(list.body.find((r: { id: number }) => r.id === rid).is_active).toBe(false);
    expect(list.body.find((r: { id: number }) => r.id === rid).claims).toHaveLength(1);
  });

  it("rolls back resume upload atomically when claims insert fails", async () => {
    const before = await db().select().from(resumeDocuments).where(eq(resumeDocuments.userId, alice.id));
    const filesBefore = filesIn(alice.id).length;
    flaky.breakClaims = true;
    try {
      const r = await api().post("/api/workspace/resumes").set(alice.h).attach("file", Buffer.from(resumeTxt), "rollback.txt");
      expect(r.status).toBe(500);
    } finally {
      flaky.breakClaims = false;
    }
    const after = await db().select().from(resumeDocuments).where(eq(resumeDocuments.userId, alice.id));
    expect(after).toHaveLength(before.length);
    // is_active toggling was rolled back too
    expect(after.filter((r) => r.isActive).map((r) => r.id)).toEqual(before.filter((r) => r.isActive).map((r) => r.id));
    expect(filesIn(alice.id).length).toBe(filesBefore);
    const logs = await db().select().from(auditLogs).where(and(eq(auditLogs.userId, alice.id), eq(auditLogs.detail, "rollback.txt")));
    expect(logs).toHaveLength(0);
  });

  it("deletes resume, its claims and the file on disk", async () => {
    const [doc] = await db().select().from(resumeDocuments).where(eq(resumeDocuments.id, rid));
    const del = await api().delete(`/api/workspace/resumes/${rid}`).set(alice.h);
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ deleted: true });
    expect(existsSync(doc.storagePath)).toBe(false);
    expect(await db().select().from(resumeDocuments).where(eq(resumeDocuments.id, rid))).toHaveLength(0);
    expect(await db().select().from(resumeClaims).where(eq(resumeClaims.resumeId, rid))).toHaveLength(0);
    expect((await api().delete(`/api/workspace/resumes/${rid}`).set(alice.h)).status).toBe(404);
    const logs = await db().select().from(auditLogs).where(and(eq(auditLogs.userId, alice.id), eq(auditLogs.action, "resume_deleted")));
    expect(logs.map((l) => l.resource)).toContain(`resume:${rid}`);
  });
});

describe("job descriptions", () => {
  it("creates, analyzes with resume/profile skills, re-analyzes, isolates and deletes", async () => {
    const u = await signup(ctx.app);
    await api().put("/api/workspace/profile").set(u.h).send({ skills: ["Python", "FastAPI", "PostgreSQL"] });
    const raw =
      "We are seeking an engineer skilled in Python, FastAPI, PostgreSQL, Kubernetes, Terraform, and Distributed Systems to scale ASR pipelines.";
    const jd = await api().post("/api/workspace/job-descriptions").set(u.h).send({ title: "Staff Speech Infra", company: "Acme", raw_text: raw });
    expect(jd.status).toBe(201);
    expect(jd.body.matched_skills).toContain("Python");
    expect(jd.body.missing_skills).toContain("Kubernetes");
    expect(jd.body.match_score).toBeGreaterThan(0);
    expect(jd.body.analysis_mode).toBe("heuristic_fallback");

    const again = await api().post(`/api/workspace/job-descriptions/${jd.body.id}/analyze`).set(u.h);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(jd.body.id);
    expect((await api().post(`/api/workspace/job-descriptions/${jd.body.id}/analyze`).set(bob.h)).status).toBe(404);
    expect((await api().delete(`/api/workspace/job-descriptions/${jd.body.id}`).set(bob.h)).status).toBe(404);
    expect((await api().get("/api/workspace/job-descriptions").set(u.h)).body).toHaveLength(1);
    const analyzed = await db().select().from(auditLogs).where(and(eq(auditLogs.userId, u.id), eq(auditLogs.action, "jd_analyzed")));
    expect(analyzed).toHaveLength(2);

    const dash = await api().get("/api/workspace/dashboard").set(u.h);
    expect(dash.body.candidate.latest_jd_title).toBe("Staff Speech Infra");
    expect(dash.body.skill_gaps.jd_missing_skills).toContain("Kubernetes");
    expect(dash.body.skill_gaps.suggested_next_session.reason).toContain("Skill gap identified");

    expect((await api().delete(`/api/workspace/job-descriptions/${jd.body.id}`).set(u.h)).body).toEqual({ deleted: true });
    expect((await api().get("/api/workspace/job-descriptions").set(u.h)).body).toEqual([]);
  });

  it("uploads a JD file, takes the title from the extraction placeholder, edits and re-analyzes", async () => {
    const u = await signup(ctx.app);
    await api().put("/api/workspace/profile").set(u.h).send({ skills: ["Python"], resume_details: { frameworks: ["FastAPI"], bogus: "dropped" } });
    const prof = await api().get("/api/workspace/profile").set(u.h);
    expect(prof.body.resume_details).toEqual({ frameworks: ["FastAPI"] });
    const text = "Backend engineer needed. Requirements: Python, FastAPI, Kubernetes and PostgreSQL for our ASR platform.";
    const up = await api().post("/api/workspace/job-descriptions/upload").set(u.h).attach("file", Buffer.from(text), "role.txt");
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ title: "Untitled role", source_type: "file", source_filename: "role.txt" });
    expect(up.body.matched_skills).toEqual(expect.arrayContaining(["Python", "FastAPI"]));
    expect(up.body.parsed_details.required_skills).toContain("Kubernetes");
    expect((await api().post("/api/workspace/job-descriptions/upload").set(u.h).attach("file", Buffer.from("x"), "role.exe")).status).toBe(415);
    expect((await api().post("/api/workspace/job-descriptions/upload").set(u.h).attach("file", Buffer.from("tiny"), "role.txt")).status).toBe(422);

    const patched = await api().patch(`/api/workspace/job-descriptions/${up.body.id}`).set(u.h).send({ title: "Platform Engineer" });
    expect(patched.body.title).toBe("Platform Engineer");
    const retext = await api()
      .patch(`/api/workspace/job-descriptions/${up.body.id}`)
      .set(u.h)
      .send({ raw_text: "Now we need Terraform and Docker experience for infrastructure automation work." });
    expect(retext.body.missing_skills).toContain("Docker");
    expect(retext.body.raw_text).toMatch(/^Now we need/);
    expect((await api().patch(`/api/workspace/job-descriptions/${up.body.id}`).set(bob.h).send({ title: "hijack" })).status).toBe(404);
  });

  it("returns resume profile suggestions without applying them", async () => {
    const u = await signup(ctx.app);
    const cv = "Jane Candidate\njane@example.com\nBuilt a Python FastAPI service that improved latency by 30%";
    const up = await api().post("/api/workspace/resumes").set(u.h).attach("file", Buffer.from(cv), "jane.txt");
    expect(up.status).toBe(201);
    expect(up.body.parsed_profile).toMatchObject({ full_name: "Jane Candidate", email: "jane@example.com" });
    expect((await api().get("/api/workspace/profile").set(u.h)).body.skills).toEqual([]); // nothing applied until confirmed
  });

  it("validates input", async () => {
    expect((await api().post("/api/workspace/job-descriptions").set(alice.h).send({ title: "x", raw_text: "short" })).status).toBe(422);
    expect((await api().post("/api/workspace/job-descriptions").set(alice.h).send({ title: "Valid", raw_text: "too short" })).status).toBe(422);
  });
});

describe("readiness assessment and preparation plan", () => {
  it("runs the full flow (ported from test_z_enhancements)", async () => {
    const u = await signup(ctx.app);
    const q = await api().get("/api/workspace/assessment/questions").set(u.h);
    expect(q.status).toBe(200);
    expect(q.body.technical_questions.length).toBeGreaterThanOrEqual(5);
    expect(q.body.technical_questions[0].correct_option).toBeUndefined();
    expect(q.body.interview_modes).toHaveLength(8);
    expect(q.body.target_roles).toContain("Backend Developer");

    expect((await api().get("/api/workspace/assessment").set(u.h)).body).toEqual({ assessment: null, readiness_profile: null });

    const prog = await api()
      .put("/api/workspace/assessment/progress")
      .set(u.h)
      .send({ current_step: 2, responses: { target_role: "Backend Developer", experience_level: "intermediate" } });
    expect(prog.status).toBe(200);
    expect(prog.body.current_step).toBe(2);
    const prog2 = await api().put("/api/workspace/assessment/progress").set(u.h).send({ current_step: 3, responses: { education: "BS" } });
    expect(prog2.body.id).toBe(prog.body.id);
    expect(prog2.body.responses).toEqual({ target_role: "Backend Developer", experience_level: "intermediate", education: "BS" });
    expect((await api().put("/api/workspace/assessment/progress").set(u.h).send({ current_step: 6 })).status).toBe(422);

    const sub = await api()
      .post("/api/workspace/assessment/submit")
      .set(u.h)
      .send({
        current_step: 5,
        responses: {
          target_role: "Backend Developer",
          experience_level: "intermediate",
          education: "B.S. Computer Science",
          skills: ["Python", "FastAPI", "PostgreSQL"],
          confidence_ratings: { PostgreSQL: 5, FastAPI: 4 },
          struggle_areas: ["System Design"],
          goals: "Crack senior backend interviews",
          preferred_interview_language: "English",
          target_companies: ["Acme Cloud"],
          quiz_answers: { q_db_index: "b", q_api_async: "b", q_sys_design: "a", q_asr_wer: "b", q_dsa_complex: "b", q_frontend_react: "a" },
        },
      });
    expect(sub.status).toBe(201);
    expect(sub.body.assessment_id).toBe(prog.body.id);
    const rp = sub.body.readiness_profile;
    expect(rp.objective_quiz_score).toBe(83.3);
    expect(rp.knowledge_gaps).toEqual(["PostgreSQL", "System Design"]);
    expect(rp.strongest_areas).toEqual(["FastAPI", "System Design", "ASR", "DSA", "React"]);
    expect(rp.improvement_areas[0]).toContain("Calibration gap in PostgreSQL");
    expect(rp.recommended_difficulty).toBe("intermediate");
    expect(rp.suggested_modes).toEqual(["technical", "resume_based", "system_design", "hr"]);
    expect(rp.recommended_topics).toEqual(["PostgreSQL", "System Design", "Python", "FastAPI"]);
    expect(rp.communication_strengths[0]).toContain("Crack senior backend interviews");

    const [prof] = await db().select().from(candidateProfiles).where(eq(candidateProfiles.userId, u.id));
    expect(prof).toMatchObject({ readinessCompleted: true, targetRole: "Backend Developer", education: "B.S. Computer Science", targetCompanies: ["Acme Cloud"], preferredLanguages: ["English"] });
    const state = await api().get("/api/workspace/assessment").set(u.h);
    expect(state.body.assessment.status).toBe("completed");
    expect(state.body.assessment.completed_at).toEqual(expect.any(String));
    expect(state.body.readiness_profile.id).toBe(rp.id);

    // Re-submitting creates a new assessment but keeps a single readiness profile (upsert)
    const sub2 = await api().post("/api/workspace/assessment/submit").set(u.h).send({ responses: { quiz_answers: {} } });
    expect(sub2.status).toBe(201);
    expect(sub2.body.readiness_profile.id).toBe(rp.id);
    expect(sub2.body.readiness_profile.objective_quiz_score).toBe(0);
    expect(sub2.body.readiness_profile.recommended_difficulty).toBe("easy");
    expect(await db().select().from(readinessAssessments).where(eq(readinessAssessments.userId, u.id))).toHaveLength(2);

    // Plan
    expect((await api().get("/api/workspace/plan").set(u.h)).body).toEqual({ plan: null });
    const plan1 = await api().post("/api/workspace/plan/generate").set(u.h).send({ duration_days: 7 });
    expect(plan1.status).toBe(201);
    const plan = plan1.body.plan;
    expect(plan.tasks).toHaveLength(7);
    expect(plan.tasks.map((t: { day_number: number }) => t.day_number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(plan.tasks[6].topic).toBe("Full Multi-Mode Mock");
    expect(plan.tasks[5].topic).toBe("Communication & Delivery");
    expect(plan.tasks[0].topic).toBe("PostgreSQL");
    expect(plan.tasks[0].recommended_questions.length).toBeGreaterThan(0);
    expect(plan.tasks[0].due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(plan.title).toBe("7-Day Prep Plan — Target Software/ML Role");
    expect(plan.goal_summary).toBe("Targeted plan derived from your readiness diagnostic, your profile setup.");
    expect(plan.generated_from).toEqual({ has_readiness: true, jd_id: null, resume_id: null, evaluated_turns: 0 });
    expect(plan).toMatchObject({ is_active: true, total_tasks: 7, completed_tasks: 0, progress_pct: 0 });

    const t1 = plan.tasks[0];
    const upd = await api()
      .patch(`/api/workspace/plan/tasks/${t1.id}`)
      .set(u.h)
      .send({ status: "completed", due_date: "2026-12-10", notes: " Reviewed B-tree write amplification " });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ id: t1.id, status: "completed", due_date: "2026-12-10", notes: "Reviewed B-tree write amplification" });
    expect(upd.body.completed_at).toEqual(expect.any(String));
    const back = await api().patch(`/api/workspace/plan/tasks/${t1.id}`).set(u.h).send({ status: "needs_practice" });
    expect(back.body.completed_at).toBeNull();
    await api().patch(`/api/workspace/plan/tasks/${t1.id}`).set(u.h).send({ status: "completed" });

    const bad = await api().patch(`/api/workspace/plan/tasks/${t1.id}`).set(u.h).send({ status: "done" });
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toBe("Invalid task status");
    expect((await api().patch(`/api/workspace/plan/tasks/${t1.id}`).set(bob.h).send({ status: "completed" })).status).toBe(404);
    expect((await api().patch(`/api/workspace/plan/tasks/9999999`).set(u.h).send({})).status).toBe(404);

    const got = await api().get("/api/workspace/plan").set(u.h);
    expect(got.body.plan).toMatchObject({ id: plan.id, completed_tasks: 1, progress_pct: 14.3 });

    const dash = await api().get("/api/workspace/dashboard").set(u.h);
    expect(dash.body.readiness.completed).toBe(true);
    expect(dash.body.preparation_plan).toMatchObject({ id: plan.id, completed_tasks: 1, total_tasks: 7 });
    expect(dash.body.preparation_plan.next_task.day_number).toBe(2);

    // Regenerating deactivates the previous plan
    const plan2 = await api().post("/api/workspace/plan/generate").set(u.h).send({ duration_days: 3 });
    expect(plan2.status).toBe(201);
    expect(plan2.body.plan.tasks).toHaveLength(3);
    const plans = await db().select().from(preparationPlans).where(eq(preparationPlans.userId, u.id));
    expect(plans.filter((p) => p.isActive).map((p) => p.id)).toEqual([plan2.body.plan.id]);
    expect((await api().post("/api/workspace/plan/generate").set(u.h).send({ duration_days: 2 })).status).toBe(422);
    expect((await api().post("/api/workspace/plan/generate").set(u.h).send({ duration_days: 15 })).status).toBe(422);
    const audits = await db().select().from(auditLogs).where(and(eq(auditLogs.userId, u.id), eq(auditLogs.action, "plan_generated")));
    expect(audits).toHaveLength(2);
    expect((await db().select().from(auditLogs).where(and(eq(auditLogs.userId, u.id), eq(auditLogs.action, "assessment_completed")))).length).toBe(2);
  });

  it("enforces the task status CHECK constraint at the database level", async () => {
    const u = await signup(ctx.app);
    const gen = await api().post("/api/workspace/plan/generate").set(u.h).send({});
    expect(gen.status).toBe(201);
    expect(gen.body.plan.duration_days).toBe(7);
    const tid = gen.body.plan.tasks[0].id;
    await expect(db().update(preparationTasks).set({ status: "bogus" }).where(eq(preparationTasks.id, tid))).rejects.toThrow();
    await expect(
      db().insert(preparationTasks).values({ planId: gen.body.plan.id, dayNumber: 9, topic: "x", objective: "y", status: "done" })
    ).rejects.toThrow();
  });
});

describe("dashboard with interview data", () => {
  it("aggregates real sessions/turns and only reports WER against verified references", async () => {
    const u = await signup(ctx.app);
    const d = db();
    const t0 = new Date("2026-11-01T10:00:00Z");
    const t1 = new Date("2026-11-02T10:00:00Z");
    const [s1] = await d
      .insert(interviewSessions)
      .values({ userId: u.id, title: "Session One", status: "completed", startedAt: t0, completedAt: t0, durationS: 1800, overallScore: 60, technicalScore: 55, communicationScore: 65 })
      .returning();
    const [s2] = await d
      .insert(interviewSessions)
      .values({ userId: u.id, title: "Session Two", status: "completed", startedAt: t1, completedAt: t1, durationS: 1800, overallScore: 80, technicalScore: 85, communicationScore: 75 })
      .returning();
    await d.insert(interviewTurns).values([
      { sessionId: s1.id, turnIndex: 0, questionText: "q1", topic: "PostgreSQL", answeredAt: t0, overallScore: 50, speakingRateWpm: 120, fillerCount: 3, avgPauseS: 0.5, missingConcepts: ["write amplification"], audioPath: "/x.wav", audioQualityStatus: "good", wer: 0.3 },
      { sessionId: s1.id, turnIndex: 1, questionText: "q2", topic: "FastAPI", answeredAt: t0, overallScore: 90, speakingRateWpm: 140, fillerCount: 1, avgPauseS: 0.7, missingConcepts: ["write amplification", "event loop"] },
      { sessionId: s2.id, turnIndex: 0, questionText: "q3", topic: "PostgreSQL", answeredAt: t1, overallScore: 70, audioQualityStatus: "noisy" },
      { sessionId: s2.id, turnIndex: 1, questionText: "q4 (unanswered)", topic: "DSA" },
    ]);

    let r = await api().get("/api/workspace/dashboard").set(u.h);
    expect(r.status).toBe(200);
    let b = r.body;
    expect(b.overview).toEqual({
      total_interviews: 2,
      completed_interviews: 2,
      total_practice_hours: 1,
      avg_overall_score: 70,
      avg_technical_score: 70,
      avg_communication_score: 70,
      questions_answered: 3,
      improvement_vs_previous: 20,
    });
    expect(b.trends.score_trend.map((x: { date: string }) => x.date)).toEqual(["2026-11-01", "2026-11-02"]);
    expect(b.trends.topic_performance).toEqual([
      { topic: "FastAPI", avg_score: 90, attempts: 1 },
      { topic: "PostgreSQL", avg_score: 60, attempts: 2 },
    ]);
    expect(b.trends.activity_over_time).toEqual([
      { date: "2026-11-01", interviews: 1, questions: 2 },
      { date: "2026-11-02", interviews: 1, questions: 1 },
    ]);
    expect(b.trends.speech_trends[0]).toMatchObject({ session_id: s1.id, avg_wpm: 130, filler_count: 4, avg_pause_s: 0.6 });
    expect(b.trends.speech_trends[1]).toMatchObject({ session_id: s2.id, avg_wpm: null, avg_pause_s: null });
    expect(b.recent_sessions.map((s: { id: number }) => s.id)).toEqual([s2.id, s1.id]);
    expect(b.recent_sessions[1]).toMatchObject({ has_recording: true, question_count: 2 });
    expect(b.recent_sessions[0]).toMatchObject({ has_recording: false, question_count: 2 });
    expect(b.skill_gaps.weakest_skills).toEqual([{ topic: "PostgreSQL", avg_score: 60, attempts: 2 }]);
    expect(b.skill_gaps.strongest_skills).toEqual([{ topic: "FastAPI", avg_score: 90, attempts: 1 }]);
    expect(b.skill_gaps.frequent_missing_concepts).toEqual([
      { concept: "write amplification", count: 2 },
      { concept: "event loop", count: 1 },
    ]);
    expect(b.skill_gaps.recommended_questions.length).toBeGreaterThan(0);
    expect(b.skill_gaps.suggested_next_session).toMatchObject({ focus_topic: "PostgreSQL", target_role: "Software Engineer" });
    expect(b.speech_snapshot).toMatchObject({
      avg_speaking_rate_wpm: 130,
      total_filler_words: 4,
      avg_pause_s: 0.6,
      audio_quality_status: "noisy",
      // WER exists on a turn but without a verified reference -> never reported
      transcription_accuracy_pct: null,
      avg_wer: null,
      has_verified_reference: false,
    });

    // Dataset experiment WER on samples WITH a verified reference counts
    const [ds] = await d.insert(datasets).values({ ownerId: u.id, name: "ds" }).returning();
    const [smp] = await d
      .insert(datasetSamples)
      .values({ datasetId: ds.id, filename: "a.wav", path: "/a.wav", sha256: "a".repeat(64), durationS: 1, sampleRate: 16000, channels: 1, fileSize: 10, referenceText: "hello world" })
      .returning();
    const [m] = await d.insert(models).values({ name: `m_${u.id}`, provider: "mock" }).returning();
    const [mv] = await d.insert(modelVersions).values({ modelId: m.id, version: "1" }).returning();
    const [ex] = await d.insert(experiments).values({ ownerId: u.id, datasetId: ds.id, datasetVersion: 1, modelAVersionId: mv.id }).returning();
    await d.insert(experimentResults).values([
      { experimentId: ex.id, sampleId: smp.id, modelVersionId: mv.id, wer: 0.1 },
      { experimentId: ex.id, sampleId: smp.id, modelVersionId: mv.id, wer: 0.9, failed: true },
    ]);
    r = await api().get("/api/workspace/dashboard").set(u.h);
    expect(r.body.speech_snapshot).toMatchObject({ avg_wer: 0.1, transcription_accuracy_pct: 90, has_verified_reference: true });

    // A turn with a verified reference takes precedence over dataset experiments
    await d.update(interviewTurns).set({ referenceTranscript: "verified" }).where(and(eq(interviewTurns.sessionId, s1.id), eq(interviewTurns.turnIndex, 0)));
    b = (await api().get("/api/workspace/dashboard").set(u.h)).body;
    expect(b.speech_snapshot).toMatchObject({ avg_wer: 0.3, transcription_accuracy_pct: 70, has_verified_reference: true });

    // Plan builder uses weak interview topics and filler counts
    const plan = (await api().post("/api/workspace/plan/generate").set(u.h).send({ duration_days: 5 })).body.plan;
    expect(plan.tasks[0].topic).toBe("PostgreSQL");
    expect(plan.tasks[0].objective).toContain("weak interview score");
    expect(plan.tasks[3].objective).toContain("4 detected across past turns");
    expect(plan.generated_from.evaluated_turns).toBe(3);
    expect(plan.goal_summary).toBe("Targeted plan derived from 3 evaluated interview turns.");

    // Other users never see this data
    const other = (await api().get("/api/workspace/dashboard").set(bob.h)).body;
    expect(other.overview.total_interviews).toBe(0);
    expect(other.speech_snapshot.avg_wer).toBeNull();
  });
});

describe("question bank", () => {
  it("filters, paginates and lists topics", async () => {
    const all = await api().get("/api/workspace/question-bank").set(alice.h);
    expect(all.status).toBe(200);
    expect(all.body.page).toBe(1);
    expect(all.body.page_size).toBe(20);
    expect(all.body.total).toBeGreaterThan(0);
    expect(all.body.topics).toEqual([...all.body.topics].sort());
    const ids = all.body.items.map((i: { id: number }) => i.id);
    expect(ids).toEqual([...ids].sort((a: number, b: number) => b - a));

    const fa = await api().get("/api/workspace/question-bank?topic=fastapi").set(alice.h);
    expect(fa.body.total).toBeGreaterThanOrEqual(1);
    expect(fa.body.items.every((i: { topic: string }) => /fastapi/i.test(i.topic))).toBe(true);
    const easy = await api().get("/api/workspace/question-bank?difficulty=easy&category=dsa").set(alice.h);
    expect(easy.body.items.every((i: { difficulty: string; category: string }) => i.difficulty === "easy" && i.category === "dsa")).toBe(true);
    expect(easy.body.total).toBeGreaterThanOrEqual(1);
    const qq = await api().get("/api/workspace/question-bank?q=event%20loop").set(alice.h);
    expect(qq.body.total).toBeGreaterThanOrEqual(1);

    const p1 = await api().get("/api/workspace/question-bank?page=1&page_size=2").set(alice.h);
    const p2 = await api().get("/api/workspace/question-bank?page=2&page_size=2").set(alice.h);
    expect(p1.body.items).toHaveLength(2);
    expect(p2.body.items[0].id).toBeLessThan(p1.body.items[1].id);
    expect(p1.body.total).toBe(all.body.total);
    expect((await api().get("/api/workspace/question-bank?page_size=101").set(alice.h)).status).toBe(422);
    expect((await api().get("/api/workspace/question-bank?page=0").set(alice.h)).status).toBe(422);
  });
});
