"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, AudioWaveform, BarChart3, ListChecks } from "lucide-react";
import { Logo } from "@/components/layout/AppShell";
import { ThemeToggle } from "@/components/providers/ThemeProvider";

const POINTS = [
  {
    icon: ListChecks,
    title: "Evidence-based feedback",
    body: "Every score cites what you actually said, plus the concepts you missed.",
  },
  {
    icon: AudioWaveform,
    title: "Delivery, measured separately",
    body: "Pace, pauses, filler words and audio quality, kept apart from answer content.",
  },
  {
    icon: BarChart3,
    title: "Progress you can trust",
    body: "Trends and comparisons built only from your real interview results.",
  },
];

export function AuthSplitLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen w-full grid-cols-1 bg-surface-canvas text-content-primary lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Product panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-borderc bg-primary-soft/60 px-10 py-10 lg:flex xl:px-14">
        <Link href="/" className="w-fit rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
          <Logo />
        </Link>

        <div className="max-w-md">
          <p className="text-sm font-medium text-primary-ink">Interview & speech intelligence</p>
          <h1 className="mt-2 text-[1.75rem] font-semibold leading-tight tracking-tight text-content-primary">
            Practice the interview. Understand exactly what to improve.
          </h1>
          <ul className="mt-8 space-y-5">
            {POINTS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-card text-primary ring-1 ring-inset ring-primary-tint">
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-content-primary">{title}</p>
                  <p className="mt-0.5 text-[0.8125rem] leading-5 text-content-secondary">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-content-muted">VoxPrep AI · mock interviews, speech analytics and ASR evaluation</p>
      </aside>

      {/* Form */}
      <main className="flex flex-col px-5 py-6 sm:px-10 sm:py-8 lg:px-16">
        <div className="flex items-center justify-between">
          <Link href="/" className="lg:hidden" aria-label="VoxPrep home">
            <Logo />
          </Link>
          <div className="ml-auto flex items-center gap-2">
          <ThemeToggle withLabel />
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>
          </div>
        </div>
        <div className="mx-auto my-auto w-full max-w-[400px] py-10">{children}</div>
      </main>
    </div>
  );
}
