"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, CircleDashed, Mic, Pause, Play, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

/** Illustrative sample shown on the landing page. Not user data, and labelled as such in the UI. */
const QUESTION = "What is a database index, and what does it cost you?";
const ANSWER =
  "So an index is basically a B-tree that lets the database find rows without scanning the whole table. Um, it makes reads much faster, but every insert and update also has to update the index.";
const FILLERS = new Set(["so", "basically", "um,", "um"]);
const RUBRIC: Array<[string, number]> = [
  ["Technical correctness", 8],
  ["Completeness", 6],
  ["Explanation quality", 7],
  ["Communication clarity", 7],
];

type Phase = "asking" | "answering" | "evaluating" | "done";

export function LiveInterviewDemo() {
  const words = useMemo(() => ANSWER.split(" "), []);
  const [shown, setShown] = useState(0);
  const [phase, setPhase] = useState<Phase>("asking");
  const [playing, setPlaying] = useState(true);
  const [tab, setTab] = useState<"content" | "delivery">("content");
  const [cycle, setCycle] = useState(0);
  const reduced = useRef(false);

  useEffect(() => {
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced.current) {
      setShown(words.length);
      setPhase("done");
      setPlaying(false);
    }
  }, [words.length]);

  useEffect(() => {
    if (!playing) return;
    let t: number;
    if (phase === "asking") t = window.setTimeout(() => setPhase("answering"), 1100);
    else if (phase === "answering") {
      if (shown < words.length) t = window.setTimeout(() => setShown((n) => n + 1), 115);
      else t = window.setTimeout(() => setPhase("evaluating"), 500);
    } else if (phase === "evaluating") t = window.setTimeout(() => setPhase("done"), 1300);
    else {
      t = window.setTimeout(() => setTab((x) => (x === "content" ? "delivery" : "content")), 3200);
      const restart = window.setTimeout(restartDemo, 9000);
      return () => {
        window.clearTimeout(t);
        window.clearTimeout(restart);
      };
    }
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, shown, playing, words.length, cycle]);

  function restartDemo() {
    setShown(0);
    setTab("content");
    setPhase("asking");
    setCycle((c) => c + 1);
  }

  const fillerCount = words.slice(0, shown).filter((w) => FILLERS.has(w.toLowerCase())).length;
  const evaluated = phase === "evaluating" || phase === "done";
  const listening = phase === "answering" && playing;

  return (
    <div className="relative w-full rounded-card border border-borderc bg-surface-card shadow-pop">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-borderc px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {listening && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger/60" />}
            <span className={cn("relative inline-flex h-2.5 w-2.5 rounded-full", listening ? "bg-danger" : "bg-content-faint")} />
          </span>
          <p className="truncate text-xs font-medium text-content-secondary">
            Sample session · Backend Developer · Technical
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause demo" : "Play demo"}
            className="rounded-md p-1.5 border border-borderc-control text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setPlaying(true);
              restartDemo();
            }}
            aria-label="Replay demo"
            className="rounded-md p-1.5 border border-borderc-control text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        {/* Question */}
        <div className="flex gap-3">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary-ink">AI</span>
          <p className="text-sm font-medium leading-6 text-content-primary">{QUESTION}</p>
        </div>

        {/* Answer: live waveform + transcript */}
        <div className="rounded-xl border border-borderc bg-surface-inset p-3.5">
          <div className="flex items-center gap-2 text-[11px] font-medium text-content-muted">
            <Mic className="h-3.5 w-3.5 text-primary" />
            {phase === "asking" ? "Waiting for your answer…" : listening ? "Listening · transcribing" : "Answer captured"}
          </div>
          <div className="mt-2.5 flex h-9 items-center gap-[3px]" aria-hidden>
            {Array.from({ length: 44 }).map((_, i) => (
              <span
                key={i}
                className={cn("w-full rounded-full bg-primary/70 transition-[height] duration-150", !listening && "bg-content-faint/50")}
                style={{
                  height: listening ? `${18 + Math.abs(Math.sin((i + shown) * 0.9)) * 70 + ((i * 7 + shown * 13) % 11)}%` : `${12 + (Math.sin(i * 0.7) + 1) * 8}%`,
                }}
              />
            ))}
          </div>
          <p className="mt-2.5 min-h-[4.5rem] text-[0.8125rem] leading-6 text-content-secondary" aria-live="off">
            {words.slice(0, shown).map((w, i) => (
              <span key={i} className={cn(FILLERS.has(w.toLowerCase()) && "rounded bg-warning-soft px-0.5 text-warning-ink")}>
                {w}{" "}
              </span>
            ))}
            {phase === "answering" && <span className="inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-primary" />}
          </p>
        </div>

        {/* Evaluation */}
        <div className={cn("transition-all duration-500", evaluated ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0")}>
          <div className="flex items-center justify-between gap-2">
            <div role="tablist" aria-label="Evaluation view" className="inline-flex gap-1 rounded-control border border-borderc bg-surface-elevated p-0.5">
              {(["content", "delivery"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => {
                    setTab(t);
                    setPlaying(false);
                  }}
                  className={cn(
                    "rounded-[8px] px-2.5 py-1 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
                    tab === t ? "bg-surface-card text-content-primary shadow-card ring-1 ring-borderc-strong" : "text-content-secondary hover:text-content-primary"
                  )}
                >
                  {t === "content" ? "Answer content" : "Speech delivery"}
                </button>
              ))}
            </div>
            <span className="text-xs text-content-muted">
              {phase === "evaluating" ? "Evaluating…" : (
                <>
                  Content <span className="font-semibold text-content-primary">72</span> · Delivery{" "}
                  <span className="font-semibold text-content-primary">68</span>
                </>
              )}
            </span>
          </div>

          {tab === "content" ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                {RUBRIC.map(([label, v]) => (
                  <div key={label}>
                    <div className="flex justify-between text-[11px] text-content-muted">
                      <span>{label}</span>
                      <span className="tabular-nums text-content-secondary">{v}/10</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-primary-soft">
                      <div className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out" style={{ width: evaluated ? `${v * 10}%` : "0%" }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-2 text-xs">
                <p className="flex items-start gap-1.5 text-content-secondary">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                  <span>
                    <span className="font-medium text-content-primary">Covered:</span> faster lookups, write cost
                  </span>
                </p>
                <p className="flex items-start gap-1.5 text-content-secondary">
                  <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                  <span>
                    <span className="font-medium text-content-primary">Missing:</span> storage overhead, choosing columns
                  </span>
                </p>
                <p className="border-l-2 border-primary/50 pl-2 italic text-content-muted">“every insert and update also has to update the index”</p>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[
                ["Pace", "148", "WPM"],
                ["Fillers", String(fillerCount || 3), "detected"],
                ["Longest pause", "1.1", "seconds"],
              ].map(([label, value, unit]) => (
                <div key={label} className="rounded-lg border border-borderc bg-surface-inset px-3 py-2.5">
                  <p className="text-[11px] text-content-muted">{label}</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-content-primary">{value}</p>
                  <p className="text-[10px] text-content-muted">{unit}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="border-t border-borderc px-4 py-2 text-[10px] text-content-muted">Illustrative sample. Your scores come only from your own recorded answers.</p>
    </div>
  );
}
