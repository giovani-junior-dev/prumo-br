import type { Metadata } from "next";
import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw } from "lucide-react";
import { currentUser } from "@/lib/permissoes";
import { painelDoUsuario } from "@/lib/servicos/painel";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionButton } from "@/components/ui/form";
import { editarPainel, restaurarPainelPadrao } from "@/app/acoes/painel";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Editar painel" };

/**
 * Editar painel: escolher, esconder e ordenar os cartões do início (spec 12, I10/X24). Cada usuário tem o seu.
 * Fica em /painel/personalizar porque "editar" na rota é tela de escrita (proxy e trava das páginas), e aqui
 * a leitura também mexe no próprio painel.
 */
export default async function EditarPainel() {
  const user = await currentUser();
  const { itens } = await painelDoUsuario(user.id);
  return (
    <>
      <PageHeader crumbs={[{ label: "Início", href: "/" }]} title="Editar painel" />
      <Page narrow>
        <div className="card max-w-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
            <p className="text-[12.5px] text-slate-600">A ordem vale da esquerda para a direita, de cima para baixo. Só você vê o seu painel.</p>
            <ActionButton action={restaurarPainelPadrao} fields={{}} size="sm" confirm="Voltar o painel para a ordem e os cartões padrão?">
              <RotateCcw /> Restaurar padrão
            </ActionButton>
          </div>
          <ol className="divide-y">
            {itens.map((c, i) => (
              <li key={c.id} className="flex items-center gap-2 px-5 py-2">
                <span className="w-6 text-right text-[12px] tabular-nums text-slate-400">{i + 1}</span>
                <span className={cn("flex-1 text-[13.5px]", c.visivel ? "text-slate-800" : "text-slate-400 line-through")}>{c.titulo}</span>
                {!c.visivel && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">escondido</span>}
                <ActionButton action={editarPainel} fields={{ op: "subir", id: c.id }} size="sm" variant="ghost" className={cn(i === 0 && "invisible")}>
                  <ArrowUp />
                  <span className="sr-only">Subir {c.titulo}</span>
                </ActionButton>
                <ActionButton action={editarPainel} fields={{ op: "descer", id: c.id }} size="sm" variant="ghost" className={cn(i === itens.length - 1 && "invisible")}>
                  <ArrowDown />
                  <span className="sr-only">Descer {c.titulo}</span>
                </ActionButton>
                <ActionButton action={editarPainel} fields={{ op: c.visivel ? "esconder" : "mostrar", id: c.id }} size="sm" variant="outline">
                  {c.visivel ? <EyeOff /> : <Eye />} {c.visivel ? "Esconder" : "Mostrar"}
                </ActionButton>
              </li>
            ))}
          </ol>
        </div>
      </Page>
    </>
  );
}
