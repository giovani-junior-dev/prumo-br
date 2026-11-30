"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as P from "@radix-ui/react-popover";
import { Bookmark, Copy, Loader2, Pencil, Share2, Trash2, Users } from "lucide-react";
import type { ActionState } from "@/lib/acao";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { compartilharVisao, duplicarVisao, excluirVisao, renomearVisao, salvarVisao } from "@/app/acoes/listas";
import { LIMITES } from "@/lib/limites";

export interface VisaoItem {
  id: string;
  name: string;
  query: string;
  shared: boolean;
  minha: boolean;
}

type Acao = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** Visões salvas da lista: abrir, salvar a atual, renomear, duplicar, excluir e compartilhar. */
export function Visoes({ lista, base, query, visoes, podeCompartilhar }: { lista: string; base: string; query: string; visoes: VisaoItem[]; podeCompartilhar: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<ActionState>(undefined);
  const [editando, setEditando] = useState<string | null>(null);
  const [ocupado, start] = useTransition();
  const atual = visoes.find((v) => v.query === query);

  function rodar(acao: Acao, campos: Record<string, string>, depois?: () => void) {
    start(async () => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(campos)) fd.set(k, v);
      const r = await acao(undefined, fd);
      setMsg(r);
      if (r?.ok) depois?.();
      router.refresh();
    });
  }

  return (
    <P.Root onOpenChange={() => setMsg(undefined)}>
      <P.Trigger asChild>
        <Button size="sm" variant="ghost">
          {ocupado ? <Loader2 className="animate-spin" /> : <Bookmark />} {atual ? atual.name : "Visões"}
        </Button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={4} className="z-50 w-80 rounded-md border bg-white p-2 text-[13px] shadow-lg">
          <p className="px-1 pb-1 text-[11.5px] font-semibold uppercase text-slate-500">Visões salvas</p>
          {visoes.length === 0 && <p className="px-1 py-1 text-slate-500">Nenhuma visão salva nesta lista.</p>}
          <ul className="max-h-64 overflow-y-auto">
            {visoes.map((v) => (
              <li key={v.id} className={cn("group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-50", v.id === atual?.id && "bg-brand-50/60")}>
                {editando === v.id ? (
                  <form
                    className="flex flex-1 gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const nome = String(new FormData(e.currentTarget).get("nome") ?? "");
                      rodar(renomearVisao, { id: v.id, nome }, () => setEditando(null));
                    }}
                  >
                    <Input name="nome" defaultValue={v.name} autoFocus className="h-7" aria-label="Novo nome" maxLength={LIMITES.nomeCurto} />
                    <Button size="sm" type="submit">
                      OK
                    </Button>
                  </form>
                ) : (
                  <>
                    <Link href={v.query ? `${base}?${v.query}` : base} className="min-w-0 flex-1 truncate py-1 font-medium text-brand-800 hover:underline">
                      {v.name}
                    </Link>
                    {v.shared && <Users className="size-3.5 shrink-0 text-slate-400" aria-label="Compartilhada" />}
                    <span className="flex shrink-0 opacity-60 group-hover:opacity-100">
                      {v.minha && (
                        <button type="button" className="rounded p-1 hover:bg-slate-200" onClick={() => setEditando(v.id)} aria-label={`Renomear ${v.name}`} title="Renomear">
                          <Pencil className="size-3.5" />
                        </button>
                      )}
                      <button type="button" className="rounded p-1 hover:bg-slate-200" onClick={() => rodar(duplicarVisao, { id: v.id })} aria-label={`Duplicar ${v.name}`} title="Duplicar">
                        <Copy className="size-3.5" />
                      </button>
                      {v.minha && podeCompartilhar && (
                        <button type="button" className={cn("rounded p-1 hover:bg-slate-200", v.shared && "text-brand-700")} onClick={() => rodar(compartilharVisao, { id: v.id })} aria-label={v.shared ? `Parar de compartilhar ${v.name}` : `Compartilhar ${v.name}`} title={v.shared ? "Parar de compartilhar" : "Compartilhar com todos"}>
                          <Share2 className="size-3.5" />
                        </button>
                      )}
                      {v.minha && (
                        <button
                          type="button"
                          className="rounded p-1 hover:bg-rose-50 hover:text-rose-600"
                          onClick={() => window.confirm(`Excluir a visão "${v.name}"?`) && rodar(excluirVisao, { id: v.id })}
                          aria-label={`Excluir ${v.name}`}
                          title="Excluir"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-2 space-y-1.5 border-t px-1 pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              rodar(salvarVisao, { lista, query, nome: String(fd.get("nome") ?? ""), compartilhada: fd.get("compartilhada") ? "on" : "" }, () => form.reset());
            }}
          >
            <p className="text-[11.5px] font-semibold uppercase text-slate-500">Salvar a visão atual</p>
            <div className="flex gap-1">
              <Input name="nome" placeholder="Nome da visão" className="h-8" aria-label="Nome da visão" maxLength={LIMITES.nomeCurto} />
              <Button size="sm" type="submit" disabled={ocupado}>
                Salvar
              </Button>
            </div>
            {podeCompartilhar && (
              <label className="flex items-center gap-2 text-[12.5px] text-slate-600">
                <input type="checkbox" name="compartilhada" className="size-4 accent-brand-700" /> Compartilhar com todos
              </label>
            )}
          </form>
          {msg && (msg.error || msg.ok) && <p className={cn("mt-2 rounded px-2 py-1 text-[12px]", msg.error ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800")}>{msg.error ?? msg.ok}</p>}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
