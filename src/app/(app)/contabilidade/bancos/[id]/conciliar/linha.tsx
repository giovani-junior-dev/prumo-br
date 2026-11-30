"use client";
import { useState } from "react";
import Link from "next/link";
import { FileText, ListChecks } from "lucide-react";
import { conciliar, criarNaConciliacao, transferirNaConciliacao, comentarLinha } from "@/app/acoes/banco";
import { conciliarPorRegra } from "@/app/acoes/regras-bancarias";
import { Input, Select, Textarea } from "@/components/ui/input";
import { FormAcao, Submit, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { taxOnAccountChange } from "@/lib/documentos/linhas";

type Opt = { id: string; label: string };
const fmt = (c: number) => (Math.abs(c) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ReconcileRow({
  line,
  best,
  regra = null,
  options,
  accounts,
  contacts,
  banks,
  rates,
  write,
}: {
  line: { id: string; date: string; payee: string; reference: string; description: string; amount: number; comment: string };
  best: { key: string; date: string; contact: string; reference: string; amount: number } | null;
  /** Regra bancária que casa com a linha e o rateio proposto (spec 08). */
  regra?: { id: string; name: string; linhas: { label: string; valor: number }[] } | null;
  options: { key: string; label: string }[];
  accounts: (Opt & { taxRateId: string | null })[];
  contacts: Opt[];
  banks: Opt[];
  rates: Opt[];
  write: boolean;
}) {
  const [tab, setTab] = useState<"match" | "create" | "transfer" | "comment">(best || regra ? "match" : line.comment ? "comment" : options.length ? "match" : "create");
  const { state: s1, onSubmit: a1, pending: p1 } = useAcaoSemReset(conciliar, undefined);
  const { state: s2, onSubmit: a2, pending: p2 } = useAcaoSemReset(criarNaConciliacao, undefined);
  const { state: s3, onSubmit: a3, pending: p3 } = useAcaoSemReset(transferirNaConciliacao, undefined);
  const { state: s4, onSubmit: a4, pending: p4 } = useAcaoSemReset(comentarLinha, undefined);
  const { state: s5, onSubmit: a5, pending: p5 } = useAcaoSemReset(conciliarPorRegra, undefined);
  const [create, setCreate] = useState({ accountId: "", taxRateId: "" });
  const pickAccount = (accountId: string) =>
    setCreate((c) => ({ accountId, taxRateId: taxOnAccountChange(c, accountId, accounts, rates.map((r) => r.id)) }));
  const err = [s1, s2, s3, s4, s5].find((s) => s?.error)?.error;
  const recv = line.amount > 0;
  const tabs = [
    ["match", "Conciliar"],
    ["create", "Criar"],
    ["transfer", "Transferir"],
    ["comment", line.comment ? "Comentar •" : "Comentar"],
  ] as const;

  return (
    <div className="grid items-start gap-3 md:grid-cols-[1fr_56px_1fr]">
      {/* Linha do extrato */}
      <div className="grid grid-cols-[1fr_90px_90px] rounded-md border bg-white text-[13px] shadow-sm">
        <div className="p-3">
          <p className="text-slate-600">{line.date}</p>
          <p className="font-medium text-slate-900">{line.payee}</p>
          {line.reference && <p className="text-slate-600">{line.reference}</p>}
          {line.description && <p className="text-[12px] text-slate-500">{line.description}</p>}
        </div>
        <div className="border-l p-3 text-right">
          <p className="text-[11px] text-slate-500">Pago</p>
          <p className="tabular-nums">{!recv ? fmt(line.amount) : ""}</p>
        </div>
        <div className="border-l p-3 text-right">
          <p className="text-[11px] text-slate-500">Recebido</p>
          <p className="tabular-nums">{recv ? fmt(line.amount) : ""}</p>
        </div>
      </div>

      {/* Botão OK quando há sugestão */}
      <div className="flex justify-center pt-6">
        {best && tab === "match" && write && (
          <FormAcao onSubmit={a1} pending={p1}>
            <input type="hidden" name="lineId" value={line.id} />
            <input type="hidden" name="target" value={best.key} />
            <Submit size="sm" className="h-9 w-12 bg-brand-700">OK</Submit>
          </FormAcao>
        )}
        {!best && regra && tab === "match" && write && (
          <FormAcao onSubmit={a5} pending={p5}>
            <input type="hidden" name="lineId" value={line.id} />
            <input type="hidden" name="ruleId" value={regra.id} />
            <Submit size="sm" className="h-9 w-12 bg-brand-700">OK</Submit>
          </FormAcao>
        )}
      </div>

      {/* Painel de ação */}
      <div>
        <div className="flex items-center gap-1 text-[13px]">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={cn("border-b-2 px-2.5 pb-1.5", tab === k ? "border-brand-600 font-medium text-brand-800" : "border-transparent text-slate-600 hover:text-slate-900")}>
              {l}
            </button>
          ))}
        </div>
        <div className="mt-1 rounded-md border bg-white p-3 text-[13px] shadow-sm">
          {tab === "match" &&
            (best ? (
              <div className="-m-3 grid grid-cols-[1fr_90px_90px] rounded-md border-l-4 border-emerald-500 bg-emerald-50">
                <div className="flex gap-2 p-3">
                  <FileText className="mt-0.5 size-4 text-emerald-700" />
                  <div>
                    <p className="text-slate-600">{best.date}</p>
                    <p className="font-medium text-slate-900">{best.contact}</p>
                    <p className="text-slate-600">Ref.: {best.reference}</p>
                  </div>
                </div>
                <div className="border-l border-emerald-200 p-3 text-right">
                  <p className="text-[11px] text-slate-500">Pago</p>
                  <p className="tabular-nums">{best.amount < 0 ? fmt(best.amount) : ""}</p>
                </div>
                <div className="border-l border-emerald-200 p-3 text-right">
                  <p className="text-[11px] text-slate-500">Recebido</p>
                  <p className="tabular-nums">{best.amount > 0 ? fmt(best.amount) : ""}</p>
                </div>
              </div>
            ) : regra ? (
              <div className="-m-3 rounded-md border-l-4 border-emerald-500 bg-emerald-50 p-3">
                <p className="flex items-center gap-1.5 font-medium text-emerald-900">
                  <ListChecks className="size-4" /> Regra: {regra.name}
                </p>
                <ul className="mt-1 space-y-0.5 text-[12.5px] text-slate-700">
                  {regra.linhas.map((l, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>{l.label}</span>
                      <span className="tabular-nums">{fmt(l.valor)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : options.length ? (
              <FormAcao onSubmit={a1} pending={p1} className="flex gap-2">
                <input type="hidden" name="lineId" value={line.id} />
                <Select name="target" defaultValue="">
                  <option value="">Encontrar e conciliar…</option>
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </Select>
                {write && <Submit size="sm">Conciliar</Submit>}
              </FormAcao>
            ) : (
              <p className="text-slate-500">Nenhuma transação compatível. Use “Criar” ou “Transferir”.</p>
            ))}
          {tab === "create" && (
            <FormAcao onSubmit={a2} pending={p2} className="grid gap-2 sm:grid-cols-2">
              <input type="hidden" name="lineId" value={line.id} />
              <label>
                <span className="field-label">Quem</span>
                <Select name="contactId" defaultValue="">
                  <option value="">Nome do contato…</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span className="field-label">O quê</span>
                <Select name="accountId" value={create.accountId} onChange={(e) => pickAccount(e.target.value)} required>
                  <option value="">Escolha a conta…</option>
                  {accounts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span className="field-label">Por quê</span>
                <Input name="description" defaultValue={line.payee} />
              </label>
              <label>
                <span className="field-label">Imposto (incluso)</span>
                <Select name="taxRateId" value={create.taxRateId} onChange={(e) => setCreate((c) => ({ ...c, taxRateId: e.target.value }))}>
                  <option value="">Sem imposto</option>
                  {rates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </label>
              {write && (
                <div className="flex items-center gap-3 sm:col-span-2">
                  <Submit size="sm">Criar e conciliar</Submit>
                  <Link
                    href={`/contabilidade/bancos/regras/nova?${new URLSearchParams({ linha: line.id, conta: create.accountId, imposto: create.taxRateId })}`}
                    className="link text-[12.5px]"
                  >
                    Salvar como regra
                  </Link>
                </div>
              )}
            </FormAcao>
          )}
          {tab === "transfer" && (
            <FormAcao onSubmit={a3} pending={p3} className="flex items-end gap-2">
              <input type="hidden" name="lineId" value={line.id} />
              <label className="flex-1">
                <span className="field-label">{recv ? "Recebido de" : "Enviado para"}</span>
                <Select name="otherBankId" required defaultValue={banks[0]?.id}>
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </Select>
              </label>
              {write && <Submit size="sm">Transferir</Submit>}
            </FormAcao>
          )}
          {tab === "comment" && (
            <FormAcao onSubmit={a4} pending={p4} className="space-y-2">
              <input type="hidden" name="lineId" value={line.id} />
              <Textarea name="comment" defaultValue={line.comment} placeholder="Explique a dúvida sobre esta linha para quem for conciliar." />
              {write && <Submit size="sm">Salvar comentário</Submit>}
            </FormAcao>
          )}
          {err && <p className="mt-2 text-[12px] text-rose-700">{err}</p>}
        </div>
      </div>
    </div>
  );
}
