import React from "react";
import Link from "next/link";
import { Check, FlaskConical, Rocket, Sparkles } from "lucide-react";
import { PublicFooter, PublicNavbar } from "@/components/layout/PublicChrome";
import { Button } from "@/components/ui/Primitives";

export default function PricingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-surface-canvas text-content-primary">
      <PublicNavbar />

      <main className="flex-1">
        <section className="bg-sky-wash px-4 py-16 sm:px-6 lg:py-20">
          <div className="mx-auto max-w-3xl text-center">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#286FEC]">Workspace Plans</span>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">
              Simple Plans for <span className="font-editorial italic text-[#286FEC]">Candidates &amp; Speech Labs</span>
            </h1>
            <p className="mt-4 text-sm text-content-secondary sm:text-base">
              Run VoxPrep AI self-hosted with your own PostgreSQL database and Groq credentials, or deploy for QA &amp;
              benchmarking teams.
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:pb-20">
          <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-3">
            {/* Starter */}
            <div className="rounded-3xl border border-borderc bg-surface-card shadow-sm">
              <div className="p-8">
                <div className="flex items-center gap-2">
                  <div className="rounded-lg bg-surface-elevated p-1.5 text-[#286FEC]">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <span className="font-semibold">Candidate Starter</span>
                </div>
                <p className="mt-5 text-4xl font-bold tracking-tight">Free</p>
                <p className="mt-2 text-xs leading-relaxed text-content-muted">
                  Everything individual engineers need for resume parsing and mock interview practice.
                </p>
                <Link href="/register" className="mt-6 block">
                  <Button pill variant="secondary" className="w-full">
                    Get Started
                  </Button>
                </Link>
              </div>
              <div className="border-t border-borderc px-8 py-6">
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-content-muted">
                  Included Features
                </p>
                <ul className="space-y-3 text-xs text-content-secondary">
                  {[
                    "Resume upload & skill extraction",
                    "Job description skill-gap analysis",
                    "Microphone WAV mock interviews",
                    "Speaking pace & filler diagnostics",
                  ].map((item) => (
                    <li key={item} className="flex items-center gap-2.5">
                      <Check className="h-4 w-4 shrink-0 text-[#286FEC]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Pro Focal Cobalt Card */}
            <div className="overflow-hidden rounded-3xl border border-[#286FEC]/40 bg-surface-card shadow-xl md:-mt-4">
              <div className="bg-[#286FEC] p-8 text-white">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="rounded-lg bg-white p-1.5 text-[#286FEC]">
                      <Rocket className="h-4 w-4" />
                    </div>
                    <span className="font-semibold">Self-Hosted Pro</span>
                  </div>
                  <span className="rounded-full bg-white px-3 py-0.5 text-[11px] font-semibold text-[#286FEC]">
                    Recommended
                  </span>
                </div>
                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-4xl font-bold tracking-tight">BYO Key</span>
                  <span className="text-xs text-blue-100">/ Groq + Postgres</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-blue-100">
                  Full adaptive follow-ups, Groq report synthesis, and unlimited local or Docker evaluation runs.
                </p>
                <Link href="/register" className="mt-6 block">
                  <button
                    type="button"
                    className="w-full rounded-full bg-white px-4 py-2.5 text-sm font-medium text-[#0d1b3e] transition-opacity hover:opacity-90"
                  >
                    Launch Workspace
                  </button>
                </Link>
              </div>
              <div className="px-8 py-6">
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-content-muted">
                  Everything in Starter, plus
                </p>
                <ul className="space-y-3 text-xs text-content-secondary">
                  {[
                    "Groq LLM grounded question generation",
                    "Adaptive follow-up interview turns",
                    "Downloadable Markdown evaluation reports",
                    "Audio quality & VAD waveform replay",
                    "Historical performance & topic trends",
                  ].map((item) => (
                    <li key={item} className="flex items-center gap-2.5">
                      <Check className="h-4 w-4 shrink-0 text-[#286FEC]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* ML & QA Lab */}
            <div className="rounded-3xl border border-borderc bg-surface-card shadow-sm">
              <div className="p-8">
                <div className="flex items-center gap-2">
                  <div className="rounded-lg bg-surface-elevated p-1.5 text-[#286FEC]">
                    <FlaskConical className="h-4 w-4" />
                  </div>
                  <span className="font-semibold">ML &amp; QA Teams</span>
                </div>
                <p className="mt-5 text-4xl font-bold tracking-tight">Team RBAC</p>
                <p className="mt-2 text-xs leading-relaxed text-content-muted">
                  Built-in Reviewer and Admin workspaces for dataset QA, annotation review, and ASR regression gates.
                </p>
                <Link href="/contact" className="mt-6 block">
                  <Button pill variant="secondary" className="w-full">
                    Contact Team
                  </Button>
                </Link>
              </div>
              <div className="border-t border-borderc px-8 py-6">
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-content-muted">
                  Lab Capabilities
                </p>
                <ul className="space-y-3 text-xs text-content-secondary">
                  {[
                    "Multi-engine ASR A/B experiments",
                    "Paired bootstrap 95% CI regressions",
                    "Timestamped annotation & Cohen's kappa",
                    "QA reviewer assignments & audit logs",
                  ].map((item) => (
                    <li key={item} className="flex items-center gap-2.5">
                      <Check className="h-4 w-4 shrink-0 text-[#286FEC]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
