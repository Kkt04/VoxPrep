"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { EyeOff, Headphones, Send } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Select, Skeleton } from "@/components/ui/Primitives";
import { mlLabApi, speechApi } from "@/lib/api/modules";
import type { ExperimentItem, ModelRecordItem } from "@/lib/api/types";
import { cn, formatDateTime } from "@/lib/utils";

type BlindData = Awaited<ReturnType<typeof mlLabApi.getBlindEval>>;
type Pair = BlindData["pairs"][number];

export default function BlindEvalPage() {
  const [experiments, setExperiments] = useState<ExperimentItem[]>([]);
  const [models, setModels] = useState<ModelRecordItem[]>([]);
  const [eid, setEid] = useState("");
  const [data, setData] = useState<BlindData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingPairs, setLoadingPairs] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ex, ms] = await Promise.all([mlLabApi.listExperiments({ status: "done" }), mlLabApi.listModels()]);
      const ab = ex.items.filter((e) => e.model_b_version_id);
      setExperiments(ab);
      setModels(ms);
      if (ab[0]) setEid(String(ab[0].id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load experiments");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const loadPairs = useCallback(async () => {
    if (!eid) return;
    setLoadingPairs(true);
    try {
      setData(await mlLabApi.getBlindEval(Number(eid)));
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Failed to load blind evaluation items");
    } finally {
      setLoadingPairs(false);
    }
  }, [eid]);
  useEffect(() => {
    loadPairs();
  }, [loadPairs]);

  const versionName = useMemo(() => {
    const m = new Map<number, string>();
    models.forEach((md) => md.versions.forEach((v) => m.set(v.id, `${md.name} v${v.version}`)));
    return (id: number | string) => m.get(Number(id)) || `version #${id}`;
  }, [models]);

  const submittedBySample = useMemo(() => new Map((data?.submitted || []).map((s) => [s.sample_id, s])), [data]);
  const pending = (data?.pairs || []).filter((p) => !submittedBySample.has(p.sample_id));

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content-primary">Blind Human Evaluation</h1>
            <p className="mt-1 max-w-2xl text-xs text-content-muted">
              Listen to the sample and rate two anonymized transcripts. Which model produced A or B is hidden (and shuffled per reviewer) until you submit.
            </p>
          </div>
          {experiments.length > 0 && (
            <Select value={eid} onChange={(e) => setEid(e.target.value)} className="h-9 w-80 text-xs" aria-label="Experiment">
              {experiments.map((e) => (
                <option key={e.id} value={e.id}>
                  #{e.id} · {e.dataset_name} v{e.dataset_version} · {formatDateTime(e.created_at)}
                </option>
              ))}
            </Select>
          )}
        </div>

        {loading ? (
          <Skeleton className="h-80" />
        ) : error && !data ? (
          <ErrorState message={error} onRetry={load} />
        ) : experiments.length === 0 ? (
          <EmptyState
            icon={<EyeOff className="h-5 w-5" />}
            title="No completed A/B experiments"
            description="Run a two-model experiment in Models & Experiments first. Blind review needs both models' transcripts for the same samples."
          />
        ) : loadingPairs || !data ? (
          <Skeleton className="h-80" />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card className="p-4">
                <p className="text-[11px] text-content-muted">Comparable samples</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{data.pairs.length}</p>
              </Card>
              <Card className="p-4">
                <p className="text-[11px] text-content-muted">Rated by you</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{data.submitted.length}</p>
              </Card>
              {Object.entries(data.model_preference.wins_by_model_version).map(([vid, wins]) => (
                <Card key={vid} className="p-4">
                  <p className="truncate text-[11px] text-content-muted">Preferred: {versionName(vid)}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {wins}
                    <span className="ml-1 text-xs text-content-muted">/ {data.model_preference.n}</span>
                  </p>
                </Card>
              ))}
            </div>
            {data.model_preference.n > 0 && data.model_preference.n < 10 && (
              <p className="text-[11px] text-content-muted">
                {data.model_preference.n} rating(s) so far. Too few to draw conclusions about model preference.
              </p>
            )}

            <Card>
              <CardHeader title={`Pending (${pending.length})`} />
              {pending.length === 0 ? (
                <p className="p-5 text-xs text-content-muted">You have rated every comparable sample in this experiment.</p>
              ) : (
                <ul className="divide-y divide-borderc">
                  {pending.map((p) => (
                    <PairForm key={p.sample_id} eid={Number(eid)} pair={p} onDone={loadPairs} />
                  ))}
                </ul>
              )}
            </Card>

            {data.submitted.length > 0 && (
              <Card>
                <CardHeader title="Your submitted ratings (revealed)" />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-borderc text-left text-[11px] text-content-muted">
                        <th className="px-5 py-2.5 font-medium">Sample</th>
                        <th className="px-3 py-2.5 font-medium">A was</th>
                        <th className="px-3 py-2.5 font-medium">B was</th>
                        <th className="px-3 py-2.5 font-medium">Preferred</th>
                        <th className="px-3 py-2.5 text-right font-medium">Correct A/B</th>
                        <th className="px-3 py-2.5 text-right font-medium">Intelligible A/B</th>
                        <th className="px-5 py-2.5 font-medium">Comment</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderc">
                      {data.submitted.map((s) => (
                        <tr key={s.id}>
                          <td className="px-5 py-2.5 font-mono">#{s.sample_id}</td>
                          <td className="px-3 py-2.5">{versionName(s.mapping.A)}</td>
                          <td className="px-3 py-2.5">{versionName(s.mapping.B)}</td>
                          <td className="px-3 py-2.5">
                            <Badge tone={s.preferred_choice === "A" || s.preferred_choice === "B" ? "accent" : "neutral"}>
                              {s.preferred_choice === "A" || s.preferred_choice === "B" ? versionName(s.mapping[s.preferred_choice]) : s.preferred_choice}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono">
                            {s.correctness_a}/{s.correctness_b}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono">
                            {s.intelligibility_a}/{s.intelligibility_b}
                          </td>
                          <td className="max-w-xs truncate px-5 py-2.5 text-content-secondary" title={s.comment}>
                            {s.comment || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

function PairForm({ eid, pair, onDone }: { eid: number; pair: Pair; onDone: () => void }) {
  const { toast } = useToast();
  const [choice, setChoice] = useState("");
  const [ca, setCa] = useState(3);
  const [cb, setCb] = useState(3);
  const [ia, setIa] = useState(3);
  const [ib, setIb] = useState(3);
  const [missing, setMissing] = useState("");
  const [comment, setComment] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  const loadAudio = async () => {
    setLoadingAudio(true);
    try {
      const blob = await speechApi.sampleAudio(pair.sample_id);
      setAudioUrl(URL.createObjectURL(blob));
    } catch (err) {
      toast("error", "Could not load audio", err instanceof Error ? err.message : "Failed");
    } finally {
      setLoadingAudio(false);
    }
  };

  const submit = async () => {
    if (!choice || saving) {
      if (!choice) toast("error", "Choose a preference first");
      return;
    }
    setSaving(true);
    try {
      const res = await mlLabApi.submitBlindEval(eid, {
        sample_id: pair.sample_id,
        preferred_choice: choice,
        correctness_a: ca,
        correctness_b: cb,
        intelligibility_a: ia,
        intelligibility_b: ib,
        missing_words_note: missing,
        comment,
      });
      toast("success", "Rating saved", `Mapping revealed: A → #${res.revealed_mapping.A}, B → #${res.revealed_mapping.B}`);
      onDone();
    } catch (err) {
      toast("error", "Submit failed", err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-content-primary">Sample #{pair.sample_id}</p>
        {audioUrl ? (
          <audio controls src={audioUrl} className="h-8" />
        ) : (
          <Button size="sm" variant="secondary" onClick={loadAudio} loading={loadingAudio}>
            <Headphones className="h-3.5 w-3.5" /> Load audio
          </Button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(
          [
            ["A", pair.option_a_hypothesis, ca, setCa, ia, setIa],
            ["B", pair.option_b_hypothesis, cb, setCb, ib, setIb],
          ] as const
        ).map(([label, text, c, setC, i, setI]) => (
          <div key={label} className={cn("rounded-xl border p-3", choice === label ? "border-primary" : "border-borderc")}>
            <p className="text-[11px] font-semibold text-content-muted">Transcript {label}</p>
            <p className="mt-1 min-h-[2.5rem] text-sm text-content-primary">{text || <span className="text-content-muted">(empty)</span>}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <RatingSelect label="Correctness" value={c} onChange={setC} />
              <RatingSelect label="Intelligibility" value={i} onChange={setI} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-content-muted">Preferred:</span>
        {["A", "B", "tie", "neither"].map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={choice === c}
            onClick={() => setChoice(c)}
            className={cn(
              "rounded-full border px-3 py-1 text-[11px]",
              choice === c ? "border-primary bg-primary-strong text-primary-fg" : "border-borderc text-content-secondary hover:border-borderc-strong"
            )}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_1fr_auto]">
        <Input value={missing} onChange={(e) => setMissing(e.target.value)} placeholder="Missing words (optional)" className="h-9 text-xs" aria-label="Missing words" />
        <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (optional)" className="h-9 text-xs" aria-label="Comment" />
        <Button size="sm" onClick={submit} loading={saving}>
          <Send className="h-3.5 w-3.5" /> Submit rating
        </Button>
      </div>
    </li>
  );
}

function RatingSelect({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="text-[11px] text-content-muted">
      {label}
      <Select value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-0.5 h-8 text-xs">
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n} / 5
          </option>
        ))}
      </Select>
    </label>
  );
}
