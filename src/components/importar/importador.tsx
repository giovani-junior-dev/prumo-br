"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, FileUp, Loader2 } from "lucide-react";
import type { ActionState } from "@/lib/acao";
import { modeloCsv, type TipoCampo } from "@/lib/importar/csv";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";
import type { Previa } from "@/lib/importar/servidor";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form";
import { cn } from "@/lib/utils";

export interface CampoImportador {
  chave: string;
  rotulo?: string;
  obrigatorio?: boolean;
  tipo?: TipoCampo;
  /** Coluna só da prévia (ex.: situação calculada pela tela); fica fora do modelo para baixar. */
  soPrevia?: boolean;
}

const PASSOS = ["Arquivo", "Prévia", "Confirmar"];

function mostrar(tipo: TipoCampo | undefined, v: string) {
  if (v === "") return "";
  if (tipo === "dinheiro") return formatBRL(Number(v));
  if (tipo === "data") return formatDate(`${v}T12:00:00Z`);
  if (tipo === "booleano") return v === "true" ? "Sim" : "Não";
  if (tipo === "numero") return Number(v).toLocaleString("pt-BR");
  return v;
}

/**
 * Importador CSV em 3 passos: escolher o arquivo (com modelo para baixar), ver a prévia com os erros
 * por linha e confirmar. Nada é gravado antes de Confirmar; `confirmar` grava numa transação só
 * (src/lib/importar/servidor.ts).
 */
export function Importador({
  titulo,
  campos,
  nomeModelo,
  previa,
  confirmar,
  extras = [],
  escolha,
  parcial,
}: {
  titulo: string;
  campos: CampoImportador[];
  nomeModelo: string;
  previa: (prev: ActionState, fd: FormData) => Promise<{ previa: Previa } | ActionState>;
  confirmar: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  /** Colunas que não vêm do arquivo e só aparecem na prévia (ex.: contato novo). */
  extras?: CampoImportador[];
  /** Escolha feita no passo de confirmação, enviada junto com o arquivo (ex.: gravar como rascunho ou aprovada). */
  escolha?: { nome: string; rotulo: string; opcoes: { valor: string; rotulo: string }[] };
  /** Spec 04: permite confirmar com linhas com erro; só as válidas são gravadas. */
  parcial?: boolean;
}) {
  const doArquivo = campos.filter((c) => !c.soPrevia);
  const router = useRouter();
  const [passo, setPasso] = useState(0);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [dados, setDados] = useState<Previa | null>(null);
  const [estado, setEstado] = useState<ActionState>(undefined);
  const [ocupado, start] = useTransition();
  const [escolhido, setEscolhido] = useState(escolha?.opcoes[0]?.valor ?? "");
  const colunas = [...campos, ...extras];

  const comArquivo = () => {
    const fd = new FormData();
    if (arquivo) fd.set("arquivo", arquivo);
    if (escolha) fd.set(escolha.nome, escolhido);
    return fd;
  };

  function baixarModelo() {
    const url = URL.createObjectURL(new Blob([modeloCsv(doArquivo)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nomeModelo;
    a.click();
    URL.revokeObjectURL(url);
  }

  function verPrevia() {
    if (arquivo && passaDoLimiteArquivo([arquivo], LIMITES_ARQUIVO.csv)) {
      setEstado({ error: LIMITES_ARQUIVO.csv.mensagem });
      return;
    }
    setEstado(undefined);
    start(async () => {
      try {
        const r = await previa(undefined, comArquivo());
        if (r && "previa" in r) {
          setDados(r.previa);
          setPasso(1);
        } else setEstado(r);
      } catch {
        // O erro da leitura volta como mensagem (acao); aqui só falha de rede, cujo texto não é para o usuário.
        setEstado({ error: "Não foi possível ler o arquivo. Confira a conexão e tente de novo." });
      }
    });
  }

  function gravar() {
    start(async () => {
      const r = await confirmar(undefined, comArquivo());
      setEstado(r);
      if (r?.ok) {
        setPasso(2);
        router.refresh();
      }
    });
  }

  function recomecar() {
    setPasso(0);
    setArquivo(null);
    setDados(null);
    setEstado(undefined);
  }

  return (
    <section className="card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <h2 className="text-[15px] font-semibold text-slate-800">{titulo}</h2>
        <ol className="flex items-center gap-2 text-[12px]">
          {PASSOS.map((p, i) => (
            <li key={p} className={cn("flex items-center gap-1.5", i === passo ? "font-semibold text-brand-800" : "text-slate-500")}>
              <span className={cn("flex size-5 items-center justify-center rounded-full text-[11px]", i <= passo ? "bg-brand-700 text-white" : "bg-slate-200 text-slate-600")}>{i + 1}</span>
              {p}
            </li>
          ))}
        </ol>
      </div>

      <div className="px-5 py-4 text-[13px]">
        {passo === 0 && (
          <div className="space-y-3">
            <p className="text-slate-600">
              Colunas: {doArquivo.map((c) => `${c.rotulo ?? c.chave}${c.obrigatorio ? " *" : ""}`).join(", ")}. Separador ponto e vírgula ou vírgula; valores como 1.234,56 e datas dd/mm/aaaa.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 hover:bg-slate-50">
                <FileUp className="size-4 text-slate-500" />
                <span>{arquivo ? arquivo.name : "Escolher arquivo CSV"}</span>
                <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
              </label>
              <Button type="button" variant="ghost" size="sm" onClick={baixarModelo}>
                <Download /> Baixar modelo
              </Button>
            </div>
            <Button type="button" onClick={verPrevia} disabled={!arquivo || ocupado}>
              {ocupado && <Loader2 className="animate-spin" />} Ver prévia
            </Button>
          </div>
        )}

        {passo === 1 && dados && (
          <div className="space-y-3">
            <p>
              <b>{dados.validas}</b> de {dados.total} linha(s) prontas para importar
              {dados.erros.length > 0 && (
                <>
                  {" "}
                  · <span className="font-medium text-rose-700">{dados.erros.length} erro(s)</span>
                </>
              )}
              .
            </p>
            {dados.resumo && <p className="text-slate-600">{dados.resumo}</p>}
            {dados.erros.length > 0 && (
              <div className="max-h-60 overflow-x-auto overflow-y-auto rounded-md border border-rose-200">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-rose-50 text-rose-800">
                    <tr>
                      <th className="th w-16">Linha</th>
                      <th className="th w-32">Campo</th>
                      <th className="th">Erro</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {dados.erros.map((e, i) => (
                      <tr key={i}>
                        <td className="td tabular-nums">{e.linha}</td>
                        <td className="td">{campos.find((c) => c.chave === e.campo)?.rotulo ?? e.campo}</td>
                        <td className="td">{e.mensagem}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {dados.amostra.length > 0 && (
              <div className="max-h-72 overflow-x-auto overflow-y-auto rounded-md border">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-slate-50">
                    <tr>
                      {colunas.map((c) => (
                        <th key={c.chave} className="th">
                          {c.rotulo ?? c.chave}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {dados.amostra.map((l, i) => (
                      <tr key={i}>
                        {colunas.map((c) => (
                          <td key={c.chave} className="td">
                            {mostrar(c.tipo, l[c.chave] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {escolha && (
              <label className="flex items-center gap-2">
                <span className="text-slate-600">{escolha.rotulo}</span>
                <select value={escolhido} onChange={(e) => setEscolhido(e.target.value)} className="h-8 rounded-md border px-2 text-[13px]">
                  {escolha.opcoes.map((o) => (
                    <option key={o.valor} value={o.valor}>
                      {o.rotulo}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={recomecar} disabled={ocupado}>
                Voltar
              </Button>
              <Button type="button" onClick={gravar} disabled={ocupado || (dados.erros.length > 0 && !parcial) || dados.validas === 0}>
                {ocupado && <Loader2 className="animate-spin" />} Confirmar importação
              </Button>
            </div>
            {dados.erros.length > 0 && (
              <p className="text-[12px] text-slate-500">
                {parcial ? "As linhas com erro ficam de fora; as demais são gravadas ao confirmar. Nada foi gravado ainda." : "Corrija os erros no arquivo e envie de novo. Nada foi gravado."}
              </p>
            )}
          </div>
        )}

        {passo === 2 && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-emerald-800">
              <CheckCircle2 className="size-4" /> {estado?.ok}
            </p>
            <Button type="button" variant="outline" onClick={recomecar}>
              Importar outro arquivo
            </Button>
          </div>
        )}
        {passo !== 2 && <FormMessage state={estado} />}
      </div>
    </section>
  );
}
