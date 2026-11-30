"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { formatBRL } from "@/lib/contabil/dinheiro";

/** Escolhe as contas bancárias da projeção. Grava `contas=id1,id2` no formulário (vazio = todas). */
export function AccountPicker({ banks }: { banks: { id: string; name: string; balance: number; selected: boolean }[] }) {
  const [chosen, setChosen] = useState(() => new Set(banks.filter((b) => b.selected).map((b) => b.id)));
  const all = chosen.size === banks.length;
  const total = banks.filter((b) => chosen.has(b.id)).reduce((s, b) => s + b.balance, 0);
  const toggle = (id: string) =>
    setChosen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) {
        if (next.size > 1) next.delete(id);
      } else next.add(id);
      return next;
    });

  return (
    <details className="relative">
      <summary className="flex h-8 w-full sm:w-64 cursor-pointer list-none items-center justify-between gap-2 rounded-md border bg-white px-2.5 text-[13px]">
        <span>
          {all ? "Todas as contas" : `${chosen.size} de ${banks.length} contas`} <b className="tabular-nums">{formatBRL(total)}</b>
        </span>
        <ChevronDown className="size-3.5 opacity-70" />
      </summary>
      <div className="absolute z-20 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-md border bg-white p-2 shadow-lg">
        {banks.map((b) => (
          <label key={b.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[13px] hover:bg-slate-50">
            <input type="checkbox" checked={chosen.has(b.id)} onChange={() => toggle(b.id)} className="size-4 accent-brand-700" />
            <span className="flex-1 truncate">{b.name}</span>
            <span className="tabular-nums text-slate-600">{formatBRL(b.balance)}</span>
          </label>
        ))}
        <p className="mt-1 px-1.5 text-[11.5px] text-slate-500">Clique em Atualizar para recalcular.</p>
      </div>
      <input type="hidden" name="contas" value={all ? "" : [...chosen].join(",")} />
    </details>
  );
}
