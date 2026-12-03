"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, Plus, Save, Search, Settings, ShieldAlert, Users } from "lucide-react";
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
} from "@/components/ui/Primitives";
import { adminApi, speechApi } from "@/lib/api/modules";
import type { DatasetItem, QAAssignmentItem } from "@/lib/api/types";
import { formatDateTime } from "@/lib/utils";

export default function AdminPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [analytics, setAnalytics] = useState<{
    users: { total: number; by_role: Record<string, number> };
    interviews: { total: number; completed: number; avg_score: number | null };
    ml_lab: { datasets: number; samples: number; models: number; experiments: number; regressions: number; flagged_regressions: number };
    qa: { pending_annotations: number; approved_annotations: number; rejected_annotations: number; open_assignments: number };
  } | null>(null);
  const [users, setUsers] = useState<Array<{ id: number; email: string; name: string; role: string; is_active: boolean; created_at: string }>>([]);
  const [userSearch, setUserSearch] = useState("");
  const [qaList, setQaList] = useState<QAAssignmentItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [logs, setLogs] = useState<Array<{ id: number; user_id: number | null; action: string; resource: string; detail?: string; at: string }>>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // QA modal
  const [qaOpen, setQaOpen] = useState(false);
  const [qaTitle, setQaTitle] = useState("");
  const [qaDs, setQaDs] = useState("");
  const [qaAssignee, setQaAssignee] = useState("");
  const [qaPriority, setQaPriority] = useState("medium");
  const [saving, setSaving] = useState(false);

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
      const [an, qa, ds, us] = await Promise.all([
        adminApi.analytics(),
        adminApi.listQAAssignments(),
        speechApi.listDatasets(),
        adminApi.listUsers({ q: userSearch }),
      ]);
      setAnalytics(an);
      setQaList(qa);
      setDatasets(ds);
      setUsers(us.items);

      if (isAdmin) {
        const [logRows, cfgRows] = await Promise.all([adminApi.auditLogs(), adminApi.getSettings()]);
        setLogs(logRows.slice(0, 40));
        const cfgMap: Record<string, string> = {};
        cfgRows.forEach((c) => {
          cfgMap[c.key] = String(c.value);
        });
        setSettings(cfgMap);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin console");
    } finally {
      setLoading(false);
    }
  }, [isAllowed, isAdmin, userSearch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleUpdateUser = async (uid: number, patch: { role?: string; is_active?: boolean }) => {
    try {
      await adminApi.updateUser(uid, patch);
      toast("success", "User updated");
      loadAll();
    } catch (err) {
      toast("error", "Update failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleCreateQA = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminApi.createQAAssignment({
        title: qaTitle.trim(),
        dataset_id: Number(qaDs),
        assignee_id: Number(qaAssignee),
        priority: qaPriority,
      });
      toast("success", "QA assignment created");
      setQaOpen(false);
      setQaTitle("");
      loadAll();
    } catch (err) {
      toast("error", "Failed to assign QA task", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateQAStatus = async (id: number, status: string) => {
    try {
      await adminApi.updateQAAssignment(id, { status });
      toast("success", "QA status updated");
      loadAll();
    } catch (err) {
      toast("error", "Update failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      Object.entries(settings).forEach(([k, v]) => {
        if (v === "true") payload[k] = true;
        else if (v === "false") payload[k] = false;
        else if (!Number.isNaN(Number(v)) && v.trim() !== "") payload[k] = Number(v);
        else payload[k] = v;
      });
      await adminApi.updateSettings(payload);
      toast("success", "Application settings saved");
      loadAll();
    } catch (err) {
      toast("error", "Save failed", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const reviewers = users.filter((u) => u.role === "reviewer" || u.role === "admin");

  return (
    <AppShell>
      {!isAllowed ? (
        <EmptyState
          icon={<ShieldAlert className="h-5 w-5 text-warning-ink" />}
          title="Reviewer or Admin Role Required"
          description="Platform analytics, QA assignments, and administration tools are restricted."
        />
      ) : loading ? (
        <Skeleton className="h-96 w-full" />
      ) : error ? (
        <ErrorState message={error} onRetry={loadAll} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-content-primary">
                Reports, QA &amp; Administration
              </h1>
              <p className="mt-0.5 text-xs text-content-muted">
                Platform-wide analytics, reviewer QA assignments, user access control, audit logs, and system settings.
              </p>
            </div>
            {isAdmin && (
              <Button onClick={() => setQaOpen(true)}>
                <Plus className="h-4 w-4" />
                Assign QA Review
              </Button>
            )}
          </div>

          {/* Analytics Summary */}
          {analytics && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="p-4">
                <p className="text-xs text-content-muted">Total Users</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{analytics.users.total}</p>
                <p className="mt-1 text-[11px] text-content-muted">
                  {analytics.users.by_role.candidate ?? 0} candidates · {analytics.users.by_role.reviewer ?? 0} reviewers
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-content-muted">Platform Interviews</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{analytics.interviews.completed}</p>
                <p className="mt-1 text-[11px] text-content-muted">
                  Avg score: {analytics.interviews.avg_score ?? "—"} · {analytics.interviews.total} total
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-content-muted">ML Datasets &amp; Runs</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{analytics.ml_lab.experiments}</p>
                <p className="mt-1 text-[11px] text-content-muted">
                  {analytics.ml_lab.datasets} datasets · {analytics.ml_lab.flagged_regressions} regressions
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-content-muted">QA Queue</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{analytics.qa.pending_annotations}</p>
                <p className="mt-1 text-[11px] text-content-muted">
                  Pending annotations · {analytics.qa.open_assignments} open tasks
                </p>
              </Card>
            </div>
          )}

          {/* QA Assignments */}
          <Card>
            <CardHeader
              title={`QA Assignments (${qaList.length})`}
              description="Track reviewer dataset QA progress"
            />
            {qaList.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<ClipboardCheck className="h-5 w-5" />}
                  title="No QA assignments"
                  description="Assign reviewers to evaluate speech datasets and timestamped annotations."
                />
              </div>
            ) : (
              <div className="divide-y divide-borderc">
                {qaList.map((qa) => (
                  <div key={qa.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs">
                    <div>
                      <p className="text-sm font-medium text-content-primary">{qa.title}</p>
                      <p className="text-content-muted">
                        Dataset: {qa.dataset_name} · Assignee: {qa.assignee_name} ({qa.priority} priority)
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Select
                        value={qa.status}
                        onChange={(e) => handleUpdateQAStatus(qa.id, e.target.value)}
                        className="h-8 w-32 text-xs"
                      >
                        <option value="open">Open</option>
                        <option value="in_review">In Review</option>
                        <option value="completed">Completed</option>
                      </Select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Admin-only sections: User Management, Settings, Audit Logs */}
          {isAdmin && (
            <>
              <Card>
                <CardHeader
                  title="User & Role Management"
                  action={
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-content-muted" />
                      <Input
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Search users..."
                        className="h-8 w-48 pl-8 text-xs"
                      />
                    </div>
                  }
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-borderc text-content-muted">
                        <th className="px-5 py-3">User</th>
                        <th className="px-5 py-3">Role</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderc">
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td className="px-5 py-3">
                            <p className="font-medium text-content-primary">{u.name}</p>
                            <p className="text-content-muted">{u.email}</p>
                          </td>
                          <td className="px-5 py-3">
                            <Select
                              value={u.role}
                              onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                              className="h-8 w-32 text-xs"
                            >
                              <option value="candidate">candidate</option>
                              <option value="reviewer">reviewer</option>
                              <option value="admin">admin</option>
                            </Select>
                          </td>
                          <td className="px-5 py-3">
                            <Badge tone={u.is_active ? "success" : "danger"}>{u.is_active ? "Active" : "Disabled"}</Badge>
                          </td>
                          <td className="px-5 py-3 text-right">
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={u.id === user?.id}
                              onClick={() => handleUpdateUser(u.id, { is_active: !u.is_active })}
                            >
                              {u.is_active ? "Deactivate" : "Activate"}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <Card className="lg:col-span-5">
                  <CardHeader
                    title="Application Settings"
                    description="Persisted runtime configuration"
                    action={<Settings className="h-4 w-4 text-content-muted" />}
                  />
                  <form onSubmit={handleSaveSettings} className="space-y-3 p-5">
                    {Object.entries(settings).map(([key, val]) => (
                      <div key={key}>
                        <label className="mb-1 block font-mono text-[11px] text-content-secondary">{key}</label>
                        <Input
                          value={val}
                          onChange={(e) => setSettings((prev) => ({ ...prev, [key]: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                    ))}
                    <div className="flex justify-end pt-2">
                      <Button type="submit" size="sm" loading={saving}>
                        <Save className="h-3.5 w-3.5" />
                        Save Settings
                      </Button>
                    </div>
                  </form>
                </Card>

                <Card className="lg:col-span-7">
                  <CardHeader
                    title="Audit Logs"
                    description="Latest platform security and evaluation actions"
                    action={<Users className="h-4 w-4 text-content-muted" />}
                  />
                  <div className="max-h-80 overflow-auto divide-y divide-borderc">
                    {logs.map((l) => (
                      <div key={l.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-xs">
                        <div>
                          <Badge tone="neutral">{l.action}</Badge>{" "}
                          <span className="font-mono text-content-secondary">{l.resource}</span>
                          {l.detail && <span className="ml-2 text-content-muted">{l.detail}</span>}
                        </div>
                        <span className="shrink-0 tabular-nums text-[11px] text-content-muted">{formatDateTime(l.at)}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      <Modal open={qaOpen} onClose={() => setQaOpen(false)} title="Assign QA Review Task">
        <form onSubmit={handleCreateQA} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Title *</label>
            <Input value={qaTitle} onChange={(e) => setQaTitle(e.target.value)} placeholder="e.g. Audit noisy speech annotations" required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Dataset *</label>
            <Select value={qaDs} onChange={(e) => setQaDs(e.target.value)} required>
              <option value="">Select dataset...</option>
              {datasets.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Reviewer *</label>
              <Select value={qaAssignee} onChange={(e) => setQaAssignee(e.target.value)} required>
                <option value="">Select reviewer...</option>
                {reviewers.map((r) => (
                  <option key={r.id} value={String(r.id)}>
                    {r.name} ({r.role})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Priority</label>
              <Select value={qaPriority} onChange={(e) => setQaPriority(e.target.value)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setQaOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Assign Task
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
