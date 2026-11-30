"use client";
import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { COLLAPSED_KEY, readCollapsed, toggleCollapsed } from "@/lib/relatorios/secoes";
import { cn } from "@/lib/utils";

function load(): string[] {
  try {
    return readCollapsed(window.localStorage.getItem(COLLAPSED_KEY));
  } catch {
    return [];
  }
}

function save(list: string[]) {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(list));
  } catch {
    // Sem armazenamento (janela privada): a seção recolhe só nesta visita.
  }
}

/** Seção da lista de relatórios que recolhe ao clicar no título e lembra o estado no navegador. */
export function CollapsibleSection({ id, title, className, children }: { id: string; title: React.ReactNode; className?: string; children: React.ReactNode }) {
  // Começa aberta (igual ao HTML do servidor) e aplica o estado salvo depois de montar.
  const [open, setOpen] = useState(true);
  useEffect(() => setOpen(!load().includes(id)), [id]);
  const toggle = () => {
    const next = toggleCollapsed(load(), id);
    save(next);
    setOpen(!next.includes(id));
  };
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <section className={className}>
      <h3 className={cn("flex items-center gap-2 font-semibold text-slate-800", open && "mb-2")}>
        <button type="button" onClick={toggle} aria-expanded={open} className="flex items-center gap-2 rounded hover:text-brand-800">
          <Icon className="size-4" /> {title}
        </button>
      </h3>
      {open && children}
    </section>
  );
}
