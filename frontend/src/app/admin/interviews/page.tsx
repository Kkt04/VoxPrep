"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PlayCircle, Search } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { interviewHref, KIND_LABEL, ScorePill, Td, Th, useLoad } from "@/components/staff/StaffParts";
import { Badge, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton } from "@/components/ui/Primitives";
import { staffApi } from "@/lib/api/staff";
import { formatDateTime } from "@/lib/utils";

export default function StaffInterviewsPage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Interviews />
      </Suspense>
    </AppShell>
  );
}

function Interviews() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const type = params.get("type") ?? "";
  const status = params.get("status") ?? "";
  const qParam = params.get("q") ?? "";
  const [q, setQ] = useState(qParam);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  useEffect(() => {
    // Only while still on this page: a pending debounce must not pull the user back after they navigate away.
    const t = setTimeout(() => q !== qParam && window.location.pathname === pathname && set("q", q), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const { data, error, loading, reload } = useLoad(() => staffApi.interviews({ type, status, q: qParam }), [type, status, qParam]);

  return (
    <div className="space-y-5">
      <PageHeader title="Interviews" description="Every mock and AI video interview in your scope. Open one to read the transcript, answers and AI feedback." />
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="relative sm:col-span-2">
            <span className="sr-only">Search candidate or title</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-content-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search candidate or interview title" className="pl-9" />
          </label>
          <Select aria-label="Interview type" value={type} onChange={(e) => set("type", e.target.value)}>
            <option value="">All types</option>
            <option value="mock_interview">Mock interviews</option>
            <option value="video_interview">AI video interviews</option>
          </Select>
          <Select aria-label="Status" value={status} onChange={(e) => set("status", e.target.value)}>
            <option value="">Any status</option>
            <option value="completed">Completed</option>
            <option value="in_progress">Not finished</option>
          </Select>
        </div>
      </Card>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton className="h-96" />
      ) : !data || data.items.length === 0 ? (
        <EmptyState icon={<PlayCircle className="h-5 w-5" />} title={type || status || qParam ? "No interviews match these filters" : "No interviews yet"} description="Interviews appear here as soon as a candidate in your scope starts one." />
      ) : (
        <Card className="overflow-x-auto">
          <p className="border-b border-borderc px-4 py-2.5 text-xs text-content-muted">{data.total} interview{data.total === 1 ? "" : "s"}</p>
          <table className="w-full min-w-[980px]">
            <thead className="border-b border-borderc bg-surface-inset">
              <tr>
                <Th>Candidate</Th>
                <Th>Interview</Th>
                <Th>Type</Th>
                <Th>Date</Th>
                <Th>Duration</Th>
                <Th>Status</Th>
                <Th className="text-right">Score</Th>
                <Th>Reviewer</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderc">
              {data.items.map((s) => (
                <tr key={`${s.kind}-${s.id}`} className="cursor-pointer hover:bg-surface-elevated" onClick={() => router.push(interviewHref(s.kind, s.id))}>
                  <Td>
                    <Link href={`/admin/candidates/${s.candidate_id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-content-primary hover:text-primary-ink">
                      {s.candidate_name}
                    </Link>
                  </Td>
                  <Td>
                    <Link href={interviewHref(s.kind, s.id)} onClick={(e) => e.stopPropagation()} className="hover:text-primary-ink">
                      {s.title}
                    </Link>
                    <span className="block text-xs text-content-muted capitalize">
                      {s.interview_type} · {s.difficulty}
                    </span>
                  </Td>
                  <Td>{KIND_LABEL[s.kind]}</Td>
                  <Td className="whitespace-nowrap text-xs">{formatDateTime(s.started_at)}</Td>
                  <Td>{s.duration_min !== null ? `${s.duration_min} min` : "—"}</Td>
                  <Td>
                    <Badge tone={s.status === "completed" ? "success" : "warning"}>{s.status.replace(/_/g, " ")}</Badge>
                  </Td>
                  <Td className="text-right">
                    <ScorePill score={s.overall_score} />
                  </Td>
                  <Td className="text-xs">{s.reviewer ?? <span className="text-content-muted">—</span>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
