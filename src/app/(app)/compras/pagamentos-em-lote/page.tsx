import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, toInput, today } from "@/lib/contabil/datas";
import { bankAccountsForSelect } from "@/lib/consultas";
import { criarLoteAcao } from "@/app/acoes/compras";
import { PageHeader, Page, EmptyState, Alert } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { param, type SearchParams } from "@/lib/utils";
import { STATUS_LOTE } from "@/lib/contabil/compras";

export const metadata: Metadata = { title: "Pagamentos em lote" };

const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

export default async function Lotes({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const ids = write && param(sp, "novo") === "1" ? param(sp, "contas").split(",").filter(Boolean) : [];
  const [lotes, contas, bancos] = await Promise.all([
    prisma.batchPayment.findMany({ include: { bankAccount: { include: { account: true } }, _count: { select: { payments: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
    ids.length ? prisma.document.findMany({ where: { id: { in: ids }, type: "BILL" }, include: { contact: true }, orderBy: [{ dueDate: "asc" }, { number: "asc" }] }) : [],
    write ? bankAccountsForSelect() : [],
  ]);
  const aptas = contas.filter((c) => c.status === "AUTHORISED" && c.amountDue > 0 && c.currency === "BRL");
  const fora = contas.filter((c) => !aptas.includes(c));
  const semDados = aptas.filter((c) => !c.contact.pixKey && !(c.contact.bankCode && c.contact.bankAgency && c.contact.bankAccount));
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Compras", href: "/compras" },
          { label: "Contas a pagar", href: "/compras/contas" },
        ]}
        title="Pagamentos em lote"
        actions={
          write && (
            <Button asChild variant="outline">
              <Link href="/compras/contas?aba=pagamento">Escolher contas para pagar</Link>
            </Button>
          )
        }
      />
      <Page narrow className="space-y-4">
        {ids.length > 0 && (
          <Card>
            <CardHeader title="Novo pagamento em lote" subtitle="Um pagamento por conta, todos na mesma conta bancária e data" />
            <CardBody className="space-y-3">
              {fora.length > 0 && <Alert tone="warning">Fora do lote (não aprovadas, já pagas ou em moeda estrangeira): {fora.map((c) => c.number).join(", ")}.</Alert>}
              {semDados.length > 0 && (
                <Alert tone="info">
                  Sem chave Pix nem dados bancários no cadastro: {semDados.map((c) => c.contact.name).join(", ")}. O pagamento é registrado, mas a remessa só sai depois de completar o cadastro do fornecedor.
                </Alert>
              )}
              {aptas.length === 0 ? (
                <EmptyState title="Nenhuma conta apta" description="Selecione contas aprovadas com saldo devido na lista de contas a pagar." />
              ) : (
                <ActionForm action={criarLoteAcao} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label>
                      <span className="field-label">Pagar com</span>
                      <Select name="bankAccountId" defaultValue={bancos[0]?.id} required>
                        {bancos.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <label>
                      <span className="field-label">Data do pagamento</span>
                      <Input type="date" name="date" defaultValue={toInput(today())} required />
                    </label>
                    <label>
                      <span className="field-label">Referência</span>
                      <Input name="reference" placeholder="Ex.: fornecedores da semana" />
                    </label>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead className="border-y bg-slate-50">
                        <tr>
                          <th className="th">Conta</th>
                          <th className="th">Fornecedor</th>
                          <th className="th">Vencimento</th>
                          <th className="th text-right">Saldo devido</th>
                          <th className="th text-right">Pagar</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {aptas.map((c) => (
                          <tr key={c.id}>
                            <td className="td">
                              <input type="hidden" name="ids" value={c.id} />
                              <Link href={`/compras/contas/${c.id}`} className="link">
                                {c.number}
                              </Link>
                            </td>
                            <td className="td">{c.contact.name}</td>
                            <td className="td tabular-nums">{formatDate(c.dueDate)}</td>
                            <td className="td num">{formatBRL(c.amountDue)}</td>
                            <td className="td w-36">
                              <Input name={`valor_${c.id}`} defaultValue={reais(c.amountDue)} inputMode="decimal" className="text-right" aria-label={`Valor a pagar de ${c.number}`} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] text-slate-600">
                      {aptas.length} conta(s) · saldo {formatBRL(aptas.reduce((s, c) => s + c.amountDue, 0))}
                    </span>
                    <Submit>Registrar pagamento em lote</Submit>
                  </div>
                </ActionForm>
              )}
            </CardBody>
          </Card>
        )}

        <div className="card">
          {lotes.length === 0 ? (
            <EmptyState title="Nenhum lote ainda" description="Na lista de contas a pagar, selecione as contas aprovadas e use Pagar em lote." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Lote</th>
                  <th className="th">Data</th>
                  <th className="th">Conta bancária</th>
                  <th className="th">Referência</th>
                  <th className="th text-right">Contas</th>
                  <th className="th text-right">Total</th>
                  <th className="th">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lotes.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link href={`/compras/pagamentos-em-lote/${l.id}`} className="link font-medium">
                        {l.number}
                      </Link>
                    </td>
                    <td className="td tabular-nums">{formatDate(l.date)}</td>
                    <td className="td">{l.bankAccount.account.name}</td>
                    <td className="td text-slate-600">{l.reference}</td>
                    <td className="td num">{l._count.payments}</td>
                    <td className="td num font-medium">{formatBRL(l.total)}</td>
                    <td className="td">
                      <Badge tone={STATUS_LOTE[l.status]?.tom ?? "neutral"}>{STATUS_LOTE[l.status]?.rotulo ?? l.status}</Badge>
                      {l.statementLineId && (
                        <Badge tone="success" className="ml-1">
                          Conciliado
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}
