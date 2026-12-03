/** /api/workspace/* — port of backend/app/api/routers/workspace.py (same paths, status codes and JSON shapes). */
import { existsSync } from "node:fs";
import { extname } from "node:path";
import { and, asc, count, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { upload } from "../app.js";
import { db } from "../db/client.js";
import {
  candidateProfiles,
  jobDescriptions,
  preparationPlans,
  preparationTasks,
  questionBank,
  readinessAssessments,
  readinessProfiles,
  resumeClaims,
  resumeDocuments,
} from "../db/schema/index.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth, type AuthUser } from "../lib/auth.js";
import { ah, HttpError, intParam, iso, parse, round } from "../lib/http.js";
import { assertInStorage, checkSize, discardFile, safeName, saveUpload } from "../lib/storage.js";
import { ai } from "../services/aiClient.js";
import {
  ASSESSMENT_TECH_QUESTIONS,
  buildPreparationPlan,
  evaluateReadiness,
  INTERVIEW_MODES_INFO,
  TARGET_ROLES,
} from "../services/assessment.js";
import { buildCandidateDashboard } from "../services/dashboard.js";

const ALLOWED_RESUME_EXT = new Set([".pdf", ".txt", ".md"]);
const EXPERIENCE_LEVELS = ["entry", "intermediate", "senior", "staff"];
const TASK_STATUSES = ["pending", "completed", "skipped", "needs_practice"];
const QB_DIFFICULTIES = ["easy", "intermediate", "hard"];
const QB_CATEGORIES = [
  "technical",
  "behavioral",
  "system_design",
  "communication",
  "dsa",
  "project_deep_dive",
  "resume_based",
  "stress",
  "rapid_fire",
];

/** Code-point aware truncation (varchar limits count characters, like Python slicing). */
const cut = (s: string, n: number) => {
  const a = Array.from(s);
  return a.length <= n ? s : a.slice(0, n).join("");
};
const cleanList = (xs: unknown[], max?: number) => {
  const out = xs.map((x) => String(x).trim()).filter(Boolean);
  return max === undefined ? out : out.slice(0, max);
};

// ---------- Schemas ----------
const strList = z.array(z.string()).default([]);
const ProfileIn = z.object({
  headline: z.string().max(200).default(""),
  target_role: z.string().max(140).default(""),
  experience_level: z.string().max(40).default("intermediate"),
  years_experience: z.number().min(0).max(60).default(0),
  education: z.string().max(200).default(""),
  location: z.string().max(120).default(""),
  bio: z.string().max(3000).default(""),
  skills: strList,
  preferred_topics: strList,
  preferred_languages: strList,
  target_companies: strList,
  goals: z.string().max(2000).default(""),
  github_url: z.string().max(255).default(""),
  linkedin_url: z.string().max(255).default(""),
});
const AssessmentProgressIn = z.object({
  current_step: z.number().int().min(1).max(5).default(1),
  responses: z.record(z.string(), z.unknown()).default({}),
});
const PlanGenerateIn = z.object({ duration_days: z.number().int().min(3).max(14).default(7) });
const TaskUpdateIn = z.object({
  status: z.string().nullish(),
  due_date: z.string().nullish(),
  notes: z.string().nullish(),
});
const ClaimPatchIn = z.object({
  title: z.string().nullish(),
  claim_text: z.string().nullish(),
  technologies: z.array(z.string()).nullish(),
  quantified_impact: z.string().nullish(),
  verified_explained: z.boolean().nullish(),
});
const JDIn = z.object({
  title: z.string().min(2).max(180),
  company: z.string().max(140).default(""),
  raw_text: z.string().min(30).max(40000),
});
const QuestionCreateIn = z.object({
  topic: z.string().min(2).max(120),
  difficulty: z.string().default("intermediate"),
  category: z.string().default("technical"),
  question_text: z.string().min(10).max(2000),
  expected_points: strList,
  tags: strList,
});
const optStr = z.string().optional();
const QuestionBankQuery = z.object({
  topic: optStr,
  difficulty: optStr,
  category: optStr,
  q: optStr,
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});

// ---------- Serializers ----------
type Profile = typeof candidateProfiles.$inferSelect;
type ReadinessRow = typeof readinessProfiles.$inferSelect;
type PlanRow = typeof preparationPlans.$inferSelect;
type TaskRow = typeof preparationTasks.$inferSelect;
type ClaimRow = typeof resumeClaims.$inferSelect;
type ResumeRow = typeof resumeDocuments.$inferSelect;
type JdRow = typeof jobDescriptions.$inferSelect;
type QbRow = typeof questionBank.$inferSelect;

function profileDict(user: AuthUser, p: Profile | undefined) {
  return {
    user_id: user.id,
    name: user.name,
    email: user.email,
    headline: p ? p.headline : "",
    target_role: p ? p.targetRole : "",
    experience_level: p ? p.experienceLevel : "intermediate",
    years_experience: p ? p.yearsExperience : 0.0,
    education: p ? p.education : "",
    location: p ? p.location : "",
    bio: p ? p.bio : "",
    skills: p ? p.skills : [],
    preferred_topics: p ? p.preferredTopics : [],
    preferred_languages: p ? p.preferredLanguages : ["English"],
    target_companies: p ? p.targetCompanies : [],
    goals: p ? p.goals : "",
    readiness_completed: p ? p.readinessCompleted : false,
    github_url: p ? p.githubUrl : "",
    linkedin_url: p ? p.linkedinUrl : "",
    updated_at: p ? iso(p.updatedAt) : null,
  };
}

function readinessProfileDict(rp: ReadinessRow | undefined) {
  if (!rp) return null;
  return {
    id: rp.id,
    assessment_id: rp.assessmentId,
    self_reported_skills: rp.selfReportedSkills,
    confidence_map: rp.confidenceMap,
    objective_quiz_score: rp.objectiveQuizScore,
    strongest_areas: rp.strongestAreas,
    knowledge_gaps: rp.knowledgeGaps,
    communication_strengths: rp.communicationStrengths,
    improvement_areas: rp.improvementAreas,
    recommended_difficulty: rp.recommendedDifficulty,
    suggested_modes: rp.suggestedModes,
    recommended_topics: rp.recommendedTopics,
    updated_at: iso(rp.updatedAt),
  };
}

function planDict(plan: PlanRow | undefined, tasks: TaskRow[]) {
  if (!plan) return null;
  const completed = tasks.filter((t) => t.status === "completed").length;
  return {
    id: plan.id,
    title: plan.title,
    goal_summary: plan.goalSummary,
    duration_days: plan.durationDays,
    generated_from: plan.generatedFrom,
    is_active: plan.isActive,
    created_at: iso(plan.createdAt),
    completed_tasks: completed,
    total_tasks: tasks.length,
    progress_pct: tasks.length ? round((completed / tasks.length) * 100, 1) : 0.0,
    tasks: tasks.map((t) => ({
      id: t.id,
      day_number: t.dayNumber,
      topic: t.topic,
      objective: t.objective,
      recommended_questions: t.recommendedQuestions,
      status: t.status,
      due_date: t.dueDate,
      completed_at: iso(t.completedAt),
      notes: t.notes,
    })),
  };
}

async function loadPlan(planId: number) {
  const [plan] = await db().select().from(preparationPlans).where(eq(preparationPlans.id, planId)).limit(1);
  const tasks = plan
    ? await db()
        .select()
        .from(preparationTasks)
        .where(eq(preparationTasks.planId, plan.id))
        .orderBy(asc(preparationTasks.dayNumber), asc(preparationTasks.id))
    : [];
  return planDict(plan, tasks);
}

function claimDict(c: ClaimRow) {
  return {
    id: c.id,
    resume_id: c.resumeId,
    claim_type: c.claimType,
    title: c.title,
    claim_text: c.claimText,
    technologies: c.technologies,
    quantified_impact: c.quantifiedImpact,
    practiced_count: c.practicedCount,
    verified_explained: c.verifiedExplained,
  };
}

function resumeDict(r: ResumeRow, claims: ClaimRow[]) {
  return {
    id: r.id,
    filename: r.filename,
    file_size: r.fileSize,
    mime_type: r.mimeType,
    parsed_skills: r.parsedSkills,
    parsed_projects: r.parsedProjects,
    parsed_experience: r.parsedExperience,
    parsed_education: r.parsedEducation,
    parsed_achievements: r.parsedAchievements,
    claims: claims.map(claimDict),
    summary: r.summary,
    extracted_text: r.extractedText,
    is_active: r.isActive,
    created_at: iso(r.createdAt),
  };
}

function jdDict(j: JdRow) {
  return {
    id: j.id,
    title: j.title,
    company: j.company,
    raw_text: j.rawText,
    extracted_skills: j.extractedSkills,
    key_requirements: j.keyRequirements,
    matched_skills: j.matchedSkills,
    missing_skills: j.missingSkills,
    match_score: j.matchScore,
    analysis_summary: j.analysisSummary,
    analysis_mode: j.analysisMode,
    created_at: iso(j.createdAt),
  };
}

const qbDict = (item: QbRow) => ({
  id: item.id,
  topic: item.topic,
  difficulty: item.difficulty,
  category: item.category,
  question_text: item.questionText,
  expected_points: item.expectedPoints,
  tags: item.tags,
  source: item.source,
});

// ---------- Helpers ----------
async function ownedResume(id: number, userId: number) {
  const [doc] = await db().select().from(resumeDocuments).where(eq(resumeDocuments.id, id)).limit(1);
  if (!doc || doc.userId !== userId) throw new HttpError(404, "Resume not found");
  return doc;
}

async function ownedJd(id: number, userId: number) {
  const [jd] = await db().select().from(jobDescriptions).where(eq(jobDescriptions.id, id)).limit(1);
  if (!jd || jd.userId !== userId) throw new HttpError(404, "Job description not found");
  return jd;
}

/** JD analysis via the AI service (Groq when configured, heuristic fallback otherwise); stores result + analysis_mode. */
async function runJdAnalysis(user: AuthUser, jd: JdRow): Promise<JdRow> {
  const [profile] = await db().select().from(candidateProfiles).where(eq(candidateProfiles.userId, user.id)).limit(1);
  const [resume] = await db()
    .select()
    .from(resumeDocuments)
    .where(eq(resumeDocuments.userId, user.id))
    .orderBy(desc(resumeDocuments.isActive), desc(resumeDocuments.createdAt), desc(resumeDocuments.id))
    .limit(1);
  const resumeSkills = [...new Set([...(profile?.skills ?? []), ...(resume?.parsedSkills ?? [])])];
  const resumeSummary = resume ? resume.extractedText.slice(0, 3000) : `Skills: ${resumeSkills.join(", ")}`;

  const a = await ai().analyzeJd(jd.rawText, resumeSkills, resumeSummary);
  const updated = await db().transaction(async (tx) => {
    const [row] = await tx
      .update(jobDescriptions)
      .set({
        extractedSkills: a.extracted_skills ?? [],
        keyRequirements: a.key_requirements ?? [],
        matchedSkills: a.matched_skills ?? [],
        missingSkills: a.missing_skills ?? [],
        matchScore: a.match_score ?? null,
        analysisSummary: a.analysis_summary ?? "",
        analysisMode: cut(String(a.analysis_mode ?? "heuristic_fallback"), 40),
      })
      .where(eq(jobDescriptions.id, jd.id))
      .returning();
    await audit(user.id, "jd_analyzed", `jd:${jd.id}`, jd.title, tx);
    return row;
  });
  return updated;
}

export function workspaceRouter() {
  const r = Router();
  r.use(requireAuth);

  // ---------- Dashboard / progress ----------
  r.get(
    "/dashboard",
    ah(async (req, res) => {
      res.json(await buildCandidateDashboard(me(req)));
    })
  );

  r.get(
    "/progress",
    ah(async (req, res) => {
      const dash = await buildCandidateDashboard(me(req));
      res.json({
        overview: dash.overview,
        trends: dash.trends,
        skill_gaps: dash.skill_gaps,
        speech_snapshot: dash.speech_snapshot,
        readiness: dash.readiness,
        preparation_plan: dash.preparation_plan,
      });
    })
  );

  // ---------- Profile ----------
  r.get(
    "/profile",
    ah(async (req, res) => {
      const user = me(req);
      const [p] = await db().select().from(candidateProfiles).where(eq(candidateProfiles.userId, user.id)).limit(1);
      res.json(profileDict(user, p));
    })
  );

  r.put(
    "/profile",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(ProfileIn, req.body ?? {});
      if (!EXPERIENCE_LEVELS.includes(body.experience_level)) {
        throw new HttpError(422, "experience_level must be entry, intermediate, senior, or staff");
      }
      const values = {
        headline: body.headline.trim(),
        targetRole: body.target_role.trim(),
        experienceLevel: body.experience_level,
        yearsExperience: body.years_experience,
        education: body.education.trim(),
        location: body.location.trim(),
        bio: body.bio.trim(),
        skills: cleanList(body.skills, 50),
        preferredTopics: cleanList(body.preferred_topics, 30),
        preferredLanguages: cleanList(body.preferred_languages, 10).length ? cleanList(body.preferred_languages, 10) : ["English"],
        targetCompanies: cleanList(body.target_companies, 20),
        goals: body.goals.trim(),
        githubUrl: body.github_url.trim(),
        linkedinUrl: body.linkedin_url.trim(),
      };
      const [p] = await db()
        .insert(candidateProfiles)
        .values({ userId: user.id, ...values })
        .onConflictDoUpdate({ target: candidateProfiles.userId, set: { ...values, updatedAt: new Date() } })
        .returning();
      await audit(user.id, "profile_updated", `profile:${p.id}`, p.targetRole);
      res.json(profileDict(user, p));
    })
  );

  // ---------- Readiness Assessment ----------
  r.get("/assessment/questions", (_req, res) => {
    res.json({
      target_roles: TARGET_ROLES,
      interview_modes: INTERVIEW_MODES_INFO,
      technical_questions: ASSESSMENT_TECH_QUESTIONS.map((q) => ({
        id: q.id,
        topic: q.topic,
        difficulty: q.difficulty,
        question: q.question,
        options: q.options,
      })),
    });
  });

  r.get(
    "/assessment",
    ah(async (req, res) => {
      const user = me(req);
      const [draft] = await db()
        .select()
        .from(readinessAssessments)
        .where(eq(readinessAssessments.userId, user.id))
        .orderBy(desc(readinessAssessments.id))
        .limit(1);
      const [rp] = await db().select().from(readinessProfiles).where(eq(readinessProfiles.userId, user.id)).limit(1);
      res.json({
        assessment: draft
          ? {
              id: draft.id,
              status: draft.status,
              current_step: draft.currentStep,
              responses: draft.responses,
              created_at: iso(draft.createdAt),
              completed_at: iso(draft.completedAt),
            }
          : null,
        readiness_profile: readinessProfileDict(rp),
      });
    })
  );

  const latestDraft = (userId: number) =>
    db()
      .select()
      .from(readinessAssessments)
      .where(and(eq(readinessAssessments.userId, userId), eq(readinessAssessments.status, "in_progress")))
      .orderBy(desc(readinessAssessments.id))
      .limit(1);

  r.put(
    "/assessment/progress",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(AssessmentProgressIn, req.body ?? {});
      const [draft] = await latestDraft(user.id);
      let row;
      if (draft) {
        [row] = await db()
          .update(readinessAssessments)
          .set({ currentStep: body.current_step, responses: { ...(draft.responses ?? {}), ...body.responses } })
          .where(eq(readinessAssessments.id, draft.id))
          .returning();
      } else {
        [row] = await db()
          .insert(readinessAssessments)
          .values({ userId: user.id, status: "in_progress", currentStep: body.current_step, responses: { ...body.responses } })
          .returning();
      }
      res.json({ id: row.id, status: row.status, current_step: row.currentStep, responses: row.responses });
    })
  );

  r.post(
    "/assessment/submit",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(AssessmentProgressIn, req.body ?? {});
      const out = await db().transaction(async (tx) => {
        const [draft] = await tx
          .select()
          .from(readinessAssessments)
          .where(and(eq(readinessAssessments.userId, user.id), eq(readinessAssessments.status, "in_progress")))
          .orderBy(desc(readinessAssessments.id))
          .limit(1)
          .for("update");
        const merged: Record<string, unknown> = { ...(draft?.responses ?? {}), ...body.responses };
        const done = { responses: merged, currentStep: 5, status: "completed", completedAt: new Date() };
        const [assessment] = draft
          ? await tx.update(readinessAssessments).set(done).where(eq(readinessAssessments.id, draft.id)).returning()
          : await tx.insert(readinessAssessments).values({ userId: user.id, ...done }).returning();

        const evaluated = evaluateReadiness(merged);
        const [rp] = await tx
          .insert(readinessProfiles)
          .values({ userId: user.id, assessmentId: assessment.id, ...evaluated })
          .onConflictDoUpdate({
            target: readinessProfiles.userId,
            set: { assessmentId: assessment.id, ...evaluated, updatedAt: new Date() },
          })
          .returning();

        // Sync non-sensitive profile defaults cleanly
        const sync: Partial<typeof candidateProfiles.$inferInsert> = { readinessCompleted: true };
        if (merged.target_role) sync.targetRole = cut(String(merged.target_role), 140);
        if (typeof merged.experience_level === "string" && EXPERIENCE_LEVELS.includes(merged.experience_level)) {
          sync.experienceLevel = merged.experience_level;
        }
        if (merged.education) sync.education = cut(String(merged.education), 200);
        if (Array.isArray(merged.skills) && merged.skills.length) sync.skills = cleanList(merged.skills, 50);
        if (merged.preferred_interview_language) sync.preferredLanguages = [String(merged.preferred_interview_language)];
        if (Array.isArray(merged.target_companies) && merged.target_companies.length) {
          sync.targetCompanies = cleanList(merged.target_companies, 20);
        }
        if (merged.goals) sync.goals = cut(String(merged.goals), 2000);
        await tx
          .insert(candidateProfiles)
          .values({ userId: user.id, ...sync })
          .onConflictDoUpdate({ target: candidateProfiles.userId, set: { ...sync, updatedAt: new Date() } });

        await audit(user.id, "assessment_completed", `assessment:${assessment.id}`, `quiz_score=${rp.objectiveQuizScore}`, tx);
        return { assessment_id: assessment.id, readiness_profile: readinessProfileDict(rp) };
      });
      res.status(201).json(out);
    })
  );

  // ---------- Preparation Plan ----------
  r.get(
    "/plan",
    ah(async (req, res) => {
      const user = me(req);
      const [plan] = await db()
        .select({ id: preparationPlans.id })
        .from(preparationPlans)
        .where(and(eq(preparationPlans.userId, user.id), eq(preparationPlans.isActive, true)))
        .orderBy(desc(preparationPlans.id))
        .limit(1);
      res.json({ plan: plan ? await loadPlan(plan.id) : null });
    })
  );

  r.post(
    "/plan/generate",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(PlanGenerateIn, req.body ?? {});
      const planId = await db().transaction(async (tx) => {
        const id = await buildPreparationPlan(tx, user.id, body.duration_days);
        await audit(user.id, "plan_generated", `plan:${id}`, `days=${body.duration_days}`, tx);
        return id;
      });
      res.status(201).json({ plan: await loadPlan(planId) });
    })
  );

  r.patch(
    "/plan/tasks/:taskId",
    ah(async (req, res) => {
      const user = me(req);
      const taskId = intParam(req.params.taskId, "task_id");
      const body = parse(TaskUpdateIn, req.body ?? {});
      const [row] = await db()
        .select({ task: preparationTasks, planUserId: preparationPlans.userId })
        .from(preparationTasks)
        .innerJoin(preparationPlans, eq(preparationTasks.planId, preparationPlans.id))
        .where(eq(preparationTasks.id, taskId))
        .limit(1);
      if (!row || row.planUserId !== user.id) throw new HttpError(404, "Preparation task not found");

      const set: Partial<typeof preparationTasks.$inferInsert> = {};
      if (body.status != null) {
        if (!TASK_STATUSES.includes(body.status)) throw new HttpError(422, "Invalid task status");
        set.status = body.status;
        set.completedAt = body.status === "completed" ? new Date() : null;
      }
      if (body.due_date != null) set.dueDate = cut(body.due_date.trim(), 30);
      if (body.notes != null) set.notes = body.notes.trim();
      let task = row.task;
      if (Object.keys(set).length) {
        [task] = await db().update(preparationTasks).set(set).where(eq(preparationTasks.id, taskId)).returning();
      }
      res.json({
        id: task.id,
        status: task.status,
        due_date: task.dueDate,
        notes: task.notes,
        completed_at: iso(task.completedAt),
      });
    })
  );

  // ---------- Resumes & Claims ----------
  r.get(
    "/resumes",
    ah(async (req, res) => {
      const user = me(req);
      const rows = await db()
        .select()
        .from(resumeDocuments)
        .where(eq(resumeDocuments.userId, user.id))
        .orderBy(desc(resumeDocuments.createdAt), desc(resumeDocuments.id));
      const claims = rows.length
        ? await db()
            .select()
            .from(resumeClaims)
            .where(inArray(resumeClaims.resumeId, rows.map((x) => x.id)))
            .orderBy(asc(resumeClaims.id))
        : [];
      res.json(rows.map((doc) => resumeDict(doc, claims.filter((c) => c.resumeId === doc.id))));
    })
  );

  r.post(
    "/resumes",
    upload().single("file"),
    ah(async (req, res) => {
      const user = me(req);
      const file = req.file;
      if (!file) throw new HttpError(422, [{ loc: ["body", "file"], msg: "Field required", type: "missing" }]);
      const original = file.originalname || "resume.txt";
      const ext = extname(original).toLowerCase();
      if (!ALLOWED_RESUME_EXT.has(ext)) {
        throw new HttpError(415, `Unsupported resume file type '${ext}'. Allowed: .pdf, .txt, .md`);
      }
      checkSize(file.buffer);

      // Text extraction + structure/claims happen in the AI service (422 for unreadable/empty documents).
      const parsed = await ai().parseResume(file.buffer, original);
      const safe = safeName(original);
      const path = saveUpload("resumes", user.id, safe, file.buffer);
      try {
        const out = await db().transaction(async (tx) => {
          await tx
            .update(resumeDocuments)
            .set({ isActive: false })
            .where(and(eq(resumeDocuments.userId, user.id), eq(resumeDocuments.isActive, true)));
          const [doc] = await tx
            .insert(resumeDocuments)
            .values({
              userId: user.id,
              filename: safe,
              storagePath: path,
              fileSize: file.buffer.length,
              mimeType: cut(file.mimetype || "application/octet-stream", 120),
              extractedText: parsed.text ?? "",
              parsedSkills: parsed.skills ?? [],
              parsedProjects: parsed.projects ?? [],
              parsedExperience: parsed.experience ?? [],
              parsedEducation: parsed.education ?? [],
              parsedAchievements: parsed.achievements ?? [],
              summary: parsed.summary ?? "",
              isActive: true,
            })
            .returning();
          const claims = (parsed.claims ?? []).length
            ? await tx
                .insert(resumeClaims)
                .values(
                  parsed.claims.map((c) => ({
                    resumeId: doc.id,
                    userId: user.id,
                    claimType: cut(c.claim_type || "project", 40),
                    title: cut(c.title ?? "", 200),
                    claimText: c.claim_text,
                    technologies: c.technologies ?? [],
                    quantifiedImpact: cut(c.quantified_impact ?? "", 255),
                  }))
                )
                .returning()
            : [];
          await audit(user.id, "resume_uploaded", `resume:${doc.id}`, safe, tx);
          return resumeDict(doc, claims.sort((a, b) => a.id - b.id));
        });
        res.status(201).json(out);
      } catch (e) {
        discardFile(path); // no orphaned file when the DB write rolls back
        throw e;
      }
    })
  );

  r.get(
    "/claims",
    ah(async (req, res) => {
      const user = me(req);
      const rows = await db().select().from(resumeClaims).where(eq(resumeClaims.userId, user.id)).orderBy(desc(resumeClaims.id));
      res.json(rows.map(claimDict));
    })
  );

  r.patch(
    "/claims/:claimId",
    ah(async (req, res) => {
      const user = me(req);
      const claimId = intParam(req.params.claimId, "claim_id");
      const body = parse(ClaimPatchIn, req.body ?? {});
      const [claim] = await db().select().from(resumeClaims).where(eq(resumeClaims.id, claimId)).limit(1);
      if (!claim || claim.userId !== user.id) throw new HttpError(404, "Resume claim not found");
      const set: Partial<typeof resumeClaims.$inferInsert> = {};
      if (body.title != null) set.title = cut(body.title.trim(), 200);
      if (body.claim_text != null) set.claimText = body.claim_text.trim();
      if (body.technologies != null) set.technologies = cleanList(body.technologies);
      if (body.quantified_impact != null) set.quantifiedImpact = cut(body.quantified_impact.trim(), 255);
      if (body.verified_explained != null) set.verifiedExplained = body.verified_explained;
      let row = claim;
      if (Object.keys(set).length) {
        [row] = await db().update(resumeClaims).set(set).where(eq(resumeClaims.id, claimId)).returning();
      }
      res.json(claimDict(row));
    })
  );

  r.get(
    "/resumes/:resumeId/download",
    ah(async (req, res, next) => {
      const user = me(req);
      const doc = await ownedResume(intParam(req.params.resumeId, "resume_id"), user.id);
      const full = assertInStorage(doc.storagePath);
      if (!existsSync(full)) throw new HttpError(404, "Resume file missing on disk");
      res.download(full, doc.filename, { dotfiles: "allow" }, (err) => {
        if (err && !res.headersSent) next(err);
      });
    })
  );

  r.delete(
    "/resumes/:resumeId",
    ah(async (req, res) => {
      const user = me(req);
      const resumeId = intParam(req.params.resumeId, "resume_id");
      const doc = await ownedResume(resumeId, user.id);
      await db().transaction(async (tx) => {
        await tx.delete(resumeClaims).where(eq(resumeClaims.resumeId, doc.id));
        await tx.delete(resumeDocuments).where(eq(resumeDocuments.id, doc.id));
        await audit(user.id, "resume_deleted", `resume:${resumeId}`, "", tx);
      });
      // File removed only after the rows are gone (never point a row at a missing file).
      try {
        discardFile(assertInStorage(doc.storagePath));
      } catch {
        /* path outside storage: never touch it */
      }
      res.json({ deleted: true });
    })
  );

  // ---------- Job Descriptions ----------
  r.get(
    "/job-descriptions",
    ah(async (req, res) => {
      const user = me(req);
      const rows = await db()
        .select()
        .from(jobDescriptions)
        .where(eq(jobDescriptions.userId, user.id))
        .orderBy(desc(jobDescriptions.createdAt), desc(jobDescriptions.id));
      res.json(rows.map(jdDict));
    })
  );

  r.post(
    "/job-descriptions",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(JDIn, req.body ?? {});
      const [jd] = await db()
        .insert(jobDescriptions)
        .values({ userId: user.id, title: body.title.trim(), company: body.company.trim(), rawText: body.raw_text.trim() })
        .returning();
      res.status(201).json(jdDict(await runJdAnalysis(user, jd)));
    })
  );

  r.post(
    "/job-descriptions/:jdId/analyze",
    ah(async (req, res) => {
      const user = me(req);
      const jd = await ownedJd(intParam(req.params.jdId, "jd_id"), user.id);
      res.json(jdDict(await runJdAnalysis(user, jd)));
    })
  );

  r.delete(
    "/job-descriptions/:jdId",
    ah(async (req, res) => {
      const user = me(req);
      const jdId = intParam(req.params.jdId, "jd_id");
      await ownedJd(jdId, user.id);
      await db().transaction(async (tx) => {
        await tx.delete(jobDescriptions).where(eq(jobDescriptions.id, jdId));
        await audit(user.id, "jd_deleted", `jd:${jdId}`, "", tx);
      });
      res.json({ deleted: true });
    })
  );

  // ---------- Question Bank ----------
  r.get(
    "/question-bank",
    ah(async (req, res) => {
      const qp = parse(QuestionBankQuery, req.query);
      const conds: SQL[] = [];
      if (qp.topic) conds.push(ilike(questionBank.topic, `%${qp.topic}%`));
      if (qp.difficulty) conds.push(eq(questionBank.difficulty, qp.difficulty));
      if (qp.category) conds.push(eq(questionBank.category, qp.category));
      if (qp.q) conds.push(or(ilike(questionBank.questionText, `%${qp.q}%`), ilike(questionBank.topic, `%${qp.q}%`))!);
      const where = conds.length ? and(...conds) : undefined;

      const [{ total }] = await db().select({ total: count() }).from(questionBank).where(where);
      const rows = await db()
        .select()
        .from(questionBank)
        .where(where)
        .orderBy(desc(questionBank.id))
        .offset((qp.page - 1) * qp.page_size)
        .limit(qp.page_size);
      const topics = await db().selectDistinct({ topic: questionBank.topic }).from(questionBank).orderBy(asc(questionBank.topic));
      res.json({
        items: rows.map(qbDict),
        total: Number(total),
        page: qp.page,
        page_size: qp.page_size,
        topics: topics.map((t) => t.topic),
      });
    })
  );

  r.post(
    "/question-bank",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(QuestionCreateIn, req.body ?? {});
      if (!QB_DIFFICULTIES.includes(body.difficulty)) throw new HttpError(422, "difficulty must be easy, intermediate, or hard");
      if (!QB_CATEGORIES.includes(body.category)) throw new HttpError(422, "Invalid category");
      const [item] = await db()
        .insert(questionBank)
        .values({
          topic: body.topic.trim(),
          difficulty: body.difficulty,
          category: body.category,
          questionText: body.question_text.trim(),
          expectedPoints: cleanList(body.expected_points),
          tags: cleanList(body.tags),
          source: "custom",
          createdBy: user.id,
        })
        .returning();
      res.status(201).json(qbDict(item));
    })
  );

  return r;
}
