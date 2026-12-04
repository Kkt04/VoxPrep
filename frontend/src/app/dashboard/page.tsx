"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  AudioWaveform,
  BarChart3,
  BookOpen,
  Briefcase,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Gauge,
  MessageSquare,
  Mic,
  Play,
  Plus,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Video,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { AppShell } from "@/components/layout/AppShell";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { Badge, Button, ButtonLink, Card, CardHeader, EmptyState, ErrorState, Input, Select, Skeleton } from "@/components/ui/Primitives";
import { AnimatedNumber, Collapsible, InfoTip, Meter, ProgressRing } from "@/components/ui/Motion";
import { workspaceApi } from "@/lib/api/modules";
import { INTERVIEW_TYPE_LABELS, liveInterviewApi, type LiveSession } from "@/lib/api/liveInterview";
import type { DashboardData } from "@/lib/api/types";
import { cn, formatDate, formatDateTime, formatDuration, getGreeting } from "@/lib/utils";

type Tone = "blue" | "purple" | "neutral";

function StatCard({
  label,
  value,
  display,
  decimals = 0,
  suffix = "",
  sub,
  icon,
  delta,
  tone = "blue",
  href,
  tip,
}: {
  label: string;
  value: number | null;
  /** Non-numeric value shown as-is instead of an animated number. */
  display?: string;
  decimals?: number;
  suffix?: string;
  sub?: string;
  icon: React.ReactNode;
  delta?: number | null;
  tone?: Tone;
  href: string;
  tip?: string;
}) {
  return (
    <Link
      href={href}
      className="card-interactive group block rounded-card border border-borderc bg-surface-card p-4 shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-content-muted">
          {label}
          {tip && (
            <span onClick={(e) => e.preventDefault()}>
              <InfoTip label={`About ${label}`}>{tip}</InfoTip>
            </span>
          )}
        </span>
        <span
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-[10px] transition-transform duration-200 group-hover:scale-110",
            tone === "blue" && "bg-primary-soft text-primary-ink",
            tone === "purple" && "bg-accent-soft text-accent-ink",
            tone === "neutral" && "bg-surface-elevated text-content-secondary"
          )}
        >
          {icon}
        </span>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tracking-tight text-content-primary">
          {display !== undefined ? display : <AnimatedNumber value={value} decimals={decimals} suffix={suffix} />}
        </span>
        {delta !== undefined && delta !== null && (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums",
              delta >= 0 ? "bg-success-soft text-success-ink" : "bg-danger-soft text-danger-ink"
            )}
          >
            {delta >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
            {delta >= 0 ? `+${delta}` : delta}
          </span>
        )}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        {sub && <p className="text-xs leading-5 text-content-muted">{sub}</p>}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-content-faint opacity-0 transition-all group-hover:translate-x-0.5 group-hover:text-primary-ink group-hover:opacity-100" />
      </div>
    </Link>
  );
}

/** Theme-aware chart tooltip used by every chart on this page. */
function ChartTip({ active, payload, label, unit = "" }: TooltipProps<number, string> & { unit?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="animate-pop-in rounded-xl border border-borderc bg-surface-card px-3 py-2 text-xs shadow-pop">
      {label !== undefined && <p className="mb-1 font-semibold text-content-primary">{label}</p>}
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-content-secondary">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          {p.name}: <span className="font-semibold tabular-nums text-content-primary">{p.value ?? "—"}{unit}</span>
        </p>
      ))}
    </div>
  );
}

function SeriesToggle({
  items,
  on,
  onToggle,
}: {
  items: Array<{ key: string; label: string; color: string }>;
  on: Record<string, boolean>;
  onToggle: (k: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <button
          key={i.key}
          type="button"
          aria-pressed={on[i.key]}
          onClick={() => onToggle(i.key)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-all",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
            on[i.key] ? "border-borderc-control bg-surface-card text-content-primary" : "border-borderc-strong text-content-faint line-through"
          )}
        >
          <span className="h-2 w-2 rounded-full" style={{ background: on[i.key] ? i.color : "rgb(var(--c-border-strong))" }} />
          {i.label}
        </button>
      ))}
    </div>
  );
}

function RangeToggle({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div role="group" aria-label="Range" className="inline-flex rounded-lg border border-borderc-strong p-0.5">
      {[5, 10, 0].map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={value === n}
          onClick={() => onChange(n)}
          className={cn(
            "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
            value === n ? "bg-primary-soft text-primary-ink" : "text-content-muted hover:text-content-primary"
          )}
        >
          {n ? `Last ${n}` : "All"}
        </button>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [videoSessions, setVideoSessions] = useState<LiveSession[] | null>(null);
  const [startModal, setStartModal] = useState<{ open: boolean; role?: string; topic?: string; difficulty?: string }>({ open: false });
  const [sessionSearch, setSessionSearch] = useState("");
  const [sessionStatus, setSessionStatus] = useState("all");
  const [scoreSeries, setScoreSeries] = useState({ technical_score: true, communication_score: true });
  const [scoreRange, setScoreRange] = useState(10);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await workspaceApi.dashboard());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
    // Video interviews live on the TypeScript API; on an older backend this simply stays hidden.
    liveInterviewApi
      .list()
      .then((r) => setVideoSessions(r.items))
      .catch(() => setVideoSessions(null));
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const filteredSessions = useMemo(() => {
    if (!data) return [];
    return data.recent_sessions.filter((s) => {
      const matchesStatus = sessionStatus === "all" || s.status === sessionStatus;
      const q = sessionSearch.trim().toLowerCase();
      return matchesStatus && (!q || s.title.toLowerCase().includes(q) || s.target_role.toLowerCase().includes(q));
    });
  }, [data, sessionSearch, sessionStatus]);

  const scoreTrend = useMemo(() => {
    const t = data?.trends.score_trend ?? [];
    return scoreRange ? t.slice(-scoreRange) : t;
  }, [data, scoreRange]);

  const topics = data?.trends.topic_performance ?? [];
  const activeTopic = topics.find((t) => t.topic === selectedTopic) ?? null;

  const readinessSteps = data
    ? [
        { done: data.candidate.readiness_completed, label: "Readiness assessment", href: "/workspace/assessment" },
        { done: data.candidate.profile_completed, label: "Candidate profile", href: "/workspace/profile" },
        { done: data.candidate.has_resume, label: "Active resume", href: "/workspace/profile?tab=resumes" },
        { done: data.candidate.has_jd, label: "Analyzed JD", href: "/workspace/profile?tab=jd" },
        { done: !!data.preparation_plan, label: "Preparation plan", href: "/workspace/plan" },
        { done: data.overview.completed_interviews > 0, label: "Completed interview", href: "/interviews" },
      ]
    : [];
  const doneSteps = readinessSteps.filter((s) => s.done).length;
  const readinessPct = readinessSteps.length ? Math.round((doneSteps / readinessSteps.length) * 100) : 0;
  const lastVideo = videoSessions?.[0];

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-40 w-full" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Skeleton className="h-72" />
            <Skeleton className="h-72" />
          </div>
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={loadDashboard} />
      ) : data ? (
        <div className="space-y-6">
          {/* A. Hero: greeting, primary actions, setup progress */}
          <div className="stagger grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="border-gradient relative overflow-hidden rounded-card p-5 shadow-card sm:p-6 lg:col-span-8">
              <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
              <div aria-hidden className="pointer-events-none absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-primary/10 blur-3xl" />
              <div className="relative">
                <p className="text-sm font-medium text-content-muted">{getGreeting()}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight text-content-primary sm:text-[1.75rem]">{data.candidate.name}</h1>
                  {data.candidate.target_role && <Badge tone="accent">{data.candidate.target_role}</Badge>}
                </div>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-content-secondary">
                  {data.overview.completed_interviews > 0
                    ? `You have completed ${data.overview.completed_interviews} mock interview(s) and answered ${data.overview.questions_answered} question(s) across ${data.overview.total_practice_hours} practice hour(s).`
                    : "Your workspace is ready. Finish the setup checklist, then try a live AI video interview personalised to your resume."}
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <ButtonLink href="/interviews/video" size="lg">
                    <Video className="h-4 w-4" />
                    Start AI video interview
                  </ButtonLink>
                  <Button variant="secondary" size="lg" onClick={() => setStartModal({ open: true, role: data.candidate.target_role })}>
                    <Mic className="h-4 w-4" />
                    Voice mock interview
                  </Button>
                  <ButtonLink href="/workspace/profile?tab=resumes" variant="ghost">
                    <FileText className="h-4 w-4" />
                    {data.candidate.has_resume ? "Update resume" : "Upload resume"}
                  </ButtonLink>
                  <ButtonLink href="/workspace/profile?tab=jd" variant="ghost">
                    <Briefcase className="h-4 w-4" />
                    Analyze JD
                  </ButtonLink>
                </div>
              </div>
            </div>

            <Card className="p-5 lg:col-span-4">
              <div className="flex items-center gap-4">
                <ProgressRing value={readinessPct} size={76} stroke={7} label="Setup progress">
                  <span className="text-base font-semibold text-content-primary">
                    <AnimatedNumber value={readinessPct} suffix="%" />
                  </span>
                </ProgressRing>
                <div>
                  <p className="text-sm font-semibold text-content-primary">Setup checklist</p>
                  <p className="text-xs text-content-muted">
                    {doneSteps} of {readinessSteps.length} done
                    {doneSteps < readinessSteps.length ? " · personalisation improves with each step" : " · fully personalised"}
                  </p>
                </div>
              </div>
              <ul className="mt-3 divide-y divide-borderc">
                {readinessSteps.map((step) => (
                  <li key={step.label}>
                    <Link
                      href={step.href}
                      className="group -mx-2 flex items-center justify-between rounded-lg px-2 py-2 text-[0.8125rem] transition-colors hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      <span className="inline-flex items-center gap-2">
                        <CheckCircle2 className={cn("h-4 w-4 transition-transform group-hover:scale-110", step.done ? "text-success" : "text-content-faint")} />
                        <span className={step.done ? "text-content-secondary" : "font-medium text-content-primary"}>{step.label}</span>
                      </span>
                      <span className={cn("inline-flex items-center gap-0.5 text-xs", step.done ? "text-content-muted" : "font-medium text-primary-ink")}>
                        {step.done ? "Done" : "Set up"}
                        {!step.done && <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          {/* Readiness, plan, and latest video interview */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="p-5" interactive>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-content-primary">Readiness profile</p>
                  {data.readiness.completed ? (
                    <p className="mt-1 text-sm text-content-primary">
                      Diagnostic <span className="font-mono font-semibold">{data.readiness.objective_quiz_score ?? "—"}%</span> · recommended{" "}
                      <Badge tone="accent">{data.readiness.recommended_difficulty}</Badge>
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-content-secondary">Take the 5-minute assessment to personalise difficulty and your plan.</p>
                  )}
                </div>
                <ButtonLink href="/workspace/assessment" size="sm" variant="secondary">
                  {data.readiness.completed ? "View" : "Start"}
                </ButtonLink>
              </div>
              {data.readiness.knowledge_gaps.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {data.readiness.knowledge_gaps.slice(0, 6).map((g) => (
                    <Badge key={g} tone="warning">
                      {g}
                    </Badge>
                  ))}
                </div>
              )}
            </Card>
            <Card className="p-5" interactive>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-content-primary">Preparation plan</p>
                  {data.preparation_plan ? (
                    <>
                      <p className="mt-1 truncate text-sm text-content-primary">{data.preparation_plan.title}</p>
                      <div className="mt-2 flex items-center gap-2">
                        <Meter value={data.preparation_plan.progress_pct} label="Plan progress" className="max-w-[10rem]" />
                        <span className="font-mono text-[11px] text-content-muted">
                          {data.preparation_plan.completed_tasks}/{data.preparation_plan.total_tasks}
                        </span>
                      </div>
                    </>
                  ) : (
                    <p className="mt-1 text-sm text-content-secondary">No active plan yet.</p>
                  )}
                </div>
                <ButtonLink href="/workspace/plan" size="sm" variant="secondary">
                  {data.preparation_plan ? "Open" : "Create"}
                </ButtonLink>
              </div>
              {data.preparation_plan?.next_task && (
                <p className="mt-3 rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-xs text-content-secondary">
                  <span className="font-semibold text-content-primary">
                    Next · Day {data.preparation_plan.next_task.day_number}: {data.preparation_plan.next_task.topic}
                  </span>{" "}
                  — {data.preparation_plan.next_task.objective}
                </p>
              )}
            </Card>
            <Card className="relative overflow-hidden p-5" interactive>
              <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-accent/10 blur-2xl" />
              <div className="relative flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-content-primary">
                    <Video className="h-4 w-4 text-accent-ink" /> AI video interviews
                  </p>
                  {videoSessions === null ? (
                    <p className="mt-1 text-sm text-content-secondary">Talk to an AI interviewer that asks about your own projects.</p>
                  ) : lastVideo ? (
                    <p className="mt-1 truncate text-sm text-content-primary">
                      Latest: {INTERVIEW_TYPE_LABELS[lastVideo.interview_type]} ·{" "}
                      {lastVideo.overall_score !== null ? <span className="font-semibold">{Math.round(lastVideo.overall_score)}/100</span> : lastVideo.status}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-content-secondary">None yet. Your first takes about 10 minutes.</p>
                  )}
                </div>
                <ButtonLink href={lastVideo?.status === "completed" ? `/interviews/video/${lastVideo.id}/report` : "/interviews/video"} size="sm" variant="soft">
                  {lastVideo?.status === "completed" ? "Report" : "Start"}
                </ButtonLink>
              </div>
              {videoSessions && videoSessions.length > 1 && (
                <ul className="relative mt-3 space-y-1.5">
                  {videoSessions.slice(1, 3).map((v) => (
                    <li key={v.id}>
                      <Link
                        href={v.status === "completed" ? `/interviews/video/${v.id}/report` : `/interviews/video/${v.id}`}
                        className="flex items-center justify-between rounded-lg px-2 py-1 text-xs text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary"
                      >
                        <span className="truncate">{v.title}</span>
                        <span className="tabular-nums">{v.overall_score !== null ? Math.round(v.overall_score) : v.status}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* B. Answer quality vs delivery (separate dimensions) */}
          <section aria-label="Interview Quality and Speech Delivery Metrics" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-content-primary">Interview answer quality &amp; volume</p>
              <span className="text-[11px] text-content-muted">Answer quality and speech delivery are tracked independently · click a card for details</span>
            </div>
            <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Interviews Completed"
                value={data.overview.completed_interviews}
                sub={`${data.overview.total_interviews} total started`}
                icon={<CheckCircle2 className="h-4 w-4" />}
                href="/interviews"
              />
              <StatCard
                label="Avg Technical Score"
                value={data.overview.avg_technical_score}
                sub="Concept depth & accuracy (out of 100)"
                delta={data.overview.improvement_vs_previous}
                icon={<Target className="h-4 w-4" />}
                tone="purple"
                href="/workspace/progress"
                tip="Average of the evidence-based technical score across completed interviews. The badge shows change versus your previous interview."
              />
              <StatCard
                label="Questions Answered"
                value={data.overview.questions_answered}
                sub="Across evaluated sessions"
                icon={<BarChart3 className="h-4 w-4" />}
                href="/workspace/progress"
              />
              <StatCard
                label="Practice Hours"
                value={data.overview.total_practice_hours}
                decimals={data.overview.total_practice_hours % 1 ? 1 : 0}
                suffix="h"
                sub="Recorded & reviewed practice"
                icon={<Clock className="h-4 w-4" />}
                tone="neutral"
                href="/interviews"
              />
            </div>

            <p className="pt-2 text-sm font-semibold text-content-primary">Speech delivery overview</p>
            <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Avg Communication"
                value={data.overview.avg_communication_score}
                sub="Structure, pacing & clarity"
                icon={<MessageSquare className="h-4 w-4" />}
                tone="purple"
                href="/workspace/progress"
              />
              <StatCard
                label="Average Speaking Pace"
                value={data.speech_snapshot.avg_speaking_rate_wpm}
                suffix=" WPM"
                sub="Clear range: 115–160 WPM"
                icon={<AudioWaveform className="h-4 w-4" />}
                href="/workspace/progress"
                tip="Words per minute across recorded answers. Very fast or very slow speech is harder to follow."
              />
              <StatCard
                label="Fillers / Avg Pause"
                value={null}
                display={`${data.speech_snapshot.total_filler_words} · ${data.speech_snapshot.avg_pause_s !== null ? `${data.speech_snapshot.avg_pause_s}s` : "—"}`}
                sub={`Audio quality: ${data.speech_snapshot.audio_quality_status === "no_audio" ? "No audio yet" : data.speech_snapshot.audio_quality_status}`}
                icon={<Mic className="h-4 w-4" />}
                tone="neutral"
                href="/workspace/progress"
              />
              <StatCard
                label="Verified Transcription"
                value={data.speech_snapshot.has_verified_reference ? data.speech_snapshot.transcription_accuracy_pct : null}
                suffix="%"
                sub={data.speech_snapshot.has_verified_reference ? `Mean WER: ${data.speech_snapshot.avg_wer}` : "Requires a verified reference transcript"}
                icon={<Gauge className="h-4 w-4" />}
                tone="neutral"
                href="/workspace/progress"
                tip="Shown only when you supplied a human-verified reference transcript; otherwise accuracy cannot be measured honestly."
              />
            </div>
          </section>

          {/* C. Performance trends */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Performance Trends">
            <Card>
              <CardHeader
                title="Technical vs Communication"
                description="Separate dimensions across completed interviews"
                action={data.trends.score_trend.length > 0 ? <RangeToggle value={scoreRange} onChange={setScoreRange} /> : undefined}
              />
              <div className="p-5">
                {data.trends.score_trend.length === 0 ? (
                  <EmptyState
                    icon={<TrendingUp className="h-5 w-5" />}
                    title="No completed interviews yet"
                    description="Complete a mock interview to track technical and communication scores separately over time."
                    action={
                      <Button size="sm" onClick={() => setStartModal({ open: true })}>
                        Start interview
                      </Button>
                    }
                  />
                ) : (
                  <>
                    <SeriesToggle
                      items={[
                        { key: "technical_score", label: "Technical", color: "var(--chart-1)" },
                        { key: "communication_score", label: "Communication", color: "var(--chart-2)" },
                      ]}
                      on={scoreSeries}
                      onToggle={(k) => setScoreSeries((p) => ({ ...p, [k]: !p[k as keyof typeof p] }))}
                    />
                    <div className="mt-3 h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={scoreTrend}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={32} />
                          <Tooltip content={<ChartTip />} cursor={{ stroke: "var(--border-strong)", strokeDasharray: "4 4" }} />
                          {scoreSeries.technical_score && (
                            <Line type="monotone" dataKey="technical_score" name="Technical" stroke="var(--chart-1)" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 6, strokeWidth: 2 }} animationDuration={900} />
                          )}
                          {scoreSeries.communication_score && (
                            <Line type="monotone" dataKey="communication_score" name="Communication" stroke="var(--chart-2)" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 6, strokeWidth: 2 }} animationDuration={900} />
                          )}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Technical skill breakdown" description="Click a topic to inspect it and practise" />
              <div className="p-5">
                {topics.length === 0 ? (
                  <EmptyState
                    icon={<Target className="h-5 w-5" />}
                    title="No topic scores recorded"
                    description="Answer interview questions to see topic-by-topic mastery."
                    action={
                      <ButtonLink href="/interviews/video" size="sm" variant="soft">
                        <Video className="h-3.5 w-3.5" /> Try a video interview
                      </ButtonLink>
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
                    <div className="h-60 sm:col-span-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={topics} layout="vertical" margin={{ left: 4, right: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" horizontal={false} />
                          <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} />
                          <YAxis type="category" dataKey="topic" width={96} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} tickLine={false} axisLine={false} />
                          <Tooltip content={<ChartTip unit="/100" />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                          <Bar
                            dataKey="avg_score"
                            name="Avg score"
                            radius={[0, 8, 8, 0]}
                            className="cursor-pointer"
                            onClick={(d: { topic?: string }) => d?.topic && setSelectedTopic((cur) => (cur === d.topic ? null : d.topic!))}
                            animationDuration={900}
                          >
                            {topics.map((t) => (
                              <Cell
                                key={t.topic}
                                fill={t.topic === selectedTopic ? "var(--chart-2)" : t.avg_score < 60 ? "var(--chart-3)" : "var(--chart-1)"}
                                fillOpacity={selectedTopic && t.topic !== selectedTopic ? 0.45 : 1}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="rounded-xl border border-borderc bg-surface-inset p-4 sm:col-span-2">
                      {activeTopic ? (
                        <div className="animate-fade-up space-y-3">
                          <div>
                            <p className="text-xs font-medium text-content-muted">Selected topic</p>
                            <p className="text-base font-semibold text-content-primary">{activeTopic.topic}</p>
                          </div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-3xl font-semibold text-gradient">
                              <AnimatedNumber value={activeTopic.avg_score} duration={600} />
                            </span>
                            <span className="text-xs text-content-muted">/100 avg</span>
                          </div>
                          <Meter value={activeTopic.avg_score} label={`${activeTopic.topic} score`} tone={activeTopic.avg_score < 60 ? "warning" : "brand"} />
                          <p className="text-xs text-content-secondary">
                            {activeTopic.avg_score >= 75 ? "A strength. Keep it sharp with harder follow-ups." : activeTopic.avg_score >= 60 ? "Solid, with room to add depth and trade-offs." : "A gap worth focused practice."}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" onClick={() => setStartModal({ open: true, role: data.candidate.target_role, topic: activeTopic.topic })}>
                              Practise
                            </Button>
                            <ButtonLink href={`/workspace/question-bank?topic=${encodeURIComponent(activeTopic.topic)}`} size="sm" variant="secondary">
                              <BookOpen className="h-3.5 w-3.5" /> Questions
                            </ButtonLink>
                          </div>
                        </div>
                      ) : (
                        <div className="flex h-full flex-col justify-center gap-2 text-xs text-content-muted">
                          <Sparkles className="h-4 w-4 text-accent-ink" />
                          <p>Select a bar to see the topic&apos;s score and jump straight into practice.</p>
                          <p className="inline-flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-warning" /> below 60
                            <span className="ml-2 h-2 w-2 rounded-full bg-primary" /> 60+
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Interview activity" description="Daily sessions started and questions answered" />
              <div className="p-5">
                {data.trends.activity_over_time.length === 0 ? (
                  <EmptyState icon={<Activity className="h-5 w-5" />} title="No interview activity yet" description="Your daily session and question cadence will appear here." />
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data.trends.activity_over_time}>
                        <defs>
                          <linearGradient id="gq" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
                            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                          </linearGradient>
                          <linearGradient id="gs" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.3} />
                            <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={28} />
                        <Tooltip content={<ChartTip />} />
                        <Area type="monotone" dataKey="questions" name="Questions" stroke="var(--chart-1)" strokeWidth={2} fill="url(#gq)" activeDot={{ r: 5 }} />
                        <Area type="monotone" dataKey="interviews" name="Sessions" stroke="var(--chart-2)" strokeWidth={2} fill="url(#gs)" activeDot={{ r: 5 }} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Speech delivery trends" description="Speaking pace (WPM) and filler words per session" />
              <div className="p-5">
                {data.trends.speech_trends.length === 0 ? (
                  <EmptyState
                    icon={<AudioWaveform className="h-5 w-5" />}
                    title="No speech metrics yet"
                    description="Record spoken answers to chart pace and filler trends."
                    action={
                      <ButtonLink href="/interviews/video" size="sm" variant="secondary">
                        Start a spoken interview
                      </ButtonLink>
                    }
                  />
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.trends.speech_trends}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} />
                        <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={32} />
                        <YAxis yAxisId="right" orientation="right" allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={24} />
                        <Tooltip content={<ChartTip />} />
                        <Line yAxisId="left" type="monotone" dataKey="avg_wpm" name="Pace (WPM)" stroke="var(--chart-1)" strokeWidth={2.4} connectNulls activeDot={{ r: 6 }} />
                        <Line yAxisId="right" type="monotone" dataKey="filler_count" name="Fillers" stroke="var(--chart-3)" strokeWidth={2} activeDot={{ r: 6 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>
          </section>

          {/* D. Recent interviews */}
          <Card>
            <CardHeader
              title="Recent interviews"
              description="Inspect evaluations or replay recorded answers"
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-content-muted" />
                    <Input value={sessionSearch} onChange={(e) => setSessionSearch(e.target.value)} placeholder="Filter role or title..." className="h-8 w-44 pl-8 text-xs" aria-label="Filter interviews" />
                  </div>
                  <Select value={sessionStatus} onChange={(e) => setSessionStatus(e.target.value)} className="h-8 w-32 text-xs" aria-label="Status filter">
                    <option value="all">All status</option>
                    <option value="completed">Completed</option>
                    <option value="in_progress">In progress</option>
                  </Select>
                  <ButtonLink href="/interviews" variant="ghost" size="sm">
                    All sessions
                    <ArrowRight className="h-3.5 w-3.5 group-hover/btn:translate-x-0.5" />
                  </ButtonLink>
                </div>
              }
            />
            {filteredSessions.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<Mic className="h-5 w-5" />}
                  title="No matching interview sessions"
                  description="Start a mock interview tailored to your target role and resume."
                  action={
                    <Button size="sm" onClick={() => setStartModal({ open: true })}>
                      <Plus className="h-3.5 w-3.5" />
                      New mock interview
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-borderc text-xs font-medium text-content-muted">
                      <th className="px-6 py-3">Interview / Target role</th>
                      <th className="px-5 py-3">Date</th>
                      <th className="px-5 py-3">Duration</th>
                      <th className="px-5 py-3">Technical</th>
                      <th className="px-5 py-3">Speech / Comm</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc">
                    {filteredSessions.map((s) => (
                      <tr key={s.id} className="transition-colors hover:bg-primary-soft/40">
                        <td className="px-6 py-3.5">
                          <p className="font-medium text-content-primary">{s.title}</p>
                          <p className="text-xs text-content-muted">
                            {s.target_role} &middot; {s.difficulty}
                          </p>
                        </td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-secondary">{formatDate(s.completed_at || s.started_at)}</td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-secondary">{formatDuration(s.duration_s)}</td>
                        <td className="px-5 py-3.5">
                          {s.technical_score !== null ? (
                            <div className="flex w-24 items-center gap-2">
                              <Meter value={s.technical_score} label="Technical score" tone="primary" className="h-1.5" />
                              <span className="font-mono text-xs font-semibold tabular-nums">{Math.round(s.technical_score)}</span>
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          {s.communication_score !== null ? (
                            <div className="flex w-24 items-center gap-2">
                              <Meter value={s.communication_score} label="Communication score" tone="accent" className="h-1.5" />
                              <span className="font-mono text-xs font-semibold tabular-nums">{Math.round(s.communication_score)}</span>
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge tone={s.status === "completed" ? "success" : "warning"}>{s.status === "completed" ? "Completed" : "In progress"}</Badge>
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <ButtonLink href={`/interviews/${s.id}`} variant="secondary" size="sm">
                              {s.status === "completed" ? "View report" : "Continue"}
                            </ButtonLink>
                            {s.has_recording && (
                              <ButtonLink href={`/interviews/${s.id}#replay`} variant="ghost" size="sm">
                                <Play className="h-3.5 w-3.5" />
                                Replay
                              </ButtonLink>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* E. Skill gaps + recent activity */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Skill gaps & recommended improvements" description="Computed from turn evaluations and analysed job descriptions" />
              <div className="space-y-4 p-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-card border border-success-line bg-success-soft/50 p-4">
                    <p className="text-xs font-semibold text-success-ink">Strongest skills</p>
                    {data.skill_gaps.strongest_skills.length === 0 ? (
                      <p className="mt-2 text-xs text-content-muted">No topics scored &ge;75 yet.</p>
                    ) : (
                      <ul className="mt-2.5 space-y-2.5">
                        {data.skill_gaps.strongest_skills.map((sk) => (
                          <li key={sk.topic} className="text-xs">
                            <div className="mb-1 flex items-center justify-between">
                              <span className="font-medium text-content-primary">{sk.topic}</span>
                              <span className="font-mono tabular-nums text-success-ink">{sk.avg_score}</span>
                            </div>
                            <Meter value={sk.avg_score} label={`${sk.topic} score`} tone="success" className="h-1.5" />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-card border border-warning-line bg-warning-soft/50 p-4">
                    <p className="text-xs font-semibold text-warning-ink">Needs improvement</p>
                    {data.skill_gaps.weakest_skills.length === 0 ? (
                      <p className="mt-2 text-xs text-content-muted">Complete interviews to surface skill gaps.</p>
                    ) : (
                      <ul className="mt-2.5 space-y-2.5">
                        {data.skill_gaps.weakest_skills.map((sk) => (
                          <li key={sk.topic} className="text-xs">
                            <div className="mb-1 flex items-center justify-between">
                              <button
                                type="button"
                                onClick={() => setStartModal({ open: true, role: data.candidate.target_role, topic: sk.topic })}
                                className="font-medium text-content-primary underline-offset-2 hover:text-primary-ink hover:underline"
                              >
                                {sk.topic}
                              </button>
                              <span className="font-mono tabular-nums text-warning-ink">{sk.avg_score}</span>
                            </div>
                            <Meter value={sk.avg_score} label={`${sk.topic} score`} tone="warning" className="h-1.5" />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <Collapsible
                  title="Frequently missed concepts"
                  aside={data.skill_gaps.frequent_missing_concepts.length ? `${data.skill_gaps.frequent_missing_concepts.length} concepts` : "none yet"}
                  defaultOpen={data.skill_gaps.frequent_missing_concepts.length > 0 && data.skill_gaps.frequent_missing_concepts.length <= 6}
                >
                  {data.skill_gaps.frequent_missing_concepts.length === 0 ? (
                    <p className="text-xs text-content-muted">None recorded yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {data.skill_gaps.frequent_missing_concepts.map((m) => (
                        <Badge key={m.concept} tone="warning">
                          {m.concept} ×{m.count}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Collapsible>
                <Collapsible title="Recommended question-bank topics" aside={`${data.skill_gaps.recommended_topics.length} topics`}>
                  {data.skill_gaps.recommended_topics.length === 0 ? (
                    <p className="text-xs text-content-muted">Analyse a JD or complete a session for topic recommendations.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {data.skill_gaps.recommended_topics.map((t) => (
                        <Link
                          key={t}
                          href={`/workspace/question-bank?topic=${encodeURIComponent(t)}`}
                          className="rounded-md transition-transform hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                        >
                          <Badge tone="accent">{t}</Badge>
                        </Link>
                      ))}
                    </div>
                  )}
                </Collapsible>

                {data.skill_gaps.suggested_next_session && (
                  <div className="flex flex-col justify-between gap-3 rounded-card border border-accent/40 bg-brand-soft p-4 sm:flex-row sm:items-center">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-accent-ink">
                        <Sparkles className="h-3.5 w-3.5" />
                        AI-suggested next session
                      </div>
                      <p className="mt-1 text-sm font-semibold text-content-primary">
                        {data.skill_gaps.suggested_next_session.target_role} — focus on {data.skill_gaps.suggested_next_session.focus_topic}
                      </p>
                      <p className="mt-0.5 text-xs text-content-secondary">{data.skill_gaps.suggested_next_session.reason}</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() =>
                        setStartModal({
                          open: true,
                          role: data.skill_gaps.suggested_next_session?.target_role,
                          topic: data.skill_gaps.suggested_next_session?.focus_topic,
                          difficulty: data.skill_gaps.suggested_next_session?.difficulty,
                        })
                      }
                    >
                      Practise now
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Recent activity" description="Workspace events" />
              <div className="p-5">
                {data.recent_activity.length === 0 ? (
                  <EmptyState icon={<Activity className="h-5 w-5" />} title="No activity yet" description="Events from interviews, resume uploads and reviews will appear here." />
                ) : (
                  <ol className="relative space-y-3 border-l border-borderc pl-4">
                    {data.recent_activity.map((ev) => (
                      <li key={ev.id} className="relative">
                        <span aria-hidden className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-surface-card bg-brand" />
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-content-primary">{ev.label}</p>
                            {ev.detail && <p className="truncate text-[11px] text-content-muted">{ev.detail}</p>}
                          </div>
                          <span className="shrink-0 text-[11px] tabular-nums text-content-muted">{formatDateTime(ev.at)}</span>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </Card>
          </div>
        </div>
      ) : null}

      <StartInterviewModal
        open={startModal.open}
        onClose={() => setStartModal({ open: false })}
        initialRole={startModal.role}
        initialTopic={startModal.topic}
        initialDifficulty={startModal.difficulty}
      />
    </AppShell>
  );
}
