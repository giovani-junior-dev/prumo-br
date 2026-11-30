// Cálculos puros dos relatórios de vendas, compras, contatos e despesas (spec 11, fase 3).
import { diffDays } from "./datas";
import { agingBucket } from "./vencimentos";

const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR");

// ---------- Vencimentos detalhados [R07] ----------

export interface AgingDoc {
  documentId: string;
  number: string;
  contactId: string;
  contactName: string;
  issueDate: Date;
  dueDate: Date | null;
  amount: number;
}

/** Contas a receber ou a pagar documento a documento, agrupadas por contato, com atraso e faixa na data. */
export function agingDetail(items: AgingDoc[], asOf: Date) {
  const map = new Map<string, { contactId: string; contactName: string; docs: (AgingDoc & { daysOverdue: number; bucket: number })[]; total: number }>();
  const totals = [0, 0, 0, 0, 0];
  for (const it of items) {
    if (!it.amount) continue;
    const g = map.get(it.contactId) ?? { contactId: it.contactId, contactName: it.contactName, docs: [], total: 0 };
    const bucket = agingBucket(it.dueDate, asOf);
    g.docs.push({ ...it, daysOverdue: it.dueDate ? Math.max(0, diffDays(asOf, it.dueDate)) : 0, bucket });
    g.total += it.amount;
    totals[bucket] += it.amount;
    map.set(it.contactId, g);
  }
  const groups = [...map.values()].sort((a, b) => byName(a.contactName, b.contactName));
  for (const g of groups) g.docs.sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0));
  return { groups, totals, total: totals.reduce((s, v) => s + v, 0) };
}

// ---------- Faturas e contas resumido [R16] ----------

export interface DocSummaryInput {
  contactName: string;
  status: string;
  total: number;
  amountPaid: number;
  amountDue: number;
}

/** Resumo por contato e situação: quantidade, total, pago e em aberto. */
export function summarizeDocuments(docs: DocSummaryInput[]) {
  const map = new Map<string, { contactName: string; status: string; count: number; total: number; paid: number; due: number }>();
  for (const d of docs) {
    const key = `${d.contactName}|${d.status}`;
    const g = map.get(key) ?? { contactName: d.contactName, status: d.status, count: 0, total: 0, paid: 0, due: 0 };
    g.count += 1;
    g.total += d.total;
    g.paid += d.amountPaid;
    g.due += d.amountDue;
    map.set(key, g);
  }
  const groups = [...map.values()].sort((a, b) => byName(a.contactName, b.contactName) || a.status.localeCompare(b.status));
  const sum = (k: "count" | "total" | "paid" | "due") => groups.reduce((s, g) => s + g[k], 0);
  return { groups, totals: { count: sum("count"), total: sum("total"), paid: sum("paid"), due: sum("due") } };
}

// ---------- Por contato [R15] ----------

export interface ContactLedgerLine {
  contactId: string | null;
  contactName: string;
  type: string;
  debit: number;
  credit: number;
}

/** Receitas e despesas por contato a partir das linhas do razão que têm contato. */
export function revenueExpenseByContact(lines: ContactLedgerLine[]) {
  const map = new Map<string, { contactId: string; contactName: string; revenue: number; expense: number; net: number }>();
  for (const l of lines) {
    if (!l.contactId) continue;
    const isRevenue = l.type === "REVENUE" || l.type === "OTHER_INCOME";
    const isExpense = l.type === "EXPENSE" || l.type === "DIRECT_COST";
    if (!isRevenue && !isExpense) continue;
    const g = map.get(l.contactId) ?? { contactId: l.contactId, contactName: l.contactName, revenue: 0, expense: 0, net: 0 };
    if (isRevenue) g.revenue += l.credit - l.debit;
    else g.expense += l.debit - l.credit;
    g.net = g.revenue - g.expense;
    map.set(l.contactId, g);
  }
  return { rows: [...map.values()].sort((a, b) => byName(a.contactName, b.contactName)) };
}

export interface ActivityDoc {
  contactId: string;
  contactName: string;
  issueDate: Date;
  total: number;
  payments: { date: Date; amount: number }[];
}

/**
 * Atividade de faturas (ou contas a pagar) por contato no período: emitidas, pagas e prazo médio de pagamento
 * em dias (da emissão ao pagamento, ponderado pelo valor pago).
 */
export function contactActivity(docs: ActivityDoc[], from: Date, to: Date) {
  const inRange = (d: Date) => d >= from && d <= to;
  const map = new Map<string, { contactId: string; contactName: string; issuedCount: number; issuedTotal: number; paidCount: number; paidTotal: number; weighted: number }>();
  for (const d of docs) {
    const pays = d.payments.filter((p) => inRange(p.date));
    const issued = inRange(d.issueDate);
    if (!issued && !pays.length) continue;
    const g = map.get(d.contactId) ?? { contactId: d.contactId, contactName: d.contactName, issuedCount: 0, issuedTotal: 0, paidCount: 0, paidTotal: 0, weighted: 0 };
    if (issued) {
      g.issuedCount += 1;
      g.issuedTotal += d.total;
    }
    if (pays.length) g.paidCount += 1;
    for (const p of pays) {
      g.paidTotal += p.amount;
      g.weighted += p.amount * Math.max(0, diffDays(p.date, d.issueDate));
    }
    map.set(d.contactId, g);
  }
  const avg = (weighted: number, paid: number) => (paid ? Math.round(weighted / paid) : null);
  const groups = [...map.values()].sort((a, b) => byName(a.contactName, b.contactName));
  const paid = groups.reduce((s, g) => s + g.paidTotal, 0);
  return {
    rows: groups.map(({ weighted, ...g }) => ({ ...g, avgDays: avg(weighted, g.paidTotal) })),
    avgDays: avg(
      groups.reduce((s, g) => s + g.weighted, 0),
      paid,
    ),
  };
}

// ---------- Detalhe de despesas [R23] ----------

export const EXPENSE_STATUS_LABEL: Record<string, string> = { DRAFT: "Rascunho", SUBMITTED: "Aguardando aprovação", APPROVED: "Aprovada", PAID: "Paga", DECLINED: "Recusada" };

export interface ExpenseItem {
  number: string;
  date: Date;
  payee: string;
  userName: string;
  accountName: string;
  status: string;
  amount: number;
}

/** Despesas de funcionários agrupadas por situação, pessoa ou conta, com subtotal. */
export function expenseDetail(items: ExpenseItem[], groupBy: "status" | "pessoa" | "conta") {
  const label = (i: ExpenseItem) => (groupBy === "status" ? (EXPENSE_STATUS_LABEL[i.status] ?? i.status) : groupBy === "pessoa" ? i.userName : i.accountName || "Sem conta");
  const map = new Map<string, { label: string; items: ExpenseItem[]; total: number }>();
  for (const i of items) {
    const k = label(i);
    const g = map.get(k) ?? { label: k, items: [], total: 0 };
    g.items.push(i);
    g.total += i.amount;
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => byName(a.label, b.label));
}
