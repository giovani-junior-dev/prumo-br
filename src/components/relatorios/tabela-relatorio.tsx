"use client";
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Report } from "@/lib/servicos/relatorios";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { sectionOf } from "@/lib/relatorios/tabela";
import { cn } from "@/lib/utils";

/** Tabela de relatório: seções recolhem ao clicar no título. */
export function ReportTable({ report, compact, children }: { report: Report; compact?: boolean; children?: React.ReactNode }) {
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const owner = sectionOf(report.rows);
  const hasLines = new Set(owner.filter((o) => o >= 0));
  const numericCols = report.columns.map((_, i) => report.rows.some((r) => typeof r.cells[i] === "number"));
  const toggle = (i: number) =>
    setClosed((cur) => {
      const next = new Set(cur);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  return (
    <div className="card mx-auto max-w-5xl px-3 py-5 sm:px-6">
      <h2 className="text-xl font-semibold text-slate-900">{report.title}</h2>
      <p className="mt-1 text-[13px] text-slate-600">{report.subtitle}</p>
      <div className="overflow-x-auto">
        <table className={cn("mt-5 w-full", compact ? "text-[12.5px]" : "text-[13px]")}>
          <thead>
            <tr className="border-b-2 border-slate-300">
              {report.columns.map((c, i) => (
                <th key={i} className={cn("px-2 pb-1.5 text-[12px] font-semibold text-slate-600", numericCols[i] ? "text-right" : "text-left")}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r, ri) => {
              if (owner[ri] >= 0 && closed.has(owner[ri])) return null;
              if (r.kind === "blank") return <tr key={ri} className="h-3" />;
              if (r.kind === "text")
                return (
                  <tr key={ri}>
                    <td colSpan={report.columns.length} className="px-2 py-1.5 text-[12.5px] italic text-slate-600">
                      {r.cells[0]}
                    </td>
                  </tr>
                );
              const collapsible = r.kind === "section" && hasLines.has(ri);
              return (
                <tr
                  key={ri}
                  className={cn(
                    r.kind === "section" && "font-semibold text-slate-900",
                    r.kind === "line" && "border-b border-slate-100",
                    r.kind === "total" && "border-b border-slate-300 font-semibold",
                    r.kind === "grand" && "border-y-2 border-slate-400 bg-slate-50 font-bold",
                  )}
                >
                  {r.cells.map((c, i) => {
                    const isNum = typeof c === "number";
                    const content = isNum ? formatBRL(c as number) : (c ?? "");
                    return (
                      <td key={i} className={cn("px-2 py-1.5", i === 0 && r.kind === "line" && "pl-4", (isNum || numericCols[i]) && "num", isNum && (c as number) < 0 && "text-rose-700")}>
                        {i === 0 && collapsible ? (
                          <button type="button" onClick={() => toggle(ri)} aria-expanded={!closed.has(ri)} className="inline-flex items-center gap-1 hover:text-brand-800">
                            {closed.has(ri) ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                            {content}
                          </button>
                        ) : i === 0 && r.href ? (
                          <Link href={r.href} className="hover:text-brand-800 hover:underline">
                            {content}
                          </Link>
                        ) : isNum && r.href && r.kind === "line" ? (
                          <Link href={r.href} className="link">
                            {content}
                          </Link>
                        ) : (
                          content
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {report.note && <p className="mt-3 text-[12px] text-slate-500">{report.note}</p>}
      {children}
    </div>
  );
}
