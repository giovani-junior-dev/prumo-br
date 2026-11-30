import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, toInput, today } from "@/lib/contabil/datas";
import { ROTULO_LADO, ROTULO_TIPO_CREDITO, type LadoCredito, type TipoCredito } from "@/lib/contabil/creditos";
import { bankAccountsForSelect } from "@/lib/consultas";
import { creditosDoContato } from "@/lib/servicos/creditos";
import { adiantamentoAcao, desfazerAlocacaoAcao, devolverCreditoAcao, usarCreditoAcao } from "@/app/acoes/creditos";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";

export const metadata: Metadata = { title: "Créditos do contato" };

const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

export default async function Creditos({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const write = canWrite(user.role);
  const contato = await prisma.contact.findUnique({ where: { id } });
  if (!contato) notFound();
  const [creditos, bancos, abertos] = await Promise.all([
    creditosDoContato(id),
    write ? bankAccountsForSelect() : [],
    prisma.document.findMany({ where: { contactId: id, type: { in: ["INVOICE", "BILL"] }, status: "AUTHORISED", amountDue: { gt: 0 }, currency: "BRL" }, orderBy: { dueDate: "asc" } }),
  ]);
  const docsDe = (side: string) => abertos.filter((d) => d.type === (side === "AR" ? "INVOICE" : "BILL"));
  const numeroDoc = new Map((await prisma.document.findMany({ where: { id: { in: creditos.flatMap((c) => c.allocations.map((a) => a.documentId)).filter((x): x is string => !!x) } }, select: { id: true, number: true, type: true } })).map((d) => [d.id, d]));
  const lados = [contato.isCustomer && ("AR" as const), contato.isSupplier && ("AP" as const)].filter(Boolean) as LadoCredito[];
  const bancoSelect = (
    <Field label="Conta bancária">
      <Select name="bankAccountId" defaultValue={bancos[0]?.id} required>
        {bancos.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </Select>
    </Field>
  );
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Contatos", href: "/contatos" },
          { label: contato.name, href: `/contatos/${id}` },
        ]}
        title="Créditos"
        sub="Adiantamentos e pagamentos a maior. O saldo é usado em faturas (cliente) ou contas a pagar (fornecedor) do contato, ou devolvido pelo banco."
        actions={
          write &&
          lados.map((side) => (
            <FormDialog
              key={side}
              trigger={<Button variant={side === "AR" ? "default" : "outline"}>{side === "AR" ? "Receber adiantamento" : "Pagar adiantamento"}</Button>}
              title={side === "AR" ? `Receber adiantamento de ${contato.name}` : `Pagar adiantamento a ${contato.name}`}
              description={side === "AR" ? "Lança D Banco e C Clientes a receber com o contato." : "Lança D Fornecedores e C Banco com o contato."}
              action={adiantamentoAcao}
              submitLabel="Lançar"
            >
              <input type="hidden" name="contactId" value={id} />
              <input type="hidden" name="side" value={side} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Valor (R$)">
                  <Input name="amount" inputMode="decimal" required className="text-right" />
                </Field>
                <Field label="Data">
                  <Input type="date" name="date" defaultValue={toInput(today())} required />
                </Field>
              </div>
              {bancoSelect}
              <Field label="Referência">
                <Input name="reference" placeholder="Ex.: sinal do contrato" />
              </Field>
            </FormDialog>
          ))
        }
      />
      <Page narrow className="space-y-4">
        {creditos.length === 0 && (
          <div className="card">
            <EmptyState title="Nenhum crédito" description="Adiantamentos recebidos ou pagos e pagamentos a maior aparecem aqui." />
          </div>
        )}
        {creditos.map((c) => (
          <Card key={c.id}>
            <CardHeader
              title={`${ROTULO_TIPO_CREDITO[c.kind as TipoCredito] ?? c.kind} · ${formatBRL(c.amount)}`}
              subtitle={`${ROTULO_LADO[c.side as LadoCredito] ?? c.side} · ${formatDate(c.date)}${c.reference ? ` · ${c.reference}` : ""}`}
              actions={<Badge tone={c.remaining > 0 ? "info" : "neutral"}>{c.remaining > 0 ? `Saldo ${formatBRL(c.remaining)}` : "Usado"}</Badge>}
            />
            <CardBody className="space-y-3 text-[13px]">
              {c.allocations.length > 0 && (
                <ul className="space-y-1 text-slate-600">
                  {c.allocations.map((a) => {
                    const d = a.documentId ? numeroDoc.get(a.documentId) : null;
                    return (
                      <li key={a.id}>
                        {formatDate(a.date)} ·{" "}
                        {d ? (
                          <>
                            usado em{" "}
                            <Link href={`${d.type === "INVOICE" ? "/vendas/faturas" : "/compras/contas"}/${d.id}`} className="link">
                              {d.number}
                            </Link>
                          </>
                        ) : (
                          "devolvido pelo banco"
                        )}{" "}
                        · {formatBRL(a.amount)}
                        {write && (
                          <ActionButton action={desfazerAlocacaoAcao} fields={{ allocationId: a.id }} size="sm" variant="ghost" className="ml-2" confirm={d ? `Desfazer o uso do crédito em ${d.number}? O documento volta a ficar devido.` : "Desfazer a devolução? O lançamento pelo banco é anulado."}>
                            Desfazer
                          </ActionButton>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {write && c.remaining > 0 && (
                <div className="flex flex-wrap gap-2">
                  {docsDe(c.side).length > 0 && (
                    <FormDialog trigger={<Button size="sm">Usar crédito</Button>} title="Usar crédito" description={`Saldo do crédito: ${formatBRL(c.remaining)}. Não gera lançamento: baixa o documento como pago.`} action={usarCreditoAcao} submitLabel="Usar">
                      <input type="hidden" name="creditId" value={c.id} />
                      <Field label={c.side === "AR" ? "Fatura em aberto" : "Conta a pagar em aberto"}>
                        <Select name="documentId" required>
                          {docsDe(c.side).map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.number} · devido {formatBRL(d.amountDue)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Valor (R$)">
                        <Input name="amount" defaultValue={reais(Math.min(c.remaining, docsDe(c.side)[0].amountDue))} inputMode="decimal" className="text-right" required />
                      </Field>
                    </FormDialog>
                  )}
                  <FormDialog trigger={<Button size="sm" variant="outline">Devolver</Button>} title="Devolver crédito" description={c.side === "AR" ? "Devolve ao cliente: D Clientes a receber, C Banco." : "Fornecedor devolve: D Banco, C Fornecedores."} action={devolverCreditoAcao} submitLabel="Lançar devolução">
                    <input type="hidden" name="creditId" value={c.id} />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Valor (R$)">
                        <Input name="amount" defaultValue={reais(c.remaining)} inputMode="decimal" className="text-right" required />
                      </Field>
                      <Field label="Data">
                        <Input type="date" name="date" defaultValue={toInput(today())} required />
                      </Field>
                    </div>
                    {bancoSelect}
                  </FormDialog>
                </div>
              )}
            </CardBody>
          </Card>
        ))}
      </Page>
    </>
  );
}
