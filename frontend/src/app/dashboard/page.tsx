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
  Briefcase,
  CalendarCheck,
  CheckCircle2,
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
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell } from "@/components/layout/AppShell";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
} from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { DashboardData } from "@/lib/api/types";
import { formatDate, formatDateTime, formatDuration, getGreeting } from "@/lib/utils";

function StatCard({
  label,
  value,
  sub,
  icon,
  delta,
  tone = "default",
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
  delta?: number | null;
  tone?: "default" | "navy" | "ice";
}) {
  return (
    <div
      className={
        tone === "navy"
          ? "rounded-2xl bg-[#0d1b3e] p-5 text-white shadow-sm"
          : tone === "ice"
          ? "rounded-2xl border border-borderc bg-surface-ice p-5 shadow-sm"
          : "rounded-2xl border border-borderc bg-surface-card p-5 shadow-sm"
      }
    >
      <div className="flex items-center justify-between">
        <span className={`text-xs font-medium ${tone === "navy" ? "text-blue-200" : "text-content-muted"}`}>
          {label}
        </span>
        <span className={tone === "navy" ? "text-blue-300" : "text-[#286FEC]"}>{icon}</span>
      </div>
      <div className="mt-2.5 flex items-baseline gap-2">
        <span
          className={`text-2xl font-semibold tracking-tight tabular-nums ${
            tone === "navy" ? "text-white" : "text-content-primary"
          }`}
        >
          {value}
        </span>
        {delta !== undefined && delta !== null && (
          <span
            className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${
              delta >= 0 ? "text-emerald-500" : "text-rose-500"
            }`}
          >
            {delta >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
            {delta >= 0 ? `+${delta}` : delta}
          </span>
        )}
      </div>
      {sub && <p className={`mt-1 text-[11px] ${tone === "navy" ? "text-slate-300" : "text-content-muted"}`}>{sub}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startModal, setStartModal] = useState<{ open: boolean; role?: string; topic?: string; difficulty?: string }>({
    open: false,
  });

  const [sessionSearch, setSessionSearch] = useState("");
  const [sessionStatus, setSessionStatus] = useState("all");

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await workspaceApi.dashboard();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const filteredSessions = useMemo(() => {
    if (!data) return [];
    return data.recent_sessions.filter((s) => {
      const matchesStatus = sessionStatus === "all" || s.status === sessionStatus;
      const q = sessionSearch.trim().toLowerCase();
      const matchesQuery = !q || s.title.toLowerCase().includes(q) || s.target_role.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [data, sessionSearch, sessionStatus]);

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
  const readinessPct = readinessSteps.length
    ? Math.round((readinessSteps.filter((s) => s.done).length / readinessSteps.length) * 100)
    : 0;

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-32 w-full" />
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
          {/* A. Welcome & Preparation Readiness Bento Header */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="bg-sky-wash p-6 lg:col-span-8">
              <div className="flex h-full flex-col justify-between gap-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-semibold tracking-tight text-content-primary sm:text-2xl">
                      {getGreeting()},{" "}
                      <span className="font-editorial italic text-[#286FEC]">{data.candidate.name}</span>
                    </h1>
                    {data.candidate.target_role && <Badge tone="accent">{data.candidate.target_role}</Badge>}
                  </div>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-content-secondary">
                    {data.overview.completed_interviews > 0
                      ? `You have completed ${data.overview.completed_interviews} mock interview(s) and answered ${data.overview.questions_answered} question(s) across ${data.overview.total_practice_hours} practice hour(s).`
                      : "Your workspace is ready. Complete your preparation checklist, analyze a target job description, and start your first mock interview."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button pill onClick={() => setStartModal({ open: true, role: data.candidate.target_role })}>
                    <Mic className="h-4 w-4" />
                    Start Mock Interview
                  </Button>
                  <Link href="/workspace/profile?tab=resumes">
                    <Button pill variant="secondary">
                      <FileText className="h-4 w-4" />
                      {data.candidate.has_resume ? "Update Resume" : "Upload Resume"}
                    </Button>
                  </Link>
                  <Link href="/workspace/profile?tab=jd">
                    <Button pill variant="secondary">
                      <Briefcase className="h-4 w-4" />
                      Analyze JD
                    </Button>
                  </Link>
                  <Link href="/workspace/plan">
                    <Button pill variant="secondary">
                      <CalendarCheck className="h-4 w-4" />
                      Preparation Plan
                    </Button>
                  </Link>
                </div>
              </div>
            </Card>

            {/* Readiness Progress Card */}
            <div className="flex flex-col justify-between rounded-2xl bg-[#0d1b3e] p-6 text-white shadow-sm lg:col-span-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-blue-200">
                  Preparation Progress
                </span>
                <span className="font-mono text-lg font-semibold tabular-nums text-white">{readinessPct}%</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/15">
                <div className="h-full rounded-full bg-[#286FEC] transition-all" style={{ width: `${readinessPct}%` }} />
              </div>
              <ul className="mt-4 space-y-2">
                {readinessSteps.map((step) => (
                  <li key={step.label}>
                    <Link
                      href={step.href}
                      className="flex items-center justify-between rounded-lg px-2 py-1 text-xs transition-colors hover:bg-white/10"
                    >
                      <span className="inline-flex items-center gap-2">
                        <CheckCircle2 className={`h-3.5 w-3.5 ${step.done ? "text-emerald-400" : "text-slate-400"}`} />
                        <span className={step.done ? "text-white" : "text-slate-300"}>{step.label}</span>
                      </span>
                      <span className="text-[11px] text-blue-300">{step.done ? "Ready" : "Set up"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Readiness & preparation plan */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-content-muted">Readiness profile</p>
                  {data.readiness.completed ? (
                    <p className="mt-1 text-sm text-content-primary">
                      Diagnostic score{" "}
                      <span className="font-mono font-semibold">{data.readiness.objective_quiz_score ?? "—"}%</span> · recommended
                      difficulty <Badge tone="accent">{data.readiness.recommended_difficulty}</Badge>
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-content-secondary">Take the 5-minute assessment to personalize difficulty and your plan.</p>
                  )}
                </div>
                <Link href="/workspace/assessment">
                  <Button size="sm" variant="secondary">
                    {data.readiness.completed ? "View profile" : "Start assessment"}
                  </Button>
                </Link>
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
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-content-muted">Preparation plan</p>
                  {data.preparation_plan ? (
                    <>
                      <p className="mt-1 truncate text-sm text-content-primary">{data.preparation_plan.title}</p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 w-40 rounded-full bg-surface-elevated">
                          <div className="h-full rounded-full bg-[#286FEC]" style={{ width: `${data.preparation_plan.progress_pct}%` }} />
                        </div>
                        <span className="font-mono text-[11px] text-content-muted">
                          {data.preparation_plan.completed_tasks}/{data.preparation_plan.total_tasks}
                        </span>
                      </div>
                    </>
                  ) : (
                    <p className="mt-1 text-sm text-content-secondary">No active plan yet.</p>
                  )}
                </div>
                <Link href="/workspace/plan">
                  <Button size="sm" variant="secondary">
                    {data.preparation_plan ? "Open plan" : "Create plan"}
                  </Button>
                </Link>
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
          </div>

          {/* B. Separated Dimensions: Interview Answer Quality vs Speech Delivery */}
          <section aria-label="Interview Quality and Speech Delivery Metrics" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-content-muted">
                Interview Answer Quality &amp; Volume
              </p>
              <span className="text-[11px] text-content-muted">
                Answer quality and speech delivery are tracked independently
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Interviews Completed"
                value={data.overview.completed_interviews}
                sub={`${data.overview.total_interviews} total started`}
                icon={<CheckCircle2 className="h-4 w-4" />}
              />
              <StatCard
                label="Avg Technical Score"
                value={data.overview.avg_technical_score !== null ? `${data.overview.avg_technical_score}` : "—"}
                sub="Concept depth & accuracy (out of 100)"
                delta={data.overview.improvement_vs_previous}
                icon={<Target className="h-4 w-4" />}
                tone="ice"
              />
              <StatCard
                label="Questions Answered"
                value={data.overview.questions_answered}
                sub="Across evaluated sessions"
                icon={<BarChart3 className="h-4 w-4" />}
              />
              <StatCard
                label="Practice Hours"
                value={`${data.overview.total_practice_hours}h`}
                sub="Recorded & reviewed practice"
                icon={<Clock className="h-4 w-4" />}
              />
            </div>

            <p className="pt-2 text-xs font-semibold uppercase tracking-wider text-content-muted">
              Speech Delivery Overview
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Avg Communication Score"
                value={data.overview.avg_communication_score !== null ? `${data.overview.avg_communication_score}` : "—"}
                sub="Structure, pacing & clarity"
                icon={<MessageSquare className="h-4 w-4" />}
                tone="navy"
              />
              <StatCard
                label="Average Speaking Pace"
                value={
                  data.speech_snapshot.avg_speaking_rate_wpm !== null
                    ? `${data.speech_snapshot.avg_speaking_rate_wpm} WPM`
                    : "—"
                }
                sub="Target clarity range: 115–160 WPM"
                icon={<AudioWaveform className="h-4 w-4" />}
              />
              <StatCard
                label="Filler Words / Avg Pause"
                value={`${data.speech_snapshot.total_filler_words} · ${
                  data.speech_snapshot.avg_pause_s !== null ? `${data.speech_snapshot.avg_pause_s}s` : "—"
                }`}
                sub={`Audio quality: ${
                  data.speech_snapshot.audio_quality_status === "no_audio"
                    ? "No audio yet"
                    : data.speech_snapshot.audio_quality_status
                }`}
                icon={<Mic className="h-4 w-4" />}
              />
              <StatCard
                label="Verified Transcription Accuracy"
                value={
                  data.speech_snapshot.has_verified_reference &&
                  data.speech_snapshot.transcription_accuracy_pct !== null
                    ? `${data.speech_snapshot.transcription_accuracy_pct}%`
                    : "—"
                }
                sub={
                  data.speech_snapshot.has_verified_reference
                    ? `Mean WER: ${data.speech_snapshot.avg_wer}`
                    : "Requires verified reference transcript"
                }
                icon={<Gauge className="h-4 w-4" />}
              />
            </div>
          </section>

          {/* C. Performance Trends (Recharts) */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Performance Trends">
            <Card>
              <CardHeader
                title="Technical vs Communication Scores"
                description="Separate evaluation dimensions tracked across completed interviews"
              />
              <div className="p-5">
                {data.trends.score_trend.length === 0 ? (
                  <EmptyState
                    icon={<TrendingUp className="h-5 w-5" />}
                    title="No completed interviews yet"
                    description="Complete a mock interview to track your technical evaluation and speech communication scores separately over time."
                    action={
                      <Button pill size="sm" onClick={() => setStartModal({ open: true })}>
                        Start Interview
                      </Button>
                    }
                  />
                ) : (
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.trends.score_trend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--bg-card)",
                            borderColor: "var(--border-color)",
                            borderRadius: "12px",
                            fontSize: "12px",
                          }}
                        />
                        <Line type="monotone" dataKey="technical_score" name="Technical Quality" stroke="#286FEC" strokeWidth={2.3} dot={{ r: 3 }} />
                        <Line type="monotone" dataKey="communication_score" name="Communication Delivery" stroke="#10b981" strokeWidth={2.1} dot={{ r: 3 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Technical Skill Breakdown"
                description="Average evaluation score grouped by interview topic"
              />
              <div className="p-5">
                {data.trends.topic_performance.length === 0 ? (
                  <EmptyState
                    icon={<Target className="h-5 w-5" />}
                    title="No topic scores recorded"
                    description="Answer interview questions to surface topic-by-topic technical mastery."
                  />
                ) : (
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.trends.topic_performance} layout="vertical" margin={{ left: 16 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                        <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <YAxis type="category" dataKey="topic" width={110} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--bg-card)",
                            borderColor: "var(--border-color)",
                            borderRadius: "12px",
                            fontSize: "12px",
                          }}
                        />
                        <Bar dataKey="avg_score" name="Avg Score" fill="#286FEC" radius={[0, 6, 6, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Interview Activity Over Time"
                description="Daily sessions started and questions answered"
              />
              <div className="p-5">
                {data.trends.activity_over_time.length === 0 ? (
                  <EmptyState
                    icon={<Activity className="h-5 w-5" />}
                    title="No interview activity yet"
                    description="Your daily session and question cadence will populate here."
                  />
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data.trends.activity_over_time}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--bg-card)",
                            borderColor: "var(--border-color)",
                            borderRadius: "12px",
                            fontSize: "12px",
                          }}
                        />
                        <Area type="monotone" dataKey="questions" name="Questions Answered" stroke="#286FEC" fill="#286FEC" fillOpacity={0.18} />
                        <Area type="monotone" dataKey="interviews" name="Sessions" stroke="#10b981" fill="#10b981" fillOpacity={0.14} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Speech Delivery Trends"
                description="Speaking pace (WPM) and filler words detected per session"
              />
              <div className="p-5">
                {data.trends.speech_trends.length === 0 ? (
                  <EmptyState
                    icon={<AudioWaveform className="h-5 w-5" />}
                    title="No speech metrics yet"
                    description="Record or submit spoken answers to chart speaking pace and filler trends."
                  />
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.trends.speech_trends}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <YAxis yAxisId="right" orientation="right" allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--bg-card)",
                            borderColor: "var(--border-color)",
                            borderRadius: "12px",
                            fontSize: "12px",
                          }}
                        />
                        <Line yAxisId="left" type="monotone" dataKey="avg_wpm" name="Speaking Pace (WPM)" stroke="#286FEC" strokeWidth={2.2} connectNulls />
                        <Line yAxisId="right" type="monotone" dataKey="filler_count" name="Filler Words" stroke="#f59e0b" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>
          </section>

          {/* D. Recent Interviews */}
          <Card>
            <CardHeader
              title="Recent Interviews"
              description="Inspect technical & speech evaluations or replay recorded audio turns"
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-content-muted" />
                    <Input
                      value={sessionSearch}
                      onChange={(e) => setSessionSearch(e.target.value)}
                      placeholder="Filter role or title..."
                      className="h-8 w-44 pl-8 text-xs"
                    />
                  </div>
                  <Select
                    value={sessionStatus}
                    onChange={(e) => setSessionStatus(e.target.value)}
                    className="h-8 w-32 text-xs"
                  >
                    <option value="all">All status</option>
                    <option value="completed">Completed</option>
                    <option value="in_progress">In progress</option>
                  </Select>
                  <Link href="/interviews">
                    <Button pill variant="ghost" size="sm">
                      All sessions
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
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
                    <Button pill size="sm" onClick={() => setStartModal({ open: true })}>
                      <Plus className="h-3.5 w-3.5" />
                      New Mock Interview
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-borderc text-xs font-medium text-content-muted">
                      <th className="px-6 py-3">Interview / Target Role</th>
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
                      <tr key={s.id} className="hover:bg-surface-elevated/40">
                        <td className="px-6 py-3.5">
                          <p className="font-medium text-content-primary">{s.title}</p>
                          <p className="text-xs text-content-muted">
                            {s.target_role} &middot; {s.difficulty}
                          </p>
                        </td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-secondary">
                          {formatDate(s.completed_at || s.started_at)}
                        </td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-secondary">
                          {formatDuration(s.duration_s)}
                        </td>
                        <td className="px-5 py-3.5 font-mono text-xs font-semibold tabular-nums">
                          {s.technical_score !== null ? `${s.technical_score}/100` : "—"}
                        </td>
                        <td className="px-5 py-3.5 font-mono text-xs font-semibold tabular-nums">
                          {s.communication_score !== null ? `${s.communication_score}/100` : "—"}
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge tone={s.status === "completed" ? "success" : "warning"}>
                            {s.status === "completed" ? "Completed" : "In Progress"}
                          </Badge>
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link href={`/interviews/${s.id}`}>
                              <Button pill variant="secondary" size="sm">
                                {s.status === "completed" ? "View Report" : "Continue"}
                              </Button>
                            </Link>
                            {s.has_recording && (
                              <Link href={`/interviews/${s.id}#replay`}>
                                <Button pill variant="ghost" size="sm">
                                  <Play className="h-3.5 w-3.5" />
                                  Replay
                                </Button>
                              </Link>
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

          {/* E. Skill Gaps & Recommended Improvements + G. Recent Activity */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Skill Gaps &amp; Recommended Improvements"
                description="Computed directly from turn evaluations and analyzed job descriptions"
              />
              <div className="space-y-5 p-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-borderc bg-surface-inset p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-500">Strongest Skills</p>
                    {data.skill_gaps.strongest_skills.length === 0 ? (
                      <p className="mt-2 text-xs text-content-muted">No topics scored &ge;75 yet.</p>
                    ) : (
                      <ul className="mt-2.5 space-y-2">
                        {data.skill_gaps.strongest_skills.map((sk) => (
                          <li key={sk.topic} className="flex items-center justify-between text-xs">
                            <span className="font-medium text-content-primary">{sk.topic}</span>
                            <span className="font-mono tabular-nums text-emerald-500">{sk.avg_score}/100</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-2xl border border-borderc bg-surface-inset p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-500">
                      Needs Improvement
                    </p>
                    {data.skill_gaps.weakest_skills.length === 0 ? (
                      <p className="mt-2 text-xs text-content-muted">Complete interviews to surface skill gaps.</p>
                    ) : (
                      <ul className="mt-2.5 space-y-2">
                        {data.skill_gaps.weakest_skills.map((sk) => (
                          <li key={sk.topic} className="flex items-center justify-between text-xs">
                            <span className="font-medium text-content-primary">{sk.topic}</span>
                            <span className="font-mono tabular-nums text-amber-500">{sk.avg_score}/100</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium text-content-secondary">Frequently Missed Concepts</p>
                    {data.skill_gaps.frequent_missing_concepts.length === 0 ? (
                      <p className="mt-1.5 text-xs text-content-muted">None recorded yet.</p>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {data.skill_gaps.frequent_missing_concepts.map((m) => (
                          <Badge key={m.concept} tone="warning">
                            {m.concept} ({m.count})
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-medium text-content-secondary">Recommended Question-Bank Topics</p>
                    {data.skill_gaps.recommended_topics.length === 0 ? (
                      <p className="mt-1.5 text-xs text-content-muted">
                        Analyze a JD or complete a session for topic recommendations.
                      </p>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {data.skill_gaps.recommended_topics.map((t) => (
                          <Link key={t} href={`/workspace/question-bank?topic=${encodeURIComponent(t)}`}>
                            <Badge tone="accent">{t}</Badge>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {data.skill_gaps.suggested_next_session && (
                  <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#286FEC]/30 bg-surface-ice p-4 sm:flex-row sm:items-center">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#286FEC]">
                        <Sparkles className="h-3.5 w-3.5" />
                        Suggested Next Practice Session
                      </div>
                      <p className="mt-1 text-sm font-semibold text-content-primary">
                        {data.skill_gaps.suggested_next_session.target_role} — Focus on{" "}
                        {data.skill_gaps.suggested_next_session.focus_topic}
                      </p>
                      <p className="mt-0.5 text-xs text-content-secondary">
                        {data.skill_gaps.suggested_next_session.reason}
                      </p>
                    </div>
                    <Button
                      pill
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
                      Practice Now
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Recent Activity" description="Database-backed workspace events" />
              <div className="p-6">
                {data.recent_activity.length === 0 ? (
                  <EmptyState
                    icon={<Activity className="h-5 w-5" />}
                    title="No activity yet"
                    description="Events from interviews, resume uploads, and reviews will appear here."
                  />
                ) : (
                  <ul className="space-y-3">
                    {data.recent_activity.map((ev) => (
                      <li
                        key={ev.id}
                        className="flex items-start justify-between gap-2 border-b border-borderc pb-2.5 last:border-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-content-primary">{ev.label}</p>
                          {ev.detail && <p className="truncate text-[11px] text-content-muted">{ev.detail}</p>}
                        </div>
                        <span className="shrink-0 text-[11px] tabular-nums text-content-muted">
                          {formatDateTime(ev.at)}
                        </span>
                      </li>
                    ))}
                  </ul>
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
