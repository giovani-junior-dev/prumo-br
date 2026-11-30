// Relatórios de vendas, compras, contatos e despesas (spec 11, fase 3).
import { prisma } from "@/lib/db";
import { formatDate, today } from "@/lib/contabil/datas";
import { formatNum } from "@/lib/contabil/dinheiro";
import { statusLabel } from "@/lib/contabil/status";
import { AGING_BUCKETS } from "@/lib/contabil/vencimentos";
import { agingDetail, contactActivity, EXPENSE_STATUS_LABEL, expenseDetail, revenueExpenseByContact, summarizeDocuments } from "@/lib/contabil/relatorios-documentos";
import { lerParams } from "./parametros";
import type { Report, ReportRow } from "@/lib/servicos/relatorios";
import { docHref } from "@/lib/servicos/documentos";
import { systemAccounts } from "../razao";
import { despesasFaturaveisEmAberto } from "../faturaveis";
import type { ReportDef } from "./registro";

const periodLabel = (from: Date, to: Date) => `${formatDate(from)} a ${formatDate(to)}`;
const DOC_STATUS = ["DRAFT", "SUBMITTED", "AUTHORISED", "PAID", "VOIDED"];

// ---------- Vencimentos detalhados [R07] ----------

export async function reportAgingDetalhado(p: Record<string, string>, side: "AR" | "AP"): Promise<Report> {
  const { asOf } = await lerParams(p);
  const acc = await systemAccounts();
  const accountId = side === "AR" ? acc.receivable : acc.payable;
  const lines = await prisma.journalLine.groupBy({
    by: ["documentId"],
    where: { accountId, journal: { status: "POSTED", date: { lte: asOf } }, documentId: { not: null } },
    _sum: { debit: true, credit: true },
  });
  const docs = await prisma.document.findMany({ where: { id: { in: lines.map((l) => l.documentId!) } }, include: { contact: true } });
  const byId = new Map(docs.map((d) => [d.id, d]));
  const d = agingDetail(
    lines.map((l) => {
      const doc = byId.get(l.documentId!)!;
      const bal = side === "AR" ? (l._sum.debit ?? 0) - (l._sum.credit ?? 0) : (l._sum.credit ?? 0) - (l._sum.debit ?? 0);
      return { documentId: doc.id, number: doc.number, contactId: doc.contactId, contactName: doc.contact.name, issueDate: doc.issueDate, dueDate: doc.type === "CREDIT_NOTE" ? asOf : doc.dueDate, amount: bal };
    }),
    asOf,
  );
  const rows: ReportRow[] = [];
  for (const g of d.groups) {
    rows.push({ cells: [g.contactName, "", "", "", "", null], kind: "section", href: `/contatos/${g.contactId}?aba=financeiro` });
    for (const x of g.docs) {
      const doc = byId.get(x.documentId)!;
      rows.push({
        cells: [x.number, formatDate(x.issueDate), formatDate(x.dueDate), x.daysOverdue ? `${x.daysOverdue} dias` : "a vencer", AGING_BUCKETS[x.bucket], x.amount],
        kind: "line",
        href: docHref(doc),
        meta: { contato: g.contactName },
      });
    }
    rows.push({ cells: [`Total ${g.contactName}`, "", "", "", "", g.total], kind: "total" });
  }
  rows.push({ cells: ["Total geral", "", "", "", "", d.total], kind: "grand" });
  rows.push({ cells: ["", "", "", "", "", null], kind: "blank" });
  rows.push({ cells: ["Por faixa de atraso", "", "", "", "", null], kind: "section" });
  AGING_BUCKETS.forEach((b, i) => rows.push({ cells: [b, "", "", "", "", d.totals[i]], kind: "line" }));
  return {
    slug: side === "AR" ? "contas-a-receber-detalhado" : "contas-a-pagar-detalhado",
    title: side === "AR" ? "Contas a receber por vencimento detalhado" : "Contas a pagar por vencimento detalhado",
    subtitle: `Documento a documento, por ${side === "AR" ? "cliente" : "fornecedor"}, em ${formatDate(asOf)}`,
    columns: ["Documento", "Emissão", "Vencimento", "Atraso", "Faixa", "Saldo"],
    rows,
    groupable: ["contato"],
  };
}

// ---------- Faturas e contas [R16] ----------

async function docFilter(p: Record<string, string>, type: "INVOICE" | "BILL") {
  const rp = await lerParams(p);
  const status = DOC_STATUS.includes(p.status ?? "") ? [p.status] : ["AUTHORISED", "PAID"];
  const lines = rp.tracking1Id || rp.tracking2Id ? { lines: { some: { tracking1Id: rp.tracking1Id, tracking2Id: rp.tracking2Id } } } : {};
  return { rp, where: { type, issueDate: { gte: rp.from, lte: rp.to }, status: { in: status }, ...lines } };
}

const docWord = (type: "INVOICE" | "BILL") => (type === "INVOICE" ? "Faturas" : "Contas a pagar");

export async function reportDocsDetalhado(p: Record<string, string>, type: "INVOICE" | "BILL"): Promise<Report> {
  const { rp, where } = await docFilter(p, type);
  const docs = await prisma.document.findMany({ where, include: { contact: true, lines: { orderBy: { position: "asc" } } }, orderBy: [{ issueDate: "asc" }, { number: "asc" }] });
  const rows: ReportRow[] = [];
  for (const d of docs) {
    rows.push({ cells: [`${d.number} · ${d.contact.name}`, formatDate(d.issueDate), statusLabel(type, d.status).label, null, null], kind: "section", href: docHref(d) });
    for (const l of d.lines) rows.push({ cells: [l.description, "", `${formatNum(Math.round(l.quantity * 100))} × ${formatNum(l.unitPrice)}`, l.taxAmount || null, l.lineAmount], kind: "line", meta: { contato: d.contact.name } });
    rows.push({ cells: [`Total ${d.number}`, "", d.amountDue ? `em aberto ${formatNum(d.amountDue)}` : "", d.taxTotal, d.total], kind: "total" });
  }
  rows.push({ cells: [`Total (${docs.length} documentos)`, "", "", docs.reduce((s, d) => s + d.taxTotal, 0), docs.reduce((s, d) => s + d.total, 0)], kind: "grand" });
  return {
    slug: type === "INVOICE" ? "faturas-detalhado" : "contas-detalhado",
    title: `${docWord(type)} detalhado`,
    subtitle: `Emitidos de ${periodLabel(rp.from, rp.to)}${rp.tracking1Id || rp.tracking2Id ? " · com linhas da opção de rastreio escolhida" : ""}`,
    columns: ["Documento / linha", "Emissão", "Quantidade × preço", "Impostos", "Valor"],
    rows,
    groupable: ["contato"],
  };
}

export async function reportDocsResumido(p: Record<string, string>, type: "INVOICE" | "BILL"): Promise<Report> {
  const { rp, where } = await docFilter(p, type);
  const docs = await prisma.document.findMany({ where, include: { contact: true } });
  const r = summarizeDocuments(docs.map((d) => ({ contactName: d.contact.name, status: d.status, total: d.total, amountPaid: d.amountPaid, amountDue: d.amountDue })));
  return {
    slug: type === "INVOICE" ? "faturas-resumido" : "contas-resumido",
    title: `${docWord(type)} resumido`,
    subtitle: `Por contato e situação · emitidos de ${periodLabel(rp.from, rp.to)}`,
    columns: ["Contato", "Situação", "Quantidade", "Total", "Pago", "Em aberto"],
    rows: [
      ...r.groups.map((g) => ({ cells: [g.contactName, statusLabel(type, g.status).label, String(g.count), g.total, g.paid, g.due], kind: "line" as const, meta: { contato: g.contactName } })),
      { cells: ["Total", "", String(r.totals.count), r.totals.total, r.totals.paid, r.totals.due], kind: "grand" },
    ],
    groupable: ["contato"],
  };
}

// ---------- Por contato [R15] ----------

export async function reportTransacoesContato(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const acc = await systemAccounts();
  const lines = await prisma.journalLine.findMany({
    where: { contactId: { not: null }, accountId: { in: [acc.receivable, acc.payable] }, journal: { status: "POSTED", date: { gte: rp.from, lte: rp.to } } },
    include: { contact: true, account: true, journal: true },
    orderBy: [{ journal: { date: "asc" } }],
  });
  const groups = new Map<string, typeof lines>();
  for (const l of lines) groups.set(l.contactId!, [...(groups.get(l.contactId!) ?? []), l]);
  const sorted = [...groups.values()].sort((a, b) => a[0].contact!.name.localeCompare(b[0].contact!.name, "pt-BR"));
  const rows: ReportRow[] = [];
  for (const g of sorted) {
    const c = g[0].contact!;
    rows.push({ cells: [c.name, "", "", null, null], kind: "section", href: `/contatos/${c.id}?aba=financeiro` });
    for (const l of g) rows.push({ cells: [l.journal.narration, formatDate(l.journal.date), l.account.name, l.debit || null, l.credit || null], kind: "line", meta: { contato: c.name, conta: l.account.name } });
    rows.push({ cells: [`Total ${c.name}`, "", "", g.reduce((s, l) => s + l.debit, 0), g.reduce((s, l) => s + l.credit, 0)], kind: "total" });
  }
  return {
    slug: "transacoes-por-contato",
    title: "Transações por contato",
    subtitle: `${periodLabel(rp.from, rp.to)} · faturas, contas a pagar, pagamentos e créditos nas contas de clientes e fornecedores`,
    columns: ["Transação", "Data", "Conta", "Débito", "Crédito"],
    rows,
    groupable: ["contato", "conta"],
  };
}

export async function reportReceitasDespesasContato(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const lines = await prisma.journalLine.findMany({
    where: { contactId: { not: null }, account: { type: { in: ["REVENUE", "OTHER_INCOME", "EXPENSE", "DIRECT_COST"] } }, journal: { status: "POSTED", date: { gte: rp.from, lte: rp.to } } },
    select: { contactId: true, debit: true, credit: true, contact: { select: { name: true } }, account: { select: { type: true } } },
  });
  const r = revenueExpenseByContact(lines.map((l) => ({ contactId: l.contactId, contactName: l.contact?.name ?? "", type: l.account.type, debit: l.debit, credit: l.credit })));
  const sum = (k: "revenue" | "expense" | "net") => r.rows.reduce((s, x) => s + x[k], 0);
  return {
    slug: "receitas-despesas-por-contato",
    title: "Receitas e despesas por contato",
    subtitle: periodLabel(rp.from, rp.to),
    columns: ["Contato", "Receitas", "Despesas", "Líquido"],
    rows: [
      ...r.rows.map((x) => ({ cells: [x.contactName, x.revenue, x.expense, x.net], kind: "line" as const, href: `/contatos/${x.contactId}?aba=financeiro`, meta: { contato: x.contactName } })),
      { cells: ["Total", sum("revenue"), sum("expense"), sum("net")], kind: "grand" },
    ],
  };
}

export async function reportAtividade(p: Record<string, string>, type: "INVOICE" | "BILL"): Promise<Report> {
  const rp = await lerParams(p);
  const docs = await prisma.document.findMany({
    where: { type, status: { in: ["AUTHORISED", "PAID"] }, OR: [{ issueDate: { gte: rp.from, lte: rp.to } }, { payments: { some: { date: { gte: rp.from, lte: rp.to } } } }] },
    include: { contact: true, payments: true },
  });
  const r = contactActivity(
    docs.map((d) => ({ contactId: d.contactId, contactName: d.contact.name, issueDate: d.issueDate, total: d.total, payments: d.payments.map((x) => ({ date: x.date, amount: x.amount })) })),
    rp.from,
    rp.to,
  );
  const days = (v: number | null) => (v === null ? "—" : `${v} dias`);
  const word = type === "INVOICE" ? "faturas" : "contas a pagar";
  return {
    slug: type === "INVOICE" ? "atividade-faturas" : "atividade-contas",
    title: type === "INVOICE" ? "Atividade de faturas por cliente" : "Atividade de contas a pagar por fornecedor",
    subtitle: `${periodLabel(rp.from, rp.to)} · ${word} emitidas, pagas e prazo médio de pagamento`,
    columns: ["Contato", "Emitidas", "Valor emitido", "Pagas", "Valor pago", "Prazo médio"],
    rows: [
      ...r.rows.map((x) => ({ cells: [x.contactName, String(x.issuedCount), x.issuedTotal, String(x.paidCount), x.paidTotal, days(x.avgDays)], kind: "line" as const, href: `/contatos/${x.contactId}?aba=financeiro` })),
      {
        cells: ["Total", String(r.rows.reduce((s, x) => s + x.issuedCount, 0)), r.rows.reduce((s, x) => s + x.issuedTotal, 0), String(r.rows.reduce((s, x) => s + x.paidCount, 0)), r.rows.reduce((s, x) => s + x.paidTotal, 0), days(r.avgDays)],
        kind: "grand",
      },
    ],
    note: "Prazo médio: dias da emissão até cada pagamento, ponderado pelo valor pago no período.",
  };
}

// ---------- Despesas [R23] ----------

export async function reportDespesasDetalhe(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const groupBy = p.agrupar === "pessoa" || p.agrupar === "conta" ? p.agrupar : "status";
  const status = EXPENSE_STATUS_LABEL[p.status ?? ""] ? p.status : undefined;
  const claims = await prisma.expenseClaim.findMany({ where: { date: { gte: rp.from, lte: rp.to }, status }, include: { user: true }, orderBy: { date: "asc" } });
  const accounts = new Map((await prisma.account.findMany({ where: { id: { in: claims.map((c) => c.accountId).filter((x): x is string => !!x) } } })).map((a) => [a.id, a.name]));
  const groups = expenseDetail(
    claims.map((c) => ({ number: c.number, date: c.date, payee: c.payee, userName: c.user.name, accountName: c.accountId ? (accounts.get(c.accountId) ?? "") : "", status: c.status, amount: c.amount })),
    groupBy,
  );
  const rows: ReportRow[] = [];
  for (const g of groups) {
    rows.push({ cells: [g.label, "", "", "", "", null], kind: "section" });
    for (const i of g.items) rows.push({ cells: [`${i.number} · ${i.payee}`, formatDate(i.date), i.userName, i.accountName, EXPENSE_STATUS_LABEL[i.status] ?? i.status, i.amount], kind: "line" });
    rows.push({ cells: [`Total ${g.label}`, "", "", "", "", g.total], kind: "total" });
  }
  rows.push({ cells: ["Total geral", "", "", "", "", groups.reduce((s, g) => s + g.total, 0)], kind: "grand" });
  return {
    slug: "despesas-detalhe",
    title: "Detalhe de despesas",
    subtitle: `${periodLabel(rp.from, rp.to)} · despesas de funcionários por ${groupBy === "status" ? "situação" : groupBy}`,
    columns: ["Despesa", "Data", "Pessoa", "Conta", "Situação", "Valor"],
    rows,
  };
}

const ORIGEM_FATURAVEL = { LINHA: "Conta a pagar", DESPESA: "Despesa" } as const;

/**
 * Despesas faturáveis em aberto [R23] (spec 07): linhas de conta a pagar e despesas de funcionário
 * marcadas como faturáveis e ainda não cobradas, por cliente, lançadas até a data. Valor em reais
 * pela cotação gravada na conta (`despesasFaturaveisEmAberto` já converte).
 */
export async function reportDespesasFaturaveis(p: Record<string, string>): Promise<Report> {
  const { asOf } = await lerParams(p);
  const contactId = p.contato || undefined;
  const r = await despesasFaturaveisEmAberto({ contactId, ate: asOf });
  const rows: ReportRow[] = [];
  for (const g of r.grupos) {
    rows.push({ cells: [g.nome, "", "", "", "", null], kind: "section", href: `/contatos/${g.contactId}` });
    for (const i of g.itens) rows.push({ cells: [i.descricao, formatDate(i.data), `${ORIGEM_FATURAVEL[i.origem]} ${i.numero}`, i.favorecido, i.projeto ?? "", i.valor], kind: "line", href: i.href });
    rows.push({ cells: [`Total ${g.nome}`, "", "", "", "", g.total], kind: "total" });
  }
  rows.push({ cells: ["Total geral", "", "", "", "", r.total], kind: "grand" });
  return {
    slug: "despesas-faturaveis",
    title: "Despesas faturáveis em aberto",
    subtitle: `Lançadas até ${formatDate(asOf)} · ${r.quantidade} ${r.quantidade === 1 ? "item" : "itens"} a repassar`,
    columns: ["Despesa", "Data", "Origem", "Fornecedor ou favorecido", "Projeto", "Valor"],
    rows,
    note: "Em aberto: ainda não adicionadas a uma fatura nem cobradas pelo projeto. Conta em moeda estrangeira entra em reais pela cotação da conta.",
  };
}

const VENDAS = "Vendas e recebimentos";
const COMPRAS = "Compras e pagamentos";

export const VENDAS_COMPRAS: ReportDef[] = [
  { slug: "contas-a-receber-detalhado", title: "Contas a receber por vencimento detalhado", category: VENDAS, description: "Documento a documento, por cliente, com vencimento, atraso e faixa na data escolhida.", filters: ["data"], build: (p) => reportAgingDetalhado(p, "AR") },
  { slug: "contas-a-pagar-detalhado", title: "Contas a pagar por vencimento detalhado", category: COMPRAS, description: "Documento a documento, por fornecedor, com vencimento, atraso e faixa na data escolhida.", filters: ["data"], build: (p) => reportAgingDetalhado(p, "AP") },
  { slug: "faturas-detalhado", title: "Faturas detalhado", category: VENDAS, description: "Faturas do período com as linhas, impostos e saldo em aberto.", filters: ["periodo", "status-doc", "rastreio"], build: (p) => reportDocsDetalhado(p, "INVOICE") },
  { slug: "faturas-resumido", title: "Faturas resumido", category: VENDAS, description: "Faturas do período por cliente e situação: quantidade, total, pago e em aberto.", filters: ["periodo", "status-doc", "rastreio"], build: (p) => reportDocsResumido(p, "INVOICE") },
  { slug: "contas-detalhado", title: "Contas a pagar detalhado", category: COMPRAS, description: "Contas a pagar do período com as linhas, impostos e saldo em aberto.", filters: ["periodo", "status-doc", "rastreio"], build: (p) => reportDocsDetalhado(p, "BILL") },
  { slug: "contas-resumido", title: "Contas a pagar resumido", category: COMPRAS, description: "Contas a pagar do período por fornecedor e situação: quantidade, total, pago e em aberto.", filters: ["periodo", "status-doc", "rastreio"], build: (p) => reportDocsResumido(p, "BILL") },
  { slug: "transacoes-por-contato", title: "Transações por contato", category: "Contatos", description: "Faturas, contas, pagamentos e créditos de cada contato no período.", filters: ["periodo"], build: reportTransacoesContato },
  { slug: "receitas-despesas-por-contato", title: "Receitas e despesas por contato", category: "Contatos", description: "Receita e despesa lançadas no razão para cada contato no período.", filters: ["periodo"], build: reportReceitasDespesasContato },
  { slug: "atividade-faturas", title: "Atividade de faturas", category: "Contatos", description: "Por cliente: faturas emitidas, pagas e prazo médio de recebimento.", filters: ["periodo"], build: (p) => reportAtividade(p, "INVOICE") },
  { slug: "atividade-contas", title: "Atividade de contas a pagar", category: "Contatos", description: "Por fornecedor: contas emitidas, pagas e prazo médio de pagamento.", filters: ["periodo"], build: (p) => reportAtividade(p, "BILL") },
  { slug: "despesas-faturaveis", title: "Despesas faturáveis em aberto", category: "Despesas", description: "Contas a pagar e despesas de funcionários a repassar ao cliente, ainda não faturadas, por cliente.", filters: ["data", "cliente"], build: reportDespesasFaturaveis },
  { slug: "despesas-detalhe", title: "Detalhe de despesas", category: "Despesas", description: "Despesas de funcionários por situação, pessoa ou conta, com subtotais.", filters: ["periodo", "status-despesa", "agrupar-despesa"], build: reportDespesasDetalhe },
];
