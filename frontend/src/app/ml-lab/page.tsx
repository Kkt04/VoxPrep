"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FlaskConical, GitCompare, Play, Plus, ShieldAlert } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/Primitives";
import { mlLabApi, speechApi } from "@/lib/api/modules";
import type { DatasetItem, ExperimentItem, ModelRecordItem } from "@/lib/api/types";
import { formatDateTime } from "@/lib/utils";

export default function MLLabPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [models, setModels] = useState<ModelRecordItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [experiments, setExperiments] = useState<ExperimentItem[]>([]);
  const [regressions, setRegressions] = useState<
    Array<{ id: number; dataset_id: number; baseline_version_id: number; candidate_version_id: number; metrics: Record<string, unknown>; is_regression: boolean; created_at: string }>
  >([]);
  const [performance, setPerformance] = useState<
    Array<{ model_version_id: number; model_name: string; version: string; mean_wer: number | null; mean_latency_ms: number; n: number }>
  >([]);

  const [selectedExpResults, setSelectedExpResults] = useState<{
    experiment: { id: number; status: string; dataset_version: number };
    summary: ExperimentItem["summary"];
    results: Array<{ sample_id: number; model_version_id: number; hypothesis: string; reference: string | null; wer: number | null; cer: number | null; latency_ms: number | null; failed: boolean; error: string }>;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [modelModal, setModelModal] = useState(false);
  const [modelName, setModelName] = useState("");
  const [modelProvider, setModelProvider] = useState("faster_whisper");

  const [verModal, setVerModal] = useState<number | null>(null);
  const [verTag, setVerTag] = useState("1.0.0");
  const [verConfig, setVerConfig] = useState('{"model_size": "base"}');
  const [verBaseline, setVerBaseline] = useState(false);

  const [expModal, setExpModal] = useState(false);
  const [expDatasetId, setExpDatasetId] = useState("");
  const [expVerA, setExpVerA] = useState("");
  const [expVerB, setExpVerB] = useState("");

  const [regModal, setRegModal] = useState(false);
  const [regDs, setRegDs] = useState("");
  const [regBaseExp, setRegBaseExp] = useState("");
  const [regBaseVer, setRegBaseVer] = useState("");
  const [regCandExp, setRegCandExp] = useState("");
  const [regCandVer, setRegCandVer] = useState("");

  const [busy, setBusy] = useState(false);

  const isAllowed = user?.role === "reviewer" || user?.role === "admin";
  const isAdmin = user?.role === "admin";

  const loadAll = useCallback(async () => {
    if (!isAllowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [ms, ds, exps, regs, perf] = await Promise.all([
        mlLabApi.listModels(),
        speechApi.listDatasets(),
        mlLabApi.listExperiments(),
        mlLabApi.listRegressions(),
        mlLabApi.modelPerformance(),
      ]);
      setModels(ms);
      setDatasets(ds);
      setExperiments(exps.items);
      setRegressions(regs);
      setPerformance(perf);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load ML Lab data");
    } finally {
      setLoading(false);
    }
  }, [isAllowed]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const allVersions = models.flatMap((m) =>
    m.versions.map((v) => ({ ...v, label: `${m.name} v${v.version} (${m.provider})` }))
  );

  const handleRegisterModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await mlLabApi.registerModel({ name: modelName.trim(), provider: modelProvider });
      toast("success", "Model registered");
      setModelModal(false);
      setModelName("");
      loadAll();
    } catch (err) {
      toast("error", "Registration failed", err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const handleAddVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verModal) return;
    setBusy(true);
    try {
      const parsed = JSON.parse(verConfig || "{}");
      await mlLabApi.addVersion(verModal, { version: verTag.trim(), config: parsed, is_baseline: verBaseline });
      toast("success", "Version added");
      setVerModal(null);
      loadAll();
    } catch (err) {
      toast("error", "Version failed", err instanceof Error ? err.message : "Invalid JSON or error");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExperiment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await mlLabApi.createExperiment({
        dataset_id: Number(expDatasetId),
        model_a_version_id: Number(expVerA),
        model_b_version_id: expVerB ? Number(expVerB) : null,
      });
      toast("success", "Experiment created");
      setExpModal(false);
      loadAll();
    } catch (err) {
      toast("error", "Failed to create experiment", err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const handleRunExperiment = async (eid: number) => {
    setBusy(true);
    try {
      await mlLabApi.runExperiment(eid);
      toast("success", "Experiment finished");
      await loadAll();
      const res = await mlLabApi.getExperimentResults(eid);
      setSelectedExpResults(res);
    } catch (err) {
      toast("error", "Run failed", err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const handleInspectResults = async (eid: number) => {
    try {
      setSelectedExpResults(await mlLabApi.getExperimentResults(eid));
    } catch (err) {
      toast("error", "Failed to load results", err instanceof Error ? err.message : "Error");
    }
  };

  const handleRunRegression = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const rep = await mlLabApi.runRegression({
        dataset_id: Number(regDs),
        baseline_experiment_id: Number(regBaseExp),
        baseline_version_id: Number(regBaseVer),
        candidate_experiment_id: Number(regCandExp),
        candidate_version_id: Number(regCandVer),
      });
      toast(
        rep.is_regression ? "error" : "success",
        `Regression verdict: ${String(rep.verdict || "complete")}`
      );
      setRegModal(false);
      loadAll();
    } catch (err) {
      toast("error", "Regression failed", err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell>
      {!isAllowed ? (
        <EmptyState
          icon={<ShieldAlert className="h-5 w-5 text-warning-ink" />}
          title="Reviewer or Admin Role Required"
          description="The ML Evaluation Lab is restricted to reviewers and administrators."
        />
      ) : loading ? (
        <Skeleton className="h-96 w-full" />
      ) : error ? (
        <ErrorState message={error} onRetry={loadAll} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-content-primary">ML Evaluation Lab</h1>
              <p className="mt-0.5 text-xs text-content-muted">
                Register speech models, execute A/B benchmarks on frozen dataset snapshots, and run bootstrap regression gates.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <Button variant="secondary" onClick={() => setModelModal(true)}>
                  <Plus className="h-4 w-4" />
                  Register Model
                </Button>
              )}
              <Button variant="secondary" onClick={() => setRegModal(true)}>
                <GitCompare className="h-4 w-4" />
                Run Regression Check
              </Button>
              <Button onClick={() => setExpModal(true)}>
                <FlaskConical className="h-4 w-4" />
                New A/B Experiment
              </Button>
            </div>
          </div>

          {/* Models & Historical Performance Chart */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-5">
              <CardHeader title={`Registered ASR Models (${models.length})`} />
              <div className="divide-y divide-borderc">
                {models.length === 0 ? (
                  <p className="p-5 text-xs text-content-muted">No models registered yet.</p>
                ) : (
                  models.map((m) => (
                    <div key={m.id} className="p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-sm font-semibold text-content-primary">{m.name}</span>{" "}
                          <Badge tone="neutral">{m.provider}</Badge>
                        </div>
                        {isAdmin && (
                          <Button variant="ghost" size="sm" onClick={() => setVerModal(m.id)}>
                            + Version
                          </Button>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.versions.map((v) => (
                          <Badge key={v.id} tone={v.is_baseline ? "accent" : "neutral"}>
                            v{v.version} {v.is_baseline ? "(baseline)" : ""}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader
                title="Historical Model Performance"
                description="Mean latency (ms) and WER across evaluated runs"
              />
              <div className="p-5">
                {performance.length === 0 ? (
                  <EmptyState
                    icon={<FlaskConical className="h-5 w-5" />}
                    title="No experiment metrics yet"
                    description="Run an A/B experiment to compare model latency and WER."
                  />
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={performance.map((p) => ({ name: `${p.model_name} v${p.version}`, latency: Math.round(p.mean_latency_ms), wer_pct: p.mean_wer !== null ? Number((p.mean_wer * 100).toFixed(1)) : 0 }))}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--bg-card)",
                            borderColor: "var(--border-color)",
                            borderRadius: "8px",
                            fontSize: "12px",
                          }}
                        />
                        <Bar dataKey="latency" name="Mean Latency (ms)" fill="var(--chart-1)" radius={[6, 6, 0, 0]} />
                        <Bar dataKey="wer_pct" name="Mean WER (%)" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Experiments Table */}
          <Card>
            <CardHeader title={`Experiments (${experiments.length})`} />
            {experiments.length === 0 ? (
              <div className="p-5 text-xs text-content-muted">No experiments created yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-borderc text-xs font-medium text-content-muted">
                      <th className="px-5 py-3">ID</th>
                      <th className="px-5 py-3">Dataset</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3">Created</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc">
                    {experiments.map((e) => (
                      <tr key={e.id} className="hover:bg-surface-elevated/40">
                        <td className="px-5 py-3 font-mono text-xs">#{e.id}</td>
                        <td className="px-5 py-3 text-xs">
                          {e.dataset_name} <span className="text-content-muted">(v{e.dataset_version})</span>
                        </td>
                        <td className="px-5 py-3">
                          <Badge tone={e.status === "done" ? "success" : "warning"}>{e.status}</Badge>
                        </td>
                        <td className="px-5 py-3 text-xs text-content-muted">{formatDateTime(e.created_at)}</td>
                        <td className="px-5 py-3 text-right">
                          {e.status !== "done" ? (
                            <Button size="sm" onClick={() => handleRunExperiment(e.id)} loading={busy}>
                              <Play className="h-3.5 w-3.5" />
                              Run
                            </Button>
                          ) : (
                            <Button variant="secondary" size="sm" onClick={() => handleInspectResults(e.id)}>
                              Inspect Results
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Inspected Experiment Results */}
          {selectedExpResults && (
            <Card>
              <CardHeader
                title={`Experiment #${selectedExpResults.experiment.id} Results`}
                description={`Dataset snapshot v${selectedExpResults.experiment.dataset_version}`}
              />
              <div className="space-y-4 p-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {Object.entries(selectedExpResults.summary).map(([vid, agg]) => (
                    <div key={vid} className="rounded-lg border border-borderc bg-surface-inset p-3.5 text-xs">
                      <p className="font-semibold text-content-primary">Model Version #{vid}</p>
                      <p className="mt-1 font-mono text-content-secondary">
                        Samples: {agg.n} · Failures: {agg.failures} · Mean WER: {agg.mean_wer ?? "N/A"} · Mean CER:{" "}
                        {agg.mean_cer ?? "N/A"} · Latency: {Math.round(agg.mean_latency_ms)} ms
                      </p>
                    </div>
                  ))}
                </div>
                <div className="max-h-72 overflow-auto rounded-lg border border-borderc">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-borderc bg-surface-inset text-content-muted">
                        <th className="px-3 py-2">Sample</th>
                        <th className="px-3 py-2">Version</th>
                        <th className="px-3 py-2">Hypothesis</th>
                        <th className="px-3 py-2">WER</th>
                        <th className="px-3 py-2">Latency</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderc">
                      {selectedExpResults.results.map((r, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-mono">#{r.sample_id}</td>
                          <td className="px-3 py-2 font-mono">v{r.model_version_id}</td>
                          <td className="max-w-xs truncate px-3 py-2">{r.hypothesis || r.error || "—"}</td>
                          <td className="px-3 py-2 font-mono">{r.wer ?? "—"}</td>
                          <td className="px-3 py-2 font-mono">{r.latency_ms ? `${Math.round(r.latency_ms)} ms` : "—"}</td>
                          <td className="px-3 py-2">
                            <Badge tone={r.failed ? "danger" : "success"}>{r.failed ? "Failed" : "OK"}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </Card>
          )}

          {/* Regression Reports */}
          <Card>
            <CardHeader title={`Regression Reports (${regressions.length})`} />
            {regressions.length === 0 ? (
              <p className="p-5 text-xs text-content-muted">No regression reports executed yet.</p>
            ) : (
              <div className="divide-y divide-borderc">
                {regressions.map((rep) => (
                  <div key={rep.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-xs">
                    <div>
                      <span className="font-semibold">Report #{rep.id}</span> · Dataset #{rep.dataset_id} (v
                      {rep.baseline_version_id} vs v{rep.candidate_version_id})
                      <p className="mt-1 text-content-muted">
                        Verdict: {String(rep.metrics?.verdict || "—")} · Alerts:{" "}
                        {((rep.metrics?.alerts as string[]) || []).join("; ") || "None"}
                      </p>
                    </div>
                    <Badge tone={rep.is_regression ? "danger" : "success"}>
                      {rep.is_regression ? "Regression Flagged" : "Passed"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Modals */}
      <Modal open={modelModal} onClose={() => setModelModal(false)} title="Register Speech Model">
        <form onSubmit={handleRegisterModel} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Model Name *</label>
            <Input value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder="e.g. whisper-base-en" required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Provider</label>
            <Select value={modelProvider} onChange={(e) => setModelProvider(e.target.value)}>
              <option value="faster_whisper">faster_whisper</option>
              <option value="vosk">vosk</option>
              <option value="mock">mock</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModelModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Register
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(verModal)} onClose={() => setVerModal(null)} title="Add Model Version">
        <form onSubmit={handleAddVersion} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Version Tag *</label>
            <Input value={verTag} onChange={(e) => setVerTag(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Config JSON</label>
            <Textarea rows={3} value={verConfig} onChange={(e) => setVerConfig(e.target.value)} className="font-mono text-xs" />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-content-secondary">
            <input type="checkbox" checked={verBaseline} onChange={(e) => setVerBaseline(e.target.checked)} />
            Mark as baseline version
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setVerModal(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save Version
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={expModal} onClose={() => setExpModal(false)} title="Create A/B Experiment">
        <form onSubmit={handleCreateExperiment} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Dataset *</label>
            <Select value={expDatasetId} onChange={(e) => setExpDatasetId(e.target.value)} required>
              <option value="">Select dataset...</option>
              {datasets.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} (v{d.version})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Model A Version *</label>
            <Select value={expVerA} onChange={(e) => setExpVerA(e.target.value)} required>
              <option value="">Select model version...</option>
              {allVersions.map((v) => (
                <option key={v.id} value={String(v.id)}>
                  {v.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Model B Version (optional)</label>
            <Select value={expVerB} onChange={(e) => setExpVerB(e.target.value)}>
              <option value="">Single-model run</option>
              {allVersions.map((v) => (
                <option key={v.id} value={String(v.id)}>
                  {v.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setExpModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create Experiment
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={regModal} onClose={() => setRegModal(false)} title="Run Regression Evaluation">
        <form onSubmit={handleRunRegression} className="space-y-3">
          <Select value={regDs} onChange={(e) => setRegDs(e.target.value)} required>
            <option value="">Dataset...</option>
            {datasets.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <Input value={regBaseExp} onChange={(e) => setRegBaseExp(e.target.value)} placeholder="Baseline Exp ID" required />
            <Input value={regBaseVer} onChange={(e) => setRegBaseVer(e.target.value)} placeholder="Baseline Ver ID" required />
            <Input value={regCandExp} onChange={(e) => setRegCandExp(e.target.value)} placeholder="Candidate Exp ID" required />
            <Input value={regCandVer} onChange={(e) => setRegCandVer(e.target.value)} placeholder="Candidate Ver ID" required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setRegModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Compare Runs
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
