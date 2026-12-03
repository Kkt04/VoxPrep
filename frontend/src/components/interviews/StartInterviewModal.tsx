"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { interviewsApi, workspaceApi } from "@/lib/api/modules";
import type { JobDescription, ResumeDocument } from "@/lib/api/types";
import { useToast } from "@/components/providers/ToastProvider";
import { Button, Input, Modal, Select } from "@/components/ui/Primitives";

export function StartInterviewModal({
  open,
  onClose,
  initialRole = "",
  initialTopic = "",
  initialDifficulty = "intermediate",
}: {
  open: boolean;
  onClose: () => void;
  initialRole?: string;
  initialTopic?: string;
  initialDifficulty?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [targetRole, setTargetRole] = useState(initialRole || "Backend Engineer");
  const [difficulty, setDifficulty] = useState(initialDifficulty || "intermediate");
  const [questionCount, setQuestionCount] = useState(4);
  const [focusTopics, setFocusTopics] = useState(initialTopic);
  const [resumeId, setResumeId] = useState<string>("");
  const [jdId, setJdId] = useState<string>("");
  const [resumes, setResumes] = useState<ResumeDocument[]>([]);
  const [jds, setJds] = useState<JobDescription[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialRole) setTargetRole(initialRole);
    if (initialTopic) setFocusTopics(initialTopic);
    if (initialDifficulty) setDifficulty(initialDifficulty);

    Promise.all([workspaceApi.listResumes(), workspaceApi.listJDs()])
      .then(([rs, jdList]) => {
        setResumes(rs);
        setJds(jdList);
        const active = rs.find((r) => r.is_active) || rs[0];
        if (active) setResumeId(String(active.id));
        if (jdList[0]) setJdId(String(jdList[0].id));
      })
      .catch(() => {});
  }, [open, initialRole, initialTopic, initialDifficulty]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (targetRole.trim().length < 2) {
      setError("Target role is required.");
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
        question_count: questionCount,
        resume_id: resumeId ? Number(resumeId) : null,
        job_description_id: jdId ? Number(jdId) : null,
        focus_topics: topics,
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
      title="Start Mock Interview"
      description="Generate grounded questions from your active resume, analyzed job description, or focus topics."
    >
      <form onSubmit={handleCreate} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-content-secondary">Target Role *</label>
          <Input
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            placeholder="e.g. Senior Backend & Speech ML Engineer"
            required
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-content-secondary">Session Title (optional)</label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. System Design & FastAPI Drill"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-content-secondary">Difficulty</label>
            <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
              <option value="easy">Easy</option>
              <option value="intermediate">Intermediate</option>
              <option value="hard">Hard</option>
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-content-secondary">Questions</label>
            <Select value={String(questionCount)} onChange={(e) => setQuestionCount(Number(e.target.value))}>
              <option value="2">2 questions</option>
              <option value="3">3 questions</option>
              <option value="4">4 questions</option>
              <option value="5">5 questions</option>
              <option value="8">8 questions</option>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-content-secondary">Attach Resume</label>
            <Select value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
              <option value="">None</option>
              {resumes.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.filename} {r.is_active ? "(Active)" : ""}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-content-secondary">Target Job Description</label>
            <Select value={jdId} onChange={(e) => setJdId(e.target.value)}>
              <option value="">None</option>
              {jds.map((j) => (
                <option key={j.id} value={String(j.id)}>
                  {j.title} {j.company ? `@ ${j.company}` : ""}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-content-secondary">
            Focus Topics (comma-separated, optional)
          </label>
          <Input
            value={focusTopics}
            onChange={(e) => setFocusTopics(e.target.value)}
            placeholder="e.g. FastAPI, PostgreSQL, ASR, System Design"
          />
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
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
