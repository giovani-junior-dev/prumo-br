import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { acaoDespesa } from "@/app/acoes/despesas";
import { FormularioDespesa } from "@/components/despesas/despesa-form";
import { Anexos } from "@/components/anexos/anexos";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusBadge, Badge } from "@/components/ui/badge";
import { ActionButton } from "@/components/ui/form";

export const metadata: Metadata = { title: "Despesa" };

const TIPO: Record<string, string> = { RECEIPT: "Recibo", MILEAGE: "Quilometragem", CARD: "Cartão corporativo" };

export default async function Despesa({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const write = canWrite(user.role);
  const e = await prisma.expenseClaim.findUnique({ where: { id }, include: { user: true, project: true } });
  if (!e) notFound();
  const [conta, cartao, cliente, historico, fatura] = await Promise.all([
    e.accountId ? prisma.account.findUnique({ where: { id: e.accountId } }) : null,
    e.cardAccountId ? prisma.account.findUnique({ where: { id: e.cardAccountId } }) : null,
    e.contactId ? prisma.contact.findUnique({ where: { id: e.contactId } }) : null,
    prisma.auditLog.findMany({ where: { entity: "ExpenseClaim", entityId: id }, orderBy: { at: "desc" } }),
    e.invoiceId ? prisma.document.findUnique({ where: { id: e.invoiceId } }) : null,
  ]);
  const editavel = write && ["DRAFT", "DECLINED"].includes(e.status);
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Compras", href: "/compras" },
          { label: "Despesas e reembolsos", href: "/compras/despesas" },
        ]}
        title={`Despesa ${e.number}`}
        badge={<StatusBadge kind="EXPENSE" status={e.status} />}
        sub={`${e.payee} · ${formatBRL(e.amount)} · ${e.user.name}`}
        actions={
          write && (
            <>
              {e.status === "DRAFT" && (
                <>
                  <ActionButton action={acaoDespesa} fields={{ id: e.id, op: "enviar" }}>
                    Enviar para aprovação
                  </ActionButton>
                  <ActionButton action={acaoDespesa} fields={{ id: e.id, op: "excluir" }} variant="ghost" confirm="Excluir este rascunho?">
                    Excluir
                  </ActionButton>
                </>
              )}
              {e.status === "SUBMITTED" && (
                <ActionButton action={acaoDespesa} fields={{ id: e.id, op: "aprovar" }} variant="default">
                  Aprovar
                </ActionButton>
              )}
            </>
          )
        }
      />
      <Page narrow className="space-y-4">
        {e.status === "DECLINED" && (
          <Alert tone="danger">
            Recusada{e.declineReason ? `: ${e.declineReason}` : "."} {editavel && "Corrija e salve: a despesa volta para rascunho."}
          </Alert>
        )}
        {editavel ? (
          <FormularioDespesa usuarioId={user.id} despesa={e} />
        ) : (
          <div className="card grid gap-4 p-5 text-[13px] sm:grid-cols-3">
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Tipo</p>
              <p>{TIPO[e.kind] ?? e.kind}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Data</p>
              <p className="tabular-nums">{formatDate(e.date)}</p>
            </div>
            <div className="text-right">
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Valor</p>
              <p className="text-lg font-semibold tabular-nums">{formatBRL(e.amount)}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Conta</p>
              <p>{conta ? `${conta.code} · ${conta.name}` : "—"}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">{e.kind === "CARD" ? "Cartão" : "Pagamento"}</p>
              <p>{e.kind === "CARD" ? (cartao ? `${cartao.code} · ${cartao.name}` : "—") : e.reimbursable ? "Reembolso ao solicitante" : "Cartão da empresa"}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Projeto / cliente</p>
              <p>
                {e.project ? (
                  <Link href={`/projetos/${e.project.id}`} className="link">
                    {e.project.name}
                  </Link>
                ) : (
                  "Sem projeto"
                )}
                {cliente && ` · ${cliente.name}`}
              </p>
            </div>
            {e.description && <p className="sm:col-span-3 text-slate-600">{e.description}</p>}
            {e.billable && (
              <p className="sm:col-span-3">
                <Badge tone="violet">Faturável</Badge>{" "}
                {fatura ? (
                  <>
                    cobrada na fatura{" "}
                    <Link href={`/vendas/faturas/${fatura.id}`} className="link">
                      {fatura.number}
                    </Link>
                  </>
                ) : e.invoiced ? (
                  "marcada como faturada"
                ) : (
                  <Link href="/vendas/despesas-faturaveis" className="link">
                    ainda não repassada ao cliente
                  </Link>
                )}
              </p>
            )}
          </div>
        )}
        <Anexos ownerType="ExpenseClaim" ownerId={e.id} write={write} />
        <Card>
          <CardHeader title="Histórico" />
          <CardBody>
            {historico.length === 0 ? (
              <p className="text-[13px] text-slate-500">Sem alterações registradas.</p>
            ) : (
              <ol className="space-y-2">
                {historico.map((h) => (
                  <li key={h.id} className="flex gap-3 text-[13px]">
                    <span className="w-[140px] shrink-0 tabular-nums text-slate-500">{h.at.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</span>
                    <span>
                      <span className="font-medium text-slate-800">{h.summary || h.action}</span>
                      <span className="text-slate-400"> · {h.userName}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardBody>
        </Card>
      </Page>
    </>
  );
}
