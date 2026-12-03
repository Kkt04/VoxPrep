"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Menu, Moon, Sun, X } from "lucide-react";
import { useAuth, getDefaultRouteForRole } from "@/components/providers/AuthProvider";
import { useTheme } from "@/components/providers/ThemeProvider";
import { Button } from "@/components/ui/Primitives";
import { cn } from "@/lib/utils";

const PUBLIC_LINKS = [
  { href: "/about", label: "About" },
  { href: "/pricing", label: "Plans" },
  { href: "/contact", label: "Contact" },
];

export function PublicNavbar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 px-4 pt-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl rounded-full border border-borderc bg-surface-card/90 px-4 py-2 shadow-sm backdrop-blur-md sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#286FEC] text-white shadow-sm">
              <Activity className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-content-primary">VoxPrep AI</span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Public navigation">
            {PUBLIC_LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-sm transition-colors",
                    active
                      ? "bg-surface-elevated font-medium text-[#286FEC]"
                      : "text-content-secondary hover:text-[#286FEC]"
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-borderc bg-surface-inset text-content-secondary transition-colors hover:text-content-primary"
              aria-label="Toggle color theme"
            >
              {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <div className="hidden items-center gap-2 md:flex">
              {user ? (
                <Link href={getDefaultRouteForRole(user.role)}>
                  <Button pill size="sm">
                    Open Workspace
                  </Button>
                </Link>
              ) : (
                <>
                  <Link href="/login">
                    <Button pill variant="ghost" size="sm">
                      Sign In
                    </Button>
                  </Link>
                  <Link href="/register">
                    <Button pill size="sm">
                      Get Started
                    </Button>
                  </Link>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-full p-2 text-content-secondary hover:bg-surface-elevated md:hidden"
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="mt-3 space-y-2 border-t border-borderc pt-3 pb-2 md:hidden">
            {PUBLIC_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="block rounded-xl px-3 py-2 text-sm font-medium text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
              >
                {link.label}
              </Link>
            ))}
            <div className="flex items-center gap-2 pt-2">
              {user ? (
                <Link href={getDefaultRouteForRole(user.role)} className="w-full" onClick={() => setMobileOpen(false)}>
                  <Button pill className="w-full">
                    Open Workspace
                  </Button>
                </Link>
              ) : (
                <>
                  <Link href="/login" className="flex-1" onClick={() => setMobileOpen(false)}>
                    <Button pill variant="secondary" className="w-full">
                      Sign In
                    </Button>
                  </Link>
                  <Link href="/register" className="flex-1" onClick={() => setMobileOpen(false)}>
                    <Button pill className="w-full">
                      Get Started
                    </Button>
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-borderc bg-surface-card py-10">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 sm:flex-row sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#286FEC] text-white">
            <Activity className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold text-content-primary">VoxPrep AI</span>
          <span className="text-xs text-content-muted">Interview Intelligence &amp; Speech Evaluation</span>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs text-content-muted">
          <Link href="/about" className="hover:text-[#286FEC]">
            About
          </Link>
          <Link href="/pricing" className="hover:text-[#286FEC]">
            Plans
          </Link>
          <Link href="/contact" className="hover:text-[#286FEC]">
            Contact
          </Link>
          <Link href="/login" className="hover:text-[#286FEC]">
            Sign In
          </Link>
        </div>
      </div>
    </footer>
  );
}
