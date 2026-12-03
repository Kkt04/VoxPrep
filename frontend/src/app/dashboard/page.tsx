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
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Select, Skeleton } from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { DashboardData } from "@/lib/api/types";
import { formatDate, formatDateTime, formatDuration, getGreeting } from "@/lib/utils";

function StatCard({
  label,
  value,
  sub,
  icon,
  delta,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
  delta?: number | null;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-content-muted">{label}</span>
        <span className="text-content-muted">{icon}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tracking-tight tabular-nums text-content-primary">{value}</span>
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
      {sub && <p className="mt-1 text-[11px] text-content-muted">{sub}</p>}
    </Card>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startModal, setStartModal] = useState<{ open: boolean; role?: string; topic?: string; difficulty?: string }>({
    open: false,
  });

  // Recent sessions search/filter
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
      const matchesQuery =
        !q || s.title.toLowerCase().includes(q) || s.target_role.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [data, sessionSearch, sessionStatus]);

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-24 w-full" />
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
          {/* A. Welcome & Overview */}
          <Card className="p-5 sm:p-6">
            <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold tracking-tight text-content-primary sm:text-2xl">
                    {getGreeting()}, {data.candidate.name}
                  </h1>
                  {data.candidate.target_role && <Badge tone="accent">{data.candidate.target_role}</Badge>}
                </div>
                <p className="max-w-2xl text-sm text-content-secondary">
                  {data.overview.completed_interviews > 0
                    ? `You have completed ${data.overview.completed_interviews} mock interview(s) and answered ${data.overview.questions_answered} question(s) across ${data.overview.total_practice_hours} practice hour(s).`
                    : "Your preparation workspace is ready. Complete your profile, upload a resume, analyze a job description, or start your first mock interview."}
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-content-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${data.candidate.profile_completed ? "text-emerald-500" : "text-content-muted"}`}
                    />
                    {data.candidate.profile_completed ? "Profile complete" : "Profile incomplete"}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <FileText
                      className={`h-3.5 w-3.5 ${data.candidate.has_resume ? "text-emerald-500" : "text-content-muted"}`}
                    />
                    {data.candidate.active_resume_name
                      ? `Resume: ${data.candidate.active_resume_name}`
                      : "No resume uploaded"}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Briefcase
                      className={`h-3.5 w-3.5 ${data.candidate.has_jd ? "text-emerald-500" : "text-content-muted"}`}
                    />
                    {data.candidate.latest_jd_title
                      ? `Target JD: ${data.candidate.latest_jd_title}`
                      : "No job description analyzed"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button onClick={() => setStartModal({ open: true, role: data.candidate.target_role })}>
                  <Mic className="h-4 w-4" />
                  Start Mock Interview
                </Button>
                <Link href="/workspace/profile?tab=resumes">
                  <Button variant="secondary">
                    <FileText className="h-4 w-4" />
                    {data.candidate.has_resume ? "Update Resume" : "Upload Resume"}
                  </Button>
                </Link>
                <Link href="/workspace/profile?tab=jd">
                  <Button variant="secondary">
                    <Briefcase className="h-4 w-4" />
                    Analyze JD
                  </Button>
                </Link>
              </div>
            </div>
          </Card>

          {/* B. Performance Overview KPIs */}
          <section aria-label="Performance Overview">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard
                label="Interviews Completed"
                value={data.overview.completed_interviews}
                sub={`${data.overview.total_interviews} total started`}
                icon={<CheckCircle2 className="h-4 w-4" />}
              />
              <StatCard
                label="Practice Hours"
                value={`${data.overview.total_practice_hours}h`}
                sub="Recorded & evaluated time"
                icon={<Clock className="h-4 w-4" />}
              />
              <StatCard
                label="Avg Overall Score"
                value={data.overview.avg_overall_score !== null ? `${data.overview.avg_overall_score}` : "—"}
                sub="Out of 100"
                delta={data.overview.improvement_vs_previous}
                icon={<TrendingUp className="h-4 w-4" />}
              />
              <StatCard
                label="Avg Technical"
                value={data.overview.avg_technical_score !== null ? `${data.overview.avg_technical_score}` : "—"}
                sub="Concept & depth score"
                icon={<Target className="h-4 w-4" />}
              />
              <StatCard
                label="Avg Communication"
                value={data.overview.avg_communication_score !== null ? `${data.overview.avg_communication_score}` : "—"}
                sub="Clarity, pace & structure"
                icon={<MessageSquare className="h-4 w-4" />}
              />
              <StatCard
                label="Questions Answered"
                value={data.overview.questions_answered}
                sub="Across all sessions"
                icon={<BarChart3 className="h-4 w-4" />}
              />
            </div>
          </section>

          {/* C. Performance Trends (Recharts) */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Performance Trends">
            {/* 1. Interview Scores Over Time & Technical vs Communication */}
            <Card>
              <CardHeader
                title="Interview Scores & Technical vs Communication"
                description="Historical evaluation scores across completed sessions"
              />
              <div className="p-5">
                {data.trends.score_trend.length === 0 ? (
                  <EmptyState
                    icon={<TrendingUp className="h-5 w-5" />}
                    title="No completed interviews yet"
                    description="Complete at least one mock interview to plot your overall, technical, and communication scores."
                    action={
                      <Button size="sm" onClick={() => setStartModal({ open: true })}>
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
                            borderRadius: "8px",
                            fontSize: "12px",
                          }}
                        />
                        <Line type="monotone" dataKey="overall_score" name="Overall" stroke="#6366f1" strokeWidth={2.2} dot={{ r: 3 }} />
                        <Line type="monotone" dataKey="technical_score" name="Technical" stroke="#10b981" strokeWidth={1.8} dot={{ r: 2.5 }} />
                        <Line type="monotone" dataKey="communication_score" name="Communication" stroke="#f59e0b" strokeWidth={1.8} dot={{ r: 2.5 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            {/* 2. Performance by Skill / Topic */}
            <Card>
              <CardHeader
                title="Performance by Skill & Topic"
                description="Average turn evaluation score grouped by question topic"
              />
              <div className="p-5">
                {data.trends.topic_performance.length === 0 ? (
                  <EmptyState
                    icon={<Target className="h-5 w-5" />}
                    title="No topic scores recorded"
                    description="Answer interview questions to see your strengths and weaknesses broken down by topic."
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
                            borderRadius: "8px",
                            fontSize: "12px",
                          }}
                        />
                        <Bar dataKey="avg_score" name="Avg Score" fill="#6366f1" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            {/* 3. Interview Activity Over Time */}
            <Card>
              <CardHeader
                title="Interview Activity Over Time"
                description="Daily mock interview sessions and questions answered"
              />
              <div className="p-5">
                {data.trends.activity_over_time.length === 0 ? (
                  <EmptyState
                    icon={<Activity className="h-5 w-5" />}
                    title="No interview activity yet"
                    description="Your daily session and question volume will appear here as you practice."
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
                            borderRadius: "8px",
                            fontSize: "12px",
                          }}
                        />
                        <Area type="monotone" dataKey="questions" name="Questions Answered" stroke="#10b981" fill="#10b981" fillOpacity={0.15} />
                        <Area type="monotone" dataKey="interviews" name="Sessions" stroke="#6366f1" fill="#6366f1" fillOpacity={0.18} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>

            {/* 4. Speech Metrics Trends */}
            <Card>
              <CardHeader
                title="Speech Metrics Trends"
                description="Speaking pace (WPM) and filler words detected per session"
              />
              <div className="p-5">
                {data.trends.speech_trends.length === 0 ? (
                  <EmptyState
                    icon={<AudioWaveform className="h-5 w-5" />}
                    title="No speech metrics yet"
                    description="Record or submit spoken interview answers to track your speaking pace and filler words."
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
                            borderRadius: "8px",
                            fontSize: "12px",
                          }}
                        />
                        <Line yAxisId="left" type="monotone" dataKey="avg_wpm" name="Speaking Pace (WPM)" stroke="#6366f1" strokeWidth={2} connectNulls />
                        <Line yAxisId="right" type="monotone" dataKey="filler_count" name="Filler Words" stroke="#f59e0b" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>
          </section>

          {/* D. Recent Interview Sessions */}
          <Card>
            <CardHeader
              title="Recent Interview Sessions"
              description="Inspect reports or replay audio recordings from past practice runs"
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-content-muted" />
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
                    <Button variant="ghost" size="sm">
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
                  description="Start a new mock interview tailored to your target role and resume."
                  action={
                    <Button size="sm" onClick={() => setStartModal({ open: true })}>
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
                      <th className="px-5 py-3">Interview / Target Role</th>
                      <th className="px-5 py-3">Date</th>
                      <th className="px-5 py-3">Duration</th>
                      <th className="px-5 py-3">Score</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc">
                    {filteredSessions.map((s) => (
                      <tr key={s.id} className="hover:bg-surface-elevated/50">
                        <td className="px-5 py-3">
                          <p className="font-medium text-content-primary">{s.title}</p>
                          <p className="text-xs text-content-muted">
                            {s.target_role} · {s.difficulty}
                          </p>
                        </td>
                        <td className="px-5 py-3 text-xs tabular-nums text-content-secondary">
                          {formatDate(s.completed_at || s.started_at)}
                        </td>
                        <td className="px-5 py-3 text-xs tabular-nums text-content-secondary">
                          {formatDuration(s.duration_s)}
                        </td>
                        <td className="px-5 py-3 tabular-nums">
                          {s.overall_score !== null ? (
                            <span className="font-semibold text-content-primary">{s.overall_score}/100</span>
                          ) : (
                            <span className="text-xs text-content-muted">Pending</span>
                          )}
                        </td>
                        <td className="px-5 py-3">
                          <Badge tone={s.status === "completed" ? "success" : "warning"}>
                            {s.status === "completed" ? "Completed" : "In Progress"}
                          </Badge>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link href={`/interviews/${s.id}`}>
                              <Button variant="secondary" size="sm">
                                {s.status === "completed" ? "View Report" : "Continue"}
                              </Button>
                            </Link>
                            {s.has_recording && (
                              <Link href={`/interviews/${s.id}#replay`}>
                                <Button variant="ghost" size="sm">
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

          {/* E. Skill Gap Analysis & F. Speech Intelligence Snapshot & G. Recent Activity */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* E. Skill Gap Analysis */}
            <Card className="lg:col-span-2">
              <CardHeader
                title="Skill Gap Analysis"
                description="Derived directly from your evaluated answers and analyzed job descriptions"
              />
              <div className="space-y-5 p-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-lg border border-borderc bg-surface-inset p-4">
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

                  <div className="rounded-lg border border-borderc bg-surface-inset p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-500">
                      Skills Requiring Improvement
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
                        Analyze a JD or finish a session to get targeted topic recommendations.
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
                  <div className="flex flex-col justify-between gap-3 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-4 sm:flex-row sm:items-center">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-400">
                        <Sparkles className="h-3.5 w-3.5" />
                        Suggested Next Practice Session
                      </div>
                      <p className="mt-1 text-sm font-medium text-content-primary">
                        {data.skill_gaps.suggested_next_session.target_role} — Focus on{" "}
                        {data.skill_gaps.suggested_next_session.focus_topic}
                      </p>
                      <p className="mt-0.5 text-xs text-content-secondary">
                        {data.skill_gaps.suggested_next_session.reason}
                      </p>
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
                      Practice Now
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            {/* F. Speech Intelligence Snapshot & G. Recent Activity */}
            <div className="space-y-4">
              <Card>
                <CardHeader
                  title="Speech Intelligence Snapshot"
                  description="Signal & transcript metrics from your recordings"
                />
                <div className="space-y-3 p-5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-content-muted">Average Speaking Pace</span>
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {data.speech_snapshot.avg_speaking_rate_wpm !== null
                        ? `${data.speech_snapshot.avg_speaking_rate_wpm} WPM`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-content-muted">Filler Words Detected</span>
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {data.speech_snapshot.total_filler_words}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-content-muted">Average Pause Duration</span>
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {data.speech_snapshot.avg_pause_s !== null ? `${data.speech_snapshot.avg_pause_s}s` : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-content-muted">Audio Quality Status</span>
                    <Badge
                      tone={
                        data.speech_snapshot.audio_quality_status === "good"
                          ? "success"
                          : data.speech_snapshot.audio_quality_status === "fair"
                          ? "warning"
                          : data.speech_snapshot.audio_quality_status === "poor"
                          ? "danger"
                          : "neutral"
                      }
                    >
                      {data.speech_snapshot.audio_quality_status === "no_audio"
                        ? "No audio yet"
                        : data.speech_snapshot.audio_quality_status}
                    </Badge>
                  </div>
                  <div className="border-t border-borderc pt-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1 text-xs text-content-muted">
                        <Gauge className="h-3.5 w-3.5" />
                        Transcription Accuracy
                      </span>
                      {data.speech_snapshot.has_verified_reference &&
                      data.speech_snapshot.transcription_accuracy_pct !== null ? (
                        <span className="font-mono text-sm font-semibold tabular-nums text-emerald-500">
                          {data.speech_snapshot.transcription_accuracy_pct}% (WER {data.speech_snapshot.avg_wer})
                        </span>
                      ) : (
                        <span className="text-xs text-content-muted">Verified reference required</span>
                      )}
                    </div>
                  </div>
                </div>
              </Card>

              <Card>
                <CardHeader title="Recent Activity" description="Actual workspace & evaluation events" />
                <div className="p-5">
                  {data.recent_activity.length === 0 ? (
                    <p className="text-xs text-content-muted">No recent events recorded yet.</p>
                  ) : (
                    <ul className="space-y-3">
                      {data.recent_activity.map((ev) => (
                        <li key={ev.id} className="flex items-start justify-between gap-2 border-b border-borderc pb-2.5 last:border-0 last:pb-0">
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
