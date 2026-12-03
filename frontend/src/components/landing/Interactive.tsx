"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Fades/slides children in once they scroll into view. No-op for reduced-motion users. */
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={cn("transition-all duration-700 ease-out", shown ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0", className)}
    >
      {children}
    </div>
  );
}

const FAQ = [
  {
    q: "How is my answer scored?",
    a: "Each answer is graded on eight rubric dimensions such as correctness, completeness and explanation quality. Every piece of feedback quotes your own transcript, and a concept is only marked missing after the system checks it really isn't in your answer.",
  },
  {
    q: "Why are content and delivery scored separately?",
    a: "A strong answer can be delivered poorly, and a fluent answer can be wrong. VoxPrep keeps answer content apart from delivery (pace, pauses, filler words, audio quality) so you know which one to work on.",
  },
  {
    q: "Do I need an AI API key?",
    a: "No. Without a Groq key the app uses a transparent deterministic rubric and labels it clearly. Add GROQ_API_KEY and GROQ_MODEL to enable LLM evaluation.",
  },
  {
    q: "Which speech recognition engines are supported?",
    a: "faster-whisper and Vosk, two genuinely different engines. You can benchmark them side by side on your own datasets, with WER/CER computed only against human-verified reference transcripts.",
  },
  {
    q: "Where is my data stored?",
    a: "In your own PostgreSQL database. Recordings and resumes stay in your storage directory and are only served to you (and to reviewers you authorize).",
  },
];

export function Faq() {
  return (
    <div className="divide-y divide-borderc rounded-card border border-borderc bg-surface-card">
      {FAQ.map((item) => (
        <details key={item.q} className="group px-5 py-1 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-sm font-semibold text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            {item.q}
            <ChevronDown className="h-4 w-4 shrink-0 text-content-muted transition-transform group-open:rotate-180" />
          </summary>
          <p className="pb-5 pr-8 text-sm leading-6 text-content-secondary">{item.a}</p>
        </details>
      ))}
    </div>
  );
}
