import Link from "next/link";
import { cn } from "@/lib/utils";

export interface TabItem {
  key: string;
  label: string;
  href: string;
  count?: number | string;
}

/** Abas por URL: cada aba é um link. */
export function Tabs({ items, active, className }: { items: TabItem[]; active: string; className?: string }) {
  return (
    <nav className={cn("-mb-px flex gap-1 overflow-x-auto", className)}>
      {items.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            className={cn(
              "relative whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors",
              on ? "border-brand-600 text-brand-800" : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900",
            )}
          >
            {t.label}
            {t.count !== undefined && t.count !== "" && (
              <span className={cn("ml-1.5 rounded-full px-1.5 py-px text-[11px]", on ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-600")}>{t.count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function Pills({ items, active }: { items: TabItem[]; active: string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={cn(
            "rounded-md border px-2.5 py-1 text-[12.5px] font-medium",
            t.key === active ? "border-brand-600 bg-brand-50 text-brand-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1 text-slate-500">({t.count})</span>}
        </Link>
      ))}
    </div>
  );
}
