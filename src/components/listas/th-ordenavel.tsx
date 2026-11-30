import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { hrefLista, type Lista } from "@/lib/listas";
import { cn } from "@/lib/utils";

type Params = Record<string, string | undefined>;

/** Cabeçalho clicável: primeiro clique ordena decrescente, o segundo inverte. Volta à página 1. */
export function ThOrdenavel({ base, sp, lista, ordem, children, className }: { base: string; sp: Params; lista: Lista; ordem: string; children: React.ReactNode; className?: string }) {
  const ativa = lista.ordem === ordem;
  const dir = ativa && lista.dir === "desc" ? "asc" : "desc";
  const Seta = !ativa ? ArrowUpDown : lista.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={cn("th", className)} aria-sort={ativa ? (lista.dir === "asc" ? "ascending" : "descending") : "none"}>
      <Link href={hrefLista(base, sp, { ordem, dir, pagina: undefined })} className={cn("inline-flex items-center gap-1 hover:text-slate-900", ativa && "text-slate-900")}>
        {children}
        <Seta className={cn("size-3", !ativa && "opacity-40")} />
      </Link>
    </th>
  );
}
