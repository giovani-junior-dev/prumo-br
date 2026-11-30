// Cálculos puros dos relatórios de banco (spec 11, fase 4).
import { diffDays } from "./datas";
import { nameSimilarity } from "./conciliacao";

export interface PendingItem {
  date: Date;
  description: string;
  /** Com sinal: + entrada, − saída. */
  amount: number;
}

/**
 * Relatório de conciliação: saldo do extrato − linhas do extrato ainda não conciliadas
 * + lançamentos do sistema sem linha de extrato = saldo no sistema. O que sobra é diferença sem explicação.
 */
export function bankReconciliation(input: { statementBalance: number; unreconciledStatement: PendingItem[]; unmatchedSystem: PendingItem[]; systemBalance: number }) {
  const unreconciledTotal = input.unreconciledStatement.reduce((s, x) => s + x.amount, 0);
  const unmatchedTotal = input.unmatchedSystem.reduce((s, x) => s + x.amount, 0);
  const explainedSystemBalance = input.statementBalance - unreconciledTotal + unmatchedTotal;
  return { ...input, unreconciledTotal, unmatchedTotal, explainedSystemBalance, difference: input.systemBalance - explainedSystemBalance };
}

export interface BankLine {
  id: string;
  bankAccountId: string;
  date: Date;
  amount: number;
  payee: string;
  status: string;
}

/** Linhas do extrato não conciliadas há mais de `days` dias. */
export function staleLines<T extends BankLine>(lines: T[], asOf: Date, days: number): (T & { days: number })[] {
  return lines
    .filter((l) => l.status === "UNRECONCILED")
    .map((l) => ({ ...l, days: diffDays(asOf, l.date) }))
    .filter((l) => l.days > days)
    .sort((a, b) => b.days - a.days);
}

const SIMILAR = 0.6;

/** Grupos de possíveis duplicadas: mesma conta, data e valor, com favorecido parecido. */
export function findDuplicateLines<T extends BankLine>(lines: T[]): T[][] {
  const buckets = new Map<string, T[]>();
  for (const l of lines) {
    const key = `${l.bankAccountId}|${l.date.toISOString().slice(0, 10)}|${l.amount}`;
    buckets.set(key, [...(buckets.get(key) ?? []), l]);
  }
  const groups: T[][] = [];
  for (const list of buckets.values()) {
    const used = new Set<string>();
    for (const a of list) {
      if (used.has(a.id)) continue;
      const group = [a, ...list.filter((b) => b.id !== a.id && !used.has(b.id) && nameSimilarity(a.payee, b.payee) >= SIMILAR)];
      if (group.length > 1) {
        group.forEach((g) => used.add(g.id));
        groups.push(group);
      }
    }
  }
  return groups;
}
