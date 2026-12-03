"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, AudioWaveform, BarChart3, ListChecks } from "lucide-react";
import { Logo } from "@/components/layout/AppShell";
import { ThemeToggle } from "@/components/providers/ThemeProvider";
// Static import: Next.js generates a blur placeholder at build time, so the panel is never blank while loading.
import authImage from "../../../public/images/auth-interview.jpg";

const POINTS = [
  { icon: ListChecks, title: "Evidence-based feedback", body: "Every score cites what you actually said, plus the concepts you missed." },
  { icon: AudioWaveform, title: "Delivery, measured separately", body: "Pace, pauses, filler words and audio quality, kept apart from answer content." },
  { icon: BarChart3, title: "Progress you can trust", body: "Trends and comparisons built only from your real interview results." },
];

export function AuthSplitLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen w-full grid-cols-1 bg-surface-canvas text-content-primary lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Product panel with photo */}
      <aside className="relative hidden overflow-hidden border-r border-borderc lg:block">
        <Image
          src={authImage}
          alt="Candidate practicing a mock interview with a studio microphone"
          placeholder="blur"
          priority
          fill
          sizes="(min-width: 1024px) 48vw, 0px"
          className="object-cover object-center"
        />
        {/* Theme-aware scrim keeps text readable in light and dark mode */}
        <div className="absolute inset-0 bg-gradient-to-t from-surface-canvas via-surface-canvas/70 to-surface-canvas/5" />
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-surface-canvas/70 to-transparent" />

        <div className="relative flex h-full flex-col justify-between px-10 py-10 xl:px-14">
          <Link href="/" className="w-fit rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <Logo />
          </Link>

          <div className="max-w-md rounded-card border border-borderc bg-surface-card/95 p-6 shadow-pop">
            <p className="text-sm font-medium text-primary-ink">Interview & speech intelligence</p>
            <h1 className="mt-2 text-[1.625rem] font-semibold leading-tight tracking-tight text-content-primary">
              Practice the interview. Understand exactly what to improve.
            </h1>
            <ul className="mt-6 space-y-4">
              {POINTS.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-3.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary ring-1 ring-inset ring-primary-tint">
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
        </div>
      </aside>

      {/* Form */}
      <main className="flex flex-col px-5 py-6 sm:px-10 sm:py-8 lg:px-16">
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="lg:hidden" aria-label="VoxPrep home">
            <Logo />
          </Link>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle withLabel />
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to home
            </Link>
          </div>
        </div>

        {/* Compact photo banner on small screens */}
        <div className="relative mt-6 h-36 overflow-hidden rounded-card border border-borderc lg:hidden">
          <Image src={authImage} alt="" aria-hidden placeholder="blur" priority fill sizes="100vw" className="object-cover object-[center_30%]" />
          <div className="absolute inset-0 bg-gradient-to-t from-surface-canvas/90 to-transparent" />
          <p className="absolute bottom-3 left-4 right-4 text-sm font-semibold text-content-primary">
            Practice the interview. Understand exactly what to improve.
          </p>
        </div>

        <div className="mx-auto my-auto w-full max-w-[400px] py-10">{children}</div>
      </main>
    </div>
  );
}
