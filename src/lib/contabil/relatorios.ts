// Relatórios calculados a partir das linhas do razão.

import { addDays, diffDays } from "./datas";
import { isDebitNature } from "./razao";

export interface LedgerRow {
  accountId: string;
  code: string;
  name: string;
  type: string;
  date: Date;
  debit: number;
  credit: number;
}

export interface AccountAmount {
  accountId: string;
  code: string;
  name: string;
  amount: number;
}

function group(rows: LedgerRow[], types: string[], sign: "debit" | "credit"): AccountAmount[] {
  const map = new Map<string, AccountAmount>();
  for (const r of rows) {
    if (!types.includes(r.type)) continue;
    const cur = map.get(r.accountId) ?? { accountId: r.accountId, code: r.code, name: r.name, amount: 0 };
    cur.amount += sign === "debit" ? r.debit - r.credit : r.credit - r.debit;
    map.set(r.accountId, cur);
  }
  return [...map.values()].filter((a) => a.amount !== 0).sort((a, b) => a.code.localeCompare(b.code));
}

const total = (xs: AccountAmount[]) => xs.reduce((s, x) => s + x.amount, 0);

export interface ProfitAndLoss {
  revenue: AccountAmount[];
  totalRevenue: number;
  costOfSales: AccountAmount[];
  totalCostOfSales: number;
  grossProfit: number;
  expenses: AccountAmount[];
  totalExpenses: number;
  otherIncome: AccountAmount[];
  totalOtherIncome: number;
  netProfit: number;
}

/** DRE: receitas − custos = lucro bruto; − despesas operacionais + outras receitas = lucro líquido. */
export function profitAndLoss(rows: LedgerRow[], from: Date, to: Date): ProfitAndLoss {
  const inRange = rows.filter((r) => r.date >= from && r.date <= to);
  const revenue = group(inRange, ["REVENUE"], "credit");
  const costOfSales = group(inRange, ["DIRECT_COST"], "debit");
  const expenses = group(inRange, ["EXPENSE"], "debit");
  const otherIncome = group(inRange, ["OTHER_INCOME"], "credit");
  const totalRevenue = total(revenue);
  const totalCostOfSales = total(costOfSales);
  const grossProfit = totalRevenue - totalCostOfSales;
  const totalExpenses = total(expenses);
  const totalOtherIncome = total(otherIncome);
  return {
    revenue,
    totalRevenue,
    costOfSales,
    totalCostOfSales,
    grossProfit,
    expenses,
    totalExpenses,
    otherIncome,
    totalOtherIncome,
    netProfit: grossProfit - totalExpenses + totalOtherIncome,
  };
}

export interface BalanceSheet {
  bank: AccountAmount[];
  currentAssets: AccountAmount[];
  fixedAssets: AccountAmount[];
  totalAssets: number;
  currentLiabilities: AccountAmount[];
  longTermLiabilities: AccountAmount[];
  totalLiabilities: number;
  equity: AccountAmount[];
  currentYearEarnings: number;
  retainedEarnings: number;
  totalEquity: number;
  netAssets: number;
}

/**
 * Balanço em uma data: Ativo = Passivo + Patrimônio.
 * O resultado do exercício e os lucros acumulados vêm das contas de resultado.
 */
export function balanceSheet(rows: LedgerRow[], asOf: Date, fiscalYearStart: Date): BalanceSheet {
  const upTo = rows.filter((r) => r.date <= asOf);
  const bank = group(upTo, ["BANK"], "debit");
  const currentAssets = group(upTo, ["CURRENT_ASSET"], "debit");
  const fixedAssets = group(upTo, ["FIXED_ASSET"], "debit");
  const currentLiabilities = group(upTo, ["CURRENT_LIABILITY"], "credit");
  const longTermLiabilities = group(upTo, ["LONG_TERM_LIABILITY"], "credit");
  const equity = group(upTo, ["EQUITY"], "credit");
  const pl = (rs: LedgerRow[]) =>
    rs.reduce((s, r) => {
      if (["REVENUE", "OTHER_INCOME"].includes(r.type)) return s + r.credit - r.debit;
      if (["DIRECT_COST", "EXPENSE"].includes(r.type)) return s - (r.debit - r.credit);
      return s;
    }, 0);
  const currentYearEarnings = pl(upTo.filter((r) => r.date >= fiscalYearStart));
  const retainedEarnings = pl(upTo.filter((r) => r.date < fiscalYearStart));
  const totalAssets = total(bank) + total(currentAssets) + total(fixedAssets);
  const totalLiabilities = total(currentLiabilities) + total(longTermLiabilities);
  const totalEquity = total(equity) + currentYearEarnings + retainedEarnings;
  return {
    bank,
    currentAssets,
    fixedAssets,
    totalAssets,
    currentLiabilities,
    longTermLiabilities,
    totalLiabilities,
    equity,
    currentYearEarnings,
    retainedEarnings,
    totalEquity,
    netAssets: totalAssets - totalLiabilities,
  };
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: string;
  debit: number;
  credit: number;
}

/** Balancete: saldo de cada conta no lado natural; soma de débitos = soma de créditos. */
export function trialBalance(rows: LedgerRow[], asOf: Date): { rows: TrialBalanceRow[]; debit: number; credit: number } {
  const map = new Map<string, TrialBalanceRow>();
  for (const r of rows) {
    if (r.date > asOf) continue;
    const cur = map.get(r.accountId) ?? { accountId: r.accountId, code: r.code, name: r.name, type: r.type, debit: 0, credit: 0 };
    cur.debit += r.debit;
    cur.credit += r.credit;
    map.set(r.accountId, cur);
  }
  const out = [...map.values()]
    .map((a) => {
      const bal = a.debit - a.credit;
      return { ...a, debit: bal > 0 ? bal : 0, credit: bal < 0 ? -bal : 0 };
    })
    .filter((a) => a.debit || a.credit)
    .sort((a, b) => a.code.localeCompare(b.code));
  return { rows: out, debit: out.reduce((s, r) => s + r.debit, 0), credit: out.reduce((s, r) => s + r.credit, 0) };
}

export function accountBalance(rows: { type: string; debit: number; credit: number }[]): number {
  return rows.reduce((s, r) => s + (isDebitNature(r.type) ? r.debit - r.credit : r.credit - r.debit), 0);
}

export interface CashflowItem {
  kind: "IN" | "OUT";
  dueDate: Date | null;
  amount: number;
  label: string;
  contactName: string;
}

/**
 * Projeção de caixa: saldo bancário de hoje + faturas a receber − contas a pagar,
 * dia a dia até o horizonte. Vencidos entram hoje.
 */
export function cashflowProjection(openingBalance: number, items: CashflowItem[], today: Date, days: number) {
  const end = addDays(today, days);
  const inRange = items.filter((i) => !i.dueDate || i.dueDate <= end);
  const totalIn = inRange.filter((i) => i.kind === "IN").reduce((s, i) => s + i.amount, 0);
  const totalOut = inRange.filter((i) => i.kind === "OUT").reduce((s, i) => s + i.amount, 0);
  const series: { date: Date; balance: number; inflow: number; outflow: number }[] = [];
  let bal = openingBalance;
  for (let d = 0; d <= days; d++) {
    const day = addDays(today, d);
    const todays = inRange.filter((i) => {
      const due = i.dueDate ?? today;
      const offset = Math.max(0, diffDays(due, today));
      return offset === d;
    });
    const inflow = todays.filter((i) => i.kind === "IN").reduce((s, i) => s + i.amount, 0);
    const outflow = todays.filter((i) => i.kind === "OUT").reduce((s, i) => s + i.amount, 0);
    bal += inflow - outflow;
    series.push({ date: day, balance: bal, inflow, outflow });
  }
  return { totalIn, totalOut, endBalance: openingBalance + totalIn - totalOut, series, items: inRange };
}
