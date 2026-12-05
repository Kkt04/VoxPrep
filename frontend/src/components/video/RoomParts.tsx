"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Captions,
  CaptionsOff,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  RotateCcw,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { PermissionState } from "@/hooks/useMediaDevices";

/** Live mic level (0..1) from a stream, written into a ref (no re-render per frame). */
export function useStreamLevel(stream: MediaStream | null, enabled = true) {
  const level = useRef(0);
  useEffect(() => {
    if (!stream || !enabled || !stream.getAudioTracks().length) {
      level.current = 0;
      return;
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const data = new Uint8Array(an.fftSize);
    let raf = 0;
    const tick = () => {
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      level.current = Math.min(1, Math.sqrt(sum / data.length) * 9);
      raf = requestAnimationFrame(tick);
    };
    void ctx.resume().catch(() => undefined);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      src.disconnect();
      void ctx.close().catch(() => undefined);
    };
  }, [stream, enabled]);
  return level;
}

/** A 5-bar meter that reads a level ref on animation frames. */
export function LevelBars({ levelRef, className, active = true }: { levelRef: React.MutableRefObject<number>; className?: string; active?: boolean }) {
  const bars = useRef<Array<HTMLSpanElement | null>>([]);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const l = active ? levelRef.current : 0;
      bars.current.forEach((b, i) => {
        if (!b) return;
        const on = l * 5 > i + 0.15;
        b.style.opacity = on ? "1" : "0.25";
        b.style.transform = `scaleY(${on ? 0.5 + Math.min(1, l * 1.6) * 0.5 : 0.35})`;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [levelRef, active]);
  return (
    <span className={cn("inline-flex h-4 items-end gap-[3px]", className)} aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          ref={(el) => {
            bars.current[i] = el;
          }}
          className="w-[3px] origin-bottom rounded-sm bg-success transition-transform duration-75"
          style={{ height: `${50 + i * 12}%` }}
        />
      ))}
    </span>
  );
}

function permissionText(p: PermissionState) {
  return { idle: "Not requested", requesting: "Requesting…", granted: "Allowed", denied: "Blocked", unavailable: "Not found", error: "Error" }[p];
}

export function CandidateTile({
  stream,
  camOn,
  micOn,
  camera,
  mic,
  name,
  levelRef,
  listening,
  className,
}: {
  stream: MediaStream | null;
  camOn: boolean;
  micOn: boolean;
  camera: PermissionState;
  mic: PermissionState;
  name: string;
  levelRef: React.MutableRefObject<number>;
  listening: boolean;
  className?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (video.current && video.current.srcObject !== stream) video.current.srcObject = stream;
  }, [stream]);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const l = micOn ? levelRef.current : 0;
      if (ring.current) ring.current.style.boxShadow = l > 0.08 ? `inset 0 0 0 ${2 + Math.round(l * 3)}px rgb(var(--c-success) / ${0.5 + l * 0.5})` : "none";
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [levelRef, micOn]);

  const hasVideo = !!stream?.getVideoTracks().length && camOn && camera === "granted";
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className={cn("relative overflow-hidden rounded-modal border border-white/10 bg-stage", className)}>
      <video ref={video} autoPlay playsInline muted className={cn("h-full w-full -scale-x-100 object-cover", !hasVideo && "invisible")} />
      {!hasVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand text-lg font-semibold text-primary-fg">{initials || "You"}</span>
          <span className="text-xs">{camera === "granted" ? "Camera off" : `Camera: ${permissionText(camera)}`}</span>
        </div>
      )}
      <div ref={ring} className="pointer-events-none absolute inset-0 rounded-modal transition-shadow" />
      <div className="absolute bottom-2.5 left-2.5 flex items-center gap-2 rounded-lg border border-white/15 bg-black/45 px-2 py-1 text-[11px] font-medium text-white backdrop-blur">
        {micOn && mic === "granted" ? <LevelBars levelRef={levelRef} active={listening} /> : <MicOff className="h-3.5 w-3.5 text-danger" aria-label="Microphone off" />}
        <span>You</span>
      </div>
      {mic !== "granted" && (
        <div className="absolute right-2.5 top-2.5 rounded-lg border border-warning-line bg-warning-soft px-2 py-1 text-[11px] font-medium text-warning-ink">Mic: {permissionText(mic)}</div>
      )}
    </div>
  );
}

function CtrlButton({
  label,
  onClick,
  active = true,
  danger = false,
  disabled = false,
  children,
  pressed,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cn(
        "group/ctrl relative inline-flex h-11 w-11 items-center justify-center rounded-control border transition-all duration-150",
        "hover:-translate-y-0.5 active:translate-y-0 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0",
        danger
          ? "border-danger-hover bg-danger text-danger-fg hover:bg-danger-hover"
          : active
            ? "border-white/20 bg-white/10 text-white hover:bg-white/20"
            : "border-danger/60 bg-danger/20 text-white hover:bg-danger/30"
      )}
    >
      {children}
    </button>
  );
}

export type ConnState = "online" | "degraded" | "offline";

export function ControlBar({
  micOn,
  camOn,
  camAvailable,
  captions,
  paused,
  canRepeat,
  canPause,
  conn,
  onMic,
  onCam,
  onCaptions,
  onRepeat,
  onPause,
  onEnd,
  children,
}: {
  micOn: boolean;
  camOn: boolean;
  camAvailable: boolean;
  captions: boolean;
  paused: boolean;
  canRepeat: boolean;
  canPause: boolean;
  conn: ConnState;
  onMic: () => void;
  onCam: () => void;
  onCaptions: () => void;
  onRepeat: () => void;
  onPause: () => void;
  onEnd: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-modal border border-white/10 bg-stage-bar/95 px-3 py-2.5 shadow-pop backdrop-blur sm:px-4">
      <div className="flex items-center gap-2">
        <CtrlButton label={micOn ? "Mute microphone" : "Unmute microphone"} onClick={onMic} active={micOn} pressed={!micOn}>
          {micOn ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
        </CtrlButton>
        <CtrlButton label={camOn ? "Turn camera off" : "Turn camera on"} onClick={onCam} active={camOn} disabled={!camAvailable} pressed={!camOn}>
          {camOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
        </CtrlButton>
        <CtrlButton label={captions ? "Hide captions" : "Show captions"} onClick={onCaptions} pressed={captions}>
          {captions ? <Captions className="h-5 w-5" /> : <CaptionsOff className="h-5 w-5" />}
        </CtrlButton>
        <CtrlButton label="Repeat the question" onClick={onRepeat} disabled={!canRepeat}>
          <RotateCcw className="h-5 w-5" />
        </CtrlButton>
        <CtrlButton label={paused ? "Resume interview" : "Pause interview"} onClick={onPause} disabled={!canPause} pressed={paused}>
          {paused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
        </CtrlButton>
      </div>
      <div className="flex flex-1 flex-wrap items-center justify-center gap-2">{children}</div>
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "hidden items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium sm:inline-flex",
            conn === "online" && "border-success/40 text-success",
            conn === "degraded" && "border-warning/50 text-warning",
            conn === "offline" && "border-danger/50 text-danger"
          )}
          role="status"
        >
          {conn === "offline" ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
          {conn === "online" ? "Connected" : conn === "degraded" ? "Unstable" : "Offline"}
        </span>
        <CtrlButton label="End interview" onClick={onEnd} danger>
          <PhoneOff className="h-5 w-5" />
        </CtrlButton>
      </div>
    </div>
  );
}

/** Elapsed clock that ticks locally between server syncs. */
export function useElapsed(baseS: number, running: boolean) {
  const [s, setS] = useState(baseS);
  useEffect(() => setS(baseS), [baseS]);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setS((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  return s;
}
