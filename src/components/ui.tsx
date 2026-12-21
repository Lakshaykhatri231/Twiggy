import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "brand" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-haldi text-[#1b1b17] hover:bg-haldi-deep font-semibold",
  brand: "bg-leaf-700 text-leaf-50 hover:bg-leaf-800 font-medium",
  ghost: "bg-transparent text-ink hover:bg-leaf-100 border border-leaf-200",
  danger: "bg-transparent text-mirch hover:bg-mirch-50 border border-mirch/40",
};

export function Button({ variant = "brand", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-ink mb-1">{label}</span>
      {children}
      {hint && !error && <span className="block text-xs text-ink-soft mt-1">{hint}</span>}
      {error && <span className="block text-xs text-mirch mt-1">{error}</span>}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-xl border border-leaf-200 bg-surface px-3 py-2 text-ink placeholder:text-steel focus:border-leaf-700 focus:outline-none ${props.className ?? ""}`}
    />
  );
}

export function Chip({ active, onClick, children, tone = "leaf" }: { active?: boolean; onClick?: () => void; children: ReactNode; tone?: "leaf" | "mirch" }) {
  const on = tone === "mirch" ? "bg-mirch text-white border-mirch" : "bg-leaf-700 text-leaf-50 border-leaf-700";
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-sm transition-colors ${active ? on : "border-leaf-200 text-ink-soft hover:border-leaf-700 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

export function VegMark({ type }: { type: "veg" | "egg" | "nonveg" | string }) {
  // The Indian FSSAI convention: green square-dot = veg, brown/red = non-veg, yellow = egg
  const color = type === "veg" ? "#2f7d4f" : type === "egg" ? "#d29a00" : "#9b2f24";
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <span title={label} aria-label={label} className="inline-flex items-center justify-center w-3.5 h-3.5 border-[1.5px] rounded-[3px] shrink-0" style={{ borderColor: color }}>
      {type === "nonveg" ? (
        <span className="w-0 h-0 border-l-[3.5px] border-r-[3.5px] border-b-[6px] border-l-transparent border-r-transparent" style={{ borderBottomColor: color }} />
      ) : (
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />
      )}
    </span>
  );
}

export function Spice({ level }: { level: number }) {
  return (
    <span className="inline-flex gap-px" aria-label={`Spice ${level} of 5`} title={`Spice ${level}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} width="8" height="12" viewBox="0 0 8 12" aria-hidden="true">
          <path d="M4 1 C6.5 3, 7 7, 4 11 C1 7, 1.5 3, 4 1Z" fill={i <= level ? "var(--mirch)" : "var(--leaf-200)"} />
        </svg>
      ))}
    </span>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-leaf-200 p-8 text-center">
      <p className="font-semibold text-ink">{title}</p>
      {children && <div className="text-sm text-ink-soft mt-1">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
