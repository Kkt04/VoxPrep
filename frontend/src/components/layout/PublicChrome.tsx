"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useAuth, getDefaultRouteForRole } from "@/components/providers/AuthProvider";
import { Logo } from "@/components/layout/AppShell";
import { ThemeToggle } from "@/components/providers/ThemeProvider";
import { Button, ButtonLink } from "@/components/ui/Primitives";
import { cn } from "@/lib/utils";

const PUBLIC_LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#modes", label: "Modes" },
  { href: "/#features", label: "Platform" },
  { href: "/pricing", label: "Plans" },
  { href: "/about", label: "About" },
];

export function PublicNavbar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 px-4 pt-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl rounded-card border border-borderc bg-surface-card px-4 py-2 shadow-card sm:px-5">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <Logo />
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Public navigation">
            {PUBLIC_LINKS.map((link) => {
              const active = !link.href.includes("#") && pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-sm transition-colors",
                    active
                      ? "bg-surface-elevated font-medium text-primary-ink"
                      : "text-content-secondary hover:text-primary-ink"
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />

            <div className="hidden items-center gap-2 md:flex">
              {user ? (
                <ButtonLink href={getDefaultRouteForRole(user.role)} pill size="sm">
                    Open Workspace
                  </ButtonLink>
              ) : (
                <>
                  <ButtonLink href="/login" pill variant="ghost" size="sm">
                      Sign In
                    </ButtonLink>
                  <ButtonLink href="/register" pill size="sm">
                      Get Started
                    </ButtonLink>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-control border border-borderc-control p-2 text-content-secondary hover:bg-surface-elevated md:hidden"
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
                className="block rounded-lg px-3 py-2 text-sm font-medium text-content-secondary hover:bg-surface-elevated hover:text-content-primary"
              >
                {link.label}
              </Link>
            ))}
            <div className="flex items-center gap-2 pt-2">
              {user ? (
                <ButtonLink href={getDefaultRouteForRole(user.role)}  onClick={() => setMobileOpen(false)} pill className="w-full w-full">
                    Open Workspace
                  </ButtonLink>
              ) : (
                <>
                  <ButtonLink href="/login"  onClick={() => setMobileOpen(false)} pill variant="secondary" className="flex-1 w-full">
                      Sign In
                    </ButtonLink>
                  <ButtonLink href="/register"  onClick={() => setMobileOpen(false)} pill className="flex-1 w-full">
                      Get Started
                    </ButtonLink>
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
          <Logo />
          <span className="text-xs text-content-muted">Interview intelligence &amp; speech evaluation</span>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs text-content-muted">
          <Link href="/about" className="hover:text-primary-ink">
            About
          </Link>
          <Link href="/pricing" className="hover:text-primary-ink">
            Plans
          </Link>
          <Link href="/contact" className="hover:text-primary-ink">
            Contact
          </Link>
          <Link href="/login" className="hover:text-primary-ink">
            Sign In
          </Link>
        </div>
      </div>
    </footer>
  );
}
