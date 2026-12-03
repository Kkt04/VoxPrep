"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AudioWaveform, Check, Download, FolderPlus, Play, Plus, Trash2, Upload, X } from "lucide-react";
import { WaveformPlayer } from "@/components/audio/WaveformPlayer";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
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
  Modal,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/Primitives";
import { speechApi } from "@/lib/api/modules";
import type { AnnotationItem, AudioAnalysisResult, DatasetItem, DatasetSampleItem } from "@/lib/api/types";

const ANNOTATION_LABELS = [
  "silence",
  "clipping",
  "background_noise",
  "distortion",
  "asr_error",
  "missing_speech",
  "repeated_speech",
  "unnatural_pause",
  "audio_dropout",
  "language_mismatch",
];

export default function SpeechLabPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [selectedDsId, setSelectedDsId] = useState<number | null>(null);
  const [samples, setSamples] = useState<DatasetSampleItem[]>([]);
  const [selectedSampleId, setSelectedSampleId] = useState<number | null>(null);

  const [waveformData, setWaveformData] = useState<{
    sample: DatasetSampleItem & { reference_text: string | null };
    peaks: number[];
    analysis: AudioAnalysisResult;
    speech: { speaking_rate_wpm: number | null; filler_count: number; avg_pause_s: number | null; audio_quality_status: string };
  } | null>(null);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadingSample, setLoadingSample] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create dataset modal
  const [dsModalOpen, setDsModalOpen] = useState(false);
  const [newDsName, setNewDsName] = useState("");
  const [newDsDesc, setNewDsDesc] = useState("");
  const [creatingDs, setCreatingDs] = useState(false);
  const [deleteDsTarget, setDeleteDsTarget] = useState<DatasetItem | null>(null);

  // Sample upload state
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [sampleFile, setSampleFile] = useState<File | null>(null);
  const [sampleRef, setSampleRef] = useState("");
  const [sampleLang, setSampleLang] = useState("en");
  const [sampleCond, setSampleCond] = useState("clean");
  const [uploadingSample, setUploadingSample] = useState(false);

  // Annotation composer
  const [annLabel, setAnnLabel] = useState("background_noise");
  const [annStart, setAnnStart] = useState("0");
  const [annEnd, setAnnEnd] = useState("1");
  const [annComment, setAnnComment] = useState("");
  const [savingAnn, setSavingAnn] = useState(false);

  // Transcription runner
  const [asrProvider, setAsrProvider] = useState("faster_whisper");
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptResult, setTranscriptResult] = useState<{
    provider: string;
    transcript: string;
    latency_ms: number;
    wer: number | null;
    cer: number | null;
  } | null>(null);

  // Cohen's kappa
  const [authorA, setAuthorA] = useState("");
  const [authorB, setAuthorB] = useState("");
  const [kappaResult, setKappaResult] = useState<{ n_items: number; kappa: number | null; note?: string } | null>(null);

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await speechApi.listDatasets();
      setDatasets(list);
      setSelectedDsId((prev) => (prev && list.some((d) => d.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load datasets");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  const loadSamples = useCallback(async (dsId: number) => {
    try {
      const list = await speechApi.listSamples(dsId);
      setSamples(list);
      setSelectedSampleId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      toast("error", "Failed to load samples", err instanceof Error ? err.message : "Error");
    }
  }, [toast]);

  useEffect(() => {
    if (selectedDsId !== null) {
      loadSamples(selectedDsId);
    } else {
      setSamples([]);
      setSelectedSampleId(null);
    }
  }, [selectedDsId, loadSamples]);

  const loadSampleDetails = useCallback(async (sid: number) => {
    setLoadingSample(true);
    setTranscriptResult(null);
    try {
      const [wf, anns] = await Promise.all([speechApi.sampleWaveform(sid), speechApi.listSampleAnnotations(sid)]);
      setWaveformData(wf);
      setAnnotations(anns);
      setAnnEnd(String(Math.min(1, wf.sample.duration_s)));
    } catch (err) {
      toast("error", "Analysis error", err instanceof Error ? err.message : "Could not analyze audio");
    } finally {
      setLoadingSample(false);
    }
  }, [toast]);

  useEffect(() => {
    if (selectedSampleId !== null) {
      loadSampleDetails(selectedSampleId);
    } else {
      setWaveformData(null);
      setAnnotations([]);
    }
  }, [selectedSampleId, loadSampleDetails]);

  const handleCreateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingDs(true);
    try {
      const ds = await speechApi.createDataset({ name: newDsName.trim(), description: newDsDesc.trim() });
      toast("success", "Dataset created", ds.name);
      setDsModalOpen(false);
      setNewDsName("");
      setNewDsDesc("");
      await loadDatasets();
      setSelectedDsId(ds.id);
    } catch (err) {
      toast("error", "Create failed", err instanceof Error ? err.message : "Error");
    } finally {
      setCreatingDs(false);
    }
  };

  const handleDeleteDataset = async () => {
    if (!deleteDsTarget) return;
    try {
      await speechApi.deleteDataset(deleteDsTarget.id);
      toast("success", "Dataset deleted");
      setDeleteDsTarget(null);
      loadDatasets();
    } catch (err) {
      toast("error", "Delete failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleUploadSample = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDsId || !sampleFile) return;
    setUploadingSample(true);
    try {
      const res = await speechApi.uploadSample(selectedDsId, {
        file: sampleFile,
        reference_text: sampleRef,
        language: sampleLang,
        condition: sampleCond,
      });
      toast("success", "Sample uploaded", `${res.filename} (${res.duration_s}s)`);
      setUploadModalOpen(false);
      setSampleFile(null);
      setSampleRef("");
      await loadSamples(selectedDsId);
      setSelectedSampleId(res.id);
    } catch (err) {
      toast("error", "Upload failed", err instanceof Error ? err.message : "Error");
    } finally {
      setUploadingSample(false);
    }
  };

  const handleExportCsv = async () => {
    if (!selectedDsId) return;
    try {
      const blob = await speechApi.exportCsv(selectedDsId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `dataset-${selectedDsId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast("error", "Export failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleTranscribe = async () => {
    if (!selectedSampleId) return;
    setTranscribing(true);
    try {
      const res = await speechApi.transcribe({ sample_id: selectedSampleId, provider: asrProvider });
      setTranscriptResult({
        provider: res.provider,
        transcript: res.transcript,
        latency_ms: res.latency_ms,
        wer: res.wer,
        cer: res.cer,
      });
      toast("success", "Transcription complete", `${res.latency_ms} ms`);
    } catch (err) {
      toast("error", "Transcription unavailable", err instanceof Error ? err.message : "Error");
    } finally {
      setTranscribing(false);
    }
  };

  const handleCreateAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSampleId) return;
    setSavingAnn(true);
    try {
      await speechApi.createAnnotation({
        sample_id: selectedSampleId,
        label: annLabel,
        start_s: Number(annStart),
        end_s: Number(annEnd),
        comment: annComment,
      });
      toast("success", "Annotation saved");
      setAnnComment("");
      const anns = await speechApi.listSampleAnnotations(selectedSampleId);
      setAnnotations(anns);
    } catch (err) {
      toast("error", "Annotation failed", err instanceof Error ? err.message : "Error");
    } finally {
      setSavingAnn(false);
    }
  };

  const handleReviewAnnotation = async (aid: number, status: "approved" | "rejected") => {
    try {
      await speechApi.reviewAnnotation(aid, status);
      toast("success", `Annotation ${status}`);
      if (selectedSampleId) {
        setAnnotations(await speechApi.listSampleAnnotations(selectedSampleId));
      }
    } catch (err) {
      toast("error", "Review failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleComputeKappa = async () => {
    if (!authorA || !authorB) return;
    try {
      const res = await speechApi.agreement(Number(authorA), Number(authorB));
      setKappaResult(res);
    } catch (err) {
      toast("error", "Kappa calculation failed", err instanceof Error ? err.message : "Error");
    }
  };

  const selectedDataset = datasets.find((d) => d.id === selectedDsId) || null;
  const isReviewerOrAdmin = user?.role === "reviewer" || user?.role === "admin";

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content-primary">
              Speech Intelligence &amp; Audio QA
            </h1>
            <p className="mt-0.5 text-xs text-content-muted">
              Inspect waveforms, run signal quality &amp; VAD diagnostics, transcribe audio, and manage timestamped annotations.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setDsModalOpen(true)}>
              <FolderPlus className="h-4 w-4" />
              New Dataset
            </Button>
            {selectedDsId && (
              <Button onClick={() => setUploadModalOpen(true)}>
                <Upload className="h-4 w-4" />
                Upload Audio Sample
              </Button>
            )}
          </div>
        </div>

        {loading ? (
          <Skeleton className="h-96 w-full" />
        ) : error ? (
          <ErrorState message={error} onRetry={loadDatasets} />
        ) : datasets.length === 0 ? (
          <EmptyState
            icon={<AudioWaveform className="h-5 w-5" />}
            title="No audio datasets yet"
            description="Create a dataset and upload .wav, .flac, or .mp3 audio samples to run signal diagnostics and transcription."
            action={
              <Button size="sm" onClick={() => setDsModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Create Dataset
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left column: Datasets & Samples */}
            <div className="space-y-4 lg:col-span-4">
              <Card>
                <CardHeader
                  title="Datasets"
                  action={
                    selectedDataset && (
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={handleExportCsv} title="Export metadata CSV">
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeleteDsTarget(selectedDataset)}
                          className="text-content-muted hover:text-rose-500"
                          title="Delete dataset"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )
                  }
                />
                <div className="p-4">
                  <Select
                    value={selectedDsId ? String(selectedDsId) : ""}
                    onChange={(e) => setSelectedDsId(Number(e.target.value))}
                  >
                    {datasets.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name} (v{d.version})
                      </option>
                    ))}
                  </Select>
                </div>
              </Card>

              <Card>
                <CardHeader title={`Audio Samples (${samples.length})`} />
                {samples.length === 0 ? (
                  <div className="p-4 text-xs text-content-muted">
                    No audio files in this dataset yet. Click &ldquo;Upload Audio Sample&rdquo; above.
                  </div>
                ) : (
                  <div className="max-h-[420px] divide-y divide-borderc overflow-y-auto">
                    {samples.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSampleId(s.id)}
                        className={`w-full px-4 py-3 text-left transition-colors ${
                          selectedSampleId === s.id ? "bg-indigo-500/10" : "hover:bg-surface-elevated/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-xs font-semibold text-content-primary">{s.filename}</p>
                          <span className="font-mono text-[11px] tabular-nums text-content-muted">{s.duration_s}s</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-content-muted">
                          <span>{s.sample_rate} Hz</span>
                          <span>· {s.condition || "unspecified"}</span>
                          {s.has_reference && <Badge tone="success">Ref</Badge>}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* Right column: Waveform, Quality Analysis, Transcription & Annotations */}
            <div className="space-y-4 lg:col-span-8">
              {loadingSample ? (
                <Skeleton className="h-80 w-full" />
              ) : !waveformData ? (
                <EmptyState
                  icon={<AudioWaveform className="h-5 w-5" />}
                  title="Select an audio sample"
                  description="Choose a sample on the left to inspect its waveform, VAD timeline, quality metrics, and annotations."
                />
              ) : (
                <>
                  <Card className="space-y-4 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-content-primary">{waveformData.sample.filename}</h2>
                        <p className="text-xs text-content-muted">
                          {waveformData.sample.sample_rate} Hz · {waveformData.sample.channels}ch ·{" "}
                          {waveformData.sample.duration_s}s
                        </p>
                      </div>
                      <Badge
                        tone={
                          waveformData.speech.audio_quality_status === "good"
                            ? "success"
                            : waveformData.speech.audio_quality_status === "fair"
                            ? "warning"
                            : "danger"
                        }
                      >
                        Quality: {waveformData.speech.audio_quality_status}
                      </Badge>
                    </div>

                    <WaveformPlayer
                      audioApiPath={`/api/samples/${waveformData.sample.id}/audio`}
                      peaks={waveformData.peaks}
                      durationS={waveformData.sample.duration_s}
                      segments={waveformData.analysis.segments}
                      annotations={annotations}
                      title={waveformData.sample.filename}
                    />

                    {/* Signal metrics grid */}
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                        <p className="text-[11px] text-content-muted">RMS Level</p>
                        <p className="font-mono text-sm font-semibold tabular-nums">
                          {waveformData.analysis.metrics.rms_dbfs} dBFS
                        </p>
                      </div>
                      <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                        <p className="text-[11px] text-content-muted">SNR (Heuristic)</p>
                        <p className="font-mono text-sm font-semibold tabular-nums">
                          {waveformData.analysis.metrics.snr_db_heuristic ?? "—"} dB
                        </p>
                      </div>
                      <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                        <p className="text-[11px] text-content-muted">Speech Ratio</p>
                        <p className="font-mono text-sm font-semibold tabular-nums">
                          {Math.round(waveformData.analysis.metrics.speech_ratio * 100)}%
                        </p>
                      </div>
                      <div className="rounded-lg border border-borderc bg-surface-inset p-3">
                        <p className="text-[11px] text-content-muted">Avg Pause</p>
                        <p className="font-mono text-sm font-semibold tabular-nums">
                          {waveformData.speech.avg_pause_s ?? 0}s
                        </p>
                      </div>
                    </div>

                    {/* Issues */}
                    {waveformData.analysis.issues.length > 0 && (
                      <div className="space-y-1.5 rounded-lg border border-borderc bg-surface-inset p-3.5">
                        <p className="text-xs font-semibold text-content-primary">Detected Signal Indicators</p>
                        {waveformData.analysis.issues.map((iss, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-content-secondary">
                              <Badge tone={iss.severity === "high" ? "danger" : iss.severity === "medium" ? "warning" : "neutral"}>
                                {iss.type}
                              </Badge>{" "}
                              {iss.description}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-content-muted">
                              {iss.start_s}s–{iss.end_s}s
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {waveformData.sample.reference_text && (
                      <div className="rounded-lg border border-borderc bg-surface-inset p-3.5">
                        <p className="text-[11px] font-medium text-content-muted">Verified Reference Transcript</p>
                        <p className="mt-1 text-xs text-content-primary">{waveformData.sample.reference_text}</p>
                      </div>
                    )}
                  </Card>

                  {/* ASR Transcription Runner */}
                  <Card className="p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-content-primary">Run ASR Transcription</h3>
                        <p className="text-xs text-content-muted">
                          Requires `faster_whisper` or `vosk` installed in backend (or `ALLOW_MOCK_ASR=1` for demo).
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Select value={asrProvider} onChange={(e) => setAsrProvider(e.target.value)} className="h-8 w-40 text-xs">
                          <option value="faster_whisper">faster_whisper</option>
                          <option value="vosk">vosk</option>
                          <option value="mock">mock (dev/test)</option>
                        </Select>
                        <Button size="sm" onClick={handleTranscribe} loading={transcribing}>
                          <Play className="h-3.5 w-3.5" />
                          Transcribe
                        </Button>
                      </div>
                    </div>

                    {transcriptResult && (
                      <div className="mt-4 space-y-2 rounded-lg border border-borderc bg-surface-inset p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge tone="accent">{transcriptResult.provider}</Badge>
                          <span className="font-mono text-content-muted">
                            Latency: {transcriptResult.latency_ms} ms
                            {transcriptResult.wer !== null ? ` · WER: ${transcriptResult.wer} · CER: ${transcriptResult.cer}` : ""}
                          </span>
                        </div>
                        <p className="text-sm text-content-primary">{transcriptResult.transcript || "(Empty output)"}</p>
                      </div>
                    )}
                  </Card>

                  {/* Annotations + Review + Cohen's Kappa */}
                  <Card>
                    <CardHeader
                      title={`Timestamped Annotations (${annotations.length})`}
                      description="Flag acoustic or ASR events across exact time intervals"
                    />
                    <div className="space-y-4 p-5">
                      <form onSubmit={handleCreateAnnotation} className="grid grid-cols-1 gap-3 rounded-lg border border-borderc bg-surface-inset p-3.5 sm:grid-cols-5">
                        <Select value={annLabel} onChange={(e) => setAnnLabel(e.target.value)} className="h-8 text-xs sm:col-span-2">
                          {ANNOTATION_LABELS.map((l) => (
                            <option key={l} value={l}>
                              {l}
                            </option>
                          ))}
                        </Select>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={annStart}
                          onChange={(e) => setAnnStart(e.target.value)}
                          placeholder="Start (s)"
                          className="h-8 text-xs"
                        />
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={annEnd}
                          onChange={(e) => setAnnEnd(e.target.value)}
                          placeholder="End (s)"
                          className="h-8 text-xs"
                        />
                        <Button type="submit" size="sm" loading={savingAnn}>
                          Add
                        </Button>
                        <Input
                          value={annComment}
                          onChange={(e) => setAnnComment(e.target.value)}
                          placeholder="Optional reviewer note..."
                          className="h-8 text-xs sm:col-span-5"
                        />
                      </form>

                      {annotations.length === 0 ? (
                        <p className="text-xs text-content-muted">No annotations on this sample yet.</p>
                      ) : (
                        <div className="divide-y divide-borderc">
                          {annotations.map((ann) => (
                            <div key={ann.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                              <div>
                                <Badge tone="accent">{ann.label}</Badge>{" "}
                                <span className="font-mono tabular-nums text-content-muted">
                                  {ann.start_s}s – {ann.end_s}s
                                </span>
                                {ann.comment && <span className="ml-2 text-content-secondary">{ann.comment}</span>}
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge
                                  tone={
                                    ann.status === "approved"
                                      ? "success"
                                      : ann.status === "rejected"
                                      ? "danger"
                                      : "warning"
                                  }
                                >
                                  {ann.status}
                                </Badge>
                                {isReviewerOrAdmin && ann.status === "pending" && ann.author_id !== user?.id && (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleReviewAnnotation(ann.id, "approved")}
                                      title="Approve"
                                    >
                                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleReviewAnnotation(ann.id, "rejected")}
                                      title="Reject"
                                    >
                                      <X className="h-3.5 w-3.5 text-rose-500" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {isReviewerOrAdmin && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-borderc pt-3 text-xs">
                          <span className="font-medium text-content-secondary">Inter-rater Cohen&apos;s Kappa:</span>
                          <Input
                            value={authorA}
                            onChange={(e) => setAuthorA(e.target.value)}
                            placeholder="Author A ID"
                            className="h-7 w-24 text-xs"
                          />
                          <Input
                            value={authorB}
                            onChange={(e) => setAuthorB(e.target.value)}
                            placeholder="Author B ID"
                            className="h-7 w-24 text-xs"
                          />
                          <Button variant="secondary" size="sm" onClick={handleComputeKappa}>
                            Compute
                          </Button>
                          {kappaResult && (
                            <span className="font-mono text-content-primary">
                              n={kappaResult.n_items}, &kappa;={kappaResult.kappa ?? "N/A"} {kappaResult.note || ""}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </Card>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create Dataset Modal */}
      <Modal open={dsModalOpen} onClose={() => setDsModalOpen(false)} title="Create Audio Dataset">
        <form onSubmit={handleCreateDataset} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Dataset Name *</label>
            <Input value={newDsName} onChange={(e) => setNewDsName(e.target.value)} placeholder="e.g. noisy-accents-v1" required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Description</label>
            <Textarea rows={2} value={newDsDesc} onChange={(e) => setNewDsDesc(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creatingDs}>
              Create
            </Button>
          </div>
        </form>
      </Modal>

      {/* Upload Sample Modal */}
      <Modal open={uploadModalOpen} onClose={() => setUploadModalOpen(false)} title="Upload Audio Sample">
        <form onSubmit={handleUploadSample} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Audio File (.wav, .flac, .mp3) *</label>
            <Input type="file" accept=".wav,.flac,.mp3" onChange={(e) => setSampleFile(e.target.files?.[0] || null)} required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">
              Human-Verified Reference Transcript (optional)
            </label>
            <Textarea
              rows={2}
              value={sampleRef}
              onChange={(e) => setSampleRef(e.target.value)}
              placeholder="Required only if computing WER/CER"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Language</label>
              <Input value={sampleLang} onChange={(e) => setSampleLang(e.target.value)} placeholder="en" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Acoustic Condition</label>
              <Input value={sampleCond} onChange={(e) => setSampleCond(e.target.value)} placeholder="clean / noisy" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setUploadModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={uploadingSample}>
              Upload Sample
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteDsTarget)}
        onClose={() => setDeleteDsTarget(null)}
        onConfirm={handleDeleteDataset}
        title="Delete dataset?"
        description={`Soft-delete dataset "${deleteDsTarget?.name}"?`}
      />
    </AppShell>
  );
}
