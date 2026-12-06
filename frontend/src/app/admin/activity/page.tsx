"use client";

import Link from "next/link";
import { useState } from "react";
import { Activity, Search } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { Td, Th, useLoad } from "@/components/staff/StaffParts";
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton } from "@/components/ui/Primitives";
import { staffApi } from "@/lib/api/staff";
import { formatDateTime } from "@/lib/utils";

function resourceHref(item: { resource_type: string; resource_id: string; detail: string; user_id: number | null }, isAdmin: boolean): string | null {
  const { resource_type: rt, resource_id: rid, detail, user_id: uid } = item;
  if (rt === "candidate" && rid) return `/admin/candidates/${rid}`;
  if (rt === "user" && rid) return isAdmin ? "/admin/administration?tab=users" : `/admin/candidates/${rid}`;
  if (rt === "resume" && detail.startsWith("candidate:")) return `/admin/candidates/${detail.slice("candidate:".length)}`;
  if (rt === "resume" && uid) return `/admin/candidates/${uid}`;
  if (rt === "live_interview" && rid) return `/admin/interviews/video/${rid}`;
  if (rt === "interview") return "/admin/interviews";
  if (rt === "question") return "/admin/questions";
  return null;
}

export default function ActivityLogsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [userQ, setUserQ] = useState("");
  const [role, setRole] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState({ user_q: "", role: "", action: "", from: "", to: "" });

  const { data, error, loading, reload } = useLoad(
    () =>
      staffApi.activityLogs({
        user_q: applied.user_q || undefined,
        role: applied.role || undefined,
        action: applied.action || undefined,
        from: applied.from || undefined,
        to: applied.to || undefined,
        limit: 100,
      }),
    [applied]
  );

  return (
    <AppShell>
      <div className="space-y-5">
        <PageHeader
          eyebrow={isAdmin ? "Admin" : "Review"}
          title="Activity Logs"
          description={
            isAdmin
              ? "Recent user, candidate, reviewer and system events persisted in PostgreSQL."
              : "Activity events for candidates assigned to you."
          }
        />

        <Card className="p-4">
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6"
            onSubmit={(e) => {
              e.preventDefault();
              setApplied({
                user_q: userQ.trim(),
                role,
                action: action.trim(),
                from,
                to,
              });
            }}
          >
            <label className="relative lg:col-span-2">
              <span className="sr-only">Search by user</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-content-muted" />
              <Input value={userQ} onChange={(e) => setUserQ(e.target.value)} placeholder="Search user name or email" className="pl-9" />
            </label>
            <Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All roles</option>
              <option value="candidate">Candidate</option>
              <option value="reviewer">Reviewer</option>
              {isAdmin && <option value="admin">Admin</option>}
            </Select>
            <Input aria-label="Event type" value={action} onChange={(e) => setAction(e.target.value)} placeholder="Event (e.g. login, cv_viewed)" />
            <Input aria-label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <div className="flex min-w-0 gap-2">
              <Input aria-label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-w-0 flex-1" />
              <Button type="submit" variant="secondary">
                Filter
              </Button>
            </div>
          </form>
        </Card>

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading || !data ? (
          <Skeleton className="h-72" />
        ) : data.items.length === 0 ? (
          <EmptyState icon={<Activity className="h-5 w-5" />} title="No activity found" description="No events match your current filters." />
        ) : (
          <Card className="overflow-x-auto">
            <p className="border-b border-borderc px-4 py-2.5 text-xs text-content-muted">
              Showing {data.items.length} of {data.total} event{data.total === 1 ? "" : "s"} ({data.scope === "all" ? "all users" : "assigned candidates"})
            </p>
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-borderc bg-surface-inset">
                <tr>
                  <Th>When</Th>
                  <Th>User</Th>
                  <Th>Role</Th>
                  <Th>Event</Th>
                  <Th>Resource</Th>
                  <Th>Detail</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {data.items.map((item) => {
                  const href = resourceHref(item, isAdmin);
                  return (
                    <tr key={item.id}>
                      <Td className="whitespace-nowrap text-xs">{formatDateTime(item.at)}</Td>
                      <Td className="text-xs">
                        {item.user_name ? (
                          <>
                            <span className="font-medium text-content-primary">{item.user_name}</span>
                            <span className="block text-content-muted">{item.user_email}</span>
                          </>
                        ) : (
                          <span className="text-content-muted">{item.user_id ? `User #${item.user_id}` : "System"}</span>
                        )}
                      </Td>
                      <Td className="text-xs">
                        {item.user_role ? <Badge>{item.user_role}</Badge> : <span className="text-content-muted">—</span>}
                      </Td>
                      <Td className="text-xs">
                        <span className="font-medium text-content-primary">{item.label}</span>
                        <span className="block font-mono text-[11px] text-content-muted">{item.action}</span>
                      </Td>
                      <Td className="font-mono text-xs">
                        {href ? (
                          <Link href={href} className="text-primary-ink underline underline-offset-2 hover:opacity-80">
                            {item.resource || `${item.resource_type}:${item.resource_id}`}
                          </Link>
                        ) : (
                          item.resource || "—"
                        )}
                      </Td>
                      <Td className="text-xs text-content-secondary">{item.detail || "—"}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
