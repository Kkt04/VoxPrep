import React from "react";
import Link from "next/link";
import { AudioWaveform, Database, FlaskConical, ShieldCheck } from "lucide-react";
import { PublicFooter, PublicNavbar } from "@/components/layout/PublicChrome";
import { Button, Card } from "@/components/ui/Primitives";

export default function AboutPage() {
  const pillars = [
    {
      icon: AudioWaveform,
      title: "Signal-Level Speech Diagnostics",
      body: "Audio metrics are computed directly from decoded PCM waveforms using Librosa and SoundFile: RMS dBFS, percentile SNR heuristics, energy VAD segments, clipping, and digital dropouts.",
    },
    {
      icon: FlaskConical,
      title: "Reproducible ASR Evaluation",
      body: "Experiments freeze dataset version snapshots and model configs so A/B comparisons run on identical audio. Paired bootstrap 95% confidence intervals prevent noisy regression alerts.",
    },
    {
      icon: Database,
      title: "Strict Grounding & Zero Fake Metrics",
      body: "Candidate dashboards aggregate real PostgreSQL/SQLAlchemy records. Transcription accuracy (WER/CER) is never computed without a verified reference transcript.",
    },
    {
      icon: ShieldCheck,
      title: "Role-Based Governance & Audit Trail",
      body: "Candidate, Reviewer, and Admin permissions are enforced server-side with PBKDF2 password hashing, JWT tokens, cross-user resource isolation, and persistent audit logs.",
    },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-surface-canvas text-content-primary">
      <PublicNavbar />

      <main className="flex-1">
        <section className="px-4 py-16 sm:px-6 lg:py-20">
          <div className="mx-auto max-w-3xl text-center">
            <span className="text-xs font-semibold text-primary-ink">About VoxPrep AI</span>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">
              Built for <span className="text-primary-ink">Honest, Measurable</span> Preparation
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-content-secondary sm:text-base">
              VoxPrep AI combines structured technical interview practice with transparent speech signal analysis and ML
              evaluation tooling—without fabricated scores or black-box gimmicks.
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {pillars.map((p) => {
              const Icon = p.icon;
              return (
                <Card key={p.title} className="p-6">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary-ink">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-base font-semibold text-content-primary">{p.title}</h2>
                  <p className="mt-2 text-xs leading-relaxed text-content-secondary">{p.body}</p>
                </Card>
              );
            })}
          </div>

          <div className="mt-12 rounded-card border border-primary-tint bg-primary-soft p-8 text-center sm:p-10">
            <h2 className="text-xl font-semibold tracking-tight text-content-primary sm:text-2xl">Ready to evaluate your interview readiness?</h2>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-content-secondary">
              Create a candidate workspace to upload your resume, analyze target roles, and record your first mock
              interview.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link href="/register">
                <Button pill size="lg">
                  Create Account
                </Button>
              </Link>
              <Link href="/contact">
                <Button pill variant="secondary" size="lg">
                  Contact Team
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
