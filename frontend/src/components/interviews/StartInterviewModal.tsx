"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { interviewsApi, workspaceApi } from "@/lib/api/modules";
import type { InterviewModeSpec, JobDescription, ResumeClaim, ResumeDocument } from "@/lib/api/types";
import { useToast } from "@/components/providers/ToastProvider";
import { Button, Input, Modal, Select } from "@/components/ui/Primitives";

type ModeInfo = { id: string; label: string; purpose: string };

const PERSONAS = [
  { id: "structured_panel", label: "Structured panel (neutral, rubric-driven)" },
  { id: "friendly_mentor", label: "Friendly mentor (supportive, hints allowed)" },
  { id: "skeptical_senior", label: "Skeptical senior engineer (probing)" },
];

const LANGUAGES = ["English", "Hindi", "Hinglish (code-switching)", "Spanish", "French", "German"];

export function StartInterviewModal({
  open,
  onClose,
  initialRole = "",
  initialTopic = "",
  initialDifficulty = "intermediate",
  initialModes,
  initialClaimIds,
}: {
  open: boolean;
  onClose: () => void;
  initialRole?: string;
  initialTopic?: string;
  initialDifficulty?: string;
  initialModes?: InterviewModeSpec[];
  initialClaimIds?: number[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [targetRole, setTargetRole] = useState(initialRole || "Backend Developer");
  const [difficulty, setDifficulty] = useState(initialDifficulty || "intermediate");
  const [focusTopics, setFocusTopics] = useState(initialTopic);
  const [persona, setPersona] = useState("structured_panel");
  const [language, setLanguage] = useState("English");
  const [modes, setModes] = useState<InterviewModeSpec[]>(
    initialModes && initialModes.length ? initialModes : [{ mode: "technical", count: 3, duration_minutes: 15 }]
  );
  const [resumeId, setResumeId] = useState<string>("");
  const [jdId, setJdId] = useState<string>("");
  const [claimIds, setClaimIds] = useState<number[]>(initialClaimIds || []);
  const [resumes, setResumes] = useState<ResumeDocument[]>([]);
  const [jds, setJds] = useState<JobDescription[]>([]);
  const [claims, setClaims] = useState<ResumeClaim[]>([]);
  const [modeCatalog, setModeCatalog] = useState<ModeInfo[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialRole) setTargetRole(initialRole);
    if (initialTopic) setFocusTopics(initialTopic);
    if (initialDifficulty) setDifficulty(initialDifficulty);
    if (initialModes && initialModes.length) setModes(initialModes);
    if (initialClaimIds) setClaimIds(initialClaimIds);
    setError(null);

    Promise.all([
      workspaceApi.listResumes(),
      workspaceApi.listJDs(),
      workspaceApi.listClaims(),
      workspaceApi.getAssessmentQuestions(),
    ])
      .then(([rs, jdList, cl, meta]) => {
        setResumes(rs);
        setJds(jdList);
        setClaims(cl);
        setModeCatalog(meta.interview_modes);
        const active = rs.find((r) => r.is_active) || rs[0];
        if (active) setResumeId(String(active.id));
        if (jdList[0]) setJdId(String(jdList[0].id));
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load interview options"));
  }, [open, initialRole, initialTopic, initialDifficulty, initialModes, initialClaimIds]);

  const totalQuestions = useMemo(() => modes.reduce((a, m) => a + m.count, 0), [modes]);
  const totalMinutes = useMemo(() => modes.reduce((a, m) => a + m.duration_minutes, 0), [modes]);
  const resumeClaims = claims.filter((c) => !resumeId || c.resume_id === Number(resumeId));
  const usesClaims = modes.some((m) => m.mode === "resume_based" || m.mode === "project_deep_dive");

  const updateMode = (idx: number, patch: Partial<InterviewModeSpec>) =>
    setModes((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));

  const addMode = () => {
    const unused = modeCatalog.find((mc) => !modes.some((m) => m.mode === mc.id));
    setModes((prev) => [...prev, { mode: unused?.id || "hr", count: 1, duration_minutes: 5 }]);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (targetRole.trim().length < 2) {
      setError("Target role is required.");
      return;
    }
    if (modes.length === 0) {
      setError("Add at least one interview mode.");
      return;
    }
    if (totalQuestions > 15) {
      setError("A single session supports at most 15 questions.");
      return;
    }
    setSubmitting(true);
    try {
      const topics = focusTopics
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const session = await interviewsApi.create({
        title: title.trim() || undefined,
        target_role: targetRole.trim(),
        difficulty,
        question_count: totalQuestions,
        modes,
        interviewer_persona: persona,
        interview_language: language,
        planned_duration_minutes: Math.min(120, Math.max(5, totalMinutes)),
        resume_id: resumeId ? Number(resumeId) : null,
        job_description_id: jdId ? Number(jdId) : null,
        focus_topics: topics,
        selected_claim_ids: usesClaims ? claimIds : [],
      });
      toast("success", "Interview session ready", `${session.question_count} questions generated.`);
      onClose();
      router.push(`/interviews/${session.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start interview";
      setError(msg);
      toast("error", "Failed to start interview", msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Custom Interview Builder"
      description="Combine interview modes into one session. Questions are grounded in your resume, claims, JD and focus topics."
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleCreate} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="sim-role" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Target Role *
            </label>
            <Input
              id="sim-role"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="e.g. Backend Developer"
              required
            />
          </div>
          <div>
            <label htmlFor="sim-title" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Session Title (optional)
            </label>
            <Input id="sim-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Friday full mock" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="sim-diff" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Difficulty
            </label>
            <Select id="sim-diff" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
              <option value="easy">Easy</option>
              <option value="intermediate">Intermediate</option>
              <option value="hard">Hard</option>
            </Select>
          </div>
          <div>
            <label htmlFor="sim-persona" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Interviewer Persona
            </label>
            <Select id="sim-persona" value={persona} onChange={(e) => setPersona(e.target.value)}>
              {PERSONAS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="sim-lang" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Interview Language
            </label>
            <Select id="sim-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Mode builder */}
        <div className="rounded-xl border border-borderc">
          <div className="flex items-center justify-between border-b border-borderc px-4 py-2.5">
            <div>
              <p className="text-xs font-semibold text-content-primary">Interview Modes</p>
              <p className="text-[11px] text-content-muted">
                {totalQuestions} question(s) · ~{totalMinutes} min planned
              </p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={addMode} disabled={modes.length >= 8}>
              <Plus className="h-3.5 w-3.5" />
              Add mode
            </Button>
          </div>
          <div className="divide-y divide-borderc">
            {modes.map((m, idx) => {
              const info = modeCatalog.find((mc) => mc.id === m.mode);
              return (
                <div key={idx} className="grid grid-cols-12 items-center gap-2 px-4 py-2.5">
                  <div className="col-span-12 sm:col-span-6">
                    <Select
                      aria-label={`Mode ${idx + 1}`}
                      value={m.mode}
                      onChange={(e) => updateMode(idx, { mode: e.target.value })}
                      className="h-9 text-xs"
                    >
                      {(modeCatalog.length ? modeCatalog : [{ id: m.mode, label: m.mode, purpose: "" }]).map((mc) => (
                        <option key={mc.id} value={mc.id}>
                          {mc.label}
                        </option>
                      ))}
                    </Select>
                    {info && <p className="mt-1 text-[11px] text-content-muted">{info.purpose}</p>}
                  </div>
                  <div className="col-span-5 sm:col-span-2">
                    <Input
                      aria-label="Questions"
                      type="number"
                      min={1}
                      max={10}
                      value={m.count}
                      onChange={(e) => updateMode(idx, { count: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })}
                      className="h-9 text-xs"
                    />
                    <p className="mt-1 text-[10px] text-content-muted">questions</p>
                  </div>
                  <div className="col-span-5 sm:col-span-3">
                    <Input
                      aria-label="Minutes"
                      type="number"
                      min={1}
                      max={60}
                      value={m.duration_minutes}
                      onChange={(e) =>
                        updateMode(idx, { duration_minutes: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })
                      }
                      className="h-9 text-xs"
                    />
                    <p className="mt-1 text-[10px] text-content-muted">minutes</p>
                  </div>
                  <div className="col-span-2 flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => setModes((prev) => prev.filter((_, i) => i !== idx))}
                      disabled={modes.length === 1}
                      className="rounded-lg p-1.5 border border-borderc-control text-content-secondary hover:bg-danger-soft hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent disabled:hover:text-content-secondary"
                      aria-label="Remove mode"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="sim-resume" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Resume
            </label>
            <Select id="sim-resume" value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
              <option value="">None</option>
              {resumes.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.filename} {r.is_active ? "(Active)" : ""}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="sim-jd" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Job Description / Company
            </label>
            <Select id="sim-jd" value={jdId} onChange={(e) => setJdId(e.target.value)}>
              <option value="">None</option>
              {jds.map((j) => (
                <option key={j.id} value={String(j.id)}>
                  {j.title} {j.company ? `@ ${j.company}` : ""}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {usesClaims && (
          <div className="rounded-xl border border-borderc p-3">
            <p className="text-xs font-semibold text-content-primary">Resume claims to investigate</p>
            <p className="text-[11px] text-content-muted">
              Leave empty to use all claims from the selected resume. Questions only reference extracted resume content.
            </p>
            {resumeClaims.length === 0 ? (
              <p className="mt-2 text-xs text-content-muted">No claims extracted for this resume yet.</p>
            ) : (
              <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                {resumeClaims.map((c) => (
                  <label key={c.id} className="flex items-start gap-2 text-xs text-content-secondary">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={claimIds.includes(c.id)}
                      onChange={(e) =>
                        setClaimIds((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)))
                      }
                    />
                    <span>
                      <span className="font-medium text-content-primary">{c.title || c.claim_type}</span> — {c.claim_text}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="sim-topics" className="mb-1.5 block text-xs font-medium text-content-secondary">
            Focus Topics (comma-separated, optional)
          </label>
          <Input
            id="sim-topics"
            value={focusTopics}
            onChange={(e) => setFocusTopics(e.target.value)}
            placeholder="e.g. FastAPI, PostgreSQL, System Design"
          />
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting}>
            Generate &amp; Start
          </Button>
        </div>
      </form>
    </Modal>
  );
}
