"use client";
import { useMemo, useRef, useState } from "react";
import { salvarGradeOrcamento } from "@/app/acoes/orcamento";
import { ActionForm, Submit, type Act } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { formatBRL, formatNum, parseBRL } from "@/lib/contabil/dinheiro";
import { MONTHS, repeatAcross } from "@/lib/contabil/orcamento-grade";
import { cn } from "@/lib/utils";
import { useEstadoDasProps } from "@/components/ui/estado-das-props";
import { aplicarGradeNoFormData, assinaturaDaGrade, editarCelula, gradeDosTextos, textoDoValor, textosIniciais } from "./orcamento-grade-textos";
import { LIMITES } from "@/lib/limites";

type Row = { id: string; code: string; name: string; group: string };

/** Grade conta × mês do orçamento, editável, com "repetir valor" e totais por grupo. */
export function BudgetGrid({ budgetId, accounts, initial, canWrite }: { budgetId: string; accounts: Row[]; initial: Record<string, number[]>; canWrite: boolean }) {
  const ids = accounts.map((a) => a.id);
  // "Preencher com o realizado" e "Importar CSV" revalidam a página: a grade volta aos valores do servidor.
  // Células controladas: a grade enviada sai do texto digitado, então Enter grava sem precisar sair do campo.
  const [textos, setTextos] = useEstadoDasProps(assinaturaDaGrade(ids, initial), () => textosIniciais(ids, initial));
  const textosRef = useRef(textos);
  textosRef.current = textos;
  const grid = gradeDosTextos(textos);
  const [from, setFrom] = useState(1);
  const groups = useMemo(() => [...new Set(accounts.map((a) => a.group))], [accounts]);
  const atualizarTextos = (fn: (atual: typeof textos) => typeof textos) => {
    const proximo = fn(textosRef.current);
    textosRef.current = proximo;
    setTextos(proximo);
  };
  const set = (id: string, m: number, texto: string) => atualizarTextos((t) => editarCelula(t, id, m, texto));
  const repeatAll = () => atualizarTextos((t) => Object.fromEntries(Object.entries(gradeDosTextos(t)).map(([id, row]) => [id, repeatAcross(row, from).map(textoDoValor)])));
  const salvar: Act = (prev, fd) => salvarGradeOrcamento(prev, aplicarGradeNoFormData(fd, textosRef.current));
  const total = (ids: string[], m?: number) => ids.reduce((s, id) => s + (m === undefined ? grid[id].reduce((a, b) => a + b, 0) : grid[id][m]), 0);

  return (
    <ActionForm action={salvar} className="card min-w-0 overflow-hidden">
      <input type="hidden" name="id" value={budgetId} />
      <input type="hidden" name="grade" value={JSON.stringify(grid)} />
      {canWrite && (
        <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3">
          <label>
            <span className="field-label">Repetir o valor de</span>
            <Select value={from} onChange={(e) => setFrom(Number(e.target.value))} className="w-24">
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
          </label>
          <Button type="button" variant="outline" onClick={repeatAll}>
            Repetir nos meses seguintes
          </Button>
          <div className="ml-auto">
            <Submit>Salvar orçamento</Submit>
          </div>
        </div>
      )}
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="border-b bg-slate-50/80">
            <tr>
              <th className="th sticky left-0 bg-slate-50 text-left">Conta</th>
              {MONTHS.map((m) => (
                <th key={m} className="th text-right">
                  {m}
                </th>
              ))}
              <th className="th text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const list = accounts.filter((a) => a.group === g);
              const ids = list.map((a) => a.id);
              return [
                <tr key={`h-${g}`} className="bg-white">
                  <td colSpan={14} className="px-2 pb-1 pt-3 font-semibold text-slate-800">
                    {g}
                  </td>
                </tr>,
                ...list.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100">
                    <td className="sticky left-0 whitespace-nowrap bg-white px-2 py-1">
                      {a.code} {a.name}
                    </td>
                    {grid[a.id].map((v, m) => (
                      <td key={m} className="px-1 py-1">
                        {canWrite ? (
                          <input
                            value={textos[a.id][m]}
                            onChange={(e) => set(a.id, m, e.target.value)}
                            onBlur={(e) => set(a.id, m, textoDoValor(parseBRL(e.target.value) ?? 0))}
                            inputMode="decimal"
                            maxLength={LIMITES.valor}
                            aria-label={`${a.name} ${MONTHS[m]}`}
                            className="h-7 w-24 rounded border border-slate-200 px-1.5 text-right tabular-nums focus:border-brand-600 focus:outline-none"
                          />
                        ) : (
                          <span className="block w-24 text-right tabular-nums">{v ? formatNum(v) : ""}</span>
                        )}
                      </td>
                    ))}
                    <td className="px-2 py-1 text-right font-medium tabular-nums">{formatBRL(total([a.id]))}</td>
                  </tr>
                )),
                <tr key={`t-${g}`} className="border-b border-slate-300 font-semibold">
                  <td className="sticky left-0 bg-white px-2 py-1">Total de {g.toLowerCase()}</td>
                  {MONTHS.map((_, m) => (
                    <td key={m} className={cn("px-2 py-1 text-right tabular-nums")}>
                      {formatNum(total(ids, m))}
                    </td>
                  ))}
                  <td className="px-2 py-1 text-right tabular-nums">{formatBRL(total(ids))}</td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
    </ActionForm>
  );
}
