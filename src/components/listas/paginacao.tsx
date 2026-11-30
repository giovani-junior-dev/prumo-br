import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { hrefLista, TAMANHOS, type Lista } from "@/lib/listas";
import { cn } from "@/lib/utils";

type Params = Record<string, string | undefined>;

/** Rodapé da lista: faixa mostrada, total, troca de página e itens por página (25/50/100/200). */
export function Paginacao({ base, sp, lista, total }: { base: string; sp: Params; lista: Lista; total: number }) {
  const paginas = Math.max(1, Math.ceil(total / lista.tamanho));
  // Página além da última (link antigo, itens excluídos): vai para a última em vez de mostrar "26–2 de 2".
  if (lista.pagina > paginas) redirect(hrefLista(base, sp, { pagina: paginas > 1 ? paginas : undefined }));
  const de = total === 0 ? 0 : lista.skip + 1;
  const ate = Math.min(lista.skip + lista.take, total);
  const ir = (pagina: number) => hrefLista(base, sp, { pagina: pagina > 1 ? pagina : undefined });
  const botao = "inline-flex size-7 items-center justify-center rounded border text-slate-600 hover:bg-slate-50";
  return (
    <nav aria-label="Paginação" className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2 text-[12px] text-slate-500">
      <span>
        Mostrando {de}–{ate} de {total} {total === 1 ? "item" : "itens"}
      </span>
      <span className="flex items-center gap-3">
        <span className="flex items-center gap-1">
          Por página:
          {TAMANHOS.map((t) => (
            <Link key={t} href={hrefLista(base, sp, { tamanho: t === TAMANHOS[0] ? undefined : t, pagina: undefined })} className={cn("rounded px-1.5 py-0.5", t === lista.tamanho ? "bg-brand-50 font-semibold text-brand-800" : "hover:bg-slate-100")}>
              {t}
            </Link>
          ))}
        </span>
        <span className="flex items-center gap-1">
          {lista.pagina > 1 ? (
            <Link href={ir(lista.pagina - 1)} className={botao} aria-label="Página anterior">
              <ChevronLeft className="size-4" />
            </Link>
          ) : (
            <span className={cn(botao, "opacity-40")} aria-hidden>
              <ChevronLeft className="size-4" />
            </span>
          )}
          <span className="tabular-nums">
            Página {lista.pagina} de {paginas}
          </span>
          {lista.pagina < paginas ? (
            <Link href={ir(lista.pagina + 1)} className={botao} aria-label="Próxima página">
              <ChevronRight className="size-4" />
            </Link>
          ) : (
            <span className={cn(botao, "opacity-40")} aria-hidden>
              <ChevronRight className="size-4" />
            </span>
          )}
        </span>
      </span>
    </nav>
  );
}
