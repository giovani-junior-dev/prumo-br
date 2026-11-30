"use client";
import { useMemo, useState } from "react";
import { FileUp } from "lucide-react";
import { salvarAjusteAcao } from "@/app/acoes/produtos";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { lerNumeroBR } from "@/lib/importar/csv";
import { arredondarQtd, lerContagem, valorAjuste } from "@/lib/contabil/estoque";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { FormAcao, FormMessage, Submit, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { LIMITES } from "@/lib/limites";

export interface ItemGrade {
  id: string;
  code: string;
  name: string;
  categoria: string;
  atual: number;
  /** Quantidade contada em texto (vazio = item fora do ajuste). */
  contada: string;
  /** Custo unitário em centavos. */
  custo: number;
}

type LinhaEnviada = { itemId: string; quantityAfter: number; unitCost: number };

const centavosParaTexto = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/**
 * Grade do ajuste: quantidade atual, contada e custo de cada item com controle de estoque.
 * A contagem pode vir de um CSV (código; quantidade contada; custo opcional). `outrasLinhas` são linhas
 * do rascunho fora do filtro de categoria, que continuam no ajuste.
 */
export function GradeAjuste({ id, data, motivo, itens, outrasLinhas = [] }: { id: string; data: string; motivo: string; itens: ItemGrade[]; outrasLinhas?: LinhaEnviada[] }) {
  const { state, onSubmit, pending } = useAcaoSemReset(salvarAjusteAcao, undefined);
  const [contadas, setContadas] = useState<Record<string, string>>(() => Object.fromEntries(itens.map((i) => [i.id, i.contada])));
  const [custos, setCustos] = useState<Record<string, string>>(() => Object.fromEntries(itens.map((i) => [i.id, centavosParaTexto(i.custo)])));
  const [aviso, setAviso] = useState<{ ok?: string; erros?: string[] }>({});

  const linhas = useMemo(
    () =>
      itens.map((i) => {
        const texto = contadas[i.id]?.trim() ?? "";
        const contada = texto === "" ? null : lerNumeroBR(texto);
        const custo = parseBRL(custos[i.id] ?? "");
        const invalida = (texto !== "" && (contada === null || contada < 0)) || custo === null || custo < 0;
        const diferenca = contada === null ? 0 : arredondarQtd(contada - i.atual);
        const valor = contada === null || custo === null ? 0 : valorAjuste({ quantityBefore: i.atual, quantityAfter: contada, unitCost: custo });
        return { ...i, texto, contada, custo, invalida, diferenca, valor };
      }),
    [itens, contadas, custos],
  );
  const enviadas: LinhaEnviada[] = [
    ...outrasLinhas,
    ...linhas.filter((l) => l.contada !== null && !l.invalida).map((l) => ({ itemId: l.id, quantityAfter: l.contada!, unitCost: l.custo! })),
  ];
  const temInvalida = linhas.some((l) => l.invalida);
  const total = linhas.reduce((s, l) => s + l.valor, 0);

  async function importarContagem(arquivo: File | undefined) {
    if (!arquivo) return;
    const { contagem, erros } = lerContagem(await arquivo.text(), itens.map((i) => i.code));
    const porCodigo = new Map(itens.map((i) => [i.code.toUpperCase(), i.id]));
    setContadas((c) => ({ ...c, ...Object.fromEntries(contagem.map((x) => [porCodigo.get(x.codigo)!, String(x.quantidade).replace(".", ",")])) }));
    setCustos((c) => ({ ...c, ...Object.fromEntries(contagem.filter((x) => x.custo !== null).map((x) => [porCodigo.get(x.codigo)!, centavosParaTexto(x.custo!)])) }));
    setAviso({ ok: `${contagem.length} item(ns) preenchido(s) pela contagem.`, erros: erros.map((e) => `Linha ${e.linha}: ${e.mensagem}`) });
  }

  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="linhas" value={JSON.stringify(enviadas)} />
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <Field label="Data" className="w-44">
          <Input type="date" name="date" defaultValue={data} required />
        </Field>
        <Field label="Motivo" className="min-w-[260px] flex-1">
          <Input name="reason" defaultValue={motivo} maxLength={LIMITES.motivoAjuste} placeholder="Ex.: Inventário de fim de mês" />
        </Field>
        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-[13px] text-slate-700 hover:bg-slate-50">
          <FileUp className="size-4" /> Importar contagem (CSV)
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => importarContagem(e.target.files?.[0])} />
        </label>
      </div>
      {(aviso.ok || aviso.erros?.length) && (
        <div className="card p-3 text-[12.5px]">
          {aviso.ok && <p className="text-emerald-800">{aviso.ok}</p>}
          {!!aviso.erros?.length && (
            <ul className="mt-1 list-disc pl-5 text-rose-700">
              {aviso.erros.slice(0, 10).map((e) => (
                <li key={e}>{e}</li>
              ))}
              {aviso.erros.length > 10 && <li>… e mais {aviso.erros.length - 10} erro(s).</li>}
            </ul>
          )}
          <p className="mt-1 text-slate-500">Colunas do CSV: código; quantidade contada; custo (opcional).</p>
        </div>
      )}
      <div className="card overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="border-b bg-slate-50/80">
            <tr>
              <th className="th w-[120px]">Código</th>
              <th className="th">Item</th>
              <th className="th">Categoria</th>
              <th className="th text-right">Atual</th>
              <th className="th w-[130px] text-right">Contada</th>
              <th className="th text-right">Diferença</th>
              <th className="th w-[140px] text-right">Custo unitário (R$)</th>
              <th className="th text-right">Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {linhas.length === 0 && (
              <tr>
                <td className="td text-slate-500" colSpan={8}>
                  Nenhum item com controle de estoque nesta categoria.
                </td>
              </tr>
            )}
            {linhas.map((l) => (
              <tr key={l.id} className={l.invalida ? "bg-rose-50/60" : l.diferenca !== 0 ? "bg-amber-50/40" : undefined}>
                <td className="td">
                  <span className="rounded border border-slate-300 px-1.5 py-0.5 text-[11.5px] text-slate-600">{l.code}</span>
                </td>
                <td className="td">{l.name}</td>
                <td className="td text-slate-600">{l.categoria}</td>
                <td className="td num">{l.atual.toLocaleString("pt-BR")}</td>
                <td className="td">
                  <Input
                    aria-label={`Quantidade contada de ${l.code}`}
                    value={contadas[l.id] ?? ""}
                    onChange={(e) => setContadas((c) => ({ ...c, [l.id]: e.target.value }))}
                    className={cn("h-7 text-right", l.texto !== "" && (l.contada === null || l.contada < 0) && "border-rose-400")}
                    inputMode="decimal"
                  />
                </td>
                <td className={cn("td num", l.diferenca > 0 && "text-emerald-700", l.diferenca < 0 && "text-rose-700")}>{l.contada === null ? "" : (l.diferenca > 0 ? "+" : "") + l.diferenca.toLocaleString("pt-BR")}</td>
                <td className="td">
                  <Input
                    aria-label={`Custo unitário de ${l.code}`}
                    value={custos[l.id] ?? ""}
                    onChange={(e) => setCustos((c) => ({ ...c, [l.id]: e.target.value }))}
                    className={cn("h-7 text-right", (l.custo === null || l.custo < 0) && "border-rose-400")}
                    inputMode="decimal"
                  />
                </td>
                <td className="td num">{l.contada === null ? "" : formatBRL(l.valor)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t bg-slate-50/80">
            <tr>
              <td className="td text-slate-600" colSpan={7}>
                {enviadas.length} item(ns) no ajuste · diferença total em valor
              </td>
              <td className="td num font-semibold">{formatBRL(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {temInvalida && <p className="text-[12.5px] text-rose-700">Corrija as quantidades e custos marcados antes de salvar.</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button asChild variant="ghost">
          <a href="/vendas/produtos/ajustes">Cancelar</a>
        </Button>
        <Submit variant="outline" name="efetivar" value="0" disabled={temInvalida || enviadas.length === 0}>
          Salvar rascunho
        </Submit>
        <Submit
          name="efetivar"
          value="1"
          disabled={temInvalida || enviadas.length === 0}
          onClick={(e) => {
            if (!window.confirm(`Efetivar o ajuste de ${enviadas.length} item(ns)? O estoque e o lançamento contábil são gravados agora.`)) e.preventDefault();
          }}
        >
          Efetivar ajuste
        </Submit>
      </div>
      <FormMessage state={state} />
    </FormAcao>
  );
}
