"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Download, ExternalLink, FileText, Github, Linkedin, Lightbulb, MessageSquare, Trash2, UserCircle2 } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { PerformanceView } from "@/components/performance/PerformanceView";
import { useToast } from "@/components/providers/ToastProvider";
import { interviewHref, KIND_LABEL, ReviewBadge, ScorePill, Td, Th, useLoad } from "@/components/staff/StaffParts";
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, PageHeader, Select, Skeleton, Tabs, Textarea } from "@/components/ui/Primitives";
import { REVIEW_LABELS, REVIEW_STATUSES, saveBlob, staffApi, type CandidateProfile, type Note, type ReviewStatus } from "@/lib/api/staff";
import { formatDate, formatDateTime } from "@/lib/utils";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "cv", label: "CV" },
  { id: "performance", label: "Performance" },
  { id: "interviews", label: "Interviews" },
  { id: "practice", label: "Practice" },
  { id: "activity", label: "Activity" },
  { id: "notes", label: "Notes & review" },
];

export default function CandidateProfilePage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Profile />
      </Suspense>
    </AppShell>
  );
}

function Profile() {
  const { id } = useParams<{ id: string }>();
  const cid = Number(id);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = TABS.some((t) => t.id === params.get("tab")) ? params.get("tab")! : "overview";
  const { data, error, loading, reload, setData } = useLoad(() => staffApi.candidate(cid), [cid]);

  if (error) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorState message={/not found/i.test(error) ? "This candidate doesn't exist or isn't assigned to you." : error} onRetry={reload} />
      </div>
    );
  }
  if (loading || !data) return <Skeleton className="h-[480px] w-full" />;

  return (
    <div className="space-y-5">
      <BackLink />
      <PageHeader
        title={data.candidate.name}
        description={
          <span>
            {data.candidate.email}
            {data.profile.target_role && <> · Targeting {data.profile.target_role}</>} · Joined {formatDate(data.candidate.joined_at)}
          </span>
        }
        actions={
          <>
            <ReviewBadge status={data.review.status} />
            {!data.candidate.is_active && <Badge tone="danger">Account disabled</Badge>}
          </>
        }
      />
      <Tabs tabs={TABS} active={tab} onChange={(t) => router.replace(`${pathname}?tab=${t}`, { scroll: false })} />

      {tab === "overview" && <OverviewTab d={data} />}
      {tab === "cv" && <CvTab d={data} />}
      {tab === "performance" && <PerformanceView perf={data.performance} subject="candidate" />}
      {tab === "interviews" && <InterviewsTab cid={cid} />}
      {tab === "practice" && <PracticeTab cid={cid} />}
      {tab === "activity" && <ActivityTab cid={cid} />}
      {tab === "notes" && <NotesTab d={data} onReview={(status, by) => setData({ ...data, review: { status, updated_by: by, updated_at: new Date().toISOString() } })} />}
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/admin/candidates" className="inline-flex items-center gap-1.5 text-xs font-medium text-content-muted hover:text-content-primary">
      <ArrowLeft className="h-3.5 w-3.5" />
      All candidates
    </Link>
  );
}

function Chips({ items, empty = "None listed" }: { items: string[]; empty?: string }) {
  if (!items.length) return <p className="text-xs text-content-muted">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((s) => (
        <Badge key={s}>{s}</Badge>
      ))}
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-content-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-content-primary">{value || <span className="text-content-muted">—</span>}</dd>
    </div>
  );
}

function OverviewTab({ d }: { d: CandidateProfile }) {
  const p = d.profile;
  const t = d.performance.totals;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Personal information" description={`Profile ${p.completion}% complete · entered by the candidate`} />
        <dl className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <Field label="Headline" value={p.headline} />
          <Field label="Target role" value={p.target_role} />
          <Field label="Experience" value={`${p.experience_level || "—"} · ${p.years_experience} yr`} />
          <Field label="Education" value={p.education} />
          <Field label="Location" value={p.location} />
          <Field
            label="Links"
            value={
              p.github_url || p.linkedin_url ? (
                <span className="flex gap-3">
                  {p.github_url && (
                    <a href={p.github_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary-ink hover:underline">
                      <Github className="h-3.5 w-3.5" /> GitHub
                    </a>
                  )}
                  {p.linkedin_url && (
                    <a href={p.linkedin_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary-ink hover:underline">
                      <Linkedin className="h-3.5 w-3.5" /> LinkedIn
                    </a>
                  )}
                </span>
              ) : null
            }
          />
          <div className="sm:col-span-2">
            <Field label="Bio" value={p.bio && <span className="whitespace-pre-line">{p.bio}</span>} />
          </div>
          <div className="sm:col-span-2">
            <Field label="Goals" value={p.goals} />
          </div>
          <div className="sm:col-span-2">
            <dt className="mb-1 text-xs text-content-muted">Skills (self-reported)</dt>
            <Chips items={p.skills} />
          </div>
          <div className="sm:col-span-2">
            <dt className="mb-1 text-xs text-content-muted">Interests / preferred topics</dt>
            <Chips items={p.preferred_topics} />
          </div>
        </dl>
      </Card>
      <div className="space-y-5">
        <Card>
          <CardHeader title="At a glance" />
          <dl className="grid grid-cols-2 gap-4 p-5">
            <Field label="Interviews completed" value={t.mock_interviews_completed + t.video_interviews_completed} />
            <Field label="In progress" value={t.interviews_in_progress} />
            <Field label="Practice attempts" value={t.practice_attempts} />
            <Field label="Average score" value={<ScorePill score={d.performance.averages.overall} />} />
            <Field label="Latest score" value={<ScorePill score={d.performance.latest?.overall ?? null} />} />
            <Field label="Last active" value={formatDate(d.performance.last_activity_at)} />
          </dl>
        </Card>
        <Card>
          <CardHeader title="Assigned reviewers" description="Managed by admins in Users & Settings" />
          <ul className="divide-y divide-borderc">
            {d.reviewers.length === 0 && <li className="px-5 py-3 text-xs text-content-muted">No reviewer assigned.</li>}
            {d.reviewers.map((r) => (
              <li key={r.id} className="px-5 py-2.5 text-sm text-content-primary">
                {r.name} <span className="text-xs text-content-muted">· since {formatDate(r.assigned_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function CvTab({ d }: { d: CandidateProfile }) {
  const { toast } = useToast();
  const cv = d.cv;
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const isPdf = !!cv && cv.filename.toLowerCase().endsWith(".pdf");

  useEffect(() => {
    if (!cv?.previewable) return;
    let revoke: string | null = null;
    let alive = true;
    staffApi
      .cvFile(d.candidate.id, cv.id)
      .then(async (blob) => {
        if (!alive) return;
        if (isPdf) {
          revoke = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
          setUrl(revoke);
        } else setText(await blob.text());
      })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not load the CV"));
    return () => {
      alive = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [cv?.id, cv?.previewable, d.candidate.id, isPdf]);

  if (!cv) return <EmptyState icon={<FileText className="h-5 w-5" />} title="No CV uploaded" description="The candidate hasn't uploaded a CV yet." />;

  const download = async () => {
    try {
      saveBlob(await staffApi.cvDownload(d.candidate.id, cv.id), cv.filename);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Download failed");
    }
  };
  const ex = cv.extracted;
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
      <Card className="overflow-hidden xl:col-span-3">
        <CardHeader
          title={cv.filename}
          description={`Uploaded ${formatDateTime(cv.uploaded_at)} · ${cv.file_size < 1024 ? `${cv.file_size} B` : `${Math.round(cv.file_size / 1024)} KB`}`}
          action={
            cv.can_download ? (
              <Button size="sm" variant="secondary" onClick={download}>
                <Download className="h-3.5 w-3.5" />
                Download
              </Button>
            ) : (
              <span className="text-xs text-content-muted">Preview only · downloads are admin-only</span>
            )
          }
        />
        {!cv.previewable ? (
          <div className="p-5">
            <EmptyState icon={<FileText className="h-5 w-5" />} title="Preview not available" description="Only PDF, TXT and Markdown CVs can be previewed in the browser." />
          </div>
        ) : err ? (
          <div className="p-5">
            <ErrorState message={err} />
          </div>
        ) : isPdf ? (
          url ? <iframe title={`CV: ${cv.filename}`} src={url} className="h-[720px] w-full bg-white" /> : <Skeleton className="m-5 h-[600px]" />
        ) : text !== null ? (
          <pre className="max-h-[720px] overflow-auto whitespace-pre-wrap p-5 font-mono text-[0.8125rem] leading-6 text-content-secondary">{text}</pre>
        ) : (
          <Skeleton className="m-5 h-[600px]" />
        )}
      </Card>

      <div className="space-y-5 xl:col-span-2">
        <Card>
          <CardHeader title="Extracted from the CV" description="Parsed from the document text. Not verified." />
          <div className="space-y-4 p-5">
            {cv.summary && <p className="text-sm leading-6 text-content-secondary">{cv.summary}</p>}
            <Section title="Skills" items={ex.skills} chips />
            <Section title="Experience" items={ex.experience} />
            <Section title="Projects" items={ex.projects} />
            <Section title="Education" items={ex.education} />
            <Section title="Achievements" items={ex.achievements} />
          </div>
        </Card>
        <Card>
          <CardHeader title="VoxPrep suggestions" description={d.insights.note} />
          <div className="space-y-4 p-5">
            <Section title="CV skills not yet covered in any interview or practice" items={d.insights.cv_skills_without_interview_evidence} chips empty="Every CV skill has interview or practice evidence." />
            <Section title="Topics scoring below 60" items={d.insights.weak_topics} chips empty="No topic below 60 yet." />
            <Section title="Self-reported skills not found in the CV" items={d.insights.self_reported_not_in_cv} chips empty="None." />
          </div>
        </Card>
        {cv.claims.length > 0 && (
          <Card>
            <CardHeader title="CV claims" description="Statements extracted for interview follow-up" />
            <ul className="divide-y divide-borderc">
              {cv.claims.map((c) => (
                <li key={c.id} className="px-5 py-3">
                  <p className="text-sm font-medium text-content-primary">{c.title || c.claim_type}</p>
                  <p className="text-xs leading-5 text-content-muted">{c.claim_text}</p>
                  <p className="mt-1 text-[11px] text-content-muted">
                    Practised {c.practiced_count}× · {c.verified_explained ? "Explained in an interview" : "Not yet explained in an interview"}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {d.cv_history.length > 1 && (
          <Card>
            <CardHeader title="Earlier uploads" />
            <ul className="divide-y divide-borderc">
              {d.cv_history.map((h) => (
                <li key={h.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                  <span className="truncate text-content-secondary">{h.filename}</span>
                  <span className="text-xs text-content-muted">{h.is_active ? "Current" : formatDate(h.uploaded_at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Section({ title, items, chips = false, empty = "Nothing extracted." }: { title: string; items: string[]; chips?: boolean; empty?: string }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-content-muted">{title}</p>
      {chips ? (
        <Chips items={items} empty={empty} />
      ) : items.length ? (
        <ul className="list-disc space-y-1 pl-4 text-[0.8125rem] leading-5 text-content-secondary">
          {items.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-content-muted">{empty}</p>
      )}
    </div>
  );
}

function InterviewsTab({ cid }: { cid: number }) {
  const { data, error, loading, reload } = useLoad(() => staffApi.interviewsOf(cid), [cid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-64" />;
  if (!data.items.length) return <EmptyState icon={<MessageSquare className="h-5 w-5" />} title="No interviews yet" description="Mock and AI video interviews this candidate starts appear here." />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[760px]">
        <thead className="border-b border-borderc bg-surface-inset">
          <tr>
            <Th>Interview</Th>
            <Th>Type</Th>
            <Th>Date</Th>
            <Th>Duration</Th>
            <Th>Status</Th>
            <Th className="text-right">Overall</Th>
            <Th className="text-right">Technical</Th>
            <Th className="text-right">Communication</Th>
            <Th />
          </tr>
        </thead>
        <tbody className="divide-y divide-borderc">
          {data.items.map((s) => (
            <tr key={`${s.kind}-${s.id}`} className="hover:bg-surface-elevated">
              <Td className="font-medium text-content-primary">{s.title}</Td>
              <Td>{KIND_LABEL[s.kind]}</Td>
              <Td className="whitespace-nowrap">{formatDate(s.started_at)}</Td>
              <Td>{s.duration_min !== null ? `${s.duration_min} min` : "—"}</Td>
              <Td>
                <Badge tone={s.status === "completed" ? "success" : "warning"}>{s.status.replace(/_/g, " ")}</Badge>
              </Td>
              <Td className="text-right"><ScorePill score={s.overall_score} /></Td>
              <Td className="text-right"><ScorePill score={s.technical_score} /></Td>
              <Td className="text-right"><ScorePill score={s.communication_score} /></Td>
              <Td>
                <Link href={interviewHref(s.kind, s.id)} className="inline-flex items-center gap-1 text-xs font-medium text-primary-ink hover:underline">
                  Open <ExternalLink className="h-3 w-3" />
                </Link>
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function PracticeTab({ cid }: { cid: number }) {
  const { data, error, loading, reload } = useLoad(() => staffApi.practiceOf(cid), [cid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-64" />;
  if (!data.items.length) return <EmptyState icon={<Lightbulb className="h-5 w-5" />} title="No practice answers yet" description="Answers the candidate submits in Practice Questions appear here with their AI feedback." />;
  return (
    <div className="space-y-3">
      {data.items.map((a) => (
        <Card key={a.id} className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-content-muted">
                {a.topic} · {a.difficulty} · {formatDateTime(a.created_at)}
              </p>
              <p className="mt-1 text-sm font-medium text-content-primary">{a.question_text}</p>
            </div>
            <ScorePill score={a.overall_score} />
          </div>
          <p className="mt-3 whitespace-pre-line rounded-lg border border-borderc bg-surface-inset p-3 text-[0.8125rem] leading-6 text-content-secondary">{a.answer_text}</p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-medium text-content-muted">Covered</p>
              <Chips items={a.correct_concepts} empty="None detected" />
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-content-muted">Missing</p>
              <Chips items={a.missing_concepts} empty="None" />
            </div>
          </div>
          {a.feedback && <p className="mt-3 text-[0.8125rem] leading-6 text-content-secondary">{a.feedback}</p>}
          <p className="mt-2 text-[11px] text-content-muted">Scored by: {a.evaluation_mode === "groq" ? "AI model" : "rule-based evaluator"}</p>
        </Card>
      ))}
    </div>
  );
}

function ActivityTab({ cid }: { cid: number }) {
  const { data, error, loading, reload } = useLoad(() => staffApi.activity(cid), [cid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-64" />;
  if (!data.items.length) return <EmptyState icon={<UserCircle2 className="h-5 w-5" />} title="No recorded activity" description="Sign-ins, uploads and interview events are logged here." />;
  return (
    <Card>
      <ol className="divide-y divide-borderc">
        {data.items.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
            <span className="text-[0.8125rem] capitalize text-content-secondary">{a.label}</span>
            <span className="shrink-0 text-xs text-content-muted">{formatDateTime(a.at)}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

const RATING_KEYS = ["technical", "communication", "problem_solving"] as const;

function NotesTab({ d, onReview }: { d: CandidateProfile; onReview: (s: ReviewStatus, by: string) => void }) {
  const { toast } = useToast();
  const cid = d.candidate.id;
  const { data, error, loading, reload, setData } = useLoad(() => staffApi.notes(cid), [cid]);
  const [kind, setKind] = useState<Note["kind"]>("note");
  const [body, setBody] = useState("");
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [del, setDel] = useState<Note | null>(null);

  const save = async () => {
    setSaving(true);
    try {
      const n = await staffApi.addNote(cid, { kind, body, ratings: kind === "evaluation" ? ratings : {} });
      setData({ items: [n, ...(data?.items ?? [])] });
      setBody("");
      setRatings({});
      toast("success", "Saved");
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };
  const setStatus = async (s: ReviewStatus) => {
    try {
      const r = await staffApi.setReviewStatus(cid, s);
      onReview(r.status, r.updated_by);
      toast("success", `Review status: ${REVIEW_LABELS[s]}`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Could not update");
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader title="Add a note" description="Internal only. Candidates never see notes or evaluations." />
          <div className="space-y-3 p-5">
            <Tabs tabs={[{ id: "note", label: "Comment" }, { id: "evaluation", label: "Evaluation" }]} active={kind} onChange={(k) => setKind(k as Note["kind"])} />
            <Textarea aria-label="Note" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder={kind === "note" ? "What did you notice?" : "Overall assessment, evidence and recommendation"} />
            {kind === "evaluation" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {RATING_KEYS.map((k) => (
                  <label key={k} className="text-xs text-content-muted">
                    <span className="capitalize">{k.replace("_", " ")}</span>
                    <Select value={ratings[k] ?? ""} onChange={(e) => setRatings({ ...ratings, [k]: Number(e.target.value) })} className="mt-1">
                      <option value="">Not rated</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n} / 5
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
            )}
            <div className="flex justify-end">
              <Button onClick={save} disabled={saving || body.trim().length < 2}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </Card>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading || !data ? (
          <Skeleton className="h-40" />
        ) : data.items.length === 0 ? (
          <EmptyState icon={<MessageSquare className="h-5 w-5" />} title="No notes yet" description="Notes and evaluations from reviewers and admins appear here." />
        ) : (
          data.items.map((n) => (
            <Card key={n.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-content-muted">
                  <span className="font-medium text-content-primary">{n.author_name}</span> ({n.author_role}) · {formatDateTime(n.created_at)}
                  {n.kind === "evaluation" && <Badge tone="ai" className="ml-2">Evaluation</Badge>}
                </p>
                {n.can_delete && (
                  <Button size="sm" variant="ghost" aria-label="Delete note" onClick={() => setDel(n)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              <p className="mt-2 whitespace-pre-line text-sm leading-6 text-content-secondary">{n.body}</p>
              {Object.keys(n.ratings).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {Object.entries(n.ratings).map(([k, v]) => (
                    <Badge key={k}>
                      {k.replace("_", " ")}: {v}/5
                    </Badge>
                  ))}
                </div>
              )}
            </Card>
          ))
        )}
      </div>
      <Card className="h-fit">
        <CardHeader title="Review status" description={d.review.updated_by ? `Last set by ${d.review.updated_by} · ${formatDateTime(d.review.updated_at)}` : "Not set yet"} />
        <div className="space-y-1.5 p-3">
          {REVIEW_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => s !== d.review.status && setStatus(s)}
              aria-pressed={s === d.review.status}
              className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                s === d.review.status ? "border-primary/60 bg-brand-soft font-medium text-primary-ink" : "border-borderc-strong text-content-secondary hover:bg-surface-elevated"
              }`}
            >
              {REVIEW_LABELS[s]}
              {s === d.review.status && <span className="text-xs">Current</span>}
            </button>
          ))}
        </div>
      </Card>
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        title="Delete this note?"
        description="This can't be undone."
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!del) return;
          try {
            await staffApi.deleteNote(del.id);
            setData({ items: (data?.items ?? []).filter((x) => x.id !== del.id) });
          } catch (e) {
            toast("error", e instanceof Error ? e.message : "Could not delete");
          }
          setDel(null);
        }}
      />
    </div>
  );
}
