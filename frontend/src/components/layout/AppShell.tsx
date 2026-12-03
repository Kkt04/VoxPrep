"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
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
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  Sun,
  TrendingUp,
  UserCircle2,
  X,
} from "lucide-react";
import { StartInterviewModal } from "@/components/interviews/StartInterviewModal";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTheme } from "@/components/providers/ThemeProvider";
import { Badge, Button, Skeleton } from "@/components/ui/Primitives";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: Array<"candidate" | "reviewer" | "admin">;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: "Candidate Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/workspace/assessment", label: "Readiness Assessment", icon: ClipboardCheck },
      { href: "/workspace/profile", label: "Profile, Resume & JD", icon: UserCircle2 },
      { href: "/workspace/claims", label: "Resume Claims", icon: FileSearch },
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
    title: "Reports & Administration",
    items: [{ href: "/admin", label: "Reports & Admin", icon: ShieldCheck, roles: ["reviewer", "admin"] }],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  "/dashboard": "Candidate Dashboard",
  "/workspace/assessment": "Readiness Assessment",
  "/workspace/claims": "Resume Claim Verification",
  "/workspace/plan": "Preparation Plan",
  "/workspace/progress": "Progress & Comparison",
  "/interviews": "Mock Interviews",
  "/workspace/profile": "Profile, Resume & Job Descriptions",
  "/workspace/question-bank": "Question Bank",
  "/speech-lab": "Speech Intelligence & Audio QA",
  "/ml-lab/blind-eval": "Blind Human Evaluation",
  "/ml-lab/interviewer-qa": "AI Interviewer QA & Prompt Versions",
  "/ml-lab": "ML Evaluation Lab",
  "/admin": "Reports, QA & Administration",
};

const ALL_HREFS = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));

/** Longest nav href that matches the current path, so nested routes highlight only their own item. */
function activeHref(pathname: string): string | undefined {
  return ALL_HREFS.filter((h) => pathname === h || pathname.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [quickInterviewOpen, setQuickInterviewOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  if (loading) {
    return (
      <div className="flex min-h-screen bg-surface-canvas p-6">
        <div className="mx-auto w-full max-w-6xl space-y-4">
          <Skeleton className="h-12 w-60" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  if (!user) return null;

  const pageTitle =
    Object.entries(ROUTE_TITLES).find(([route]) => pathname === route || pathname.startsWith(`${route}/`))?.[1] ||
    "VoxPrep Workspace";

  const renderSidebar = (isMobile = false) => {
    const compact = collapsed && !isMobile;
    return (
      <div className="flex h-full flex-col justify-between">
        <div>
          <div className={cn("flex h-16 items-center border-b border-borderc px-4", compact ? "justify-center" : "justify-between")}>
            <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#286FEC] text-white shadow-sm">
                <Activity className="h-4 w-4" />
              </div>
              {!compact && (
                <div className="leading-tight">
                  <span className="block text-sm font-semibold tracking-tight text-content-primary">VoxPrep AI</span>
                  <span className="block text-[10px] font-medium uppercase tracking-wider text-content-muted">
                    Speech &amp; ML Suite
                  </span>
                </div>
              )}
            </Link>
            {!isMobile && (
              <button
                type="button"
                onClick={() => setCollapsed((c) => !c)}
                className="hidden rounded-lg p-1.5 text-content-muted hover:bg-surface-elevated hover:text-content-primary lg:inline-flex"
                aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
                title={compact ? "Expand sidebar" : "Collapse sidebar"}
              >
                {compact ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </button>
            )}
          </div>

          <nav className="space-y-5 p-3" aria-label="Workspace navigation">
            {NAV_GROUPS.map((group) => {
              const visibleItems = group.items.filter((item) => !item.roles || item.roles.includes(user.role));
              if (visibleItems.length === 0) return null;
              return (
                <div key={group.title}>
                  {!compact && (
                    <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-wider text-content-muted">
                      {group.title}
                    </p>
                  )}
                  <div className="space-y-1">
                    {visibleItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeHref(pathname) === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          title={compact ? item.label : undefined}
                          className={cn(
                            "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-all",
                            compact && "justify-center px-2",
                            active
                              ? "bg-[#286FEC] text-white shadow-sm"
                              : "text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
                          )}
                        >
                          <Icon className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-content-muted")} />
                          {!compact && <span className="truncate">{item.label}</span>}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-borderc p-3">
          {!compact && (
            <div className="mb-2.5 rounded-xl border border-borderc bg-surface-inset px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-semibold text-content-primary">{user.name}</p>
                <Badge tone={user.role === "admin" ? "accent" : user.role === "reviewer" ? "success" : "neutral"}>
                  {user.role}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-content-muted">{user.email}</p>
            </div>
          )}

          <button
            type="button"
            onClick={logout}
            title="Sign out"
            className={cn(
              "flex w-full items-center justify-center gap-2 rounded-xl border border-borderc bg-surface-card px-3 py-2 text-xs font-medium text-content-secondary transition-colors hover:border-rose-500/40 hover:text-rose-500",
              compact && "px-2"
            )}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {!compact && <span>Sign out</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-surface-canvas text-content-primary">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          "hidden shrink-0 border-r border-borderc bg-surface-card transition-all duration-200 lg:block",
          collapsed ? "w-[72px]" : "w-64"
        )}
      >
        <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebar(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 border-r border-borderc bg-surface-card">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-lg p-1 text-content-muted hover:text-content-primary"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-borderc bg-surface-card/90 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-xl border border-borderc p-2 text-content-secondary hover:bg-surface-elevated lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-content-primary">{pageTitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Button pill size="sm" onClick={() => setQuickInterviewOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Interview</span>
            </Button>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-borderc bg-surface-inset text-content-secondary transition-colors hover:text-content-primary"
              aria-label="Toggle color theme"
              title={theme === "dark" ? "Switch to Light theme" : "Switch to Dark theme"}
            >
              {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>

      <StartInterviewModal open={quickInterviewOpen} onClose={() => setQuickInterviewOpen(false)} />
    </div>
  );
}
