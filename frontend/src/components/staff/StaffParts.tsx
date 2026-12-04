"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/Primitives";
import { REVIEW_LABELS, type ReviewStatus } from "@/lib/api/staff";
import { cn } from "@/lib/utils";

/** Load data with loading / error state and a reload function. */
export function useLoad<T>(fn: () => Promise<T>, deps: React.DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const d = await run();
      if (n === seq.current) setData(d);
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** A metric that is always a link to the records behind it. */
export function MetricLink({
  label,
  value,
  sub,
  href,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  href: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="card-interactive group block rounded-card border border-borderc bg-surface-card p-4 shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.8125rem] font-medium text-content-muted">{label}</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink transition-transform group-hover:scale-110">{icon}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-content-primary">{value}</p>
      {sub && (
        <p className="mt-1 flex items-center gap-1 text-xs text-content-muted">
          {sub}
          <ChevronRight className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" />
        </p>
      )}
    </Link>
  );
}

const REVIEW_TONE: Record<ReviewStatus, "neutral" | "accent" | "ai" | "success" | "warning" | "danger"> = {
  not_reviewed: "neutral",
  in_review: "accent",
  needs_practice: "warning",
  ready: "success",
  shortlisted: "ai",
  rejected: "danger",
};
export function ReviewBadge({ status }: { status: ReviewStatus }) {
  return <Badge tone={REVIEW_TONE[status] ?? "neutral"}>{REVIEW_LABELS[status] ?? status}</Badge>;
}

export function ScorePill({ score, className }: { score: number | null | undefined; className?: string }) {
  if (score === null || score === undefined) return <span className={cn("text-xs text-content-muted", className)}>—</span>;
  const tone = score >= 75 ? "text-success-ink bg-success-soft border-success-line" : score >= 55 ? "text-warning-ink bg-warning-soft border-warning-line" : "text-danger-ink bg-danger-soft border-danger-line";
  return <span className={cn("inline-flex min-w-[2.75rem] justify-center rounded-md border px-1.5 py-0.5 text-xs font-semibold tabular-nums", tone, className)}>{Math.round(score)}</span>;
}

export const KIND_LABEL = { mock_interview: "Mock interview", video_interview: "AI video interview", practice: "Practice" } as const;

/** Where staff open an interview: video reports have a staff view; mock interviews use the shared detail page. */
export function interviewHref(kind: "mock_interview" | "video_interview", id: number) {
  return kind === "video_interview" ? `/admin/interviews/video/${id}` : `/interviews/${id}`;
}

export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn("px-4 py-2.5 text-left text-xs font-medium text-content-muted", className)}>{children}</th>;
}
export function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-4 py-3 align-middle text-[0.8125rem] text-content-secondary", className)}>{children}</td>;
}
