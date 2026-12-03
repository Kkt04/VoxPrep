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
        {/* Hero Section with Buildify-inspired atmospheric sky wash & interactive role launcher */}
        <section className="bg-sky-wash relative overflow-hidden px-4 pt-14 pb-20 sm:px-6 lg:px-8 lg:pt-20 lg:pb-24">
          <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-borderc bg-surface-card px-4 py-1.5 text-xs font-medium shadow-sm sm:text-sm">
              <Sparkles className="h-3.5 w-3.5 text-[#286FEC]" />
              <span className="font-editorial italic text-content-primary">
                Grounded <span className="text-[#286FEC]">Interview &amp; Speech Intelligence</span>
              </span>
            </div>

            <h1 className="mt-6 text-3xl font-semibold leading-tight tracking-tight text-content-primary sm:text-5xl lg:text-6xl">
              Master Every Interview with{" "}
              <span className="font-editorial italic text-[#286FEC]">Measurable Precision</span>
            </h1>

            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-content-secondary sm:text-base">
              Practice role-specific mock interviews grounded in your resume and job description, capture real-time audio
              for signal &amp; speech diagnostics, and evaluate ASR models with statistical rigor.
            </p>

            {/* Interactive Role / Topic Launcher */}
            <form
              onSubmit={handleLaunch}
              className="mt-8 w-full max-w-3xl rounded-2xl border border-borderc bg-surface-card p-3.5 shadow-md sm:p-4"
            >
              <div className="flex items-start gap-2.5 px-2 pt-1">
                <Mic className="mt-1 h-4 w-4 shrink-0 text-[#286FEC]" />
                <input
                  type="text"
                  value={roleDraft}
                  onChange={(e) => setRoleDraft(e.target.value)}
                  placeholder="Enter your target role or focus topic (e.g. Senior Backend Engineer — FastAPI, PostgreSQL)..."
                  className="w-full bg-transparent py-1 text-sm text-content-primary placeholder:text-content-muted focus:outline-none sm:text-base"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-borderc pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ROLE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRoleDraft(preset)}
                      className="rounded-full border border-borderc bg-surface-inset px-3 py-1 text-[11px] font-medium text-content-secondary transition-colors hover:border-[#286FEC]/50 hover:text-[#286FEC]"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <Button type="submit" pill size="md" className="shrink-0">
                  Start Practicing
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </div>
        </section>

        {/* Buildify-inspired Asymmetric Bento Grid */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <div className="mb-10 text-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#286FEC]">Platform Architecture</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-content-primary sm:text-4xl">
              Built for Candidates, Reviewers &amp; Speech Engineers
            </h2>
          </div>

          <div className="flex flex-col gap-3.5 md:grid md:grid-cols-[290px_1fr_290px] md:grid-rows-[220px_220px]">
            {/* Cell 1: Crisp Surface */}
            <div className="flex min-h-[190px] flex-col justify-between rounded-2xl border border-borderc bg-surface-card p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-3xl font-bold tracking-tight text-[#286FEC]">16 kHz</span>
                <AudioWaveform className="h-5 w-5 text-[#286FEC]" />
              </div>
              <div>
                <p className="text-lg font-semibold text-content-primary">Signal &amp; Speech QA</p>
                <p className="mt-1 text-xs leading-relaxed text-content-muted">
                  Real waveform peaks, energy VAD pauses, clipping, SNR heuristics, speaking pace, and filler detection.
                </p>
              </div>
            </div>

            {/* Cell 2: Deep Midnight Navy (#0d1b3e) */}
            <div className="flex min-h-[190px] flex-col justify-between rounded-2xl bg-[#0d1b3e] p-6 text-white shadow-sm md:col-start-1 md:row-start-2">
              <Command className="h-6 w-6 text-blue-300" />
              <div>
                <p className="text-lg font-semibold">Adaptive Follow-Ups</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  Groq-structured or rubric-grounded follow-up questions triggered automatically when concepts are missed.
                </p>
              </div>
            </div>

            {/* Cell 3: Center Visual Feature Card */}
            <div className="relative flex min-h-[340px] flex-col justify-between overflow-hidden rounded-2xl border border-borderc bg-slate-950 md:col-start-2 md:row-span-2 md:row-start-1 md:min-h-0">
              <img
                src="/images/auth-interview.jpg"
                alt="Candidate practicing in VoxPrep interview room"
                className="absolute inset-0 h-full w-full object-cover object-center"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#090d16] via-[#090d16]/55 to-transparent" />
              <div className="relative z-10 flex items-center justify-between p-6">
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                  Live Capture &amp; Replay
                </span>
              </div>
              <div className="relative z-10 p-6 text-white">
                <p className="text-xl font-semibold">Mock Interviews with Full Replay</p>
                <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
                  <p className="max-w-xs text-xs leading-relaxed text-slate-200">
                    Separate technical evaluation from speech delivery metrics — inspect every turn&apos;s waveform and
                    download Markdown reports.
                  </p>
                  <Link href="/register">
                    <Button pill size="sm">
                      Try Workspace
                    </Button>
                  </Link>
                </div>
              </div>
            </div>

            {/* Cell 4: Ice-Blue Accent Card */}
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 rounded-2xl border border-borderc bg-surface-ice p-6 text-center md:col-start-3 md:row-span-2 md:row-start-1 md:min-h-0">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#286FEC] text-white shadow-md">
                <Zap className="h-8 w-8" />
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
              <div className="rounded-2xl border border-borderc bg-surface-inset p-6">
                <CheckCircle2 className="h-5 w-5 text-[#286FEC]" />
                <h3 className="mt-3 text-base font-semibold">1. Ground in Resume &amp; JD</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-content-muted">
                  Upload PDF, Markdown, or text resumes and analyze target job descriptions to pinpoint matched and
                  missing skills.
                </p>
              </div>
              <div className="rounded-2xl border border-borderc bg-surface-inset p-6">
                <Mic className="h-5 w-5 text-[#286FEC]" />
                <h3 className="mt-3 text-base font-semibold">2. Record &amp; Evaluate Answers</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-content-muted">
                  Answer with your microphone or text while VoxPrep measures speaking pace, fillers, pauses, and concept
                  coverage.
                </p>
              </div>
              <div className="rounded-2xl border border-borderc bg-surface-inset p-6">
                <BarChart3 className="h-5 w-5 text-[#286FEC]" />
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
