"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/components/ui/Motion";

export type AvatarState = "idle" | "speaking" | "listening" | "thinking" | "paused";

/**
 * Renderer contract. The built-in renderer is an illustrated, clearly synthetic interviewer:
 * it is never presented as a human video feed. A provider-backed renderer (e.g. a streamed
 * avatar video) can implement the same props and be passed to <InterviewerAvatar renderer>.
 */
export interface AvatarRendererProps {
  state: AvatarState;
  /** 0..1 voice/mic level, read every animation frame (a ref avoids 60 fps React renders). */
  levelRef: React.MutableRefObject<number>;
  reducedMotion: boolean;
}
export type AvatarRenderer = React.ComponentType<AvatarRendererProps>;

const STATE_LABEL: Record<AvatarState, string> = {
  idle: "Ready",
  speaking: "Speaking",
  listening: "Listening",
  thinking: "Thinking",
  paused: "Paused",
};

export function IllustratedAvatar({ state, levelRef, reducedMotion }: AvatarRendererProps) {
  const mouth = useRef<SVGEllipseElement>(null);
  const halo = useRef<SVGCircleElement>(null);
  const smooth = useRef(0);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const target = state === "speaking" ? levelRef.current : 0;
      smooth.current += (target - smooth.current) * 0.35;
      const l = smooth.current;
      if (mouth.current) {
        mouth.current.setAttribute("ry", String(1.6 + l * 9));
        mouth.current.setAttribute("rx", String(9 + l * 2.5));
      }
      if (halo.current) {
        const listen = state === "listening" ? Math.min(1, levelRef.current) : 0;
        halo.current.setAttribute("r", String(98 + (reducedMotion ? 0 : (l + listen) * 10)));
        halo.current.style.opacity = String(0.25 + (l + listen) * 0.5);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state, levelRef, reducedMotion]);

  return (
    <svg viewBox="0 0 240 240" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="av-skin" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F3E6FF" />
          <stop offset="100%" stopColor="#DCD6FF" />
        </linearGradient>
        <linearGradient id="av-hair" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#3155B8" />
          <stop offset="100%" stopColor="#6D45D9" />
        </linearGradient>
        <linearGradient id="av-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#4776E6" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
        <radialGradient id="av-halo">
          <stop offset="60%" stopColor="#8B5CF6" stopOpacity="0" />
          <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.55" />
        </radialGradient>
      </defs>
      <circle ref={halo} cx="120" cy="120" r="98" fill="url(#av-halo)" style={{ transition: "opacity 120ms" }} />
      {/* shoulders */}
      <path d="M48 232c6-40 36-60 72-60s66 20 72 60z" fill="url(#av-body)" />
      <path d="M104 176l16 18 16-18" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="3" strokeLinecap="round" />
      {/* neck */}
      <rect x="108" y="146" width="24" height="30" rx="10" fill="#D5CCFA" />
      {/* head */}
      <g className={cn(!reducedMotion && state === "thinking" && "origin-center animate-[breathe_3s_ease-in-out_infinite]")}>
        <path d="M66 98c0-36 24-58 54-58s54 22 54 58c0 8-2 14-4 18-6-22-22-34-50-34s-44 12-50 34c-2-4-4-10-4-18z" fill="url(#av-hair)" />
        <ellipse cx="120" cy="108" rx="44" ry="50" fill="url(#av-skin)" />
        <path d="M76 96c8-20 26-30 48-30 20 0 34 8 40 22-14-8-32-10-50-6-16 4-28 8-38 14z" fill="url(#av-hair)" />
        {/* eyes */}
        <g className={cn(!reducedMotion && "animate-[blink_5.5s_infinite]")} style={{ transformOrigin: "120px 110px" }}>
          <ellipse cx="102" cy="110" rx="5" ry={state === "thinking" ? 3 : 5.5} fill="#20243A" />
          <ellipse cx="138" cy="110" rx="5" ry={state === "thinking" ? 3 : 5.5} fill="#20243A" />
          <circle cx="104" cy="108" r="1.6" fill="#fff" />
          <circle cx="140" cy="108" r="1.6" fill="#fff" />
        </g>
        {/* brows lift a little while listening */}
        <path d={state === "listening" ? "M93 97q9-6 18 0" : "M93 99q9-4 18 0"} stroke="#3155B8" strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d={state === "listening" ? "M129 97q9-6 18 0" : "M129 99q9-4 18 0"} stroke="#3155B8" strokeWidth="3" fill="none" strokeLinecap="round" />
        <circle cx="94" cy="128" r="6" fill="#F5A8C8" opacity=".35" />
        <circle cx="146" cy="128" r="6" fill="#F5A8C8" opacity=".35" />
        {/* mouth */}
        {state === "speaking" ? (
          <ellipse ref={mouth} cx="120" cy="136" rx="9" ry="1.6" fill="#7A2E5C" />
        ) : (
          <path d={state === "listening" ? "M110 134q10 7 20 0" : "M111 135q9 4 18 0"} stroke="#7A2E5C" strokeWidth="3" fill="none" strokeLinecap="round" />
        )}
        {/* headset mic: signals "AI interviewer", not a person on a call */}
        <path d="M74 112c-4 0-6 3-6 8v6c0 5 2 8 6 8" stroke="#20243A" strokeOpacity=".6" strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M70 132q10 18 34 12" stroke="#20243A" strokeOpacity=".6" strokeWidth="2.5" fill="none" strokeLinecap="round" />
        <circle cx="106" cy="143" r="3.5" fill="#8B5CF6" />
      </g>
    </svg>
  );
}

export function InterviewerAvatar({
  state,
  levelRef,
  name = "Ava",
  renderer: Renderer = IllustratedAvatar,
  className,
}: {
  state: AvatarState;
  levelRef: React.MutableRefObject<number>;
  name?: string;
  renderer?: AvatarRenderer;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <div className={cn("relative flex h-full w-full items-center justify-center overflow-hidden", className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(var(--c-accent)/0.25),transparent_60%),radial-gradient(ellipse_at_bottom,rgb(var(--c-primary)/0.25),transparent_60%)]" />
      {state === "thinking" && !reduced && (
        <div aria-hidden className="absolute h-[62%] w-[62%] animate-[spin_6s_linear_infinite] rounded-full border-2 border-dashed border-accent/50" />
      )}
      <div className={cn("relative aspect-square h-[78%] max-h-80 transition-opacity", state === "paused" && "opacity-60")}>
        <Renderer state={state} levelRef={levelRef} reducedMotion={reduced} />
      </div>
      <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1 text-xs font-medium text-white backdrop-blur">
        <span className="font-semibold">{name}</span>
        <span className="text-white/70">· AI interviewer</span>
      </div>
      <div
        className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur"
        role="status"
        aria-live="polite"
      >
        {state === "speaking" ? (
          <span className="flex h-3 items-end gap-[2px]" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="w-[3px] origin-bottom rounded-sm bg-white" style={{ height: "100%", animation: reduced ? undefined : `eq-bar 0.9s ${i * 0.12}s ease-in-out infinite` }} />
            ))}
          </span>
        ) : (
          <span
            aria-hidden
            className={cn(
              "h-2 w-2 rounded-full",
              state === "listening" && "bg-success",
              state === "thinking" && "bg-accent animate-pulse",
              state === "idle" && "bg-white/70",
              state === "paused" && "bg-warning"
            )}
          />
        )}
        {STATE_LABEL[state]}
      </div>
    </div>
  );
}
