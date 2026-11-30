"use client";
import { useState } from "react";
import * as D from "@radix-ui/react-dialog";
import { Check, Copy, X } from "lucide-react";
import type { ActionState } from "@/lib/acao";
import { Button } from "@/components/ui/button";
import { FormAcao, FormMessage, Submit, type Act, useAcaoSemReset } from "@/components/ui/form";
import { Input } from "@/components/ui/input";

/** Campo só de leitura com botão de copiar. */
export function Copiar({ valor, rotulo }: { valor: string; rotulo: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex gap-2">
      <Input readOnly value={valor} aria-label={rotulo} className="font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} />
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          await navigator.clipboard?.writeText(valor).catch(() => undefined);
          setCopiado(true);
        }}
      >
        {copiado ? <Check /> : <Copy />} {copiado ? "Copiado" : "Copiar"}
      </Button>
    </div>
  );
}

/**
 * Diálogo com formulário cuja ação devolve um `link` (convite, token de API) que a pessoa precisa copiar.
 * Depois do sucesso, o formulário dá lugar ao link; fechar limpa tudo.
 */
export function DialogoComLink({
  trigger,
  title,
  description,
  action,
  children,
  submitLabel,
  rotuloLink,
}: {
  trigger: React.ReactNode;
  title: string;
  description?: string;
  action: Act;
  children: React.ReactNode;
  submitLabel: string;
  rotuloLink: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [chave, setChave] = useState(0);
  return (
    <D.Root
      open={aberto}
      onOpenChange={(o) => {
        setAberto(o);
        if (o) setChave((k) => k + 1);
      }}
    >
      <D.Trigger asChild>{trigger}</D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
        <D.Content className="fixed left-1/2 top-[10vh] z-50 max-h-[80vh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 overflow-y-auto rounded-lg border bg-white p-5 shadow-2xl">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <D.Title className="text-base font-semibold text-slate-900">{title}</D.Title>
              <D.Description className={description ? "mt-0.5 text-[12.5px] text-slate-500" : "sr-only"}>{description ?? title}</D.Description>
            </div>
            <D.Close className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
              <X className="size-4" />
            </D.Close>
          </div>
          <Formulario key={chave} action={action} submitLabel={submitLabel} rotuloLink={rotuloLink}>
            {children}
          </Formulario>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Formulario({ action, children, submitLabel, rotuloLink }: { action: Act; children: React.ReactNode; submitLabel: string; rotuloLink: string }) {
  const { state, onSubmit, pending } = useAcaoSemReset<ActionState>(action, undefined);
  if (state?.link)
    return (
      <div className="space-y-3">
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-800 ring-1 ring-emerald-200">{state.ok}</p>
        <Copiar valor={state.link} rotulo={rotuloLink} />
        <div className="flex justify-end">
          <D.Close asChild>
            <Button type="button">Concluir</Button>
          </D.Close>
        </div>
      </div>
    );
  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="space-y-3">
      {children}
      <FormMessage state={state} />
      <div className="flex justify-end gap-2 pt-2">
        <D.Close asChild>
          <Button type="button" variant="outline">
            Cancelar
          </Button>
        </D.Close>
        <Submit>{submitLabel}</Submit>
      </div>
    </FormAcao>
  );
}
