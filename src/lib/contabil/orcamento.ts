// Orçamento (spec 11, fase 6): realizado por mês, preenchimento, CSV e variação orçado × realizado.
import { toCsv } from "@/lib/exportar";
import { parseBRL } from "./dinheiro";
import type { LedgerRow } from "./relatorios";
import { MONTHS } from "./orcamento-grade";

export { MONTHS, repeatAcross } from "./orcamento-grade";

export type MonthGrid = Map<string, number[]>;

const PL_TYPES: Record<string, 1 | -1> = { REVENUE: -1, OTHER_INCOME: -1, DIRECT_COST: 1, EXPENSE: 1 };
const zeros = () => Array<number>(12).fill(0);

/** Realizado do ano por conta de resultado e mês, no lado natural (receita a crédito, despesa a débito). */
export function actualByAccountMonth(rows: LedgerRow[], year: number): MonthGrid {
  const grid: MonthGrid = new Map();
  for (const r of rows) {
    const sign = PL_TYPES[r.type];
    if (!sign || r.date.getUTCFullYear() !== year) continue;
    const row = grid.get(r.accountId) ?? zeros();
    row[r.date.getUTCMonth()] += sign * (r.debit - r.credit);
    grid.set(r.accountId, row);
  }
  return grid;
}

/** Orçamento a partir do realizado, com ajuste percentual (ex.: 10 = +10%). */
export function fillFromActual(actual: MonthGrid, pct: number): MonthGrid {
  const out: MonthGrid = new Map();
  for (const [id, row] of actual) out.set(id, row.map((v) => Math.round(v * (1 + pct / 100)) || 0));
  return out;
}

export function budgetToCsv(grid: MonthGrid, accounts: { id: string; code: string; name: string }[]): string {
  const rows = accounts.filter((a) => grid.has(a.id)).map((a) => [a.code, a.name, ...grid.get(a.id)!]);
  return toCsv(["Conta", "Nome", ...MONTHS], rows);
}

/** Lê o CSV exportado (ou montado no Excel): código da conta, nome e os 12 meses. */
export function parseBudgetCsv(text: string, accounts: { id: string; code: string; name: string }[]): { lines: MonthGrid; errors: string[] } {
  const byCode = new Map(accounts.map((a) => [a.code, a.id]));
  const lines: MonthGrid = new Map();
  const errors: string[] = [];
  text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .forEach((raw, i) => {
      if (i === 0 || !raw.trim()) return;
      const cells = raw.split(";").map((c) => c.replace(/^"|"$/g, "").trim());
      const id = byCode.get(cells[0]);
      if (!id) {
        errors.push(`Linha ${i + 1}: conta ${cells[0]} não encontrada.`);
        return;
      }
      lines.set(id, MONTHS.map((_, m) => parseBRL(cells[m + 2] ?? "") ?? 0));
    });
  return { lines, errors };
}

export interface VarianceCell {
  budget: number;
  actual: number;
  diff: number;
  pct: number | null;
}

const cell = (budget: number, actual: number): VarianceCell => ({ budget, actual, diff: actual - budget, pct: budget ? ((actual - budget) / Math.abs(budget)) * 100 : null });

/** Orçado × realizado no mês (1 a 12) e acumulado até ele, por conta. */
export function budgetVariance(budget: MonthGrid, actual: MonthGrid, month: number) {
  const ids = new Set([...budget.keys(), ...actual.keys()]);
  return [...ids].map((accountId) => {
    const b = budget.get(accountId) ?? zeros();
    const a = actual.get(accountId) ?? zeros();
    const sum = (xs: number[]) => xs.slice(0, month).reduce((s, v) => s + v, 0);
    return { accountId, month: cell(b[month - 1], a[month - 1]), ytd: cell(sum(b), sum(a)) };
  });
}
