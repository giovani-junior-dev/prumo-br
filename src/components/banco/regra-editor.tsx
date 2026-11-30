"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { salvarRegraBancaria } from "@/app/acoes/regras-bancarias";
import { previaDoBanco } from "./previa-regra";
import { CAMPOS, OPERADORES, TIPOS_REGRA, ratear, regraCasa, type CampoCondicao, type Condicao, type OperadorCondicao, type RegraBancaria, type TipoRegra } from "@/lib/contabil/regras-bancarias";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormAcao, FormMessage, Submit, useAcaoSemReset } from "@/components/ui/form";
import type { CategoriaRastreio } from "@/components/documentos/editor";
import { LIMITES } from "@/lib/limites";

type Opt = { id: string; label: string };

export interface LinhaForm {
  accountId: string;
  taxRateId: string;
  tracking1Id: string;
  tracking2Id: string;
  descricao: string;
  modo: "percentual" | "fixo";
  valor: string;
}

export interface RegraForm {
  id?: string;
  name: string;
  kind: TipoRegra;
  bankAccountId: string;
  matchMode: "ALL" | "ANY";
  conditions: Condicao[];
  contactId: string;
  reference: string;
  lines: LinhaForm[];
  transferBankAccountId: string;
  active: boolean;
}

export interface LinhaPrevia {
  id: string;
  date: string;
  bankAccountId: string;
  payee: string;
  description: string;
  reference: string;
  amount: number;
}

const OPS_TEXTO: OperadorCondicao[] = ["contem", "igual", "comeca"];
const OPS_VALOR: OperadorCondicao[] = ["igual", "maior", "menor", "entre"];
export const linhaVazia = (): LinhaForm => ({ accountId: "", taxRateId: "", tracking1Id: "", tracking2Id: "", descricao: "", modo: "percentual", valor: "100" });
const num = (s: string) => Number(s.replace(",", "."));

/** Formulário → regra no formato do serviço (valores fixos em centavos, percentual em número). */
function paraRegra(f: RegraForm): Omit<RegraBancaria, "position"> {
  return {
    id: f.id ?? "",
    name: f.name,
    kind: f.kind,
    bankAccountId: f.bankAccountId || null,
    matchMode: f.matchMode,
    conditions: f.conditions.map((c) => (c.op === "entre" ? c : { campo: c.campo, op: c.op, valor: c.valor })),
    contactId: f.contactId || null,
    reference: f.reference,
    lines: f.lines.map((l) => ({
      accountId: l.accountId,
      taxRateId: l.taxRateId || null,
      tracking1Id: l.tracking1Id || null,
      tracking2Id: l.tracking2Id || null,
      descricao: l.descricao,
      fixo: l.modo === "fixo" ? (parseBRL(l.valor) ?? 0) : null,
      percentual: l.modo === "percentual" ? num(l.valor) || 0 : null,
    })),
    transferBankAccountId: f.transferBankAccountId || null,
    active: f.active,
  };
}

export function RegraEditor({
  inicial,
  banks,
  accounts,
  contacts,
  rates,
  tracking,
  previa,
}: {
  inicial: RegraForm;
  banks: Opt[];
  accounts: Opt[];
  contacts: Opt[];
  rates: Opt[];
  tracking: CategoriaRastreio[];
  previa: LinhaPrevia[];
}) {
  const [f, setF] = useState<RegraForm>(inicial);
  const { state, onSubmit, pending } = useAcaoSemReset(salvarRegraBancaria, undefined);
  const set = (p: Partial<RegraForm>) => setF((x) => ({ ...x, ...p }));
  const setCond = (i: number, p: Partial<Condicao>) => set({ conditions: f.conditions.map((c, j) => (j === i ? { ...c, ...p } : c)) });
  const setLinha = (i: number, p: Partial<LinhaForm>) => set({ lines: f.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const regra = useMemo(() => ({ ...paraRegra(f), position: 0, active: true }), [f]);
  const nomeConta = new Map(accounts.map((a) => [a.id, a.label]));
  const linhas = previaDoBanco(previa, f.bankAccountId);

  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="space-y-4">
      <input type="hidden" name="regra" value={JSON.stringify(paraRegra(f))} />
      <section className="card grid gap-3 p-5 sm:grid-cols-2">
        <label>
          <span className="field-label">Nome da regra</span>
          <Input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Tarifas do banco" required maxLength={LIMITES.nome} />
        </label>
        <label>
          <span className="field-label">Tipo</span>
          <Select value={f.kind} onChange={(e) => set({ kind: e.target.value as TipoRegra })}>
            {Object.entries(TIPOS_REGRA).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="field-label">Vale para a conta</span>
          <Select value={f.bankAccountId} onChange={(e) => set({ bankAccountId: e.target.value })}>
            <option value="">Todas as contas bancárias</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-[13px]">
          <input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} className="size-4 accent-brand-700" /> Regra ativa
        </label>
      </section>

      <section className="card space-y-2 p-5 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-800">Quando a linha do extrato atender a</span>
          <Select value={f.matchMode} onChange={(e) => set({ matchMode: e.target.value as "ALL" | "ANY" })} className="w-auto">
            <option value="ALL">todas as condições</option>
            <option value="ANY">qualquer condição</option>
          </Select>
        </div>
        {f.conditions.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Select value={c.campo} onChange={(e) => setCond(i, { campo: e.target.value as CampoCondicao, op: e.target.value === "valor" ? "igual" : "contem" })} className="w-36" aria-label="Campo">
              {Object.entries(CAMPOS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <Select value={c.op} onChange={(e) => setCond(i, { op: e.target.value as OperadorCondicao })} className="w-36" aria-label="Operador">
              {(c.campo === "valor" ? OPS_VALOR : OPS_TEXTO).map((o) => (
                <option key={o} value={o}>
                  {OPERADORES[o]}
                </option>
              ))}
            </Select>
            <Input value={c.valor} onChange={(e) => setCond(i, { valor: e.target.value })} maxLength={LIMITES.descricao} className="w-48" aria-label="Valor" placeholder={c.campo === "valor" ? "0,00" : "texto"} />
            {c.op === "entre" && (
              <>
                e <Input value={c.valor2 ?? ""} onChange={(e) => setCond(i, { valor2: e.target.value })} maxLength={LIMITES.descricao} className="w-32" aria-label="Valor final" placeholder="0,00" />
              </>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => set({ conditions: f.conditions.filter((_, j) => j !== i) })} aria-label="Remover condição">
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => set({ conditions: [...f.conditions, { campo: "favorecido", op: "contem", valor: "" }] })}>
          <Plus /> Condição
        </Button>
        <p className="text-[12px] text-slate-500">Texto sem diferença de acento e maiúsculas; valor comparado sem sinal; “entre” inclui as pontas.</p>
      </section>

      <section className="card space-y-3 p-5 text-[13px]">
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="field-label">Contato</span>
            <Select value={f.contactId} onChange={(e) => set({ contactId: e.target.value })}>
              <option value="">—</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Histórico do lançamento</span>
            <Input value={f.reference} onChange={(e) => set({ reference: e.target.value })} placeholder="Ex.: Tarifa {favorecido}" maxLength={LIMITES.referencia} />
          </label>
        </div>
        {f.kind === "TRANSFER" ? (
          <label className="block max-w-sm">
            <span className="field-label">Transferir com a conta</span>
            <Select value={f.transferBankAccountId} onChange={(e) => set({ transferBankAccountId: e.target.value })}>
              <option value="">Escolha…</option>
              {banks
                .filter((b) => b.id !== f.bankAccountId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
            </Select>
          </label>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
              <thead className="border-y bg-slate-50">
                <tr>
                  <th className="th">Conta</th>
                  <th className="th">Descrição</th>
                  <th className="th w-40">Imposto (incluso)</th>
                  {tracking.map((c) => (
                    <th key={c.id} className="th w-36">
                      {c.name}
                    </th>
                  ))}
                  <th className="th w-28">Rateio</th>
                  <th className="th w-28 text-right">Valor</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {f.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="p-1">
                      <Select value={l.accountId} onChange={(e) => setLinha(i, { accountId: e.target.value })} aria-label="Conta">
                        <option value="">Escolha a conta…</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="p-1">
                      <Input value={l.descricao} onChange={(e) => setLinha(i, { descricao: e.target.value })} aria-label="Descrição" maxLength={LIMITES.descricao} />
                    </td>
                    <td className="p-1">
                      <Select value={l.taxRateId} onChange={(e) => setLinha(i, { taxRateId: e.target.value })} aria-label="Imposto">
                        <option value="">Sem imposto</option>
                        {rates.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    {tracking.map((c) => {
                      const k = c.position === 2 ? "tracking2Id" : "tracking1Id";
                      return (
                        <td key={c.id} className="p-1">
                          <Select value={l[k]} onChange={(e) => setLinha(i, { [k]: e.target.value })} aria-label={c.name}>
                            <option value="">—</option>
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
                      <Select value={l.modo} onChange={(e) => setLinha(i, { modo: e.target.value as LinhaForm["modo"] })} aria-label="Tipo de rateio">
                        <option value="percentual">%</option>
                        <option value="fixo">R$ fixo</option>
                      </Select>
                    </td>
                    <td className="p-1">
                      <Input value={l.valor} onChange={(e) => setLinha(i, { valor: e.target.value })} className="text-right" aria-label="Valor do rateio" />
                    </td>
                    <td className="p-1">
                      <Button type="button" variant="ghost" size="sm" onClick={() => set({ lines: f.lines.filter((_, j) => j !== i) })} aria-label="Remover linha">
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => set({ lines: [...f.lines, { ...linhaVazia(), valor: "" }] })}>
              <Plus /> Linha de rateio
            </Button>
            <p className="text-[12px] text-slate-500">Primeiro os valores fixos; o que sobra é dividido pelos percentuais, que precisam somar 100%.</p>
          </>
        )}
      </section>

      <section className="card text-[13px]">
        <h2 className="border-b px-5 py-3 font-semibold text-slate-800">Prévia nas últimas {linhas.length} linhas do extrato ainda não conciliadas</h2>
        {linhas.length === 0 ? (
          <p className="px-5 py-4 text-slate-500">Nenhuma linha a conciliar {f.bankAccountId ? "nesta conta bancária" : "no extrato"}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {linhas.map((p) => {
                  const casa = regraCasa(p, regra);
                  let rateio = "";
                  if (casa && f.kind !== "TRANSFER") {
                    try {
                      rateio = ratear(Math.abs(p.amount), regra.lines)
                        .map((x) => `${nomeConta.get(x.accountId)?.split(" · ")[1] ?? "?"} ${formatBRL(x.valor)}`)
                        .join(" · ");
                    } catch (e) {
                      rateio = e instanceof Error ? e.message : "";
                    }
                  }
                  return (
                    <tr key={p.id} className={casa ? "bg-emerald-50/70" : ""}>
                      <td className="td w-24 tabular-nums">{p.date}</td>
                      <td className="td">
                        {p.payee}
                        <span className="block text-[12px] text-slate-500">{[p.description, p.reference].filter(Boolean).join(" · ")}</span>
                      </td>
                      <td className="td num w-28">{formatBRL(p.amount)}</td>
                      <td className="td text-[12px]">{casa ? <span className="text-emerald-800">Casa{rateio ? `: ${rateio}` : ""}</span> : <span className="text-slate-400">Não casa</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="flex gap-2">
        <Submit>Salvar regra</Submit>
        <Button asChild variant="outline">
          <Link href="/contabilidade/bancos/regras">Cancelar</Link>
        </Button>
      </div>
      <FormMessage state={state} />
    </FormAcao>
  );
}
