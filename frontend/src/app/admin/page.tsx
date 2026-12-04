"use client";

import Link from "next/link";
import { Activity, CheckCircle2, ClipboardList, Gauge, PlayCircle, Users } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { interviewHref, KIND_LABEL, MetricLink, ReviewBadge, ScorePill, useLoad } from "@/components/staff/StaffParts";
import { Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/Primitives";
import { REVIEW_LABELS, REVIEW_STATUSES, staffApi } from "@/lib/api/staff";
import { formatDateTime } from "@/lib/utils";

export default function StaffOverviewPage() {
  return (
    <AppShell>
      <Overview />
    </AppShell>
  );
}

function Overview() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => staffApi.overview(), []);
  const assigned = data?.scope === "assigned";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={user?.role === "admin" ? "Admin" : "Reviewer"}
        title="Overview"
        description={
          assigned
            ? "Candidates assigned to you, their interviews and what still needs your review."
            : "Every candidate, interview and review decision across VoxPrep."
        }
      />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading || !data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
          <Skeleton className="col-span-2 h-72 lg:col-span-4" />
        </div>
      ) : assigned && data.candidates === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No candidates assigned yet"
          description="An admin assigns candidates to reviewers. Once you're assigned, their profiles, CVs and interviews appear here."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <MetricLink label={assigned ? "My candidates" : "Candidates"} value={data.candidates} sub="Open directory" href="/admin/candidates" icon={<Users className="h-4 w-4" />} />
            <MetricLink
              label="Completed interviews"
              value={data.interviews.completed}
              sub={`${data.interviews.mock} mock · ${data.interviews.video} video in total`}
              href="/admin/interviews?status=completed"
              icon={<CheckCircle2 className="h-4 w-4" />}
            />
            <MetricLink label="In progress" value={data.interviews.in_progress} sub="Started, not finished" href="/admin/interviews?status=in_progress" icon={<PlayCircle className="h-4 w-4" />} />
            <MetricLink
              label="Average score"
              value={data.avg_score ?? "—"}
              sub={data.avg_score === null ? "No scored interviews yet" : "Completed interviews"}
              href="/admin/reports"
              icon={<Gauge className="h-4 w-4" />}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader title="Needs review" description="Candidates with completed interviews and no final review decision" />
              {data.needs_review.length === 0 ? (
                <div className="p-5">
                  <EmptyState icon={<ClipboardList className="h-5 w-5" />} title="Nothing waiting" description="Every candidate with a completed interview has a review decision." />
                </div>
              ) : (
                <ul className="divide-y divide-borderc">
                  {data.needs_review.map((c) => (
                    <li key={c.id}>
                      <Link href={`/admin/candidates/${c.id}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-elevated">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-content-primary">{c.name}</p>
                          <p className="truncate text-xs text-content-muted">
                            {c.target_role || "No target role"} · {c.completed_interviews} completed
                          </p>
                        </div>
                        <ReviewBadge status={c.review_status} />
                        <ScorePill score={c.latest_score} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader title="Review status" description="Latest decision per candidate" />
              <ul className="space-y-1 p-3">
                {REVIEW_STATUSES.map((s) => (
                  <li key={s}>
                    <Link href={`/admin/candidates?review_status=${s}`} className="flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-surface-elevated">
                      <span className="text-content-secondary">{REVIEW_LABELS[s]}</span>
                      <span className="font-semibold tabular-nums text-content-primary">{data.review_status_counts[s] ?? 0}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Recent interviews" action={<Link href="/admin/interviews" className="text-xs font-medium text-primary-ink hover:underline">View all</Link>} />
              {data.recent_interviews.length === 0 ? (
                <div className="p-5">
                  <EmptyState icon={<PlayCircle className="h-5 w-5" />} title="No interviews yet" description="Interviews appear here as soon as a candidate starts one." />
                </div>
              ) : (
                <ul className="divide-y divide-borderc">
                  {data.recent_interviews.map((s) => (
                    <li key={`${s.kind}-${s.id}`}>
                      <Link href={interviewHref(s.kind, s.id)} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-elevated">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-content-primary">{s.candidate_name}</p>
                          <p className="truncate text-xs text-content-muted">
                            {KIND_LABEL[s.kind]} · {s.title} · {formatDateTime(s.at)}
                          </p>
                        </div>
                        <Badge tone={s.status === "completed" ? "success" : "warning"}>{s.status.replace(/_/g, " ")}</Badge>
                        <ScorePill score={s.score} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {user?.role === "admin" && (
              <Card>
                <CardHeader
                  title="System activity"
                  description="Latest audit log entries"
                  action={<Link href="/admin/administration?tab=audit" className="text-xs font-medium text-primary-ink hover:underline">Audit log</Link>}
                />
                {data.system_activity.length === 0 ? (
                  <div className="p-5">
                    <EmptyState icon={<Activity className="h-5 w-5" />} title="No activity recorded" description="Sign-ins, uploads and admin changes are logged here." />
                  </div>
                ) : (
                  <ul className="divide-y divide-borderc">
                    {data.system_activity.map((a) => (
                      <li key={a.id} className="flex items-center gap-3 px-5 py-2.5">
                        <Activity className="h-3.5 w-3.5 shrink-0 text-content-muted" />
                        <p className="min-w-0 flex-1 truncate text-[0.8125rem] text-content-secondary">
                          <span className="font-medium text-content-primary">{a.user_name ?? "System"}</span> · {a.label}
                          {a.resource && <span className="text-content-muted"> · {a.resource}</span>}
                        </p>
                        <span className="shrink-0 text-xs text-content-muted">{formatDateTime(a.at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}
