"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BarChart3, CheckCircle2, FileSearch, Lock, Mic, ScanSearch, ShieldCheck, UserCheck } from "lucide-react";
import { Faq, Reveal } from "@/components/landing/Interactive";
import { LiveInterviewDemo } from "@/components/landing/LiveInterviewDemo";
import { FlightPath, FlipCards, HandNote, Integrations, LiveComposer, Scribble } from "@/components/landing/Notebook";
import { PublicFooter, PublicNavbar } from "@/components/layout/PublicChrome";
import { getDefaultRouteForRole, useAuth } from "@/components/providers/AuthProvider";
import { Button, ButtonLink } from "@/components/ui/Primitives";
import { cn } from "@/lib/utils";

const ROLE_PRESETS = ["Backend Developer", "Frontend Developer", "AI/ML Engineer", "Data Scientist"];

const FACTS = [
  { value: "8", label: "interview modes you can combine" },
  { value: "8", label: "rubric dimensions per answer" },
  { value: "2", label: "independent ASR engines" },
  { value: "0", label: "fabricated metrics" },
];

const STEPS = [
  { icon: ScanSearch, title: "Take the readiness check", body: "A 5-minute diagnostic separates what you know from what you think you know." },
  { icon: FileSearch, title: "Ground it in your resume", body: "Upload your resume and a job description. Questions probe your real claims and gaps." },
  { icon: Mic, title: "Answer out loud", body: "Record in the browser. Adaptive follow-ups dig into whatever your answer missed." },
  { icon: BarChart3, title: "Improve with evidence", body: "Replay answers, read quoted feedback, and follow a plan built from your weak spots." },
];

const TRUST: Array<[React.ComponentType<{ className?: string; strokeWidth?: number }>, string, string]> = [
  [ShieldCheck, "Evidence-checked AI", "Feedback quotes are verified against your transcript; invented quotes are dropped."],
  [UserCheck, "Self-rating ≠ skill", "Confidence ratings are stored apart from objectively scored answers."],
  [ScanSearch, "Verified WER only", "Transcription accuracy needs a human-verified reference, never another model's guess."],
  [Lock, "Your data, your database", "Self-hosted PostgreSQL; recordings are served only to you and reviewers you allow."],
];

function SectionHead({ eyebrow, title, children, center }: { eyebrow: string; title: React.ReactNode; children?: React.ReactNode; center?: boolean }) {
  return (
    <Reveal className={cn(center && "text-center")}>
      <p className="font-hand text-2xl leading-none text-primary-ink">{eyebrow}</p>
      <h2 className={cn("mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-content-primary sm:text-4xl", center && "mx-auto")}>{title}</h2>
      {children && <p className={cn("mt-3 max-w-2xl text-base leading-7 text-content-secondary", center && "mx-auto")}>{children}</p>}
    </Reveal>
  );
}

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [roleDraft, setRoleDraft] = useState("");

  useEffect(() => {
    if (!loading && user) router.replace(getDefaultRouteForRole(user.role));
  }, [loading, user, router]);

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    if (user) router.push("/interviews");
    else router.push(roleDraft.trim() ? `/register?role=${encodeURIComponent(roleDraft.trim())}` : "/register");
  };

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-surface-canvas text-content-primary">
      <PublicNavbar />

      <main className="flex-1">
        {/* Hero: notebook page */}
        <section className="paper-dots relative isolate">
          <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-40 bg-gradient-to-b from-transparent to-surface-canvas" />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-14 lg:px-8 lg:pb-28 lg:pt-20">
            <div>
              <Reveal>
                <HandNote className="-rotate-2 text-2xl">your interview, annotated ↘</HandNote>
              </Reveal>
              <Reveal delay={80}>
                <h1 className="mt-3 text-[2.35rem] font-semibold leading-[1.08] tracking-tight text-content-primary sm:text-5xl lg:text-[3.4rem]">
                  Practice out loud.
                  <br />
                  Get notes that{" "}
                  <span className="relative inline-block whitespace-nowrap text-primary-ink">
                    matter.
                    <Scribble className="absolute -bottom-2 left-0 h-3.5 w-full text-primary/60 sm:-bottom-3 sm:h-4" />
                  </span>
                </h1>
              </Reveal>
              <Reveal delay={160}>
                <p className="mt-6 max-w-xl text-base leading-7 text-content-secondary">
                  Voice mock interviews grounded in your resume and target job. Every answer gets margin notes that quote what
                  you actually said, and your delivery (pace, pauses, filler words) is measured separately.
                </p>
              </Reveal>

              <Reveal delay={240}>
                <form onSubmit={handleLaunch} className="mt-7 max-w-xl">
                  <label htmlFor="hero-role" className="text-xs font-medium text-content-muted">
                    What role are you preparing for?
                  </label>
                  <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                    <input
                      id="hero-role"
                      value={roleDraft}
                      onChange={(e) => setRoleDraft(e.target.value)}
                      placeholder="e.g. Backend Developer"
                      className="h-11 w-full rounded-control border border-borderc-control bg-surface-card px-3.5 text-sm text-content-primary transition-[border-color,box-shadow] placeholder:text-content-faint focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/25"
                    />
                    <Button type="submit" size="lg">
                      Start practicing free
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {ROLE_PRESETS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRoleDraft(r)}
                        aria-pressed={roleDraft === r}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
                          roleDraft === r
                            ? "border-primary/70 bg-primary-soft text-primary-ink"
                            : "border-borderc-control bg-surface-card text-content-secondary hover:text-content-primary"
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </form>
              </Reveal>

              <Reveal delay={320}>
                <p className="mt-6 inline-flex items-center gap-1.5 text-xs text-content-muted">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" /> Free and self-hosted · no API key required to start
                </p>
              </Reveal>
            </div>

            <Reveal delay={200} className="relative">
              <HandNote className="absolute -top-9 right-4 hidden rotate-3 text-xl sm:block" delay={900}>
                try it, type below ↓
              </HandNote>
              <LiveComposer />
            </Reveal>
          </div>
        </section>

        {/* Facts */}
        <section aria-label="Product facts" className="border-y border-borderc bg-surface-card">
          <div className="mx-auto grid max-w-6xl grid-cols-2 px-4 sm:px-6 lg:grid-cols-4 lg:divide-x lg:divide-borderc lg:px-8">
            {FACTS.map((f, i) => (
              <Reveal key={f.label} delay={i * 70} className="px-2 py-7 lg:px-8">
                <p className="font-hand text-5xl font-bold leading-none text-primary-ink">{f.value}</p>
                <p className="mt-1.5 text-sm leading-5 text-content-muted">{f.label}</p>
              </Reveal>
            ))}
          </div>
        </section>

        {/* How it works: flight path */}
        <section id="how" className="scroll-mt-24 px-4 py-20 sm:px-6 lg:px-8 lg:py-28">
          <div className="mx-auto max-w-6xl">
            <SectionHead eyebrow="how it works" title="From first diagnostic to a confident final round" />
            <div className="mt-12">
              <FlightPath steps={STEPS} />
            </div>
          </div>
        </section>

        {/* Modes: flip cards */}
        <section id="modes" className="paper-dots scroll-mt-24 border-y border-borderc px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="mx-auto max-w-6xl">
            <SectionHead eyebrow="interview modes" title="Eight ways to be interviewed. Mix them like the real thing.">
              Flip a card to see the kind of question each mode asks and what it grades.
            </SectionHead>
            <Reveal delay={120} className="mt-10">
              <FlipCards />
            </Reveal>
          </div>
        </section>

        {/* Full evaluation */}
        <section id="features" className="scroll-mt-24 px-4 py-20 sm:px-6 lg:px-8 lg:py-28">
          <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div>
              <SectionHead eyebrow="after you answer" title="Margin notes become a full evaluation">
                Content is scored on eight rubric dimensions with quotes from your transcript. Delivery is measured from the audio
                signal. Then replay any answer, and get a plan that targets what you missed.
              </SectionHead>
              <Reveal delay={120}>
                <ul className="mt-6 space-y-3">
                  {[
                    "Covered vs. missing concepts, never guessed",
                    "Adaptive follow-up on whatever you skipped",
                    "Replay studio with click-to-seek transcript",
                    "A preparation plan rebuilt from your weak spots",
                  ].map((t) => (
                    <li key={t} className="flex items-start gap-2.5 text-sm text-content-secondary">
                      <span className="font-hand text-xl leading-none text-success-ink">✓</span>
                      {t}
                    </li>
                  ))}
                </ul>
              </Reveal>
            </div>
            <Reveal delay={160}>
              <LiveInterviewDemo />
            </Reveal>
          </div>
        </section>

        {/* Integrations */}
        <section className="border-y border-borderc bg-surface-card px-4 py-16 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <SectionHead center eyebrow="under the hood" title="Real engines, not a black box" />
            <Reveal delay={100} className="mt-10">
              <Integrations />
            </Reveal>
          </div>
        </section>

        {/* Trust */}
        <section id="trust" className="scroll-mt-24 px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-center">
            <div>
              <SectionHead eyebrow="built to be trusted" title="Honest numbers, or no numbers">
                Interview prep only helps if the feedback is real. VoxPrep refuses to show a metric it can&apos;t back up.
              </SectionHead>
              <Reveal delay={120}>
                <ButtonLink href="/about" variant="secondary" className="mt-6">
                  Read about the approach
                </ButtonLink>
              </Reveal>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {TRUST.map(([Icon, title, body], i) => (
                <Reveal key={title} delay={i * 80}>
                  <div className="h-full rounded-[14px] border-2 border-borderc-control bg-surface-card p-5" style={{ rotate: `${[-0.6, 0.5, 0.4, -0.5][i]}deg` }}>
                    <Icon className="h-6 w-6 text-primary" strokeWidth={1.6} />
                    <p className="mt-3 text-sm font-semibold text-content-primary">{title}</p>
                    <p className="mt-1 text-[0.8125rem] leading-5 text-content-secondary">{body}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="paper-dots scroll-mt-24 border-t border-borderc px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <SectionHead eyebrow="faq" title="Questions, answered">
              Still curious?{" "}
              <a href="/contact" className="font-medium text-primary-ink underline-offset-2 hover:underline">
                Contact us
              </a>
              .
            </SectionHead>
            <Reveal delay={100}>
              <Faq />
            </Reveal>
          </div>
        </section>

        {/* CTA */}
        <section className="px-4 py-20 sm:px-6 lg:px-8">
          <Reveal className="mx-auto max-w-4xl">
            <div className="relative rounded-[22px] border-2 border-dashed border-primary/50 bg-primary-soft px-6 py-14 text-center sm:px-12">
              <HandNote className="absolute -top-5 left-8 -rotate-3 rounded-md bg-surface-canvas px-2 text-2xl">ready?</HandNote>
              <h2 className="mx-auto max-w-2xl text-3xl font-semibold tracking-tight text-content-primary sm:text-4xl">
                Your next interview is a{" "}
                <span className="relative inline-block">
                  rehearsal
                  <Scribble className="absolute -bottom-2 left-0 h-3 w-full text-primary/60" />
                </span>{" "}
                away
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-base leading-7 text-content-secondary">
                Create a free workspace, take the readiness check, and record your first answer in minutes.
              </p>
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                <ButtonLink href="/register" size="lg">
                  Get started free <ArrowRight className="h-4 w-4" />
                </ButtonLink>
                <ButtonLink href="/login" size="lg" variant="secondary">
                  Sign in
                </ButtonLink>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
