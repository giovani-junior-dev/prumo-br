import Link from "next/link";
import type { Metadata } from "next";
import { LayoutGrid, Pencil } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { bankSummaries, cashInOut, docSummary, type DocSummary } from "@/lib/consultas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addDays, formatDate, formatShort, monthLabel, startOfMonth, startOfYear, today } from "@/lib/contabil/datas";
import { accountTitle, companyInitials } from "@/lib/painel/rotulos";
import { weeklyBuckets } from "@/lib/contabil/vencimentos";
import { profitAndLoss } from "@/lib/contabil/relatorios";
import { ledgerRows, systemAccounts } from "@/lib/servicos/razao";
import { cashflowData } from "@/lib/servicos/relatorios";
import { metricasDoUsuario } from "@/lib/servicos/relatorios/indicadores";
import { despesasFaturaveisEmAberto } from "@/lib/servicos/faturaveis";
import { computeIndicators, INDICATORS, type IndicatorKey } from "@/lib/contabil/indicadores";
import { orcamentoDoPainel, painelDoUsuario } from "@/lib/servicos/painel";
import { carregarVisiveis, PREFIXO_BANCO } from "@/lib/painel/cartoes";
import { formatarIndicador } from "@/lib/relatorios/tabela";
import { Card, CardBody, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, EmptyState, Page } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { MenuButton } from "@/components/ui/menus";
import { AgingBars, BalanceArea, CashInOut, TwoBars } from "@/components/graficos/graficos";
import { TaskList } from "./tarefas";

export const metadata: Metadata = { title: "Início" };

const CELULA = "h-[420px] min-w-0";
const CARTAO = "flex h-full flex-col overflow-hidden";
const CORPO = "min-h-0 flex-1 overflow-y-auto";

function SplitStat({ a, b }: { a: { value: string; label: string; href?: string; danger?: boolean }; b: { value: string; label: string; href?: string; danger?: boolean } }) {
  const cell = (x: typeof a) => (
    <div>
      <div className="whitespace-nowrap text-[19px] font-semibold tabular-nums text-slate-800">{x.value}</div>
      {x.href ? (
        <Link href={x.href} className={x.danger ? "text-[12.5px] text-rose-700 hover:underline" : "link text-[12.5px]"}>
          {x.label}
        </Link>
      ) : (
        <span className={x.danger ? "text-[12.5px] text-rose-700" : "text-[12.5px] text-slate-500"}>{x.label}</span>
      )}
    </div>
  );
  return (
    <div className="grid grid-cols-2 gap-4">
      {cell(a)}
      <div className="border-l pl-4">{cell(b)}</div>
    </div>
  );
}

function agingData(s: DocSummary) {
  const hoje = today();
  const over = weeklyBuckets(s.open.filter((o) => o.overdue).map((o) => ({ dueDate: o.dueDate, amount: o.amount })), hoje);
  const ok = weeklyBuckets(s.open.filter((o) => !o.overdue).map((o) => ({ dueDate: o.dueDate, amount: o.amount })), hoje);
  return over.map((b, i) => ({ label: b.label, vencido: b.value / 100, aVencer: ok[i].value / 100 }));
}

export default async function Home() {
  const user = await currentUser();
  const hoje = today();
  // Painel configurável (spec 12, I10/X24): ordem e visibilidade do usuário; cartão escondido não consulta nada.
  const { itens } = await painelDoUsuario(user.id);
  const visiveis = itens.filter((i) => i.visivel).map((i) => i.id);
  const inicioAno = startOfYear(hoje);
  const [company, d] = await Promise.all([
    prisma.company.findFirst(),
    carregarVisiveis(visiveis, {
      banks: { para: [`${PREFIXO_BANCO}*`, "tarefas"], carregar: () => bankSummaries() },
      inv: { para: ["faturas"], carregar: () => docSummary("INVOICE") },
      bills: { para: ["contas"], carregar: () => docSummary("BILL") },
      recent: {
        para: ["recebimentos"],
        carregar: () => prisma.payment.findMany({ where: { document: { type: "INVOICE" } }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 9, include: { document: { include: { contact: true } } } }),
      },
      months: { para: ["entradas-saidas"], carregar: () => cashInOut(6) },
      tasks: { para: ["tarefas"], carregar: () => prisma.task.findMany({ where: { done: false, userId: user.id }, orderBy: { createdAt: "asc" } }) },
      expenses: { para: ["tarefas", "despesas-revisar"], carregar: () => prisma.expenseClaim.findMany({ where: { status: { in: ["SUBMITTED", "APPROVED"] } }, include: { user: true } }) },
      watch: { para: ["observacao"], carregar: () => prisma.account.findMany({ where: { watchlist: true }, orderBy: { code: "asc" } }) },
      // Uma leitura do razão para lucro, contas em observação e indicadores; desde o início só quando os indicadores aparecem (saldos).
      razao: { para: ["lucro", "observacao", "indicadores"], carregar: () => ledgerRows(visiveis.includes("indicadores") ? { to: hoje } : { from: inicioAno, to: hoje }) },
      vencidas: {
        para: ["tarefas"],
        carregar: () =>
          Promise.all([
            prisma.document.count({ where: { type: "INVOICE", status: "AUTHORISED", amountDue: { gt: 0 }, dueDate: { lt: hoje } } }),
            prisma.document.count({ where: { type: "BILL", status: "AUTHORISED", amountDue: { gt: 0 }, dueDate: { lt: hoje } } }),
          ]),
      },
      fluxo: { para: ["fluxo-30"], carregar: () => cashflowData(30) },
      metricas: { para: ["indicadores"], carregar: () => Promise.all([metricasDoUsuario(user.id), systemAccounts()]) },
      orcamento: { para: ["orcamento"], carregar: () => orcamentoDoPainel(hoje) },
      faturaveis: { para: ["faturaveis"], carregar: () => despesasFaturaveisEmAberto() },
    }),
  ]);
  const { banks, inv, bills, recent, months, tasks, expenses, watch, razao, vencidas, fluxo, orcamento, faturaveis } = d;
  const [overdueInv, overdueBills] = vencidas ?? [0, 0];
  const rowsYear = razao?.filter((r) => r.date >= inicioAno) ?? [];
  const indicadores = d.metricas && razao ? { metricas: d.metricas[0], valores: computeIndicators(razao, inicioAno, hoje, d.metricas[1]).values } : null;

  const pl = profitAndLoss(rowsYear, inicioAno, hoje);
  const totalIn = (months ?? []).reduce((s, m) => s + m.entradas, 0);
  const totalOut = (months ?? []).reduce((s, m) => s + m.saidas, 0);
  const toReview = (expenses ?? []).filter((e) => e.status === "SUBMITTED");
  const toPay = (expenses ?? []).filter((e) => e.status === "APPROVED");
  // Cartão "Despesas para revisar" mostra só os últimos 365 dias, como diz o subtítulo.
  const lastYear = addDays(hoje, -365);
  const reviewYear = toReview.filter((e) => e.date >= lastYear);
  const payYear = toPay.filter((e) => e.date >= lastYear);
  const bySubmitter = new Map<string, { name: string; count: number; total: number }>();
  reviewYear.forEach((e) => {
    const cur = bySubmitter.get(e.userId) ?? { name: e.user.name, count: 0, total: 0 };
    cur.count++;
    cur.total += e.amount;
    bySubmitter.set(e.userId, cur);
  });
  const monthStart = startOfMonth(hoje);
  const watchRows = (watch ?? []).map((a) => {
    const rows = rowsYear.filter((r) => r.accountId === a.id);
    const nat = (r: { debit: number; credit: number }) => (["BANK", "CURRENT_ASSET", "FIXED_ASSET", "DIRECT_COST", "EXPENSE"].includes(a.type) ? r.debit - r.credit : r.credit - r.debit);
    return { ...a, month: rows.filter((r) => r.date >= monthStart).reduce((s, r) => s + nat(r), 0), ytd: rows.reduce((s, r) => s + nat(r), 0) };
  });
  const write = canWrite(user.role);
  type Banco = NonNullable<typeof banks>[number];

  const bankCard = (b: Banco) => (
    <Card key={b.id} className={CARTAO}>
      <CardHeader
        title={
          <Link href={`/contabilidade/bancos/${b.id}/conciliar`} className="hover:underline">
            {accountTitle(b.name, b.bankName)}
          </Link>
        }
        menu={[
          { label: "Conciliar", href: `/contabilidade/bancos/${b.id}/conciliar` },
          { label: "Transações da conta", href: `/contabilidade/bancos/${b.id}/transacoes` },
          { label: "Importar extrato", href: `/contabilidade/bancos/${b.id}/importar` },
        ]}
      />
      <CardBody className={cn(CORPO, "pt-1")}>
        <p className="mb-3 text-[12px] text-slate-500">
          {b.bankName} · ag./conta {b.number}
        </p>
        <SplitStat
          a={{ value: formatBRL(b.statementBalance), label: `Saldo do extrato${b.lastStatementDate ? ` (${formatShort(b.lastStatementDate)})` : ""}`, href: `/contabilidade/bancos/${b.id}/conciliar` }}
          b={{ value: formatBRL(b.ledgerBalance), label: "Saldo no sistema", href: `/contabilidade/bancos/${b.id}/transacoes` }}
        />
        <div className="mt-4 flex justify-between border-t pt-3 text-[13px]">
          <span className="text-slate-600">Diferença</span>
          <span className={`tabular-nums ${b.difference ? "font-semibold text-amber-700" : "text-slate-700"}`}>{formatBRL(b.difference)}</span>
        </div>
      </CardBody>
      <CardFooter className="border-t-0 pt-0">
        {b.unreconciled > 0 ? (
          <Button asChild size="sm">
            <Link href={`/contabilidade/bancos/${b.id}/conciliar`}>Conciliar {b.unreconciled} itens</Link>
          </Button>
        ) : (
          <Button asChild size="sm" variant="outline">
            <Link href={`/contabilidade/bancos/${b.id}/transacoes`}>Ver conciliados</Link>
          </Button>
        )}
        <Button asChild size="sm" variant="outline">
          <Link href={`/contabilidade/bancos/${b.id}/importar`}>Importar extrato</Link>
        </Button>
      </CardFooter>
    </Card>
  );

  const docCard = (title: string, s: DocSummary, base: string, newHref: string, newLabel: string, allLabel: string) => (
    <Card className={CARTAO}>
      <CardHeader title={title} menu={[{ label: allLabel, href: base }, { label: newLabel, href: newHref }]} />
      <CardBody className={cn(CORPO, "pt-2")}>
        <SplitStat
          a={{ value: formatBRL(s.awaiting.total), label: `${s.awaiting.count} aguardando pagamento`, href: `${base}?aba=pagamento` }}
          b={{ value: formatBRL(s.overdue.total), label: `${s.overdue.count} de ${s.awaiting.count} vencidas`, href: `${base}?aba=pagamento`, danger: true }}
        />
        <div className="mt-3">
          <AgingBars data={agingData(s)} />
        </div>
        <div className="mt-2 space-y-1 border-t pt-3 text-[13px]">
          <div className="flex justify-between">
            <Link href={`${base}?aba=rascunho`} className="link">
              {s.draft.count} rascunhos
            </Link>
            <span className="tabular-nums">{formatBRL(s.draft.total)}</span>
          </div>
          <div className="flex justify-between">
            <Link href={`${base}?aba=aprovacao`} className="link">
              {s.submitted.count} aguardando aprovação
            </Link>
            <span className="tabular-nums">{formatBRL(s.submitted.total)}</span>
          </div>
        </div>
      </CardBody>
      <CardFooter className="border-t-0 pt-0">
        {write && (
          <Button asChild size="sm" variant="outline">
            <Link href={newHref}>{newLabel}</Link>
          </Button>
        )}
        <Button asChild size="sm" variant="outline">
          <Link href={base}>{allLabel}</Link>
        </Button>
      </CardFooter>
    </Card>
  );

  const semExtratoCard = (b: Banco) => (
    <Card key={b.id} className={CARTAO}>
      <CardHeader title={accountTitle(b.name, b.bankName)} />
      <CardBody className={cn(CORPO, "pt-1")}>
        <p className="mb-3 text-[12px] text-slate-500">
          {b.bankName} · ag./conta {b.number}
        </p>
        <SplitStat a={{ value: formatBRL(0), label: "Saldo do extrato" }} b={{ value: formatBRL(b.ledgerBalance), label: "Saldo no sistema", href: `/contabilidade/bancos/${b.id}/transacoes` }} />
        <div className="mt-4 flex justify-between border-t pt-3 text-[13px]">
          <span className="text-slate-600">Nenhum extrato importado</span>
        </div>
      </CardBody>
      <CardFooter className="border-t-0 pt-0">
        <Button asChild size="sm" variant="outline">
          <Link href={`/contabilidade/bancos/${b.id}/transacoes`}>Transações</Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href={`/contabilidade/bancos/${b.id}/importar`}>Importar extrato</Link>
        </Button>
      </CardFooter>
    </Card>
  );

  const cartoes: Record<string, () => React.ReactNode> = {
    faturas: () => inv && docCard("Faturas a receber", inv, "/vendas/faturas", "/vendas/faturas/nova", "Nova fatura", "Ver todas as faturas"),
    contas: () => bills && docCard("Contas a pagar", bills, "/compras/contas", "/compras/contas/nova", "Nova conta", "Ver todas as contas"),
    tarefas: () => (
      <Card className={CARTAO}>
        <CardHeader title="Tarefas" />
        <CardBody className={cn(CORPO, "pt-3")}>
          <TaskList
            write={write}
            tasks={(tasks ?? []).map((t) => ({ id: t.id, title: t.title }))}
            groups={[
              {
                title: "Banco",
                items: (banks ?? []).filter((b) => b.unreconciled).map((b) => ({ text: `Conciliar ${b.unreconciled} itens`, sub: `${b.name} · ${b.number}`, href: `/contabilidade/bancos/${b.id}/conciliar` })),
              },
              { title: "Vendas", items: overdueInv ? [{ text: `Cobrar ${overdueInv} faturas vencidas`, href: "/vendas/faturas?aba=pagamento", alert: true }] : [] },
              {
                title: "Compras",
                items: [
                  ...(overdueBills ? [{ text: `Pagar ${overdueBills} contas vencidas`, href: "/compras/contas?aba=pagamento", alert: true }] : []),
                  ...(toPay.length ? [{ text: `Pagar ${toPay.length} despesas`, href: "/compras/despesas?aba=pagar" }] : []),
                  ...(toReview.length ? [{ text: `Aprovar ${toReview.length} despesas`, href: "/compras/despesas?aba=revisar" }] : []),
                ],
              },
            ]}
          />
        </CardBody>
      </Card>
    ),
    "despesas-revisar": () => (
      <Card className={CARTAO}>
        <CardHeader title="Despesas para revisar" subtitle="últimos 365 dias" menu={[{ label: "Ver todas as despesas", href: "/compras/despesas" }]} />
        <CardBody className={CORPO}>
          <SplitStat
            a={{ value: formatBRL(reviewYear.reduce((s, e) => s + e.amount, 0)), label: `${reviewYear.length} para revisar`, href: "/compras/despesas?aba=revisar" }}
            b={{ value: formatBRL(payYear.reduce((s, e) => s + e.amount, 0)), label: `${payYear.length} para pagar`, href: "/compras/despesas?aba=pagar" }}
          />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-[11.5px] text-slate-500">
                  <th className="pb-1 text-left font-medium">Enviado por</th>
                  <th className="pb-1 text-right font-medium">Despesas</th>
                  <th className="pb-1 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {[...bySubmitter.values()].map((s) => (
                  <tr key={s.name}>
                    <td className="py-2">
                      <span className="flex items-center gap-2">
                        <Avatar name={s.name} className="size-6 rounded-full" />
                        <Link href="/compras/despesas?aba=revisar" className="link">
                          {s.name}
                        </Link>
                      </span>
                    </td>
                    <td className="num py-2">{s.count}</td>
                    <td className="num py-2">{formatBRL(s.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {bySubmitter.size === 0 && <p className="py-4 text-center text-slate-500">Nenhuma despesa para revisar.</p>}
        </CardBody>
        <CardFooter className="border-t-0 pt-0">
          <Button asChild size="sm" variant="outline">
            <Link href="/compras/despesas">Ver todas as despesas</Link>
          </Button>
        </CardFooter>
      </Card>
    ),
    recebimentos: () =>
      recent && (
        <Card className={CARTAO}>
          <CardHeader title="Recebimentos recentes" menu={[{ label: "Ver faturas pagas", href: "/vendas/faturas?aba=pagas" }]} />
          <CardBody className={cn(CORPO, "px-3 pt-2")}>
            {recent.length === 0 ? (
              <EmptyState title="Nenhum recebimento ainda" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b text-[11.5px] text-slate-500">
                      <th className="px-2 pb-1.5 text-left font-medium">Fatura</th>
                      <th className="px-2 pb-1.5 text-left font-medium">Contato</th>
                      <th className="whitespace-nowrap px-2 pb-1.5 text-left font-medium">Recebido</th>
                      <th className="px-2 pb-1.5 text-right font-medium">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {recent.map((p) => (
                      <tr key={p.id}>
                        <td className="px-2 py-2">
                          <Link href={`/vendas/faturas/${p.documentId}`} className="link whitespace-nowrap">
                            {p.document.number}
                          </Link>
                        </td>
                        <td className="px-2 py-2 text-slate-700">{p.document.contact.name}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-slate-600">{formatShort(p.date)}</td>
                        <td className="num px-2 py-2">{formatBRL(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
          <CardFooter className="border-t-0 pt-0">
            <Button asChild size="sm" variant="outline">
              <Link href="/vendas/faturas?aba=pagas">Ver faturas pagas</Link>
            </Button>
          </CardFooter>
        </Card>
      ),
    observacao: () => (
      <Card className={CARTAO}>
        <CardHeader title="Contas em observação" menu={[{ label: "Plano de contas", href: "/contabilidade/plano-de-contas" }]} />
        <CardBody className={cn(CORPO, "px-3 pt-2")}>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b text-[11.5px] text-slate-500">
                  <th className="px-2 pb-1.5 text-left font-medium">Código</th>
                  <th className="px-2 pb-1.5 text-left font-medium">Conta</th>
                  <th className="px-2 pb-1.5 text-right font-medium">Este mês</th>
                  <th className="px-2 pb-1.5 text-right font-medium">No ano</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {watchRows.map((a) => (
                  <tr key={a.id}>
                    <td className="px-2 py-2 font-semibold tabular-nums text-slate-700">{a.code}</td>
                    <td className="px-2 py-2 text-slate-700">{a.name}</td>
                    <td className="num px-2 py-2">
                      <Link href={`/relatorios/razao?conta=${a.id}`} className="link">
                        {formatBRL(a.month)}
                      </Link>
                    </td>
                    <td className="num px-2 py-2">
                      <Link href={`/relatorios/razao?conta=${a.id}`} className="link">
                        {formatBRL(a.ytd)}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
        <CardFooter className="border-t-0 pt-0">
          <Button asChild size="sm" variant="outline">
            <Link href="/contabilidade/plano-de-contas">Ir para o plano de contas</Link>
          </Button>
        </CardFooter>
      </Card>
    ),
    "entradas-saidas": () => (
      <Card className={CARTAO}>
        <CardHeader title="Entradas e saídas" subtitle="últimos 6 meses" menu={[{ label: "Contas bancárias", href: "/contabilidade/bancos" }]} />
        <CardBody className={cn(CORPO, "pt-2")}>
          <SplitStat a={{ value: formatBRL(totalIn), label: "Entradas" }} b={{ value: formatBRL(-totalOut), label: "Saídas" }} />
          <div className="mt-3">
            <div className="text-[21px] font-semibold tabular-nums text-slate-800">{formatBRL(totalIn - totalOut)}</div>
            <span className="text-[12.5px] text-slate-500">Diferença</span>
          </div>
          <div className="mt-3">
            <CashInOut data={(months ?? []).map((m) => ({ mes: monthLabel(m.date), entradas: m.entradas / 100, saidas: m.saidas / 100 }))} />
          </div>
        </CardBody>
        <CardFooter className="border-t-0 pt-0">
          <Button asChild size="sm" variant="outline">
            <Link href="/relatorios/fluxo-de-caixa">Ver projeção de caixa</Link>
          </Button>
        </CardFooter>
      </Card>
    ),
    lucro: () => (
      <Card className={CARTAO}>
        <CardHeader title="Lucro ou prejuízo" subtitle="no ano" menu={[{ label: "Abrir DRE", href: "/relatorios/dre" }]} />
        <CardBody className={cn(CORPO, "pt-2")}>
          <div className={`text-[21px] font-semibold tabular-nums ${pl.netProfit < 0 ? "text-rose-700" : "text-slate-800"}`}>{formatBRL(pl.netProfit)}</div>
          <p className="text-[12.5px] text-slate-500">
            01/01 a {formatDate(hoje)} · margem {pl.totalRevenue ? ((pl.netProfit / pl.totalRevenue) * 100).toFixed(1).replace(".", ",") : "0"}%
          </p>
          <div className="mt-3">
            <TwoBars
              data={[
                { nome: "Receitas", valor: (pl.totalRevenue + pl.totalOtherIncome) / 100 },
                { nome: "Custos e despesas", valor: (pl.totalCostOfSales + pl.totalExpenses) / 100 },
              ]}
            />
          </div>
        </CardBody>
        <CardFooter className="border-t-0 pt-0">
          <Button asChild size="sm" variant="outline">
            <Link href="/relatorios/dre">Ir para a DRE</Link>
          </Button>
          <MenuButton
            label="Mais relatórios"
            size="sm"
            items={[
              { label: "Balanço patrimonial", href: "/relatorios/balanco" },
              { label: "Balancete", href: "/relatorios/balancete" },
            ]}
          />
        </CardFooter>
      </Card>
    ),
    "fluxo-30": () =>
      fluxo && (
        <Card className={CARTAO}>
          <CardHeader title="Fluxo de caixa" subtitle="próximos 30 dias" menu={[{ label: "Abrir projeção", href: "/relatorios/fluxo-de-caixa" }]} />
          <CardBody className={cn(CORPO, "pt-2")}>
            <SplitStat a={{ value: formatBRL(fluxo.opening), label: "Saldo hoje" }} b={{ value: formatBRL(fluxo.endBalance), label: "Saldo em 30 dias", danger: fluxo.endBalance < 0 }} />
            <div className="mt-3 space-y-1 border-t pt-3 text-[13px]">
              <div className="flex justify-between">
                <span className="text-slate-600">Entradas previstas</span>
                <span className="tabular-nums">{formatBRL(fluxo.totalIn)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Saídas previstas</span>
                <span className="tabular-nums">{formatBRL(-fluxo.totalOut)}</span>
              </div>
            </div>
            <div className="mt-3">
              <BalanceArea data={fluxo.series.map((p) => ({ dia: formatShort(p.date), saldo: p.balance / 100 }))} />
            </div>
          </CardBody>
          <CardFooter className="border-t-0 pt-0">
            <Button asChild size="sm" variant="outline">
              <Link href="/relatorios/fluxo-de-caixa">Ver projeção de caixa</Link>
            </Button>
          </CardFooter>
        </Card>
      ),
    indicadores: () =>
      indicadores && (
        <Card className={CARTAO}>
          <CardHeader title="Indicadores" subtitle="no ano" menu={[{ label: "Abrir indicadores", href: "/relatorios/indicadores" }]} />
          <CardBody className={cn(CORPO, "pt-2")}>
            <dl className="divide-y text-[13px]">
              {INDICATORS.filter((i) => i.kind !== "list" && indicadores.metricas.includes(i.key)).map((i) => {
                const v = indicadores.valores[i.key as Exclude<IndicatorKey, "maioresDespesas">];
                return (
                  <div key={i.key} className="flex justify-between gap-3 py-1.5" title={i.formula}>
                    <dt className="text-slate-600">{i.label}</dt>
                    <dd className={`tabular-nums ${v !== null && v < 0 ? "text-rose-700" : "text-slate-800"}`}>{formatarIndicador(i.kind, v)}</dd>
                  </div>
                );
              })}
            </dl>
          </CardBody>
          <CardFooter className="border-t-0 pt-0">
            <Button asChild size="sm" variant="outline">
              <Link href="/relatorios/indicadores">Escolher indicadores</Link>
            </Button>
          </CardFooter>
        </Card>
      ),
    orcamento: () => {
      const resumo = orcamento?.linhas ?? [];
      return (
        <Card className={CARTAO}>
          <CardHeader title="Orçamento × realizado" subtitle={orcamento ? `${orcamento.ano}` : undefined} menu={[{ label: "Variação do orçamento", href: "/relatorios/orcamento-variacao" }]} />
          <CardBody className={cn(CORPO, "pt-2")}>
            {!orcamento || resumo.length === 0 ? (
              <EmptyState title={orcamento ? "Orçamento sem valores" : "Nenhum orçamento cadastrado"} />
            ) : (
              <>
                <p className="mb-2 text-[12px] text-slate-500">
                  {orcamento.nome} · {orcamento.rotulo}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="border-b text-[11.5px] text-slate-500">
                        <th className="pb-1.5 text-left font-medium">Grupo</th>
                        <th className="pb-1.5 text-right font-medium">Orçado</th>
                        <th className="pb-1.5 text-right font-medium">Realizado</th>
                        <th className="pb-1.5 text-right font-medium">Diferença</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {resumo.map((r) => (
                        <tr key={r.secao}>
                          <td className="py-2 text-slate-700">{r.secao}</td>
                          <td className="num py-2">{formatBRL(r.orcado)}</td>
                          <td className="num py-2">{formatBRL(r.realizado)}</td>
                          <td className="num py-2">{formatBRL(r.realizado - r.orcado)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </CardBody>
          <CardFooter className="border-t-0 pt-0">
            <Button asChild size="sm" variant="outline">
              <Link href="/relatorios/orcamentos">Ver orçamentos</Link>
            </Button>
          </CardFooter>
        </Card>
      );
    },
    faturaveis: () =>
      faturaveis && (
        <Card className={CARTAO}>
          <CardHeader title="Despesas faturáveis" subtitle="em aberto" menu={[{ label: "Ver despesas faturáveis", href: "/vendas/despesas-faturaveis" }]} />
          <CardBody className={cn(CORPO, "pt-2")}>
            <div className="text-[21px] font-semibold tabular-nums text-slate-800">{formatBRL(faturaveis.total)}</div>
            <p className="text-[12.5px] text-slate-500">{faturaveis.quantidade} a repassar aos clientes</p>
            {faturaveis.grupos.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-[13px]">
                  <tbody className="divide-y">
                    {[...faturaveis.grupos]
                      .sort((a, b) => b.total - a.total)
                      .slice(0, 5)
                      .map((g) => (
                        <tr key={g.contactId}>
                          <td className="py-2 text-slate-700">{g.nome}</td>
                          <td className="num py-2">{formatBRL(g.total)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
          <CardFooter className="border-t-0 pt-0">
            <Button asChild size="sm" variant="outline">
              <Link href="/vendas/despesas-faturaveis">Ver despesas faturáveis</Link>
            </Button>
          </CardFooter>
        </Card>
      ),
  };
  const bancoDoCartao = new Map((banks ?? []).map((b) => [`${PREFIXO_BANCO}${b.id}`, b]));
  const cartao = (id: string) => {
    const b = bancoDoCartao.get(id);
    if (b) return b.hasStatement ? bankCard(b) : semExtratoCard(b);
    return cartoes[id]?.() ?? null;
  };

  return (
    <>
      <div className="border-b bg-white">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-3 px-3 py-3 sm:px-6">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-100 text-[11px] font-bold text-brand-800">{companyInitials(company?.legalName ?? "")}</span>
          <h1 className="min-w-0 text-xl font-semibold text-slate-900">{company?.legalName}</h1>
          <span className="ml-auto text-[12.5px] text-slate-500">Hoje, {formatDate(hoje)}</span>
        </div>
      </div>
      <Page>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-800">Visão geral da empresa</h2>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/painel/personalizar">
                <LayoutGrid /> Editar painel
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/relatorios">
                <Pencil /> Ver relatórios
              </Link>
            </Button>
          </div>
        </div>
        {visiveis.length === 0 ? (
          <EmptyState title="Todos os cartões estão escondidos" description="Use Editar painel para mostrar os cartões que quiser." />
        ) : (
          <div className="grid items-stretch gap-4 md:grid-cols-2 xl:grid-cols-4">
            {visiveis.map((id) => (
              <div key={id} className={CELULA}>
                {cartao(id)}
              </div>
            ))}
          </div>
        )}
      </Page>
    </>
  );
}
