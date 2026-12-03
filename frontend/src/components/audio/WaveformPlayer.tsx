"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pause, Play, Volume2 } from "lucide-react";
import WaveSurfer from "wavesurfer.js";
import { apiFetchBlob } from "@/lib/api/client";
import type { AnnotationItem } from "@/lib/api/types";
import { cn, formatDuration } from "@/lib/utils";

export interface WaveformMarker {
  t: number;
  end?: number;
  kind: "note" | "pause" | "filler" | "issue";
  label: string;
}

export interface WaveformPlayerHandle {
  seek: (seconds: number, autoplay?: boolean) => void;
  currentTime: () => number;
}

interface WaveformPlayerProps {
  audioApiPath: string;
  /** Server-computed peaks (0..1). Used for an instant render; WaveSurfer decodes the audio for exact timing. */
  peaks: number[];
  durationS: number;
  segments?: Array<{ kind: "speech" | "silence"; start_s: number; end_s: number }>;
  annotations?: AnnotationItem[];
  title?: string;
  markers?: WaveformMarker[];
  onTimeChange?: (seconds: number) => void;
  showSpeedControl?: boolean;
}

const cssVar = (name: string, fallback: string) => {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};

/** Audio player built on WaveSurfer.js v7: authenticated blob loading, seek API, speed control, timeline markers. */
export const WaveformPlayer = forwardRef<WaveformPlayerHandle, WaveformPlayerProps>(function WaveformPlayer(
  { audioApiPath, peaks, durationS, segments = [], annotations = [], title, markers = [], onTimeChange, showSpeedControl = false },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const onTimeRef = useRef(onTimeChange);
  onTimeRef.current = onTimeChange;
  const [loadingAudio, setLoadingAudio] = useState(true);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [effectiveDur, setEffectiveDur] = useState(durationS || 0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setLoadingAudio(true);
    setAudioError(null);
    setPlaying(false);
    setCurrentTime(0);

    apiFetchBlob(audioApiPath)
      .then((blob) => {
        if (!active || !containerRef.current) return;
        objectUrl = URL.createObjectURL(blob);
        const ws = WaveSurfer.create({
          container: containerRef.current,
          url: objectUrl,
          peaks: peaks.length ? [peaks] : undefined,
          duration: peaks.length && durationS ? durationS : undefined,
          height: 56,
          barWidth: 2,
          barGap: 2,
          barRadius: 2,
          normalize: true,
          waveColor: cssVar("--border-strong", "#94a3b8"),
          progressColor: "#286FEC",
          cursorColor: "#286FEC",
          dragToSeek: true,
        });
        wsRef.current = ws;
        ws.on("ready", (d) => {
          if (!active) return;
          if (Number.isFinite(d) && d > 0) setEffectiveDur(d);
          setLoadingAudio(false);
        });
        ws.on("timeupdate", (t) => {
          setCurrentTime(t);
          onTimeRef.current?.(t);
        });
        ws.on("play", () => setPlaying(true));
        ws.on("pause", () => setPlaying(false));
        ws.on("finish", () => setPlaying(false));
        ws.on("error", (e) => {
          if (!active) return;
          setAudioError(e instanceof Error ? e.message : "Could not decode audio");
          setLoadingAudio(false);
        });
      })
      .catch((err) => {
        if (!active) return;
        setAudioError(err instanceof Error ? err.message : "Failed to load audio");
        setLoadingAudio(false);
      });

    return () => {
      active = false;
      wsRef.current?.destroy();
      wsRef.current = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // peaks/duration only seed the first render; re-create only when the audio changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioApiPath]);

  useEffect(() => {
    wsRef.current?.setPlaybackRate(rate, true);
  }, [rate]);

  useImperativeHandle(
    ref,
    () => ({
      seek: (seconds: number, autoplay = true) => {
        const ws = wsRef.current;
        if (!ws) return;
        ws.setTime(Math.max(0, seconds));
        if (autoplay) ws.play().catch(() => {});
      },
      currentTime: () => wsRef.current?.getCurrentTime() ?? 0,
    }),
    []
  );

  const seekTo = (t: number) => {
    wsRef.current?.setTime(Math.max(0, t));
  };

  return (
    <div className="rounded-lg border border-borderc bg-surface-inset p-3.5">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={loadingAudio || !!audioError}
            onClick={() => wsRef.current?.playPause()}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#286FEC] text-white hover:bg-[#1D5FD4] disabled:opacity-40"
            aria-label={playing ? "Pause audio" : "Play audio"}
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-0.5" />}
          </button>
          <div>
            <p className="text-xs font-medium text-content-primary">{title || "Audio Recording"}</p>
            <p className="font-mono text-[11px] tabular-nums text-content-muted">
              {formatDuration(currentTime)} / {formatDuration(effectiveDur)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-content-muted">
          {showSpeedControl && (
            <select
              aria-label="Playback speed"
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
              className="h-7 rounded-lg border border-borderc bg-surface-card px-1.5 text-[11px] text-content-primary"
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
          )}
          <Volume2 className="h-3.5 w-3.5" />
          {loadingAudio ? "Loading audio..." : audioError ? audioError : "Click or drag waveform to seek"}
        </div>
      </div>

      <div className="relative rounded-md bg-surface-card px-2 py-1">
        <div ref={containerRef} className="min-h-[56px]" aria-label="Audio waveform" />
        {effectiveDur > 0 &&
          markers.map((m, i) => {
            const left = Math.min(100, (m.t / effectiveDur) * 100);
            const width = m.end != null ? Math.max(0.6, ((m.end - m.t) / effectiveDur) * 100) : 0;
            return (
              <button
                key={i}
                type="button"
                title={`${m.label} @ ${formatDuration(m.t)}`}
                aria-label={`${m.label} at ${formatDuration(m.t)}`}
                onClick={() => seekTo(m.t)}
                className={cn(
                  "absolute top-1 bottom-1 z-10",
                  width > 0 ? "opacity-25 hover:opacity-45" : "w-[3px] -translate-x-1/2 rounded-full",
                  m.kind === "note" && "bg-violet-500",
                  m.kind === "pause" && "bg-slate-400",
                  m.kind === "filler" && "bg-amber-500",
                  m.kind === "issue" && "bg-rose-500"
                )}
                style={{ left: `calc(0.5rem + (100% - 1rem) * ${left / 100})`, width: width > 0 ? `calc((100% - 1rem) * ${width / 100})` : undefined }}
              />
            );
          })}
      </div>

      {segments.length > 0 && effectiveDur > 0 && (
        <div className="mt-2">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-card">
            {segments.map((seg, i) => {
              const widthPct = Math.max(0.5, ((seg.end_s - seg.start_s) / effectiveDur) * 100);
              return (
                <div
                  key={i}
                  title={`${seg.kind}: ${seg.start_s}s – ${seg.end_s}s`}
                  className={seg.kind === "speech" ? "bg-emerald-500/75" : "bg-slate-600/35"}
                  style={{ width: `${widthPct}%` }}
                />
              );
            })}
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-content-muted">
            <span className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Speech VAD
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-500" /> Silence / Pause
              </span>
            </span>
            {annotations.length > 0 && <span>{annotations.length} annotation(s)</span>}
          </div>
        </div>
      )}
    </div>
  );
});
