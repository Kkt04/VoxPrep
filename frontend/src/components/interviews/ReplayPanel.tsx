"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bookmark, BookmarkCheck, Bot, Flag, MessageSquarePlus, Trash2, UserCheck } from "lucide-react";
import { WaveformPlayer, type WaveformMarker, type WaveformPlayerHandle } from "@/components/audio/WaveformPlayer";
import { useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Input, Textarea } from "@/components/ui/Primitives";
import { interviewsApi } from "@/lib/api/modules";
import type { InterviewTurn } from "@/lib/api/types";
import { cn, formatDateTime, formatDuration } from "@/lib/utils";

const FILLERS = new Set(["um", "uh", "erm", "hmm", "like", "basically", "actually", "literally", "so", "right"]);
const LONG_PAUSE_S = 1.5;

const RUBRIC_LABELS: Record<string, string> = {
  technical_correctness: "Technical correctness",
  relevance: "Relevance",
  completeness: "Completeness",
  conceptual_understanding: "Conceptual understanding",
  logical_reasoning: "Logical reasoning",
  problem_solving: "Problem-solving approach",
  explanation_quality: "Explanation quality",
  communication_clarity: "Communication clarity",
  clarity: "Clarity of explanation",
  practical_understanding: "Practical understanding",
  structure: "Structure (STAR)",
  example_quality: "Quality of example",
  impact_reflection: "Impact & reflection",
};

const VERDICT_LABELS: Record<string, { label: string; tone: "success" | "accent" | "warning" | "danger" | "neutral" }> = {
  excellent: { label: "Excellent", tone: "success" },
  accurate: { label: "Accurate", tone: "success" },
  correct_incomplete: { label: "Correct but incomplete", tone: "accent" },
  partially_correct: { label: "Partially correct", tone: "warning" },
  incorrect: { label: "Incorrect", tone: "danger" },
  irrelevant: { label: "Off-topic", tone: "danger" },
  no_answer: { label: "No real answer", tone: "danger" },
};

type Attempt = Awaited<ReturnType<typeof interviewsApi.questionHistory>>[number];

function normWord(w: string) {
  return w.toLowerCase().replace(/[^a-z']/g, "");
}

export function ReplayPanel({
  sessionId,
  sessionOwnerIsMe,
  turn,
  onChanged,
}: {
  sessionId: number;
  sessionOwnerIsMe: boolean;
  turn: InterviewTurn;
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const playerRef = useRef<WaveformPlayerHandle>(null);
  const [now, setNow] = useState(0);
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [reviewScore, setReviewScore] = useState(turn.human_review_score != null ? String(turn.human_review_score) : "");
  const [reviewComment, setReviewComment] = useState(turn.human_review_comment || "");
  const [savingReview, setSavingReview] = useState(false);
  const [bmBusy, setBmBusy] = useState(false);

  useEffect(() => {
    setReviewScore(turn.human_review_score != null ? String(turn.human_review_score) : "");
    setReviewComment(turn.human_review_comment || "");
    setNoteText("");
    setNow(0);
  }, [turn.id, turn.human_review_score, turn.human_review_comment]);

  useEffect(() => {
    if (!sessionOwnerIsMe) return;
    let active = true;
    interviewsApi
      .questionHistory(turn.topic)
      .then((rows) => {
        if (!active) return;
        const key = turn.question_text.trim().toLowerCase();
        setAttempts(rows.filter((r) => r.question_text.trim().toLowerCase() === key && r.turn_id !== turn.id));
      })
      .catch(() => active && setAttempts([]));
    return () => {
      active = false;
    };
  }, [turn.id, turn.topic, turn.question_text, sessionOwnerIsMe]);

  const segments =
    (turn.audio_analysis as { segments?: Array<{ kind: "speech" | "silence"; start_s: number; end_s: number }> })?.segments || [];
  const issues =
    (turn.audio_analysis as {
      issues?: Array<{ type: string; severity: string; start_s: number; end_s: number; description: string }>;
    })?.issues || [];
  const metrics = (turn.audio_analysis as { metrics?: Record<string, number | string | null> })?.metrics;

  const markers: WaveformMarker[] = useMemo(() => {
    const m: WaveformMarker[] = [];
    segments.forEach((s, i) => {
      if (s.kind === "silence" && i > 0 && i < segments.length - 1 && s.end_s - s.start_s >= LONG_PAUSE_S)
        m.push({ t: s.start_s, end: s.end_s, kind: "pause", label: `Long pause ${(s.end_s - s.start_s).toFixed(1)}s` });
    });
    issues.forEach((iss) => m.push({ t: iss.start_s, kind: "issue", label: iss.description || iss.type }));
    turn.word_timestamps.forEach((w) => {
      if (FILLERS.has(normWord(w.word))) m.push({ t: w.start_s, kind: "filler", label: `Filler “${w.word}”` });
    });
    turn.notes.forEach((n) => m.push({ t: n.timestamp_s, kind: "note", label: n.note_text.slice(0, 60) }));
    return m;
  }, [segments, issues, turn.word_timestamps, turn.notes]);

  // Group words into sentences for click-to-seek; mark long gaps between sentences as pauses.
  const sentences = useMemo(() => {
    const out: Array<{ start: number; words: InterviewTurn["word_timestamps"]; pauseBefore: number }> = [];
    let cur: InterviewTurn["word_timestamps"] = [];
    let lastEnd = 0;
    let pauseBefore = 0;
    turn.word_timestamps.forEach((w, i) => {
      const gap = w.start_s - lastEnd;
      if (cur.length && gap >= LONG_PAUSE_S) {
        out.push({ start: cur[0].start_s, words: cur, pauseBefore });
        cur = [];
        pauseBefore = gap;
      }
      cur.push(w);
      lastEnd = w.end_s;
      if (/[.?!]$/.test(w.word) || i === turn.word_timestamps.length - 1) {
        out.push({ start: cur[0].start_s, words: cur, pauseBefore });
        cur = [];
        pauseBefore = 0;
      }
    });
    if (cur.length) out.push({ start: cur[0].start_s, words: cur, pauseBefore });
    return out;
  }, [turn.word_timestamps]);

  const alignment = turn.word_timestamps[0]?.alignment;

  const addNote = async () => {
    if (!noteText.trim() || savingNote) return;
    setSavingNote(true);
    try {
      const t = playerRef.current?.currentTime() ?? now;
      await interviewsApi.addNote(sessionId, { turn_id: turn.id, timestamp_s: Math.round(t * 100) / 100, note_text: noteText.trim() });
      setNoteText("");
      onChanged();
    } catch (err) {
      toast("error", "Could not add note", err instanceof Error ? err.message : "Failed");
    } finally {
      setSavingNote(false);
    }
  };

  const deleteNote = async (id: number) => {
    try {
      await interviewsApi.deleteNote(sessionId, id);
      onChanged();
    } catch (err) {
      toast("error", "Could not delete note", err instanceof Error ? err.message : "Failed");
    }
  };

  const setBookmark = async (bookmarked: boolean, needsRevision: boolean) => {
    setBmBusy(true);
    try {
      if (!bookmarked) await interviewsApi.deleteBookmark(sessionId, turn.id);
      else await interviewsApi.upsertBookmark(sessionId, { turn_id: turn.id, label: turn.topic, needs_revision: needsRevision });
      onChanged();
    } catch (err) {
      toast("error", "Bookmark failed", err instanceof Error ? err.message : "Failed");
    } finally {
      setBmBusy(false);
    }
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    const score = Number(reviewScore);
    if (Number.isNaN(score) || score < 0 || score > 100 || reviewComment.trim().length < 2) {
      toast("error", "Invalid review", "Score must be 0–100 and a comment is required.");
      return;
    }
    setSavingReview(true);
    try {
      await interviewsApi.reviewTurn(sessionId, turn.id, { human_review_score: score, human_review_comment: reviewComment.trim() });
      toast("success", "Human review saved");
      onChanged();
    } catch (err) {
      toast("error", "Review failed", err instanceof Error ? err.message : "Failed");
    } finally {
      setSavingReview(false);
    }
  };

  const isReviewer = user && (user.role === "reviewer" || user.role === "admin") && !sessionOwnerIsMe;
  const rubricEntries = Object.entries(turn.rubric_scores || {});
  const details = turn.evaluation_details || {};
  const isJudge = turn.evaluation_mode === "llm_judge";
  const evaluated = (turn.evaluation_status ?? (turn.overall_score != null ? "evaluated" : "pending")) === "evaluated";
  const verdict = details.verdict ? VERDICT_LABELS[details.verdict] : undefined;
  const aiLabel = isJudge
    ? `LLM judge${details.model ? ` (${details.model})` : ""}`
    : turn.evaluation_mode === "groq"
      ? "AI-generated (Groq LLM)"
      : "Automated rubric (deterministic heuristic)";

  return (
    <div className="mt-5 space-y-5 border-t border-borderc pt-5">
      {/* Toolbar: bookmarks */}
      {sessionOwnerIsMe && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={turn.bookmarked ? "primary" : "secondary"} disabled={bmBusy} onClick={() => setBookmark(!turn.bookmarked, turn.needs_revision)}>
            {turn.bookmarked ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
            {turn.bookmarked ? "Bookmarked" : "Bookmark answer"}
          </Button>
          <Button size="sm" variant={turn.needs_revision ? "primary" : "secondary"} disabled={bmBusy} onClick={() => setBookmark(true, !turn.needs_revision)}>
            <Flag className="h-3.5 w-3.5" />
            {turn.needs_revision ? "Marked for revision" : "Mark for revision"}
          </Button>
        </div>
      )}

      {/* Audio replay */}
      {turn.has_audio ? (
        <WaveformPlayer
          ref={playerRef}
          audioApiPath={`/api/interviews/${sessionId}/turns/${turn.id}/audio`}
          peaks={turn.waveform_peaks}
          durationS={turn.audio_duration_s || 0}
          segments={segments}
          markers={markers}
          onTimeChange={setNow}
          showSpeedControl
          title={turn.audio_filename || `Turn ${turn.turn_index} recording`}
        />
      ) : (
        <p className="rounded-lg border border-dashed border-borderc px-4 py-3 text-xs text-content-muted">
          Text-only answer — no recording to replay. Speech delivery metrics need an audio answer.
        </p>
      )}
      {turn.has_audio && (
        <div className="flex flex-wrap gap-3 text-[10px] text-content-muted">
          <Legend className="bg-warning" label="Filler word" />
          <Legend className="bg-content-faint" label={`Pause ≥ ${LONG_PAUSE_S}s`} />
          <Legend className="bg-danger" label="Audio issue" />
          <Legend className="bg-note" label="Your note" />
          <span>Interruptions/overlapping speech are not detected (single-speaker recordings).</span>
        </div>
      )}

      {/* Transcript */}
      <div className="rounded-lg border border-borderc bg-surface-inset p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-content-muted">Transcript {turn.asr_provider ? `· ASR: ${turn.asr_provider}` : "· typed / browser captions"}</p>
          {sentences.length > 0 && (
            <span className="text-[10px] text-content-muted">
              Click a sentence to jump.{" "}
              {alignment === "vad_proportional" && "Timings are approximate (spread across detected speech segments, not ASR word timestamps)."}
            </span>
          )}
        </div>
        {sentences.length > 0 ? (
          <div className="mt-2 space-y-1.5 text-sm leading-relaxed">
            {sentences.map((s, i) => {
              const activeSentence = now >= s.start && now < (s.words[s.words.length - 1]?.end_s ?? s.start);
              return (
                <React.Fragment key={i}>
                  {s.pauseBefore >= LONG_PAUSE_S && (
                    <span className="mr-1 inline-block rounded bg-content-muted/15 px-1.5 text-[10px] text-content-muted">pause {s.pauseBefore.toFixed(1)}s</span>
                  )}
                  <button
                    type="button"
                    onClick={() => playerRef.current?.seek(s.start)}
                    className={cn(
                      "mr-1 rounded px-0.5 text-left transition-colors hover:bg-primary/10",
                      activeSentence ? "bg-primary/15 text-content-primary" : "text-content-secondary"
                    )}
                  >
                    <span className="mr-1 font-mono text-[10px] text-content-muted">{formatDuration(s.start)}</span>
                    {s.words.map((w, j) => (
                      <span key={j} className={cn(FILLERS.has(normWord(w.word)) && "rounded bg-warning/20 text-warning-ink")}>
                        {w.word}{" "}
                      </span>
                    ))}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <p className="mt-1.5 whitespace-pre-wrap text-sm text-content-primary">{turn.answer_text || turn.transcript_text || "—"}</p>
        )}
        {turn.reference_transcript && (
          <div className="mt-3 border-t border-borderc pt-3 text-xs">
            <p className="text-content-muted">Human-verified reference transcript</p>
            <p className="mt-1 text-content-secondary">{turn.reference_transcript}</p>
            {turn.wer != null && (
              <p className="mt-1 font-mono text-[11px] text-success-ink">
                WER {turn.wer} · CER {turn.cer}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Two independent evaluation areas */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Content */}
        <section className="rounded-xl border border-borderc p-4" aria-labelledby={`content-${turn.id}`}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 id={`content-${turn.id}`} className="text-sm font-semibold text-content-primary">
                Answer evaluation
              </h3>
              <p className="text-[11px] text-content-muted">
                {isJudge
                  ? `Judged against this question${details.is_followup ? " (follow-up, with the previous answer as context)" : ""} · ${details.rubric_profile === "behavioral" ? "behavioral" : "technical"} rubric`
                  : "What you said: correctness, completeness, reasoning"}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xl font-semibold tabular-nums text-primary-ink">
                {evaluated ? (isJudge ? turn.overall_score : turn.technical_score) ?? "—" : "—"}
                <span className="text-xs text-content-muted">/100</span>
              </p>
              {evaluated && isJudge && turn.technical_score != null && (
                <p className="text-[10px] text-content-muted">content {turn.technical_score} · clarity {turn.communication_score}</p>
              )}
            </div>
          </div>
          {!evaluated && (
            <p className="mt-3 rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning-ink">
              {turn.evaluation_error || "This answer has not been evaluated yet."}
            </p>
          )}
          {evaluated && (verdict || details.confidence != null) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {verdict && <Badge tone={verdict.tone}>{verdict.label}</Badge>}
              {details.meets_expected_concepts != null && (
                <Badge tone={details.meets_expected_concepts ? "success" : "neutral"}>
                  {details.meets_expected_concepts ? "Meets expected concepts" : "Expected concepts not fully met"}
                </Badge>
              )}
              {details.confidence != null && <Badge tone="neutral">judge confidence {Math.round(details.confidence * 100)}%</Badge>}
            </div>
          )}

          {rubricEntries.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {rubricEntries.map(([k, v]) => (
                <div key={k} className="flex items-center gap-2 text-[11px]">
                  <span className="w-40 shrink-0 truncate text-content-secondary">{RUBRIC_LABELS[k] || k}</span>
                  <div className="h-1.5 flex-1 rounded-full bg-surface-elevated">
                    <div className="h-full rounded-full bg-primary-strong" style={{ width: `${Math.max(0, Math.min(10, v)) * 10}%` }} />
                  </div>
                  <span className="w-8 text-right font-mono text-content-primary">{v}</span>
                </div>
              ))}
              {details.criteria && (
                <details className="pt-1">
                  <summary className="cursor-pointer text-[11px] font-medium text-primary-ink">Why these scores</summary>
                  <ul className="mt-1.5 space-y-1.5">
                    {Object.entries(details.criteria).map(([k, c]) => (
                      <li key={k} className="text-[11px] leading-relaxed text-content-secondary">
                        <span className="font-semibold text-content-primary">{RUBRIC_LABELS[k] || k}</span>
                        {details.weights?.[k] != null && <span className="text-content-muted"> ({Math.round(details.weights[k] * 100)}%)</span>}: {c.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          <ConceptList title="Strengths" items={details.strengths ?? []} tone="success" />
          <ConceptList title="How to improve" items={details.improvements ?? []} tone="warning" />

          <ConceptList title="Correct concepts" items={turn.correct_concepts} tone="success" />
          <ConceptList title="Missing concepts" items={turn.missing_concepts} tone="warning" />
          <ConceptList title="Technically incorrect statements" items={turn.incorrect_statements} tone="danger" />

          {turn.explanation_gap && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-content-primary">Why it was incomplete</p>
              <p className="mt-0.5 text-xs leading-relaxed text-content-secondary">{turn.explanation_gap}</p>
            </div>
          )}
          {turn.transcript_evidence.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-content-primary">Evidence from your transcript</p>
              <ul className="mt-1 space-y-1">
                {turn.transcript_evidence.map((q, i) => (
                  <li key={i} className="border-l-2 border-primary/50 pl-2 text-xs italic text-content-secondary">
                    “{q}”
                  </li>
                ))}
              </ul>
            </div>
          )}
          {turn.feedback && <p className="mt-3 text-xs leading-relaxed text-content-secondary">{turn.feedback}</p>}
          {turn.suggested_answer && (
            <details className="mt-3 rounded-lg border border-borderc bg-surface-inset p-3">
              <summary className="cursor-pointer text-[11px] font-semibold text-content-primary">Suggested improved answer</summary>
              <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-content-secondary">{turn.suggested_answer}</p>
            </details>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-borderc pt-3 text-[10px] text-content-muted">
            <Bot className="h-3 w-3" />
            <span>{aiLabel}</span>
            <span>· prompt {turn.prompt_version || "—"}</span>
            {turn.model_identifier && <span>· model {turn.model_identifier}</span>}
            {(turn.evaluated_at || turn.answered_at) && evaluated && <span>· evaluated {formatDateTime(turn.evaluated_at || turn.answered_at!)}</span>}
          </div>
          {turn.human_review_score != null && (
            <div className="mt-2 rounded-lg border border-success/30 bg-success/5 p-2.5 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-content-primary">
                <UserCheck className="h-3.5 w-3.5 text-success-ink" /> Human-reviewed: {turn.human_review_score}/100
                {turn.technical_score != null && (
                  <span className="font-normal text-content-muted">
                    (AI {turn.technical_score}, Δ {Math.round((turn.human_review_score - turn.technical_score) * 10) / 10})
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-content-secondary">{turn.human_review_comment}</p>
            </div>
          )}
        </section>

        {/* Delivery */}
        <section className="rounded-xl border border-borderc p-4" aria-labelledby={`delivery-${turn.id}`}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 id={`delivery-${turn.id}`} className="text-sm font-semibold text-content-primary">
                Speech delivery
              </h3>
              <p className="text-[11px] text-content-muted">How you said it, measured from the audio signal and transcript</p>
            </div>
            {!isJudge && (
              <p className="text-xl font-semibold tabular-nums text-success-ink">
                {turn.communication_score ?? "—"}
                <span className="text-xs text-content-muted">/100</span>
              </p>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <Metric label="Speaking pace" value={turn.speaking_rate_wpm != null ? `${turn.speaking_rate_wpm} WPM` : "—"} />
            <Metric label="Filler words" value={String(turn.filler_count)} />
            <Metric label="Speaking duration" value={turn.speech_duration_s != null ? `${turn.speech_duration_s.toFixed(1)}s` : "—"} />
            <Metric label="Silence duration" value={turn.silence_duration_s != null ? `${turn.silence_duration_s.toFixed(1)}s` : "—"} />
            <Metric label="Average pause" value={turn.avg_pause_s != null ? `${turn.avg_pause_s}s` : "—"} />
            <Metric
              label="Speech ratio"
              value={metrics?.speech_ratio != null ? `${Math.round(Number(metrics.speech_ratio) * 100)}%` : "—"}
            />
            <Metric label="Audio quality" value={turn.audio_quality_status} />
            <Metric label="Signal level" value={metrics?.rms_dbfs != null ? `${metrics.rms_dbfs} dBFS` : "—"} />
          </div>
          {Object.keys(turn.filler_words || {}).length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-content-primary">Filler breakdown</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {Object.entries(turn.filler_words).map(([w, c]) => (
                  <Badge key={w} tone="warning">
                    {w} × {c}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {Object.keys(turn.repeated_phrases || {}).length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-content-primary">Repeated phrases</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {Object.entries(turn.repeated_phrases).map(([p, c]) => (
                  <Badge key={p}>
                    “{p}” × {c}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {issues.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-content-primary">Audio issues detected</p>
              <ul className="mt-1 space-y-1">
                {issues.map((iss, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-content-secondary">
                    <Badge tone={iss.severity === "high" ? "danger" : iss.severity === "medium" ? "warning" : "neutral"}>{iss.severity}</Badge>
                    <button type="button" className="text-left hover:underline" onClick={() => playerRef.current?.seek(iss.start_s)}>
                      {iss.description} ({formatDuration(iss.start_s)})
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 border-t border-borderc pt-3 text-[10px] text-content-muted">
            Delivery is scored independently of correctness. A strong answer with poor audio, or a fluent wrong answer, will show here.
          </p>
        </section>
      </div>

      {/* Notes */}
      {sessionOwnerIsMe && (
        <div className="rounded-xl border border-borderc p-4">
          <p className="text-sm font-semibold text-content-primary">Timestamped notes</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Input
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addNote())}
              placeholder={turn.has_audio ? `Note at ${formatDuration(now)}…` : "Note about this answer…"}
              className="h-9 min-w-[200px] flex-1 text-xs"
              aria-label="Note text"
            />
            <Button size="sm" onClick={addNote} loading={savingNote} disabled={!noteText.trim()}>
              <MessageSquarePlus className="h-3.5 w-3.5" /> Add {turn.has_audio ? `@ ${formatDuration(now)}` : "note"}
            </Button>
          </div>
          {turn.notes.length > 0 && (
            <ul className="mt-3 divide-y divide-borderc">
              {turn.notes.map((n) => (
                <li key={n.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                  <button type="button" onClick={() => playerRef.current?.seek(n.timestamp_s)} className="flex gap-2 text-left">
                    <span className="font-mono text-note">{formatDuration(n.timestamp_s)}</span>
                    <span className="text-content-secondary">{n.note_text}</span>
                  </button>
                  <button type="button" onClick={() => deleteNote(n.id)} aria-label="Delete note" className="rounded-md border border-borderc-control p-1 text-content-secondary hover:bg-danger-soft hover:text-danger-ink">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Previous attempts */}
      {attempts.length > 0 && (
        <div className="rounded-xl border border-borderc p-4">
          <p className="text-sm font-semibold text-content-primary">Other attempts at this question</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] text-content-muted">
                  <th className="py-1.5 font-medium">When</th>
                  <th className="py-1.5 text-right font-medium">Technical</th>
                  <th className="py-1.5 text-right font-medium">Completeness</th>
                  <th className="py-1.5 text-right font-medium">Explanation</th>
                  <th className="py-1.5 text-right font-medium">Delivery</th>
                  <th className="py-1.5 text-right font-medium">WPM</th>
                  <th className="py-1.5 text-right font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {[...attempts, { ...currentAsAttempt(turn), session_title: "This answer" }].map((a) => (
                  <tr key={a.turn_id} className={a.turn_id === turn.id ? "font-semibold" : ""}>
                    <td className="py-1.5 text-content-secondary">{a.turn_id === turn.id ? "This answer" : formatDateTime(a.answered_at)}</td>
                    <td className="py-1.5 text-right font-mono">{a.technical_score ?? "—"}</td>
                    <td className="py-1.5 text-right font-mono">{a.rubric_scores?.completeness ?? "—"}</td>
                    <td className="py-1.5 text-right font-mono">{a.rubric_scores?.explanation_quality ?? "—"}</td>
                    <td className="py-1.5 text-right font-mono">{a.communication_score ?? "—"}</td>
                    <td className="py-1.5 text-right font-mono">{a.speaking_rate_wpm ?? "—"}</td>
                    <td className="py-1.5 text-right">
                      {a.turn_id !== turn.id && (
                        <Link href={`/interviews/${a.session_id}?turn=${a.turn_id}`} className="text-primary-ink hover:underline">
                          Replay
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Reviewer mode */}
      {isReviewer && (
        <form onSubmit={submitReview} className="rounded-xl border border-borderc p-4">
          <p className="text-sm font-semibold text-content-primary">Human review</p>
          <p className="text-[11px] text-content-muted">Your score is stored separately from the AI evaluation and shown side by side.</p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[120px_1fr_auto]">
            <Input type="number" min={0} max={100} value={reviewScore} onChange={(e) => setReviewScore(e.target.value)} placeholder="0–100" aria-label="Human score" className="h-9 text-xs" />
            <Textarea rows={1} value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} placeholder="Reviewer comment" aria-label="Reviewer comment" className="text-xs" />
            <Button type="submit" size="sm" loading={savingReview}>
              Save review
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function currentAsAttempt(t: InterviewTurn): Attempt {
  return {
    turn_id: t.id,
    session_id: t.session_id,
    session_title: "",
    topic: t.topic,
    interview_mode: t.interview_mode,
    question_text: t.question_text,
    technical_score: t.technical_score,
    communication_score: t.communication_score,
    rubric_scores: t.rubric_scores,
    speaking_rate_wpm: t.speaking_rate_wpm,
    filler_count: t.filler_count,
    has_audio: t.has_audio,
    answered_at: t.answered_at,
  };
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("h-2 w-2 rounded-full", className)} />
      {label}
    </span>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2 border-b border-borderc/60 pb-1">
      <span className="text-content-muted">{label}</span>
      <span className="font-mono tabular-nums text-content-primary">{value}</span>
    </div>
  );
}

function ConceptList({ title, items, tone }: { title: string; items: string[]; tone: "success" | "warning" | "danger" }) {
  if (!items || items.length === 0) return null;
  const dot = { success: "bg-success", warning: "bg-warning", danger: "bg-danger" }[tone];
  if (items.some((c) => c.length > 40)) {
    return (
      <div className="mt-3">
        <p className="text-[11px] font-semibold text-content-primary">{title}</p>
        <ul className="mt-1 space-y-1">
          {items.map((c, i) => (
            <li key={i} className="flex gap-2 text-xs leading-relaxed text-content-secondary">
              <span aria-hidden className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
              <span>{c}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="mt-3">
      <p className="text-[11px] font-semibold text-content-primary">{title}</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {items.map((c, i) => (
          <Badge key={i} tone={tone}>
            {c}
          </Badge>
        ))}
      </div>
    </div>
  );
}
