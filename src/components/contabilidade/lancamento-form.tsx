"use client";
import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { salvarLancamento } from "@/app/acoes/contabilidade";
import { parseBRL, formatBRL } from "@/lib/contabil/dinheiro";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormAcao, FormMessage, type Act, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import type { CategoriaRastreio } from "@/components/documentos/editor";

type Line = { accountId: string; lineDesc: string; debit: string; credit: string; tracking1Id?: string; tracking2Id?: string };

const vazia = (): Line => ({ accountId: "", lineDesc: "", debit: "", credit: "", tracking1Id: "", tracking2Id: "" });

export function JournalForm({
  accounts,
  initial,
  tracking = [],
  action = salvarLancamento,
  extra,
  modelo = false,
}: {
  accounts: { id: string; label: string }[];
  initial: { id?: string; date: string; narration: string; lines: Line[] };
  /** Categorias de rastreio ativas: uma coluna por categoria. */
  tracking?: CategoriaRastreio[];
  /** Spec 08: o mesmo formulário salva modelos recorrentes (outra action, campos extras e um botão só). */
  action?: Act;
  extra?: React.ReactNode;
  modelo?: boolean;
}) {
  const [lines, setLines] = useState<Line[]>(initial.lines.length ? initial.lines : [vazia(), vazia()]);
  const { state, onSubmit, pending } = useAcaoSemReset(action, undefined);
  const d = lines.reduce((s, l) => s + (parseBRL(l.debit) ?? 0), 0);
  const c = lines.reduce((s, l) => s + (parseBRL(l.credit) ?? 0), 0);
  const diff = d - c;
  const set = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="card space-y-4 p-5">
      <input type="hidden" name="id" value={initial.id ?? ""} />
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <label>
          <span className="field-label">Data</span>
          <Input type="date" name="date" defaultValue={initial.date} required />
        </label>
        <label>
          <span className="field-label">Descrição</span>
          <Input name="narration" defaultValue={initial.narration} required placeholder="Ex.: Depreciação mensal" />
        </label>
      </div>
      {extra}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
        <thead className="border-y bg-slate-50">
          <tr>
            <th className="th">Conta</th>
            <th className="th">Histórico</th>
            {tracking.map((c) => (
              <th key={c.id} className="th w-40">
                {c.name}
              </th>
            ))}
            <th className="th w-36 text-right">Débito</th>
            <th className="th w-36 text-right">Crédito</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="p-1">
                <Select name="accountId" value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })} aria-label="Conta">
                  <option value="">Escolha a conta…</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </Select>
              </td>
              <td className="p-1">
                <Input name="lineDesc" value={l.lineDesc} onChange={(e) => set(i, { lineDesc: e.target.value })} aria-label="Histórico" />
                {/* Sempre os dois campos por linha, para o servidor casar pelo índice. */}
                <input type="hidden" name="tracking1Id" value={l.tracking1Id ?? ""} />
                <input type="hidden" name="tracking2Id" value={l.tracking2Id ?? ""} />
              </td>
              {tracking.map((c) => {
                const campo = c.position === 1 ? "tracking1Id" : "tracking2Id";
                const atual = l[campo] ?? "";
                return (
                  <td key={c.id} className="p-1">
                    <Select value={atual} onChange={(e) => set(i, { [campo]: e.target.value })} aria-label={c.name}>
                      <option value="">—</option>
                      {atual && !c.options.some((o) => o.id === atual) && <option value={atual}>(opção arquivada)</option>}
                      {c.options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </Select>
                  </td>
                );
              })}
              <td className="p-1">
                <Input name="debit" value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} className="text-right" placeholder="0,00" aria-label="Débito" />
              </td>
              <td className="p-1">
                <Input name="credit" value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} className="text-right" placeholder="0,00" aria-label="Crédito" />
              </td>
              <td>
                <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Remover linha">
                  <Trash2 className="size-4" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2">
          <tr>
            <td className="p-1">
              <Button type="button" size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, vazia()])}>
                <Plus /> Adicionar linha
              </Button>
            </td>
            <td className="td text-right font-medium" colSpan={1 + tracking.length}>
              Total
            </td>
            <td className="td num font-semibold">{formatBRL(d)}</td>
            <td className="td num font-semibold">{formatBRL(c)}</td>
            <td />
          </tr>
          <tr>
            <td colSpan={2 + tracking.length} />
            <td colSpan={2} className={cn("td text-right text-[12.5px]", diff ? "font-medium text-rose-700" : "text-emerald-700")}>
              {diff ? `Diferença de ${formatBRL(Math.abs(diff))} — débito e crédito precisam ser iguais` : "Débito = crédito"}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
      </div>
      <FormMessage state={state} />
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Link href="/contabilidade/lancamentos" className="mr-auto text-[13px] text-slate-600 hover:underline">
          Cancelar
        </Link>
        {modelo ? (
          <Button type="submit" disabled={diff !== 0 || d === 0}>
            Salvar modelo
          </Button>
        ) : (
          <>
            <Button type="submit" name="intent" value="draft" variant="outline">
              Salvar rascunho
            </Button>
            <Button type="submit" name="intent" value="post" disabled={diff !== 0 || d === 0}>
              Lançar
            </Button>
          </>
        )}
      </div>
    </FormAcao>
  );
}
