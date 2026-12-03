"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpen, Mic, Plus, Search } from "lucide-react";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { AppShell } from "@/components/layout/AppShell";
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
import { workspaceApi } from "@/lib/api/modules";
import type { QuestionBankItem } from "@/lib/api/types";

function QuestionBankContent() {
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [topic, setTopic] = useState(searchParams.get("topic") || "");
  const [difficulty, setDifficulty] = useState("");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newTopic, setNewTopic] = useState("");
  const [newDiff, setNewDiff] = useState("intermediate");
  const [newCat, setNewCat] = useState("technical");
  const [newText, setNewText] = useState("");
  const [newPoints, setNewPoints] = useState("");
  const [saving, setSaving] = useState(false);

  const [practiceTopic, setPracticeTopic] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await workspaceApi.listQuestionBank({ topic, difficulty, category, q, page, page_size: 12 });
      setItems(res.items);
      setTopics(res.topics);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load question bank");
    } finally {
      setLoading(false);
    }
  }, [topic, difficulty, category, q, page]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await workspaceApi.addQuestion({
        topic: newTopic.trim(),
        difficulty: newDiff,
        category: newCat,
        question_text: newText.trim(),
        expected_points: newPoints.split(",").map((p) => p.trim()).filter(Boolean),
        tags: [newTopic.trim()],
      });
      toast("success", "Question added to bank");
      setAddOpen(false);
      setNewTopic("");
      setNewText("");
      setNewPoints("");
      load();
    } catch (err) {
      toast("error", "Failed to add question", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 12));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-content-primary">Question Bank</h1>
          <p className="mt-0.5 text-xs text-content-muted">
            Curated technical, system design, and behavioral prompts with expected evaluation points.
          </p>
        </div>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" />
          Add Question
        </Button>
      </div>

      <Card>
        <CardHeader
          title={`Questions (${total})`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-content-muted" />
                <Input
                  value={q}
                  onChange={(e) => {
                    setPage(1);
                    setQ(e.target.value);
                  }}
                  placeholder="Search questions..."
                  className="h-8 w-44 pl-8 text-xs"
                />
              </div>
              <Select
                value={topic}
                onChange={(e) => {
                  setPage(1);
                  setTopic(e.target.value);
                }}
                className="h-8 w-36 text-xs"
              >
                <option value="">All topics</option>
                {topics.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
              <Select
                value={difficulty}
                onChange={(e) => {
                  setPage(1);
                  setDifficulty(e.target.value);
                }}
                className="h-8 w-32 text-xs"
              >
                <option value="">All levels</option>
                <option value="easy">Easy</option>
                <option value="intermediate">Intermediate</option>
                <option value="hard">Hard</option>
              </Select>
              <Select
                value={category}
                onChange={(e) => {
                  setPage(1);
                  setCategory(e.target.value);
                }}
                className="h-8 w-36 text-xs"
              >
                <option value="">All categories</option>
                <option value="technical">Technical</option>
                <option value="system_design">System Design</option>
                <option value="behavioral">Behavioral</option>
                <option value="communication">Communication</option>
              </Select>
            </div>
          }
        />

        {loading ? (
          <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
          </div>
        ) : error ? (
          <div className="p-5">
            <ErrorState message={error} onRetry={load} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title="No questions match those filters"
              description="Clear your search filters or add a custom question to the bank."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between rounded-xl border border-borderc bg-surface-inset p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge tone="accent">{item.topic}</Badge>
                      <Badge tone="neutral">{item.difficulty}</Badge>
                      <Badge tone="neutral">{item.category.replace("_", " ")}</Badge>
                    </div>
                    <span className="text-[11px] text-content-muted">{item.source}</span>
                  </div>
                  <p className="mt-3 text-sm font-medium leading-snug text-content-primary">{item.question_text}</p>
                  {item.expected_points.length > 0 && (
                    <div className="mt-3">
                      <p className="text-[11px] font-medium text-content-muted">Key concepts:</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {item.expected_points.map((pt) => (
                          <span
                            key={pt}
                            className="rounded border border-borderc bg-surface-card px-1.5 py-0.5 text-[11px] text-content-secondary"
                          >
                            {pt}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <div className="mt-4 flex justify-end border-t border-borderc pt-3">
                  <Button variant="secondary" size="sm" onClick={() => setPracticeTopic(item.topic)}>
                    <Mic className="h-3.5 w-3.5" />
                    Practice Topic
                  </Button>
                </div>
              </div>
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

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add Custom Question">
        <form onSubmit={handleAdd} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Topic *</label>
              <Input value={newTopic} onChange={(e) => setNewTopic(e.target.value)} placeholder="e.g. FastAPI" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Difficulty</label>
              <Select value={newDiff} onChange={(e) => setNewDiff(e.target.value)}>
                <option value="easy">Easy</option>
                <option value="intermediate">Intermediate</option>
                <option value="hard">Hard</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-content-secondary">Category</label>
              <Select value={newCat} onChange={(e) => setNewCat(e.target.value)}>
                <option value="technical">Technical</option>
                <option value="system_design">System Design</option>
                <option value="behavioral">Behavioral</option>
                <option value="communication">Communication</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">Question *</label>
            <Textarea
              rows={3}
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Write a clear technical or behavioral interview prompt..."
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-content-secondary">
              Expected Concepts (comma-separated)
            </label>
            <Input
              value={newPoints}
              onChange={(e) => setNewPoints(e.target.value)}
              placeholder="e.g. connection pooling, async workers, backpressure"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Question
            </Button>
          </div>
        </form>
      </Modal>

      <StartInterviewModal
        open={Boolean(practiceTopic)}
        onClose={() => setPracticeTopic(null)}
        initialTopic={practiceTopic || ""}
      />
    </div>
  );
}

export default function QuestionBankPage() {
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <QuestionBankContent />
      </Suspense>
    </AppShell>
  );
}
