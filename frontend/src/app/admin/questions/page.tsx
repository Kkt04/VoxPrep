"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Archive, ArchiveRestore, BookOpen, Lock, Pencil, Plus, Trash2, X } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { categoryLabel, difficultyLabel, QuestionFilters, useDebounced, type FilterState } from "@/components/questions/QuestionFilters";
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui/Primitives";
import { ApiError } from "@/lib/api/client";
import { QB_CATEGORIES, QB_DIFFICULTIES, questionsApi, type QuestionInput, type QuestionItem } from "@/lib/api/questions";
import { cn, formatDate } from "@/lib/utils";

const PAGE_SIZE = 20;
const EMPTY: QuestionInput = { topic: "", difficulty: "intermediate", category: "technical", question_text: "", expected_points: [], expected_answer: "", tags: [] };

function errorText(err: unknown) {
  if (err instanceof ApiError) {
    try {
      const d = JSON.parse(err.detail);
      if (Array.isArray(d)) return d.map((x: { loc?: string[]; msg?: string }) => `${x.loc?.join(".") ?? ""}: ${x.msg}`).join("; ");
    } catch {
      /* plain */
    }
    return err.detail;
  }
  return err instanceof Error ? err.message : "Something went wrong";
}

/** Editable list of short strings (expected concepts, tags). */
function ListEditor({ label, value, onChange, placeholder, hint }: { label: string; value: string[]; onChange: (v: string[]) => void; placeholder: string; hint?: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div>
      <label className="text-xs font-medium text-content-secondary">{label}</label>
      {hint && <p className="text-[11px] text-content-muted">{hint}</p>}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-md border border-borderc bg-surface-inset py-0.5 pl-2 pr-1 text-xs text-content-secondary">
            {v}
            <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} aria-label={`Remove ${v}`} className="rounded border border-transparent p-0.5 hover:border-borderc-control hover:bg-surface-elevated">
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          className="h-9 text-sm"
        />
        <Button variant="secondary" size="sm" onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </div>
    </div>
  );
}

function QuestionForm({ initial, onCancel, onSave }: { initial: QuestionInput; onCancel: () => void; onSave: (q: QuestionInput) => Promise<void> }) {
  const [f, setF] = useState<QuestionInput>(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof QuestionInput>(k: K, v: QuestionInput[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form
      className="space-y-4 p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setErr(null);
        try {
          await onSave(f);
        } catch (e2) {
          setErr(errorText(e2));
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="text-xs font-medium text-content-secondary" htmlFor="qf-topic">
            Topic
          </label>
          <Input id="qf-topic" value={f.topic} onChange={(e) => set("topic", e.target.value)} required minLength={2} maxLength={120} className="mt-1" />
        </div>
        <div>
          <label className="text-xs font-medium text-content-secondary" htmlFor="qf-diff">
            Difficulty
          </label>
          <Select id="qf-diff" value={f.difficulty} onChange={(e) => set("difficulty", e.target.value)} className="mt-1">
            {QB_DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {difficultyLabel(d)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className="text-xs font-medium text-content-secondary" htmlFor="qf-cat">
            Category
          </label>
          <Select id="qf-cat" value={f.category} onChange={(e) => set("category", e.target.value)} className="mt-1">
            {QB_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <label className="text-xs font-medium text-content-secondary" htmlFor="qf-text">
          Question
        </label>
        <Textarea id="qf-text" value={f.question_text} onChange={(e) => set("question_text", e.target.value)} rows={3} required minLength={10} maxLength={2000} className="mt-1" />
      </div>
      <ListEditor
        label="Expected concepts"
        hint="What a good answer should cover. Answers are scored on these ideas, in any wording. Hidden from candidates until they answer."
        value={f.expected_points}
        onChange={(v) => set("expected_points", v)}
        placeholder="e.g. partition key"
      />
      <div>
        <label className="text-xs font-medium text-content-secondary" htmlFor="qf-ans">
          Model answer
        </label>
        <p className="text-[11px] text-content-muted">Used as grading context and shown to the candidate after they answer.</p>
        <Textarea id="qf-ans" value={f.expected_answer} onChange={(e) => set("expected_answer", e.target.value)} rows={4} maxLength={6000} className="mt-1" />
      </div>
      <ListEditor label="Tags" value={f.tags} onChange={(v) => set("tags", v)} placeholder="e.g. streaming" />
      {err && (
        <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-ink">
          {err}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-borderc pt-4">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" loading={saving}>
          Save question
        </Button>
      </div>
    </form>
  );
}

function AdminQuestionsContent() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [filters, setFilters] = useState<FilterState>({ q: "", topic: "", difficulty: "", category: "" });
  const [status, setStatus] = useState<"active" | "archived" | "all">("active");
  const [page, setPage] = useState(1);
  const search = useDebounced(filters.q);
  const [items, setItems] = useState<QuestionItem[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<QuestionItem | "new" | null>(null);
  const [deleting, setDeleting] = useState<QuestionItem | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await questionsApi.list({ q: search, topic: filters.topic, difficulty: filters.difficulty, category: filters.category, status, page, page_size: PAGE_SIZE });
      setItems(res.items);
      setTopics(res.topics);
      setTotal(res.total);
      setCanManage(res.can_manage);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [search, filters.topic, filters.difficulty, filters.category, status, page]);
  useEffect(() => {
    load();
  }, [load]);

  const save = async (q: QuestionInput) => {
    if (editing === "new") {
      await questionsApi.create(q);
      toast("success", "Question added");
    } else if (editing) {
      await questionsApi.update(editing.id, q);
      toast("success", "Question updated");
    }
    setEditing(null);
    load();
  };

  const toggleArchive = async (q: QuestionItem) => {
    try {
      if (q.archived) await questionsApi.restore(q.id);
      else await questionsApi.archive(q.id);
      toast("success", q.archived ? "Question restored" : "Question archived — hidden from candidates");
      load();
    } catch (err) {
      toast("error", errorText(err));
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await questionsApi.remove(deleting.id);
      toast("success", "Question deleted");
      setDeleting(null);
      load();
    } catch (err) {
      toast("error", errorText(err));
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-content-primary">Question Bank</h1>
          <p className="mt-0.5 max-w-2xl text-xs text-content-muted">
            Questions candidates practise. Expected concepts and the model answer drive scoring and stay hidden from candidates until they answer.
          </p>
        </div>
        {canManage ? (
          <Button onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" />
            Add question
          </Button>
        ) : (
          user && (
            <Badge tone="neutral">
              <Lock className="h-3 w-3" />
              Read-only for reviewers
            </Badge>
          )
        )}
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
                  value={status}
                  onChange={(e) => {
                    setPage(1);
                    setStatus(e.target.value as typeof status);
                  }}
                  aria-label="Status"
                  className="h-8 w-32 text-xs"
                >
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                  <option value="all">All</option>
                </Select>
              }
            />
          }
        />
        {loading ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : error ? (
          <div className="p-5">
            <ErrorState message={error} onRetry={load} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title={status === "archived" ? "No archived questions" : "No questions match"}
              description={canManage ? "Change the filters, or add a question to the bank." : "Change the filters to see more questions."}
              action={
                canManage && status !== "archived" ? (
                  <Button size="sm" onClick={() => setEditing("new")}>
                    <Plus className="h-3.5 w-3.5" />
                    Add question
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-borderc text-xs text-content-muted">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Question</th>
                  <th className="px-3 py-2.5 font-medium">Level</th>
                  <th className="px-3 py-2.5 text-right font-medium">Concepts</th>
                  <th className="px-3 py-2.5 text-right font-medium">Attempts</th>
                  <th className="px-3 py-2.5 text-right font-medium">Candidates</th>
                  <th className="px-3 py-2.5 text-right font-medium">Avg score</th>
                  <th className="px-3 py-2.5 font-medium">Updated</th>
                  {canManage && <th className="px-5 py-2.5 text-right font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {items.map((q) => (
                  <tr key={q.id} className={cn("align-top transition-colors hover:bg-surface-elevated/60", q.archived && "opacity-70")}>
                    <td className="max-w-md px-5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="accent">{q.topic}</Badge>
                        <Badge tone="neutral">{categoryLabel(q.category)}</Badge>
                        {q.archived && <Badge tone="warning">Archived</Badge>}
                        {q.source === "custom" && <Badge tone="neutral">Custom</Badge>}
                      </div>
                      <p className="mt-1.5 leading-snug text-content-primary">{q.question_text}</p>
                      {q.expected_points.length > 0 && <p className="mt-1 line-clamp-1 text-xs text-content-muted">{q.expected_points.join(" · ")}</p>}
                    </td>
                    <td className="px-3 py-3 text-xs text-content-secondary">{difficultyLabel(q.difficulty)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-content-secondary">{q.concept_count}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-content-secondary">{q.usage?.attempts ?? 0}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-content-secondary">{q.usage?.candidates ?? 0}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-content-secondary">{q.usage?.avg_score ?? "—"}</td>
                    <td className="px-3 py-3 text-xs text-content-muted">{formatDate(q.updated_at ?? q.created_at)}</td>
                    {canManage && (
                      <td className="px-5 py-3">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setEditing(q)} aria-label={`Edit question ${q.id}`}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => toggleArchive(q)} aria-label={q.archived ? "Restore" : "Archive"} title={q.archived ? "Restore" : "Archive"}>
                            {q.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setDeleting(q)} aria-label={`Delete question ${q.id}`} title="Delete">
                            <Trash2 className="h-3.5 w-3.5 text-danger-ink" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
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

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Add question" : "Edit question"} maxWidth="max-w-2xl">
        {editing !== null && (
          <QuestionForm
            key={editing === "new" ? "new" : editing.id}
            initial={
              editing === "new"
                ? EMPTY
                : {
                    topic: editing.topic,
                    difficulty: editing.difficulty,
                    category: editing.category,
                    question_text: editing.question_text,
                    expected_points: editing.expected_points,
                    expected_answer: editing.expected_answer,
                    tags: editing.tags,
                  }
            }
            onCancel={() => setEditing(null)}
            onSave={save}
          />
        )}
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        loading={busy}
        title="Delete question?"
        description={
          deleting?.usage?.attempts
            ? `This question has ${deleting.usage.attempts} practice attempt(s), so it can't be deleted without losing candidate history. Archive it instead.`
            : "This permanently removes the question. It has no practice attempts."
        }
      />
    </div>
  );
}

export default function AdminQuestionsPage() {
  return (
    <AppShell>
      <AdminQuestionsContent />
    </AppShell>
  );
}
