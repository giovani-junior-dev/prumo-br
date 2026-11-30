// Fluxo de caixa completo (spec 11, fase 5): agrupamento, ações sugeridas, lançamentos manuais e previsões.
import { addDays, startOfWeek } from "./datas";
import type { CashflowItem } from "./relatorios";

export type Grouping = "dia" | "semana" | "mes";

export interface SeriesPoint {
  date: Date;
  balance: number;
  inflow: number;
  outflow: number;
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const dm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** Agrupa a série diária da projeção por dia, semana (segunda a domingo) ou mês; saldo = fim do grupo. */
export function groupProjection(series: SeriesPoint[], grouping: Grouping) {
  const out: { key: string; label: string; from: Date; inflow: number; outflow: number; closing: number }[] = [];
  for (const s of series) {
    let key: string;
    let label: string;
    if (grouping === "dia") {
      key = s.date.toISOString().slice(0, 10);
      label = dm(s.date);
    } else if (grouping === "semana") {
      const w = startOfWeek(s.date);
      key = w.toISOString().slice(0, 10);
      label = `${dm(w)} a ${dm(addDays(w, 6))}`;
    } else {
      key = s.date.toISOString().slice(0, 7);
      label = `${MESES[s.date.getUTCMonth()]}/${s.date.getUTCFullYear()}`;
    }
    const last = out.at(-1);
    if (last && last.key === key) {
      last.inflow += s.inflow;
      last.outflow += s.outflow;
      last.closing = s.balance;
    } else out.push({ key, label, from: s.date, inflow: s.inflow, outflow: s.outflow, closing: s.balance });
  }
  return out;
}

/**
 * Ações sugeridas: faturas vencidas para cobrar e contas a pagar que vencem até o dia em que
 * o saldo projetado fica negativo (candidatas a negociar ou adiar).
 */
export function suggestedActions<T extends CashflowItem>(items: T[], series: SeriesPoint[], today: Date) {
  const collect = items.filter((i) => i.kind === "IN" && i.dueDate && i.dueDate < today).sort((a, b) => b.amount - a.amount);
  const negativeOn = series.find((s) => s.balance < 0)?.date ?? null;
  const hold = negativeOn ? items.filter((i) => i.kind === "OUT" && (i.dueDate ?? today) <= negativeOn).sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0)) : [];
  return { collect, negativeOn, hold };
}

// ---------- Lançamentos manuais e previsões [X20] ----------

export const FREQUENCIES = { SEMANAL: "Semanal", MENSAL: "Mensal", TRIMESTRAL: "Trimestral", ANUAL: "Anual" } as const;
export type Frequency = keyof typeof FREQUENCIES;

export interface ManualItem {
  id: string;
  date: Date;
  description: string;
  /** Com sinal: + entrada, − saída. */
  amount: number;
  recurring: boolean;
  frequency: string | null;
  endDate: Date | null;
}

/** `planejada`: a conta a pagar entra pela data planejada de pagamento (spec 07), não pelo vencimento. */
export type ProjectionItem = CashflowItem & { id: string; source: "DOCUMENT" | "MANUAL" | "FORECAST"; type?: string; planejada?: boolean };

export interface DocumentoEmAberto {
  id: string;
  type: string;
  number: string;
  dueDate: Date | null;
  /** Spec 07: data planejada de pagamento da conta a pagar (`definirDataPlanejada`). */
  plannedPaymentDate?: Date | null;
  amountDue: number;
  contactName: string;
}

/**
 * Faturas (entrada) e contas a pagar (saída) em aberto como itens da projeção. Com data planejada
 * de pagamento, o item entra nela em vez do vencimento (planejada no passado entra hoje, como vencido).
 */
export function itensDosDocumentos(docs: DocumentoEmAberto[]): ProjectionItem[] {
  return docs.map((d) => ({
    source: "DOCUMENT",
    kind: d.type === "INVOICE" ? "IN" : "OUT",
    dueDate: d.plannedPaymentDate ?? d.dueDate,
    amount: d.amountDue,
    label: d.number,
    contactName: d.contactName,
    id: d.id,
    type: d.type,
    ...(d.plannedPaymentDate ? { planejada: true } : {}),
  }));
}

function step(d: Date, frequency: string): Date {
  if (frequency === "SEMANAL") return addDays(d, 7);
  const months = frequency === "TRIMESTRAL" ? 3 : frequency === "ANUAL" ? 12 : 1;
  return addMonthsKeepDay(d, months);
}

function addMonthsKeepDay(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last), 12));
}

/** Ocorrências dos itens manuais entre `from` e `to` (recorrentes repetem até `endDate`). */
export function expandManualItems(items: ManualItem[], from: Date, to: Date): ProjectionItem[] {
  const out: ProjectionItem[] = [];
  for (const it of items) {
    const end = it.endDate && it.endDate < to ? it.endDate : to;
    let d = it.date;
    const repeat = it.recurring && it.frequency && it.frequency in FREQUENCIES;
    for (let guard = 0; d <= end && guard < 1000; guard++) {
      if (d >= from) out.push({ id: it.id, source: "MANUAL", kind: it.amount >= 0 ? "IN" : "OUT", dueDate: d, amount: Math.abs(it.amount), label: it.description, contactName: "Lançamento manual" });
      if (!repeat) break;
      d = step(d, it.frequency!);
    }
  }
  return out.sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
}

export interface PaymentHistory {
  contactId: string;
  contactName: string;
  accountId: string;
  kind: "IN" | "OUT";
  date: Date;
  amount: number;
}

const MIN_MONTHS = 3;

/**
 * Previsão de recebimentos e pagamentos: contato com pagamentos em pelo menos 3 dos últimos 6 meses
 * completos vira uma entrada (ou saída) mensal com a média dos 6 meses, no dia do último pagamento.
 * Exclusões por contato ou por conta. Mês em que o contato já tem documento em aberto não ganha previsão.
 */
export function forecastRecurring(
  history: PaymentHistory[],
  today: Date,
  to: Date,
  exclusions: { contacts: string[]; accounts: string[] },
  openDocs: { contactId: string; kind: "IN" | "OUT"; dueDate: Date | null }[],
): ProjectionItem[] {
  const winStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 6, 1, 12));
  const winEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0, 12));
  const groups = new Map<string, PaymentHistory[]>();
  for (const h of history) {
    if (h.date < winStart || h.date > winEnd) continue;
    if (exclusions.contacts.includes(h.contactId) || exclusions.accounts.includes(h.accountId)) continue;
    const key = `${h.contactId}|${h.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  const monthKey = (d: Date) => d.toISOString().slice(0, 7);
  const busy = new Set(openDocs.filter((d) => d.dueDate).map((d) => `${d.contactId}|${d.kind}|${monthKey(d.dueDate!)}`));
  const out: ProjectionItem[] = [];
  for (const [key, list] of groups) {
    if (new Set(list.map((h) => monthKey(h.date))).size < MIN_MONTHS) continue;
    const avg = Math.round(list.reduce((s, h) => s + h.amount, 0) / 6);
    const last = list.reduce((a, b) => (b.date > a.date ? b : a));
    for (let k = 0; ; k++) {
      const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + k, 1, 12));
      if (month > to) break;
      const lastDay = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0, 12)).getUTCDate();
      const due = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), Math.min(last.date.getUTCDate(), lastDay), 12));
      if (due <= today || due > to || busy.has(`${key}|${monthKey(due)}`)) continue;
      out.push({ id: `${key}|${monthKey(due)}`, source: "FORECAST", kind: last.kind, dueDate: due, amount: avg, label: `Previsão · ${last.contactName}`, contactName: last.contactName });
    }
  }
  return out.sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
}
