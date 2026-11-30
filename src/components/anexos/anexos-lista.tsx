"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as D from "@radix-ui/react-dialog";
import { Download, Eye, FileImage, FileSpreadsheet, FileText, Loader2, Paperclip, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/contabil/datas";
import { cn } from "@/lib/utils";

export interface AnexoItem {
  id: string;
  fileName: string;
  mime: string;
  size: number;
  uploadedBy: string;
  createdAt: string;
}

const ACEITOS = ".pdf,.png,.jpg,.jpeg,.webp,.xml,.csv,.ofx,.txt,.xlsx";
const SEM_CONEXAO = "não foi possível falar com o servidor. Confira a conexão e tente de novo.";

export function formatarTamanho(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

const temPrevia = (mime: string) => mime === "application/pdf" || mime.startsWith("image/");

function Icone({ mime }: { mime: string }) {
  const cls = "size-4 shrink-0 text-slate-500";
  if (mime.startsWith("image/")) return <FileImage className={cls} />;
  if (mime.includes("spreadsheet") || mime === "text/csv") return <FileSpreadsheet className={cls} />;
  return <FileText className={cls} />;
}

export function AnexosLista({ ownerType, ownerId, write, itens, aceitos = ACEITOS, titulo = "Anexos" }: { ownerType: string; ownerId: string; write: boolean; itens: AnexoItem[]; aceitos?: string; titulo?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [enviando, setEnviando] = useState(false);
  const [arrastando, setArrastando] = useState(false);
  const [erro, setErro] = useState("");
  const [previa, setPrevia] = useState<AnexoItem | null>(null);

  async function enviar(arquivos: FileList | File[]) {
    setErro("");
    setEnviando(true);
    const falhas: string[] = [];
    try {
      for (const f of Array.from(arquivos)) {
        const fd = new FormData();
        fd.set("ownerType", ownerType);
        fd.set("ownerId", ownerId);
        fd.set("arquivo", f);
        try {
          const r = await fetch("/api/anexos", { method: "POST", body: fd });
          if (!r.ok) falhas.push(`${f.name}: ${await r.text()}`);
        } catch {
          falhas.push(`${f.name}: ${SEM_CONEXAO}`);
        }
      }
    } finally {
      // Erro de rede não pode deixar o botão travado em "enviando".
      setEnviando(false);
      if (input.current) input.current.value = "";
    }
    if (falhas.length) setErro(falhas.join(" "));
    router.refresh();
  }

  async function excluir(a: AnexoItem) {
    if (!window.confirm(`Excluir o anexo "${a.fileName}"?`)) return;
    try {
      const r = await fetch(`/api/anexos/${a.id}`, { method: "DELETE" });
      if (!r.ok) setErro(await r.text());
    } catch {
      setErro(`${a.fileName}: ${SEM_CONEXAO}`);
    }
    router.refresh();
  }

  return (
    <section className="card">
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-slate-800">
          <Paperclip className="size-4 text-slate-500" /> {titulo} {itens.length > 0 && <span className="font-normal text-slate-500">· {itens.length}</span>}
        </h2>
        {write && (
          <>
            <input ref={input} type="file" multiple accept={aceitos} className="hidden" onChange={(e) => e.target.files?.length && enviar(e.target.files)} aria-label="Escolher arquivo para anexar" />
            <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()} disabled={enviando}>
              {enviando ? <Loader2 className="animate-spin" /> : <Upload />} Anexar arquivo
            </Button>
          </>
        )}
      </div>
      <div
        className={cn("mx-5 my-4 rounded-md", write && "border border-dashed", arrastando && "border-brand-600 bg-brand-50/50")}
        onDragOver={(e) => {
          if (!write) return;
          e.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => {
          if (!write) return;
          e.preventDefault();
          setArrastando(false);
          if (e.dataTransfer.files.length) enviar(e.dataTransfer.files);
        }}
      >
        {itens.length === 0 ? (
          <p className="px-4 py-5 text-center text-[12.5px] text-slate-500">{write ? "Arraste arquivos para cá ou use Anexar arquivo. PDF, imagens, XML, CSV, OFX, TXT ou XLSX até 10 MB." : "Nenhum anexo."}</p>
        ) : (
          <ul className="divide-y">
            {itens.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                <Icone mime={a.mime} />
                <span className="min-w-0 flex-1">
                  {temPrevia(a.mime) ? (
                    <button type="button" className="link truncate text-left font-medium" onClick={() => setPrevia(a)}>
                      {a.fileName}
                    </button>
                  ) : (
                    <a className="link truncate font-medium" href={`/api/anexos/${a.id}`}>
                      {a.fileName}
                    </a>
                  )}
                  <span className="block text-[11.5px] text-slate-500">
                    {formatarTamanho(a.size)} · {a.uploadedBy} · {formatDate(a.createdAt)}
                  </span>
                </span>
                {temPrevia(a.mime) && (
                  <button type="button" onClick={() => setPrevia(a)} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={`Ver ${a.fileName}`}>
                    <Eye className="size-4" />
                  </button>
                )}
                <a href={`/api/anexos/${a.id}`} download className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={`Baixar ${a.fileName}`}>
                  <Download className="size-4" />
                </a>
                {write && (
                  <button type="button" onClick={() => excluir(a)} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label={`Excluir ${a.fileName}`}>
                    <Trash2 className="size-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {erro && <p className="mx-5 -mt-2 mb-4 rounded-md bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700 ring-1 ring-rose-200">{erro}</p>}
      <D.Root open={!!previa} onOpenChange={(o) => !o && setPrevia(null)}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-slate-900/50" />
          <D.Content className="fixed left-1/2 top-[5vh] z-50 flex h-[90vh] w-[calc(100vw-2rem)] max-w-4xl -translate-x-1/2 flex-col rounded-lg border bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b px-4 py-2.5">
              <D.Title className="truncate text-[14px] font-semibold text-slate-900">{previa?.fileName}</D.Title>
              <D.Description className="sr-only">Prévia do anexo</D.Description>
              <D.Close className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
                <X className="size-4" />
              </D.Close>
            </div>
            {previa &&
              (previa.mime.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/anexos/${previa.id}`} alt={previa.fileName} className="m-auto max-h-full max-w-full object-contain p-4" />
              ) : (
                <iframe src={`/api/anexos/${previa.id}`} title={previa.fileName} className="h-full w-full" />
              ))}
          </D.Content>
        </D.Portal>
      </D.Root>
    </section>
  );
}
