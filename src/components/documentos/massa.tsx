"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { ActionState } from "@/lib/acao";
import { FormAcao, useAcaoSemReset } from "@/components/ui/form";
import { Button } from "@/components/ui/button";

type Act = (prev: ActionState, fd: FormData) => Promise<ActionState>;

function Botao({ op, rotulo, confirmar, enviando }: { op: string; rotulo: string; confirmar?: string; enviando: boolean }) {
  return (
    <Button
      type="submit"
      name="op"
      value={op}
      size="sm"
      variant="outline"
      disabled={enviando}
      onClick={(e) => {
        if (confirmar && !window.confirm(confirmar)) e.preventDefault();
      }}
    >
      {enviando && <Loader2 className="animate-spin" />}
      {rotulo}
    </Button>
  );
}

/**
 * Barra de ações em massa de uma lista. As caixas de seleção das linhas ficam na tabela, ligadas a
 * este formulário pelo atributo `form` (name="ids"), e chegam todas juntas na action.
 */
export function AcoesEmMassa({ formId, acoes, action, campos }: { formId: string; acoes: { op: string; rotulo: string; confirmar?: string }[]; action: Act; campos?: React.ReactNode }) {
  const { state, onSubmit: enviar, pending } = useAcaoSemReset(action, undefined);
  const [marcadas, setMarcadas] = useState(0);
  const [opEnviada, setOpEnviada] = useState<string | null>(null);
  const caixas = () => Array.from(document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${formId}"]`));

  useEffect(() => {
    const contar = () => setMarcadas(caixas().filter((c) => c.checked).length);
    document.addEventListener("change", contar);
    return () => document.removeEventListener("change", contar);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <FormAcao
      id={formId}
      pending={pending}
      onSubmit={(e) => {
        setOpEnviada(((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? null);
        enviar(e);
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
        <input
          type="checkbox"
          aria-label="Selecionar todos"
          className="size-3.5 accent-brand-700"
          onChange={(e) => {
            caixas().forEach((c) => (c.checked = e.target.checked));
            setMarcadas(e.target.checked ? caixas().length : 0);
          }}
        />
        {marcadas ? `${marcadas} selecionado(s)` : "Selecionar"}
      </label>
      {campos /* spec 07: campos extras da ação (ex.: data planejada) */}
      {acoes.map((a) => (
        <Botao key={a.op} {...a} enviando={pending && opEnviada === a.op} />
      ))}
      {(state?.error || state?.ok) && <span className={state.error ? "text-[12px] text-rose-700" : "text-[12px] text-emerald-700"}>{state.error ?? state.ok}</span>}
    </FormAcao>
  );
}
