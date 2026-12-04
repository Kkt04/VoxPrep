"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3, CheckCircle2, Download, Gauge, Users } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { MetricLink, useLoad } from "@/components/staff/StaffParts";
import { Button, Card, CardHeader, EmptyState, ErrorState, Input, PageHeader, Skeleton } from "@/components/ui/Primitives";
import { saveBlob, staffApi } from "@/lib/api/staff";

export default function ReportsPage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Reports />
      </Suspense>
    </AppShell>
  );
}

function Tip({ active, payload, label, unit = "" }: TooltipProps<number, string> & { unit?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-borderc bg-surface-card px-3 py-2 text-xs shadow-pop">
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
const axis = { tick: { fontSize: 11, fill: "var(--text-muted)" }, tickLine: false, axisLine: false } as const;

function Reports() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const filters = { from: params.get("from") ?? "", to: params.get("to") ?? "", role: params.get("role") ?? "" };
  const [draft, setDraft] = useState(filters);
  const [exporting, setExporting] = useState(false);
  const { data, error, loading, reload } = useLoad(() => staffApi.reports(filters), [filters.from, filters.to, filters.role]);

  const apply = (f: typeof filters) => {
    const next = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => v && next.set(k, v));
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await staffApi.reportsCsv(filters), `voxprep-interviews${filters.from ? `-${filters.from}` : ""}${filters.to ? `-to-${filters.to}` : ""}.csv`);
    } catch (e) {
      toast("error", "Export failed", e instanceof Error ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports & Analytics"
        description="Computed from completed interviews and practice answers in your scope. Nothing here is estimated."
        actions={
          <Button variant="secondary" onClick={exportCsv} loading={exporting} disabled={!data?.sessions}>
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        }
      />
      <Card className="p-4">
        <form
          className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <label className="text-xs text-content-muted">
            From
            <Input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className="mt-1" />
          </label>
          <label className="text-xs text-content-muted">
            To
            <Input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className="mt-1" />
          </label>
          <label className="text-xs text-content-muted">
            Target role contains
            <Input value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })} placeholder="e.g. Backend" className="mt-1" />
          </label>
          <div className="flex gap-2">
            <Button type="submit">Apply</Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const empty = { from: "", to: "", role: "" };
                setDraft(empty);
                apply(empty);
              }}
            >
              Clear
            </Button>
          </div>
        </form>
      </Card>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading || !data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
          <Skeleton className="col-span-2 h-72 lg:col-span-4" />
        </div>
      ) : data.sessions === 0 && data.practice_attempts === 0 ? (
        <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="No data in this range" description="There are no interviews or practice answers for these filters yet." />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <MetricLink label="Candidates" value={data.candidates} sub="In scope" href="/admin/candidates" icon={<Users className="h-4 w-4" />} />
            <MetricLink label="Interviews" value={data.sessions} sub={`${data.practice_attempts} practice answers`} href="/admin/interviews" icon={<BarChart3 className="h-4 w-4" />} />
            <MetricLink label="Completion rate" value={data.completion_rate === null ? "—" : `${data.completion_rate}%`} sub="Started → finished" href="/admin/interviews?status=in_progress" icon={<CheckCircle2 className="h-4 w-4" />} />
            <MetricLink
              label="Average score"
              value={data.averages.overall ?? "—"}
              sub={`Technical ${data.averages.technical ?? "—"} · Communication ${data.averages.communication ?? "—"}`}
              href="/admin/interviews?status=completed"
              icon={<Gauge className="h-4 w-4" />}
            />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Weekly interview activity" description="Started vs completed, with average score" />
              <div className="h-64 p-4">
                {data.weekly.length < 2 ? (
                  <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="Not enough weeks to chart" description="A trend needs interviews in at least two different weeks." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.weekly}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                      <XAxis dataKey="week" {...axis} />
                      <YAxis yAxisId="n" allowDecimals={false} {...axis} width={28} />
                      <YAxis yAxisId="s" orientation="right" domain={[0, 100]} {...axis} width={32} />
                      <Tooltip content={<Tip />} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line yAxisId="n" dataKey="started" name="Started" stroke="var(--chart-1)" strokeWidth={2.2} dot={{ r: 3 }} />
                      <Line yAxisId="n" dataKey="completed" name="Completed" stroke="var(--chart-2)" strokeWidth={2.2} dot={{ r: 3 }} />
                      <Line yAxisId="s" dataKey="avg_score" name="Avg score" stroke="var(--chart-3)" strokeWidth={2} strokeDasharray="5 4" connectNulls dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="By interview type" description="Sessions, completions and average score" />
              <div className="h-64 p-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.by_type.map((t) => ({ ...t, label: t.kind === "mock_interview" ? "Mock" : "AI video" }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="label" {...axis} />
                    <YAxis allowDecimals={false} {...axis} width={28} />
                    <Tooltip content={<Tip />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="sessions" name="Sessions" fill="var(--chart-1)" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="completed" name="Completed" fill="var(--chart-2)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <CardHeader title="Skill / topic results" description="Average score per topic from interview answers and practice" />
              <div className="p-4" style={{ height: Math.max(220, data.topics.length * 30 + 40) }}>
                {data.topics.length === 0 ? (
                  <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="No scored answers" description="Topic results appear once answers are evaluated." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.topics} layout="vertical" margin={{ left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" horizontal={false} />
                      <XAxis type="number" domain={[0, 100]} {...axis} />
                      <YAxis type="category" dataKey="key" width={130} {...axis} />
                      <Tooltip content={<Tip unit="/100" />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                      <Bar dataKey="avg_score" name="Avg score" radius={[0, 6, 6, 0]}>
                        {data.topics.map((t) => (
                          <Cell key={t.key} fill={t.avg_score < 60 ? "var(--chart-3)" : "var(--chart-1)"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Question difficulty analysis" description="Average score by difficulty (interview turns + practice)" />
              <div className="h-64 p-4">
                {data.difficulty.length === 0 ? (
                  <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="No scored answers" description="Difficulty results appear once answers are evaluated." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.difficulty}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                      <XAxis dataKey="key" {...axis} />
                      <YAxis domain={[0, 100]} {...axis} width={32} />
                      <Tooltip content={<Tip />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                      <Bar dataKey="avg_score" name="Avg score" fill="var(--chart-2)" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
              <p className="border-t border-borderc px-5 py-2.5 text-xs text-content-muted">
                Samples: {data.difficulty.map((d) => `${d.key} ${d.samples}`).join(" · ") || "none"}
              </p>
            </Card>
          </div>

          <Card className="p-5">
            <p className="text-sm font-semibold text-content-primary">Transcription accuracy</p>
            {data.transcription.mean_wer === null ? (
              <p className="mt-1 text-xs leading-5 text-content-muted">{data.transcription.note}</p>
            ) : (
              <p className="mt-1 text-sm text-content-secondary">
                Mean word error rate <span className="font-semibold tabular-nums text-content-primary">{data.transcription.mean_wer}</span> across {data.transcription.answers_with_reference} answers with a verified reference
                transcript.
              </p>
            )}
            <Link href="/admin/interviews?type=mock_interview" className="mt-2 inline-block text-xs font-medium text-primary-ink hover:underline">
              See mock interviews
            </Link>
          </Card>
        </>
      )}
    </div>
  );
}
