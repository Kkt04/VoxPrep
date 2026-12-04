"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Link2, Search, ServerCog, Trash2, Users, XCircle } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Td, Th, useLoad } from "@/components/staff/StaffParts";
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Tabs } from "@/components/ui/Primitives";
import { adminApi } from "@/lib/api/modules";
import { staffApi, type Assignment } from "@/lib/api/staff";
import { formatDate, formatDateTime } from "@/lib/utils";

const TABS = [
  { id: "users", label: "Users & roles" },
  { id: "assignments", label: "Reviewer assignments" },
  { id: "system", label: "AI services" },
  { id: "settings", label: "Settings" },
  { id: "audit", label: "Audit log" },
];

export default function AdministrationPage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Administration />
      </Suspense>
    </AppShell>
  );
}

function Administration() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = TABS.some((t) => t.id === params.get("tab")) ? params.get("tab")! : "users";
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Admin" title="Users & Settings" description="Accounts, roles, which reviewer sees which candidate, service status and the audit trail." />
      <Tabs tabs={TABS} active={tab} onChange={(t) => router.replace(`${pathname}?tab=${t}`, { scroll: false })} />
      {tab === "users" && <UsersTab />}
      {tab === "assignments" && <AssignmentsTab />}
      {tab === "system" && <SystemTab />}
      {tab === "settings" && <SettingsTab />}
      {tab === "audit" && <AuditTab />}
    </div>
  );
}

const ROLE_HELP: Record<string, string> = {
  candidate: "Practises and interviews. Sees only their own data.",
  reviewer: "Reviews only candidates assigned to them. Cannot change the question bank or settings.",
  admin: "Full access, including roles, assignments, the question bank and settings.",
};

function UsersTab() {
  const { user: me } = useAuth();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [search, setSearch] = useState({ q: "", role: "" });
  const { data, error, loading, reload, setData } = useLoad(() => adminApi.listUsers({ q: search.q, role: search.role }), [search.q, search.role]);
  const [pending, setPending] = useState<{ id: number; name: string; role?: string; is_active?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    if (!pending || !data) return;
    setBusy(true);
    try {
      const u = await adminApi.updateUser(pending.id, { role: pending.role, is_active: pending.is_active });
      setData({ ...data, items: data.items.map((x) => (x.id === u.id ? { ...x, ...u } : x)) });
      toast("success", "User updated", `${u.name} is now ${u.role}${u.is_active ? "" : " (disabled)"}. Their current sessions were signed out.`);
    } catch (e) {
      toast("error", "Update failed", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch({ q, role });
          }}
        >
          <label className="relative sm:col-span-2">
            <span className="sr-only">Search users</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-content-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" className="pl-9" />
          </label>
          <Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All roles</option>
            <option value="candidate">Candidates</option>
            <option value="reviewer">Reviewers</option>
            <option value="admin">Admins</option>
          </Select>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>
      </Card>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Object.entries(ROLE_HELP).map(([r, h]) => (
          <div key={r} className="rounded-card border border-borderc bg-surface-inset p-3">
            <p className="text-xs font-semibold capitalize text-content-primary">{r}</p>
            <p className="mt-0.5 text-xs leading-5 text-content-muted">{h}</p>
          </div>
        ))}
      </div>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading || !data ? (
        <Skeleton className="h-72" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={<Users className="h-5 w-5" />} title="No users match" description="Try a different name, email or role." />
      ) : (
        <Card className="overflow-x-auto">
          <p className="border-b border-borderc px-4 py-2.5 text-xs text-content-muted">{data.total} user{data.total === 1 ? "" : "s"}</p>
          <table className="w-full min-w-[720px]">
            <thead className="border-b border-borderc bg-surface-inset">
              <tr>
                <Th>User</Th>
                <Th>Joined</Th>
                <Th>Role</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderc">
              {data.items.map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id}>
                    <Td>
                      <span className="font-medium text-content-primary">{u.name}</span>
                      {self && <Badge className="ml-2">You</Badge>}
                      <span className="block text-xs text-content-muted">{u.email}</span>
                    </Td>
                    <Td className="text-xs">{formatDate(u.created_at)}</Td>
                    <Td>
                      <Select aria-label={`Role for ${u.name}`} value={u.role} disabled={self} onChange={(e) => setPending({ id: u.id, name: u.name, role: e.target.value })} className="h-8 w-36 text-xs">
                        <option value="candidate">Candidate</option>
                        <option value="reviewer">Reviewer</option>
                        <option value="admin">Admin</option>
                      </Select>
                    </Td>
                    <Td>
                      <Button size="sm" variant={u.is_active ? "secondary" : "soft"} disabled={self} onClick={() => setPending({ id: u.id, name: u.name, is_active: !u.is_active })}>
                        {u.is_active ? "Disable" : "Enable"}
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={apply}
        loading={busy}
        title={pending?.role ? `Make ${pending.name} a ${pending.role}?` : pending?.is_active ? `Enable ${pending?.name}?` : `Disable ${pending?.name}?`}
        description={pending?.role ? ROLE_HELP[pending.role] + " They will be signed out and must sign in again." : "Disabled accounts cannot sign in. Their data is kept."}
        confirmLabel="Confirm"
      />
    </div>
  );
}

function AssignmentsTab() {
  const { toast } = useToast();
  const { data, error, loading, reload } = useLoad(() => staffApi.assignments(), []);
  const cands = useLoad(() => staffApi.candidates({ sort: "name" }), []);
  const [reviewer, setReviewer] = useState("");
  const [candidate, setCandidate] = useState("");
  const [saving, setSaving] = useState(false);
  const [del, setDel] = useState<Assignment | null>(null);

  const add = async () => {
    setSaving(true);
    try {
      await staffApi.assign(Number(reviewer), Number(candidate));
      setCandidate("");
      toast("success", "Assigned");
      await reload();
    } catch (e) {
      toast("error", "Could not assign", e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-72" />;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Assign a candidate to a reviewer" description="A reviewer can open a candidate's profile, CV, interviews and notes only while assigned." />
        {data.reviewers.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={<Users className="h-5 w-5" />} title="No reviewers yet" description="Change a user's role to Reviewer in the Users & roles tab first." />
          </div>
        ) : (
          <div className="grid grid-cols-1 items-end gap-3 p-5 sm:grid-cols-3">
            <label className="text-xs text-content-muted">
              Reviewer
              <Select value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="mt-1">
                <option value="">Choose a reviewer</option>
                {data.reviewers.map((r) => (
                  <option key={r.id} value={r.id} disabled={!r.is_active}>
                    {r.name} ({r.email}){r.is_active ? "" : " · disabled"}
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-xs text-content-muted">
              Candidate
              <Select value={candidate} onChange={(e) => setCandidate(e.target.value)} className="mt-1">
                <option value="">Choose a candidate</option>
                {cands.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.email})
                  </option>
                ))}
              </Select>
            </label>
            <Button onClick={add} disabled={!reviewer || !candidate || saving} loading={saving}>
              <Link2 className="h-4 w-4" /> Assign
            </Button>
          </div>
        )}
      </Card>
      {data.items.length === 0 ? (
        <EmptyState icon={<Link2 className="h-5 w-5" />} title="No assignments" description="Reviewers currently can't see any candidate." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="border-b border-borderc bg-surface-inset">
              <tr>
                <Th>Reviewer</Th>
                <Th>Candidate</Th>
                <Th>Since</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-borderc">
              {data.items.map((a) => (
                <tr key={a.id}>
                  <Td>
                    <span className="font-medium text-content-primary">{a.reviewer_name}</span>
                    <span className="block text-xs text-content-muted">{a.reviewer_email}</span>
                  </Td>
                  <Td>
                    <a href={`/admin/candidates/${a.candidate_id}`} className="font-medium text-content-primary hover:text-primary-ink">
                      {a.candidate_name}
                    </a>
                    <span className="block text-xs text-content-muted">{a.candidate_email}</span>
                  </Td>
                  <Td className="text-xs">{formatDate(a.created_at)}</Td>
                  <Td className="text-right">
                    <Button size="sm" variant="secondary" onClick={() => setDel(a)}>
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        title="Remove this assignment?"
        description={del ? `${del.reviewer_name} will immediately lose access to ${del.candidate_name}'s profile, CV and interviews. Notes they wrote are kept.` : ""}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!del) return;
          try {
            await staffApi.unassign(del.id);
            await reload();
          } catch (e) {
            toast("error", "Could not remove", e instanceof Error ? e.message : undefined);
          }
          setDel(null);
        }}
      />
    </div>
  );
}

function Status({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <div className="flex items-start gap-3 rounded-card border border-borderc bg-surface-card p-4">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-success-ink" /> : <XCircle className="mt-0.5 h-4 w-4 text-warning-ink" />}
      <div className="min-w-0">
        <p className="text-sm font-medium text-content-primary">{label}</p>
        {detail && <p className="mt-0.5 text-xs leading-5 text-content-muted">{detail}</p>}
      </div>
    </div>
  );
}

function SystemTab() {
  const { data, error, loading, reload } = useLoad(() => staffApi.system(), []);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-60" />;
  const asr = Object.entries(data.asr.providers);
  return (
    <div className="space-y-4">
      <p className="text-xs text-content-muted">Configuration status only. Keys and tokens are never sent to the browser.</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Status ok={data.ai_service.reachable} label="AI service" detail={data.ai_service.reachable ? "Reachable" : `Unreachable${data.ai_service.error ? `: ${data.ai_service.error}` : ""}. Interviews fall back to rule-based behaviour.`} />
        <Status ok={data.ai_service.token_configured} label="Service token" detail={data.ai_service.token_configured ? "Configured" : "AI_SERVICE_TOKEN is empty; the AI service will refuse requests."} />
        <Status
          ok={data.llm.configured}
          label="Language model (answer evaluation, interviewer)"
          detail={data.llm.configured ? `${data.llm.provider} · ${data.llm.model}` : `Not configured: set GROQ_API_KEY and GROQ_MODEL. Using the ${data.llm.fallback}.`}
        />
        <Status ok={data.tts.configured} label="Interviewer voice (server TTS)" detail={data.tts.configured ? "Configured" : `Not configured; using ${data.tts.fallback}.`} />
      </div>
      <Card>
        <CardHeader title="Speech recognition providers" description={`Live interviews prefer: ${data.asr.live_preference}`} />
        <ul className="divide-y divide-borderc">
          {asr.length === 0 && <li className="px-5 py-3 text-xs text-content-muted">The AI service did not report any provider.</li>}
          {asr.map(([k, v]) => (
            <li key={k} className="flex items-center justify-between px-5 py-2.5 text-sm">
              <span className="font-mono text-xs text-content-secondary">{k}</span>
              <Badge tone={v ? "success" : "neutral"}>{v ? "Available" : "Not available"}</Badge>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="p-5 text-sm text-content-secondary">
        <ServerCog className="mb-2 h-4 w-4 text-content-muted" />
        Uploads up to {data.storage.max_upload_mb} MB · consented answer audio kept {data.storage.live_recording_retention_days} days · {data.question_bank_size} questions in the bank.
      </Card>
    </div>
  );
}

function SettingsTab() {
  const { toast } = useToast();
  const { data, error, loading, reload, setData } = useLoad(() => adminApi.getSettings(), []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-60" />;
  const dirty = Object.keys(draft).length > 0;
  const save = async () => {
    setSaving(true);
    try {
      const parsed = Object.fromEntries(
        Object.entries(draft).map(([k, v]) => {
          try {
            return [k, JSON.parse(v)];
          } catch {
            return [k, v];
          }
        })
      );
      setData(await adminApi.updateSettings(parsed));
      setDraft({});
      toast("success", "Settings saved");
    } catch (e) {
      toast("error", "Could not save", e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardHeader title="Application settings" action={<Button size="sm" onClick={save} disabled={!dirty} loading={saving}>Save changes</Button>} />
      {data.length === 0 ? (
        <div className="p-5">
          <EmptyState icon={<ServerCog className="h-5 w-5" />} title="No settings" description="No application settings are defined." />
        </div>
      ) : (
        <ul className="divide-y divide-borderc">
          {data.map((s) => (
            <li key={s.key} className="grid grid-cols-1 gap-2 px-5 py-3 sm:grid-cols-2 sm:items-center">
              <div>
                <p className="font-mono text-xs text-content-primary">{s.key}</p>
                <p className="text-xs text-content-muted">{s.description}</p>
              </div>
              <Input
                aria-label={s.key}
                value={draft[s.key] ?? (typeof s.value === "string" ? s.value : JSON.stringify(s.value))}
                onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })}
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AuditTab() {
  const [userQ, setUserQ] = useState("");
  const [role, setRole] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState({ user_q: "", role: "", action: "", from: "", to: "" });
  const { data, error, loading, reload } = useLoad(
    () =>
      adminApi.auditLogs({
        user_q: applied.user_q || undefined,
        role: applied.role || undefined,
        action: applied.action || undefined,
        from: applied.from || undefined,
        to: applied.to || undefined,
      }),
    [applied]
  );

  const linkFor = (l: { resource_type?: string; resource_id?: string; detail?: string; user_id: number | null }) => {
    if (l.resource_type === "candidate" && l.resource_id) return `/admin/candidates/${l.resource_id}`;
    if (l.resource_type === "resume" && l.detail?.startsWith("candidate:")) return `/admin/candidates/${l.detail.slice("candidate:".length)}`;
    if (l.resource_type === "live_interview" && l.resource_id) return `/admin/interviews/video/${l.resource_id}`;
    if (l.resource_type === "interview") return "/admin/interviews";
    if (l.resource_type === "question") return "/admin/questions";
    return null;
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form
          className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied({ user_q: userQ.trim(), role, action: action.trim(), from, to });
          }}
        >
          <Input value={userQ} onChange={(e) => setUserQ(e.target.value)} placeholder="Search user name or email" className="lg:col-span-2" />
          <Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All roles</option>
            <option value="candidate">Candidate</option>
            <option value="reviewer">Reviewer</option>
            <option value="admin">Admin</option>
          </Select>
          <Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="Action, e.g. cv_viewed" />
          <Input aria-label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <div className="flex gap-2">
            <Input aria-label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </div>
        </form>
      </Card>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading || !data ? (
        <Skeleton className="h-72" />
      ) : data.length === 0 ? (
        <EmptyState icon={<ServerCog className="h-5 w-5" />} title="No entries" description="Nothing matches this filter." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[780px]">
            <thead className="border-b border-borderc bg-surface-inset">
              <tr>
                <Th>When</Th>
                <Th>User</Th>
                <Th>Role</Th>
                <Th>Action</Th>
                <Th>Resource</Th>
                <Th>Detail</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderc">
              {data.map((l) => {
                const href = linkFor(l);
                return (
                  <tr key={l.id}>
                    <Td className="whitespace-nowrap text-xs">{formatDateTime(l.at)}</Td>
                    <Td className="text-xs">
                      {l.user_name ? (
                        <>
                          <span className="font-medium text-content-primary">{l.user_name}</span>
                          <span className="block text-content-muted">{l.user_email}</span>
                        </>
                      ) : l.user_id ? (
                        `#${l.user_id}`
                      ) : (
                        "System"
                      )}
                    </Td>
                    <Td className="text-xs">{l.user_role ? <Badge>{l.user_role}</Badge> : "—"}</Td>
                    <Td className="font-mono text-xs">{l.action}</Td>
                    <Td className="font-mono text-xs">
                      {href ? (
                        <Link href={href} className="text-primary-ink underline underline-offset-2 hover:opacity-80">
                          {l.resource}
                        </Link>
                      ) : (
                        l.resource
                      )}
                    </Td>
                    <Td className="text-xs">{l.detail}</Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
