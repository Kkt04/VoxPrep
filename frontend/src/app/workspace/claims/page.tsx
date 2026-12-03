"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, FileSearch, Mic, Pencil, Upload } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Modal, Select, Skeleton, Textarea, ButtonLink } from "@/components/ui/Primitives";
import { workspaceApi } from "@/lib/api/modules";
import type { InterviewModeSpec, ResumeClaim, ResumeDocument } from "@/lib/api/types";
import { cn } from "@/lib/utils";

const DEEP_DIVE_MODES: InterviewModeSpec[] = [{ mode: "project_deep_dive", count: 3, duration_minutes: 15 }];

export default function ClaimsPage() {
  const { toast } = useToast();
  const [claims, setClaims] = useState<ResumeClaim[]>([]);
  const [resumes, setResumes] = useState<ResumeDocument[]>([]);
  const [resumeFilter, setResumeFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<ResumeClaim | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deepDive, setDeepDive] = useState<{ open: boolean; ids: number[] }>({ open: false, ids: [] });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cl, rs] = await Promise.all([workspaceApi.listClaims(), workspaceApi.listResumes()]);
      setClaims(cl);
      setResumes(rs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load resume claims");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const types = useMemo(() => Array.from(new Set(claims.map((c) => c.claim_type))), [claims]);
  const visible = claims.filter(
    (c) => (resumeFilter === "all" || c.resume_id === Number(resumeFilter)) && (typeFilter === "all" || c.claim_type === typeFilter)
  );
  const explained = claims.filter((c) => c.verified_explained).length;

  const toggleExplained = async (c: ResumeClaim) => {
    try {
      const updated = await workspaceApi.updateClaim(c.id, { verified_explained: !c.verified_explained });
      setClaims((prev) => prev.map((x) => (x.id === c.id ? updated : x)));
    } catch (err) {
      toast("error", "Update failed", err instanceof Error ? err.message : "Could not update claim");
    }
  };

  const resumeName = (id: number) => resumes.find((r) => r.id === id)?.filename || `Resume #${id}`;

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content-primary">Resume Claim Verification</h1>
            <p className="mt-1 max-w-2xl text-xs text-content-muted">
              Specific statements extracted from your resume. Interviewers will probe these, so check that each one is
              accurate, fix extraction mistakes, then practice explaining them in a project deep dive.
            </p>
          </div>
          <Button disabled={selected.length === 0} onClick={() => setDeepDive({ open: true, ids: selected })}>
            <Mic className="h-4 w-4" /> Deep dive on {selected.length || ""} selected
          </Button>
        </div>

        {loading ? (
          <Skeleton className="h-80" />
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : claims.length === 0 ? (
          <EmptyState
            icon={<FileSearch className="h-5 w-5" />}
            title="No claims extracted yet"
            description="Upload a resume. Projects, quantified achievements and responsibilities are extracted as claims you can practice defending."
            action={
              <ButtonLink href="/workspace/profile?tab=resumes">
                  <Upload className="h-4 w-4" /> Upload resume
                </ButtonLink>
            }
          />
        ) : (
          <Card>
            <CardHeader
              title={`${claims.length} claims · ${explained} marked as confidently explained`}
              description="Use the checkbox to choose claims for practice; use the circle to track which you can explain well."
              action={
                <div className="flex gap-2">
                  <Select value={resumeFilter} onChange={(e) => setResumeFilter(e.target.value)} className="h-8 w-44 text-xs" aria-label="Filter by resume">
                    <option value="all">All resumes</option>
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.filename}
                      </option>
                    ))}
                  </Select>
                  <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-8 w-36 text-xs" aria-label="Filter by claim type">
                    <option value="all">All types</option>
                    {types.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </div>
              }
            />
            <ul className="divide-y divide-borderc">
              {visible.map((c) => (
                <li key={c.id} className="flex items-start gap-3 px-5 py-4">
                  <input
                    type="checkbox"
                    aria-label={`Select claim ${c.title}`}
                    className="mt-1"
                    checked={selected.includes(c.id)}
                    onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)))}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-content-primary">{c.title || "Untitled claim"}</p>
                      <Badge>{c.claim_type}</Badge>
                      {c.quantified_impact && <Badge tone="accent">{c.quantified_impact}</Badge>}
                      {c.practiced_count > 0 && <Badge tone="neutral">practiced {c.practiced_count}×</Badge>}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-content-secondary">{c.claim_text}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {c.technologies.map((t) => (
                        <span key={t} className="rounded-md bg-surface-elevated px-1.5 py-0.5 text-[10px] text-content-secondary">
                          {t}
                        </span>
                      ))}
                      <span className="text-[10px] text-content-muted">from {resumeName(c.resume_id)}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => toggleExplained(c)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-lg border border-borderc-control px-2 py-1 text-[11px] hover:bg-surface-elevated",
                        c.verified_explained ? "text-success-ink" : "text-content-muted hover:text-content-primary"
                      )}
                      aria-pressed={c.verified_explained}
                      title="Mark whether you can confidently explain this claim"
                    >
                      {c.verified_explained ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
                      <span className="hidden sm:inline">{c.verified_explained ? "Explained" : "Not yet"}</span>
                    </button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(c)} aria-label="Edit claim">
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setDeepDive({ open: true, ids: [c.id] })}>
                      Practice
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {editing && (
        <EditClaimModal
          claim={editing}
          onClose={() => setEditing(null)}
          onSaved={(u) => {
            setClaims((prev) => prev.map((x) => (x.id === u.id ? u : x)));
            setEditing(null);
            toast("success", "Claim updated", "Future questions will use the corrected text.");
          }}
        />
      )}
      <StartInterviewModal
        open={deepDive.open}
        onClose={() => setDeepDive({ open: false, ids: [] })}
        initialModes={DEEP_DIVE_MODES}
        initialClaimIds={deepDive.ids}
      />
    </AppShell>
  );
}

function EditClaimModal({ claim, onClose, onSaved }: { claim: ResumeClaim; onClose: () => void; onSaved: (c: ResumeClaim) => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState(claim.title);
  const [text, setText] = useState(claim.claim_text);
  const [tech, setTech] = useState(claim.technologies.join(", "));
  const [impact, setImpact] = useState(claim.quantified_impact);
  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 5) {
      toast("error", "Claim text is too short");
      return;
    }
    setSaving(true);
    try {
      const u = await workspaceApi.updateClaim(claim.id, {
        title: title.trim(),
        claim_text: text.trim(),
        technologies: tech
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        quantified_impact: impact.trim(),
      });
      onSaved(u);
    } catch (err) {
      toast("error", "Save failed", err instanceof Error ? err.message : "Could not save claim");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Edit extracted claim" description="Correct anything the parser got wrong. Don't add experience you don't have.">
      <form onSubmit={save} className="space-y-3">
        <div>
          <label htmlFor="c-title" className="mb-1 block text-xs font-medium text-content-secondary">
            Title
          </label>
          <Input id="c-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label htmlFor="c-text" className="mb-1 block text-xs font-medium text-content-secondary">
            Claim
          </label>
          <Textarea id="c-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="c-tech" className="mb-1 block text-xs font-medium text-content-secondary">
              Technologies
            </label>
            <Input id="c-tech" value={tech} onChange={(e) => setTech(e.target.value)} />
          </div>
          <div>
            <label htmlFor="c-impact" className="mb-1 block text-xs font-medium text-content-secondary">
              Quantified impact
            </label>
            <Input id="c-impact" value={impact} onChange={(e) => setImpact(e.target.value)} placeholder="e.g. 40% lower p95 latency" />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
