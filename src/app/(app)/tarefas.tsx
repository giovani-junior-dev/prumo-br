"use client";
import Link from "next/link";
import { Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { criarTarefa, concluirTarefa, excluirTarefa } from "@/app/acoes/tarefas";
import { FormAcao, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { LIMITES } from "@/lib/limites";

type Group = { title: string; items: { text: string; sub?: string; href: string; alert?: boolean }[] };

export function TaskList({ tasks, groups, write }: { tasks: { id: string; title: string }[]; groups: Group[]; write: boolean }) {
  const { state, onSubmit: add, pending: pAdd } = useAcaoSemReset(criarTarefa, undefined);
  const { onSubmit: done, pending: pDone } = useAcaoSemReset(concluirTarefa, undefined);
  const { onSubmit: remove, pending: pRemove } = useAcaoSemReset(excluirTarefa, undefined);
  const error = state?.error;
  return (
    <div className="-mx-5">
      {/* Com erro da ação o form não é resetado; no sucesso ele limpa como antes. Sem key={Math.random()}:
          ela remontava o formulário a cada render (concluir ou excluir outra tarefa) e apagava o que estava sendo digitado. */}
      {write && (
        <FormAcao onSubmit={add} pending={pAdd} className="flex items-center gap-2 px-5 pb-3">
          <input name="title" maxLength={LIMITES.assunto} placeholder="Escreva uma tarefa" className="h-8 flex-1 rounded-md border border-input px-2.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-ring/30" />
          <button className="rounded-full p-1 text-slate-500 hover:bg-slate-100" aria-label="Adicionar tarefa">
            <Plus className="size-4" />
          </button>
        </FormAcao>
      )}
      {error && <p className="px-5 pb-2 text-[12px] text-rose-700">{error}</p>}
      {groups
        .filter((g) => g.items.length)
        .map((g) => (
          <div key={g.title} className="border-t py-2">
            <p className="flex items-center gap-1.5 px-5 pb-1 text-[13px] font-medium text-slate-700">
              <ChevronDown className="size-3.5" /> {g.title}
            </p>
            {g.items.map((i) => (
              <Link key={i.text} href={i.href} className={cn("block border-l-[3px] py-1.5 pl-[37px] pr-5 hover:bg-slate-50", i.alert ? "border-rose-600" : "border-transparent")}>
                <span className="block text-[13px] text-slate-800">{i.text}</span>
                {i.sub && <span className="block text-[12px] text-slate-500">{i.sub}</span>}
              </Link>
            ))}
          </div>
        ))}
      {tasks.length > 0 && (
        <div className="border-t py-2">
          <p className="flex items-center gap-1.5 px-5 pb-1 text-[13px] font-medium text-slate-700">
            <ChevronDown className="size-3.5" /> Minhas tarefas
          </p>
          {tasks.map((t) => (
            <div key={t.id} className="group flex items-center gap-1 py-1.5 pl-[37px] pr-5 hover:bg-slate-50">
              <span className="flex-1 text-[13px] text-slate-800">{t.title}</span>
              {write && (
                <>
                  <FormAcao onSubmit={done} pending={pDone}>
                    <input type="hidden" name="id" value={t.id} />
                    <button className="rounded p-0.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-700" title="Concluir" aria-label="Concluir tarefa">
                      <Check className="size-4" />
                    </button>
                  </FormAcao>
                  <FormAcao onSubmit={remove} pending={pRemove}>
                    <input type="hidden" name="id" value={t.id} />
                    <button className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" title="Excluir" aria-label="Excluir tarefa">
                      <Trash2 className="size-4" />
                    </button>
                  </FormAcao>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
