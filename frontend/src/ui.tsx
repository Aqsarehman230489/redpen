import { AlertTriangle, CheckCircle2, Info, Loader2, Minus, Plus, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { api } from "./api";

export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!path);
  const reload = useCallback(async () => {
    if (!path) { setData(null); setLoading(false); return; }
    try {
      setData(await api<T>(path));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { setData(null); setError(""); setLoading(!!path); void reload(); }, [reload, path]);
  return { data, error, loading, reload, setData };
}

/** The heading of a sheet, underlined once by the red pen. */
export function PageTitle({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <h1 className="grad-text pb-1 text-[44px] leading-[0.92] sm:text-[60px]">{title}</h1>
        <svg viewBox="0 0 220 14" className="mt-1.5 h-3 w-44" aria-hidden>
          <path key={title} d="M3 9 C 50 2, 110 3, 150 7 S 205 11, 216 4" pathLength="1" className="ink ink-slow" fill="none" stroke="var(--pen)" strokeWidth="3.5" strokeLinecap="round" />
        </svg>
        {sub && <p className="mt-2 text-muted">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Card({ title, action, children, className = "" }:
  { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel min-w-0 ${className}`}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
          <h2 className="text-lg font-bold">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

const variants = {
  primary: "magnet shine bg-pen text-white shadow-[0_10px_24px_-10px_var(--pen)] hover:shadow-[0_14px_30px_-10px_var(--pen)] active:scale-[0.97]",
  secondary: "border border-[var(--glass-edge)] bg-[var(--glass)] text-text backdrop-blur hover:bg-sheet",
  danger: "border-2 border-line bg-sheet text-pen-deep hover:border-pen hover:bg-pen-soft",
  ghost: "text-muted hover:bg-soft hover:text-text",
};
export const buttonClass = (variant: keyof typeof variants = "secondary", size: "md" | "lg" = "md") =>
  `inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition disabled:pointer-events-none disabled:opacity-45 ${size === "lg" ? "px-6 py-3 text-base" : "px-3.5 py-2 text-sm"} ${variants[variant]}`;

export function Button({ variant = "secondary", size = "md", icon: Icon, busy, children, className = "", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; size?: "md" | "lg"; icon?: LucideIcon; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={`${buttonClass(variant, size)} ${className}`}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : Icon && <Icon className="size-4" />}
      {children}
    </button>
  );
}

/** A button that opens the file chooser. Works with the keyboard too. */
export function FileButton({ icon: Icon, accept, multiple, onFiles, children, variant = "secondary" }:
  { icon: LucideIcon; accept: string; multiple?: boolean; onFiles: (files: File[]) => void; children: ReactNode; variant?: keyof typeof variants }) {
  return (
    <label className={`${buttonClass(variant)} cursor-pointer focus-within:outline-2 focus-within:outline-blue`}>
      <Icon className="size-4" /> {children}
      <input type="file" accept={accept} multiple={multiple} className="sr-only"
        onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ""; if (list.length) onFiles(list); }} />
    </label>
  );
}

const tones = {
  slate: "bg-soft text-muted", indigo: "bg-blue-soft text-blue", green: "bg-tick-soft text-tick",
  amber: "bg-marker-soft text-marker-ink", red: "bg-pen-soft text-pen-deep", violet: "bg-blue-soft text-blue",
};
export type Tone = keyof typeof tones;
export const Badge = ({ tone = "slate", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tones[tone]}`}>{children}</span>
);

export const statusTone = (s: string): Tone =>
  ({ completed: "green", checked: "green", done: "green", running: "indigo", assigned: "indigo", paused: "amber",
     interrupted: "amber", cancelled: "amber", failed: "red" } as Record<string, Tone>)[s] ?? "slate";

export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "warn" | "ok"; children: ReactNode }) {
  const style = {
    info: ["bg-blue-soft", "text-blue", Info],
    error: ["bg-pen-soft", "text-pen-deep", AlertTriangle],
    warn: ["bg-marker-soft", "text-marker-ink", AlertTriangle],
    ok: ["bg-tick-soft", "text-tick", CheckCircle2],
  } as const;
  const [bg, color, Icon] = style[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`mb-4 flex items-start gap-2.5 rounded-md px-4 py-3 text-sm ${bg}`}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} />
      <div>{children}</div>
    </div>
  );
}

export const Loading = ({ label = "Loading" }: { label?: string }) => (
  <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
    <Loader2 className="size-5 animate-spin" /> {label}
  </div>
);

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <span className="paper relative mb-4 flex h-20 w-16 -rotate-3 items-center justify-center">
        {["top-1 left-1", "top-1 right-1", "bottom-1 left-1", "bottom-1 right-1"].map((p) => <span key={p} className={`absolute size-1.5 bg-[#171c4f] ${p}`} />)}
        <Icon className="size-7 text-[#e5284e]" />
      </span>
      <p className="font-display text-lg font-bold">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, icon: Icon }: { label: string; value: ReactNode; hint?: string; icon?: LucideIcon }) {
  return (
    <div className="panel tilt p-4">
      <div className="flex items-center justify-between text-[13px] font-semibold text-muted">
        {label} {Icon && <Icon className="size-4" />}
      </div>
      <div className="font-display mt-1 text-4xl font-extrabold">{value}</div>
      {hint && <div className="text-xs text-faint">{hint}</div>}
    </div>
  );
}

export const Progress = ({ value, total }: { value: number; total: number }) => (
  <div className="h-2.5 w-full overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuenow={value} aria-valuemax={total}>
    <div className="h-full rounded-full bg-tick transition-[width] duration-300" style={{ width: `${total ? (100 * value) / total : 0}%` }} />
  </div>
);

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

/** Pick one of a few choices, filled in like the bubbles of an answer sheet. */
export function Segmented<T extends string | number>({ label, options, value, onChange }:
  { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div>
      <span className="label">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
        {options.map(([key, text]) => {
          const on = value === key;
          return (
            <button key={key} type="button" role="radio" aria-checked={on} onClick={() => onChange(key)}
              className={`group inline-flex items-center gap-1.5 rounded-md py-1 text-sm font-semibold transition-colors ${on ? "text-text" : "text-muted hover:text-text"}`}>
              <span className={`flex size-[18px] shrink-0 items-center justify-center rounded-full border-2 transition-colors ${on ? "border-text bg-text" : "border-faint group-hover:border-text"}`}>
                {on && <span className="pop size-1 rounded-full bg-sheet/60" />}
              </span>
              {text}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A number with minus and plus buttons. */
export function Stepper({ label, value, onChange, min, max, step = 1 }:
  { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  const button = "flex size-9 items-center justify-center text-muted hover:bg-soft hover:text-text disabled:opacity-30";
  return (
    <div>
      <span className="label">{label}</span>
      <div className="inline-flex items-center overflow-hidden rounded-xl border border-line bg-sheet">
        <button type="button" className={button} disabled={value <= min} aria-label={`Less ${label}`} onClick={() => set(value - step)}><Minus className="size-4" /></button>
        <input aria-label={label} type="number" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))}
          className="tnum w-12 [appearance:textfield] bg-transparent text-center text-sm font-bold outline-none [&::-webkit-inner-spin-button]:appearance-none" />
        <button type="button" className={button} disabled={value >= max} aria-label={`More ${label}`} onClick={() => set(value + step)}><Plus className="size-4" /></button>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="mb-5 flex flex-wrap gap-x-6 gap-y-1 border-b border-line">
      {tabs.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}
          className={`relative pb-2.5 text-sm font-semibold transition-colors ${value === key ? "text-text" : "text-muted hover:text-text"}`}>
          {label}
          {value === key && (
            <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="absolute -bottom-1 left-0 h-2 w-full" aria-hidden>
              <path d="M2 5 C 30 1.5, 70 2, 98 4.5" pathLength="1" className="ink" fill="none" stroke="var(--pen)" strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
        </button>
      ))}
    </div>
  );
}

/** The bar at the bottom of a step that leads to the next one. */
export function NextStep({ text, children }: { text: ReactNode; children: ReactNode }) {
  return (
    <div className="field-panel sticky bottom-3 z-[5] mt-6 flex flex-wrap items-center justify-between gap-3 px-5 py-3 shadow-[0_22px_44px_-18px_rgb(3_6_40/0.75)]">
      <p className="text-sm text-on-muted [&_strong]:!text-on">{text}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
