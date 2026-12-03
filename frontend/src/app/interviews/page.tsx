"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Mic, Play, Plus, Search, Trash2 } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { useToast } from "@/components/providers/ToastProvider";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
} from "@/components/ui/Primitives";
import { interviewsApi } from "@/lib/api/modules";
import type { InterviewSessionSummary } from "@/lib/api/types";
import { formatDateTime, formatDuration } from "@/lib/utils";

export default function InterviewsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<InterviewSessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [sort, setSort] = useState("newest");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startOpen, setStartOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<InterviewSessionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await interviewsApi.list({ status, difficulty, sort, q, page, page_size: 10 });
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load interviews");
    } finally {
      setLoading(false);
    }
  }, [status, difficulty, sort, q, page]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await interviewsApi.delete(deleteTarget.id);
      toast("success", "Interview deleted", `"${deleteTarget.title}" was removed.`);
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast("error", "Delete failed", err instanceof Error ? err.message : "Could not delete session");
    } finally {
      setDeleting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 10));

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content-primary">Mock Interviews</h1>
            <p className="mt-0.5 text-xs text-content-muted">
              Practice role-specific interviews with microphone recording, speech diagnostics, and adaptive follow-ups.
            </p>
          </div>
          <Button onClick={() => setStartOpen(true)}>
            <Plus className="h-4 w-4" />
            New Mock Interview
          </Button>
        </div>

        <Card>
          <CardHeader
            title={`Interview Sessions (${total})`}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-content-muted" />
                  <Input
                    value={q}
                    onChange={(e) => {
                      setPage(1);
                      setQ(e.target.value);
                    }}
                    placeholder="Search title or role..."
                    className="h-8 w-44 pl-8 text-xs"
                  />
                </div>
                <Select
                  value={status}
                  onChange={(e) => {
                    setPage(1);
                    setStatus(e.target.value);
                  }}
                  className="h-8 w-32 text-xs"
                >
                  <option value="">All status</option>
                  <option value="in_progress">In progress</option>
                  <option value="completed">Completed</option>
                </Select>
                <Select
                  value={difficulty}
                  onChange={(e) => {
                    setPage(1);
                    setDifficulty(e.target.value);
                  }}
                  className="h-8 w-32 text-xs"
                >
                  <option value="">All levels</option>
                  <option value="easy">Easy</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="hard">Hard</option>
                </Select>
                <Select value={sort} onChange={(e) => setSort(e.target.value)} className="h-8 w-32 text-xs">
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="score_desc">Highest score</option>
                </Select>
              </div>
            }
          />

          {loading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : error ? (
            <div className="p-5">
              <ErrorState message={error} onRetry={load} />
            </div>
          ) : items.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={<Mic className="h-5 w-5" />}
                title="No interview sessions found"
                description="Launch a new mock interview tailored to your resume or target role."
                action={
                  <Button size="sm" onClick={() => setStartOpen(true)}>
                    Start Mock Interview
                  </Button>
                }
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-borderc text-xs font-medium text-content-muted">
                      <th className="px-5 py-3">Session</th>
                      <th className="px-5 py-3">Progress</th>
                      <th className="px-5 py-3">Duration</th>
                      <th className="px-5 py-3">Overall</th>
                      <th className="px-5 py-3">Started</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc">
                    {items.map((s) => (
                      <tr key={s.id} className="hover:bg-surface-elevated/40">
                        <td className="px-5 py-3.5">
                          <Link href={`/interviews/${s.id}`} className="font-medium text-content-primary hover:text-indigo-400">
                            {s.title}
                          </Link>
                          <p className="text-xs text-content-muted">
                            {s.target_role} · {s.difficulty}
                          </p>
                        </td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-secondary">
                          {s.answered_count ?? 0}/{s.question_count} turns
                        </td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-secondary">
                          {formatDuration(s.duration_s)}
                        </td>
                        <td className="px-5 py-3.5 tabular-nums">
                          {s.overall_score !== null ? (
                            <span className="font-semibold">{s.overall_score}/100</span>
                          ) : (
                            <span className="text-xs text-content-muted">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-xs tabular-nums text-content-muted">
                          {formatDateTime(s.started_at)}
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge tone={s.status === "completed" ? "success" : "warning"}>
                            {s.status === "completed" ? "Completed" : "In Progress"}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Link href={`/interviews/${s.id}`}>
                              <Button variant="secondary" size="sm">
                                {s.status === "completed" ? "Report" : "Resume"}
                              </Button>
                            </Link>
                            {s.has_recording && (
                              <Link href={`/interviews/${s.id}#replay`}>
                                <Button variant="ghost" size="sm" aria-label="Replay recording">
                                  <Play className="h-3.5 w-3.5" />
                                </Button>
                              </Link>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget(s)}
                              aria-label="Delete interview"
                              className="text-content-muted hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-borderc px-5 py-3 text-xs text-content-muted">
                  <span>
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <StartInterviewModal open={startOpen} onClose={() => setStartOpen(false)} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Delete interview session?"
        description={`This will permanently delete "${deleteTarget?.title}" and any recorded turn audio files.`}
      />
    </AppShell>
  );
}
