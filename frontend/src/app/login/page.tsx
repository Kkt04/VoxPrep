"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import { AuthSplitLayout } from "@/components/auth/AuthSplitLayout";
import { getDefaultRouteForRole, useAuth } from "@/components/providers/AuthProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge, Button, Input, Skeleton } from "@/components/ui/Primitives";
import { authApi } from "@/lib/api/modules";

const IS_DEV = process.env.NODE_ENV !== "production";

interface DemoAccount {
  role: "candidate" | "reviewer" | "admin";
  name: string;
  email: string;
  password: string;
}

export default function LoginPage() {
  const { user, loading, login } = useAuth();
  const { toast } = useToast();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [demoOpen, setDemoOpen] = useState(false);

  useEffect(() => {
    if (!loading && user) {
      router.replace(getDefaultRouteForRole(user.role));
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!IS_DEV) return;
    authApi
      .demoAccounts()
      .then((res) => {
        if (res.enabled && Array.isArray(res.accounts)) {
          setDemoAccounts(res.accounts);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }
    setSubmitting(true);
    try {
      const authed = await login(trimmed, password, rememberMe);
      toast("success", "Welcome back", `Signed in as ${authed.name} (${authed.role}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid email or password.");
    } finally {
      setSubmitting(false);
    }
  };

  const applyDemoAccount = (acct: DemoAccount) => {
    setError(null);
    setEmail(acct.email);
    setPassword(acct.password);
    toast("info", "Demo credentials filled", `Review ${acct.role} credentials and click Sign in.`);
  };

  if (loading || user) {
    return (
      <AuthSplitLayout>
        <div className="space-y-4">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </AuthSplitLayout>
    );
  }

  return (
    <AuthSplitLayout>
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-content-primary">
          Welcome <span className="text-primary-ink">back</span>
        </h2>
        <p className="mt-1.5 text-sm text-content-secondary">
          Sign in to access your interviews, speech diagnostics, and evaluation workspace.
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4" noValidate>
          <div>
            <label htmlFor="login-email" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Email address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-content-muted" />
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 pl-10"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-content-secondary">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-content-muted" />
              <Input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 pl-10 pr-10"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-borderc-control p-1 text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-content-secondary">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-borderc accent-primary"
              />
              <span>Remember me for 7 days</span>
            </label>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            >
              {error}
            </div>
          )}

          <Button type="submit" pill size="lg" loading={submitting} className="w-full">
            Sign in
          </Button>
        </form>

        <p className="mt-6 text-center text-xs text-content-muted">
          Don&apos;t have an account?{" "}
          <Link href="/register" className="font-medium text-primary-ink hover:underline">
            Create a new account
          </Link>
        </p>

        {IS_DEV && demoAccounts.length > 0 && (
          <div className="mt-7 overflow-hidden rounded-card border border-borderc bg-surface-card shadow-card">
            <button
              type="button"
              onClick={() => setDemoOpen((o) => !o)}
              className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-surface-elevated/60"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 text-primary-ink" />
                <span className="text-xs font-semibold text-content-primary">Local Demo Accounts</span>
                <Badge tone="warning">Dev only</Badge>
              </div>
              {demoOpen ? (
                <ChevronUp className="h-4 w-4 text-content-muted" />
              ) : (
                <ChevronDown className="h-4 w-4 text-content-muted" />
              )}
            </button>

            {demoOpen && (
              <div className="space-y-2.5 border-t border-borderc px-4 py-3.5">
                <p className="flex items-center gap-1.5 text-[11px] text-content-muted">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success-ink" />
                  Select a seeded local account to pre-fill credentials, then click Sign in.
                </p>
                <div className="space-y-2">
                  {demoAccounts.map((acct) => (
                    <div
                      key={acct.email}
                      className="flex items-center justify-between gap-2 rounded-xl border border-borderc bg-surface-inset px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Badge
                            tone={acct.role === "admin" ? "accent" : acct.role === "reviewer" ? "success" : "neutral"}
                          >
                            {acct.role}
                          </Badge>
                          <span className="truncate text-xs font-medium text-content-primary">{acct.name}</span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-content-muted">{acct.email}</p>
                      </div>
                      <Button
                        type="button"
                        pill
                        variant="secondary"
                        size="sm"
                        onClick={() => applyDemoAccount(acct)}
                        className="shrink-0"
                      >
                        Use demo account
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </AuthSplitLayout>
  );
}
