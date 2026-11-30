import type { Metadata } from "next";
import { CheckCircle2 } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { reconcileView } from "@/lib/servicos/banco";
import { formatDate } from "@/lib/contabil/datas";
import { BankHeader } from "@/components/banco/cabecalho";
import { Page, EmptyState, Alert } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { param, type SearchParams } from "@/lib/utils";
import { ReconcileRow } from "./linha";
import { ActionButton } from "@/components/ui/form";
import { conciliarTodasPorRegra } from "@/app/acoes/regras-bancarias";
import { busca } from "@/lib/limites";

export const metadata: Metadata = { title: "Conciliação bancária" };

export default async function Conciliar({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const q = busca(sp.q).toLowerCase();
  const msg = param(sp, "msg");
  const user = await currentUser();
  const [rows, accounts, contacts, banks, rates, autoCount, total30] = await Promise.all([
    reconcileView(id),
    prisma.account.findMany({ where: { archived: false, systemKey: null, type: { not: "BANK" } }, orderBy: { code: "asc" } }),
    prisma.contact.findMany({ where: { archived: false }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.bankAccount.findMany({ where: { id: { not: id }, account: { archived: false } }, include: { account: true } }),
    prisma.taxRate.findMany({ where: { archived: false } }),
    prisma.statementLine.count({ where: { bankAccountId: id, status: "RECONCILED" } }),
    prisma.statementLine.count({ where: { bankAccountId: id } }),
  ]);
  const filtered = q ? rows.filter((r) => `${r.line.payee} ${r.line.reference} ${r.line.description} ${(Math.abs(r.line.amount) / 100).toFixed(2).replace(".", ",")}`.toLowerCase().includes(q)) : rows;
  const nomeConta = new Map(accounts.map((a) => [a.id, `${a.code} · ${a.name}`]));
  const nomeBanco = new Map(banks.map((b) => [b.id, b.account.name]));
  // "OK para todas" concilia só o que a tela mostra (com a busca), e manda os ids dessas linhas.
  const comRegra = filtered.filter((r) => r.regra).map((r) => r.line.id);
  const options = {
    accounts: accounts.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}`, taxRateId: a.taxRateId })),
    contacts: contacts.map((c) => ({ id: c.id, label: c.name })),
    banks: banks.map((b) => ({ id: b.id, label: b.account.name })),
    rates: rates.map((r) => ({ id: r.id, label: r.name })),
  };
  return (
    <>
      <BankHeader id={id} tab="conciliar" />
      <Page className="space-y-3" narrow>
        {msg && <Alert tone="success">{msg}</Alert>}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-sky-200 bg-sky-50 px-4 py-2.5 text-[13px] text-sky-900">
          <span>
            <b>
              {autoCount} de {total30}
            </b>{" "}
            linhas do extrato já estão conciliadas. Sugestões com valor e nome iguais aparecem em verde.
          </span>
        </div>
        {comRegra.length > 0 && canWrite(user.role) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-900">
            <span>
              <b>{comRegra.length}</b> linha(s) {q ? "desta busca " : ""}com sugestão de regra bancária.
            </span>
            <ActionButton
              action={conciliarTodasPorRegra}
              fields={{ bankId: id, ids: comRegra.join(",") }}
              variant="default"
              size="sm"
              confirm={`Conciliar ${comRegra.length} linha(s) pelas regras bancárias? Só entram as linhas mostradas${q ? " nesta busca" : ""}.`}
            >
              OK para as {comRegra.length} sugestões de regra
            </ActionButton>
          </div>
        )}
        <form className="card flex gap-2 p-3" action={`/contabilidade/bancos/${id}/conciliar`}>
          <Input name="q" defaultValue={q} placeholder="Buscar por favorecido, valor, referência ou descrição" />
        </form>
        {filtered.length === 0 ? (
          <div className="card">
            <EmptyState icon={<CheckCircle2 className="size-5 text-emerald-600" />} title={q ? "Nenhuma linha encontrada" : "Tudo conciliado"} description={q ? "Tente outra busca." : "Importe um novo extrato quando houver movimentações."} />
          </div>
        ) : (
          <div className="rounded-lg border bg-slate-100/70 p-3">
            <div className="mb-2 grid grid-cols-[1fr_56px_1fr] gap-3 px-1 text-[12px] text-slate-500">
              <span>Linhas do extrato bancário…</span>
              <span />
              <span>…combine com as transações do sistema</span>
            </div>
            <div className="space-y-4">
              {filtered.map((r) => (
                <ReconcileRow
                  key={r.line.id}
                  write={canWrite(user.role)}
                  line={{ id: r.line.id, date: formatDate(r.line.date), payee: r.line.payee, reference: r.line.reference, description: r.line.description, amount: r.line.amount, comment: r.line.comment }}
                  best={r.best ? { key: `${r.best.kind}:${r.best.id}`, date: formatDate(r.best.date), contact: r.best.contactName, reference: r.best.reference, amount: r.best.amount } : null}
                  regra={
                    r.regra
                      ? {
                          id: r.regra.id,
                          name: r.regra.name,
                          linhas:
                            r.regra.kind === "TRANSFER"
                              ? [{ label: `Transferência com ${nomeBanco.get(r.regra.transferBankAccountId ?? "") ?? "outra conta"}`, valor: Math.abs(r.line.amount) }]
                              : r.regra.linhas.map((l) => ({ label: nomeConta.get(l.accountId) ?? "Conta", valor: l.valor })),
                        }
                      : null
                  }
                  options={r.options.map((o) => ({ key: `${o.kind}:${o.id}`, label: `${o.kind === "DOCUMENT" ? "Doc." : "Lanç."} ${o.reference || ""} · ${o.contactName} · ${formatDate(o.date)} · ${(Math.abs(o.amount) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` }))}
                  {...options}
                />
              ))}
            </div>
          </div>
        )}
      </Page>
    </>
  );
}
