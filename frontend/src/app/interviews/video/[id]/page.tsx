"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Keyboard,
  ListChecks,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Send,
  SkipForward,
  Square,
  TriangleAlert,
  Video,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAuth } from "@/components/providers/AuthProvider";
import { Badge, Button, Card, ConfirmDialog, ErrorState, Skeleton, Textarea } from "@/components/ui/Primitives";
import { InterviewerAvatar, type AvatarState } from "@/components/video/InterviewerAvatar";
import { CandidateTile, ControlBar, LevelBars, useElapsed, useStreamLevel, type ConnState } from "@/components/video/RoomParts";
import { useMediaDevices } from "@/hooks/useMediaDevices";
import { ApiError } from "@/lib/api/client";
import { INTERVIEW_TYPE_LABELS, liveInterviewApi, type LiveCapabilities, type LiveMessage, type LiveSession } from "@/lib/api/liveInterview";
import { AnswerCapture, browserCaptionsAvailable, type CaptureResult } from "@/lib/interview/capture";
import { InterviewerVoice, loadVoicePrefs, type VoiceBackend, type VoicePrefs } from "@/lib/interview/voice";
import { VoiceSettings } from "@/components/interviews/VoiceSettings";
import { cn, formatDuration } from "@/lib/utils";

type Phase = "loading" | "lobby" | "joining" | "ai_speaking" | "listening" | "processing" | "retry" | "paused" | "ending" | "failed";

interface Pending {
  expectedSeq: number;
  result: CaptureResult | null;
  typed?: string;
  request?: "answer" | "skip";
}

function lastSeq(msgs: LiveMessage[]) {
  return msgs.reduce((m, x) => Math.max(m, x.seq), 0);
}
function lastInterviewer(msgs: LiveMessage[]) {
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "interviewer") return msgs[i];
  return null;
}

export default function VideoInterviewRoomPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const router = useRouter();
  const { user } = useAuth();
  const media = useMediaDevices();

  const [session, setSession] = useState<LiveSession | null>(null);
  const [messages, setMessages] = useState<LiveMessage[]>([]);
  const [caps, setCaps] = useState<LiveCapabilities | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [liveCaption, setLiveCaption] = useState("");
  const [captionsOn, setCaptionsOn] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [voiceBackend, setVoiceBackend] = useState<VoiceBackend | null>(null);
  const [voicePrefs, setVoicePrefs] = useState<VoicePrefs>(() => loadVoicePrefs());
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [conn, setConn] = useState<ConnState>("online");
  const [pending, setPending] = useState<Pending | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);

  const voice = useRef<InterviewerVoice | null>(null);
  const capture = useRef<AnswerCapture | null>(null);
  const aiLevel = useRef(0);
  const run = useRef(0); // bumps on every transition; stale async continuations bail out
  const msgsRef = useRef<LiveMessage[]>([]);
  const sessionRef = useRef<LiveSession | null>(null);
  const micOnRef = useRef(true);
  const streamRef = useRef<MediaStream | null>(null);
  const transcriptEnd = useRef<HTMLDivElement>(null);
  const capsRef = useRef<LiveCapabilities | null>(null);
  const preferTyping = useRef(false); // set when speech can't be transcribed here
  const speakAndListenRef = useRef<(msg: LiveMessage, token: number) => Promise<void>>(async () => undefined);

  micOnRef.current = media.micOn;
  streamRef.current = media.stream;
  msgsRef.current = messages;
  sessionRef.current = session;
  capsRef.current = caps;

  const micLevel = useStreamLevel(media.stream, media.micOn);
  const inRoom = ["ai_speaking", "listening", "processing", "retry", "paused"].includes(phase);
  const elapsed = useElapsed(session?.elapsed_s ?? 0, inRoom && phase !== "paused");

  if (!voice.current && typeof window !== "undefined") voice.current = new InterviewerVoice();

  // ---------- load + recovery ----------
  const load = useCallback(async () => {
    setPhase("loading");
    setLoadError(null);
    try {
      const [s, c] = await Promise.all([liveInterviewApi.get(id), liveInterviewApi.capabilities().catch(() => null)]);
      if (s.status === "completed") {
        router.replace(`/interviews/video/${id}/report`);
        return;
      }
      setSession(s);
      setMessages(s.messages ?? []);
      setCaps(c);
      setPhase("lobby");
    } catch (err) {
      setLoadError(err instanceof ApiError && err.status === 404 ? "This interview does not exist or belongs to another account." : err instanceof Error ? err.message : "Could not load the interview.");
      setPhase("failed");
    }
  }, [id, router]);

  useEffect(() => {
    if (Number.isFinite(id)) load();
  }, [id, load]);

  // Ask for devices as soon as the lobby shows, so the device check is live.
  useEffect(() => {
    if (phase === "lobby" && media.mic === "idle") void media.request();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // ---------- connectivity ----------
  useEffect(() => {
    const on = () => setConn("online");
    const off = () => setConn("offline");
    if (!navigator.onLine) setConn("offline");
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  // ---------- teardown: stop audio, and pause server-side when leaving mid-interview ----------
  useEffect(() => {
    return () => {
      run.current++;
      voice.current?.cancel();
      capture.current?.cancel();
      const s = sessionRef.current;
      if (s && s.status === "active") void liveInterviewApi.pause(s.id).catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!inRoom) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inRoom]);

  useEffect(() => {
    transcriptEnd.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, showTranscript]);

  // ---------- core turn loop ----------
  const finishInterview = useCallback(
    async (token: number) => {
      if (token !== run.current) return;
      setPhase("ending");
      voice.current?.cancel();
      capture.current?.cancel();
      try {
        await liveInterviewApi.end(id);
        setSession((s) => (s ? { ...s, status: "completed" } : s));
        sessionRef.current = sessionRef.current ? { ...sessionRef.current, status: "completed" } : null;
        router.push(`/interviews/video/${id}/report`);
      } catch (err) {
        setRetryError(err instanceof Error ? err.message : "Could not generate the report.");
        setConn("degraded");
        setPhase("retry");
        setPending(null);
      }
    },
    [id, router]
  );

  const submit = useCallback(
    async (p: Pending) => {
      const token = ++run.current;
      setPhase("processing");
      setPending(p);
      setRetryError(null);
      setHint(null);
      try {
        const res = await liveInterviewApi.respond(id, {
          expectedSeq: p.expectedSeq,
          audio: p.typed !== undefined || !p.result?.speechDetected ? null : p.result.blob,
          clientTranscript: p.typed ?? p.result?.transcript ?? "",
          typed: p.typed !== undefined,
          request: p.request,
        });
        if (token !== run.current) return;
        setConn("online");
        setPending(null);
        setLiveCaption("");
        const next = [...msgsRef.current, res.candidate_message, res.interviewer_message];
        msgsRef.current = next;
        setMessages(next);
        setSession((s) => (s ? { ...s, status: res.status, progress: res.progress, elapsed_s: res.elapsed_s } : s));
        if (sessionRef.current) sessionRef.current = { ...sessionRef.current, status: res.status };
        if (res.note) setNotice(res.note);
        if (p.result?.speechDetected && !res.transcript && capsRef.current?.asr === "browser") {
          preferTyping.current = true;
          setNotice("Your browser heard you but couldn't transcribe the answer (its speech recognition may be unsupported or offline). Please type your answers; the server has no speech recognition configured.");
        }
        await speakAndListenRef.current(res.interviewer_message, token);
      } catch (err) {
        if (token !== run.current) return;
        if (err instanceof ApiError && err.status === 409) {
          // Out of date (e.g. a duplicate submit after reconnect) or paused: resync from the server.
          try {
            const s = await liveInterviewApi.get(id);
            if (token !== run.current) return;
            setSession(s);
            setMessages(s.messages ?? []);
            msgsRef.current = s.messages ?? [];
            setPending(null);
            if (s.status === "paused") return setPhase("paused");
            if (s.status === "closing") return void finishInterview(token);
            setNotice("The interview had already moved on. Here is the current question.");
            const q = lastInterviewer(s.messages ?? []);
            if (q) return void speakAndListenRef.current(q, token);
          } catch {
            /* fall through to retry */
          }
        }
        setConn(err instanceof ApiError && err.status === 0 ? "offline" : "degraded");
        setRetryError(err instanceof Error ? err.message : "The answer could not be sent.");
        setPhase("retry");
      }
    },
    [id, finishInterview]
  );

  const endAnswer = useCallback(
    async (request: "answer" | "skip" = "answer") => {
      const c = capture.current;
      capture.current = null;
      const result = c ? await c.stop() : null;
      await submit({ expectedSeq: lastSeq(msgsRef.current), result, request });
    },
    [submit]
  );

  const listen = useCallback(
    async (token: number) => {
      if (token !== run.current) return;
      setLiveCaption("");
      setHint(null);
      setPhase("listening");
      const stream = streamRef.current;
      if (!stream || !stream.getAudioTracks().length) {
        setTyping(true);
        setHint("No microphone is available. Type your answer below.");
        return;
      }
      const unsupported = capsRef.current?.asr === "browser" && !browserCaptionsAvailable();
      if (preferTyping.current || unsupported) {
        // (when preferTyping came from a failed transcription, the notice already explains why)
        if (unsupported) setHint("Spoken answers can't be transcribed in this browser and no server speech recognition is configured. Type your answer below.");
        preferTyping.current = true;
        setTyping(true);
        return;
      }
      const c = new AnswerCapture(
        stream,
        {
          onCaption: (t) => setLiveCaption(t),
          onSpeechStart: () => setHint(null),
          onAutoEnd: () => {
            if (capture.current === c && token === run.current) void endAnswer("answer");
          },
          onNoSpeech: () => setHint("I can't hear anything yet. Start speaking, check your mic, or type or skip."),
          isMuted: () => !micOnRef.current,
        },
        { silenceMs: 1700, noSpeechMs: 14000, maxS: 240, captions: browserCaptionsAvailable() }
      );
      capture.current = c;
      try {
        await c.start();
      } catch {
        capture.current = null;
        setTyping(true);
        setHint("The microphone could not be started. Type your answer below.");
      }
    },
    [endAnswer]
  );

  const speak = useCallback(
    async (msg: LiveMessage, token: number) => {
      if (token !== run.current) return;
      setPhase("ai_speaking");
      setCaption(msg.text);
      const useServer = capsRef.current?.tts === "server";
      await voice.current?.speak(msg.text, {
        onLevel: (l) => (aiLevel.current = l),
        onBackend: setVoiceBackend,
        fetchAudio: useServer
          ? async (signal) => {
              try {
                return await liveInterviewApi.speech(id, msg.id, signal);
              } catch (err) {
                if (err instanceof ApiError && err.status === 503) voice.current?.disableServer();
                throw err;
              }
            }
          : undefined,
      });
      aiLevel.current = 0;
    },
    [id]
  );

  const speakAndListen = useCallback(
    async (msg: LiveMessage, token: number) => {
      await speak(msg, token);
      if (token !== run.current) return;
      if (sessionRef.current?.status === "closing" || msg.kind === "closing") return void finishInterview(token);
      await listen(token);
    },
    [speak, listen, finishInterview]
  );
  speakAndListenRef.current = speakAndListen;

  // ---------- user actions ----------
  const join = async () => {
    voice.current?.unlock(); // inside the click: satisfies autoplay policies
    const token = ++run.current;
    setPhase("joining");
    if (!media.stream) await media.request();
    try {
      let s = sessionRef.current!;
      let greetingFirst = false;
      if (s.status === "ready") {
        s = await liveInterviewApi.start(id);
        greetingFirst = true;
      } else if (s.status === "paused") {
        await liveInterviewApi.resume(id);
        s = await liveInterviewApi.get(id); // resume returns the session without its messages
      } else {
        s = await liveInterviewApi.get(id);
      }
      if (!s.messages) s = await liveInterviewApi.get(id);
      if (token !== run.current) return;
      setSession(s);
      sessionRef.current = s;
      const msgs = s.messages ?? [];
      setMessages(msgs);
      msgsRef.current = msgs;
      setJoined(true);
      if (s.status === "closing") return void finishInterview(token);
      if (greetingFirst) {
        const greeting = msgs.find((m) => m.kind === "greeting");
        if (greeting) await speak(greeting, token);
      } else {
        setNotice("Welcome back. Picking up where you left off.");
      }
      const q = lastInterviewer(msgsRef.current);
      if (q && q.kind !== "greeting") await speakAndListen(q, token);
      else if (q) await listen(token);
    } catch (err) {
      if (token !== run.current) return;
      setNotice(null);
      setRetryError(err instanceof Error ? err.message : "Could not join the interview.");
      setPhase("lobby");
    }
  };

  const repeat = async () => {
    const q = lastInterviewer(msgsRef.current);
    if (!q) return;
    capture.current?.cancel();
    capture.current = null;
    const token = ++run.current;
    await speakAndListen(q, token);
  };

  const togglePause = async () => {
    if (phase === "paused") {
      const token = ++run.current;
      setPhase("joining");
      try {
        await liveInterviewApi.resume(id);
        const s = await liveInterviewApi.get(id);
        if (token !== run.current) return;
        setSession(s);
        setMessages(s.messages ?? []);
        msgsRef.current = s.messages ?? [];
        setConn("online");
        const q = lastInterviewer(s.messages ?? []);
        if (q) await speakAndListen(q, token);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "Could not resume.");
        setConn("degraded");
        setPhase("paused");
      }
      return;
    }
    run.current++;
    voice.current?.cancel();
    capture.current?.cancel();
    capture.current = null;
    setLiveCaption("");
    setPhase("paused");
    try {
      const s = await liveInterviewApi.pause(id);
      setSession((cur) => (cur ? { ...cur, status: s.status, elapsed_s: s.elapsed_s } : cur));
    } catch (err) {
      // 409 "closing" or similar: re-sync.
      if (err instanceof ApiError && err.status === 409) void load();
      else setConn("degraded");
    }
  };

  const sendTyped = async () => {
    const text = typed.trim();
    if (!text) return;
    capture.current?.cancel();
    capture.current = null;
    setTyping(false);
    setTyped("");
    await submit({ expectedSeq: lastSeq(msgsRef.current), result: null, typed: text });
  };

  /** Typing pauses voice capture so background noise can't submit a spoken answer mid-typing. */
  const toggleTyping = () => {
    if (typing) {
      preferTyping.current = false;
      setTyping(false);
      if (phase === "listening" && !capture.current) void listen(++run.current);
      return;
    }
    capture.current?.cancel();
    capture.current = null;
    setLiveCaption("");
    setHint(null);
    setTyping(true);
  };

  const skip = async () => {
    capture.current?.cancel();
    capture.current = null;
    await submit({ expectedSeq: lastSeq(msgsRef.current), result: null, request: "skip" });
  };

  const endNow = async () => {
    setConfirmEnd(false);
    const token = ++run.current;
    if (sessionRef.current?.status === "ready") {
      router.push("/interviews/video");
      return;
    }
    await finishInterview(token);
  };

  const retry = async () => {
    if (pending) await submit(pending);
    else await finishInterview(++run.current);
  };

  const reanswer = async () => {
    setPending(null);
    setRetryError(null);
    await listen(++run.current);
  };

  // ---------- derived UI ----------
  const avatarState: AvatarState =
    phase === "ai_speaking" ? "speaking" : phase === "listening" ? "listening" : phase === "processing" || phase === "ending" || phase === "joining" ? "thinking" : phase === "paused" ? "paused" : "idle";
  const progress = session?.progress ?? { current_topic_index: 0, total_topics: session?.topics.length ?? 0 };
  const topicTitle = session?.topics[progress.current_topic_index]?.title;
  const remainingS = session ? Math.max(0, session.duration_minutes * 60 - elapsed) : 0;
  const firstName = (user?.name || user?.email || "You").split(/[\s@]/)[0];
  const visibleMessages = useMemo(() => messages.filter((m) => m.kind !== "meta" && m.kind !== "empty"), [messages]);

  if (phase === "loading") {
    return (
      <AppShell>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Skeleton className="aspect-video lg:col-span-2" />
          <Skeleton className="h-96" />
        </div>
      </AppShell>
    );
  }
  if (phase === "failed" || !session) {
    return (
      <AppShell>
        <ErrorState message={loadError ?? "Could not load the interview."} onRetry={load} />
      </AppShell>
    );
  }

  // ---------- lobby ----------
  if (phase === "lobby" || (phase === "joining" && !joined)) {
    const resumed = session.status !== "ready";
    return (
      <AppShell>
        <div className="space-y-4">
          <Link href="/interviews/video" className="inline-flex items-center gap-1 text-xs font-medium text-content-muted hover:text-primary-ink">
            <ArrowLeft className="h-3.5 w-3.5" /> All video interviews
          </Link>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
            <Card className="overflow-hidden lg:col-span-3">
              <div className="relative aspect-video bg-stage">
                <CandidateTile
                  stream={media.stream}
                  camOn={media.camOn}
                  micOn={media.micOn}
                  camera={media.camera}
                  mic={media.mic}
                  name={user?.name || "You"}
                  levelRef={micLevel}
                  listening
                  className="absolute inset-0 rounded-none border-0"
                />
              </div>
              <div className="space-y-3 p-5">
                <p className="text-sm font-semibold text-content-primary">Device check</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-xs">
                    <p className="text-content-muted">Microphone</p>
                    <p className="mt-0.5 flex items-center gap-2 font-medium text-content-primary">
                      {media.mic === "granted" ? <LevelBars levelRef={micLevel} /> : <TriangleAlert className="h-3.5 w-3.5 text-warning" />}
                      {media.mic === "granted" ? "Say something: the bars should move" : media.mic === "requesting" ? "Waiting for permission…" : "Not available"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-xs">
                    <p className="text-content-muted">Camera (optional)</p>
                    <p className="mt-0.5 font-medium text-content-primary">{media.camera === "granted" ? "Working · stays on this device" : media.camera === "requesting" ? "Waiting for permission…" : "Off: audio-only is fine"}</p>
                  </div>
                  <div className="rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-xs">
                    <p className="text-content-muted">Interviewer voice</p>
                    <p className="mt-0.5 font-medium text-content-primary">
                      {caps?.tts === "server" && voicePrefs.source === "server" ? "Studio voice (server)" : "Device voice · choose below"}
                    </p>
                  </div>
                </div>
                <VoiceSettings voice={voice.current} prefs={voicePrefs} onChange={setVoicePrefs} serverAvailable={caps?.tts === "server"} />
                {media.error && (
                  <p role="alert" className="rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning-ink">
                    {media.error}{" "}
                    <button type="button" onClick={() => media.request()} className="font-semibold underline">
                      Retry
                    </button>
                  </p>
                )}
                {caps?.asr === "browser" && !browserCaptionsAvailable() && (
                  <p className="rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning-ink">
                    This browser has no speech recognition and the server has none configured, so you&apos;ll type your answers. For spoken answers use Chrome, Edge or Safari, or configure GROQ_API_KEY (Whisper) on the server.
                  </p>
                )}
                {media.mic !== "granted" && media.mic !== "requesting" && (
                  <p className="text-xs text-content-muted">No microphone? You can still take the interview by typing your answers.</p>
                )}
              </div>
            </Card>

            <Card className="p-5 lg:col-span-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ai">{INTERVIEW_TYPE_LABELS[session.interview_type]}</Badge>
                <Badge tone="accent" className="capitalize">
                  {session.difficulty}
                </Badge>
                <Badge>{session.duration_minutes} min</Badge>
                <Badge tone={session.engine_mode === "groq" ? "ai" : "neutral"}>{session.engine_mode === "groq" ? "LLM interviewer" : "Rule-based interviewer"}</Badge>
              </div>
              <h1 className="mt-3 text-lg font-semibold text-content-primary">{session.title}</h1>
              {session.engine_note && <p className="mt-1 text-xs text-content-muted">{session.engine_note}</p>}
              <p className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-content-primary">
                <ListChecks className="h-3.5 w-3.5 text-accent-ink" /> Your interview plan
              </p>
              <ol className="mt-2 space-y-1.5">
                {session.topics.map((t, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-lg border border-borderc bg-surface-inset px-3 py-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[10px] font-semibold text-primary-ink ring-1 ring-primary-tint">{i + 1}</span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-content-primary">{t.title}</span>
                      {t.grounded_in && <span className="block truncate text-[11px] text-content-muted">From: {t.grounded_in}</span>}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-4 rounded-lg border border-borderc bg-surface-inset px-3 py-2 text-[11px] leading-5 text-content-secondary">
                {session.record_audio ? (
                  <>
                    <span className="font-semibold text-danger-ink">● Answer audio will be saved</span> for playback (you consented). It is deleted after {caps?.retention_days ?? 30} days or when you delete it. Video is never stored.
                  </>
                ) : (
                  <>Answer audio is used for transcription and then discarded. Video never leaves your device.</>
                )}
              </div>
              {retryError && (
                <p role="alert" className="mt-3 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-ink">
                  {retryError}
                </p>
              )}
              <Button size="lg" className="mt-4 w-full" onClick={join} loading={phase === "joining"}>
                <Video className="h-4 w-4" />
                {resumed ? "Rejoin interview" : "Join and start"}
              </Button>
              <p className="mt-2 text-center text-[11px] text-content-muted">Ava will greet you, explain the format and ask the first question.</p>
            </Card>
          </div>
        </div>
      </AppShell>
    );
  }

  // ---------- room ----------
  const listening = phase === "listening";
  const candidateSpeakingCaption = listening ? liveCaption : "";
  const lastAiCaption = phase === "ai_speaking" ? caption : "";

  return (
    <AppShell>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-content-primary">{session.title}</p>
            <p className="text-xs text-content-muted">
              {progress.total_topics ? `Topic ${Math.min(progress.current_topic_index + 1, progress.total_topics)} of ${progress.total_topics}` : ""}
              {topicTitle ? ` · ${topicTitle}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {listening && (
              <span className={cn("inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium", session.record_audio ? "border-danger-line bg-danger-soft text-danger-ink" : "border-borderc-strong text-content-secondary")}>
                <span className={cn("h-2 w-2 rounded-full", session.record_audio ? "animate-rec bg-danger" : "bg-success")} />
                {session.record_audio ? "Recording answer audio" : "Mic live · audio not stored"}
              </span>
            )}
            <span className="rounded-lg border border-borderc-strong px-2 py-1 font-mono text-[11px] tabular-nums text-content-secondary" title="Elapsed / remaining">
              {formatDuration(elapsed)} · {formatDuration(remainingS)} left
            </span>
            <Button variant="ghost" size="sm" onClick={() => setShowTranscript((v) => !v)} aria-pressed={showTranscript} className="lg:hidden">
              <MessageSquareText className="h-3.5 w-3.5" /> Transcript
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-modal border border-white/10 bg-stage shadow-pop">
              <div className="relative aspect-[16/10] w-full sm:aspect-video">
                <InterviewerAvatar state={avatarState} levelRef={aiLevel} />
                <CandidateTile
                  stream={media.stream}
                  camOn={media.camOn}
                  micOn={media.micOn}
                  camera={media.camera}
                  mic={media.mic}
                  name={user?.name || "You"}
                  levelRef={micLevel}
                  listening={listening}
                  className="absolute bottom-3 right-3 aspect-video w-[34%] max-w-xs shadow-pop sm:w-[28%]"
                />
                {captionsOn && (lastAiCaption || candidateSpeakingCaption) && (
                  <div className="absolute inset-x-3 bottom-3 flex justify-start sm:right-[32%]" aria-live="polite">
                    <p className="max-w-full rounded-lg bg-black/70 px-3 py-2 text-sm leading-6 text-white backdrop-blur">
                      <span className="mr-1.5 text-xs font-semibold text-accent-tint">{lastAiCaption ? "Ava" : "You (live)"}</span>
                      {lastAiCaption || candidateSpeakingCaption}
                    </p>
                  </div>
                )}
                {phase === "paused" && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 text-white backdrop-blur-sm">
                    <p className="text-lg font-semibold">Interview paused</p>
                    <p className="text-xs text-white/70">The clock is stopped. Resume when you are ready.</p>
                    <Button onClick={togglePause}>Resume</Button>
                  </div>
                )}
                {phase === "ending" && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 text-white backdrop-blur-sm">
                    <Loader2 className="h-6 w-6 animate-spin" />
                    <p className="text-sm font-semibold">Preparing your report…</p>
                  </div>
                )}
              </div>
            </div>

            {/* status strip: what is happening right now */}
            <div className="flex min-h-[2.5rem] flex-wrap items-center gap-2 text-xs" aria-live="polite">
              {phase === "ai_speaking" && (
                <Badge tone="ai">
                  Ava is speaking{voiceBackend === "browser" ? " (browser voice)" : voiceBackend === "none" ? " (no voice available: read the caption)" : ""}
                </Badge>
              )}
              {phase === "listening" && <Badge tone="success">Your turn. Answer out loud; a pause of ~2 s ends your turn.</Badge>}
              {phase === "processing" && (
                <Badge tone="accent">
                  <Loader2 className="h-3 w-3 animate-spin" /> {pending?.result?.speechDetected ? "Transcribing and thinking…" : "Thinking…"}
                </Badge>
              )}
              {hint && <span className="text-warning-ink">{hint}</span>}
              {notice && (
                <span className="inline-flex items-center gap-1 text-content-muted">
                  {notice}
                  <button type="button" onClick={() => setNotice(null)} className="font-medium underline">
                    Dismiss
                  </button>
                </span>
              )}
            </div>

            {phase === "retry" && (
              <div role="alert" className="flex flex-col gap-3 rounded-card border border-danger-line bg-danger-soft p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-content-primary">{pending ? "Your answer didn't reach the server" : "The report could not be generated"}</p>
                  <p className="text-xs text-content-secondary">{retryError}</p>
                </div>
                <div className="flex gap-2">
                  <Button onClick={retry}>
                    <RefreshCw className="h-3.5 w-3.5" /> Retry
                  </Button>
                  {pending && (
                    <Button variant="secondary" onClick={reanswer}>
                      Answer again
                    </Button>
                  )}
                </div>
              </div>
            )}

            {typing && (phase === "listening" || phase === "retry") && (
              <Card className="p-3">
                <label htmlFor="typed" className="mb-1.5 block text-xs font-semibold text-content-primary">
                  Type your answer
                </label>
                <Textarea
                  id="typed"
                  rows={3}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void sendTyped();
                  }}
                  placeholder="Write the answer you would say…"
                  className="p-3"
                />
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[11px] text-content-muted">Ctrl/⌘ + Enter to send · typed answers have no delivery metrics</span>
                  <Button size="sm" onClick={sendTyped} disabled={!typed.trim()}>
                    <Send className="h-3.5 w-3.5" /> Send
                  </Button>
                </div>
              </Card>
            )}

            <ControlBar
              micOn={media.micOn}
              camOn={media.camOn}
              camAvailable={media.camera === "granted"}
              captions={captionsOn}
              paused={phase === "paused"}
              canRepeat={phase === "listening" || phase === "ai_speaking"}
              canPause={phase === "listening" || phase === "ai_speaking" || phase === "paused"}
              conn={conn}
              onMic={media.toggleMic}
              onCam={media.toggleCam}
              onCaptions={() => setCaptionsOn((v) => !v)}
              onRepeat={repeat}
              onPause={togglePause}
              onEnd={() => setConfirmEnd(true)}
            >
              {listening && (
                <>
                  <button
                    type="button"
                    onClick={() => void endAnswer("answer")}
                    disabled={typing}
                    className="inline-flex h-11 items-center gap-2 rounded-control border border-primary-strong bg-primary-strong px-4 text-sm font-semibold text-primary-fg shadow-glow transition-all hover:-translate-y-0.5 hover:border-primary-hover hover:bg-primary-hover active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-40"
                  >
                    <Square className="h-4 w-4" /> Done answering
                  </button>
                  <button
                    type="button"
                    onClick={toggleTyping}
                    aria-pressed={typing}
                    className="inline-flex h-11 items-center gap-1.5 rounded-control border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <Keyboard className="h-4 w-4" /> Type
                  </button>
                  <button
                    type="button"
                    onClick={skip}
                    className="inline-flex h-11 items-center gap-1.5 rounded-control border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <SkipForward className="h-4 w-4" /> Skip
                  </button>
                </>
              )}
            </ControlBar>
          </div>

          {/* transcript & progress */}
          <Card className={cn("flex max-h-[70vh] flex-col overflow-hidden", !showTranscript && "hidden lg:flex")}>
            <div className="border-b border-borderc px-4 py-3">
              <p className="text-sm font-semibold text-content-primary">Conversation</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {session.topics.map((t, i) => (
                  <span key={i} title={t.title} className="inline-flex items-center">
                    {i < progress.current_topic_index ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-label={`${t.title}: done`} />
                    ) : i === progress.current_topic_index ? (
                      <Circle className="h-3.5 w-3.5 fill-primary text-primary" aria-label={`${t.title}: current`} />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-content-faint" aria-label={`${t.title}: upcoming`} />
                    )}
                  </span>
                ))}
              </div>
            </div>
            <ol className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {visibleMessages.map((m) => (
                <li key={m.id} className={cn("flex", m.role === "candidate" && "justify-end")}>
                  <div
                    className={cn(
                      "max-w-[90%] rounded-xl px-3 py-2 text-xs leading-5",
                      m.role === "interviewer" ? "border border-accent-tint bg-accent-soft text-content-primary" : "border border-primary-tint bg-primary-soft text-content-primary"
                    )}
                  >
                    <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-content-muted">
                      {m.role === "interviewer" ? "Ava" : firstName}
                      {m.kind === "followup" && " · follow-up"}
                      {m.kind === "skip" && " · skipped"}
                      {m.transcript_source === "typed" && " · typed"}
                    </p>
                    {m.kind === "skip" ? (
                      <span className="italic text-content-muted">Skipped this question</span>
                    ) : m.role === "candidate" && !m.text.trim() ? (
                      <span className="italic text-content-muted">No answer heard</span>
                    ) : (
                      m.text
                    )}
                  </div>
                </li>
              ))}
              {phase === "processing" && pending?.result?.transcript && (
                <li className="flex justify-end">
                  <div className="max-w-[90%] rounded-xl border border-dashed border-primary-tint px-3 py-2 text-xs italic leading-5 text-content-muted">{pending.result.transcript}</div>
                </li>
              )}
              <div ref={transcriptEnd} />
            </ol>
            <div className="border-t border-borderc px-4 py-2 text-[11px] text-content-muted">Feedback and scores appear in your report after the interview.</div>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        onConfirm={endNow}
        title="End the interview now?"
        description={session.status === "ready" ? "The interview hasn't started. You'll return to setup." : "Ava will stop here and your report will be generated from the questions you've answered so far."}
        confirmLabel="End interview"
      />
    </AppShell>
  );
}
