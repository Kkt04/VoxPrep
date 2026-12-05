"use client";

/**
 * Performance built from real records only (completed interviews + practice attempts). Every chart has an honest
 * empty state; nothing is estimated. Series colors come from the validated `--series-*` tokens (theme.css).
 */
import React, { useState } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Brain,
  LineChart as LineIcon,
  MessageSquare,
  Minus,
  Target,
  Trophy,
  Video,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui/Primitives";
import type { Performance, ScorePoint } from "@/lib/api/staff";
import { cn, formatDate } from "@/lib/utils";

const AXIS = { fontSize: 11, fill: "var(--text-muted)" };

/** Fixed order, matched to the validated adjacency (plum, amber, teal, slate blue). */
const SERIES = [
  { key: "overall", label: "Overall", color: "var(--series-1)" },
  { key: "communication", label: "Communication", color: "var(--series-2)" },
  { key: "problem_solving", label: "Problem solving", color: "var(--series-3)" },
  { key: "technical", label: "Technical", color: "var(--series-4)" },
] as const;

const KIND_LABEL: Record<ScorePoint["kind"], string> = {
  mock_interview: "Mock interview",
  video_interview: "AI video interview",
  practice: "Practice",
};

function Tip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload as { title?: string; kind?: string } | undefined;
  return (
    <div className="rounded-xl border border-borderc bg-surface-card px-3 py-2 text-xs shadow-pop">
      <p className="font-semibold text-content-primary">{label}</p>
      {row?.title && <p className="mb-1 text-content-muted">{row.kind ? `${row.kind} · ` : ""}{row.title}</p>}
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-content-secondary">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          {p.name}: <span className="font-semibold tabular-nums text-content-primary">{p.value ?? "—"}</span>
        </p>
      ))}
    </div>
  );
}

function Legend({ items, on, onToggle }: { items: ReadonlyArray<{ key: string; label: string; color: string }>; on?: Record<string, boolean>; onToggle?: (k: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Legend">
      {items.map((i) => {
        const active = on ? on[i.key] : true;
        const inner = (
          <>
            <span className="h-2 w-2 rounded-full" style={{ background: active ? i.color : "rgb(var(--c-border-strong))" }} />
            {i.label}
          </>
        );
        return onToggle ? (
          <button
            key={i.key}
            type="button"
            aria-pressed={active}
            onClick={() => onToggle(i.key)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
              active ? "border-borderc-control bg-surface-card text-content-primary" : "border-borderc-strong text-content-faint line-through"
            )}
          >
            {inner}
          </button>
        ) : (
          <span key={i.key} className="inline-flex items-center gap-1.5 px-1 text-[11px] font-medium text-content-secondary">
            {inner}
          </span>
        );
      })}
    </div>
  );
}

function Tile({ label, value, sub, icon }: { label: string; value: string; sub?: string; icon: React.ReactNode }) {
  return (
    <div className="rounded-card border border-borderc bg-surface-card p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.8125rem] font-medium text-content-muted">{label}</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink">{icon}</span>
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-content-primary">{value}</p>
      {sub && <p className="mt-1 text-xs leading-5 text-content-muted">{sub}</p>}
    </div>
  );
}

const fmt = (v: number | null | undefined, suffix = "") => (v === null || v === undefined ? "—" : `${Math.round(v * 10) / 10}${suffix}`);

export function PerformanceView({ perf, subject }: { perf: Performance; subject: "you" | "candidate" }) {
  const you = subject === "you";
  const [on, setOn] = useState<Record<string, boolean>>({ overall: true, technical: true, communication: true, problem_solving: true });
  const t = perf.totals;
  const completed = t.mock_interviews_completed + t.video_interviews_completed;

  const series = perf.interview_series.map((p) => ({
    date: formatDate(p.date),
    title: p.label,
    kind: KIND_LABEL[p.kind],
    overall: p.overall,
    technical: p.technical,
    communication: p.communication,
    problem_solving: p.problem_solving,
  }));
  const practice = perf.practice_series.map((p, i) => ({ n: `#${i + 1}`, date: formatDate(p.date), title: p.label, kind: "Practice", score: p.overall }));
  const skills = SERIES.map((s) => ({ key: s.key, label: s.label, color: s.color, value: perf.averages[s.key] })).filter((s) => s.value !== null);
  const topics = perf.topics.slice(0, 12);
  const strongest = perf.strongest_topic?.topic;
  const weakest = perf.weakest_topic?.topic;

  const TrendIcon = perf.trend.status === "improving" ? ArrowUpRight : perf.trend.status === "declining" ? ArrowDownRight : Minus;

  return (
    <div className="perf-viz space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile
          label="Interviews completed"
          value={String(completed)}
          sub={`${t.mock_interviews_completed} mock · ${t.video_interviews_completed} video${t.interviews_in_progress ? ` · ${t.interviews_in_progress} in progress` : ""}`}
          icon={<Video className="h-4 w-4" />}
        />
        <Tile label="Practice attempts" value={String(t.practice_attempts)} sub={`${t.questions_practised} question${t.questions_practised === 1 ? "" : "s"} practised`} icon={<BookOpen className="h-4 w-4" />} />
        <Tile label="Average interview score" value={fmt(perf.averages.overall)} sub={perf.averages.overall === null ? "No scored interview yet" : "Across completed interviews"} icon={<Target className="h-4 w-4" />} />
        <Tile
          label="Latest interview"
          value={fmt(perf.latest?.overall)}
          sub={perf.latest ? `${KIND_LABEL[perf.latest.kind]} · ${formatDate(perf.latest.date)}` : "No completed interview yet"}
          icon={<Trophy className="h-4 w-4" />}
        />
        <Tile label="Technical" value={fmt(perf.averages.technical)} icon={<Brain className="h-4 w-4" />} />
        <Tile label="Communication" value={fmt(perf.averages.communication)} icon={<MessageSquare className="h-4 w-4" />} />
        <Tile label="Problem solving" value={fmt(perf.averages.problem_solving)} icon={<Activity className="h-4 w-4" />} />
        <Tile label="Practice average" value={fmt(perf.averages.practice_overall)} sub={t.practice_attempts ? "Across practice answers" : "No practice yet"} icon={<LineIcon className="h-4 w-4" />} />
      </div>

      <Card>
        <div className="flex flex-wrap items-start gap-3 p-5">
          <span
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]",
              perf.trend.status === "improving" && "bg-success-soft text-success-ink",
              perf.trend.status === "declining" && "bg-danger-soft text-danger-ink",
              (perf.trend.status === "steady" || perf.trend.status === "insufficient_history") && "bg-surface-elevated text-content-secondary"
            )}
          >
            <TrendIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-content-primary">
              {perf.trend.status === "insufficient_history"
                ? "Not enough history for a trend yet"
                : perf.trend.status === "improving"
                  ? "Improving"
                  : perf.trend.status === "declining"
                    ? "Declining"
                    : "Steady"}
              {perf.trend.delta !== null && <Badge tone={perf.trend.delta >= 0 ? "success" : "danger"}>{perf.trend.delta >= 0 ? `+${perf.trend.delta}` : perf.trend.delta} pts</Badge>}
            </p>
            <p className="mt-0.5 text-[0.8125rem] leading-5 text-content-muted">
              {perf.trend.message}
              {perf.trend.status === "insufficient_history" &&
                (you ? " Complete another interview and this will compare your earlier and recent scores." : " The trend appears once the candidate has completed more interviews.")}
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Score progression"
          description="Each point is a completed interview (0–100). Click a legend item to hide a series."
          action={series.length ? <Legend items={SERIES} on={on} onToggle={(k) => setOn((o) => ({ ...o, [k]: !o[k] }))} /> : undefined}
        />
        <div className="p-5">
          {series.length === 0 ? (
            <EmptyState
              icon={<LineIcon className="h-5 w-5" />}
              title="No completed interviews yet"
              description={you ? "Finish a mock or AI video interview to start your score history." : "This candidate hasn't completed an interview yet."}
            />
          ) : (
            <>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={AXIS} tickLine={false} axisLine={false} width={32} />
                    <Tooltip content={<Tip />} cursor={{ stroke: "var(--border-strong)", strokeDasharray: "4 4" }} />
                    {SERIES.filter((s) => on[s.key]).map((s) => (
                      <Line
                        key={s.key}
                        type="monotone"
                        dataKey={s.key}
                        name={s.label}
                        stroke={s.color}
                        strokeWidth={s.key === "overall" ? 2.5 : 2}
                        dot={{ r: 4, strokeWidth: 2, stroke: "rgb(var(--c-card))", fill: s.color }}
                        activeDot={{ r: 6, strokeWidth: 2, stroke: "rgb(var(--c-card))" }}
                        connectNulls
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-3 text-xs">
                <summary className="cursor-pointer select-none text-content-muted hover:text-content-primary">Show as table</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="text-content-muted">
                      <tr>
                        <th className="py-1 pr-3 font-medium">Date</th>
                        <th className="py-1 pr-3 font-medium">Interview</th>
                        {SERIES.map((s) => (
                          <th key={s.key} className="py-1 pr-3 font-medium">
                            {s.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="text-content-secondary">
                      {series.map((r, i) => (
                        <tr key={i} className="border-t border-borderc">
                          <td className="py-1 pr-3">{r.date}</td>
                          <td className="py-1 pr-3">{r.kind} · {r.title}</td>
                          {SERIES.map((s) => (
                            <td key={s.key} className="py-1 pr-3 tabular-nums">
                              {fmt(r[s.key])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Skill averages" description="Mean across completed interviews (0–100)" />
          <div className="p-5">
            {skills.length === 0 ? (
              <EmptyState icon={<Target className="h-5 w-5" />} title="No skill scores yet" description="Skill averages appear after the first completed interview." />
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={skills} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
                    <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={AXIS} tickLine={false} axisLine={false} width={32} />
                    <Tooltip content={<Tip />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                    <Bar dataKey="value" name="Average" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      {skills.map((s) => (
                        <Cell key={s.key} fill={s.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Topics"
            description="Average score per topic from interview answers and practice"
            action={
              strongest && weakest ? (
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="success">Strongest: {strongest}</Badge>
                  <Badge tone="warning">Weakest: {weakest}</Badge>
                </div>
              ) : undefined
            }
          />
          <div className="p-5">
            {topics.length === 0 ? (
              <EmptyState icon={<BookOpen className="h-5 w-5" />} title="No topic results yet" description="Topic scores come from answered interview questions and practice attempts." />
            ) : (
              <>
                <div className="w-full" style={{ height: Math.max(140, topics.length * 30 + 30) }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topics} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap={4}>
                      <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
                      <XAxis type="number" domain={[0, 100]} tick={AXIS} tickLine={false} axisLine={false} />
                      <YAxis type="category" dataKey="topic" width={110} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} tickLine={false} axisLine={false} />
                      <Tooltip content={<Tip />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                      <Bar dataKey="avg_score" name="Average" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                        {topics.map((tp) => (
                          <Cell key={tp.topic} fill="var(--series-1)" fillOpacity={tp.topic === strongest || tp.topic === weakest ? 1 : 0.45} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {topics.length < 2 && <p className="mt-2 text-xs text-content-muted">Strongest and weakest topics are shown once there are results for at least two topics.</p>}
              </>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Practice progression" description="Score of each practice answer, in order" />
          <div className="p-5">
            {practice.length === 0 ? (
              <EmptyState icon={<BookOpen className="h-5 w-5" />} title="No practice answers yet" description={you ? "Answer a question in Practice Questions to see it here." : "This candidate hasn't practised any questions yet."} />
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={practice} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="n" tick={AXIS} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={AXIS} tickLine={false} axisLine={false} width={32} />
                    <Tooltip content={<Tip />} cursor={{ stroke: "var(--border-strong)", strokeDasharray: "4 4" }} />
                    <Line type="monotone" dataKey="score" name="Score" stroke="var(--series-1)" strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: "rgb(var(--c-card))", fill: "var(--series-1)" }} activeDot={{ r: 6 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Practice by difficulty" description="Average practice score per difficulty level" />
          <div className="p-5">
            {perf.practice_by_difficulty.length === 0 ? (
              <EmptyState icon={<Target className="h-5 w-5" />} title="No practice answers yet" description="Results by difficulty appear after the first practice answer." />
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={["easy", "intermediate", "hard"].map((d) => perf.practice_by_difficulty.find((x) => x.difficulty === d)).filter(Boolean)}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                    barCategoryGap="35%"
                  >
                    <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="difficulty" tick={AXIS} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={AXIS} tickLine={false} axisLine={false} width={32} />
                    <Tooltip content={<Tip />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                    <Bar dataKey="avg_score" name="Average" fill="var(--series-1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
