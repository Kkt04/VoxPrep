"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  AudioWaveform,
  CheckCircle2,
  Download,
  Flag,
  Mic,
  RotateCcw,
  Send,
  Square,
  Upload,
} from "lucide-react";
import { WaveformPlayer } from "@/components/audio/WaveformPlayer";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, ErrorState, Input, Select, Skeleton, Textarea } from "@/components/ui/Primitives";
import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import { interviewsApi } from "@/lib/api/modules";
import type { InterviewSessionDetail, InterviewTurn } from "@/lib/api/types";
import { formatDateTime, formatDuration } from "@/lib/utils";

export default function InterviewDetailPage() {
  const params = useParams<{ id: string }>();
  const sessionId = Number(params.id);
  const { toast } = useToast();

  const [session, setSession] = useState<InterviewSessionDetail | null>(null);
  const [selectedTurnId, setSelectedTurnId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Answer composer state
  const [answerText, setAnswerText] = useState("");
  const [referenceText, setReferenceText] = useState("");
  const [asrProvider, setAsrProvider] = useState("");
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
        const firstUnanswered = data.turns.find((t) => !t.answered_at);
        return (firstUnanswered || data.turns[0])?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load interview session");
    } finally {
      setLoading(false);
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
    try {
      const res = await interviewsApi.submitAnswer(session.id, activeTurn.id, {
        audio,
        audioFilename: uploadedFile ? uploadedFile.name : "mic_answer.wav",
        answer_text: answerText.trim(),
        transcript_text: answerText.trim(),
        reference_transcript: referenceText.trim(),
        asr_provider: asrProvider,
        generate_followup: generateFollowup,
      });

      if (res.asr_note) {
        toast("info", "ASR Engine Note", res.asr_note);
      } else {
        toast("success", "Answer evaluated", `Overall score: ${res.turn.overall_score}/100`);
      }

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

          {session.evaluation_mode === "heuristic_fallback" || session.evaluation_mode === "question_bank_fallback" ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs text-content-secondary">
              Running with deterministic local rubric &amp; question-bank evaluation because `GROQ_API_KEY` / `GROQ_MODEL`
              are not configured in the backend `.env`. Speech signal analysis and database persistence remain fully active.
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
                      <p className="text-xs font-semibold text-emerald-500">Strengths</p>
                      <ul className="mt-2 space-y-1.5 text-xs text-content-secondary">
                        {(session.strengths || []).map((st, i) => (
                          <li key={i}>• {st}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-borderc bg-surface-inset p-3.5">
                      <p className="text-xs font-semibold text-amber-500">Areas to Improve</p>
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
                      <span className="text-xl font-semibold tabular-nums text-[#286FEC]">
                        {session.technical_score ?? "—"}/100
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-content-muted">Speech &amp; Communication</span>
                      <span className="font-mono font-semibold tabular-nums text-emerald-500">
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
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        selected ? "bg-[#286FEC]/10" : "hover:bg-surface-elevated/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-content-primary">
                          Q{t.turn_index} · {t.topic}
                          {t.is_followup && (
                            <span className="ml-1.5 rounded-full bg-[#286FEC]/15 px-2 py-0.5 text-[10px] text-[#286FEC]">
                              Follow-up
                            </span>
                          )}
                        </span>
                        {t.answered_at ? (
                          <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-500">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t.overall_score}
                          </span>
                        ) : (
                          <span className="text-[11px] text-content-muted">Pending</span>
                        )}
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
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">{activeTurn.topic}</Badge>
                      <Badge tone="neutral">{activeTurn.difficulty}</Badge>
                      {activeTurn.is_followup && <Badge tone="warning">Adaptive Follow-up</Badge>}
                    </div>
                    <span className="text-[11px] text-content-muted">Grounded in: {activeTurn.grounded_in}</span>
                  </div>

                  <h2 className="mt-3 text-base font-semibold leading-snug text-content-primary sm:text-lg">
                    {activeTurn.question_text}
                  </h2>

                  {activeTurn.answered_at ? (
                    <div className="mt-5 space-y-5 border-t border-borderc pt-5">
                      {/* Audio Replay & Waveform */}
                      {activeTurn.has_audio && (
                        <WaveformPlayer
                          audioApiPath={`/api/interviews/${session.id}/turns/${activeTurn.id}/audio`}
                          peaks={activeTurn.waveform_peaks}
                          durationS={activeTurn.audio_duration_s || 0}
                          segments={(activeTurn.audio_analysis as { segments?: Array<{ kind: "speech" | "silence"; start_s: number; end_s: number }> })?.segments || []}
                          title={activeTurn.audio_filename || `Turn ${activeTurn.turn_index} recording`}
                        />
                      )}

                      {/* Answer / Transcript */}
                      <div className="rounded-lg border border-borderc bg-surface-inset p-4">
                        <p className="text-xs font-medium text-content-muted">Submitted Answer / Transcript</p>
                        <p className="mt-1.5 whitespace-pre-wrap text-sm text-content-primary">
                          {activeTurn.answer_text || activeTurn.transcript_text || "—"}
                        </p>
                      </div>

                      {/* Scores & Speech Metrics */}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-xl border border-borderc p-3">
                          <p className="text-[11px] text-content-muted">Technical Quality</p>
                          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#286FEC]">
                            {activeTurn.technical_score}/100
                          </p>
                        </div>
                        <div className="rounded-xl border border-borderc p-3">
                          <p className="text-[11px] text-content-muted">Communication</p>
                          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-500">
                            {activeTurn.communication_score}/100
                          </p>
                        </div>
                        <div className="rounded-lg border border-borderc p-3">
                          <p className="text-[11px] text-content-muted">Speaking Pace</p>
                          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                            {activeTurn.speaking_rate_wpm !== null ? `${activeTurn.speaking_rate_wpm}` : "—"}
                            <span className="ml-1 text-[11px] font-normal text-content-muted">WPM</span>
                          </p>
                        </div>
                        <div className="rounded-lg border border-borderc p-3">
                          <p className="text-[11px] text-content-muted">Fillers / Quality</p>
                          <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                            {activeTurn.filler_count} · {activeTurn.audio_quality_status}
                          </p>
                        </div>
                      </div>

                      {/* Feedback & Missing Concepts */}
                      <div className="space-y-2 rounded-lg border border-borderc bg-surface-inset p-4">
                        <p className="text-xs font-semibold text-content-primary">Evaluation Feedback</p>
                        <p className="text-xs leading-relaxed text-content-secondary">{activeTurn.feedback}</p>
                        {activeTurn.missing_concepts.length > 0 && (
                          <div className="pt-1">
                            <span className="text-[11px] text-content-muted">Missing concepts: </span>
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {activeTurn.missing_concepts.map((mc) => (
                                <Badge key={mc} tone="warning">
                                  {mc}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}
                        {activeTurn.wer !== null && (
                          <p className="pt-1 font-mono text-[11px] text-emerald-500">
                            Verified Transcript Benchmark — WER: {activeTurn.wer} | CER: {activeTurn.cer}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleSubmitAnswer} className="mt-5 space-y-4 border-t border-borderc pt-5">
                      {/* Microphone recorder */}
                      <div className="rounded-lg border border-borderc bg-surface-inset p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <AudioWaveform className="h-4 w-4 text-[#286FEC]" />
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
                                <Mic className="h-3.5 w-3.5 text-rose-500" />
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
                              className="h-full bg-[#286FEC] transition-all duration-75"
                              style={{ width: `${Math.max(5, Math.round(recorder.level * 100))}%` }}
                            />
                          </div>
                        )}

                        {recorder.audioUrl && (
                          <audio controls src={recorder.audioUrl} className="mt-3 h-9 w-full" />
                        )}

                        {recorder.error && <p className="mt-2 text-xs text-rose-400">{recorder.error}</p>}

                        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-borderc pt-3">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#286FEC] hover:underline">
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
                            <span className="text-[11px] text-content-muted">Backend ASR:</span>
                            <Select
                              value={asrProvider}
                              onChange={(e) => setAsrProvider(e.target.value)}
                              className="h-7 w-36 text-xs"
                            >
                              <option value="">None (Browser/Text)</option>
                              <option value="faster_whisper">faster_whisper</option>
                              <option value="vosk">vosk</option>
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
                          Submit &amp; Evaluate Answer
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
