"use client";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { alternarExclusaoFluxo, excluirItemFluxo, moverItensFluxo, salvarItemFluxo } from "@/app/acoes/fluxo";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { FREQUENCIES } from "@/lib/contabil/fluxo-projecao";

export interface ManualRow {
  id: string;
  date: string;
  description: string;
  amount: number;
  recurring: boolean;
  frequency: string | null;
  endDate: string | null;
  bankName: string;
}

/** Entradas e saídas manuais do fluxo de caixa: incluir, mover datas em massa e excluir. */
export function ManualItems({ items, banks }: { items: ManualRow[]; banks: { id: string; name: string }[] }) {
  const [recurring, setRecurring] = useState(false);
  return (
    <div className="card min-w-0">
      <h3 className="border-b px-4 py-3 font-semibold text-slate-800">Entradas e saídas manuais</h3>
      <ActionForm action={salvarItemFluxo} resetOnOk className="flex flex-wrap items-end gap-3 border-b px-4 py-3">
        <label className="w-full sm:w-auto">
          <span className="field-label">Descrição</span>
          <Input name="descricao" required className="w-full sm:w-56" placeholder="Ex.: aluguel do galpão" />
        </label>
        <label>
          <span className="field-label">Data prevista</span>
          <Input type="date" name="data" required className="w-40" />
        </label>
        <label>
          <span className="field-label">Tipo</span>
          <Select name="tipo" defaultValue="OUT" className="w-28">
            <option value="IN">Entrada</option>
            <option value="OUT">Saída</option>
          </Select>
        </label>
        <label>
          <span className="field-label">Valor (R$)</span>
          <Input name="valor" required className="w-32" inputMode="decimal" placeholder="0,00" />
        </label>
        <label className="w-full sm:w-auto">
          <span className="field-label">Conta bancária</span>
          <Select name="banco" defaultValue="" className="w-full sm:w-52">
            <option value="">Qualquer</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-[13px]">
          <input type="checkbox" name="recorrente" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} className="size-4 accent-brand-700" />
          Recorrente
        </label>
        {recurring && (
          <>
            <label>
              <span className="field-label">Frequência</span>
              <Select name="frequencia" defaultValue="MENSAL" className="w-36">
                {Object.entries(FREQUENCIES).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">Até (opcional)</span>
              <Input type="date" name="fim" className="w-40" />
            </label>
          </>
        )}
        <Submit>Incluir</Submit>
      </ActionForm>
      {items.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-slate-500">Nenhum lançamento manual. Use para salários, impostos, aportes e outras previsões que não vêm de documentos.</p>
      ) : (
        <>
          <div className="relative overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th w-8" />
                  <th className="th">Data</th>
                  <th className="th">Descrição</th>
                  <th className="th">Repetição</th>
                  <th className="th">Conta</th>
                  <th className="th text-right">Valor</th>
                  <th className="th w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((i) => (
                  <tr key={i.id}>
                    <td className="td">
                      <input type="checkbox" name="ids" value={i.id} form="mover-itens" aria-label={`Selecionar ${i.description}`} className="size-4 accent-brand-700" />
                    </td>
                    <td className="td tabular-nums">{formatDate(i.date)}</td>
                    <td className="td">{i.description}</td>
                    <td className="td">{i.recurring ? `${FREQUENCIES[i.frequency as keyof typeof FREQUENCIES] ?? i.frequency}${i.endDate ? ` até ${formatDate(i.endDate)}` : ""}` : "Única"}</td>
                    <td className="td">{i.bankName || "Qualquer"}</td>
                    <td className={`td num ${i.amount < 0 ? "" : "text-emerald-700"}`}>{formatBRL(i.amount)}</td>
                    <td className="td">
                      <ActionButton action={excluirItemFluxo} fields={{ id: i.id }} variant="ghost" size="sm" confirm={`Excluir "${i.description}"?`}>
                        <Trash2 className="size-4" />
                        <span className="sr-only">Excluir</span>
                      </ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ActionForm action={moverItensFluxo} id="mover-itens" className="flex flex-wrap items-end gap-3 border-t px-4 py-3">
            <label>
              <span className="field-label">Mover os selecionados para</span>
              <Input type="date" name="data" required className="w-40" />
            </label>
            <Submit variant="outline">Atualizar datas</Submit>
          </ActionForm>
        </>
      )}
    </div>
  );
}

/** Contatos e contas fora da previsão de recebimentos e pagamentos. */
export function ForecastExclusions({
  excluded,
  contacts,
  accounts,
}: {
  excluded: { kind: "CONTACT" | "ACCOUNT"; refId: string; name: string }[];
  contacts: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
}) {
  return (
    <div className="card min-w-0 px-4 py-3">
      <h3 className="font-semibold text-slate-800">Fora da previsão</h3>
      <p className="mt-1 text-[12.5px] text-slate-500">A previsão usa a média dos últimos 6 meses de cada contato que pagou ou recebeu em pelo menos 3 deles.</p>
      <ul className="mt-2 space-y-1 text-[13px]">
        {excluded.length === 0 && <li className="text-slate-500">Nenhuma exclusão.</li>}
        {excluded.map((e) => (
          <li key={`${e.kind}${e.refId}`} className="flex items-center justify-between gap-2">
            <span>
              {e.kind === "CONTACT" ? "Contato" : "Conta"}: {e.name}
            </span>
            <ActionButton action={alternarExclusaoFluxo} fields={{ tipo: e.kind, ref: e.refId }} size="sm" variant="ghost">
              Voltar à previsão
            </ActionButton>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-3">
        <ActionForm action={alternarExclusaoFluxo} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="tipo" value="CONTACT" />
          <label className="w-full sm:w-auto">
            <span className="field-label">Tirar contato</span>
            <Select name="ref" defaultValue="" className="w-full sm:w-52">
              <option value="">Escolha…</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <Submit size="sm" variant="outline">
            Tirar
          </Submit>
        </ActionForm>
        <ActionForm action={alternarExclusaoFluxo} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="tipo" value="ACCOUNT" />
          <label className="w-full sm:w-auto">
            <span className="field-label">Tirar conta</span>
            <Select name="ref" defaultValue="" className="w-full sm:w-52">
              <option value="">Escolha…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </label>
          <Submit size="sm" variant="outline">
            Tirar
          </Submit>
        </ActionForm>
      </div>
    </div>
  );
}
