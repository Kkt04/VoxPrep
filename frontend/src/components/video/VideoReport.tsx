"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  AudioLines,
  CheckCircle2,
  ChevronDown,
  Clock,
  Info,
  Lightbulb,
  Lock,
  Pause,
  Play,
  Quote,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, ButtonLink, Card, CardHeader, ConfirmDialog, ErrorState, Skeleton } from "@/components/ui/Primitives";
import { AnimatedNumber, Collapsible, InfoTip, ProgressRing } from "@/components/ui/Motion";
import { ApiError } from "@/lib/api/client";
import { INTERVIEW_TYPE_LABELS, liveInterviewApi, type LiveMessage, type LiveReport, type LiveSession, type QuestionFeedback } from "@/lib/api/liveInterview";
import { staffApi } from "@/lib/api/staff";
import { cn, formatDate, formatDateTime, formatDuration } from "@/lib/utils";

function ScoreRing({ label, value, tip, size = 92 }: { label: string; value: number | null; tip: string; size?: number }) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <ProgressRing value={value} size={size} stroke={8} label={label}>
        <span className="text-xl font-semibold text-content-primary">{value === null ? "—" : <AnimatedNumber value={Math.round(value)} />}</span>
      </ProgressRing>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-content-secondary">
        {label}
        <InfoTip label={`About ${label}`}>{tip}</InfoTip>
      </span>
    </div>
  );
}

function scoreTone(v: number | null) {
  if (v === null) return "neutral" as const;
  return v >= 75 ? ("success" as const) : v >= 55 ? ("accent" as const) : ("warning" as const);
}

function AnswerAudio({ sessionId, messageId }: { sessionId: number; messageId: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "paused" | "error">("idle");
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(
    () => () => {
      audio.current?.pause();
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  const toggle = async () => {
    if (state === "playing") {
      audio.current?.pause();
      return;
    }
    if (audio.current && url) {
      void audio.current.play();
      return;
    }
    setState("loading");
    try {
      const blob = await liveInterviewApi.answerAudio(sessionId, messageId);
      const u = URL.createObjectURL(blob);
      const a = new Audio(u);
      a.onplay = () => setState("playing");
      a.onpause = () => setState("paused");
      a.onended = () => setState("paused");
      audio.current = a;
      setUrl(u);
      await a.play();
    } catch {
      setState("error");
    }
  };
  return (
    <Button size="sm" variant="secondary" onClick={toggle} loading={state === "loading"}>
      {state === "playing" ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      {state === "error" ? "Unavailable" : state === "playing" ? "Pause" : "Play my answer"}
    </Button>
  );
}

function ChartTip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const q = payload[0].payload as { label: string; question: string; score: number | null };
  return (
    <div className="max-w-xs rounded-xl border border-borderc bg-surface-card px-3 py-2 text-xs shadow-pop">
      <p className="font-semibold text-content-primary">
        {q.label} · {q.score ?? "not scored"}
      </p>
      <p className="mt-0.5 line-clamp-3 text-content-secondary">{q.question}</p>
      <p className="mt-1 text-[10px] text-content-muted">Click to open the feedback</p>
    </div>
  );
}

/**
 * AI video interview report. `staff` renders the read-only reviewer/admin view: loaded through /api/staff (which
 * checks the reviewer's assignment), with no delete controls and no answer-audio playback (audio stays owner-only).
 */
export function VideoReport({ staff = false }: { staff?: boolean }) {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const router = useRouter();
  const { toast } = useToast();
  const [data, setData] = useState<{ session: LiveSession; report: LiveReport; transcript: LiveMessage[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [open, setOpen] = useState<number | null>(0);
  const [confirm, setConfirm] = useState<"recordings" | "interview" | null>(null);
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const itemRefs = useRef<Record<number, HTMLLIElement | null>>({});

  const load = useCallback(async () => {
    setError(null);
    setNotReady(false);
    try {
      setData(staff ? ((await staffApi.videoReport(id)) as unknown as { session: LiveSession; report: LiveReport; transcript: LiveMessage[] }) : await liveInterviewApi.report(id));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setNotReady(true);
      else setError(err instanceof ApiError && err.status === 404 ? "This interview does not exist or belongs to another account." : err instanceof Error ? err.message : "Could not load the report.");
    }
  }, [id, staff]);

  useEffect(() => {
    if (Number.isFinite(id)) load();
  }, [id, load]);

  const answerMsgs = useMemo(() => (data?.transcript ?? []).filter((m) => m.role === "candidate" && (m.kind === "answer" || m.kind === "skip")), [data]);
  const chart = useMemo(
    () =>
      (data?.report.question_feedback ?? []).map((q, i) => ({
        i,
        label: `Q${i + 1}`,
        question: q.question,
        score: q.score,
        plotted: q.score ?? 0,
      })),
    [data]
  );

  const jump = (i: number) => {
    setOpen(i);
    requestAnimationFrame(() => itemRefs.current[i]?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const generate = async () => {
    setGenerating(true);
    try {
      await liveInterviewApi.end(id);
      await load();
    } catch (err) {
      toast("error", "Report failed", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setGenerating(false);
    }
  };

  const doConfirm = async () => {
    setBusy(true);
    try {
      if (confirm === "recordings") {
        const r = await liveInterviewApi.deleteRecordings(id);
        toast("success", "Recordings deleted", `${r.deleted} answer recording(s) removed. Transcript and report are kept.`);
        await load();
      } else if (confirm === "interview") {
        await liveInterviewApi.remove(id);
        toast("success", "Interview deleted", "Transcript, report and recordings were removed.");
        router.push("/interviews/video");
      }
    } catch (err) {
      toast("error", "Delete failed", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  if (notReady) {
    return (
      <AppShell>
        <Card className="mx-auto max-w-lg p-6 text-center">
          <Clock className="mx-auto h-6 w-6 text-accent-ink" />
          <p className="mt-2 text-sm font-semibold text-content-primary">This interview hasn&apos;t finished</p>
          <p className="mt-1 text-xs text-content-secondary">{staff ? "The candidate hasn't ended this interview yet, so there is no report." : "Return to the room to continue, or end it now to generate a report from the answers so far."}</p>
          {!staff && <div className="mt-4 flex justify-center gap-2">
            <ButtonLink href={`/interviews/video/${id}`} variant="secondary">
              Back to the interview
            </ButtonLink>
            <Button onClick={generate} loading={generating}>
              End &amp; generate report
            </Button>
          </div>}
        </Card>
      </AppShell>
    );
  }
  if (error) {
    return (
      <AppShell>
        <ErrorState message={error} onRetry={load} />
      </AppShell>
    );
  }
  if (!data) {
    return (
      <AppShell>
        <div className="space-y-4">
          <Skeleton className="h-48" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Skeleton className="h-72 lg:col-span-2" />
            <Skeleton className="h-72" />
          </div>
        </div>
      </AppShell>
    );
  }

  const { session, report } = data;
  const d = report.delivery;
  const recordingsLive = !staff && session.record_audio && !session.recordings_deleted_at;
  const hasAnyAudio = answerMsgs.some((m) => m.has_audio);

  return (
    <AppShell>
      <div className="space-y-5">
        <Link href={staff ? "/admin/interviews" : "/interviews/video"} className="inline-flex items-center gap-1 text-xs font-medium text-content-muted hover:text-primary-ink">
          <ArrowLeft className="h-3.5 w-3.5" /> {staff ? "All interviews" : "All video interviews"}
        </Link>

        {/* headline */}
        <div className="border-gradient relative overflow-hidden rounded-card p-5 shadow-card sm:p-6">
          <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative grid grid-cols-1 items-center gap-6 lg:grid-cols-[auto_1fr]">
            <div className="flex flex-col items-center">
              <ProgressRing value={report.overall_score} size={136} stroke={11} label="Overall score">
                <span className="text-3xl font-semibold text-content-primary">{report.overall_score === null ? "—" : <AnimatedNumber value={Math.round(report.overall_score)} />}</span>
                <span className="text-[11px] text-content-muted">overall</span>
              </ProgressRing>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ai">{INTERVIEW_TYPE_LABELS[session.interview_type]}</Badge>
                <Badge tone="accent" className="capitalize">
                  {session.difficulty}
                </Badge>
                <Badge>{formatDate(session.ended_at ?? session.created_at)}</Badge>
                <Badge tone={report.mode === "groq" ? "ai" : "neutral"}>{report.mode === "groq" ? `LLM feedback${report.model_identifier ? ` · ${report.model_identifier}` : ""}` : "Rule-based feedback"}</Badge>
              </div>
              <h1 className="mt-2 text-xl font-semibold tracking-tight text-content-primary sm:text-2xl">{session.title}</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-content-secondary">{report.summary}</p>
              <p className="mt-2 text-xs text-content-muted">
                Answered {report.answered} of {report.asked} question(s) · {formatDuration(session.elapsed_s)} in the room
              </p>
            </div>
          </div>
          <div className="relative mt-6 grid grid-cols-2 gap-4 border-t border-borderc pt-5 sm:grid-cols-4">
            <ScoreRing label="Technical" value={report.technical_score} tip="Accuracy and depth on technical questions, from the concepts your answers covered or missed." />
            <ScoreRing label="Communication" value={report.communication_score} tip="Structure and clarity of the answers' content: direct answer, examples, reasoning. Not a judgement of accent or personality." />
            <ScoreRing label="Problem solving" value={report.problem_solving_score} tip="Whether answers reasoned through trade-offs, steps and outcomes." />
            <ScoreRing label="Relevance" value={report.relevance_score} tip="How directly the answers addressed the question that was asked." />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Score by question" description="Click a bar to open its feedback" />
            <div className="h-56 p-4">
              {chart.length === 0 ? (
                <p className="py-16 text-center text-xs text-content-muted">No answered questions to chart.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={30} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: "rgb(var(--c-primary-soft))" }} />
                    <Bar dataKey="plotted" name="Score" radius={[8, 8, 0, 0]} maxBarSize={56} className="cursor-pointer" onClick={(p: { i?: number }) => p?.i !== undefined && jump(p.i)} animationDuration={800}>
                      {chart.map((c) => (
                        <Cell key={c.i} fill={c.score === null ? "var(--border-strong)" : c.score < 55 ? "var(--chart-3)" : c.i === open ? "var(--chart-2)" : "var(--chart-1)"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-content-primary">
              <AudioLines className="h-4 w-4 text-primary-ink" /> Delivery (measured)
            </p>
            {d.measured_answers === 0 ? (
              <p className="mt-2 text-xs text-content-muted">No spoken answers were measured (typed answers have no delivery data).</p>
            ) : (
              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                  <dt className="text-content-muted">Speaking pace</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-content-primary">{d.avg_wpm ?? "—"}<span className="ml-1 text-[11px] font-normal text-content-muted">WPM</span></dd>
                  <dd className="text-[10px] text-content-muted">Clear range ≈ 115–160</dd>
                </div>
                <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                  <dt className="text-content-muted">Filler words</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-content-primary">{d.filler_per_min ?? "—"}<span className="ml-1 text-[11px] font-normal text-content-muted">/min</span></dd>
                  <dd className="text-[10px] text-content-muted">{d.filler_total} total</dd>
                </div>
                <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                  <dt className="text-content-muted">Avg answer length</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-content-primary">{d.avg_answer_s !== null ? formatDuration(d.avg_answer_s) : "—"}</dd>
                </div>
                <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                  <dt className="text-content-muted">Long pauses</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-content-primary">{d.long_pauses}</dd>
                </div>
              </dl>
            )}
            <p className="mt-3 flex gap-1.5 rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-[11px] leading-4 text-content-muted">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" />
              {d.note || "Measured from audio only. VoxPrep does not infer confidence, emotion or personality, and never analyses your video."}
            </p>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="p-5">
            <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-success-ink">
              <CheckCircle2 className="h-4 w-4" /> Strengths
            </p>
            {report.strengths.length ? (
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                {report.strengths.map((s, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                    {s}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-content-muted">Not enough answered content to identify strengths.</p>
            )}
          </Card>
          <Card className="p-5">
            <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-warning-ink">
              <TriangleAlert className="h-4 w-4" /> What to improve
            </p>
            {report.improvements.length ? (
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                {report.improvements.map((s, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
                    {s}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-content-muted">No specific improvements flagged.</p>
            )}
          </Card>
        </div>

        {/* per-question */}
        <Card>
          <CardHeader title="Question-by-question feedback" description="Evidence quotes are taken verbatim from your answers" />
          <ol className="divide-y divide-borderc">
            {report.question_feedback.map((q: QuestionFeedback, i) => {
              const msg = answerMsgs[i];
              const isOpen = open === i;
              return (
                <li key={i} ref={(el) => {
                  itemRefs.current[i] = el;
                }}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : i)}
                    className="flex w-full items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-surface-elevated/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-semibold text-primary-ink ring-1 ring-primary-tint">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-content-primary">{q.question}</span>
                      <span className="mt-0.5 block text-[11px] text-content-muted">
                        {q.topic}
                        {q.kind ? ` · ${q.kind}` : ""}
                      </span>
                    </span>
                    <Badge tone={scoreTone(q.score)}>{q.score === null ? (msg?.kind === "skip" ? "Skipped" : "Not scored") : `${Math.round(q.score)}/100`}</Badge>
                    <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-content-muted transition-transform", isOpen && "rotate-180")} />
                  </button>
                  {isOpen && (
                    <div className="animate-fade-up space-y-3 px-5 pb-5 pl-14">
                      {q.answer_excerpt && (
                        <div className="rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-xs leading-5 text-content-secondary">
                          <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-content-muted">Your answer{msg?.transcript_source === "typed" ? " (typed)" : ""}</span>
                          {q.answer_excerpt}
                        </div>
                      )}
                      <p className="text-sm leading-6 text-content-primary">{q.feedback}</p>
                      {q.evidence.length > 0 && (
                        <div className="space-y-1.5">
                          {q.evidence.map((e, k) => (
                            <p key={k} className="flex gap-2 rounded-lg border-l-2 border-accent bg-accent-soft/60 px-3 py-1.5 text-xs italic text-content-secondary">
                              <Quote className="mt-0.5 h-3 w-3 shrink-0 text-accent-ink" />“{e}”
                            </p>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {q.covered.map((c) => (
                          <Badge key={`c-${c}`} tone="success">
                            ✓ {c}
                          </Badge>
                        ))}
                        {q.missing.map((c) => (
                          <Badge key={`m-${c}`} tone="warning">
                            Missing: {c}
                          </Badge>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {msg?.has_audio && recordingsLive && <AnswerAudio sessionId={id} messageId={msg.id} />}
                        {q.topic && (
                          <ButtonLink href={`/workspace/question-bank?topic=${encodeURIComponent(q.topic)}`} size="sm" variant="ghost">
                            Practise this topic
                          </ButtonLink>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
            {report.question_feedback.length === 0 && <li className="px-5 py-8 text-center text-xs text-content-muted">No questions were answered in this interview.</li>}
          </ol>
        </Card>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="p-5">
            <p className="text-sm font-semibold text-content-primary">Concepts to review</p>
            {report.missing_concepts.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {report.missing_concepts.map((c) => (
                  <Link key={c} href={`/workspace/question-bank?topic=${encodeURIComponent(c)}`} className="transition-transform hover:-translate-y-px">
                    <Badge tone="warning">{c}</Badge>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-content-muted">No missing concepts were detected.</p>
            )}
          </Card>
          <Card className="p-5">
            <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-content-primary">
              <Lightbulb className="h-4 w-4 text-accent-ink" /> Prepare for these follow-ups
            </p>
            {report.follow_up_prep.length ? (
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                {report.follow_up_prep.map((s, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                    {s}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-content-muted">Nothing specific. Try a harder difficulty next time.</p>
            )}
          </Card>
        </div>

        <Collapsible title="Full transcript" aside={`${data.transcript.filter((m) => m.kind !== "meta" && m.kind !== "empty").length} messages`}>
          <ol className="space-y-2">
            {data.transcript
              .filter((m) => m.kind !== "meta" && m.kind !== "empty")
              .map((m) => (
                <li key={m.id} className="text-xs leading-5">
                  <span className={cn("mr-2 font-semibold", m.role === "interviewer" ? "text-accent-ink" : "text-primary-ink")}>{m.role === "interviewer" ? "Ava" : "You"}</span>
                  <span className="text-content-secondary">{m.kind === "skip" ? <em>skipped</em> : m.role === "candidate" && !m.text.trim() ? <em>no answer heard</em> : m.text}</span>
                  <span className="ml-2 text-[10px] text-content-faint">{formatDateTime(m.created_at)}</span>
                </li>
              ))}
          </ol>
        </Collapsible>

        {/* privacy (owner only) */}
        {!staff && <><Card className="p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-content-primary">
                <Lock className="h-4 w-4 text-accent-ink" /> Your data
              </p>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-content-secondary">
                {session.recordings_deleted_at
                  ? `Answer recordings were deleted on ${formatDate(session.recordings_deleted_at)}. The transcript and report remain until you delete the interview.`
                  : recordingsLive && hasAnyAudio
                    ? `Answer audio is stored with your consent and will be deleted automatically on ${formatDate(session.recordings_expire_at)}. Only you can play it.`
                    : "No answer audio was stored for this interview. Video is never stored."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {recordingsLive && hasAnyAudio && (
                <Button variant="secondary" size="sm" onClick={() => setConfirm("recordings")}>
                  <Trash2 className="h-3.5 w-3.5" /> Delete recordings
                </Button>
              )}
              <Button variant="danger" size="sm" onClick={() => setConfirm("interview")}>
                <Trash2 className="h-3.5 w-3.5" /> Delete interview
              </Button>
            </div>
          </div>
        </Card>

        <div className="flex flex-wrap justify-end gap-2">
          <ButtonLink href="/dashboard" variant="secondary">
            Dashboard
          </ButtonLink>
          <ButtonLink href="/interviews/video">
            <RotateCcw className="h-4 w-4" /> New video interview
          </ButtonLink>
        </div></>}
      </div>

      {!staff && <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        onConfirm={doConfirm}
        loading={busy}
        title={confirm === "recordings" ? "Delete answer recordings?" : "Delete this interview?"}
        description={confirm === "recordings" ? "Saved answer audio will be permanently removed. Your transcript and report stay." : "This permanently removes the transcript, report and any saved answer audio."}
        confirmLabel={confirm === "recordings" ? "Delete recordings" : "Delete interview"}
      />}
    </AppShell>
  );
}
