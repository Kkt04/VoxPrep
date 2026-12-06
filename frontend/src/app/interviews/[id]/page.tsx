"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  AudioWaveform,
  CheckCircle2,
  Download,
  Flag,
  Loader2,
  Mic,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Upload,
} from "lucide-react";
import { ReplayPanel } from "@/components/interviews/ReplayPanel";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, ErrorState, Input, Select, Skeleton, Textarea } from "@/components/ui/Primitives";
import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import { interviewsApi } from "@/lib/api/modules";
import type { InterviewSessionDetail, InterviewTurn } from "@/lib/api/types";
import { formatDateTime, formatDuration } from "@/lib/utils";

function InterviewDetailContent() {
  const params = useParams<{ id: string }>();
  const sessionId = Number(params.id);
  const searchParams = useSearchParams();
  const requestedTurn = Number(searchParams.get("turn")) || null;
  const { toast } = useToast();
  const { user } = useAuth();

  const [session, setSession] = useState<InterviewSessionDetail | null>(null);
  const [selectedTurnId, setSelectedTurnId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Answer composer state
  const [answerText, setAnswerText] = useState("");
  const [referenceText, setReferenceText] = useState("");
  const [asrProvider, setAsrProvider] = useState("auto");
  const [evaluatingTurnId, setEvaluatingTurnId] = useState<number | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [generateFollowup, setGenerateFollowup] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [completing, setCompleting] = useState(false);

  const recorder = useAudioRecorder();

  const loadSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await interviewsApi.get(sessionId);
      setSession(data);
      setSelectedTurnId((prev) => {
        if (prev && data.turns.some((t) => t.id === prev)) return prev;
        if (requestedTurn && data.turns.some((t) => t.id === requestedTurn)) return requestedTurn;
        const firstUnanswered = data.turns.find((t) => !t.answered_at);
        return (firstUnanswered || data.turns[0])?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load interview session");
    } finally {
      setLoading(false);
    }
  }, [sessionId, requestedTurn]);

  // Refresh after notes/bookmarks/reviews without flashing the loading skeleton.
  const reloadQuiet = useCallback(async () => {
    try {
      setSession(await interviewsApi.get(sessionId));
    } catch {
      /* keep current view; next action surfaces errors */
    }
  }, [sessionId]);

  useEffect(() => {
    if (!Number.isNaN(sessionId)) loadSession();
  }, [sessionId, loadSession]);

  // Sync live browser speech transcript into answer box while recording
  useEffect(() => {
    if (recorder.liveTranscript) {
      setAnswerText(recorder.liveTranscript);
    }
  }, [recorder.liveTranscript]);

  const activeTurn: InterviewTurn | undefined = session?.turns.find((t) => t.id === selectedTurnId) || session?.turns[0];

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !activeTurn) return;

    const audio = uploadedFile || recorder.audioBlob;
    if (!audio && !answerText.trim()) {
      toast("error", "Answer required", "Record audio, upload an audio file, or enter your written answer.");
      return;
    }

    setSubmitting(true);
    setEvaluatingTurnId(activeTurn.id);
    try {
      const res = await interviewsApi.submitAnswer(session.id, activeTurn.id, {
        audio,
        audioFilename: uploadedFile ? uploadedFile.name : "mic_answer.wav",
        answer_text: answerText.trim(),
        transcript_text: answerText.trim(),
        reference_transcript: referenceText.trim(),
        // "auto": the server transcribes recordings with its default ASR when there is no typed/caption text.
        asr_provider: asrProvider === "auto" ? (answerText.trim() ? "" : "auto") : asrProvider,
        generate_followup: generateFollowup,
      });

      if (res.evaluation_error) {
        toast("error", "Answer saved, evaluation failed", res.evaluation_error);
      } else {
        toast("success", "Answer evaluated", `Score: ${res.turn.overall_score}/100`);
      }
      if (res.asr_note) toast("info", "Speech-to-text", res.asr_note);

      recorder.resetRecording();
      setUploadedFile(null);
      setAnswerText("");
      setReferenceText("");
      await loadSession();
      if (res.followup_turn) {
        setSelectedTurnId(res.followup_turn.id);
      }
    } catch (err) {
      toast("error", "Submission failed", err instanceof Error ? err.message : "Could not submit answer");
    } finally {
      setSubmitting(false);
      setEvaluatingTurnId(null);
    }
  };

  const handleRetryEvaluation = async (turnId: number) => {
    if (!session) return;
    setEvaluatingTurnId(turnId);
    try {
      const res = await interviewsApi.retryEvaluation(session.id, turnId);
      if (res.evaluation_error) toast("error", "Evaluation still unavailable", res.evaluation_error);
      else toast("success", "Answer evaluated", `Score: ${res.turn.overall_score}/100`);
      await reloadQuiet();
    } catch (err) {
      toast("error", "Retry failed", err instanceof Error ? err.message : "Could not evaluate");
    } finally {
      setEvaluatingTurnId(null);
    }
  };

  const handleComplete = async () => {
    if (!session) return;
    setCompleting(true);
    try {
      const updated = await interviewsApi.complete(session.id);
      setSession(updated);
      toast("success", "Evaluation report generated", `Overall score: ${updated.overall_score}/100`);
    } catch (err) {
      toast("error", "Cannot complete session", err instanceof Error ? err.message : "Complete failed");
    } finally {
      setCompleting(false);
    }
  };

  const handleDownloadMarkdown = async () => {
    if (!session) return;
    try {
      const blob = await interviewsApi.downloadMarkdownReport(session.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `voxprep-report-${session.id}.md`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast("error", "Download failed", err instanceof Error ? err.message : "Could not export report");
    }
  };

  return (
    <AppShell>
      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={loadSession} />
      ) : session ? (
        <div className="space-y-6">
          {/* Top header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <Link
                href="/interviews"
                className="inline-flex items-center gap-1 text-xs font-medium text-content-muted hover:text-content-primary"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Interviews
              </Link>
              <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-content-primary">{session.title}</h1>
                <Badge tone={session.status === "completed" ? "success" : "warning"}>
                  {session.status === "completed" ? "Completed" : "In Progress"}
                </Badge>
                <Badge tone="neutral">{session.difficulty}</Badge>
              </div>
              <p className="mt-1 text-xs text-content-muted">
                {session.target_role} · Started {formatDateTime(session.started_at)} · Duration{" "}
                {formatDuration(session.duration_s)} · Evaluation mode: {session.evaluation_mode}
              </p>
              {session.modes && session.modes.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {session.modes.map((m, i) => (
                    <Badge key={i} tone="accent">
                      {m.mode.replace(/_/g, " ")} · {m.count}q · {m.duration_minutes}m
                    </Badge>
                  ))}
                  {session.interviewer_persona && <Badge>{session.interviewer_persona.replace(/_/g, " ")}</Badge>}
                  {session.interview_language && <Badge>{session.interview_language}</Badge>}
                  {session.rubric_version && <Badge>rubric {session.rubric_version}</Badge>}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {session.status === "completed" ? (
                <Button variant="secondary" onClick={handleDownloadMarkdown}>
                  <Download className="h-4 w-4" />
                  Export Report (.md)
                </Button>
              ) : (
                <Button onClick={handleComplete} loading={completing}>
                  <Flag className="h-4 w-4" />
                  Complete &amp; Generate Report
                </Button>
              )}
            </div>
          </div>

          {session.evaluation_mode === "heuristic_fallback" ? (
            <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-2.5 text-xs text-content-secondary">
              This session&apos;s report was produced by the offline keyword rubric, not the LLM judge.
            </div>
          ) : null}

          {/* Completed Report Summary */}
          {session.status === "completed" && (
            <Card className="p-5 sm:p-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="space-y-3 lg:col-span-2">
                  <h2 className="text-sm font-semibold text-content-primary">Evaluation Report Summary</h2>
                  <p className="text-sm leading-relaxed text-content-secondary">{session.report_summary}</p>
                  <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-borderc bg-surface-inset p-3.5">
                      <p className="text-xs font-semibold text-success-ink">Strengths</p>
                      <ul className="mt-2 space-y-1.5 text-xs text-content-secondary">
                        {(session.strengths || []).map((st, i) => (
                          <li key={i}>• {st}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-borderc bg-surface-inset p-3.5">
                      <p className="text-xs font-semibold text-warning-ink">Areas to Improve</p>
                      <ul className="mt-2 space-y-1.5 text-xs text-content-secondary">
                        {(session.improvements || []).map((im, i) => (
                          <li key={i}>• {im}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-xl border border-borderc bg-surface-inset p-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-content-muted">Technical Evaluation</span>
                      <span className="text-xl font-semibold tabular-nums text-primary-ink">
                        {session.technical_score ?? "—"}/100
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-content-muted">Speech &amp; Communication</span>
                      <span className="font-mono font-semibold tabular-nums text-success-ink">
                        {session.communication_score ?? "—"}/100
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-borderc pt-2 text-xs">
                      <span className="text-content-muted">Combined Reference</span>
                      <span className="font-mono font-semibold tabular-nums">{session.overall_score ?? "—"}/100</span>
                    </div>
                  </div>

                  {session.recommended_topics && session.recommended_topics.length > 0 && (
                    <div className="mt-4 border-t border-borderc pt-3">
                      <p className="text-[11px] font-medium text-content-muted">Recommended Focus</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {session.recommended_topics.map((t) => (
                          <Badge key={t} tone="accent">
                            {t}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* Turn Navigator + Active Question / Replay */}
          <div id="replay" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left sidebar: question turns */}
            <Card className="lg:col-span-4">
              <CardHeader
                title={`Questions (${session.answered_count ?? 0}/${session.question_count})`}
                description="Select a turn to answer or inspect"
              />
              <div className="divide-y divide-borderc">
                {session.turns.map((t) => {
                  const selected = activeTurn?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTurnId(t.id)}
                      aria-current={selected ? "true" : undefined}
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        selected ? "bg-primary/10" : "hover:bg-surface-elevated/60"
                      } ${t.is_followup ? "border-l-2 border-primary/40 pl-6" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-content-primary">
                          Q{t.turn_index} · {t.topic}
                          {(t.bookmarked || t.needs_revision) && (
                            <span className="ml-1.5 rounded-full bg-note/15 px-2 py-0.5 text-[10px] text-note">
                              {t.needs_revision ? "Revise" : "Saved"}
                            </span>
                          )}
                          {t.is_followup && (
                            <span className="ml-1.5 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] text-primary-ink">
                              Follow-up
                            </span>
                          )}
                        </span>
                        <TurnStatus turn={t} evaluating={evaluatingTurnId === t.id} />
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-content-secondary">{t.question_text}</p>
                    </button>
                  );
                })}
              </div>
            </Card>

            {/* Right panel: active turn */}
            <div className="space-y-4 lg:col-span-8">
              {activeTurn && (
                <Card className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge tone="accent">{activeTurn.topic}</Badge>
                      <Badge tone="neutral">{activeTurn.difficulty}</Badge>
                      <Badge tone="neutral">{activeTurn.interview_mode.replace(/_/g, " ")}</Badge>
                      {activeTurn.is_followup && <Badge tone="warning">Adaptive Follow-up</Badge>}
                    </div>
                    <span className="min-w-0 break-words text-[11px] text-content-muted">Grounded in: {activeTurn.grounded_in}</span>
                  </div>

                  <h2 className="mt-3 break-words text-base font-semibold leading-snug text-content-primary sm:text-lg">
                    {activeTurn.question_text}
                  </h2>

                  {activeTurn.answered_at && (activeTurn.evaluation_status === "failed" || activeTurn.evaluation_status === "needs_answer") && (
                    <div className="mt-4 flex flex-col gap-3 rounded-lg border border-warning-line bg-warning-soft p-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs text-warning-ink">
                        {activeTurn.evaluation_error || "This answer has not been evaluated yet."}
                      </p>
                      {activeTurn.evaluation_status === "failed" && session.status !== "completed" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={evaluatingTurnId === activeTurn.id}
                          onClick={() => handleRetryEvaluation(activeTurn.id)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry evaluation
                        </Button>
                      )}
                    </div>
                  )}
                  {activeTurn.answered_at ? (
                    <ReplayPanel
                      sessionId={session.id}
                      sessionOwnerIsMe={!session.user_id || session.user_id === user?.id}
                      turn={activeTurn}
                      onChanged={reloadQuiet}
                    />
                  ) : (
                    <form onSubmit={handleSubmitAnswer} className="mt-5 space-y-4 border-t border-borderc pt-5">
                      {/* Microphone recorder */}
                      <div className="rounded-lg border border-borderc bg-surface-inset p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <AudioWaveform className="h-4 w-4 text-primary-ink" />
                            <div>
                              <p className="text-xs font-medium text-content-primary">
                                Microphone Answer Recorder (16kHz WAV)
                              </p>
                              <p className="text-[11px] text-content-muted">
                                {recorder.recording
                                  ? `Recording... ${formatDuration(recorder.elapsedS)}`
                                  : recorder.audioBlob
                                  ? `Recorded ${formatDuration(recorder.elapsedS)} WAV ready`
                                  : "Record directly or upload a .wav/.flac/.mp3 answer"}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {!recorder.recording ? (
                              <Button type="button" variant="secondary" size="sm" onClick={recorder.startRecording}>
                                <Mic className="h-3.5 w-3.5 text-danger" />
                                Record
                              </Button>
                            ) : (
                              <Button type="button" variant="danger" size="sm" onClick={recorder.stopRecording}>
                                <Square className="h-3.5 w-3.5" />
                                Stop
                              </Button>
                            )}
                            {recorder.audioBlob && (
                              <Button type="button" variant="ghost" size="sm" onClick={recorder.resetRecording}>
                                <RotateCcw className="h-3.5 w-3.5" />
                                Clear
                              </Button>
                            )}
                          </div>
                        </div>

                        {recorder.recording && (
                          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-card">
                            <div
                              className="h-full bg-primary-strong transition-all duration-75"
                              style={{ width: `${Math.max(5, Math.round(recorder.level * 100))}%` }}
                            />
                          </div>
                        )}

                        {recorder.audioUrl && (
                          <audio controls src={recorder.audioUrl} className="mt-3 h-9 w-full" />
                        )}

                        {recorder.error && <p className="mt-2 text-xs text-danger">{recorder.error}</p>}

                        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-borderc pt-3">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-primary-ink hover:underline">
                            <Upload className="h-3.5 w-3.5" />
                            <span>{uploadedFile ? uploadedFile.name : "Or upload audio file (.wav, .flac, .mp3)"}</span>
                            <input
                              type="file"
                              accept=".wav,.flac,.mp3,audio/*"
                              className="hidden"
                              onChange={(e) => setUploadedFile(e.target.files?.[0] || null)}
                            />
                          </label>
                          <div className="ml-auto flex items-center gap-2">
                            <span className="text-[11px] text-content-muted">Speech-to-text:</span>
                            <Select
                              value={asrProvider}
                              onChange={(e) => setAsrProvider(e.target.value)}
                              className="h-8 w-48 text-xs"
                              aria-label="Speech-to-text engine"
                            >
                              <option value="auto">Automatic (Groq Whisper)</option>
                              <option value="groq_whisper">Groq Whisper (always)</option>
                              <option value="">Browser captions / typed only</option>
                              <option value="faster_whisper">faster-whisper (self-hosted)</option>
                            </Select>
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-content-secondary">
                          Answer / Transcript
                        </label>
                        <Textarea
                          rows={5}
                          value={answerText}
                          onChange={(e) => setAnswerText(e.target.value)}
                          placeholder="Speak into your microphone (live browser captions appear if supported) or type/refine your technical explanation..."
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-content-muted">
                            Optional Verified Reference Transcript (computes WER/CER)
                          </label>
                          <Input
                            value={referenceText}
                            onChange={(e) => setReferenceText(e.target.value)}
                            placeholder="Exact ground-truth reference if benchmarking ASR"
                            className="h-8 text-xs"
                          />
                        </div>
                        <div className="flex items-end pb-1.5">
                          <label className="inline-flex items-center gap-2 text-xs text-content-secondary">
                            <input
                              type="checkbox"
                              checked={generateFollowup}
                              onChange={(e) => setGenerateFollowup(e.target.checked)}
                              className="rounded border-borderc"
                            />
                            Generate adaptive follow-up if concepts are missing
                          </label>
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <Button type="submit" loading={submitting} disabled={recorder.recording}>
                          <Send className="h-4 w-4" />
                          {submitting ? "Transcribing & evaluating…" : "Submit & Evaluate Answer"}
                        </Button>
                      </div>
                    </form>
                  )}
                </Card>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function InterviewDetailPage() {
  return (
    <Suspense fallback={null}>
      <InterviewDetailContent />
    </Suspense>
  );
}


/** Status chip for a question in the list: never shows a score that was not produced by an evaluation. */
function TurnStatus({ turn, evaluating }: { turn: InterviewTurn; evaluating: boolean }) {
  if (evaluating) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-primary-ink">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Evaluating
      </span>
    );
  }
  const status = turn.evaluation_status ?? (turn.answered_at ? (turn.overall_score != null ? "evaluated" : "failed") : "pending");
  if (!turn.answered_at && status !== "needs_answer") return <span className="text-[11px] text-content-muted">Pending</span>;
  if (status === "evaluated" && turn.overall_score != null) {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-xs text-success-ink" title="Evaluated score out of 100">
        <CheckCircle2 className="h-3.5 w-3.5" />
        {turn.overall_score}
      </span>
    );
  }
  if (status === "needs_answer") return <Badge tone="warning">Needs answer</Badge>;
  return <Badge tone="danger">Evaluation failed</Badge>;
}
