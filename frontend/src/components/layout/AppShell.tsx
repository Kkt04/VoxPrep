"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AudioWaveform,
  BookOpen,
  Bot,
  CalendarCheck,
  ClipboardCheck,
  EyeOff,
  FileSearch,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  TrendingUp,
  UserCircle2,
  Video,
  X,
} from "lucide-react";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { useAuth } from "@/components/providers/AuthProvider";
import { ThemeToggle } from "@/components/providers/ThemeProvider";
import { Button, Skeleton } from "@/components/ui/Primitives";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  roles?: Array<"candidate" | "reviewer" | "admin">;
  badge?: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: "Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/workspace/assessment", label: "Readiness Assessment", icon: ClipboardCheck },
      { href: "/workspace/profile", label: "Profile, Resume & JD", icon: UserCircle2 },
      { href: "/workspace/claims", label: "Resume Claims", icon: FileSearch },
      { href: "/interviews/video", label: "AI Video Interview", icon: Video, badge: "Live" },
      { href: "/interviews", label: "Mock Interviews", icon: Mic },
      { href: "/workspace/question-bank", label: "Question Bank", icon: BookOpen },
      { href: "/workspace/plan", label: "Preparation Plan", icon: CalendarCheck },
      { href: "/workspace/progress", label: "My Progress", icon: TrendingUp },
    ],
  },
  {
    title: "Speech Intelligence",
    items: [{ href: "/speech-lab", label: "Speech & Audio QA", icon: AudioWaveform }],
  },
  {
    title: "ML Evaluation Lab",
    items: [
      { href: "/ml-lab", label: "Models & Experiments", icon: FlaskConical, roles: ["reviewer", "admin"] },
      { href: "/ml-lab/blind-eval", label: "Blind A/B Review", icon: EyeOff, roles: ["reviewer", "admin"] },
      { href: "/ml-lab/interviewer-qa", label: "Interviewer QA", icon: Bot, roles: ["reviewer", "admin"] },
    ],
  },
  {
    title: "Administration",
    items: [{ href: "/admin", label: "Reports & Admin", icon: ShieldCheck, roles: ["reviewer", "admin"] }],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/workspace/assessment": "Readiness Assessment",
  "/workspace/claims": "Resume Claims",
  "/workspace/plan": "Preparation Plan",
  "/workspace/progress": "My Progress",
  "/interviews/video": "AI Video Interview",
  "/interviews": "Mock Interviews",
  "/workspace/profile": "Profile, Resume & JD",
  "/workspace/question-bank": "Question Bank",
  "/speech-lab": "Speech & Audio QA",
  "/ml-lab/blind-eval": "Blind A/B Review",
  "/ml-lab/interviewer-qa": "Interviewer QA",
  "/ml-lab": "ML Evaluation Lab",
  "/admin": "Reports & Administration",
};

const ALL_HREFS = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));

/** Longest nav href that matches the current path, so nested routes highlight only their own item. */
function activeHref(pathname: string): string | undefined {
  return ALL_HREFS.filter((h) => pathname === h || pathname.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-brand-strong text-white shadow-glow">
        <AudioWaveform className="h-[17px] w-[17px]" strokeWidth={2.2} />
      </span>
      {!compact && (
        <span className="text-[0.9375rem] font-semibold tracking-tight text-content-primary">
          Vox<span className="text-gradient">Prep</span>
        </span>
      )}
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [quickInterviewOpen, setQuickInterviewOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  if (loading) {
    return (
      <div className="flex min-h-screen bg-surface-canvas">
        <div className="hidden w-60 border-r border-borderc bg-surface-card lg:block" />
        <div className="mx-auto w-full max-w-6xl space-y-4 p-6">
          <Skeleton className="h-10 w-56" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  if (!user) return null;

  const current = activeHref(pathname);
  const pageTitle =
    Object.entries(ROUTE_TITLES).find(([route]) => pathname === route || pathname.startsWith(`${route}/`))?.[1] || "VoxPrep";

  const renderSidebar = (isMobile = false) => {
    const compact = collapsed && !isMobile;
    return (
      <div className="flex h-full flex-col">
        <div className={cn("flex h-14 shrink-0 items-center px-4", compact ? "justify-center" : "justify-between")}>
          <Link href="/dashboard" aria-label="VoxPrep dashboard" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            <Logo compact={compact} />
          </Link>
          {!isMobile && !compact && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="hidden rounded-md p-1.5 border border-borderc-control text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 lg:inline-flex"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 pb-4 pt-2" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => {
            const visible = group.items.filter((item) => !item.roles || item.roles.includes(user.role));
            if (visible.length === 0) return null;
            return (
              <div key={group.title}>
                {compact ? (
                  <div className="mx-auto mb-2 h-px w-6 bg-borderc" />
                ) : (
                  <p className="mb-1.5 px-2.5 text-[11px] font-medium text-content-muted">{group.title}</p>
                )}
                <ul className="space-y-0.5">
                  {visible.map((item) => {
                    const Icon = item.icon;
                    const active = current === item.href;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          title={compact ? item.label : undefined}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "group relative flex items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-[0.8125rem] transition-all duration-150",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
                            compact && "justify-center px-0",
                            active
                              ? "bg-brand-soft font-semibold text-primary-ink shadow-card"
                              : "font-medium text-content-secondary hover:translate-x-0.5 hover:bg-surface-elevated hover:text-content-primary"
                          )}
                        >
                          {active && <span aria-hidden className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-brand" />}
                          <Icon
                            className={cn(
                              "h-[17px] w-[17px] shrink-0 transition-colors",
                              active ? "text-accent-ink" : "text-content-muted group-hover:text-primary-ink"
                            )}
                            strokeWidth={active ? 2.2 : 1.9}
                          />
                          {!compact && <span className="truncate">{item.label}</span>}
                          {!compact && item.badge && (
                            <span className="ml-auto rounded-md bg-brand-strong px-1.5 py-px text-[10px] font-semibold text-white">{item.badge}</span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        <div className="shrink-0 border-t border-borderc p-3">
          {compact ? (
            <div className="flex flex-col items-center gap-2">
              {!isMobile && (
                <button
                  type="button"
                  onClick={() => setCollapsed(false)}
                  className="rounded-md p-1.5 border border-borderc-control text-content-muted hover:bg-surface-elevated hover:text-content-primary"
                  aria-label="Expand sidebar"
                  title="Expand sidebar"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
              )}
              <button type="button" onClick={logout} title="Sign out" aria-label="Sign out" className="rounded-md p-1.5 border border-borderc-control text-content-muted hover:bg-danger-soft hover:text-danger">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 rounded-lg px-1.5 py-1">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-accent-ink ring-1 ring-inset ring-accent-tint">
                {initials(user.name) || "U"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[0.8125rem] font-medium text-content-primary">{user.name}</p>
                <p className="truncate text-[11px] capitalize text-content-muted">{user.role}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded-md p-1.5 border border-borderc-control text-content-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-surface-canvas text-content-primary">
      <aside className={cn("hidden shrink-0 border-r border-borderc bg-surface-card transition-[width] duration-200 lg:block", collapsed ? "w-[68px]" : "w-60")}>
        <div className="sticky top-0 h-screen">{renderSidebar(false)}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="fixed inset-0 bg-overlay/30" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 max-w-[85vw] border-r border-borderc bg-surface-card shadow-pop">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3.5 rounded-md p-1.5 border border-borderc-control text-content-muted hover:bg-surface-elevated hover:text-content-primary"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-borderc bg-surface-canvas/85 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-borderc-control bg-surface-card p-1.5 text-content-secondary hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <p className="truncate text-sm font-medium text-content-secondary">{pageTitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/interviews/video"
              className="hidden h-8 items-center gap-1.5 rounded-control border border-accent/50 bg-accent-soft px-3 text-xs font-medium text-accent-ink transition-all hover:-translate-y-px hover:border-accent hover:bg-accent-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 md:inline-flex"
            >
              <Video className="h-3.5 w-3.5" />
              Video interview
            </Link>
            <Button size="sm" onClick={() => setQuickInterviewOpen(true)} aria-label="New interview">
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New interview</span>
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>

      <StartInterviewModal open={quickInterviewOpen} onClose={() => setQuickInterviewOpen(false)} />
    </div>
  );
}
