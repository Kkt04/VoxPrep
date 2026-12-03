"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowRight, AudioWaveform, BarChart3, Mic } from "lucide-react";
import { getDefaultRouteForRole, useAuth } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Primitives";

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      router.replace(getDefaultRouteForRole(user.role));
    }
  }, [loading, user, router]);

  return (
    <div className="flex min-h-screen flex-col bg-surface-canvas text-content-primary">
      <header className="border-b border-borderc bg-surface-card">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Activity className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight">VoxPrep AI</span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/login">
              <Button variant="ghost" size="sm">
                Sign in
              </Button>
            </Link>
            <Link href="/register">
              <Button size="sm">Create account</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
            Interview Intelligence &amp; Speech Evaluation
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-content-primary sm:text-4xl">
            Practice technical interviews with real speech signal diagnostics and grounded evaluation.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-content-secondary sm:text-base">
            Upload your resume and target job description, run microphone-recorded mock interviews with adaptive follow-ups,
            inspect speaking pace, filler words, and audio quality, and benchmark ASR models with statistical rigor.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link href="/register">
              <Button size="lg">
                Get started
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/login">
              <Button variant="secondary" size="lg">
                Sign in to workspace
              </Button>
            </Link>
          </div>
        </div>

        <div className="mt-14 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-borderc bg-surface-card p-5">
            <Mic className="h-5 w-5 text-indigo-400" />
            <h2 className="mt-3 text-sm font-semibold">Grounded Mock Interviews</h2>
            <p className="mt-1 text-xs leading-relaxed text-content-muted">
              Questions tied directly to your resume and job description, with real-time WAV capture and adaptive follow-ups.
            </p>
          </div>
          <div className="rounded-xl border border-borderc bg-surface-card p-5">
            <AudioWaveform className="h-5 w-5 text-emerald-400" />
            <h2 className="mt-3 text-sm font-semibold">Signal-Level Speech Analytics</h2>
            <p className="mt-1 text-xs leading-relaxed text-content-muted">
              Waveform peaks, energy VAD pause detection, SNR heuristic, clipping alerts, speaking pace, and filler tracking.
            </p>
          </div>
          <div className="rounded-xl border border-borderc bg-surface-card p-5">
            <BarChart3 className="h-5 w-5 text-amber-400" />
            <h2 className="mt-3 text-sm font-semibold">Candidate &amp; ASR Evaluation</h2>
            <p className="mt-1 text-xs leading-relaxed text-content-muted">
              Database-backed score trends, skill-gap diagnostics, WER/CER model comparisons, and bootstrap regression gates.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
