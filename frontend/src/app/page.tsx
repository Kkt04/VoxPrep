"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, AudioWaveform, BarChart3, CheckCircle2, Command, Mic, Sparkles, Zap } from "lucide-react";
import { PublicFooter, PublicNavbar } from "@/components/layout/PublicChrome";
import { getDefaultRouteForRole, useAuth } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Primitives";

const ROLE_PRESETS = [
  "Senior Backend Engineer (FastAPI & PostgreSQL)",
  "Speech ML Engineer (ASR & Audio QA)",
  "Full-Stack TypeScript & Next.js Engineer",
];

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [roleDraft, setRoleDraft] = useState("");

  useEffect(() => {
    if (!loading && user) {
      router.replace(getDefaultRouteForRole(user.role));
    }
  }, [loading, user, router]);

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    if (user) {
      router.push("/interviews");
    } else {
      router.push(roleDraft.trim() ? `/register?role=${encodeURIComponent(roleDraft.trim())}` : "/register");
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-surface-canvas text-content-primary">
      <PublicNavbar />

      <main className="flex-1">
        {/* Hero */}
        <section className="border-b border-borderc px-4 pt-14 pb-16 sm:px-6 lg:px-8 lg:pt-20 lg:pb-20">
          <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
            <div className="inline-flex items-center gap-2 rounded-full bg-primary-soft px-3.5 py-1 text-xs font-medium text-primary-ink">
              <Sparkles className="h-3.5 w-3.5" />
              Interview &amp; speech intelligence
            </div>

            <h1 className="mt-5 max-w-3xl text-3xl font-semibold leading-tight tracking-tight text-content-primary sm:text-[2.75rem] sm:leading-[1.15]">
              Practice interviews and see <span className="text-primary-ink">exactly what to improve</span>
            </h1>

            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-content-secondary sm:text-base">
              Practice role-specific mock interviews grounded in your resume and job description, capture real-time audio
              for signal &amp; speech diagnostics, and evaluate ASR models with statistical rigor.
            </p>

            {/* Interactive Role / Topic Launcher */}
            <form
              onSubmit={handleLaunch}
              className="mt-8 w-full max-w-3xl rounded-card border border-borderc-control bg-surface-card p-3.5 shadow-card transition-shadow focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/25 sm:p-4"
            >
              <div className="flex items-start gap-2.5 px-2 pt-1">
                <Mic className="mt-1 h-4 w-4 shrink-0 text-primary-ink" />
                <input
                  type="text"
                  value={roleDraft}
                  onChange={(e) => setRoleDraft(e.target.value)}
                  placeholder="Enter your target role or focus topic (e.g. Senior Backend Engineer — FastAPI, PostgreSQL)..."
                  className="w-full bg-transparent py-1 text-sm text-content-primary placeholder:text-content-faint focus:outline-none sm:text-base"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-borderc pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ROLE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRoleDraft(preset)}
                      className="rounded-md border border-borderc bg-surface-card px-2.5 py-1 text-xs font-medium text-content-secondary transition-colors hover:border-primary/50 hover:bg-primary-soft hover:text-primary-ink"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <Button type="submit" size="md" className="shrink-0">
                  Start practicing
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </div>
        </section>

        {/* Platform overview */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <div className="mb-10 text-center">
            <p className="text-sm font-medium text-primary-ink">What you get</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-content-primary sm:text-3xl">
              Built for candidates, reviewers and speech engineers
            </h2>
          </div>

          <div className="flex flex-col gap-3.5 md:grid md:grid-cols-[290px_1fr_290px] md:grid-rows-[220px_220px]">
            {/* Cell 1: Crisp Surface */}
            <div className="flex min-h-[190px] flex-col justify-between rounded-card border border-borderc bg-surface-card p-6 shadow-card">
              <div className="flex items-center justify-between">
                <span className="text-3xl font-bold tracking-tight text-primary-ink">16 kHz</span>
                <AudioWaveform className="h-5 w-5 text-primary-ink" />
              </div>
              <div>
                <p className="text-lg font-semibold text-content-primary">Signal &amp; Speech QA</p>
                <p className="mt-1 text-xs leading-relaxed text-content-muted">
                  Real waveform peaks, energy VAD pauses, clipping, SNR heuristics, speaking pace, and filler detection.
                </p>
              </div>
            </div>

            {/* Cell 2 */}
            <div className="flex min-h-[190px] flex-col justify-between rounded-card border border-borderc bg-surface-card p-6 shadow-card md:col-start-1 md:row-start-2">
              <Command className="h-5 w-5 text-primary" />
              <div>
                <p className="text-lg font-semibold text-content-primary">Adaptive follow-ups</p>
                <p className="mt-1 text-[0.8125rem] leading-5 text-content-muted">
                  Groq-structured or rubric-grounded follow-up questions triggered automatically when concepts are missed.
                </p>
              </div>
            </div>

            {/* Cell 3 */}
            <div className="flex min-h-[380px] flex-col overflow-hidden rounded-card border border-borderc bg-surface-card shadow-card md:col-start-2 md:row-span-2 md:row-start-1 md:min-h-0">
              <div className="relative min-h-[200px] flex-1">
                <img
                  src="/images/auth-interview.jpg"
                  alt="Candidate practicing in a VoxPrep mock interview"
                  className="absolute inset-0 h-full w-full object-cover object-center"
                />
                <span className="absolute left-4 top-4 rounded-md bg-surface-card/95 px-2.5 py-1 text-xs font-medium text-content-primary shadow-card">
                  Live capture &amp; replay
                </span>
              </div>
              <div className="flex flex-wrap items-end justify-between gap-4 border-t border-borderc p-5">
                <div className="max-w-sm">
                  <p className="text-lg font-semibold text-content-primary">Mock interviews with full replay</p>
                  <p className="mt-1 text-[0.8125rem] leading-5 text-content-muted">
                    Answer content and speech delivery are scored separately. Replay every answer with its waveform and transcript.
                  </p>
                </div>
                <Link href="/register">
                  <Button size="sm">Try the workspace</Button>
                </Link>
              </div>
            </div>

            {/* Cell 4 */}
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 rounded-card border border-primary-tint bg-primary-soft p-6 text-center md:col-start-3 md:row-span-2 md:row-start-1 md:min-h-0">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-card text-primary ring-1 ring-inset ring-primary-tint">
                <Zap className="h-6 w-6" />
              </div>
              <div>
                <p className="text-2xl font-bold tracking-tight text-content-primary">Benchmark</p>
                <p className="mx-auto mt-2 max-w-[210px] text-xs leading-relaxed text-content-secondary">
                  Compare ASR model versions on frozen dataset snapshots with paired bootstrap 95% confidence intervals.
                </p>
              </div>
              <Link href="/about">
                <Button pill variant="secondary" size="sm">
                  Explore Architecture
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* Three-step workflow */}
        <section className="border-t border-borderc bg-surface-card py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="rounded-card border border-borderc bg-surface-inset p-6">
                <CheckCircle2 className="h-5 w-5 text-primary-ink" />
                <h3 className="mt-3 text-base font-semibold">1. Ground in Resume &amp; JD</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-content-muted">
                  Upload PDF, Markdown, or text resumes and analyze target job descriptions to pinpoint matched and
                  missing skills.
                </p>
              </div>
              <div className="rounded-card border border-borderc bg-surface-inset p-6">
                <Mic className="h-5 w-5 text-primary-ink" />
                <h3 className="mt-3 text-base font-semibold">2. Record &amp; Evaluate Answers</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-content-muted">
                  Answer with your microphone or text while VoxPrep measures speaking pace, fillers, pauses, and concept
                  coverage.
                </p>
              </div>
              <div className="rounded-card border border-borderc bg-surface-inset p-6">
                <BarChart3 className="h-5 w-5 text-primary-ink" />
                <h3 className="mt-3 text-base font-semibold">3. Track Real Progression</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-content-muted">
                  Review database-backed score trends, skill-gap recommendations, and reviewer QA feedback in one
                  workspace.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
