"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FileText, Search, Users } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { ReviewBadge, ScorePill, Td, Th, useLoad } from "@/components/staff/StaffParts";
import { Badge, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton } from "@/components/ui/Primitives";
import { REVIEW_LABELS, REVIEW_STATUSES, staffApi } from "@/lib/api/staff";
import { formatDate } from "@/lib/utils";

export default function CandidatesPage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Directory />
      </Suspense>
    </AppShell>
  );
}

const FILTERS = ["q", "skill", "role", "performance", "review_status", "sort"] as const;

function Directory() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const f = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ""])) as Record<(typeof FILTERS)[number], string>;
  const [q, setQ] = useState(f.q);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  // debounce the search box into the URL
  useEffect(() => {
    // Only while still on this page: a pending debounce must not pull the user back after they navigate away.
    const t = setTimeout(() => q !== f.q && window.location.pathname === pathname && set("q", q), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const key = FILTERS.map((k) => f[k]).join("|");
  const { data, error, loading, reload } = useLoad(() => staffApi.candidates(f), [key]);
  const assigned = data?.scope === "assigned";

  return (
    <div className="space-y-5">
      <PageHeader
        title={assigned ? "My candidates" : "Candidates"}
        description={assigned ? "Only candidates an admin has assigned to you are listed." : "Search every candidate by name, skill, target role, performance or review status."}
      />

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="relative lg:col-span-2">
            <span className="sr-only">Search name or email</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-content-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" className="pl-9" />
          </label>
          <Select aria-label="Skill" value={f.skill} onChange={(e) => set("skill", e.target.value)}>
            <option value="">All skills</option>
            {data?.facets.skills.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Select aria-label="Target role" value={f.role} onChange={(e) => set("role", e.target.value)}>
            <option value="">All target roles</option>
            {data?.facets.roles.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Select aria-label="Performance" value={f.performance} onChange={(e) => set("performance", e.target.value)}>
            <option value="">Any performance</option>
            <option value="high">High (75+)</option>
            <option value="medium">Medium (55–74)</option>
            <option value="low">Low (&lt;55)</option>
            <option value="none">No scored interview</option>
          </Select>
          <Select aria-label="Review status" value={f.review_status} onChange={(e) => set("review_status", e.target.value)}>
            <option value="">Any review status</option>
            {REVIEW_STATUSES.map((s) => (
              <option key={s} value={s}>
                {REVIEW_LABELS[s]}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton className="h-96 w-full" />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title={FILTERS.some((k) => k !== "sort" && f[k]) ? "No candidates match these filters" : assigned ? "No candidates assigned to you" : "No candidates yet"}
          description={assigned ? "An admin can assign candidates to you from Users & Settings." : "Candidates appear here after they create an account."}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-borderc px-4 py-2.5">
            <p className="text-xs text-content-muted">
              {data.total} candidate{data.total === 1 ? "" : "s"}
            </p>
            <Select aria-label="Sort" value={f.sort || "last_active"} onChange={(e) => set("sort", e.target.value)} className="h-8 w-auto text-xs">
              <option value="last_active">Last active</option>
              <option value="latest_score">Latest score</option>
              <option value="interviews">Most interviews</option>
              <option value="name">Name</option>
            </Select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px]">
              <thead className="border-b border-borderc bg-surface-inset">
                <tr>
                  <Th>Candidate</Th>
                  <Th>Target role</Th>
                  <Th>Skills</Th>
                  <Th>Profile</Th>
                  <Th>CV</Th>
                  <Th className="text-right">Interviews</Th>
                  <Th className="text-right">Latest</Th>
                  <Th>Last active</Th>
                  <Th>Review</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {data.items.map((c) => (
                  <tr key={c.id} className="cursor-pointer transition-colors hover:bg-surface-elevated" onClick={() => router.push(`/admin/candidates/${c.id}`)}>
                    <Td>
                      <Link href={`/admin/candidates/${c.id}`} className="block font-medium text-content-primary hover:text-primary-ink" onClick={(e) => e.stopPropagation()}>
                        {c.name}
                      </Link>
                      <span className="text-xs text-content-muted">{c.email}</span>
                      {!c.is_active && <Badge tone="danger" className="ml-2">Disabled</Badge>}
                    </Td>
                    <Td>{c.target_role || <span className="text-content-muted">—</span>}</Td>
                    <Td>
                      <div className="flex max-w-[220px] flex-wrap gap-1">
                        {c.skills.slice(0, 3).map((s) => (
                          <Badge key={s}>{s}</Badge>
                        ))}
                        {c.skills.length > 3 && <span className="text-xs text-content-muted">+{c.skills.length - 3}</span>}
                        {!c.skills.length && <span className="text-content-muted">—</span>}
                      </div>
                    </Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-inset">
                          <div className="h-full rounded-full bg-brand" style={{ width: `${c.profile_completion}%` }} />
                        </div>
                        <span className="text-xs tabular-nums">{c.profile_completion}%</span>
                      </div>
                    </Td>
                    <Td>
                      {c.cv ? (
                        <Link href={`/admin/candidates/${c.id}?tab=cv`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-xs font-medium text-primary-ink hover:underline">
                          <FileText className="h-3.5 w-3.5" />
                          View CV
                        </Link>
                      ) : (
                        <span className="text-xs text-content-muted">Not uploaded</span>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {c.completed_interviews}/{c.interviews}
                    </Td>
                    <Td className="text-right">
                      <ScorePill score={c.latest_score} />
                    </Td>
                    <Td className="whitespace-nowrap text-xs">{formatDate(c.last_active_at)}</Td>
                    <Td>
                      <ReviewBadge status={c.review_status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
