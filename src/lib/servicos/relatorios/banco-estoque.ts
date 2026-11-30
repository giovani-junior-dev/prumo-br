// Relatórios de banco e estoque (spec 11, fase 4).
import { prisma } from "@/lib/db";
import { formatDate, today } from "@/lib/contabil/datas";
import { trialBalancePeriod } from "@/lib/contabil/relatorios-extra";
import { bankReconciliation, findDuplicateLines, staleLines } from "@/lib/contabil/relatorios-banco";
import { inventoryList, salesByItem } from "@/lib/contabil/relatorios-estoque";
import { lerParams } from "./parametros";
import type { Report, ReportRow } from "@/lib/servicos/relatorios";
import { ledgerRows } from "../razao";
import type { ReportDef } from "./registro";

const periodLabel = (from: Date, to: Date) => `${formatDate(from)} a ${formatDate(to)}`;

async function pickBank(id: string | undefined) {
  const bank = (id ? await prisma.bankAccount.findUnique({ where: { id }, include: { account: true } }) : null) ?? (await prisma.bankAccount.findFirst({ include: { account: true }, orderBy: { account: { code: "asc" } } }));
  if (!bank) throw new Error("Cadastre uma conta bancária para ver este relatório.");
  return bank;
}

// ---------- Banco [R18, C10] ----------

export async function reportConciliacao(p: Record<string, string>): Promise<Report> {
  const { asOf } = await lerParams(p);
  const bank = await pickBank(p.banco);
  const statement = await prisma.statementLine.findMany({ where: { bankAccountId: bank.id, date: { lte: asOf } }, orderBy: { date: "asc" } });
  const statementBalance = bank.openingBalance + statement.reduce((s, l) => s + l.amount, 0);
  const sys = await prisma.journalLine.findMany({
    where: { accountId: bank.accountId, journal: { status: "POSTED", date: { lte: asOf } } },
    // spec 07: pagamento de lote conciliado pelo lote inteiro também conta como conciliado
    include: { journal: { include: { statementLines: { select: { id: true } }, payment: { select: { batch: { select: { statementLineId: true } } } } } } },
    orderBy: { journal: { date: "asc" } },
  });
  const systemBalance = sys.reduce((s, l) => s + l.debit - l.credit, 0);
  // O saldo de abertura do extrato cobre o que o sistema lançou antes da primeira linha importada.
  const start = statement[0]?.date ?? asOf;
  const r = bankReconciliation({
    statementBalance,
    unreconciledStatement: statement.filter((l) => l.status === "UNRECONCILED").map((l) => ({ date: l.date, description: l.payee || l.description, amount: l.amount })),
    unmatchedSystem: sys.filter((l) => l.journal.date >= start && !l.journal.statementLines.length && !l.journal.payment?.batch?.statementLineId).map((l) => ({ date: l.journal.date, description: l.journal.narration, amount: l.debit - l.credit })),
    systemBalance,
  });
  const rows: ReportRow[] = [
    { cells: ["Saldo do extrato", formatDate(asOf), r.statementBalance], kind: "total" },
    { cells: ["Menos: linhas do extrato ainda não conciliadas", "", null], kind: "section" },
    ...r.unreconciledStatement.map((x) => ({ cells: [x.description, formatDate(x.date), -x.amount], kind: "line" as const })),
    { cells: ["Subtotal não conciliado", "", -r.unreconciledTotal], kind: "total" },
    { cells: ["Mais: lançamentos no sistema sem linha no extrato", "", null], kind: "section" },
    ...r.unmatchedSystem.map((x) => ({ cells: [x.description, formatDate(x.date), x.amount], kind: "line" as const })),
    { cells: ["Subtotal sem extrato", "", r.unmatchedTotal], kind: "total" },
    { cells: ["Saldo no sistema explicado", "", r.explainedSystemBalance], kind: "total" },
    { cells: ["Saldo no sistema (razão)", formatDate(asOf), r.systemBalance], kind: "grand" },
    { cells: [r.difference ? "Diferença sem explicação" : "Diferença", "", r.difference], kind: "grand" },
  ];
  return {
    slug: "conciliacao-bancaria",
    title: "Relatório de conciliação bancária",
    subtitle: `${bank.account.name} · em ${formatDate(asOf)}`,
    columns: ["Item", "Data", "Valor"],
    rows,
    note: r.difference
      ? `Há diferença sem explicação: confira o saldo de abertura do extrato contra o saldo no sistema antes de ${formatDate(start)} e linhas excluídas.`
      : "Extrato e sistema conferem depois das pendências.",
  };
}

export async function reportResumoBancario(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const banks = await prisma.account.findMany({ where: { type: "BANK" }, select: { id: true } });
  const tb = trialBalancePeriod(await ledgerRows({ to: rp.to, accountIds: banks.map((b) => b.id) }), rp.from, rp.to);
  return {
    slug: "resumo-bancario",
    title: "Resumo bancário",
    subtitle: periodLabel(rp.from, rp.to),
    columns: ["Conta bancária", "Saldo inicial", "Entradas", "Saídas", "Saldo final"],
    rows: [
      ...tb.rows.map((r) => ({ cells: [r.name, r.opening, r.debit, r.credit, r.closing], kind: "line" as const, href: `/relatorios/razao?conta=${r.accountId}` })),
      { cells: ["Total", tb.totals.opening, tb.totals.debit, tb.totals.credit, tb.totals.closing], kind: "grand" },
    ],
  };
}

export async function reportLinhasSemCategoria(p: Record<string, string>): Promise<Report> {
  const asOf = today();
  const days = Math.max(0, Number.parseInt(p.dias ?? "", 10) || 7);
  const where = p.banco ? { bankAccountId: p.banco } : {};
  const lines = await prisma.statementLine.findMany({ where: { ...where, status: "UNRECONCILED" }, include: { bankAccount: { include: { account: true } } } });
  const stale = staleLines(lines, asOf, days);
  return {
    slug: "linhas-sem-categoria",
    title: "Linhas do extrato sem categoria",
    subtitle: `Não conciliadas há mais de ${days} dias, em ${formatDate(asOf)}`,
    columns: ["Favorecido", "Conta bancária", "Data", "Dias", "Valor"],
    rows: [
      ...stale.map((l) => ({ cells: [l.payee || l.description, l.bankAccount.account.name, formatDate(l.date), String(l.days), l.amount], kind: "line" as const, href: `/contabilidade/bancos/${l.bankAccountId}/conciliar` })),
      { cells: [`Total (${stale.length} linhas)`, "", "", "", stale.reduce((s, l) => s + l.amount, 0)], kind: "grand" },
    ],
  };
}

export async function reportLinhasDuplicadas(p: Record<string, string>): Promise<Report> {
  const where = p.banco ? { bankAccountId: p.banco } : {};
  const lines = await prisma.statementLine.findMany({ where, include: { bankAccount: { include: { account: true } } }, orderBy: { date: "desc" } });
  const groups = findDuplicateLines(lines);
  const rows: ReportRow[] = [];
  groups.forEach((g, i) => {
    rows.push({ cells: [`Grupo ${i + 1} · ${g[0].bankAccount.account.name}`, formatDate(g[0].date), "", null], kind: "section" });
    for (const l of g) rows.push({ cells: [l.payee || l.description, formatDate(l.date), l.status === "RECONCILED" ? "Conciliada" : "Não conciliada", l.amount], kind: "line", href: `/contabilidade/bancos/${l.bankAccountId}/transacoes` });
  });
  rows.push({ cells: [`${groups.length} grupos de possíveis duplicadas`, "", "", null], kind: "grand" });
  return {
    slug: "linhas-duplicadas",
    title: "Linhas do extrato duplicadas",
    subtitle: "Mesma conta, data e valor, com favorecido parecido",
    columns: ["Favorecido", "Data", "Situação", "Valor"],
    rows,
  };
}

// ---------- Estoque [R19] ----------

const netAmount = (l: { lineAmount: number; taxAmount: number }, taxMode: string) => (taxMode === "INCLUSIVE" ? l.lineAmount - l.taxAmount : l.lineAmount);
const qty = (q: number) => q.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

export async function reportEstoqueItens(): Promise<Report> {
  const items = await prisma.item.findMany({ where: { tracked: true } });
  const purchases = await prisma.documentLine.findMany({
    where: { itemId: { in: items.map((i) => i.id) }, document: { type: "BILL", status: { in: ["AUTHORISED", "PAID"] } } },
    select: { itemId: true, quantity: true, lineAmount: true, taxAmount: true, document: { select: { taxMode: true } } },
  });
  const r = inventoryList(
    items.map((i) => ({ id: i.id, code: i.code, name: i.name, quantity: i.quantityOnHand, costPrice: i.costPrice })),
    purchases.map((p) => ({ itemId: p.itemId!, quantity: p.quantity, amount: netAmount(p, p.document.taxMode) })),
  );
  return {
    slug: "estoque-itens",
    title: "Lista de itens em estoque",
    subtitle: `Posição atual em ${formatDate(today())} · custo médio das contas a pagar aprovadas (sem compras: custo cadastrado)`,
    columns: ["Item", "Quantidade", "Custo médio", "Valor em estoque"],
    rows: [
      ...r.rows.map((x) => ({ cells: [`${x.code} · ${x.name}`, qty(x.quantity), x.avgCost, x.value], kind: "line" as const, href: `/vendas/produtos/${x.id}` })),
      { cells: ["Total", "", null, r.totalValue], kind: "grand" },
    ],
    note: "Custo por lote e histórico de movimentos chegam com a spec 06.",
  };
}

export async function reportVendasPorItem(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const lines = await prisma.documentLine.findMany({
    where: { itemId: { not: null }, document: { type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: { in: ["AUTHORISED", "PAID"] }, issueDate: { gte: rp.from, lte: rp.to } } },
    select: { itemId: true, quantity: true, lineAmount: true, taxAmount: true, item: { select: { code: true, name: true } }, document: { select: { type: true, taxMode: true } } },
  });
  const r = salesByItem(lines.map((l) => ({ itemId: l.itemId!, code: l.item!.code, name: l.item!.name, docType: l.document.type, quantity: l.quantity, amount: netAmount(l, l.document.taxMode) })));
  return {
    slug: "vendas-por-item",
    title: "Vendas por item",
    subtitle: `${periodLabel(rp.from, rp.to)} · faturas menos notas de crédito, sem impostos`,
    columns: ["Item", "Quantidade", "Receita", "Preço médio"],
    rows: [
      ...r.rows.map((x) => ({ cells: [`${x.code} · ${x.name}`, qty(x.quantity), x.revenue, x.avgPrice], kind: "line" as const, href: `/vendas/produtos/${x.itemId}` })),
      { cells: ["Total", "", r.totalRevenue, null], kind: "grand" },
    ],
  };
}

const BANCO = "Banco";

export const BANCO_ESTOQUE: ReportDef[] = [
  { slug: "conciliacao-bancaria", title: "Relatório de conciliação bancária", category: BANCO, description: "Saldo do extrato, linhas não conciliadas, lançamentos sem extrato e saldo no sistema, com a diferença explicada.", filters: ["banco-um", "data"], build: reportConciliacao },
  { slug: "resumo-bancario", title: "Resumo bancário", category: BANCO, description: "Saldo inicial, entradas, saídas e saldo final de cada conta bancária no período.", filters: ["periodo"], build: reportResumoBancario },
  { slug: "linhas-sem-categoria", title: "Linhas do extrato sem categoria", category: BANCO, description: "Linhas importadas e não conciliadas há mais de N dias.", filters: ["banco", "dias"], build: reportLinhasSemCategoria },
  { slug: "linhas-duplicadas", title: "Linhas do extrato duplicadas", category: BANCO, description: "Possíveis duplicadas: mesma conta, data e valor, com favorecido parecido.", filters: ["banco"], build: reportLinhasDuplicadas },
  { slug: "estoque-itens", title: "Lista de itens em estoque", category: "Estoque", description: "Itens controlados com quantidade, custo médio e valor em estoque.", filters: [], build: reportEstoqueItens },
  { slug: "vendas-por-item", title: "Vendas por item", category: "Estoque", description: "Quantidade vendida, receita e preço médio de cada item no período.", filters: ["periodo"], build: reportVendasPorItem },
];
