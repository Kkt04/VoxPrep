"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarCheck, CalendarClock, Check, Mic, RefreshCw, RotateCcw, SkipForward, Sparkles } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { useToast } from "@/components/providers/ToastProvider";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { PreparationPlan, PreparationTask } from "@/lib/api/types";
import { cn, formatDate, formatDateTime } from "@/lib/utils";

const STATUS_META: Record<PreparationTask["status"], { label: string; tone: "neutral" | "success" | "warning" | "danger" }> = {
  pending: { label: "Pending", tone: "neutral" },
  completed: { label: "Completed", tone: "success" },
  skipped: { label: "Skipped", tone: "danger" },
  needs_practice: { label: "Needs more practice", tone: "warning" },
};

function todayIso(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function PreparationPlanPage() {
  const { toast } = useToast();
  const [plan, setPlan] = useState<PreparationPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [days, setDays] = useState("7");
  const [busyTask, setBusyTask] = useState<number | null>(null);
  const [filter, setFilter] = useState<"all" | PreparationTask["status"]>("all");
  const [practice, setPractice] = useState<{ open: boolean; topic?: string }>({ open: false });
  const [answeredNow, setAnsweredNow] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, prog] = await Promise.all([workspaceApi.getPlan(), workspaceApi.progress().catch(() => null)]);
      setPlan(res.plan);
      setAnsweredNow(prog ? prog.overview.questions_answered : null);
      if (res.plan) setDays(String(res.plan.duration_days));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load preparation plan");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const res = await workspaceApi.generatePlan(Number(days));
      setPlan(res.plan);
      toast("success", "Plan generated", `${res.plan.total_tasks} tasks built from your latest data.`);
    } catch (err) {
      toast("error", "Could not generate plan", err instanceof Error ? err.message : "Generation failed");
    } finally {
      setGenerating(false);
      setConfirmRegen(false);
    }
  };

  const updateTask = async (task: PreparationTask, patch: { status?: string; due_date?: string; notes?: string }) => {
    setBusyTask(task.id);
    try {
      const res = await workspaceApi.updatePlanTask(task.id, patch);
      setPlan((p) => {
        if (!p) return p;
        const tasks = p.tasks.map((t) => (t.id === task.id ? { ...t, ...res } : t));
        const completed = tasks.filter((t) => t.status === "completed").length;
        return {
          ...p,
          tasks,
          completed_tasks: completed,
          progress_pct: tasks.length ? Math.round((completed / tasks.length) * 1000) / 10 : 0,
        };
      });
    } catch (err) {
      toast("error", "Update failed", err instanceof Error ? err.message : "Could not update task");
    } finally {
      setBusyTask(null);
    }
  };

  const summary = useMemo(() => {
    if (!plan) return null;
    const today = todayIso();
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const counts = { pending: 0, completed: 0, skipped: 0, needs_practice: 0 } as Record<PreparationTask["status"], number>;
    plan.tasks.forEach((t) => (counts[t.status] += 1));
    const overdue = plan.tasks.filter((t) => t.status === "pending" && t.due_date < today).length;
    const doneThisWeek = plan.tasks.filter((t) => t.completed_at && new Date(t.completed_at) >= weekAgo).length;
    const next = plan.tasks.filter((t) => t.status === "pending" || t.status === "needs_practice").sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
    return { counts, overdue, doneThisWeek, next };
  }, [plan]);

  const visible = plan ? plan.tasks.filter((t) => filter === "all" || t.status === filter) : [];

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-80 w-full" />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !plan ? (
        <div className="mx-auto max-w-2xl space-y-4">
          <EmptyState
            icon={<CalendarCheck className="h-5 w-5" />}
            title="No preparation plan yet"
            description="A plan is built from your readiness assessment, resume, analyzed job description and any evaluated interview answers. The more of these you have, the more specific the plan."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Select value={days} onChange={(e) => setDays(e.target.value)} className="h-9 w-32 text-xs" aria-label="Plan length">
                  {[3, 5, 7, 10, 14].map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </Select>
                <Button onClick={generate} loading={generating}>
                  <Sparkles className="h-4 w-4" /> Generate plan
                </Button>
              </div>
            }
          />
          <p className="text-center text-xs text-content-muted">
            Haven&apos;t taken the{" "}
            <Link href="/workspace/assessment" className="text-[#286FEC] hover:underline">
              readiness assessment
            </Link>{" "}
            yet? It makes the plan noticeably more targeted.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-content-primary">{plan.title}</h1>
              <p className="mt-1 max-w-2xl text-xs text-content-muted">
                {plan.goal_summary} Created {formatDateTime(plan.created_at)}.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge tone={plan.generated_from.has_readiness ? "success" : "neutral"}>
                  Readiness {plan.generated_from.has_readiness ? "used" : "missing"}
                </Badge>
                <Badge tone={plan.generated_from.jd_id ? "success" : "neutral"}>JD {plan.generated_from.jd_id ? "used" : "missing"}</Badge>
                <Badge tone={plan.generated_from.resume_id ? "success" : "neutral"}>
                  Resume {plan.generated_from.resume_id ? "used" : "missing"}
                </Badge>
                <Badge tone="neutral">{String(plan.generated_from.evaluated_turns ?? 0)} evaluated answers</Badge>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Select value={days} onChange={(e) => setDays(e.target.value)} className="h-9 w-28 text-xs" aria-label="Plan length">
                {[3, 5, 7, 10, 14].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </Select>
              <Button variant="secondary" onClick={() => setConfirmRegen(true)}>
                <RefreshCw className="h-4 w-4" /> Regenerate
              </Button>
            </div>
          </div>

          {summary && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="Progress" value={`${plan.progress_pct}%`} hint={`${plan.completed_tasks}/${plan.total_tasks} tasks`}>
                <div className="mt-2 h-1.5 rounded-full bg-surface-elevated">
                  <div className="h-full rounded-full bg-[#286FEC]" style={{ width: `${plan.progress_pct}%` }} />
                </div>
              </Stat>
              <Stat label="Completed (last 7 days)" value={String(summary.doneThisWeek)} hint="weekly summary" />
              <Stat label="Needs more practice" value={String(summary.counts.needs_practice)} hint="flagged by you" />
              <Stat label="Skipped" value={String(summary.counts.skipped)} hint="can be rescheduled" />
              <Stat label="Overdue" value={String(summary.overdue)} hint="pending past due date" />
            </div>
          )}

          {answeredNow != null && answeredNow > Number(plan.generated_from.evaluated_turns ?? 0) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#286FEC]/30 bg-[#286FEC]/5 px-4 py-3 text-xs text-content-secondary">
              <span>
                <span className="font-semibold text-content-primary">
                  {answeredNow - Number(plan.generated_from.evaluated_turns ?? 0)} new evaluated answer(s)
                </span>{" "}
                since this plan was built. Regenerate to target any newly revealed weak topics.
              </span>
              <Button size="sm" onClick={() => setConfirmRegen(true)}>
                <RefreshCw className="h-3.5 w-3.5" /> Regenerate
              </Button>
            </div>
          )}

          {summary?.next && (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#286FEC]/10 text-[#286FEC]">
                  <CalendarClock className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-content-muted">Recommended next</p>
                  <p className="text-sm font-semibold text-content-primary">
                    Day {summary.next.day_number}: {summary.next.topic}
                  </p>
                  <p className="text-xs text-content-secondary">{summary.next.objective}</p>
                </div>
              </div>
              <Button onClick={() => setPractice({ open: true, topic: summary.next!.topic })}>
                <Mic className="h-4 w-4" /> Practice now
              </Button>
            </Card>
          )}

          <Card>
            <CardHeader
              title="Daily tasks"
              description="Mark tasks completed, skipped or needing more practice. Change the date to reschedule."
              action={
                <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="h-8 w-44 text-xs" aria-label="Filter tasks">
                  <option value="all">All tasks</option>
                  <option value="pending">Pending</option>
                  <option value="completed">Completed</option>
                  <option value="needs_practice">Needs practice</option>
                  <option value="skipped">Skipped</option>
                </Select>
              }
            />
            {visible.length === 0 ? (
              <p className="p-6 text-center text-xs text-content-muted">No tasks match this filter.</p>
            ) : (
              <ul className="divide-y divide-borderc">
                {visible.map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    busy={busyTask === t.id}
                    overdue={t.status === "pending" && t.due_date < todayIso()}
                    onUpdate={(patch) => updateTask(t, patch)}
                    onPractice={() => setPractice({ open: true, topic: t.topic })}
                  />
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={confirmRegen}
        onClose={() => setConfirmRegen(false)}
        onConfirm={generate}
        loading={generating}
        title="Regenerate preparation plan?"
        description="A new plan will be built from your latest assessment, resume, JD and interview results. The current plan is archived (task history is kept in the database, but it will no longer be active)."
        confirmLabel="Regenerate"
      />
      <StartInterviewModal open={practice.open} onClose={() => setPractice({ open: false })} initialTopic={practice.topic} />
    </AppShell>
  );
}

function Stat({ label, value, hint, children }: { label: string; value: string; hint: string; children?: React.ReactNode }) {
  return (
    <Card className="p-4">
      <p className="text-[11px] text-content-muted">{label}</p>
      <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-content-primary">{value}</p>
      <p className="text-[10px] text-content-muted">{hint}</p>
      {children}
    </Card>
  );
}

function TaskRow({
  task,
  busy,
  overdue,
  onUpdate,
  onPractice,
}: {
  task: PreparationTask;
  busy: boolean;
  overdue: boolean;
  onUpdate: (patch: { status?: string; due_date?: string; notes?: string }) => void;
  onPractice: () => void;
}) {
  const [notes, setNotes] = useState(task.notes);
  const [open, setOpen] = useState(false);
  const meta = STATUS_META[task.status];
  return (
    <li className={cn("px-5 py-4", task.status === "completed" && "opacity-75")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-xl border border-borderc text-content-secondary">
            <span className="text-[9px] uppercase leading-none">Day</span>
            <span className="font-mono text-sm font-semibold leading-none">{task.day_number}</span>
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className={cn("text-sm font-semibold text-content-primary", task.status === "completed" && "line-through")}>{task.topic}</p>
              <Badge tone={meta.tone}>{meta.label}</Badge>
              {overdue && <Badge tone="danger">Overdue</Badge>}
            </div>
            <p className="mt-0.5 text-xs text-content-secondary">{task.objective}</p>
            <p className="mt-1 text-[11px] text-content-muted">
              Due {formatDate(task.due_date)}
              {task.completed_at ? ` · completed ${formatDateTime(task.completed_at)}` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {task.status !== "completed" ? (
            <Button size="sm" onClick={() => onUpdate({ status: "completed" })} disabled={busy}>
              <Check className="h-3.5 w-3.5" /> Done
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => onUpdate({ status: "pending" })} disabled={busy}>
              <RotateCcw className="h-3.5 w-3.5" /> Reopen
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => onUpdate({ status: "needs_practice" })} disabled={busy || task.status === "needs_practice"}>
            Needs practice
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onUpdate({ status: "skipped" })} disabled={busy || task.status === "skipped"}>
            <SkipForward className="h-3.5 w-3.5" /> Skip
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Less" : "More"}
          </Button>
        </div>
      </div>

      {open && (
        <div className="mt-3 grid grid-cols-1 gap-4 rounded-xl border border-borderc bg-surface-inset p-4 md:grid-cols-2">
          <div>
            <p className="text-xs font-semibold text-content-primary">Practice questions</p>
            {task.recommended_questions.length === 0 ? (
              <p className="mt-1 text-xs text-content-muted">No matching questions in the bank.</p>
            ) : (
              <ul className="mt-1.5 space-y-1.5 text-xs text-content-secondary">
                {task.recommended_questions.map((q, i) => (
                  <li key={i}>• {q}</li>
                ))}
              </ul>
            )}
            <Button size="sm" variant="secondary" className="mt-3" onClick={onPractice}>
              <Mic className="h-3.5 w-3.5" /> Mock interview on {task.topic}
            </Button>
          </div>
          <div className="space-y-3">
            <div>
              <label htmlFor={`due-${task.id}`} className="mb-1 block text-[11px] font-medium text-content-muted">
                Reschedule
              </label>
              <Input
                id={`due-${task.id}`}
                type="date"
                value={task.due_date}
                onChange={(e) => e.target.value && onUpdate({ due_date: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div>
              <label htmlFor={`notes-${task.id}`} className="mb-1 block text-[11px] font-medium text-content-muted">
                Notes
              </label>
              <Textarea id={`notes-${task.id}`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="text-xs" />
              <Button size="sm" variant="secondary" className="mt-2" disabled={busy || notes === task.notes} onClick={() => onUpdate({ notes })}>
                Save notes
              </Button>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
