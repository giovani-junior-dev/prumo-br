"use client";
import { createContext, startTransition, useActionState, useContext, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Loader2, X } from "lucide-react";
import * as D from "@radix-ui/react-dialog";
import type { ActionState } from "@/lib/acao";
import { deuErro } from "@/lib/form-erro";
import { Button, type ButtonProps } from "./button";
import { cn } from "@/lib/utils";

export type Act = (prev: ActionState, fd: FormData) => Promise<ActionState>;

const PendenteCtx = createContext<{ pending: boolean } | null>(null);

export function FormMessage({ state }: { state: ActionState }) {
  if (!state?.error && !state?.ok) return null;
  return (
    <p role="status" className={cn("mt-3 rounded-md px-3 py-2 text-[12.5px]", state.error ? "bg-rose-50 text-rose-700 ring-1 ring-rose-200" : "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200")}>
      {state.error ?? state.ok}
    </p>
  );
}

/**
 * Roda uma server action via onSubmit (em vez de <form action>): com erro o form NÃO é resetado,
 * então quem errou um campo corrige só ele. No sucesso, limpa como antes.
 */
export function useAcaoSemReset<S>(
  action: (prev: S, fd: FormData) => Promise<S>,
  inicial: S,
): { state: S; onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; pending: boolean } {
  const [state, run, pending] = useActionState<S, FormData>(
    action as unknown as (state: Awaited<S>, payload: FormData) => Promise<S>,
    inicial as unknown as Awaited<S>,
  );
  const ref = useRef<HTMLFormElement | null>(null);
  const submeteuRef = useRef(false);
  useEffect(() => {
    if (pending || !submeteuRef.current) return;
    submeteuRef.current = false;
    if (ref.current && !deuErro(state)) ref.current.reset();
  }, [state, pending]);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    ref.current = e.currentTarget;
    submeteuRef.current = true;
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => {
      run(fd);
    });
  };
  return { state: state as S, onSubmit, pending };
}

/** <form onSubmit> que entrega `pending` ao <Submit> de dentro (contexto). Aceita as props de <form> menos action/onSubmit. */
export function FormAcao(p: { onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; pending?: boolean } & Omit<React.FormHTMLAttributes<HTMLFormElement>, "action" | "onSubmit">) {
  const { onSubmit, pending, ...resto } = p;
  const form = <form onSubmit={onSubmit} {...resto} />;
  if (pending === undefined) return form;
  return <PendenteCtx.Provider value={{ pending }}>{form}</PendenteCtx.Provider>;
}

/** Formulário ligado a uma server action, com mensagem de erro/sucesso. Sem reset automático em erro. */
export function ActionForm({
  action,
  children,
  className,
  onOk,
  resetOnOk,
  id,
}: {
  action: Act;
  children: React.ReactNode;
  className?: string;
  onOk?: () => void;
  resetOnOk?: boolean;
  id?: string;
}) {
  const { state, onSubmit, pending } = useAcaoSemReset(action, undefined);
  const onOkRef = useRef(onOk);
  onOkRef.current = onOk;
  useEffect(() => {
    if (state?.ok) onOkRef.current?.();
  }, [state]);
  return (
    <FormAcao onSubmit={onSubmit} className={className} id={id} pending={pending}>
      {children}
      <FormMessage state={state} />
    </FormAcao>
  );
}

export function Submit({ children, ...p }: ButtonProps) {
  const ctx = useContext(PendenteCtx);
  const { pending: pendenteDoForm } = useFormStatus();
  const pending = ctx ? ctx.pending : pendenteDoForm;
  return (
    <Button type="submit" {...p} disabled={pending || p.disabled}>
      {pending && <Loader2 className="animate-spin" />}
      {children}
    </Button>
  );
}

/** Um botão que dispara uma ação, com campos ocultos e confirmação opcional. */
export function ActionButton({
  action,
  fields,
  children,
  variant = "outline",
  size,
  confirm,
  className,
}: {
  action: Act;
  fields: Record<string, string>;
  children: React.ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  confirm?: string;
  className?: string;
}) {
  const { state, onSubmit, pending } = useAcaoSemReset(action, undefined);
  return (
    <FormAcao
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) {
          e.preventDefault();
          return;
        }
        onSubmit(e);
      }}
      className={cn("inline-flex flex-col items-start", className)}
      pending={pending}
    >
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Submit variant={variant} size={size}>
        {children}
      </Submit>
      {state?.error && <span className="mt-1 max-w-[260px] text-[11.5px] text-rose-700">{state.error}</span>}
      {state?.ok && (
        <span role="status" className="mt-1 max-w-[260px] text-[11.5px] text-emerald-700">
          {state.ok}
        </span>
      )}
    </FormAcao>
  );
}

/**
 * Diálogo com formulário: fecha sozinho quando a ação retorna ok. Sem `trigger`, quem abre e fecha é
 * quem chama (`open` e `onOpenChange`), para um diálogo servir várias linhas de uma lista.
 */
export function FormDialog({
  trigger,
  open: abertoDeFora,
  onOpenChange,
  title,
  description,
  action,
  children,
  submitLabel = "Salvar",
  wide,
}: {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: string;
  action: Act;
  children: React.ReactNode;
  submitLabel?: string;
  wide?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [key, setKey] = useState(0);
  const open = abertoDeFora ?? aberto;
  const setOpen = (o: boolean) => {
    setAberto(o);
    onOpenChange?.(o);
  };
  return (
    <D.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setKey((k) => k + 1);
      }}
    >
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
        <D.Content className={cn("fixed left-1/2 top-[10vh] z-50 max-h-[80vh] w-[calc(100vw-2rem)] -translate-x-1/2 overflow-y-auto rounded-lg border bg-white p-5 shadow-2xl", wide ? "max-w-2xl" : "max-w-md")}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <D.Title className="text-base font-semibold text-slate-900">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-[12.5px] text-slate-500">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
              <X className="size-4" />
            </D.Close>
          </div>
          <ActionForm key={key} action={action} onOk={() => setOpen(false)} className="space-y-3">
            {children}
            <div className="flex justify-end gap-2 pt-2">
              <D.Close asChild>
                <Button type="button" variant="outline">
                  Cancelar
                </Button>
              </D.Close>
              <Submit>{submitLabel}</Submit>
            </div>
          </ActionForm>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
