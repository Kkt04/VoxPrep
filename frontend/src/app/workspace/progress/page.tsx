"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, LayoutGrid, ArrowDownRight, ArrowUpRight, GitCompare, LineChart as LineIcon, Minus, PlayCircle, TrendingUp } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Select, Skeleton, Tabs, ButtonLink } from "@/components/ui/Primitives";
import { interviewsApi, workspaceApi } from "@/lib/api/modules";
import { PerformanceView } from "@/components/performance/PerformanceView";
import { questionsApi, type PracticeSummary } from "@/lib/api/questions";
import { staffApi, type Performance } from "@/lib/api/staff";
import type { InterviewSessionSummary } from "@/lib/api/types";
import { cn, formatDate, formatDateTime } from "@/lib/utils";

type Progress = Awaited<ReturnType<typeof workspaceApi.progress>>;
type Comparison = Awaited<ReturnType<typeof interviewsApi.compare>>;
type Attempt = Awaited<ReturnType<typeof interviewsApi.questionHistory>>[number];

const TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-card)",
  borderColor: "var(--border-color)",
  borderRadius: "12px",
  fontSize: "12px",
};
const AXIS = { fontSize: 11, fill: "var(--text-muted)" };

const RUBRIC_LABELS: Record<string, string> = {
  technical_correctness: "Technical correctness",
  relevance: "Relevance",
  completeness: "Completeness",
  conceptual_understanding: "Conceptual understanding",
  logical_reasoning: "Logical reasoning",
  problem_solving: "Problem solving",
  explanation_quality: "Explanation quality",
  communication_clarity: "Communication clarity",
};

export default function ProgressPage() {
  const [tab, setTab] = useState("overview");
  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content-primary">My Progress</h1>
            <p className="mt-1 text-xs text-content-muted">
              Every number here is calculated from your evaluated interview answers and practice attempts. Content and speech delivery are tracked separately.
            </p>
          </div>
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: "overview", label: "Overview", icon: <LayoutGrid className="h-3.5 w-3.5" /> },
              { id: "trends", label: "Trends", icon: <LineIcon className="h-3.5 w-3.5" /> },
              { id: "compare", label: "Compare interviews", icon: <GitCompare className="h-3.5 w-3.5" /> },
              { id: "attempts", label: "Question attempts", icon: <TrendingUp className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>
        {tab === "overview" && <OverviewTab />}
        {tab === "trends" && <TrendsTab />}
        {tab === "compare" && <CompareTab />}
        {tab === "attempts" && <AttemptsTab />}
      </div>
    </AppShell>
  );
}

function OverviewTab() {
  const [perf, setPerf] = useState<Performance | null>(null);
  const [practice, setPractice] = useState<PracticeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, s] = await Promise.all([staffApi.myPerformance(), questionsApi.summary()]);
      setPerf(p);
      setPractice(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your performance");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (loading)
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  if (error || !perf) return <ErrorState message={error ?? "No data"} onRetry={load} />;
  return (
    <div className="space-y-5">
      <PerformanceView perf={perf} subject="you" />
      <Card>
        <CardHeader
          title="Recent practice"
          description={practice?.total_attempts ? `${practice.total_attempts} answers across ${practice.questions_attempted} questions` : "Your latest practice answers"}
          action={
            <ButtonLink href="/workspace/question-bank" size="sm" variant="secondary">
              Practice questions
            </ButtonLink>
          }
        />
        {!practice?.recent.length ? (
          <div className="p-5">
            <EmptyState icon={<BookOpen className="h-5 w-5" />} title="No practice yet" description="Pick a question, answer it, and your feedback history shows up here." />
          </div>
        ) : (
          <ul className="divide-y divide-borderc">
            {practice.recent.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/workspace/question-bank?question=${a.question_id}`}
                  className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-content-primary">{a.question_text}</p>
                    <p className="text-xs text-content-muted">
                      {a.topic} · {a.difficulty} · {formatDateTime(a.created_at)}
                    </p>
                  </div>
                  <Badge tone={a.overall_score >= 75 ? "success" : a.overall_score >= 55 ? "accent" : "warning"}>{Math.round(a.overall_score)}/100</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function TrendsTab() {
  const [data, setData] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await workspaceApi.progress());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load progress");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (loading)
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-72" />
        ))}
      </div>
    );
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const { overview, trends, skill_gaps, speech_snapshot } = data;
  if (overview.completed_interviews === 0 && overview.questions_answered === 0) {
    return (
      <EmptyState
        icon={<TrendingUp className="h-5 w-5" />}
        title="No evaluated answers yet"
        description="Complete a mock interview to start tracking scores, topics and speech delivery over time."
        action={
          <ButtonLink href="/interviews">Go to Mock Interviews</ButtonLink>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Completed interviews" value={String(overview.completed_interviews)} />
        <Kpi label="Questions answered" value={String(overview.questions_answered)} />
        <Kpi label="Avg technical (content)" value={overview.avg_technical_score != null ? `${overview.avg_technical_score}` : "—"} />
        <Kpi label="Avg communication (delivery)" value={overview.avg_communication_score != null ? `${overview.avg_communication_score}` : "—"} />
        <Kpi
          label="vs previous interview"
          value={overview.improvement_vs_previous != null ? `${overview.improvement_vs_previous > 0 ? "+" : ""}${overview.improvement_vs_previous}` : "—"}
          tone={overview.improvement_vs_previous == null ? undefined : overview.improvement_vs_previous >= 0 ? "up" : "down"}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Technical vs communication over time" description="Per completed interview, 0–100" empty={trends.score_trend.length === 0}>
          <LineChart data={trends.score_trend}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
            <XAxis dataKey="label" tick={AXIS} />
            <YAxis domain={[0, 100]} tick={AXIS} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line type="monotone" dataKey="technical_score" name="Technical (content)" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 3 }} />
            <Line type="monotone" dataKey="communication_score" name="Communication (delivery)" stroke="var(--chart-2)" strokeWidth={2} dot={{ r: 3 }} />
          </LineChart>
        </ChartCard>

        <ChartCard title="Topic-wise performance" description="Average answer score per topic" empty={trends.topic_performance.length === 0}>
          <BarChart data={trends.topic_performance} layout="vertical" margin={{ left: 16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
            <XAxis type="number" domain={[0, 100]} tick={AXIS} />
            <YAxis type="category" dataKey="topic" width={110} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Bar dataKey="avg_score" name="Avg score" fill="var(--chart-1)" radius={[0, 6, 6, 0]} />
          </BarChart>
        </ChartCard>

        <ChartCard title="Speech delivery trend" description="Speaking pace (WPM) and filler words per interview" empty={trends.speech_trends.length === 0}>
          <LineChart data={trends.speech_trends}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
            <XAxis dataKey="label" tick={AXIS} />
            <YAxis yAxisId="l" tick={AXIS} />
            <YAxis yAxisId="r" orientation="right" allowDecimals={false} tick={AXIS} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line yAxisId="l" type="monotone" dataKey="avg_wpm" name="WPM" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 3 }} connectNulls />
            <Line yAxisId="r" type="monotone" dataKey="filler_count" name="Filler words" stroke="var(--chart-3)" strokeWidth={2} dot={{ r: 3 }} />
          </LineChart>
        </ChartCard>

        <ChartCard title="Preparation activity" description="Interviews and questions per day" empty={trends.activity_over_time.length === 0}>
          <AreaChart data={trends.activity_over_time}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
            <XAxis dataKey="date" tick={AXIS} />
            <YAxis allowDecimals={false} tick={AXIS} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Area type="monotone" dataKey="questions" name="Questions" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.15} />
            <Area type="monotone" dataKey="interviews" name="Interviews" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.15} />
          </AreaChart>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Weakness recurrence" description="Concepts missed across multiple answers" />
          <div className="p-5">
            {skill_gaps.frequent_missing_concepts.length === 0 ? (
              <p className="text-xs text-content-muted">No recurring missing concepts yet.</p>
            ) : (
              <ul className="space-y-2">
                {skill_gaps.frequent_missing_concepts.map((c) => (
                  <li key={c.concept} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-content-secondary">{c.concept}</span>
                    <Badge tone={c.count >= 3 ? "danger" : "warning"}>missed {c.count}×</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Strongest & weakest topics" />
          <div className="space-y-3 p-5 text-xs">
            {skill_gaps.strongest_skills.slice(0, 3).map((s) => (
              <div key={s.topic} className="flex justify-between">
                <span className="text-content-secondary">{s.topic}</span>
                <span className="font-mono text-success-ink">{s.avg_score}</span>
              </div>
            ))}
            <div className="border-t border-borderc" />
            {skill_gaps.weakest_skills.slice(0, 3).map((s) => (
              <div key={s.topic} className="flex justify-between">
                <span className="text-content-secondary">{s.topic}</span>
                <span className="font-mono text-warning-ink">{s.avg_score}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Speech snapshot" description="Averaged across recorded answers" />
          <div className="space-y-2 p-5 text-xs">
            <Row label="Speaking pace" value={speech_snapshot.avg_speaking_rate_wpm != null ? `${speech_snapshot.avg_speaking_rate_wpm} WPM` : "—"} />
            <Row label="Filler words (total)" value={String(speech_snapshot.total_filler_words)} />
            <Row label="Avg pause" value={speech_snapshot.avg_pause_s != null ? `${speech_snapshot.avg_pause_s}s` : "—"} />
            <Row label="Audio quality" value={speech_snapshot.audio_quality_status} />
            <Row
              label="Transcription accuracy"
              value={speech_snapshot.has_verified_reference && speech_snapshot.transcription_accuracy_pct != null ? `${speech_snapshot.transcription_accuracy_pct}%` : "Needs a verified reference"}
            />
          </div>
        </Card>
      </div>
    </div>
  );
}

function CompareTab() {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<InterviewSessionSummary[]>([]);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [result, setResult] = useState<Comparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await interviewsApi.list({ status: "completed", sort: "oldest", page_size: 100 });
      setSessions(res.items);
      if (res.items.length >= 2) {
        setA(String(res.items[res.items.length - 2].id));
        setB(String(res.items[res.items.length - 1].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load interviews");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async () => {
    if (!a || !b || a === b) {
      toast("error", "Pick two different interviews");
      return;
    }
    setComparing(true);
    try {
      setResult(await interviewsApi.compare(Number(a), Number(b)));
    } catch (err) {
      toast("error", "Comparison failed", err instanceof Error ? err.message : "Could not compare");
    } finally {
      setComparing(false);
    }
  };

  useEffect(() => {
    if (a && b && a !== b) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, b]);

  if (loading) return <Skeleton className="h-80" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (sessions.length < 2)
    return (
      <EmptyState
        icon={<GitCompare className="h-5 w-5" />}
        title="Need at least two completed interviews"
        description={`You have ${sessions.length} completed interview${sessions.length === 1 ? "" : "s"}. Complete another to compare performance.`}
      />
    );

  const label = (s: InterviewSessionSummary) => `#${s.id} · ${s.title} · ${formatDate(s.started_at)}`;
  const metricRows: Array<{ key: string; label: string; a: number | null; b: number | null; higherBetter: boolean; unit?: string }> = result
    ? [
        ...Object.keys(RUBRIC_LABELS).map((k) => ({
          key: k,
          label: RUBRIC_LABELS[k],
          a: result.session_a.rubric_averages[k] ?? null,
          b: result.session_b.rubric_averages[k] ?? null,
          higherBetter: true,
        })),
        { key: "wpm", label: "Speaking pace (WPM)", a: result.session_a.avg_wpm, b: result.session_b.avg_wpm, higherBetter: true, unit: "" },
        { key: "fillers", label: "Filler words (total)", a: result.session_a.total_fillers, b: result.session_b.total_fillers, higherBetter: false },
        { key: "pause", label: "Average pause (s)", a: result.session_a.avg_pause_s, b: result.session_b.avg_pause_s, higherBetter: false },
      ]
    : [];

  return (
    <div className="space-y-4">
      <Card className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div>
          <label htmlFor="cmp-a" className="mb-1 block text-[11px] font-medium text-content-muted">
            Earlier interview (A)
          </label>
          <Select id="cmp-a" value={a} onChange={(e) => setA(e.target.value)}>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="cmp-b" className="mb-1 block text-[11px] font-medium text-content-muted">
            Later interview (B)
          </label>
          <Select id="cmp-b" value={b} onChange={(e) => setB(e.target.value)}>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </Select>
        </div>
        <Button onClick={run} loading={comparing}>
          <GitCompare className="h-4 w-4" /> Compare
        </Button>
      </Card>

      {result && (
        <>
          {!result.rubric_compatible && (
            <div className="rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-content-secondary">
              <span className="font-semibold text-content-primary">Different rubric versions. </span>
              {result.compatibility_note} Overall deltas are hidden. Compare individual dimensions with care.
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <DeltaCard
              label="Technical score (content)"
              a={result.session_a.technical_score}
              b={result.session_b.technical_score}
              delta={result.rubric_compatible ? result.deltas.technical_score : null}
              higherBetter
            />
            <DeltaCard
              label="Communication score (delivery)"
              a={result.session_a.communication_score}
              b={result.session_b.communication_score}
              delta={result.rubric_compatible ? result.deltas.communication_score : null}
              higherBetter
            />
            <DeltaCard
              label="Filler words"
              a={result.session_a.total_fillers}
              b={result.session_b.total_fillers}
              delta={result.deltas.fillers}
              higherBetter={false}
            />
          </div>
          <Card>
            <CardHeader title="Dimension-by-dimension" description="Rubric dimensions are 0–10 averages over answered questions" />
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-borderc text-left text-[11px] text-content-muted">
                    <th className="px-5 py-2.5 font-medium">Metric</th>
                    <th className="px-3 py-2.5 text-right font-medium">A · #{result.session_a.id}</th>
                    <th className="px-3 py-2.5 text-right font-medium">B · #{result.session_b.id}</th>
                    <th className="px-5 py-2.5 text-right font-medium">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc">
                  {metricRows.map((r) => (
                    <tr key={r.key}>
                      <td className="px-5 py-2.5 text-content-secondary">{r.label}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.a ?? "—"}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.b ?? "—"}</td>
                      <td className="px-5 py-2.5 text-right">
                        <DeltaChip delta={r.a != null && r.b != null ? Math.round((r.b - r.a) * 100) / 100 : null} higherBetter={r.higherBetter} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function AttemptsTab() {
  const [rows, setRows] = useState<Attempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [query, setQuery] = useState("");

  const load = useCallback(async (t?: string) => {
    setLoading(true);
    setError(null);
    try {
      setRows(await interviewsApi.questionHistory(t || undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load attempt history");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // Group repeated attempts of the same question (normalized text) or, failing that, same topic.
  const groups = useMemo(() => {
    const byQ = new Map<string, Attempt[]>();
    rows.forEach((r) => {
      const k = r.question_text.trim().toLowerCase();
      byQ.set(k, [...(byQ.get(k) || []), r]);
    });
    const q = query.trim().toLowerCase();
    return Array.from(byQ.values())
      .filter((g) => !q || g[0].question_text.toLowerCase().includes(q) || g[0].topic.toLowerCase().includes(q))
      .sort((x, y) => y.length - x.length);
  }, [rows, query]);

  const repeated = groups.filter((g) => g.length > 1);
  const single = groups.filter((g) => g.length === 1);

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[200px] flex-1">
          <label htmlFor="att-q" className="mb-1 block text-[11px] font-medium text-content-muted">
            Search questions
          </label>
          <Input id="att-q" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. index, closures" />
        </div>
        <div className="w-48">
          <label htmlFor="att-t" className="mb-1 block text-[11px] font-medium text-content-muted">
            Topic filter (server)
          </label>
          <Input id="att-t" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. PostgreSQL" />
        </div>
        <Button variant="secondary" onClick={() => load(topic)}>
          Apply
        </Button>
      </Card>

      {loading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={error} onRetry={() => load(topic)} />
      ) : groups.length === 0 ? (
        <EmptyState icon={<TrendingUp className="h-5 w-5" />} title="No answered questions found" description="Answer interview questions to build attempt history." />
      ) : (
        <>
          <Card>
            <CardHeader
              title={`Repeated questions (${repeated.length})`}
              description="Same question answered more than once: first attempt vs latest attempt"
            />
            {repeated.length === 0 ? (
              <p className="p-5 text-xs text-content-muted">
                No question has been attempted twice yet. Re-practice a question from the Question Bank or a revision bookmark to see improvement here.
              </p>
            ) : (
              <ul className="divide-y divide-borderc">
                {repeated.map((g) => {
                  const first = g[0];
                  const last = g[g.length - 1];
                  const delta = first.technical_score != null && last.technical_score != null ? Math.round((last.technical_score - first.technical_score) * 10) / 10 : null;
                  return (
                    <li key={first.turn_id} className="px-5 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-content-primary">{first.question_text}</p>
                          <p className="mt-0.5 text-[11px] text-content-muted">
                            {first.topic} · {g.length} attempts
                          </p>
                        </div>
                        <DeltaChip delta={delta} higherBetter />
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <AttemptCard title="First attempt" a={first} />
                        <AttemptCard title="Latest attempt" a={last} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title={`All other answered questions (${single.length})`} />
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-borderc text-left text-[11px] text-content-muted">
                    <th className="px-5 py-2.5 font-medium">Question</th>
                    <th className="px-3 py-2.5 font-medium">Topic</th>
                    <th className="px-3 py-2.5 text-right font-medium">Technical</th>
                    <th className="px-3 py-2.5 text-right font-medium">Delivery</th>
                    <th className="px-5 py-2.5 text-right font-medium">Replay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc">
                  {single.slice(0, 50).map(([r]) => (
                    <tr key={r.turn_id}>
                      <td className="max-w-md truncate px-5 py-2.5 text-content-secondary" title={r.question_text}>
                        {r.question_text}
                      </td>
                      <td className="px-3 py-2.5 text-content-muted">{r.topic}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{r.technical_score ?? "—"}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{r.communication_score ?? "—"}</td>
                      <td className="px-5 py-2.5 text-right">
                        <Link href={`/interviews/${r.session_id}?turn=${r.turn_id}`} className="text-primary-ink hover:underline">
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function AttemptCard({ title, a }: { title: string; a: Attempt }) {
  return (
    <div className="rounded-xl border border-borderc bg-surface-inset p-3 text-xs">
      <div className="flex items-center justify-between">
        <p className="font-semibold text-content-primary">{title}</p>
        <Link href={`/interviews/${a.session_id}?turn=${a.turn_id}`} className="inline-flex items-center gap-1 text-[11px] text-primary-ink hover:underline">
          <PlayCircle className="h-3.5 w-3.5" /> {a.has_audio ? "Replay" : "Open"}
        </Link>
      </div>
      <p className="mt-0.5 text-[11px] text-content-muted">{formatDateTime(a.answered_at)} · {a.session_title}</p>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
        <Row label="Technical" value={a.technical_score ?? "—"} />
        <Row label="Delivery" value={a.communication_score ?? "—"} />
        <Row label="Completeness" value={a.rubric_scores?.completeness ?? "—"} />
        <Row label="Explanation" value={a.rubric_scores?.explanation_quality ?? "—"} />
        <Row label="WPM" value={a.speaking_rate_wpm ?? "—"} />
        <Row label="Fillers" value={a.filler_count} />
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-content-muted">{label}</span>
      <span className="font-mono tabular-nums text-content-primary">{value}</span>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <Card className="p-4">
      <p className="text-[11px] text-content-muted">{label}</p>
      <p
        className={cn(
          "mt-1 font-mono text-xl font-semibold tabular-nums",
          tone === "up" ? "text-success-ink" : tone === "down" ? "text-danger" : "text-content-primary"
        )}
      >
        {value}
      </p>
    </Card>
  );
}

function ChartCard({ title, description, empty, children }: { title: string; description: string; empty: boolean; children: React.ReactElement }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <div className="h-64 p-4">
        {empty ? (
          <p className="flex h-full items-center justify-center text-xs text-content-muted">Not enough data yet.</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {children}
          </ResponsiveContainer>
        )}
      </div>
    </Card>
  );
}

function DeltaChip({ delta, higherBetter }: { delta: number | null; higherBetter: boolean }) {
  if (delta == null) return <span className="text-[11px] text-content-muted">—</span>;
  const good = delta === 0 ? null : higherBetter ? delta > 0 : delta < 0;
  const Icon = delta === 0 ? Minus : delta > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 font-mono text-xs tabular-nums",
        good == null ? "text-content-muted" : good ? "text-success-ink" : "text-danger"
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {delta > 0 ? "+" : ""}
      {delta}
    </span>
  );
}

function DeltaCard({
  label,
  a,
  b,
  delta,
  higherBetter,
}: {
  label: string;
  a: number | null;
  b: number | null;
  delta: number | null;
  higherBetter: boolean;
}) {
  return (
    <Card className="p-4">
      <p className="text-[11px] text-content-muted">{label}</p>
      <div className="mt-1 flex items-baseline justify-between">
        <p className="text-lg tabular-nums text-content-primary">
          {a ?? "—"} <span className="text-content-muted">→</span> {b ?? "—"}
        </p>
        <DeltaChip delta={delta} higherBetter={higherBetter} />
      </div>
    </Card>
  );
}
