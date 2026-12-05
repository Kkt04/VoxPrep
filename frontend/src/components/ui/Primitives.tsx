"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------------------------------------
 * VoxPrep design system. "Plum & Soft Linen" identity on calm surfaces (tokens in app/theme.css).
 * Deep Plum = actions, selection and data. Rose Plum = hover/focus and AI-generated insight. Gradients
 * only on the AI interviewer and headline metrics. Every button variant has a visible border.
 * Radii: buttons 11px, inputs 10px, cards 16px, modals 18px.
 * ---------------------------------------------------------------------------------------------- */

export function Card({ className, children, interactive = false }: { className?: string; children: React.ReactNode; interactive?: boolean }) {
  return (
    <div className={cn("rounded-card border border-borderc bg-surface-card shadow-card", interactive && "card-interactive", className)}>
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3 border-b border-borderc px-5 py-4", className)}>
      <div className="min-w-0">
        <h2 className="text-[0.9375rem] font-semibold leading-6 text-content-primary">{title}</h2>
        {description && <p className="mt-0.5 text-[0.8125rem] leading-5 text-content-muted">{description}</p>}
      </div>
      {action && <div className="min-w-0 max-w-full">{action}</div>}
    </div>
  );
}

/** Page title block used at the top of every workspace page. */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-medium text-primary-ink">{eyebrow}</p>}
        <h1 className="text-xl font-semibold tracking-tight text-content-primary sm:text-[1.375rem]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm leading-6 text-content-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Uppercase-free section label with optional trailing content; separates groups without another card. */
export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-sm font-semibold text-content-primary">{children}</h2>
      {aside && <div className="text-xs text-content-muted">{aside}</div>}
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "soft";
type ButtonSize = "sm" | "md" | "lg";

/** Shared button styling so <Button> and <ButtonLink> always look identical. */
export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(
    "group/btn relative inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-control border font-medium",
    "transition-[transform,box-shadow,background-color,border-color,color,filter] duration-150 ease-out",
    "hover:-translate-y-px active:translate-y-0 active:scale-[0.98] motion-reduce:transform-none",
    "[&_svg]:shrink-0 [&_svg]:transition-transform [&_svg]:duration-150",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-canvas",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55 disabled:saturate-50 aria-disabled:pointer-events-none aria-disabled:opacity-55",
    size === "sm" && "h-8 px-3 text-xs",
    size === "md" && "h-9 px-3.5 text-sm",
    size === "lg" && "h-11 px-5 text-sm",
    variant === "primary" &&
      "border-primary-strong bg-primary-strong text-primary-fg shadow-control hover:border-primary-hover hover:bg-primary-hover hover:shadow-glow active:brightness-95",
    variant === "soft" && "border-accent/50 bg-accent-soft text-accent-ink hover:border-accent hover:bg-accent-tint",
    variant === "secondary" &&
      "border-borderc-control bg-surface-card text-content-primary hover:border-primary/70 hover:bg-primary-soft/60 hover:text-primary-ink active:bg-primary-soft",
    variant === "ghost" &&
      "border-borderc-strong bg-transparent text-content-secondary hover:border-borderc-control hover:bg-surface-elevated hover:text-content-primary active:bg-surface-elevated",
    variant === "danger" && "border-danger-hover bg-danger text-danger-fg hover:bg-danger-hover hover:shadow-[0_8px_20px_-10px_rgb(var(--c-danger)/0.6)]",
    className
  );
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  pill: _pill,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Deprecated: all buttons share one radius. Kept for API compatibility. */
  pill?: boolean;
}) {
  void _pill;
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, className })}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      {children}
      {loading && <span className="sr-only">Loading</span>}
    </button>
  );
}

/**
 * A navigation link styled as a button. Use this instead of nesting <Button> inside <Link>
 * (a <button> inside an <a> is invalid HTML and creates two tab stops).
 */
export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  pill: _pill,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Link>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pill?: boolean;
  className?: string;
}) {
  void _pill;
  return (
    <Link href={href} className={buttonClasses({ variant, size, className })} {...props}>
      {children}
    </Link>
  );
}

type BadgeTone = "neutral" | "accent" | "ai" | "success" | "warning" | "danger";

export function Badge({ tone = "neutral", className, children }: { tone?: BadgeTone; className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium leading-4 ring-1 ring-inset",
        tone === "neutral" && "bg-surface-elevated text-content-secondary ring-borderc-strong",
        tone === "accent" && "bg-primary-soft text-primary-ink ring-primary-tint",
        tone === "ai" && "bg-accent-soft text-accent-ink ring-accent-tint",
        tone === "success" && "bg-success-soft text-success-ink ring-success-line",
        tone === "warning" && "bg-warning-soft text-warning-ink ring-warning-line",
        tone === "danger" && "bg-danger-soft text-danger-ink ring-danger-line",
        className
      )}
    >
      {children}
    </span>
  );
}

const fieldBase =
  "w-full rounded-input border border-borderc-control bg-surface-inset text-sm text-content-primary transition-[border-color,box-shadow] duration-150 " +
  "hover:border-primary/60 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/25 " +
  "disabled:cursor-not-allowed disabled:bg-surface-elevated disabled:text-content-muted disabled:opacity-70";

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(fieldBase, "h-10 px-3", className)} {...props} />;
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(fieldBase, "px-3 py-2.5 leading-6", className)} {...props} />;
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(fieldBase, "h-10 cursor-pointer px-2.5", className)} {...props}>
      {children}
    </select>
  );
}

/** Segmented control (underline style keeps it calm next to cards). */
export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string; icon?: React.ReactNode }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div role="tablist" className="inline-flex max-w-full flex-wrap gap-1 rounded-control border border-borderc bg-surface-elevated p-1">
      {tabs.map((t) => {
        const on = active === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
              on
                ? "border-primary/50 bg-surface-card text-primary-ink shadow-card"
                : "border-borderc-strong text-content-secondary hover:border-borderc-control hover:bg-surface-card/60 hover:text-content-primary"
            )}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("skeleton-shimmer rounded-card", className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-card border border-dashed border-borderc-strong bg-surface-inset px-6 py-10 text-center", className)}>
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-primary-ink ring-1 ring-inset ring-primary-tint">{icon}</div>
      <p className="text-sm font-semibold text-content-primary">{title}</p>
      <p className="mt-1 max-w-md text-[0.8125rem] leading-5 text-content-muted">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center rounded-card border border-danger-line bg-danger-soft px-6 py-10 text-center">
      <AlertTriangle className="mb-2 h-5 w-5 text-danger-ink" aria-hidden />
      <p className="text-sm font-semibold text-content-primary">Unable to load data</p>
      <p className="mt-1 max-w-md text-[0.8125rem] text-content-secondary">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-4">
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex animate-[fadein_0.15s_ease-out] items-end justify-center bg-overlay/40 p-0 backdrop-blur-[2px] dark:bg-overlay/70 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn("animate-pop-in flex max-h-[92vh] w-full flex-col rounded-t-modal border border-borderc bg-surface-card shadow-pop outline-none sm:rounded-modal", maxWidth)}
      >
        <div className="flex items-start justify-between gap-4 border-b border-borderc px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-content-primary">{title}</h3>
            {description && <p className="mt-0.5 text-[0.8125rem] leading-5 text-content-muted">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 border border-borderc-control text-content-secondary transition-colors hover:bg-surface-elevated hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Delete",
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-sm leading-6 text-content-secondary">{description}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button variant={confirmLabel.toLowerCase().includes("delete") ? "danger" : "primary"} onClick={onConfirm} loading={loading}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
