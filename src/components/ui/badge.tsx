import { cn } from "@/lib/utils";
import { statusLabel, type Tone } from "@/lib/contabil/status";

const TONES: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-700 ring-slate-300",
  muted: "bg-slate-50 text-slate-600 ring-slate-300",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
  warning: "bg-amber-50 text-amber-800 ring-amber-200",
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  danger: "bg-rose-50 text-rose-700 ring-rose-200",
  violet: "bg-violet-50 text-violet-800 ring-violet-200",
};

export function Badge({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] font-medium ring-1 ring-inset", TONES[tone], className)}>{children}</span>;
}

export function StatusBadge({ kind, status, className }: { kind: string; status: string; className?: string }) {
  const s = statusLabel(kind, status);
  return (
    <Badge tone={s.tone} className={className}>
      {s.label}
    </Badge>
  );
}
