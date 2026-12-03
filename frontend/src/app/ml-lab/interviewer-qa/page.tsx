"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, CheckCircle2, FilePlus2, Play, XCircle } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui/Primitives";
import { mlLabApi } from "@/lib/api/modules";
import { cn, formatDateTime } from "@/lib/utils";

type Prompt = Awaited<ReturnType<typeof mlLabApi.listPrompts>>[number];
type QAData = Awaited<ReturnType<typeof mlLabApi.listQATests>>;
type Run = QAData["runs"][number];

const CHECK_LABELS: Record<string, string> = {
  valid_schema: "Valid structured output",
  no_duplicates: "No duplicate questions",
  resume_relevant: "Relevant to resume",
  jd_relevant: "Relevant to job description",
  mode_followed: "Follows requested modes",
  difficulty_appropriate: "Requested difficulty",
  no_invented_skills: "No invented candidate skills",
  evidence_supported: "Feedback quotes exist in transcript",
  no_false_missing_concepts: "No false 'missing concept' claims",
  context_retained: "Follow-up keeps context",
  consistent_evaluation: "Consistent on repeat run (±5)",
};

const DEFAULT_INPUT = {
  target_role: "Backend & Speech ML Engineer",
  resume_text: "Built FastAPI services with PostgreSQL indexing and Whisper ASR pipelines.",
  jd_text: "Seeking Backend Engineer experienced in FastAPI, PostgreSQL, Docker, and System Design.",
  sample_answer:
    "A PostgreSQL B-tree index speeds up SELECT lookups, while adding storage overhead and slower INSERT and UPDATE writes.",
};

export default function InterviewerQAPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [qa, setQa] = useState<QAData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [promptId, setPromptId] = useState("");
  const [input, setInput] = useState(DEFAULT_INPUT);
  const [showInput, setShowInput] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<Run | null>(null);
  const isAdmin = user?.role === "admin";

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, q] = await Promise.all([mlLabApi.listPrompts(), mlLabApi.listQATests()]);
      setPrompts(p);
      setQa(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load interviewer QA data");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await mlLabApi.runQATest({ ...input, prompt_version_id: promptId ? Number(promptId) : null });
      toast(res.passed ? "success" : "info", res.passed ? "All checks passed" : "Some checks failed", `Latency ${Math.round(res.latency_ms)} ms`);
      await load();
    } catch (err) {
      toast("error", "QA run failed", err instanceof Error ? err.message : "Run failed");
    } finally {
      setRunning(false);
    }
  };

  const activate = async (p: Prompt) => {
    try {
      await mlLabApi.activatePrompt(p.id);
      toast("success", `${p.name}@${p.version} is now active`);
      await load();
    } catch (err) {
      toast("error", "Activation failed", err instanceof Error ? err.message : "Failed");
    }
  };

  // Per-prompt-version comparison computed from real runs.
  const byPrompt = useMemo(() => {
    if (!qa) return [];
    const groups = new Map<string, Run[]>();
    qa.runs.forEach((r) => {
      const k = r.prompt_version_id == null ? "active" : String(r.prompt_version_id);
      groups.set(k, [...(groups.get(k) || []), r]);
    });
    return Array.from(groups.entries()).map(([k, runs]) => {
      const p = prompts.find((x) => String(x.id) === k);
      const checkKeys = Object.keys(CHECK_LABELS);
      const checkPass: Record<string, number | null> = {};
      checkKeys.forEach((ck) => {
        const applicable = runs.filter((r) => ck in r.checks);
        checkPass[ck] = applicable.length ? Math.round((applicable.filter((r) => r.checks[ck]).length / applicable.length) * 100) : null;
      });
      return {
        key: k,
        label: p ? `${p.name}@${p.version}` : "Active prompts (default)",
        n: runs.length,
        passRate: Math.round((runs.filter((r) => r.passed).length / runs.length) * 100),
        latency: Math.round(runs.reduce((a, r) => a + r.latency_ms, 0) / runs.length),
        checkPass,
      };
    });
  }, [qa, prompts]);

  const rel = qa?.reliability;
  const pct = (v: number | null | undefined) => (v == null ? "—" : `${v}%`);

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-80" />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-content-primary">AI Interviewer QA</h1>
              <p className="mt-1 max-w-2xl text-xs text-content-muted">
                Runs the real question-generation and answer-evaluation pipelines on a fixed test input, then checks the output.
                Metrics below aggregate the last 50 executions; nothing is shown until a test has been run.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={promptId} onChange={(e) => setPromptId(e.target.value)} className="h-9 w-64 text-xs" aria-label="Prompt version under test">
                <option value="">Active prompts (default)</option>
                {prompts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}@{p.version}
                    {p.is_active ? " (active)" : ""}
                  </option>
                ))}
              </Select>
              <Button variant="secondary" onClick={() => setShowInput((v) => !v)}>
                Test input
              </Button>
              <Button onClick={run} loading={running}>
                <Play className="h-4 w-4" /> Run QA suite
              </Button>
            </div>
          </div>

          {showInput && (
            <Card className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2">
              {(Object.keys(DEFAULT_INPUT) as Array<keyof typeof DEFAULT_INPUT>).map((k) => (
                <div key={k}>
                  <label htmlFor={`qa-${k}`} className="mb-1 block text-[11px] font-medium text-content-muted">
                    {k.replace(/_/g, " ")}
                  </label>
                  <Textarea id={`qa-${k}`} rows={2} value={input[k]} onChange={(e) => setInput((s) => ({ ...s, [k]: e.target.value }))} className="text-xs" />
                </div>
              ))}
            </Card>
          )}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            <Kpi label="Runs" value={String(rel?.total_runs ?? 0)} />
            <Kpi label="Pass rate" value={pct(rel?.pass_rate)} />
            <Kpi label="Duplicate questions" value={pct(rel?.duplicate_question_rate)} bad />
            <Kpi label="Invalid responses" value={pct(rel?.invalid_response_rate)} bad />
            <Kpi label="Unsupported feedback" value={pct(rel?.unsupported_feedback_rate)} bad />
            <Kpi label="Context failures" value={pct(rel?.context_retention_failure_rate)} bad />
            <Kpi label="Eval consistency" value={pct(rel?.evaluation_consistency_rate)} />
            <Kpi label="Avg latency" value={rel?.avg_latency_ms != null ? `${Math.round(rel.avg_latency_ms)} ms` : "—"} />
          </div>

          <Card>
            <CardHeader title="Prompt version comparison" description="Check pass rates per prompt version, from executed runs only" />
            {byPrompt.length === 0 ? (
              <EmptyState className="m-5" icon={<Bot className="h-5 w-5" />} title="No QA runs yet" description="Run the QA suite to populate reliability metrics." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-borderc text-left text-[11px] text-content-muted">
                      <th className="px-5 py-2.5 font-medium">Prompt</th>
                      <th className="px-3 py-2.5 text-right font-medium">Runs</th>
                      <th className="px-3 py-2.5 text-right font-medium">Pass</th>
                      <th className="px-3 py-2.5 text-right font-medium">Latency</th>
                      {Object.keys(CHECK_LABELS).map((ck) => (
                        <th key={ck} className="whitespace-nowrap px-2 py-2.5 text-right font-medium" title={CHECK_LABELS[ck]}>
                          {CHECK_LABELS[ck].split(" ").slice(0, 2).join(" ")}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc">
                    {byPrompt.map((g) => (
                      <tr key={g.key}>
                        <td className="whitespace-nowrap px-5 py-2.5 font-medium text-content-primary">{g.label}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{g.n}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{g.passRate}%</td>
                        <td className="px-3 py-2.5 text-right font-mono">{g.latency} ms</td>
                        {Object.keys(CHECK_LABELS).map((ck) => (
                          <td
                            key={ck}
                            className={cn(
                              "px-2 py-2.5 text-right font-mono",
                              g.checkPass[ck] == null ? "text-content-muted" : g.checkPass[ck]! >= 100 ? "text-success-ink" : g.checkPass[ck]! >= 50 ? "text-warning-ink" : "text-danger"
                            )}
                          >
                            {g.checkPass[ck] == null ? "—" : `${g.checkPass[ck]}%`}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
            <Card className="xl:col-span-3">
              <CardHeader title="Execution history" description="Click a run to see generated output and diagnostics" />
              {qa && qa.runs.length > 0 ? (
                <ul className="divide-y divide-borderc">
                  {qa.runs.map((r) => {
                    const failed = Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k);
                    return (
                      <li key={r.id}>
                        <button type="button" onClick={() => setDetail(r)} className="flex w-full items-start justify-between gap-3 px-5 py-3 text-left hover:bg-surface-elevated/60">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              {r.passed ? <CheckCircle2 className="h-4 w-4 text-success-ink" /> : <XCircle className="h-4 w-4 text-danger" />}
                              <span className="text-xs font-medium text-content-primary">#{r.id} {r.test_name}</span>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-content-muted">
                              {failed.length ? `Failed: ${failed.map((f) => CHECK_LABELS[f] || f).join(", ")}` : "All checks passed"}
                            </p>
                          </div>
                          <div className="shrink-0 text-right text-[11px] text-content-muted">
                            <p className="font-mono">{Math.round(r.latency_ms)} ms</p>
                            <p>{formatDateTime(r.created_at)}</p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="p-5 text-xs text-content-muted">No runs yet.</p>
              )}
            </Card>

            <Card className="xl:col-span-2">
              <CardHeader
                title="Prompt versions"
                description="Versioned system prompts used by the interview engine"
                action={
                  isAdmin && (
                    <Button size="sm" variant="secondary" onClick={() => setCreateOpen(true)}>
                      <FilePlus2 className="h-3.5 w-3.5" /> New version
                    </Button>
                  )
                }
              />
              <ul className="divide-y divide-borderc">
                {prompts.map((p) => (
                  <li key={p.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-content-primary">
                          {p.name}@{p.version}
                        </p>
                        <p className="text-[11px] text-content-muted">
                          {p.model_identifier} · {formatDateTime(p.created_at)}
                        </p>
                      </div>
                      {p.is_active ? (
                        <Badge tone="success">active</Badge>
                      ) : isAdmin ? (
                        <Button size="sm" variant="ghost" onClick={() => activate(p)}>
                          Activate
                        </Button>
                      ) : (
                        <Badge>inactive</Badge>
                      )}
                    </div>
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[11px] text-primary-ink">View prompt</summary>
                      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-inset p-2 text-[10px] text-content-secondary">{p.system_prompt}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {createOpen && <CreatePromptModal onClose={() => setCreateOpen(false)} onCreated={load} />}
      {detail && (
        <Modal open onClose={() => setDetail(null)} title={`QA run #${detail.id}`} description={detail.failure_reason || "All checks passed"} maxWidth="max-w-3xl">
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {Object.entries(detail.checks).map(([k, v]) => (
                <div key={k} className="flex items-center gap-2">
                  {v ? <CheckCircle2 className="h-3.5 w-3.5 text-success-ink" /> : <XCircle className="h-3.5 w-3.5 text-danger" />}
                  <span className="text-content-secondary">{CHECK_LABELS[k] || k}</span>
                </div>
              ))}
            </div>
            <pre className="max-h-96 overflow-auto rounded-lg bg-surface-inset p-3 text-[11px] text-content-secondary">
              {JSON.stringify(detail.generated_output, null, 2)}
            </pre>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}

function Kpi({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <Card className="p-3.5">
      <p className="text-[11px] text-content-muted">{label}</p>
      <p className={cn("mt-1 font-mono text-lg font-semibold tabular-nums", bad && value !== "—" && value !== "0%" ? "text-warning-ink" : "text-content-primary")}>
        {value}
      </p>
    </Card>
  );
}

function CreatePromptModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState("answer_evaluation");
  const [version, setVersion] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [activate, setActivate] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!version.trim() || systemPrompt.trim().length < 20) {
      toast("error", "Version and a prompt of at least 20 characters are required");
      return;
    }
    setSaving(true);
    try {
      await mlLabApi.createPrompt({ name, version: version.trim(), system_prompt: systemPrompt.trim(), is_active: activate });
      toast("success", "Prompt version created");
      onCreated();
      onClose();
    } catch (err) {
      toast("error", "Create failed", err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="New prompt version" description="Create inactive to A/B test it with the QA suite before activating." maxWidth="max-w-2xl">
      <form onSubmit={save} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pv-name" className="mb-1 block text-xs font-medium text-content-secondary">
              Prompt family
            </label>
            <Select id="pv-name" value={name} onChange={(e) => setName(e.target.value)}>
              <option value="question_generation">question_generation</option>
              <option value="answer_evaluation">answer_evaluation</option>
              <option value="report_synthesis">report_synthesis</option>
            </Select>
          </div>
          <div>
            <label htmlFor="pv-ver" className="mb-1 block text-xs font-medium text-content-secondary">
              Version label
            </label>
            <Input id="pv-ver" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="e.g. v2.1-stricter-evidence" />
          </div>
        </div>
        <div>
          <label htmlFor="pv-prompt" className="mb-1 block text-xs font-medium text-content-secondary">
            System prompt
          </label>
          <Textarea id="pv-prompt" rows={8} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className="font-mono text-xs" />
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-content-secondary">
          <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} /> Activate immediately
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}
