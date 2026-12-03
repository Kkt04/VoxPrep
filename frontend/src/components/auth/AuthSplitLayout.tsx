"use client";

import React from "react";
import Link from "next/link";
import { Activity, ArrowLeft, AudioWaveform, BarChart3, Mic, Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";

export function AuthSplitLayout({ children }: { children: React.ReactNode }) {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="grid min-h-screen w-full grid-cols-1 overflow-x-hidden bg-surface-canvas text-content-primary lg:grid-cols-2">
      {/* Left Side: Visual & Product Branding (~50% on desktop, compact on mobile/tablet) */}
      <div className="relative flex min-h-[240px] flex-col justify-between overflow-hidden bg-[#0d1b3e] p-6 text-white sm:min-h-[300px] sm:p-8 lg:min-h-screen lg:p-12">
        <img
          src="/images/auth-interview.jpg"
          alt="Candidate practicing a technical interview with studio microphone and laptop"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#091229] via-[#0d1b3e]/75 to-[#0d1b3e]/35" />
        <div className="absolute inset-0 bg-[#286FEC]/15" />

        {/* Top Branding */}
        <div className="relative z-10 flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2.5 text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#286FEC] shadow-md">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <span className="block text-sm font-semibold tracking-tight">VoxPrep AI</span>
              <span className="block text-[10px] font-medium uppercase tracking-wider text-blue-200">
                Interview Intelligence
              </span>
            </div>
          </Link>
        </div>

        {/* Bottom Headline & Highlights */}
        <div className="relative z-10 mt-8 max-w-lg lg:mt-0">
          <h1 className="text-xl font-semibold leading-snug tracking-tight text-white sm:text-2xl lg:text-3xl">
            Your Next Opportunity Starts With{" "}
            <span className="font-editorial italic text-blue-300">Better Preparation.</span>
          </h1>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-200 sm:text-sm">
            Practice smarter, improve your communication, and build confidence with AI-powered mock interviews and
            speech intelligence.
          </p>

          <ul className="mt-5 hidden space-y-2.5 border-t border-white/15 pt-5 text-xs text-slate-200 sm:block">
            <li className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#286FEC]/30 text-blue-200">
                <Mic className="h-3.5 w-3.5" />
              </span>
              <span>AI-powered mock interviews grounded in your resume &amp; target role</span>
            </li>
            <li className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#286FEC]/30 text-blue-200">
                <BarChart3 className="h-3.5 w-3.5" />
              </span>
              <span>Personalized performance insights &amp; skill-gap diagnostics</span>
            </li>
            <li className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#286FEC]/30 text-blue-200">
                <AudioWaveform className="h-3.5 w-3.5" />
              </span>
              <span>Speech intelligence, signal quality &amp; speaking pace analytics</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Right Side: Clean Authentication Form */}
      <div className="flex flex-col justify-between px-5 py-6 sm:px-10 sm:py-8 lg:px-14 lg:py-10">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-borderc bg-surface-card px-3 py-1.5 text-xs font-medium text-content-secondary transition-colors hover:text-[#286FEC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Home
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-1.5 rounded-full border border-borderc bg-surface-card px-3 py-1.5 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary"
            aria-label="Toggle color theme"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
        </div>

        <div className="mx-auto my-auto w-full max-w-[420px] py-8">{children}</div>

        <p className="text-center text-[11px] text-content-muted">
          VoxPrep AI &middot; Speech Evaluation &amp; Interview Readiness
        </p>
      </div>
    </div>
  );
}
