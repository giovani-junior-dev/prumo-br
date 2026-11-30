import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeftRight, ListChecks, Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { bankSummaries } from "@/lib/consultas";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addDays, formatShort, today } from "@/lib/contabil/datas";
import { PageHeader, Page } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { CardMenu } from "@/components/ui/menus";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { BalanceArea } from "@/components/graficos/graficos";
import { arquivarContaBancaria, editarContaBancaria, excluirContaBancaria, novaContaBancaria } from "@/app/acoes/banco";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Contas bancárias" };

export default async function Bancos({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const verArquivadas = param(sp, "arquivadas") === "1";
  const user = await currentUser();
  const admin = user.role === "ADMIN";
  const banks = (await bankSummaries({ arquivadas: verArquivadas })).filter((b) => !verArquivadas || b.archived);
  const cadastro = new Map((await prisma.bankAccount.findMany({ where: { id: { in: banks.map((b) => b.id) } } })).map((b) => [b.id, b]));
  const hoje = today();
  const start = addDays(hoje, -30);
  const series = await Promise.all(
    banks.map(async (b) => {
      const before = await prisma.journalLine.aggregate({ where: { accountId: b.accountId, journal: { status: "POSTED", date: { lt: start } } }, _sum: { debit: true, credit: true } });
      const lines = await prisma.journalLine.findMany({ where: { accountId: b.accountId, journal: { status: "POSTED", date: { gte: start } } }, select: { debit: true, credit: true, journal: { select: { date: true } } } });
      let bal = (before._sum.debit ?? 0) - (before._sum.credit ?? 0);
      return Array.from({ length: 31 }, (_, i) => {
        const d = addDays(start, i);
        for (const l of lines) if (formatShort(l.journal.date) === formatShort(d) && l.journal.date.getUTCMonth() === d.getUTCMonth()) bal += l.debit - l.credit;
        return { dia: formatShort(d), saldo: bal / 100 };
      });
    }),
  );
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contabilidade", href: "/contabilidade/plano-de-contas" }]}
        title="Contas bancárias"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/contabilidade/bancos/regras">
                <ListChecks /> Regras bancárias
              </Link>
            </Button>
            {canWrite(user.role) && (
              <Button asChild variant="outline">
                <Link href="/contabilidade/bancos/transferir">
                  <ArrowLeftRight /> Transferir
                </Link>
              </Button>
            )}
            <Button asChild variant="ghost">
              <Link href={verArquivadas ? "/contabilidade/bancos" : "/contabilidade/bancos?arquivadas=1"}>{verArquivadas ? "Contas ativas" : "Arquivadas"}</Link>
            </Button>
          {admin && (
            <FormDialog
              title="Nova conta bancária"
              description="Cria a conta no plano de contas (grupo 1.1) e o cadastro do banco."
              action={novaContaBancaria}
              trigger={
                <Button>
                  <Plus /> Adicionar conta bancária
                </Button>
              }
            >
              <Field label="Nome da conta">
                <Input name="name" placeholder="Banco X — Conta Movimento" required />
              </Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Banco">
                  <Input name="bankName" />
                </Field>
                <Field label="Agência">
                  <Input name="agency" />
                </Field>
                <Field label="Conta">
                  <Input name="number" />
                </Field>
              </div>
              <Field label="Saldo inicial do extrato (R$)">
                <Input name="opening" placeholder="0,00" />
              </Field>
            </FormDialog>
          )}
          </>
        }
      />
      <Page narrow className="space-y-4">
        {banks.length === 0 && <div className="card px-5 py-4 text-[13px] text-slate-500">{verArquivadas ? "Nenhuma conta bancária arquivada." : "Nenhuma conta bancária."}</div>}
        {banks.map((b, i) => (
          <div key={b.id} className="card">
            <div className="flex items-start justify-between border-b px-5 py-3">
              <div>
                <Link href={`/contabilidade/bancos/${b.id}/conciliar`} className="text-[15px] font-semibold text-brand-800 hover:underline">
                  {b.name}
                </Link>
                <p className="text-[12px] text-slate-500">
                  {b.bankName} · ag./conta {b.number}
                  {b.archived && " · arquivada"}
                </p>
              </div>
              {admin && (
                <span className="ml-auto mr-2 flex items-center gap-1">
                  <FormDialog title={`Editar ${b.name}`} action={editarContaBancaria} trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                    <input type="hidden" name="id" value={b.id} />
                    <Field label="Nome da conta">
                      <Input name="name" defaultValue={b.name} required />
                    </Field>
                    <div className="grid grid-cols-3 gap-2">
                      <Field label="Banco">
                        <Input name="bankName" defaultValue={cadastro.get(b.id)?.bankName} />
                      </Field>
                      <Field label="Agência">
                        <Input name="agency" defaultValue={cadastro.get(b.id)?.agency} />
                      </Field>
                      <Field label="Conta">
                        <Input name="number" defaultValue={cadastro.get(b.id)?.number} />
                      </Field>
                    </div>
                    <p className="pt-1 text-[12px] font-semibold uppercase text-slate-500">Remessa de pagamentos (CNAB 240)</p>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Código do banco (3 dígitos)">
                        <Input name="bankCode" defaultValue={cadastro.get(b.id)?.bankCode} inputMode="numeric" placeholder="341" />
                      </Field>
                      <Field label="Convênio">
                        <Input name="cnabAgreement" defaultValue={cadastro.get(b.id)?.cnabAgreement} />
                      </Field>
                      <Field label="Código da empresa no banco">
                        <Input name="cnabCompanyCode" defaultValue={cadastro.get(b.id)?.cnabCompanyCode} />
                      </Field>
                      <Field label="Chave Pix da conta">
                        <Input name="pixKey" defaultValue={cadastro.get(b.id)?.pixKey} />
                      </Field>
                    </div>
                    <p className="text-[12px] text-slate-500">Usados no arquivo de pagamento em lote. A agência e a conta vão com o dígito (ex.: 1234-5).</p>
                  </FormDialog>
                  <ActionButton action={arquivarContaBancaria} fields={{ id: b.id }} size="sm" variant="ghost" confirm={b.archived ? undefined : "Arquivar esta conta? Ela some das listas e do painel; o saldo continua no balanço."}>
                    {b.archived ? "Restaurar" : "Arquivar"}
                  </ActionButton>
                  <ActionButton action={excluirContaBancaria} fields={{ id: b.id }} size="sm" variant="ghost" confirm="Excluir esta conta bancária? Só é possível sem extrato e sem lançamentos.">
                    Excluir
                  </ActionButton>
                </span>
              )}
              <CardMenu
                items={[
                  { label: "Conciliar", href: `/contabilidade/bancos/${b.id}/conciliar` },
                  { label: "Transações da conta", href: `/contabilidade/bancos/${b.id}/transacoes` },
                  { label: "Importar extrato", href: `/contabilidade/bancos/${b.id}/importar` },
                  { label: "Razão da conta", href: `/relatorios/razao?conta=${b.accountId}` },
                ]}
              />
            </div>
            {b.hasStatement ? (
              <div className="px-5 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {b.unreconciled > 0 ? (
                    <Button asChild size="sm">
                      <Link href={`/contabilidade/bancos/${b.id}/conciliar`}>Conciliar {b.unreconciled} itens</Link>
                    </Button>
                  ) : (
                    <span className="text-[12.5px] text-emerald-700">Tudo conciliado</span>
                  )}
                  <dl className="grid grid-cols-[auto_auto] gap-x-6 text-[12.5px]">
                    <dt className="text-slate-600">Saldo no sistema</dt>
                    <dd className="text-right tabular-nums">{formatBRL(b.ledgerBalance)}</dd>
                    <dt className="text-slate-600">Saldo do extrato{b.lastStatementDate ? ` (${formatShort(b.lastStatementDate)})` : ""}</dt>
                    <dd className="text-right tabular-nums">{formatBRL(b.statementBalance)}</dd>
                  </dl>
                </div>
                <BalanceArea data={series[i]} height={110} />
              </div>
            ) : (
              <div className="px-5 py-4">
                <p className="font-semibold text-slate-800">Nenhuma transação importada</p>
                <p className="mb-3 text-[12.5px] text-slate-500">Saldo no sistema: {formatBRL(b.ledgerBalance)}</p>
                <Button asChild size="sm">
                  <Link href={`/contabilidade/bancos/${b.id}/importar`}>Importar extrato bancário</Link>
                </Button>
              </div>
            )}
          </div>
        ))}
      </Page>
    </>
  );
}
