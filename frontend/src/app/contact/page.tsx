"use client";

import React, { useState } from "react";
import { Clock, Mail, Send } from "lucide-react";
import { PublicFooter, PublicNavbar } from "@/components/layout/PublicChrome";
import { useToast } from "@/components/providers/ToastProvider";
import { Button, Input, Textarea } from "@/components/ui/Primitives";

export default function ContactPage() {
  const { toast } = useToast();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !email.includes("@") || message.trim().length < 10) {
      toast("error", "Incomplete message", "Please provide your name, a valid email, and a message.");
      return;
    }
    setSent(true);
    toast("success", "Inquiry prepared", "Opened your inquiry summary—or email support@voxprep.ai directly.");
  };

  return (
    <div className="flex min-h-screen flex-col bg-surface-canvas text-content-primary">
      <PublicNavbar />

      <main className="bg-sky-wash flex flex-1 items-center justify-center px-4 py-14 sm:px-6">
        <div className="w-full max-w-5xl overflow-hidden rounded-3xl border border-borderc bg-surface-card shadow-md">
          <div className="grid grid-cols-1 md:grid-cols-2">
            <div className="flex flex-col justify-center border-b border-borderc p-8 md:border-r md:border-b-0 md:p-12">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#286FEC]">Contact us</span>
              <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
                We&apos;re here <span className="font-editorial italic text-[#286FEC]">to help</span>
              </h1>
              <p className="mt-3 max-w-sm text-sm leading-relaxed text-content-secondary">
                Questions about deploying VoxPrep AI with PostgreSQL, configuring Groq models, or setting up ASR
                evaluation pipelines? Reach out anytime.
              </p>

              <div className="mt-8 space-y-4 text-sm text-content-secondary">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#286FEC] text-white">
                    <Mail className="h-4 w-4" />
                  </span>
                  <span>support@voxprep.ai</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#286FEC] text-white">
                    <Clock className="h-4 w-4" />
                  </span>
                  <span>Monday – Friday, 9 AM – 6 PM</span>
                </div>
              </div>
            </div>

            <div className="p-8 md:p-12">
              <h2 className="text-xl font-semibold text-content-primary">Let&apos;s talk</h2>
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">First name</label>
                    <Input
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="First name"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-content-secondary">Last name</label>
                    <Input
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Last name"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-content-secondary">Email</label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-content-secondary">Message</label>
                  <Textarea
                    rows={4}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Tell us about your team or deployment setup..."
                    required
                  />
                </div>
                {sent && (
                  <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-600 dark:text-emerald-400">
                    Thank you, {firstName}. Your message details are ready—you can also write directly to
                    support@voxprep.ai.
                  </p>
                )}
                <Button type="submit" pill size="lg" className="w-full">
                  <Send className="h-4 w-4" />
                  Send Message
                </Button>
              </form>
            </div>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
