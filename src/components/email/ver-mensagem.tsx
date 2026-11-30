"use client";
import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Mostra uma mensagem (ou prévia de modelo) num diálogo; o HTML roda em iframe isolado, sem scripts. */
export function VerMensagem({ rotulo, titulo, cabecalho, html }: { rotulo: string; titulo: string; cabecalho?: [string, string][]; html: string }) {
  return (
    <D.Root>
      <D.Trigger asChild>
        <Button size="sm" variant="ghost">
          {rotulo}
        </Button>
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40" />
        <D.Content className="fixed left-1/2 top-[8vh] z-50 flex max-h-[84vh] w-[calc(100vw-2rem)] max-w-2xl -translate-x-1/2 flex-col rounded-lg border bg-white shadow-2xl">
          <div className="flex items-start justify-between gap-4 border-b px-5 py-3">
            <div className="min-w-0">
              <D.Title className="truncate text-base font-semibold text-slate-900">{titulo}</D.Title>
              <D.Description className="sr-only">Conteúdo do e-mail</D.Description>
              {cabecalho && (
                <dl className="mt-1 grid grid-cols-[80px_1fr] gap-x-2 text-[12.5px]">
                  {cabecalho.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-slate-500">{k}</dt>
                      <dd className="truncate text-slate-800">{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
            <D.Close className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
              <X className="size-4" />
            </D.Close>
          </div>
          <iframe sandbox="" srcDoc={html} title={titulo} className="h-[50vh] w-full" />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
