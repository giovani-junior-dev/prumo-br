import Link from "next/link";
import { ChevronRight, Inbox } from "lucide-react";
import { cn, avatarColor, initials } from "@/lib/utils";

export function PageHeader({
  title,
  crumbs,
  actions,
  badge,
  sub,
  children,
}: {
  title: React.ReactNode;
  crumbs?: { label: string; href: string }[];
  actions?: React.ReactNode;
  badge?: React.ReactNode;
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="border-b bg-white">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-end justify-between gap-3 px-3 pb-3 pt-3 sm:px-6">
        <div className="min-w-0">
          {crumbs && crumbs.length > 0 && (
            <nav aria-label="Trilha" className="mb-0.5 flex flex-wrap items-center gap-1 text-xs">
              {crumbs.map((c) => (
                <span key={c.href} className="flex items-center gap-1 text-slate-400">
                  <Link href={c.href} className="link">
                    {c.label}
                  </Link>
                  <ChevronRight className="size-3" />
                </span>
              ))}
            </nav>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold text-slate-900">{title}</h1>
            {badge}
          </div>
          {sub && <div className="mt-1 text-[12.5px] text-slate-600">{sub}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="mx-auto max-w-[1500px] px-3 sm:px-6">{children}</div>}
    </div>
  );
}

export function Page({ children, className, narrow }: { children: React.ReactNode; className?: string; narrow?: boolean }) {
  return <div className={cn("mx-auto px-3 py-5 sm:px-6", narrow ? "max-w-[1120px]" : "max-w-[1500px]", className)}>{children}</div>;
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="flex size-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">{icon ?? <Inbox className="size-5" />}</div>
      <p className="font-medium text-slate-700">{title}</p>
      {description && <p className="max-w-sm text-[12.5px] text-slate-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return <span className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md text-[10.5px] font-bold", avatarColor(name), className)}>{initials(name)}</span>;
}

export function Progress({ value, className, tone = "brand" }: { value: number; className?: string; tone?: "brand" | "danger" }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-slate-200", className)}>
      <div className={cn("h-full rounded-full", tone === "danger" ? "bg-rose-500" : "bg-brand-600")} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse2 rounded bg-slate-200/80", className)} />;
}

export function Stat({ label, value, sub, tone, href }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; tone?: "danger" | "default"; href?: string }) {
  const inner = (
    <>
      <div className={cn("text-[12px]", tone === "danger" ? "text-rose-700" : "text-slate-600")}>{label}</div>
      <div className={cn("mt-0.5 text-[20px] font-semibold tabular-nums", tone === "danger" ? "text-rose-700" : "text-slate-800")}>{value}</div>
      {sub && <div className="text-[12px] text-slate-500">{sub}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="block px-5 py-3 hover:bg-slate-50">
      {inner}
    </Link>
  ) : (
    <div className="px-5 py-3">{inner}</div>
  );
}

export function SummaryStrip({ children, cols = 4 }: { children: React.ReactNode; cols?: 3 | 4 | 5 }) {
  const c = { 3: "md:grid-cols-3", 4: "md:grid-cols-4", 5: "md:grid-cols-5" }[cols];
  return <div className={cn("card grid grid-cols-2 divide-x md:divide-y-0", c)}>{children}</div>;
}

export function Alert({ tone = "info", children, className }: { tone?: "info" | "danger" | "success" | "warning"; children: React.ReactNode; className?: string }) {
  const t = {
    info: "border-sky-200 bg-sky-50 text-sky-900",
    danger: "border-rose-200 bg-rose-50 text-rose-800",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
  }[tone];
  return <div className={cn("rounded-md border px-3 py-2 text-[13px]", t, className)}>{children}</div>;
}

/** Valor em reais com cor para negativo. */
export function Money({ cents, className, strong }: { cents: number; className?: string; strong?: boolean }) {
  const neg = cents < 0;
  const txt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100).replace(/ /g, " ");
  return <span className={cn("tabular-nums whitespace-nowrap", neg && "text-rose-700", strong && "font-semibold", className)}>{txt}</span>;
}
