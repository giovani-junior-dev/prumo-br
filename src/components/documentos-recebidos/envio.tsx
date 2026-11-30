"use client";
import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { enviarDocumentos } from "@/app/acoes/documentos-recebidos";
import { Button } from "@/components/ui/button";
import { FormAcao, FormMessage, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";

/** Arrastar ou escolher vários arquivos para a caixa de documentos. */
export function EnvioDocumentos({ pasta = "", destacar = false }: { pasta?: string; destacar?: boolean }) {
  const { state, onSubmit, pending } = useAcaoSemReset(enviarDocumentos, undefined);
  const [sobre, setSobre] = useState(false);
  const [nomes, setNomes] = useState<string[]>([]);
  const [grande, setGrande] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state?.ok) {
      setNomes([]);
      setGrande(false);
    }
  }, [state]);

  function soltar(e: React.DragEvent) {
    e.preventDefault();
    setSobre(false);
    if (!input.current || !e.dataTransfer.files.length) return;
    input.current.files = e.dataTransfer.files;
    escolher(e.dataTransfer.files);
  }

  function escolher(arquivos: FileList | null) {
    setNomes([...(arquivos ?? [])].map((f) => f.name));
    setGrande(passaDoLimiteArquivo(arquivos ?? [], LIMITES_ARQUIVO.envioCaixa));
  }

  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="card p-4">
      <input type="hidden" name="pasta" value={pasta} />
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setSobre(true);
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={soltar}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed px-4 py-6 text-center text-[13px] text-slate-600",
          sobre ? "border-brand-600 bg-brand-50" : destacar ? "border-brand-300" : "border-slate-200 hover:bg-slate-50",
        )}
      >
        <FileUp className="size-5 text-slate-500" />
        <span>{nomes.length ? nomes.join(", ") : "Arraste os arquivos aqui ou clique para escolher"}</span>
        <span className="text-[12px] text-slate-500">PDF, imagem, XML, CSV, OFX ou planilha · até 5 MB por envio</span>
        <input ref={input} type="file" name="arquivos" multiple className="sr-only" onChange={(e) => escolher(e.target.files)} />
      </label>
      {grande && <p className="mt-2 text-[12.5px] text-rose-700">{LIMITES_ARQUIVO.envioCaixa.mensagem}</p>}
      <div className="mt-3 flex justify-end">
        <Button type="submit" disabled={pending || !nomes.length || grande}>
          {pending && <Loader2 className="animate-spin" />} Enviar {nomes.length > 1 ? `${nomes.length} arquivos` : "arquivo"}
        </Button>
      </div>
      <FormMessage state={state} />
    </FormAcao>
  );
}
