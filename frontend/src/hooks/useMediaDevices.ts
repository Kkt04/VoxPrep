"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type PermissionState = "idle" | "requesting" | "granted" | "denied" | "unavailable" | "error";

export interface MediaState {
  stream: MediaStream | null;
  camera: PermissionState;
  mic: PermissionState;
  camOn: boolean;
  micOn: boolean;
  error: string | null;
}

function describe(err: unknown): { state: PermissionState; message: string } {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return { state: "denied", message: "Permission was blocked. Allow camera and microphone in your browser's site settings, then retry." };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { state: "unavailable", message: "No matching device was found." };
  if (name === "NotReadableError") return { state: "error", message: "The device is in use by another application." };
  return { state: "error", message: err instanceof Error ? err.message : "Could not access media devices." };
}

/**
 * Camera + microphone for the candidate tile. Video never leaves the browser; only the
 * microphone is sampled for answers. Camera is optional: if it fails, audio-only continues.
 */
export function useMediaDevices() {
  const [state, setState] = useState<MediaState>({ stream: null, camera: "idle", mic: "idle", camOn: true, micOn: true, error: null });
  const streamRef = useRef<MediaStream | null>(null);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setState((s) => ({ ...s, stream: null }));
  }, []);

  const inflight = useRef<Promise<MediaStream | null> | null>(null);

  /** Concurrent calls share one getUserMedia (two parallel requests can lock the camera: NotReadableError). */
  const request = useCallback((opts: { video?: boolean } = {}) => {
    if (!inflight.current) {
      inflight.current = acquire(opts).finally(() => {
        inflight.current = null;
      });
    }
    return inflight.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const acquire = async (opts: { video?: boolean }): Promise<MediaStream | null> => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setState((s) => ({ ...s, camera: "unavailable", mic: "unavailable", error: "This browser cannot access a camera or microphone (a secure https or localhost origin is required)." }));
      return null;
    }
    const wantVideo = opts.video ?? true;
    setState((s) => ({ ...s, camera: wantVideo ? "requesting" : s.camera, mic: "requesting", error: null }));
    streamRef.current?.getTracks().forEach((t) => t.stop());
    const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    let stream: MediaStream | null = null;
    let camera: PermissionState = "idle";
    let error: string | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: wantVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false });
      camera = wantVideo ? "granted" : "idle";
    } catch (err) {
      if (!wantVideo) {
        const d = describe(err);
        setState((s) => ({ ...s, mic: d.state, error: d.message }));
        return null;
      }
      // Camera may be the problem; retry audio-only so the interview can still run.
      const d = describe(err);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
        camera = d.state;
        error = `Camera unavailable: ${d.message} The interview can continue audio-only.`;
      } catch (err2) {
        const d2 = describe(err2);
        setState((s) => ({ ...s, camera: d.state, mic: d2.state, error: d2.message }));
        return null;
      }
    }
    streamRef.current = stream;
    const live = stream;
    setState((s) => {
      // Keep the user's current toggles (idempotent, so safe under StrictMode double-invoke).
      live.getVideoTracks().forEach((t) => (t.enabled = s.camOn));
      live.getAudioTracks().forEach((t) => (t.enabled = s.micOn));
      return { ...s, stream: live, camera, mic: "granted", camOn: camera === "granted" ? s.camOn : false, error };
    });
    stream.getTracks().forEach((t) =>
      t.addEventListener("ended", () =>
        setState((s) => ({
          ...s,
          ...(t.kind === "audio" ? { mic: "error" as const, error: "The microphone was disconnected." } : { camera: "error" as const, camOn: false }),
        }))
      )
    );
    return stream;
  };

  const toggleCam = useCallback(() => {
    setState((s) => {
      const next = !s.camOn;
      streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next));
      return { ...s, camOn: next };
    });
  }, []);

  const toggleMic = useCallback(() => {
    setState((s) => {
      const next = !s.micOn;
      streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = next));
      return { ...s, micOn: next };
    });
  }, []);

  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  return { ...state, request, stop, toggleCam, toggleMic };
}
