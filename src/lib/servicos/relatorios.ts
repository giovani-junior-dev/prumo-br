// Relatórios montados a partir do razão (lançamentos efetivados).
import { prisma } from "@/lib/db";
import { lerParams } from "./relatorios/parametros";
import { parseContas } from "@/lib/contabil/fluxo";
import { addDays, addMonths, endOfMonth, formatDate, monthLong, parseDate, startOfMonth, startOfYear, today } from "@/lib/contabil/datas";
import { expandManualItems, forecastRecurring, itensDosDocumentos, type ProjectionItem } from "@/lib/contabil/fluxo-projecao";
import { balanceSheet, cashflowProjection, profitAndLoss, trialBalance, type AccountAmount } from "@/lib/contabil/relatorios";
import { agingReport, AGING_BUCKETS } from "@/lib/contabil/vencimentos";
import { isDebitNature } from "@/lib/contabil/razao";
import { TYPE_LABEL } from "@/lib/rotulos";
import { ledgerRows, systemAccounts } from "./razao";
import { comparisonPeriods, trackingOf, type Basis } from "@/lib/relatorios/parametros";
import { withComparison } from "@/lib/relatorios/tabela";
import { notaComRegime } from "@/lib/contabil/regime-caixa";
import { findReport11, REPORT_PAGES_11, REPORTS_11, type FilterKind } from "./relatorios/registro";

const basisNote = (b: Basis) => (b === "CASH" ? " · regime caixa" : "");

export { REGRA_CAIXA } from "@/lib/contabil/regime-caixa";
import { buildProjectReport, PROJECT_REPORTS } from "./relatorios-projetos";

export type Cell = string | number | null;
export interface ReportRow {
  cells: Cell[];
  kind?: "section" | "line" | "total" | "grand" | "blank" | "text";
  href?: string;
  /** Campos para agrupar no layout personalizado (contato, conta, mes, rastreio). */
  meta?: Record<string, string>;
}
export interface Report {
  slug: string;
  title: string;
  subtitle: string;
  columns: string[];
  rows: ReportRow[];
  note?: string;
  /** Campos de `meta` pelos quais o relatório permite agrupar. */
  groupable?: string[];
  /** Layout personalizado: rodapé e logo no PDF. */
  footer?: string;
  logo?: boolean;
}

export const REPORTS: { slug: string; title: string; category: string; description: string; filters?: FilterKind[] }[] = [
  { slug: "dre", title: "DRE — Demonstração do resultado", category: "Desempenho financeiro", description: "Receitas, custos, lucro bruto, despesas operacionais e lucro líquido no período, com comparação." },
  { slug: "fluxo-de-caixa", title: "Fluxo de caixa de curto prazo", category: "Desempenho financeiro", description: "Projeção do saldo bancário em 30, 60 ou 90 dias a partir de faturas e contas a pagar em aberto." },
  { slug: "balanco", title: "Balanço patrimonial", category: "Demonstrações contábeis", description: "Ativo, passivo e patrimônio líquido em uma data." },
  { slug: "balancete", title: "Balancete de verificação", category: "Demonstrações contábeis", description: "Saldo de todas as contas; total de débitos igual ao de créditos." },
  { slug: "contas-a-receber", title: "Contas a receber por vencimento", category: "Vendas e recebimentos", description: "Saldos de clientes em faixas de 30, 60 e 90 dias de atraso." },
  { slug: "contas-a-pagar", title: "Contas a pagar por vencimento", category: "Compras e pagamentos", description: "Saldos de fornecedores em faixas de 30, 60 e 90 dias de atraso." },
  { slug: "razao", title: "Razão por conta", category: "Contabilidade", description: "Todos os lançamentos de uma conta, com saldo acumulado." },
  ...REPORTS_11.map(({ slug, title, category, description, filters }) => ({ slug, title, category, description, filters })),
  ...REPORT_PAGES_11,
  ...PROJECT_REPORTS,
];

function sectionRows(title: string, items: AccountAmount[][], totalLabel: string, cols: number): ReportRow[] {
  // items[k] = lista da coluna k; une por conta
  const ids = new Map<string, { code: string; name: string }>();
  items.forEach((list) => list.forEach((a) => ids.set(a.accountId, { code: a.code, name: a.name })));
  const sorted = [...ids.entries()].sort((a, b) => a[1].code.localeCompare(b[1].code));
  const rows: ReportRow[] = [{ cells: [title, ...Array(cols).fill(null)], kind: "section" }];
  for (const [id, a] of sorted) rows.push({ cells: [`${a.code} ${a.name}`, ...items.map((list) => list.find((x) => x.accountId === id)?.amount ?? 0)], kind: "line", href: `/relatorios/razao?conta=${id}` });
  rows.push({ cells: [totalLabel, ...items.map((list) => list.reduce((s, x) => s + x.amount, 0))], kind: "total" });
  return rows;
}

export async function reportDRE(p: { inicio?: string; fim?: string; comparar?: string; periodos?: string; regime?: string; rastreio1?: string; rastreio2?: string }): Promise<Report> {
  const rp = await lerParams(p);
  const periods = comparisonPeriods(rp.from, rp.to, rp.compare, rp.periods);
  const rows = await ledgerRows({ basis: rp.basis, ...trackingOf(rp) });
  const pls = periods.map((x) => profitAndLoss(rows, x.from, x.to));
  const n = pls.length;
  const out: ReportRow[] = [
    ...sectionRows("Receitas operacionais", pls.map((x) => x.revenue), "Total de receitas", n),
    ...sectionRows("Custos das vendas", pls.map((x) => x.costOfSales), "Total de custos", n),
    { cells: ["Lucro bruto", ...pls.map((x) => x.grossProfit)], kind: "grand" },
    { cells: ["", ...Array(n).fill(null)], kind: "blank" },
    ...sectionRows("Despesas operacionais", pls.map((x) => x.expenses), "Total de despesas operacionais", n),
    ...sectionRows("Outras receitas", pls.map((x) => x.otherIncome), "Total de outras receitas", n),
    { cells: ["Lucro (prejuízo) líquido", ...pls.map((x) => x.netProfit)], kind: "grand" },
  ];
  const company = await prisma.company.findFirst();
  return withComparison({
    slug: "dre",
    title: "Demonstração do resultado (DRE)",
    subtitle: `${company?.legalName ?? ""} · ${periods[0].label}${basisNote(rp.basis)}`,
    columns: ["Conta", ...periods.map((x) => x.label)],
    rows: out,
    note: notaComRegime(undefined, rp.basis),
  });
}

export async function reportBalanco(p: { data?: string; comparar?: string; regime?: string; rastreio1?: string; rastreio2?: string }): Promise<Report> {
  const rp = await lerParams(p);
  const basis = rp.basis;
  const hoje = today();
  const asOf = parseDate(p.data) ?? hoje;
  const dates = [asOf];
  if (p.comparar === "ano") dates.push(addMonths(asOf, -12));
  if (p.comparar === "mes") dates.push(endOfMonth(addMonths(asOf, -1)));
  const rows = await ledgerRows({ basis, ...trackingOf(rp) });
  const company = await prisma.company.findFirst();
  const fy = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), (company?.fiscalYearStart ?? 1) - 1, 1, 12));
  const bs = dates.map((d) => balanceSheet(rows, d, fy(d)));
  const n = bs.length;
  const out: ReportRow[] = [
    ...sectionRows("Ativo — Bancos", bs.map((b) => b.bank), "Total de bancos", n),
    ...sectionRows("Ativo circulante", bs.map((b) => b.currentAssets), "Total do ativo circulante", n),
    ...sectionRows("Ativo imobilizado", bs.map((b) => b.fixedAssets), "Total do imobilizado", n),
    { cells: ["Total do ativo", ...bs.map((b) => b.totalAssets)], kind: "grand" },
    { cells: ["", ...Array(n).fill(null)], kind: "blank" },
    ...sectionRows("Passivo circulante", bs.map((b) => b.currentLiabilities), "Total do passivo circulante", n),
    ...sectionRows("Passivo não circulante", bs.map((b) => b.longTermLiabilities), "Total do passivo não circulante", n),
    { cells: ["Total do passivo", ...bs.map((b) => b.totalLiabilities)], kind: "grand" },
    { cells: ["", ...Array(n).fill(null)], kind: "blank" },
    { cells: ["Ativo líquido (ativo − passivo)", ...bs.map((b) => b.netAssets)], kind: "grand" },
    { cells: ["", ...Array(n).fill(null)], kind: "blank" },
    ...sectionRows("Patrimônio líquido", bs.map((b) => b.equity), "Subtotal", n).slice(0, -1),
    { cells: ["Resultado do exercício", ...bs.map((b) => b.currentYearEarnings)], kind: "line", href: "/relatorios/dre" },
    { cells: ["Resultados de exercícios anteriores", ...bs.map((b) => b.retainedEarnings)], kind: "line" },
    { cells: ["Total do patrimônio líquido", ...bs.map((b) => b.totalEquity)], kind: "grand" },
  ];
  const ok = bs.every((b) => b.totalAssets === b.totalLiabilities + b.totalEquity);
  return withComparison({
    slug: "balanco",
    title: "Balanço patrimonial",
    subtitle: `${company?.legalName ?? ""} · em ${formatDate(asOf)}${basisNote(basis)}`,
    columns: ["Conta", ...dates.map((d) => formatDate(d))],
    rows: out,
    note: notaComRegime(ok ? "Ativo = Passivo + Patrimônio líquido." : "Atenção: o balanço não fecha. Verifique lançamentos.", basis),
  });
}

export async function reportBalancete(p: { data?: string; regime?: string; rastreio1?: string; rastreio2?: string }): Promise<Report> {
  const rp = await lerParams(p);
  const { asOf, basis } = rp;
  const tb = trialBalance(await ledgerRows({ to: asOf, basis, ...trackingOf(rp) }), asOf);
  return {
    slug: "balancete",
    title: "Balancete de verificação",
    subtitle: `em ${formatDate(asOf)}${basisNote(basis)}`,
    columns: ["Conta", "Tipo", "Débito", "Crédito"],
    rows: [
      ...tb.rows.map((r) => ({ cells: [`${r.code} ${r.name}`, TYPE_LABEL[r.type], r.debit || null, r.credit || null], kind: "line" as const, href: `/relatorios/razao?conta=${r.accountId}` })),
      { cells: ["Total", "", tb.debit, tb.credit], kind: "grand" },
    ],
    note: notaComRegime(tb.debit === tb.credit ? "Débitos e créditos conferem." : "Débitos e créditos não conferem.", basis),
  };
}

/** Vencidos a partir do razão: saldo por documento na conta de clientes (ou fornecedores). */
export async function reportAging(p: { data?: string }, side: "AR" | "AP"): Promise<Report> {
  const asOf = parseDate(p.data) ?? today();
  const acc = await systemAccounts();
  const accountId = side === "AR" ? acc.receivable : acc.payable;
  const lines = await prisma.journalLine.groupBy({
    by: ["documentId"],
    where: { accountId, journal: { status: "POSTED", date: { lte: asOf } }, documentId: { not: null } },
    _sum: { debit: true, credit: true },
  });
  const docs = await prisma.document.findMany({ where: { id: { in: lines.map((l) => l.documentId!) } }, include: { contact: true } });
  const byId = new Map(docs.map((d) => [d.id, d]));
  const items = lines
    .map((l) => {
      const d = byId.get(l.documentId!)!;
      const bal = side === "AR" ? (l._sum.debit ?? 0) - (l._sum.credit ?? 0) : (l._sum.credit ?? 0) - (l._sum.debit ?? 0);
      return { contactId: d.contactId, contactName: d.contact.name, dueDate: d.type === "CREDIT_NOTE" ? asOf : d.dueDate, amount: bal };
    })
    .filter((i) => i.amount !== 0);
  const r = agingReport(items, asOf);
  return {
    slug: side === "AR" ? "contas-a-receber" : "contas-a-pagar",
    title: side === "AR" ? "Contas a receber por vencimento" : "Contas a pagar por vencimento",
    subtitle: `Saldos em ${formatDate(asOf)}, por dias de atraso após o vencimento`,
    columns: [side === "AR" ? "Cliente" : "Fornecedor", ...AGING_BUCKETS, "Total"],
    rows: [
      ...r.rows.map((x) => ({ cells: [x.contactName, ...x.buckets, x.total], kind: "line" as const, href: `/contatos/${x.contactId}?aba=financeiro` })),
      { cells: ["Total", ...r.totals, r.total], kind: "grand" },
      { cells: ["Percentual", ...r.totals.map((t) => (r.total ? `${((t / r.total) * 100).toFixed(1).replace(".", ",")}%` : "0%")), "100%"], kind: "line" },
    ],
  };
}

export async function reportRazao(p: { conta?: string; inicio?: string; fim?: string }): Promise<Report & { accountId: string }> {
  const hoje = today();
  const account = p.conta ? await prisma.account.findUnique({ where: { id: p.conta } }) : await prisma.account.findFirst({ where: { type: "BANK" }, orderBy: { code: "asc" } });
  if (!account) throw new Error("Conta não encontrada.");
  const from = parseDate(p.inicio) ?? startOfYear(hoje);
  const to = parseDate(p.fim) ?? hoje;
  const before = await prisma.journalLine.aggregate({ where: { accountId: account.id, journal: { status: "POSTED", date: { lt: from } } }, _sum: { debit: true, credit: true } });
  const lines = await prisma.journalLine.findMany({
    where: { accountId: account.id, journal: { status: "POSTED", date: { gte: from, lte: to } } },
    include: { journal: true, contact: true },
    orderBy: [{ journal: { date: "asc" } }, { journal: { createdAt: "asc" } }],
  });
  const sign = isDebitNature(account.type) ? 1 : -1;
  let bal = sign * ((before._sum.debit ?? 0) - (before._sum.credit ?? 0));
  const rows: ReportRow[] = [{ cells: [formatDate(from), "Saldo anterior", "", null, null, bal], kind: "total" }];
  for (const l of lines) {
    bal += sign * (l.debit - l.credit);
    rows.push({ cells: [formatDate(l.journal.date), l.journal.narration, l.contact?.name ?? "", l.debit || null, l.credit || null, bal], kind: "line" });
  }
  rows.push({ cells: [formatDate(to), "Saldo final", "", lines.reduce((s, l) => s + l.debit, 0), lines.reduce((s, l) => s + l.credit, 0), bal], kind: "grand" });
  return {
    slug: "razao",
    accountId: account.id,
    title: `Razão — ${account.code} ${account.name}`,
    subtitle: `${formatDate(from)} a ${formatDate(to)} · ${TYPE_LABEL[account.type]}`,
    columns: ["Data", "Histórico", "Contato", "Débito", "Crédito", "Saldo"],
    rows,
  };
}

/**
 * Projeção de caixa. `contas` são as contas bancárias (ids de Account) que entram no saldo inicial; vazio = todas.
 * Entram documentos em aberto, lançamentos manuais (com recorrência) e, com `previsao`, a previsão por contato recorrente.
 */
export async function cashflowData(dias: number, contas: string[] = [], opts: { previsao?: boolean } = {}) {
  const hoje = today();
  const fim = addDays(hoje, dias);
  const accounts = await prisma.account.findMany({ where: { type: "BANK", archived: false }, orderBy: { code: "asc" }, include: { bankAccount: true } });
  const sums = await prisma.journalLine.groupBy({ by: ["accountId"], where: { accountId: { in: accounts.map((b) => b.id) }, journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
  const chosen = contas.filter((id) => accounts.some((a) => a.id === id));
  const banks = accounts.map((a) => {
    const s = sums.find((x) => x.accountId === a.id)?._sum;
    return { id: a.id, name: a.name, balance: (s?.debit ?? 0) - (s?.credit ?? 0), selected: !chosen.length || chosen.includes(a.id) };
  });
  const opening = banks.filter((b) => b.selected).reduce((t, b) => t + b.balance, 0);
  const docs = await prisma.document.findMany({ where: { status: "AUTHORISED", amountDue: { gt: 0 }, type: { in: ["INVOICE", "BILL"] } }, include: { contact: true } });
  const docItems = itensDosDocumentos(docs.map((d) => ({ ...d, contactName: d.contact.name })));
  // Item manual ligado a uma conta bancária só entra quando essa conta está na seleção.
  const selectedBankIds = new Set(accounts.filter((a) => banks.find((b) => b.id === a.id)?.selected).map((a) => a.bankAccount?.id));
  const manual = (await prisma.cashflowItem.findMany()).filter((m) => !m.bankAccountId || selectedBankIds.has(m.bankAccountId));
  const manualItems = expandManualItems(manual, hoje, fim);
  let forecast: ProjectionItem[] = [];
  if (opts.previsao) {
    const exclusions = await prisma.cashflowExclusion.findMany();
    const payments = await prisma.payment.findMany({
      where: { date: { gte: addMonths(startOfMonth(hoje), -6) }, journal: { status: "POSTED" }, document: { type: { in: ["INVOICE", "BILL"] } } },
      include: { document: { include: { contact: true, lines: { take: 1, orderBy: { position: "asc" } } } } },
    });
    forecast = forecastRecurring(
      payments.map((x) => ({ contactId: x.document.contactId, contactName: x.document.contact.name, accountId: x.document.lines[0]?.accountId ?? "", kind: x.document.type === "INVOICE" ? "IN" : "OUT", date: x.date, amount: x.amount })),
      hoje,
      fim,
      { contacts: exclusions.filter((e) => e.kind === "CONTACT").map((e) => e.refId), accounts: exclusions.filter((e) => e.kind === "ACCOUNT").map((e) => e.refId) },
      docItems.map((d) => ({ contactId: docs.find((x) => x.id === d.id)!.contactId, kind: d.kind, dueDate: d.dueDate })),
    );
  }
  const items = [...docItems, ...manualItems, ...forecast];
  const p = cashflowProjection(opening, items, hoje, dias);
  return { opening, banks, ...p, items: p.items as ProjectionItem[], hoje };
}

export async function reportFluxo(p: { dias?: string; contas?: string; previsao?: string }): Promise<Report> {
  const dias = [30, 60, 90].includes(Number(p.dias)) ? Number(p.dias) : 30;
  const d = await cashflowData(dias, parseContas(p.contas), { previsao: p.previsao === "1" });
  return {
    slug: "fluxo-de-caixa",
    title: "Projeção de fluxo de caixa",
    subtitle: `Próximos ${dias} dias a partir de ${formatDate(d.hoje)} · ${monthLong(d.hoje)}`,
    note: "Conta a pagar com data planejada de pagamento entra nessa data, não no vencimento. Vencidos entram hoje.",
    columns: ["Data", "Documento", "Contato", "Entrada", "Saída"],
    rows: [
      { cells: [formatDate(d.hoje), "Saldo bancário atual", "", d.opening, null], kind: "total" },
      ...d.items
        .sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0))
        .map((i) => ({ cells: [formatDate(i.dueDate), i.planejada ? `${i.label} (data planejada)` : i.label, i.contactName, i.kind === "IN" ? i.amount : null, i.kind === "OUT" ? i.amount : null], kind: "line" as const })),
      { cells: ["", "Totais", "", d.totalIn, d.totalOut], kind: "total" },
      { cells: ["", "Saldo projetado", "", d.endBalance, null], kind: "grand" },
    ],
  };
}

export async function buildReport(slug: string, p: Record<string, string>): Promise<Report | null> {
  switch (slug) {
    case "dre":
      return reportDRE(p);
    case "balanco":
      return reportBalanco(p);
    case "balancete":
      return reportBalancete(p);
    case "contas-a-receber":
      return reportAging(p, "AR");
    case "contas-a-pagar":
      return reportAging(p, "AP");
    case "razao":
      return reportRazao(p);
    case "fluxo-de-caixa":
      return reportFluxo(p);
    case "projeto-detalhes":
    case "projetos-financeiro":
    case "projetos-resumo":
    case "horas-detalhadas":
      return buildProjectReport(slug, p);
    default:
      return (await findReport11(slug)?.build(p)) ?? null;
  }
}
