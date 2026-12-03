"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AudioWaveform,
  BookOpen,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  Moon,
  ShieldCheck,
  Sun,
  UserCircle2,
  X,
} from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTheme } from "@/components/providers/ThemeProvider";
import { Badge, Skeleton } from "@/components/ui/Primitives";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: Array<"candidate" | "reviewer" | "admin">;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/interviews", label: "Mock Interviews", icon: Mic },
  { href: "/workspace/profile", label: "Profile & Resume", icon: UserCircle2 },
  { href: "/workspace/question-bank", label: "Question Bank", icon: BookOpen },
  { href: "/speech-lab", label: "Speech Intelligence", icon: AudioWaveform },
  { href: "/ml-lab", label: "ML Evaluation Lab", icon: FlaskConical, roles: ["reviewer", "admin"] },
  { href: "/admin", label: "QA & Admin", icon: ShieldCheck, roles: ["reviewer", "admin"] },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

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
          <Skeleton className="h-10 w-56" />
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

  const visibleNav = NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(user.role));

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex h-14 items-center gap-2.5 border-b border-borderc px-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Activity className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <span className="text-sm font-semibold tracking-tight text-content-primary">VoxPrep AI</span>
            <p className="text-[10px] font-medium uppercase tracking-wider text-content-muted">Interview Intelligence</p>
          </div>
        </div>

        <nav className="space-y-1 p-3" aria-label="Primary navigation">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-indigo-600/12 text-indigo-400 dark:bg-indigo-500/15 dark:text-indigo-300"
                    : "text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", active ? "text-indigo-500" : "text-content-muted")} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-borderc p-3">
        <div className="mb-2.5 rounded-lg border border-borderc bg-surface-inset px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-xs font-semibold text-content-primary">{user.name}</p>
            <Badge tone={user.role === "admin" ? "accent" : user.role === "reviewer" ? "success" : "neutral"}>
              {user.role}
            </Badge>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-content-muted">{user.email}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-borderc bg-surface-card px-2.5 py-1.5 text-xs font-medium text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
            aria-label="Toggle color theme"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          <button
            type="button"
            onClick={logout}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-borderc bg-surface-card px-2.5 py-1.5 text-xs font-medium text-content-secondary hover:border-rose-500/40 hover:text-rose-500"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-surface-canvas text-content-primary">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-borderc bg-surface-card lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 border-r border-borderc bg-surface-card">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3.5 rounded p-1 text-content-muted hover:text-content-primary"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-borderc bg-surface-card/95 px-4 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-borderc p-1.5 text-content-secondary hover:bg-surface-elevated"
            aria-label="Open navigation"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="text-sm font-semibold text-content-primary">VoxPrep AI</span>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg border border-borderc p-1.5 text-content-secondary hover:bg-surface-elevated"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
