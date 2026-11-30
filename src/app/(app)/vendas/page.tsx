import Link from "next/link";
import type { Metadata } from "next";
import { ChevronRight, Info, Search } from "lucide-react";
import { prisma } from "@/lib/db";
import { docSummary, weekRange } from "@/lib/consultas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { valoresDasHoras } from "@/lib/contabil/projetos";
import { addMonths, monthLabel, startOfMonth, today, diffDays } from "@/lib/contabil/datas";
import { isOverdue } from "@/lib/contabil/status";
import { PageHeader, Page, Avatar, Stat, SummaryStrip, EmptyState } from "@/components/ui/misc";
import { despesasFaturaveisEmAberto } from "@/lib/servicos/faturaveis"; // spec 07
import { Card, CardBody, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { AgingBars } from "@/components/graficos/graficos";
import { currentUser, canWrite } from "@/lib/permissoes";

export const metadata: Metadata = { title: "Visão geral de vendas" };

export default async function Vendas() {
  const user = await currentUser();
  const hoje = today();
  const [s, open, quotes, unbilled, faturaveis] = await Promise.all([
    docSummary("INVOICE"),
    prisma.document.findMany({ where: { type: "INVOICE", status: "AUTHORISED", amountDue: { gt: 0 } }, include: { contact: true } }),
    prisma.document.findMany({ where: { type: "QUOTE" } }),
    prisma.timeEntry.findMany({ where: { invoiced: false, task: { project: { status: "IN_PROGRESS" } } }, include: { task: { include: { project: { include: { contact: true } } } } } }),
    despesasFaturaveisEmAberto(), // spec 07 [V02]
  ]);

  const w0 = weekRange(0);
  const w1 = weekRange(1);
  const dueThisWeek = open.filter((d) => d.dueDate && d.dueDate <= w0.end).reduce((a, d) => a + d.amountDue, 0);
  const dueNextWeek = open.filter((d) => d.dueDate && d.dueDate >= w1.start && d.dueDate <= w1.end).reduce((a, d) => a + d.amountDue, 0);

  // Dinheiro a entrar por mês de vencimento
  const m0 = startOfMonth(addMonths(hoje, -3));
  const buckets = [{ label: "Antes", vencido: 0, aVencer: 0 }];
  for (let i = 0; i < 6; i++) buckets.push({ label: monthLabel(addMonths(m0, i)), vencido: 0, aVencer: 0 });
  buckets.push({ label: "Futuro", vencido: 0, aVencer: 0 });
  for (const d of open) {
    const due = d.dueDate ?? hoje;
    const idx = due < m0 ? 0 : (() => {
      const months = (due.getUTCFullYear() - m0.getUTCFullYear()) * 12 + due.getUTCMonth() - m0.getUTCMonth();
      return months >= 6 ? 7 : months + 1;
    })();
    if (isOverdue(d, hoje)) buckets[idx].vencido += d.amountDue / 100;
    else buckets[idx].aVencer += d.amountDue / 100;
  }

  const byCustomer = new Map<string, { id: string; name: string; due: number; overdue: number }>();
  for (const d of open) {
    const cur = byCustomer.get(d.contactId) ?? { id: d.contactId, name: d.contact.name, due: 0, overdue: 0 };
    cur.due += d.amountDue;
    if (isOverdue(d, hoje)) cur.overdue += d.amountDue;
    byCustomer.set(d.contactId, cur);
  }
  const top = [...byCustomer.values()].sort((a, b) => b.due - a.due).slice(0, 7);

  const q = (st: string) => quotes.filter((x) => x.status === st);
  const expired = quotes.filter((x) => x.status === "SENT" && x.dueDate && diffDays(hoje, x.dueDate) > 0);
  const sumT = (xs: { total: number }[]) => xs.reduce((a, b) => a + b.total, 0);

  const unbilledByProject = new Map<string, { id: string; name: string; contact: string; value: number; minutes: number; horas: { minutes: number; rate: number }[] }>();
  for (const e of unbilled) {
    const p = e.task.project;
    const cur = unbilledByProject.get(p.id) ?? { id: p.id, name: p.name, contact: p.contact.name, value: 0, minutes: 0, horas: [] };
    cur.horas.push({ minutes: e.minutes, rate: e.task.rate });
    cur.minutes += e.minutes;
    unbilledByProject.set(p.id, cur);
  }
  // F9: minutos × taxa / 60 do projeto, arredondado uma vez
  for (const cur of unbilledByProject.values()) cur.value = valoresDasHoras(cur.horas).reduce((a, b) => a + b, 0);

  return (
    <>
      <PageHeader
        title="Visão geral de vendas"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/vendas/faturas">
                <Search /> Buscar
              </Link>
            </Button>
            {canWrite(user.role) && (
              <MenuButton
                label="Criar"
                variant="default"
                items={[
                  { label: "Fatura", href: "/vendas/faturas/nova" },
                  { label: "Nota de crédito", href: "/vendas/faturas/nova?tipo=nota" },
                  { label: "Orçamento", href: "/vendas/orcamentos/novo" },
                  { label: "Produto ou serviço", href: "/vendas/produtos/novo" },
                ]}
              />
            )}
          </>
        }
      />
      <Page className="space-y-4">
        <div className="flex flex-wrap items-baseline gap-4">
          <h2 className="text-lg font-semibold text-slate-800">Faturas e pagamentos</h2>
          <Link href="/vendas/faturas" className="link">
            Faturas
          </Link>
          <Link href="/vendas/faturas?aba=recorrentes" className="link">
            Faturas recorrentes
          </Link>
          <Link href="/relatorios/contas-a-receber" className="link">
            Contas a receber por vencimento
          </Link>
        </div>
        <SummaryStrip>
          <Stat label={`Rascunho (${s.draft.count})`} value={formatBRL(s.draft.total)} href="/vendas/faturas?aba=rascunho" />
          <Stat label={`Aguardando aprovação (${s.submitted.count})`} value={formatBRL(s.submitted.total)} href="/vendas/faturas?aba=aprovacao" />
          <Stat label={`Aguardando pagamento (${s.awaiting.count})`} value={formatBRL(s.awaiting.total)} href="/vendas/faturas?aba=pagamento" />
          <Stat label={`Vencidas (${s.overdue.count})`} value={formatBRL(s.overdue.total)} tone="danger" href="/vendas/faturas?aba=pagamento" />
        </SummaryStrip>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader title="Atalhos" />
            <CardBody className="px-0 pb-2">
              {[
                ["Criar fatura", "/vendas/faturas/nova"],
                ["Criar fatura recorrente", "/vendas/faturas/nova"],
                ["Criar orçamento", "/vendas/orcamentos/novo"],
                ["Criar nota de crédito", "/vendas/faturas/nova?tipo=nota"],
                ["Produtos e serviços", "/vendas/produtos"],
              ].map(([l, h]) => (
                <Link key={l} href={h} className="flex items-center justify-between border-t px-5 py-2.5 text-[13.5px] text-slate-700 hover:bg-slate-50">
                  {l} <ChevronRight className="size-4 text-brand-700" />
                </Link>
              ))}
            </CardBody>
          </Card>
          <Card className="flex flex-col">
            <CardHeader title="Dinheiro a entrar" actions={<span title="Faturas aprovadas com saldo devido, por mês de vencimento"><Info className="size-4 text-slate-400" /></span>} />
            <CardBody className="pt-2">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[21px] font-semibold tabular-nums">{formatBRL(dueThisWeek)}</div>
                  <span className="text-[12.5px] text-brand-700">Vence esta semana</span>
                </div>
                <div className="border-l pl-4">
                  <div className="text-[21px] font-semibold tabular-nums">{formatBRL(dueNextWeek)}</div>
                  <span className="text-[12.5px] text-brand-700">Vence na próxima semana</span>
                </div>
              </div>
              <div className="mt-3">
                <AgingBars data={buckets} height={220} />
              </div>
            </CardBody>
            <CardFooter className="border-t-0 pt-0">
              <Button asChild size="sm" variant="outline">
                <Link href="/vendas/faturas">Ver todas as faturas</Link>
              </Button>
            </CardFooter>
          </Card>
          <Card className="flex min-w-0 flex-col">
            <CardHeader title="Clientes que mais devem" />
            <CardBody className="px-3 pt-2">
              {top.length === 0 ? (
                <EmptyState title="Nenhum valor em aberto" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full table-fixed text-[12.5px]">
                    <thead>
                      <tr className="border-b text-[11.5px] text-slate-500">
                        <th className="px-1.5 pb-1.5 text-left font-medium">Cliente</th>
                        <th className="w-[92px] px-1.5 pb-1.5 text-right font-medium">Devido ↓</th>
                        <th className="w-[86px] px-1.5 pb-1.5 text-right font-medium">Vencido</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {top.map((c) => (
                        <tr key={c.id}>
                          <td className="px-1.5 py-2">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Avatar name={c.name} className="size-6 text-[9.5px]" />
                              <Link href={`/contatos/${c.id}`} className="link min-w-0 truncate" title={c.name}>
                                {c.name}
                              </Link>
                            </span>
                          </td>
                          <td className="num px-1.5 py-2">{formatBRL(c.due)}</td>
                          <td className={`num px-1.5 py-2 ${c.overdue ? "text-rose-700" : "text-slate-500"}`}>{formatBRL(c.overdue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
            <CardFooter className="border-t-0 pt-0">
              <Button asChild size="sm" variant="outline">
                <Link href="/relatorios/contas-a-receber">Ver contas a receber</Link>
              </Button>
            </CardFooter>
          </Card>
          <Card className="flex flex-col">
            <CardHeader title="Horas a faturar" />
            <CardBody className="px-3 pt-2">
              {unbilledByProject.size === 0 ? (
                <EmptyState title="Nenhuma hora a faturar" description="Horas lançadas em projetos aparecem aqui até serem faturadas." />
              ) : (
                <ul className="divide-y">
                  {[...unbilledByProject.values()].map((p) => (
                    <li key={p.id} className="flex items-center justify-between px-2 py-2">
                      <span>
                        <Link href={`/projetos/${p.id}`} className="link">
                          {p.name}
                        </Link>
                        <span className="block text-[12px] text-slate-500">
                          {p.contact} · {Math.floor(p.minutes / 60)}h{String(p.minutes % 60).padStart(2, "0")}
                        </span>
                      </span>
                      <span className="tabular-nums">{formatBRL(p.value)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
            <CardFooter className="border-t-0 pt-0">
              <Button asChild size="sm" variant="outline">
                <Link href="/projetos">Ver projetos</Link>
              </Button>
            </CardFooter>
          </Card>
        </div>

        <div className="flex items-baseline gap-4 pt-2">
          <h2 className="text-lg font-semibold text-slate-800">Orçamentos</h2>
          <Link href="/vendas/orcamentos" className="link">
            Ver todos
          </Link>
        </div>
        <SummaryStrip>
          <Stat label={`Rascunho (${q("DRAFT").length})`} value={formatBRL(sumT(q("DRAFT")))} href="/vendas/orcamentos?aba=rascunho" />
          <Stat label={`Enviado (${q("SENT").length})`} value={formatBRL(sumT(q("SENT")))} href="/vendas/orcamentos?aba=enviado" />
          <Stat label={`Aceito (${q("ACCEPTED").length})`} value={formatBRL(sumT(q("ACCEPTED")))} href="/vendas/orcamentos?aba=aceito" />
          <Stat label={`Expirado (${expired.length})`} value={formatBRL(sumT(expired))} tone="danger" href="/vendas/orcamentos?aba=enviado" />
        </SummaryStrip>

        <div className="flex items-baseline gap-4 pt-2">
          <h2 className="text-lg font-semibold text-slate-800">Despesas faturáveis</h2>
          <Link href="/vendas/despesas-faturaveis" className="link">
            Ver todas
          </Link>
        </div>
        <SummaryStrip cols={3}>
          <Stat label={`A repassar (${faturaveis.quantidade})`} value={formatBRL(faturaveis.total)} href="/vendas/despesas-faturaveis" />
          <Stat label="Clientes" value={String(faturaveis.grupos.length)} href="/vendas/despesas-faturaveis" />
          <Stat label="Repassar" value={<span className="text-[15px] text-brand-700">Adicionar à fatura →</span>} href="/vendas/despesas-faturaveis" />
        </SummaryStrip>
      </Page>
    </>
  );
}
