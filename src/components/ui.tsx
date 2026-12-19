import { useEffect } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

type Variant = "primary" | "brand" | "secondary" | "danger" | "ghost";
type Size = "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "bg-linear-to-b from-stone-800 to-stone-950 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_6px_14px_-4px_rgb(28_25_23/0.45)] hover:from-stone-700 hover:to-stone-900 disabled:from-stone-400 disabled:to-stone-400 disabled:shadow-none",
  brand:
    "bg-linear-to-b from-brand-500 to-brand-700 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_8px_18px_-6px_rgb(154_74_32/0.6)] hover:from-brand-400 hover:to-brand-600 disabled:from-stone-400 disabled:to-stone-400 disabled:shadow-none",
  secondary:
    "bg-white text-stone-800 border border-stone-200 shadow-sm shadow-stone-900/5 hover:border-stone-300 hover:bg-stone-50 disabled:opacity-50",
  danger:
    "bg-linear-to-b from-red-500 to-red-600 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.15),0_6px_14px_-4px_rgb(185_28_28/0.45)] hover:from-red-400 hover:to-red-500 disabled:opacity-50 disabled:shadow-none",
  ghost: "bg-transparent text-stone-700 hover:bg-stone-900/5",
};

const sizes: Record<Size, string> = {
  md: "rounded-xl px-4 py-2.5 text-sm",
  lg: "rounded-2xl px-5 py-3.5 text-base",
};

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 font-semibold transition enabled:active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-stone-700">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-red-600">{error}</span>}
    </label>
  );
}

export function TextInput({ className = "", ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-base text-stone-900 shadow-sm shadow-stone-900/5 transition placeholder:text-stone-400 hover:border-stone-300 sm:text-sm focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:bg-stone-50 disabled:text-stone-500 ${className}`}
      {...rest}
    />
  );
}

export function Select({ className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-base text-stone-900 shadow-sm shadow-stone-900/5 transition placeholder:text-stone-400 hover:border-stone-300 sm:text-sm focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:bg-stone-50 disabled:text-stone-500 ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-stone-200/80 bg-white p-4 shadow-card ${className}`}>
      {children}
    </div>
  );
}

const statusColors: Record<string, string> = {
  Present: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  "On leave": "bg-indigo-50 text-indigo-700 ring-indigo-600/20",
  "Weekly off": "bg-stone-100 text-stone-600 ring-stone-500/15",
  Absent: "bg-rose-50 text-rose-700 ring-rose-600/20",
  "Missing exit": "bg-amber-50 text-amber-800 ring-amber-600/25",
  Working: "bg-sky-50 text-sky-700 ring-sky-600/20 before:animate-pulse",
  "Awaiting entry": "bg-brand-50 text-brand-700 ring-brand-600/20",
  Upcoming: "bg-stone-50 text-stone-500 ring-stone-400/20",
  Unscheduled: "bg-stone-50 text-stone-500 ring-stone-400/20",
  Scheduled: "bg-stone-100 text-stone-600 ring-stone-500/15",
  "No shift": "bg-stone-50 text-stone-500 ring-stone-400/20",
};

/** Colour-coded pill; the leading dot is a pseudo-element so it adds no markup. */
export const pillClass =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:bg-current before:opacity-80";

export function StatusBadge({ status }: { status: string }) {
  const color = statusColors[status] ?? "bg-stone-100 text-stone-700 ring-stone-500/15";
  return <span className={`${pillClass} ${color}`}>{status}</span>;
}

export function Spinner({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2.5 p-8 text-sm font-medium text-stone-500" role="status">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" />
      {label}
    </div>
  );
}

export function Banner({
  tone = "info",
  children,
}: {
  tone?: "info" | "success" | "error" | "warning";
  children: ReactNode;
}) {
  const tones = {
    info: "bg-sky-50/90 text-sky-900 border-sky-200/80 border-l-sky-500",
    success: "bg-emerald-50/90 text-emerald-900 border-emerald-200/80 border-l-emerald-500",
    error: "bg-rose-50/90 text-rose-900 border-rose-200/80 border-l-rose-500",
    warning: "bg-amber-50/90 text-amber-900 border-amber-200/80 border-l-amber-500",
  } as const;
  return (
    <div className={`rounded-xl border border-l-4 px-3.5 py-2.5 text-sm shadow-sm shadow-stone-900/5 ${tones[tone]}`}>
      {children}
    </div>
  );
}

/**
 * Dialog that renders as a bottom sheet on phones and a centred card on larger
 * screens. The panel scrolls internally so tall content never runs off-screen,
 * and the page behind it is locked while it is open.
 */
export function Modal({ children, label }: { children: ReactNode; label: string }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-stone-950/45 backdrop-blur-[2px] motion-safe:animate-fade-in sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl ring-1 ring-stone-900/5 motion-safe:animate-sheet-in sm:rounded-3xl sm:p-6"
      >
        {children}
      </div>
    </div>
  );
}

/** Footer row for dialogs/forms: full-width stacked buttons on phones, inline on larger screens. */
export function Actions({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto ${className}`}>
      {children}
    </div>
  );
}
