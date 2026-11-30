import Link from "next/link";
import type { Metadata } from "next";
import { Plus, Search } from "lucide-react";
import { prisma } from "@/lib/db";
import { docSummary } from "@/lib/consultas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addDays, formatDate, formatShort, today } from "@/lib/contabil/datas";
import { isOverdue } from "@/lib/contabil/status";
import { PageHeader, Page, Stat, SummaryStrip, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { SimpleBars } from "@/components/graficos/graficos";
import { currentUser, canWrite } from "@/lib/permissoes";
import { podeLancarDespesa } from "@/lib/despesas";

export const metadata: Metadata = { title: "Visão geral de compras" };

export default async function Compras() {
  const user = await currentUser();
  const lanca = await podeLancarDespesa(user);
  const hoje = today();
  const [s, open, pos, exp] = await Promise.all([
    docSummary("BILL"),
    prisma.document.findMany({ where: { type: "BILL", status: "AUTHORISED", amountDue: { gt: 0 } }, include: { contact: true }, orderBy: { dueDate: "asc" } }),
    prisma.document.findMany({ where: { type: "PURCHASE_ORDER" } }),
    prisma.expenseClaim.findMany({ where: { status: { in: ["SUBMITTED", "APPROVED"] } } }),
  ]);
  // Próximos 14 dias + vencidos
  const days = Array.from({ length: 14 }, (_, i) => addDays(hoje, i));
  const chart = [{ label: "Vencidas", valor: open.filter((b) => isOverdue(b, hoje)).reduce((a, b) => a + b.amountDue, 0) / 100 }].concat(
    days.map((d) => ({ label: formatShort(d).slice(0, 2), valor: open.filter((b) => b.dueDate && formatDate(b.dueDate) === formatDate(d)).reduce((a, b) => a + b.amountDue, 0) / 100 })),
  );
  const later = open.filter((b) => b.dueDate && b.dueDate > days[13]).reduce((a, b) => a + b.amountDue, 0);
  const po = (st: string) => pos.filter((p) => p.status === st);
  const sumT = (xs: { total: number }[]) => xs.reduce((a, b) => a + b.total, 0);
  const write = canWrite(user.role);

  return (
    <>
      <PageHeader
        title="Visão geral de compras"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/compras/contas">
                <Search /> Buscar
              </Link>
            </Button>
            {write && (
              <MenuButton
                label="Novo"
                variant="default"
                icon={<Plus />}
                items={[
                  { label: "Conta a pagar", href: "/compras/contas/nova" },
                  { label: "Pedido de compra", href: "/compras/pedidos/novo" },
                  ...(lanca ? [{ label: "Despesa", href: "/compras/despesas/nova" }] : []),
                  { label: "Importar extrato", href: "/contabilidade/bancos" },
                ]}
              />
            )}
          </>
        }
      />
      <Page className="space-y-4" narrow>
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="text-lg font-semibold text-slate-800">Contas a pagar</h2>
          <Link href="/compras/contas?aba=pagas" className="link">
            Pagas
          </Link>
          <Link href="/compras/contas?aba=recorrentes" className="link">
            Recorrentes
          </Link>
          <Link href="/compras/contas" className="link">
            Ver todas
          </Link>
        </div>
        <SummaryStrip>
          <Stat label={`Rascunho (${s.draft.count})`} value={s.draft.count ? formatBRL(s.draft.total) : "Nenhuma"} href="/compras/contas?aba=rascunho" />
          <Stat label={`Aguardando aprovação (${s.submitted.count})`} value={s.submitted.count ? formatBRL(s.submitted.total) : "Nenhuma"} href="/compras/contas?aba=aprovacao" />
          <Stat label={`Aguardando pagamento (${s.awaiting.count})`} value={formatBRL(s.awaiting.total)} href="/compras/contas?aba=pagamento" />
          <Stat label={`Vencidas (${s.overdue.count})`} value={formatBRL(s.overdue.total)} tone="danger" href="/compras/contas?aba=pagamento" />
        </SummaryStrip>

        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <Card>
            <CardHeader title="Próximos vencimentos" subtitle="14 dias" />
            <CardBody>
              <SimpleBars data={chart} height={200} />
              <p className="mt-2 text-[12px] text-slate-500">Depois de {formatDate(days[13])}: {formatBRL(later)}</p>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Pagar primeiro" />
            <CardBody className="px-0 pb-1 pt-2">
              {open.length === 0 ? (
                <EmptyState title="Nada a pagar" />
              ) : (
                <ul className="divide-y text-[13px]">
                  {open.slice(0, 7).map((b) => (
                    <li key={b.id} className="flex items-center justify-between px-5 py-2">
                      <span className="min-w-0">
                        <Link href={`/compras/contas/${b.id}`} className="link block truncate">
                          {b.contact.name}
                        </Link>
                        <span className={`text-[12px] ${isOverdue(b, hoje) ? "text-rose-700" : "text-slate-500"}`}>vence {formatDate(b.dueDate)}</span>
                      </span>
                      <span className="tabular-nums">{formatBRL(b.amountDue)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="flex items-baseline gap-3 pt-2">
          <h2 className="text-lg font-semibold text-slate-800">Pedidos de compra</h2>
          <Link href="/compras/pedidos" className="link">
            Ver todos
          </Link>
          <Link href="/compras/pedidos?aba=faturado" className="link">
            Faturados
          </Link>
        </div>
        <SummaryStrip>
          <Stat label={`Rascunho (${po("DRAFT").length})`} value={formatBRL(sumT(po("DRAFT")))} href="/compras/pedidos?aba=rascunho" />
          <Stat label={`Aguardando aprovação (${po("SUBMITTED").length})`} value={formatBRL(sumT(po("SUBMITTED")))} href="/compras/pedidos?aba=aprovacao" />
          <Stat label={`Aprovado (${po("AUTHORISED").length})`} value={formatBRL(sumT(po("AUTHORISED")))} href="/compras/pedidos?aba=aprovado" />
          <Stat label={`Faturado (${po("BILLED").length})`} value={formatBRL(sumT(po("BILLED")))} href="/compras/pedidos?aba=faturado" />
        </SummaryStrip>

        <div className="flex items-baseline gap-3 pt-2">
          <h2 className="text-lg font-semibold text-slate-800">Despesas e reembolsos</h2>
          <Link href="/compras/despesas" className="link">
            Ver todas
          </Link>
        </div>
        <SummaryStrip cols={3}>
          <Stat label={`Para revisar (${exp.filter((e) => e.status === "SUBMITTED").length})`} value={formatBRL(exp.filter((e) => e.status === "SUBMITTED").reduce((a, b) => a + b.amount, 0))} href="/compras/despesas?aba=revisar" />
          <Stat label={`Para pagar (${exp.filter((e) => e.status === "APPROVED").length})`} value={formatBRL(exp.filter((e) => e.status === "APPROVED").reduce((a, b) => a + b.amount, 0))} href="/compras/despesas?aba=pagar" />
          {lanca ? (
            <Stat label="Nova despesa" value={<span className="text-[15px] text-brand-700">Lançar recibo →</span>} href="/compras/despesas/nova" />
          ) : (
            <Stat label="Despesas" value={<span className="text-[15px] text-brand-700">Ver todas →</span>} href="/compras/despesas" />
          )}
        </SummaryStrip>
      </Page>
    </>
  );
}
