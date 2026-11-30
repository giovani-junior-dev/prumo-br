import { addDays, diffDays, startOfWeek } from "./datas";

export interface AgingItem {
  contactId: string;
  contactName: string;
  dueDate: Date | null;
  amount: number; // saldo devido em centavos
}

export const AGING_BUCKETS = ["Corrente", "1 a 30 dias", "31 a 60 dias", "61 a 90 dias", "Mais de 90 dias"] as const;

/** Índice da faixa pelo atraso em dias (0 = a vencer). */
export function agingBucket(dueDate: Date | null, asOf: Date): number {
  if (!dueDate) return 0;
  const late = diffDays(asOf, dueDate);
  if (late <= 0) return 0;
  if (late <= 30) return 1;
  if (late <= 60) return 2;
  if (late <= 90) return 3;
  return 4;
}

export interface AgingRow {
  contactId: string;
  contactName: string;
  buckets: number[];
  total: number;
}

/** Contas a receber/pagar por vencimento, agrupadas por contato. */
export function agingReport(items: AgingItem[], asOf: Date): { rows: AgingRow[]; totals: number[]; total: number } {
  const map = new Map<string, AgingRow>();
  for (const it of items) {
    if (!it.amount) continue;
    const row = map.get(it.contactId) ?? { contactId: it.contactId, contactName: it.contactName, buckets: [0, 0, 0, 0, 0], total: 0 };
    row.buckets[agingBucket(it.dueDate, asOf)] += it.amount;
    row.total += it.amount;
    map.set(it.contactId, row);
  }
  const rows = [...map.values()].sort((a, b) => a.contactName.localeCompare(b.contactName, "pt-BR"));
  const totals = [0, 1, 2, 3, 4].map((i) => rows.reduce((s, r) => s + r.buckets[i], 0));
  return { rows, totals, total: totals.reduce((a, b) => a + b, 0) };
}

/**
 * Faixas semanais do painel: Anteriores (vencido), Esta semana, as 2 semanas seguintes
 * e "A partir de" (resto). Cada faixa separa o vencido do a vencer.
 */
export function weeklyBuckets(items: { dueDate: Date | null; amount: number }[], today: Date) {
  const w0 = startOfWeek(today);
  const w1 = addDays(w0, 7);
  const w2 = addDays(w0, 14);
  const w3 = addDays(w0, 21);
  const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const dm = (d: Date) => `${d.getUTCDate()} ${MES[d.getUTCMonth()]}`;
  const label = (a: Date, b: Date) => (a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${b.getUTCDate()} ${MES[b.getUTCMonth()]}` : `${dm(a)}–${dm(b)}`);
  const buckets = [
    { label: "Anteriores", value: 0 },
    { label: "Esta semana", value: 0 },
    { label: label(w1, addDays(w2, -1)), value: 0 },
    { label: label(w2, addDays(w3, -1)), value: 0 },
    { label: `Após ${dm(w3)}`, value: 0 },
  ];
  for (const it of items) {
    const d = it.dueDate ?? today;
    let i: number;
    if (d < w0) i = 0;
    else if (d < w1) i = 1;
    else if (d < w2) i = 2;
    else if (d < w3) i = 3;
    else i = 4;
    buckets[i].value += it.amount;
  }
  return buckets;
}
