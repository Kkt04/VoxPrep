"use client";

import React, { useEffect, useState } from "react";
import { Square, Volume2 } from "lucide-react";
import { Button, Select } from "@/components/ui/Primitives";
import {
  ACCENTS,
  browserVoiceAvailable,
  clampRate,
  onVoicesChanged,
  resolveVoice,
  saveVoicePrefs,
  voicesFor,
  type InterviewerVoice,
  type VoiceAccent,
  type VoicePrefs,
} from "@/lib/interview/voice";

const SAMPLE = "Hi, I'm Ava, your interviewer today. Let's start with a quick introduction about your recent work.";

/**
 * Interviewer voice picker (accent, voice, speed, preview). Voices are the ones installed on this device, listed
 * with the names the operating system gives them; no gender or quality labels are invented. The choice is saved
 * in this browser and applied to every utterance of the interview.
 */
export function VoiceSettings({
  voice,
  prefs,
  onChange,
  serverAvailable,
}: {
  voice: InterviewerVoice | null;
  prefs: VoicePrefs;
  onChange: (p: VoicePrefs) => void;
  serverAvailable: boolean;
}) {
  const [, setTick] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => onVoicesChanged(() => setTick((t) => t + 1)), []);

  const update = (patch: Partial<VoicePrefs>) => {
    const next = { ...prefs, ...patch };
    onChange(next);
    saveVoicePrefs(next);
    voice?.setPrefs(next);
  };

  const supported = browserVoiceAvailable();
  const usingServer = serverAvailable && prefs.source === "server";
  const options = voicesFor(prefs.accent);
  const resolved = resolveVoice(prefs);
  const accentMissing = supported && prefs.accent !== "any" && options.length === 0;

  const preview = async () => {
    if (!voice) return;
    if (previewing) {
      voice.cancel();
      return;
    }
    voice.unlock();
    voice.setPrefs(prefs);
    setPreviewing(true);
    try {
      await voice.speak(SAMPLE); // device voice (the server voice is only synthesised for real interview messages)
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-borderc bg-surface-inset p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-content-primary">Interviewer voice</p>
        <Button type="button" size="sm" variant="secondary" onClick={preview} disabled={!supported || usingServer} title={usingServer ? "The studio voice is heard when the interview starts" : undefined}>
          {previewing ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          {previewing ? "Stop" : "Preview"}
        </Button>
      </div>

      {serverAvailable && (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Voice source">
          {(["server", "browser"] as const).map((src) => (
            <button
              key={src}
              type="button"
              role="radio"
              aria-checked={prefs.source === src}
              onClick={() => update({ source: src })}
              className={`rounded-control border px-3 py-1.5 text-xs font-medium transition-colors ${
                prefs.source === src ? "border-primary bg-primary-soft text-primary-ink" : "border-borderc-strong text-content-secondary hover:border-primary/60"
              }`}
            >
              {src === "server" ? "Studio voice (server)" : "Device voice (choose accent)"}
            </button>
          ))}
        </div>
      )}

      {!usingServer && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor="voice-accent" className="mb-1 block text-[11px] font-medium text-content-muted">
              Accent / language
            </label>
            <Select id="voice-accent" value={prefs.accent} onChange={(e) => update({ accent: e.target.value as VoiceAccent, voiceURI: null })} className="h-9 text-xs">
              {ACCENTS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="voice-name" className="mb-1 block text-[11px] font-medium text-content-muted">
              Voice
            </label>
            <Select
              id="voice-name"
              value={prefs.voiceURI ?? ""}
              onChange={(e) => update({ voiceURI: e.target.value || null })}
              className="h-9 text-xs"
              disabled={!supported || options.length === 0}
            >
              <option value="">{resolved ? `Best match (${resolved.name})` : "Best match"}</option>
              {options.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}

      <div>
        <label htmlFor="voice-rate" className="mb-1 flex items-center justify-between text-[11px] font-medium text-content-muted">
          <span>Speaking speed</span>
          <span className="font-mono text-content-secondary">{prefs.rate.toFixed(2)}×</span>
        </label>
        <input
          id="voice-rate"
          type="range"
          min={0.7}
          max={1.4}
          step={0.05}
          value={prefs.rate}
          onChange={(e) => update({ rate: clampRate(Number(e.target.value)) })}
          className="w-full accent-primary"
        />
      </div>

      <p className="text-[11px] text-content-muted">
        {usingServer
          ? "Ava speaks with the server's studio voice; speed applies to its playback."
          : !supported
            ? "This browser has no speech voices: questions are shown as captions only."
            : accentMissing
              ? `No ${ACCENTS.find((a) => a.id === prefs.accent)?.label} voice is installed on this device, so the closest English voice${resolved ? ` (${resolved.name})` : ""} is used. You can add voices in your system's language settings.`
              : `Voices come from this device. ${resolved ? `Ava will use “${resolved.name}”.` : ""} Your choice is saved in this browser.`}
      </p>
    </div>
  );
}
