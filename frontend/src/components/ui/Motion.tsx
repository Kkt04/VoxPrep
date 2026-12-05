"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** True when the user asked the OS to reduce motion. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Fires once when the element first scrolls into view (so animations play where the user is looking). */
export function useInView<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** Counts from the previous value to `value` with an ease-out curve. Screen readers get the final value. */
export function AnimatedNumber({
  value,
  decimals = 0,
  duration = 900,
  prefix = "",
  suffix = "",
  className,
}: {
  value: number | null | undefined;
  decimals?: number;
  duration?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [ref, inView] = useInView<HTMLSpanElement>();
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (value === null || value === undefined || !inView) return;
    if (reduced) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(a + (value - a) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, reduced, inView]);
  if (value === null || value === undefined) return <span className={className}>—</span>;
  return (
    <span ref={ref} className={cn("tabular-nums", className)}>
      <span aria-hidden>
        {prefix}
        {shown.toFixed(decimals)}
        {suffix}
      </span>
      <span className="sr-only">
        {prefix}
        {value.toFixed(decimals)}
        {suffix}
      </span>
    </span>
  );
}

/** Circular progress with a Deep Plum→Rose Plum gradient stroke that sweeps in on first view. */
export function ProgressRing({
  value,
  size = 88,
  stroke = 8,
  label,
  children,
  className,
}: {
  value: number | null | undefined;
  size?: number;
  stroke?: number;
  label: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const id = useId().replace(/:/g, "");
  const [ref, inView] = useInView<HTMLDivElement>();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value ?? 0));
  return (
    <div
      ref={ref}
      className={cn("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={value === null || value === undefined ? `${label}: not available` : `${label}: ${Math.round(pct)} out of 100`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="rgb(var(--c-primary))" />
            <stop offset="100%" stopColor="rgb(var(--c-accent))" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--c-elevated))" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#g${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={inView ? c * (1 - pct / 100) : c}
          style={{ transition: "stroke-dashoffset 1.1s cubic-bezier(0.2, 0.7, 0.2, 1)" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

/** Horizontal meter that animates its width on first view. */
export function Meter({
  value,
  max = 100,
  tone = "brand",
  className,
  label,
}: {
  value: number | null | undefined;
  max?: number;
  tone?: "brand" | "primary" | "accent" | "success" | "warning";
  className?: string;
  label: string;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const pct = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div
      ref={ref}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-surface-elevated", className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value ?? undefined}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-1000 ease-out",
          tone === "brand" && "bg-brand",
          tone === "primary" && "bg-primary",
          tone === "accent" && "bg-accent",
          tone === "success" && "bg-success",
          tone === "warning" && "bg-warning"
        )}
        style={{ width: inView ? `${pct}%` : "0%" }}
      />
    </div>
  );
}

/** Small "i" tooltip, reachable by keyboard and touch (click toggles). */
export function InfoTip({ children, label = "More information", className }: { children: React.ReactNode; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className={cn("relative inline-flex", className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-borderc-strong text-content-muted transition-colors hover:border-primary/60 hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <Info className="h-3 w-3" />
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="animate-pop-in absolute bottom-full left-1/2 z-40 mb-2 w-60 -translate-x-1/2 rounded-xl border border-borderc bg-surface-card px-3 py-2 text-[11px] font-normal leading-4 text-content-secondary shadow-pop"
        >
          {children}
        </span>
      )}
    </span>
  );
}

/** Disclosure section with an animated chevron. */
export function Collapsible({
  title,
  aside,
  defaultOpen = false,
  children,
  className,
}: {
  title: React.ReactNode;
  aside?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={cn("rounded-card border border-borderc bg-surface-card", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 rounded-card px-4 py-3 text-left transition-colors hover:bg-surface-elevated/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <span className="min-w-0 flex-1 text-sm font-semibold text-content-primary">{title}</span>
        {aside && <span className="shrink-0 text-xs text-content-muted">{aside}</span>}
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-content-muted transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div id={id} className="animate-fade-up border-t border-borderc px-4 py-3">
          {children}
        </div>
      )}
    </div>
  );
}
