"use client";

import React from "react";
import { Search } from "lucide-react";
import { Input, Select } from "@/components/ui/Primitives";
import { QB_CATEGORIES, QB_DIFFICULTIES } from "@/lib/api/questions";

export const categoryLabel = (c: string) => c.replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase());
export const difficultyLabel = (d: string) => d.replace(/^\w/, (m) => m.toUpperCase());

/** How the score was produced, said plainly. */
export function evaluationModeLabel(mode: string): { label: string; detail: string } {
  if (mode === "groq") return { label: "AI model", detail: "Scored by the configured language model against the expected concepts and model answer." };
  if (mode === "heuristic_fallback" || mode === "deterministic" || mode.startsWith("deterministic"))
    return { label: "Rule-based scoring", detail: "No language model is configured, so this was scored by matching your answer against the expected concepts. It does not judge nuance." };
  return { label: mode.replace(/_/g, " "), detail: "" };
}

export interface FilterState {
  q: string;
  topic: string;
  difficulty: string;
  category: string;
}

export function QuestionFilters({
  value,
  onChange,
  topics,
  extra,
}: {
  value: FilterState;
  onChange: (v: FilterState) => void;
  topics: string[];
  extra?: React.ReactNode;
}) {
  const set = (k: keyof FilterState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-content-muted" aria-hidden />
        <Input value={value.q} onChange={set("q")} placeholder="Search questions…" aria-label="Search questions" className="h-8 w-48 pl-8 text-xs" />
      </div>
      <Select value={value.topic} onChange={set("topic")} aria-label="Topic" className="h-8 w-36 text-xs">
        <option value="">All topics</option>
        {topics.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </Select>
      <Select value={value.difficulty} onChange={set("difficulty")} aria-label="Difficulty" className="h-8 w-32 text-xs">
        <option value="">All levels</option>
        {QB_DIFFICULTIES.map((d) => (
          <option key={d} value={d}>
            {difficultyLabel(d)}
          </option>
        ))}
      </Select>
      <Select value={value.category} onChange={set("category")} aria-label="Category" className="h-8 w-40 text-xs">
        <option value="">All categories</option>
        {QB_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {categoryLabel(c)}
          </option>
        ))}
      </Select>
      {extra}
    </div>
  );
}

/** Debounce a value (search inputs). */
export function useDebounced<T>(v: T, ms = 300): T {
  const [d, setD] = React.useState(v);
  React.useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}
