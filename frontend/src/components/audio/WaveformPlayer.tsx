"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pause, Play, Volume2 } from "lucide-react";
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
  markers?: WaveformMarker[];
  onTimeChange?: (seconds: number) => void;
  showSpeedControl?: boolean;
  audioApiPath: string;
  peaks: number[];
  durationS: number;
  segments?: Array<{ kind: "speech" | "silence"; start_s: number; end_s: number }>;
  annotations?: AnnotationItem[];
  title?: string;
}

export const WaveformPlayer = forwardRef<WaveformPlayerHandle, WaveformPlayerProps>(function WaveformPlayer(
  {
    audioApiPath,
    peaks,
    durationS,
    segments = [],
    annotations = [],
    title,
    markers = [],
    onTimeChange,
    showSpeedControl = false,
  },
  ref
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [effectiveDur, setEffectiveDur] = useState(durationS || 0);
  const [rate, setRate] = useState(1);

  useImperativeHandle(
    ref,
    () => ({
      seek: (seconds: number, autoplay = true) => {
        const el = audioRef.current;
        if (!el) return;
        el.currentTime = Math.max(0, seconds);
        setCurrentTime(el.currentTime);
        if (autoplay) el.play().catch(() => {});
      },
      currentTime: () => audioRef.current?.currentTime ?? 0,
    }),
    []
  );

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate, blobUrl]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoadingAudio(true);
    setAudioError(null);
    setPlaying(false);
    setCurrentTime(0);

    apiFetchBlob(audioApiPath)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (!active) return;
        setAudioError(err instanceof Error ? err.message : "Failed to load audio");
      })
      .finally(() => {
        if (active) setLoadingAudio(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [audioApiPath]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const seekToRatio = (ratio: number) => {
    const el = audioRef.current;
    const dur = effectiveDur || el?.duration || 0;
    if (!el || dur <= 0) return;
    el.currentTime = Math.max(0, Math.min(dur, ratio * dur));
    setCurrentTime(el.currentTime);
  };

  const bars = peaks.length > 0 ? peaks : Array.from({ length: 64 }, () => 0.15);
  const progressRatio = effectiveDur > 0 ? currentTime / effectiveDur : 0;

  return (
    <div className="rounded-lg border border-borderc bg-surface-inset p-3.5">
      {blobUrl && (
        <audio
          ref={audioRef}
          src={blobUrl}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
            onTimeChange?.(e.currentTarget.currentTime);
          }}
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
              setEffectiveDur(e.currentTarget.duration);
            }
          }}
        />
      )}

      <div className="mb-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={!blobUrl || loadingAudio}
            onClick={togglePlay}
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
          {loadingAudio ? "Loading audio..." : audioError ? audioError : "Click waveform to seek"}
        </div>
      </div>

      {/* Interactive waveform bars */}
      <div
        className="relative flex h-14 cursor-pointer items-center gap-[2px] rounded-md bg-surface-card px-2 py-1"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = (e.clientX - rect.left) / rect.width;
          seekToRatio(ratio);
        }}
      >
        {bars.map((peak, idx) => {
          const ratio = idx / bars.length;
          const played = ratio <= progressRatio;
          const hPct = Math.max(10, Math.round(peak * 100));
          return (
            <div
              key={idx}
              className={cn(
                "flex-1 rounded-full transition-colors",
                played ? "bg-[#286FEC]" : "bg-borderc-strong hover:bg-[#286FEC]/60"
              )}
              style={{ height: `${hPct}%` }}
            />
          );
        })}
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
                onClick={(e) => {
                  e.stopPropagation();
                  const el = audioRef.current;
                  if (el) {
                    el.currentTime = m.t;
                    setCurrentTime(m.t);
                  }
                }}
                className={cn(
                  "absolute top-0 h-full",
                  width > 0 ? "opacity-30 hover:opacity-50" : "w-[3px] -translate-x-1/2 rounded-full",
                  m.kind === "note" && "bg-violet-500",
                  m.kind === "pause" && "bg-slate-400",
                  m.kind === "filler" && "bg-amber-500",
                  m.kind === "issue" && "bg-rose-500"
                )}
                style={{ left: `${left}%`, width: width > 0 ? `${width}%` : undefined }}
              />
            );
          })}
      </div>

      {/* VAD timeline strip */}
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
