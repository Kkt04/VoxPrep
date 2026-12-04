"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BookOpen, CheckCircle2, ChevronRight, Eye, History, Lightbulb, Mic, MicOff, RotateCcw, Send, Sparkles, XCircle } from "lucide-react";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { AppShell } from "@/components/layout/AppShell";
import { categoryLabel, difficultyLabel, evaluationModeLabel, QuestionFilters, useDebounced, type FilterState } from "@/components/questions/QuestionFilters";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Select, Skeleton, Textarea } from "@/components/ui/Primitives";
import { ApiError } from "@/lib/api/client";
import { questionsApi, type AttemptResult, type PracticeAttempt, type QuestionItem } from "@/lib/api/questions";
import { cn, formatDateTime } from "@/lib/utils";

const PAGE_SIZE = 12;

function scoreTone(s: number | null | undefined): "success" | "accent" | "warning" | "neutral" {
  if (s === null || s === undefined) return "neutral";
  return s >= 75 ? "success" : s >= 55 ? "accent" : "warning";
}

function errorText(err: unknown) {
  if (err instanceof ApiError) {
    try {
      const d = JSON.parse(err.detail);
      if (Array.isArray(d)) return d.map((x: { msg?: string }) => x.msg).join("; ");
    } catch {
      /* plain string */
    }
    return err.detail;
  }
  return err instanceof Error ? err.message : "Something went wrong";
}

// ---------------------------------------------------------------- dictation (browser speech recognition)

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function useDictation(onFinal: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;

  useEffect(() => setSupported(!!recognitionCtor()), []);
  useEffect(() => () => rec.current?.stop(), []);

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    setError(null);
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = "en-US";
    r.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalRef.current(res[0].transcript.trim());
        else live += res[0].transcript;
      }
      setInterim(live);
    };
    r.onerror = (e) => {
      setError(e.error === "not-allowed" ? "Microphone permission was denied. You can type your answer instead." : `Speech recognition stopped (${e.error}).`);
    };
    r.onend = () => {
      setListening(false);
      setInterim("");
    };
    rec.current = r;
    r.start();
    setListening(true);
  };
  const stop = () => rec.current?.stop();
  return { supported, listening, interim, error, start, stop };
}

// ---------------------------------------------------------------- list

function QuestionCard({ item, onOpen }: { item: QuestionItem; onOpen: () => void }) {
  const mine = item.my_practice;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="card-interactive group flex flex-col justify-between rounded-xl border border-borderc bg-surface-inset p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
    >
      <div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">{item.topic}</Badge>
          <Badge tone="neutral">{difficultyLabel(item.difficulty)}</Badge>
          <Badge tone="neutral">{categoryLabel(item.category)}</Badge>
        </div>
        <p className="mt-3 text-sm font-medium leading-snug text-content-primary">{item.question_text}</p>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-borderc pt-3 text-xs text-content-muted">
        {mine?.attempts ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <span>
              {mine.attempts} attempt{mine.attempts === 1 ? "" : "s"}
            </span>
            <Badge tone={scoreTone(mine.best_score)}>Best {Math.round(mine.best_score ?? 0)}</Badge>
            <Badge tone="neutral">Latest {Math.round(mine.latest_score ?? 0)}</Badge>
          </span>
        ) : (
          <span>Not attempted yet{item.concept_count ? ` · ${item.concept_count} concepts to cover` : ""}</span>
        )}
        <span className="inline-flex items-center gap-1 font-medium text-primary-ink">
          {mine?.attempts ? "Practise again" : "Practise"}
          <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </button>
  );
}

// ---------------------------------------------------------------- practice panel

function ConceptList({ items, tone, empty }: { items: string[]; tone: "good" | "bad"; empty: string }) {
  if (!items.length) return <p className="text-xs text-content-muted">{empty}</p>;
  const Icon = tone === "good" ? CheckCircle2 : XCircle;
  return (
    <ul className="space-y-1">
      {items.map((c) => (
        <li key={c} className="flex items-start gap-1.5 text-[0.8125rem] text-content-secondary">
          <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", tone === "good" ? "text-success-ink" : "text-warning-ink")} aria-hidden />
          <span>{c}</span>
        </li>
      ))}
    </ul>
  );
}

function Score({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-borderc bg-surface-inset px-3 py-2.5">
      <p className="text-[11px] font-medium text-content-muted">{label}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums text-content-primary">
        {Math.round(value)}
        <span className="text-xs font-normal text-content-muted">/100</span>
      </p>
    </div>
  );
}

function ResultView({ result, onRetry }: { result: AttemptResult; onRetry: () => void }) {
  const a = result.attempt;
  const q = result.question;
  const mode = evaluationModeLabel(a.evaluation_mode);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Your feedback"
          description={`${a.source === "audio" ? "Spoken answer" : "Typed answer"} · ${formatDateTime(a.created_at)}`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={a.evaluation_mode === "groq" ? "ai" : "neutral"}>{mode.label}</Badge>
              <Button size="sm" variant="secondary" onClick={onRetry}>
                <RotateCcw className="h-3.5 w-3.5" />
                Try again
              </Button>
            </div>
          }
        />
        <div className="space-y-4 p-5">
          {mode.detail && <p className="text-xs text-content-muted">{mode.detail}</p>}
          {result.asr_note && <p className="text-xs text-warning-ink">{result.asr_note}</p>}
          <div className="grid grid-cols-3 gap-2">
            <Score label="Overall" value={a.overall_score} />
            <Score label="Technical" value={a.technical_score} />
            <Score label="Communication" value={a.communication_score} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-content-primary">Concepts you covered</p>
              <ConceptList items={a.correct_concepts} tone="good" empty="None of the expected concepts were found in your answer." />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-content-primary">Concepts to add</p>
              <ConceptList items={a.missing_concepts} tone="bad" empty="Nothing missing — you covered every expected concept." />
            </div>
          </div>
          {a.incorrect_statements.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-content-primary">Statements to correct</p>
              <ConceptList items={a.incorrect_statements} tone="bad" empty="" />
            </div>
          )}
          {(a.feedback || result.explanation_gap) && (
            <div className="rounded-xl border border-borderc bg-surface-inset p-3 text-[0.8125rem] leading-6 text-content-secondary">
              {a.feedback && <p>{a.feedback}</p>}
              {result.explanation_gap && <p className={cn(a.feedback && "mt-2")}>{result.explanation_gap}</p>}
            </div>
          )}
          {a.suggested_answer && (
            <div>
              <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-content-primary">
                <Lightbulb className="h-3.5 w-3.5 text-accent-ink" aria-hidden />
                Suggested direction
              </p>
              <p className="text-[0.8125rem] leading-6 text-content-secondary">{a.suggested_answer}</p>
            </div>
          )}
          <details className="text-xs">
            <summary className="cursor-pointer select-none text-content-muted hover:text-content-primary">Your answer</summary>
            <p className="mt-2 whitespace-pre-wrap text-[0.8125rem] leading-6 text-content-secondary">{a.answer_text}</p>
          </details>
        </div>
      </Card>

      <Card>
        <CardHeader title="Expected concepts & model answer" description="Revealed now that you've answered. Use them to compare, then try again in your own words." />
        <div className="space-y-4 p-5">
          {q.expected_points.length ? (
            <div className="flex flex-wrap gap-1.5">
              {q.expected_points.map((p) => (
                <span key={p} className={cn("rounded-md border px-2 py-0.5 text-xs", a.correct_concepts.includes(p) ? "border-success-line bg-success-soft text-success-ink" : "border-borderc bg-surface-inset text-content-secondary")}>
                  {p}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-content-muted">No expected concepts are defined for this question.</p>
          )}
          {q.expected_answer ? (
            <p className="whitespace-pre-wrap rounded-xl border border-borderc bg-surface-inset p-3 text-[0.8125rem] leading-6 text-content-secondary">{q.expected_answer}</p>
          ) : (
            <p className="text-xs text-content-muted">No model answer has been written for this question yet.</p>
          )}
        </div>
      </Card>
    </div>
  );
}

function AttemptHistory({ items, onPick, activeId }: { items: PracticeAttempt[]; onPick: (a: PracticeAttempt) => void; activeId?: number }) {
  return (
    <Card>
      <CardHeader title="Your attempts" description={items.length ? `${items.length} so far` : "No attempts yet"} />
      {items.length === 0 ? (
        <p className="p-5 text-xs text-content-muted">Your scored attempts at this question will be listed here.</p>
      ) : (
        <ul className="divide-y divide-borderc">
          {items.map((a, i) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => onPick(a)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 px-5 py-2.5 text-left text-xs transition-colors hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50",
                  activeId === a.id && "bg-primary-soft/60"
                )}
              >
                <span className="text-content-secondary">
                  Attempt {items.length - i} · {formatDateTime(a.created_at)}
                </span>
                <Badge tone={scoreTone(a.overall_score)}>{Math.round(a.overall_score)}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PracticePanel({ questionId, onBack }: { questionId: number; onBack: () => void }) {
  const [q, setQ] = useState<QuestionItem | null>(null);
  const [history, setHistory] = useState<PracticeAttempt[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [dictated, setDictated] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [mockTopic, setMockTopic] = useState<string | null>(null);
  const startedAt = useRef<number | null>(null);
  const dict = useDictation((text) => {
    if (!text) return;
    startedAt.current ??= Date.now();
    setDictated(true);
    setAnswer((a) => (a ? `${a.trimEnd()} ${text}` : text));
  });

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const [item, h] = await Promise.all([questionsApi.get(questionId), questionsApi.attempts(questionId)]);
      setQ(item);
      setHistory(h.items);
    } catch (err) {
      setLoadErr(errorText(err));
    }
  }, [questionId]);
  useEffect(() => {
    load();
  }, [load]);

  const submit = async () => {
    if (dict.listening) dict.stop();
    setSubmitting(true);
    setSubmitErr(null);
    try {
      const durationS = startedAt.current ? (Date.now() - startedAt.current) / 1000 : undefined;
      const res = await questionsApi.submit(questionId, dictated ? { clientTranscript: answer.trim(), durationS } : { answerText: answer.trim(), durationS });
      setResult(res);
      setQ(res.question);
      setHistory((h) => [res.attempt, ...h]);
    } catch (err) {
      setSubmitErr(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const retry = () => {
    setResult(null);
    setAnswer("");
    setDictated(false);
    setSubmitErr(null);
    startedAt.current = null;
  };

  const pickAttempt = (a: PracticeAttempt) => q && setResult({ attempt: a, question: { ...q, concepts_hidden: false }, explanation_gap: "", asr_note: "" });

  if (loadErr) return <ErrorState message={loadErr} onRetry={load} />;
  if (!q) return <Skeleton className="h-96 w-full" />;

  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" />
          All questions
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setMockTopic(q.topic)}>
          <Sparkles className="h-3.5 w-3.5" />
          Mock interview on {q.topic}
        </Button>
      </div>

      <Card>
        <div className="p-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="accent">{q.topic}</Badge>
            <Badge tone="neutral">{difficultyLabel(q.difficulty)}</Badge>
            <Badge tone="neutral">{categoryLabel(q.category)}</Badge>
          </div>
          <h2 className="mt-3 text-base font-semibold leading-snug text-content-primary sm:text-lg">{q.question_text}</h2>
          {q.concepts_hidden && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-content-muted">
              <Eye className="h-3.5 w-3.5" aria-hidden />
              {q.concept_count ? `${q.concept_count} expected concepts` : "The expected concepts"} and the model answer are revealed after your first answer.
            </p>
          )}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div>
          {result ? (
            <ResultView result={result} onRetry={retry} />
          ) : (
            <Card>
              <CardHeader title="Your answer" description="Explain it the way you would to an interviewer. You're scored on the ideas, not on matching exact wording." />
              <div className="space-y-3 p-5">
                <Textarea
                  value={answer}
                  onChange={(e) => {
                    startedAt.current ??= Date.now();
                    setAnswer(e.target.value);
                  }}
                  rows={9}
                  placeholder="Type your answer, or use Dictate to speak it…"
                  aria-label="Your answer"
                  disabled={submitting}
                />
                {dict.listening && dict.interim && <p className="text-xs italic text-content-muted">{dict.interim}</p>}
                {dict.error && <p className="text-xs text-warning-ink">{dict.error}</p>}
                {submitErr && (
                  <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-ink">
                    {submitErr}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {dict.supported ? (
                      <Button variant={dict.listening ? "soft" : "secondary"} size="sm" onClick={dict.listening ? dict.stop : dict.start} disabled={submitting} aria-pressed={dict.listening}>
                        {dict.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                        {dict.listening ? "Stop dictation" : "Dictate"}
                      </Button>
                    ) : (
                      <span className="text-xs text-content-muted">Dictation isn't available in this browser — type your answer.</span>
                    )}
                    <span className="text-xs tabular-nums text-content-muted">{words} words</span>
                  </div>
                  <Button size="sm" onClick={submit} loading={submitting} disabled={words < 3}>
                    <Send className="h-3.5 w-3.5" />
                    Submit for feedback
                  </Button>
                </div>
                {dictated && <p className="text-[11px] text-content-muted">Dictated with your browser&apos;s speech recognition; review the text before submitting.</p>}
              </div>
            </Card>
          )}
        </div>
        <AttemptHistory items={history} onPick={pickAttempt} activeId={result?.attempt.id} />
      </div>

      <StartInterviewModal open={Boolean(mockTopic)} onClose={() => setMockTopic(null)} initialTopic={mockTopic || ""} />
    </div>
  );
}

// ---------------------------------------------------------------- page

function PracticeContent() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const selected = Number(params.get("question")) || null;

  const [filters, setFilters] = useState<FilterState>({ q: "", topic: params.get("topic") || "", difficulty: "", category: "" });
  const [practice, setPractice] = useState<"" | "attempted" | "not_attempted">("");
  const [page, setPage] = useState(1);
  const search = useDebounced(filters.q);
  const [items, setItems] = useState<QuestionItem[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await questionsApi.list({ q: search, topic: filters.topic, difficulty: filters.difficulty, category: filters.category, practice: practice || undefined, page, page_size: PAGE_SIZE });
      setItems(res.items);
      setTopics(res.topics);
      setTotal(res.total);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [search, filters.topic, filters.difficulty, filters.category, practice, page]);
  useEffect(() => {
    if (!selected) load();
  }, [load, selected]);

  const open = (id: number | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set("question", String(id));
    else sp.delete("question");
    router.push(`${pathname}${sp.toString() ? `?${sp}` : ""}`, { scroll: true });
  };

  if (selected) return <PracticePanel key={selected} questionId={selected} onBack={() => open(null)} />;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = !!(filters.q || filters.topic || filters.difficulty || filters.category || practice);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-content-primary">Practice Questions</h1>
        <p className="mt-0.5 text-xs text-content-muted">Pick a question, answer it in your own words and get feedback on the concepts you covered. Retry as often as you like.</p>
      </div>

      <Card>
        <CardHeader
          title={`Questions (${total})`}
          action={
            <QuestionFilters
              value={filters}
              topics={topics}
              onChange={(v) => {
                setPage(1);
                setFilters(v);
              }}
              extra={
                <Select
                  value={practice}
                  onChange={(e) => {
                    setPage(1);
                    setPractice(e.target.value as typeof practice);
                  }}
                  aria-label="Practice status"
                  className="h-8 w-36 text-xs"
                >
                  <option value="">All questions</option>
                  <option value="not_attempted">Not attempted</option>
                  <option value="attempted">Attempted</option>
                </Select>
              }
            />
          }
        />
        {loading ? (
          <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-36" />
            ))}
          </div>
        ) : error ? (
          <div className="p-5">
            <ErrorState message={error} onRetry={load} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={practice === "attempted" ? <History className="h-5 w-5" /> : <BookOpen className="h-5 w-5" />}
              title={practice === "attempted" && !hasFilters ? "You haven't practised any questions yet" : "No questions match these filters"}
              description={hasFilters ? "Clear or change the filters to see more questions." : "The question bank is empty. An admin needs to add questions."}
              action={
                hasFilters ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setFilters({ q: "", topic: "", difficulty: "", category: "" });
                      setPractice("");
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
            {items.map((item) => (
              <QuestionCard key={item.id} item={item} onOpen={() => open(item.id)} />
            ))}
          </div>
        )}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-borderc px-5 py-3 text-xs text-content-muted">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function PracticeQuestionsPage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <PracticeContent />
      </Suspense>
    </AppShell>
  );
}
