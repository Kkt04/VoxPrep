"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardCheck, RotateCcw, Save, Send } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, ErrorState, Input, Select, Skeleton, Textarea } from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { ReadinessProfile } from "@/lib/api/types";
import { cn, formatDateTime } from "@/lib/utils";

type Meta = Awaited<ReturnType<typeof workspaceApi.getAssessmentQuestions>>;

interface Responses {
  target_role: string;
  experience_level: string;
  education: string;
  preferred_interview_language: string;
  target_companies: string[];
  goals: string;
  skills: string[];
  preferred_technologies: string[];
  confidence_ratings: Record<string, number>;
  confidence_areas: string[];
  struggle_areas: string[];
  quiz_answers: Record<string, string>;
}

const EMPTY: Responses = {
  target_role: "",
  experience_level: "intermediate",
  education: "",
  preferred_interview_language: "English",
  target_companies: [],
  goals: "",
  skills: [],
  preferred_technologies: [],
  confidence_ratings: {},
  confidence_areas: [],
  struggle_areas: [],
  quiz_answers: {},
};

const AREAS = [
  "Data Structures & Algorithms",
  "System Design",
  "Databases & SQL",
  "APIs & Backend",
  "Frontend & React",
  "Machine Learning",
  "Project Explanations",
  "Behavioral / STAR answers",
  "Speaking clearly under pressure",
  "Time management in interviews",
];

const RATING_LABELS = ["", "Unfamiliar", "Basic", "Working", "Strong", "Expert"];

const splitList = (v: string) =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export default function AssessmentPage() {
  const { toast } = useToast();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [responses, setResponses] = useState<Responses>(EMPTY);
  const [step, setStep] = useState(0);
  const [quizIdx, setQuizIdx] = useState(0);
  const [profile, setProfile] = useState<ReadinessProfile | null>(null);
  const [completedAt, setCompletedAt] = useState<string | null>(null);
  const [view, setView] = useState<"wizard" | "results">("wizard");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [skillsText, setSkillsText] = useState("");
  const [techText, setTechText] = useState("");
  const [companiesText, setCompaniesText] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [m, state] = await Promise.all([workspaceApi.getAssessmentQuestions(), workspaceApi.getAssessment()]);
      setMeta(m);
      setProfile(state.readiness_profile);
      const a = state.assessment;
      if (a) {
        const merged = { ...EMPTY, ...(a.responses as Partial<Responses>) };
        setResponses(merged);
        setSkillsText((merged.skills || []).join(", "));
        setTechText((merged.preferred_technologies || []).join(", "));
        setCompaniesText((merged.target_companies || []).join(", "));
        if (a.status === "completed") {
          setCompletedAt((a as { completed_at?: string | null }).completed_at ?? null);
          setView("results");
        } else {
          setStep(Math.min(4, Math.max(0, a.current_step)));
        }
      } else if (state.readiness_profile) {
        setView("results");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load assessment");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const topics = useMemo(() => {
    const quizTopics = (meta?.technical_questions || []).map((q) => q.topic);
    return Array.from(new Set([...quizTopics, ...responses.skills])).slice(0, 12);
  }, [meta, responses.skills]);

  const set = <K extends keyof Responses>(k: K, v: Responses[K]) => setResponses((r) => ({ ...r, [k]: v }));

  const collect = (): Responses => ({
    ...responses,
    skills: splitList(skillsText),
    preferred_technologies: splitList(techText),
    target_companies: splitList(companiesText),
  });

  const persist = async (nextStep: number, silent = true) => {
    const payload = collect();
    setResponses(payload);
    setSaving(true);
    try {
      await workspaceApi.saveAssessmentProgress({ current_step: nextStep, responses: payload as unknown as Record<string, unknown> });
      if (!silent) toast("success", "Progress saved", "You can resume this assessment later.");
    } catch (err) {
      toast("error", "Could not save progress", err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const questions = meta?.technical_questions || [];
  const stepValid = (s: number): string | null => {
    const r = collect();
    if (s === 0 && !r.target_role) return "Choose a target role.";
    if (s === 1 && r.skills.length === 0) return "Add at least one technical skill.";
    if (s === 3 && Object.keys(r.quiz_answers).length < questions.length)
      return `Answer all ${questions.length} diagnostic questions (unsure is fine — pick your best guess).`;
    return null;
  };

  const goNext = async () => {
    const msg = stepValid(step);
    if (msg) {
      toast("error", "Incomplete step", msg);
      return;
    }
    const next = Math.min(4, step + 1);
    await persist(next);
    setStep(next);
  };

  const goPrev = () => setStep((s) => Math.max(0, s - 1));

  const submit = async () => {
    if (submitting) return;
    for (const s of [0, 1, 3]) {
      const msg = stepValid(s);
      if (msg) {
        setStep(s);
        toast("error", "Assessment incomplete", msg);
        return;
      }
    }
    setSubmitting(true);
    try {
      const res = await workspaceApi.submitAssessment({ current_step: 5, responses: collect() as unknown as Record<string, unknown> });
      setProfile(res.readiness_profile);
      setCompletedAt(new Date().toISOString());
      setView("results");
      toast("success", "Readiness profile generated", "Your preparation plan can now use these results.");
    } catch (err) {
      toast("error", "Submission failed", err instanceof Error ? err.message : "Could not submit assessment");
    } finally {
      setSubmitting(false);
    }
  };

  const retake = async () => {
    setResponses((r) => ({ ...r, quiz_answers: {} }));
    setQuizIdx(0);
    setStep(0);
    setView("wizard");
  };

  const STEPS = ["Background", "Skills & confidence", "Strengths & struggles", "Technical diagnostic", "Review"];

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : view === "results" && profile ? (
        <ResultsView profile={profile} completedAt={completedAt} onRetake={retake} />
      ) : (
        <div className="mx-auto max-w-3xl space-y-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content-primary">Interview Readiness Assessment</h1>
            <p className="mt-1 text-xs text-content-muted">
              About 5 minutes. Self-ratings describe how you feel; the technical diagnostic is scored objectively. Both are
              kept separate in your profile.
            </p>
          </div>

          {/* Progress indicator */}
          <div aria-label="Assessment progress">
            <div className="flex items-center justify-between text-[11px] text-content-muted">
              <span>
                Step {step + 1} of {STEPS.length} · {STEPS[step]}
              </span>
              <span>{Math.round(((step + 1) / STEPS.length) * 100)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
              <div className="h-full rounded-full bg-[#286FEC] transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
            </div>
            <ol className="mt-3 hidden grid-cols-5 gap-2 sm:grid">
              {STEPS.map((label, i) => (
                <li key={label}>
                  <button
                    type="button"
                    onClick={() => i < step && setStep(i)}
                    disabled={i >= step}
                    className={cn(
                      "w-full truncate rounded-lg border px-2 py-1.5 text-left text-[11px]",
                      i === step
                        ? "border-[#286FEC] text-content-primary"
                        : i < step
                        ? "border-borderc text-content-secondary hover:border-borderc-strong"
                        : "border-borderc text-content-muted opacity-60"
                    )}
                  >
                    {i < step && <CheckCircle2 className="mr-1 inline h-3 w-3 text-emerald-500" />}
                    {label}
                  </button>
                </li>
              ))}
            </ol>
          </div>

          <Card className="p-5 sm:p-6">
            {step === 0 && meta && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Target job role *" htmlFor="a-role">
                    <Select id="a-role" value={responses.target_role} onChange={(e) => set("target_role", e.target.value)}>
                      <option value="">Select a role…</option>
                      {meta.target_roles.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Current experience level" htmlFor="a-exp">
                    <Select id="a-exp" value={responses.experience_level} onChange={(e) => set("experience_level", e.target.value)}>
                      <option value="entry">Entry / student / intern</option>
                      <option value="intermediate">Intermediate (1–4 yrs)</option>
                      <option value="senior">Senior (5+ yrs)</option>
                      <option value="staff">Staff / principal</option>
                    </Select>
                  </Field>
                  <Field label="Educational background" htmlFor="a-edu">
                    <Input id="a-edu" value={responses.education} onChange={(e) => set("education", e.target.value)} placeholder="e.g. B.Tech CSE, 3rd year" />
                  </Field>
                  <Field label="Preferred interview language" htmlFor="a-lang">
                    <Select
                      id="a-lang"
                      value={responses.preferred_interview_language}
                      onChange={(e) => set("preferred_interview_language", e.target.value)}
                    >
                      {["English", "Hindi", "Hinglish (code-switching)", "Spanish", "French", "German"].map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Target companies (optional, comma-separated)" htmlFor="a-co">
                  <Input id="a-co" value={companiesText} onChange={(e) => setCompaniesText(e.target.value)} placeholder="e.g. Atlassian, Razorpay" />
                </Field>
                <Field label="Interview preparation goals" htmlFor="a-goals">
                  <Textarea
                    id="a-goals"
                    rows={3}
                    value={responses.goals}
                    onChange={(e) => set("goals", e.target.value)}
                    placeholder="e.g. Land a backend internship; get comfortable explaining my projects"
                  />
                </Field>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Technical skills * (comma-separated)" htmlFor="a-skills">
                    <Input id="a-skills" value={skillsText} onChange={(e) => setSkillsText(e.target.value)} onBlur={() => set("skills", splitList(skillsText))} placeholder="Python, FastAPI, PostgreSQL, React" />
                  </Field>
                  <Field label="Preferred technologies & languages" htmlFor="a-tech">
                    <Input id="a-tech" value={techText} onChange={(e) => setTechText(e.target.value)} placeholder="TypeScript, Go, Docker" />
                  </Field>
                </div>
                <div>
                  <p className="text-xs font-semibold text-content-primary">Self-rated confidence</p>
                  <p className="text-[11px] text-content-muted">
                    Rate honestly. This is compared against the diagnostic to flag calibration gaps, not used as proof of skill.
                  </p>
                  <div className="mt-3 divide-y divide-borderc rounded-xl border border-borderc">
                    {topics.map((t) => {
                      const val = responses.confidence_ratings[t] || 0;
                      return (
                        <div key={t} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                          <span className="text-xs text-content-primary">{t}</span>
                          <div role="radiogroup" aria-label={`Confidence in ${t}`} className="flex gap-1">
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                role="radio"
                                aria-checked={val === n}
                                title={RATING_LABELS[n]}
                                onClick={() => set("confidence_ratings", { ...responses.confidence_ratings, [t]: n })}
                                className={cn(
                                  "h-7 w-7 rounded-lg border text-[11px] font-medium transition-colors",
                                  val === n
                                    ? "border-[#286FEC] bg-[#286FEC] text-white"
                                    : "border-borderc text-content-secondary hover:border-borderc-strong"
                                )}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-[10px] text-content-muted">1 = unfamiliar · 3 = can work with it · 5 = could teach it</p>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <ChipPicker
                  label="Areas you feel confident in"
                  options={AREAS}
                  value={responses.confidence_areas}
                  onChange={(v) => set("confidence_areas", v)}
                  tone="success"
                />
                <ChipPicker
                  label="Areas where you struggle"
                  options={[...AREAS, ...topics.filter((t) => !AREAS.includes(t))]}
                  value={responses.struggle_areas}
                  onChange={(v) => set("struggle_areas", v)}
                  tone="warning"
                />
              </div>
            )}

            {step === 3 && questions.length > 0 && (
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-content-muted">
                    Question {quizIdx + 1} of {questions.length} · {Object.keys(responses.quiz_answers).length} answered
                  </p>
                  <div className="flex gap-1.5">
                    <Badge tone="accent">{questions[quizIdx].topic}</Badge>
                    <Badge>{questions[quizIdx].difficulty}</Badge>
                  </div>
                </div>
                <h2 className="mt-3 text-sm font-semibold leading-relaxed text-content-primary">{questions[quizIdx].question}</h2>
                <div role="radiogroup" className="mt-4 space-y-2">
                  {questions[quizIdx].options.map((o) => {
                    const selected = responses.quiz_answers[questions[quizIdx].id] === o.id;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => set("quiz_answers", { ...responses.quiz_answers, [questions[quizIdx].id]: o.id })}
                        className={cn(
                          "flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-xs transition-colors",
                          selected ? "border-[#286FEC] bg-[#286FEC]/10 text-content-primary" : "border-borderc text-content-secondary hover:border-borderc-strong"
                        )}
                      >
                        <span className="mt-px font-mono font-semibold uppercase">{o.id}</span>
                        <span>{o.text}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex items-center justify-between">
                  <Button type="button" variant="ghost" size="sm" disabled={quizIdx === 0} onClick={() => setQuizIdx((i) => i - 1)}>
                    <ArrowLeft className="h-3.5 w-3.5" /> Previous question
                  </Button>
                  <div className="flex gap-1">
                    {questions.map((q, i) => (
                      <button
                        key={q.id}
                        type="button"
                        aria-label={`Go to question ${i + 1}`}
                        onClick={() => setQuizIdx(i)}
                        className={cn(
                          "h-2 w-2 rounded-full",
                          i === quizIdx ? "bg-[#286FEC]" : responses.quiz_answers[q.id] ? "bg-emerald-500" : "bg-borderc-strong"
                        )}
                      />
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={quizIdx === questions.length - 1}
                    onClick={() => setQuizIdx((i) => i + 1)}
                  >
                    Next question <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4 text-xs">
                <ReviewRow label="Target role" value={responses.target_role} onEdit={() => setStep(0)} />
                <ReviewRow label="Experience" value={responses.experience_level} onEdit={() => setStep(0)} />
                <ReviewRow label="Education" value={responses.education || "—"} onEdit={() => setStep(0)} />
                <ReviewRow label="Language" value={responses.preferred_interview_language} onEdit={() => setStep(0)} />
                <ReviewRow label="Target companies" value={splitList(companiesText).join(", ") || "—"} onEdit={() => setStep(0)} />
                <ReviewRow label="Goals" value={responses.goals || "—"} onEdit={() => setStep(0)} />
                <ReviewRow label="Skills" value={splitList(skillsText).join(", ")} onEdit={() => setStep(1)} />
                <ReviewRow
                  label="Confidence ratings"
                  value={Object.entries(responses.confidence_ratings).map(([k, v]) => `${k}: ${v}/5`).join(" · ") || "Not rated"}
                  onEdit={() => setStep(1)}
                />
                <ReviewRow label="Confident in" value={responses.confidence_areas.join(", ") || "—"} onEdit={() => setStep(2)} />
                <ReviewRow label="Struggles with" value={responses.struggle_areas.join(", ") || "—"} onEdit={() => setStep(2)} />
                <ReviewRow
                  label="Diagnostic"
                  value={`${Object.keys(responses.quiz_answers).length}/${questions.length} answered (scored after submission)`}
                  onEdit={() => setStep(3)}
                />
              </div>
            )}
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" onClick={goPrev} disabled={step === 0}>
              <ArrowLeft className="h-4 w-4" /> Previous
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => persist(step, false)} loading={saving}>
                <Save className="h-4 w-4" /> Save progress
              </Button>
              {step < 4 ? (
                <Button onClick={goNext} loading={saving}>
                  Next <ArrowRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button onClick={submit} loading={submitting}>
                  <Send className="h-4 w-4" /> Submit assessment
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-content-secondary">
        {label}
      </label>
      {children}
    </div>
  );
}

function ChipPicker({
  label,
  options,
  value,
  onChange,
  tone,
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
  tone: "success" | "warning";
}) {
  return (
    <fieldset>
      <legend className="text-xs font-semibold text-content-primary">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o);
          return (
            <button
              key={o}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
              className={cn(
                "rounded-full border px-3 py-1 text-[11px] transition-colors",
                on
                  ? tone === "success"
                    ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : "border-borderc text-content-secondary hover:border-borderc-strong"
              )}
            >
              {o}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function ReviewRow({ label, value, onEdit }: { label: string; value: string; onEdit: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-borderc pb-2.5 last:border-0">
      <div className="min-w-0">
        <p className="text-[11px] text-content-muted">{label}</p>
        <p className="mt-0.5 text-content-primary">{value}</p>
      </div>
      <button type="button" onClick={onEdit} className="shrink-0 text-[11px] font-medium text-[#286FEC] hover:underline">
        Edit
      </button>
    </div>
  );
}

function ResultsView({
  profile,
  completedAt,
  onRetake,
}: {
  profile: ReadinessProfile;
  completedAt: string | null;
  onRetake: () => void;
}) {
  const calibration = Object.entries(profile.confidence_map).filter(
    ([topic, conf]) => conf >= 4 && profile.knowledge_gaps.includes(topic)
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-content-primary">Interview Readiness Profile</h1>
          <p className="mt-1 text-xs text-content-muted">
            Generated {formatDateTime(completedAt || profile.updated_at)} from your assessment. Interview evaluations will
            refine this over time.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onRetake}>
            <RotateCcw className="h-4 w-4" /> Retake
          </Button>
          <Link href="/workspace/plan">
            <Button>
              <ClipboardCheck className="h-4 w-4" /> Build preparation plan
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-content-muted">Objective diagnostic</p>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-content-primary">
            {profile.objective_quiz_score}
            <span className="text-base text-content-muted">%</span>
          </p>
          <p className="mt-1 text-[11px] text-content-muted">
            Scored multiple-choice questions only. A short quiz — treat it as a starting signal, not a verdict.
          </p>
          <div className="mt-4 space-y-2 border-t border-borderc pt-3 text-xs">
            <div className="flex justify-between">
              <span className="text-content-muted">Recommended difficulty</span>
              <Badge tone="accent">{profile.recommended_difficulty}</Badge>
            </div>
            <div>
              <span className="text-content-muted">Suggested interview modes</span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {profile.suggested_modes.map((m) => (
                  <Badge key={m}>{m.replace(/_/g, " ")}</Badge>
                ))}
              </div>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Technical skill profile" description="Diagnostic results (objective) next to your self-ratings (self-reported)" />
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
            <ListBlock title="Strongest areas (diagnostic)" items={profile.strongest_areas} tone="success" empty="No topic answered fully correctly yet." />
            <ListBlock title="Knowledge gaps" items={profile.knowledge_gaps} tone="warning" empty="No gaps detected by the diagnostic." />
            <div className="sm:col-span-2">
              <p className="text-xs font-semibold text-content-primary">Self-reported confidence</p>
              <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {Object.entries(profile.confidence_map).length === 0 && <p className="text-xs text-content-muted">Not provided.</p>}
                {Object.entries(profile.confidence_map).map(([t, v]) => (
                  <div key={t} className="flex items-center gap-2 text-xs">
                    <span className="w-28 shrink-0 truncate text-content-secondary">{t}</span>
                    <div className="h-1.5 flex-1 rounded-full bg-surface-elevated">
                      <div className="h-full rounded-full bg-content-muted/60" style={{ width: `${(v / 5) * 100}%` }} />
                    </div>
                    <span className="w-8 text-right font-mono text-[11px] text-content-muted">{v}/5</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>
      </div>

      {calibration.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-content-secondary">
          <span className="font-semibold text-content-primary">Calibration check: </span>
          you rated yourself 4+ in {calibration.map(([t]) => t).join(", ")} but missed the diagnostic question for{" "}
          {calibration.length > 1 ? "those topics" : "that topic"}. Worth revisiting before interviews.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="p-5">
          <ListBlock title="Areas requiring improvement" items={profile.improvement_areas} tone="warning" empty="—" />
        </Card>
        <Card className="p-5">
          <ListBlock title="Recommended preparation topics" items={profile.recommended_topics} tone="accent" empty="—" />
        </Card>
        <Card className="p-5">
          <ListBlock
            title="Communication notes"
            items={profile.communication_strengths}
            tone="neutral"
            empty="—"
          />
          <p className="mt-3 text-[11px] text-content-muted">
            Speaking ability can&apos;t be judged from a questionnaire. Delivery metrics appear after your first voice interview.
          </p>
        </Card>
      </div>
    </div>
  );
}

function ListBlock({
  title,
  items,
  tone,
  empty,
}: {
  title: string;
  items: string[];
  tone: "success" | "warning" | "accent" | "neutral";
  empty: string;
}) {
  return (
    <div>
      <p className="text-xs font-semibold text-content-primary">{title}</p>
      {items.length === 0 ? (
        <p className="mt-2 text-xs text-content-muted">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {items.map((it, i) => (
            <li key={i} className="flex items-start gap-2 text-xs text-content-secondary">
              <span
                className={cn(
                  "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                  tone === "success" && "bg-emerald-500",
                  tone === "warning" && "bg-amber-500",
                  tone === "accent" && "bg-[#286FEC]",
                  tone === "neutral" && "bg-content-muted"
                )}
              />
              {it}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
