"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Binary, Boxes, Briefcase, Code2, FileSearch, Flame, Send, Timer, Users } from "lucide-react";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ hooks */

export function useInView<T extends Element>(opts: IntersectionObserverInit = { rootMargin: "0px 0px -15% 0px" }) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setInView(true);
        io.disconnect();
      }
    }, opts);
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [ref, inView] as const;
}

/* ------------------------------------------------------------ line art */

/** Hand-drawn underline that draws itself in when scrolled into view. */
export function Scribble({ className, variant = "underline" }: { className?: string; variant?: "underline" | "circle" }) {
  const [ref, inView] = useInView<SVGSVGElement>();
  return variant === "underline" ? (
    <svg ref={ref} viewBox="0 0 300 24" preserveAspectRatio="none" aria-hidden className={cn(inView && "is-drawn", className)}>
      <path
        className="pen-stroke"
        style={{ ["--len" as string]: 340 }}
        d="M4 16 C 60 6, 120 4, 180 9 S 270 18, 296 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  ) : (
    <svg ref={ref} viewBox="0 0 200 80" preserveAspectRatio="none" aria-hidden className={cn(inView && "is-drawn", className)}>
      <path
        className="pen-stroke"
        style={{ ["--len" as string]: 560 }}
        d="M150 10 C 90 0, 20 10, 10 40 C 2 68, 90 78, 150 70 C 200 62, 205 22, 140 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Handwritten margin note. */
export function HandNote({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  return (
    <span className={cn("ink-in inline-block font-hand text-xl leading-tight text-primary-ink", className)} style={{ animationDelay: `${delay}ms` }}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------ live composer */

const QUESTION = "What is a database index, and what does it cost you?";
const CONCEPTS: Array<{ label: string; ok: string; missing: string; keys: RegExp }> = [
  { label: "lookup speed", ok: "explains faster lookups", missing: "why is it faster?", keys: /\b(fast|faster|speed|lookup|search|scan|quick)/i },
  { label: "data structure", ok: "names the structure", missing: "B-tree? hash?", keys: /\b(b-?tree|btree|hash|tree|sorted)/i },
  { label: "write cost", ok: "mentions write cost", missing: "what about writes?", keys: /\b(insert|update|write|slower writes|delete)/i },
  { label: "storage", ok: "storage trade-off", missing: "storage overhead?", keys: /\b(storage|space|disk|memory|overhead|size)/i },
  { label: "choosing columns", ok: "column choice", missing: "which columns?", keys: /\b(column|where clause|selectiv|cardinality|query pattern|filter)/i },
];
const FILLERS = /\b(um+|uh+|like|basically|actually|you know)\b/gi;
const STARTER = "An index is like a B-tree that makes lookups faster, but every insert has to update it too.";

/**
 * Interactive demo: type an answer and handwritten margin notes grade it as you write.
 * Runs entirely in the browser with a small keyword rubric. Real interviews use the full evaluator.
 */
export function LiveComposer() {
  const [text, setText] = useState(STARTER);
  const [touched, setTouched] = useState(false);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const results = useMemo(() => CONCEPTS.map((c) => ({ ...c, hit: c.keys.test(text) })), [text]);
  const covered = results.filter((r) => r.hit).length;
  const fillers = (text.match(FILLERS) || []).length;

  return (
    <div className="relative rounded-[18px] border border-borderc-strong bg-surface-card shadow-pop">
      {/* tape */}
      <span aria-hidden className="absolute -top-3 left-10 h-6 w-24 -rotate-3 rounded-sm bg-primary-tint/80 ring-1 ring-inset ring-primary/20" />
      <span aria-hidden className="absolute -top-3 right-12 h-6 w-16 rotate-6 rounded-sm bg-warning-soft ring-1 ring-inset ring-warning-line" />

      <div className="grid sm:grid-cols-[minmax(0,1fr)_170px]">
        <div className="relative border-borderc p-5 sm:border-r">
          <p className="font-hand text-[1.35rem] leading-snug text-content-primary">Q. {QUESTION}</p>
          <label htmlFor="composer" className="sr-only">
            Your answer
          </label>
          <textarea
            id="composer"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setTouched(true);
            }}
            rows={6}
            spellCheck={false}
            placeholder="Type your answer here…"
            className="paper-lines mt-3 block w-full resize-none rounded-lg border border-borderc-control bg-surface-inset px-3 pt-[6px] text-[0.95rem] leading-8 text-content-primary placeholder:text-content-faint focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/25"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-content-muted">
            <span>
              {words} words · {fillers} filler word{fillers === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              onClick={() => {
                setText("");
                setTouched(true);
              }}
              className="rounded-md border border-borderc-control px-2 py-0.5 font-medium text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
            >
              Clear & try your own
            </button>
          </div>
        </div>

        {/* margin notes */}
        <div className="relative space-y-2.5 border-t border-borderc p-5 sm:border-t-0" aria-live="polite">
          <p className="text-[11px] font-medium text-content-muted">Margin notes</p>
          {results.map((r, i) => (
            <div key={r.label + r.hit} className="flex items-start gap-1.5">
              <span className={cn("ink-in font-hand text-xl leading-none", r.hit ? "text-success-ink" : "text-warning-ink")} style={{ animationDelay: `${i * 60}ms` }}>
                {r.hit ? "✓" : "?"}
              </span>
              <HandNote delay={i * 60} className={cn("text-lg", r.hit ? "text-content-secondary" : "text-warning-ink")}>
                {r.hit ? r.ok : r.missing}
              </HandNote>
            </div>
          ))}
          <div className="pt-2">
            <span key={covered} className="ink-in inline-flex items-baseline gap-1 font-hand text-3xl font-bold text-primary-ink">
              {covered}/5
              <span className="text-lg font-semibold text-content-muted">concepts</span>
            </span>
            <Scribble className="-mt-2 h-3 w-24 text-primary/60" />
          </div>
        </div>
      </div>
      <p className="border-t border-borderc px-5 py-2 text-[11px] text-content-muted">
        {touched ? "Graded in your browser with a 5-concept demo rubric." : "Edit the answer: the margin notes regrade as you type."} Real interviews use the full
        8-dimension evaluator.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------ flight path */

export function FlightPath({ steps }: { steps: Array<{ title: string; body: string; icon: React.ComponentType<{ className?: string }> }> }) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);
  const [plane, setPlane] = useState({ x: 0, y: 50, angle: 0, p: 0 });
  const [len, setLen] = useState(0);
  const [markerY, setMarkerY] = useState<number[]>([]);
  // viewBox 1000 x 200; waypoints match the 4 step columns (12.5%, 37.5%, 62.5%, 87.5%)
  const D = "M 20 150 C 90 150, 80 60, 125 60 S 300 150, 375 150 S 560 50, 625 50 S 800 150, 875 140 S 960 90, 985 70";

  useEffect(() => {
    const el = wrap.current;
    const path = pathRef.current;
    if (!el || !path) return;
    const len = path.getTotalLength();
    setLen(len);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const update = () => {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const raw = reduce ? 1 : (vh * 0.85 - r.top) / (r.height + vh * 0.35);
      const p = Math.max(0, Math.min(1, raw));
      const a = path.getPointAtLength(p * len);
      const b = path.getPointAtLength(Math.min(len, p * len + 2));
      setPlane({ x: a.x / 10, y: a.y / 2, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, p });
    };
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };
    // y of the path at each step column, so markers sit on the line
    const ys = steps.map((_, i) => {
      const targetX = (12.5 + i * 25) * 10;
      let lo = 0, hi = len;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        if (path.getPointAtLength(mid).x < targetX) lo = mid;
        else hi = mid;
      }
      return path.getPointAtLength(lo).y / 2;
    });
    setMarkerY(ys);
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [steps]);

  return (
    <div ref={wrap} className="relative">
      {/* path (desktop) */}
      <div className="relative hidden h-[200px] md:block" aria-hidden>
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          <path ref={pathRef} d={D} fill="none" stroke="rgb(var(--c-border-strong))" strokeWidth="2" strokeDasharray="2 9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <path
            d={D}
            fill="none"
            stroke="rgb(var(--c-primary))"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={len || 1}
            strokeDashoffset={(len || 1) * (1 - plane.p)}
          />
        </svg>
        {steps.map((s, i) => {
          const x = 12.5 + i * 25;
          const y = markerY[i] ?? 50;
          const reached = plane.p >= (i + 0.5) / steps.length - 0.06;
          return (
            <span
              key={s.title}
              className={cn(
                "absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 bg-surface-card transition-colors duration-300",
                reached ? "border-primary text-primary" : "border-borderc-control text-content-muted"
              )}
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <s.icon className="h-5 w-5" />
            </span>
          );
        })}
        <Send
          className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 text-primary drop-shadow-sm transition-transform duration-75"
          style={{ left: `${plane.x}%`, top: `${plane.y}%`, transform: `translate(-50%, -50%) rotate(${plane.angle + 45}deg)` }}
        />
      </div>
      <ol className="grid gap-8 md:mt-2 md:grid-cols-4 md:gap-6">
        {steps.map((s, i) => (
          <li key={s.title} className="relative pl-14 md:pl-0">
            <span className="absolute left-0 top-0 flex h-10 w-10 items-center justify-center rounded-full border-2 border-primary/60 bg-surface-card text-primary md:hidden">
              <s.icon className="h-5 w-5" />
            </span>
            <p className="font-hand text-2xl leading-none text-primary-ink">step {i + 1}</p>
            <h3 className="mt-1.5 text-base font-semibold text-content-primary">{s.title}</h3>
            <p className="mt-1 text-sm leading-6 text-content-secondary">{s.body}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------ flip cards */

const MODES = [
  { label: "Technical", icon: Code2, q: "How does the event loop decide what runs after a promise resolves?", eval: ["Correctness", "Depth", "Completeness"] },
  { label: "Project deep dive", icon: Boxes, q: "You cut API latency by 40%. How did you find the bottleneck?", eval: ["Ownership", "Trade-offs", "Outcomes"] },
  { label: "DSA", icon: Binary, q: "Longest substring without repeats. Walk me through complexity.", eval: ["Approach", "Edge cases", "Big-O"] },
  { label: "System design", icon: Briefcase, q: "Design a transcription pipeline that survives a 10× spike.", eval: ["Scale", "Failure modes", "Trade-offs"] },
  { label: "Behavioral", icon: Users, q: "Tell me about a time you disagreed with a technical decision.", eval: ["Situation", "Action", "Result"] },
  { label: "Resume-based", icon: FileSearch, q: "You built a Whisper pipeline. How did you measure accuracy?", eval: ["Grounded claims", "Evidence", "Depth"] },
  { label: "Stress", icon: Flame, q: "That design won't work at our scale. What changes, right now?", eval: ["Composure", "Adaptability", "Reasoning"] },
  { label: "Rapid fire", icon: Timer, q: "One sentence: process vs. thread?", eval: ["Precision", "Concision", "Speed"] },
];

export function FlipCards() {
  const [flipped, setFlipped] = useState<number | null>(null);
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {MODES.map((m, i) => {
        const on = flipped === i;
        return (
          <button
            key={m.label}
            type="button"
            aria-pressed={on}
            aria-label={`${m.label} interview. ${on ? "Showing sample question" : "Show sample question"}`}
            onClick={() => setFlipped(on ? null : i)}
            className={cn("flip group h-48 text-left focus-visible:outline-none sm:h-52", on && "is-flipped")}
            style={{ rotate: `${[-1.2, 0.8, -0.6, 1.1, 0.7, -1, 1.2, -0.7][i]}deg` }}
          >
            <span className="flip-inner relative block h-full w-full">
              <span className="flip-face absolute inset-0 flex flex-col justify-between rounded-[14px] border-2 border-borderc-control bg-surface-card p-4 shadow-card group-focus-visible:ring-2 group-focus-visible:ring-primary/60">
                <m.icon className="h-7 w-7 text-primary" strokeWidth={1.6} />
                <span>
                  <span className="block font-hand text-[1.7rem] leading-none text-content-primary">{m.label}</span>
                  <span className="mt-1.5 block text-xs text-content-muted">Hover or tap to flip</span>
                </span>
              </span>
              <span className="flip-face flip-back absolute inset-0 flex flex-col justify-between rounded-[14px] border-2 border-primary/60 bg-primary-soft p-4 shadow-card">
                <span className="text-[0.8125rem] font-medium leading-5 text-content-primary">“{m.q}”</span>
                <span className="flex flex-wrap gap-1">
                  {m.eval.map((e) => (
                    <span key={e} className="rounded border border-primary/40 bg-surface-card px-1.5 py-0.5 text-[10px] font-medium text-primary-ink">
                      {e}
                    </span>
                  ))}
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------ integrations */

const STACK = ["Groq LLM", "faster-whisper", "Vosk", "WebRTC VAD", "JiWER", "PostgreSQL", "Drizzle ORM", "Next.js"];

export function Integrations() {
  const [hover, setHover] = useState<number | null>(null);
  return (
    <ul className="flex flex-wrap items-center justify-center gap-x-3 gap-y-4">
      {STACK.map((s, i) => (
        <li key={s} className="relative" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
          <span className="relative z-10 inline-block rounded-lg border border-dashed border-borderc-control bg-surface-card px-4 py-2 font-hand text-2xl text-content-secondary transition-colors hover:text-content-primary">
            {s}
          </span>
          {hover === i && <Scribble variant="circle" className="pointer-events-none absolute -inset-x-3 -inset-y-2 z-20 h-[calc(100%+16px)] w-[calc(100%+24px)] text-primary" />}
        </li>
      ))}
    </ul>
  );
}
