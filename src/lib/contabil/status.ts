import { dateOnly } from "./datas";

export type DocType = "INVOICE" | "CREDIT_NOTE" | "QUOTE" | "PURCHASE_ORDER" | "BILL";

// Faturas, notas de crédito e contas a pagar
export const INVOICE_STATUS = ["DRAFT", "SUBMITTED", "AUTHORISED", "PAID", "VOIDED"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUS)[number];
export const QUOTE_STATUS = ["DRAFT", "SENT", "DECLINED", "ACCEPTED", "INVOICED"] as const;
export const PO_STATUS = ["DRAFT", "SUBMITTED", "AUTHORISED", "BILLED", "VOIDED"] as const;
export const EXPENSE_STATUS = ["DRAFT", "SUBMITTED", "APPROVED", "PAID", "DECLINED"] as const;

export type Tone = "neutral" | "info" | "warning" | "success" | "danger" | "muted" | "violet";

const LABELS: Record<string, Record<string, [string, Tone]>> = {
  INVOICE: {
    DRAFT: ["Rascunho", "muted"],
    SUBMITTED: ["Aguardando aprovação", "warning"],
    AUTHORISED: ["Aguardando pagamento", "info"],
    PAID: ["Paga", "success"],
    VOIDED: ["Anulada", "neutral"],
    OVERDUE: ["Vencida", "danger"],
    REPEATING: ["Recorrente", "violet"],
  },
  CREDIT_NOTE: {
    DRAFT: ["Rascunho", "muted"],
    SUBMITTED: ["Aguardando aprovação", "warning"],
    AUTHORISED: ["Aguardando uso", "info"],
    PAID: ["Utilizada", "success"],
    VOIDED: ["Anulada", "neutral"],
  },
  BILL: {
    DRAFT: ["Rascunho", "muted"],
    SUBMITTED: ["Aguardando aprovação", "warning"],
    AUTHORISED: ["Aguardando pagamento", "info"],
    PAID: ["Paga", "success"],
    VOIDED: ["Anulada", "neutral"],
    OVERDUE: ["Vencida", "danger"],
  },
  QUOTE: {
    DRAFT: ["Rascunho", "muted"],
    SENT: ["Enviado", "info"],
    DECLINED: ["Recusado", "danger"],
    ACCEPTED: ["Aceito", "success"],
    INVOICED: ["Faturado", "violet"],
    EXPIRED: ["Expirado", "warning"],
  },
  PURCHASE_ORDER: {
    DRAFT: ["Rascunho", "muted"],
    SUBMITTED: ["Aguardando aprovação", "warning"],
    AUTHORISED: ["Aprovado", "success"],
    BILLED: ["Faturado", "violet"],
    VOIDED: ["Anulado", "neutral"],
  },
  EXPENSE: {
    DRAFT: ["Rascunho", "muted"],
    SUBMITTED: ["Enviada", "warning"],
    APPROVED: ["A pagar", "info"],
    PAID: ["Paga", "success"],
    DECLINED: ["Recusada", "danger"],
  },
  PROJECT: {
    DRAFT: ["Rascunho", "muted"],
    IN_PROGRESS: ["Em andamento", "info"],
    CLOSED: ["Encerrado", "neutral"],
  },
  JOURNAL: {
    DRAFT: ["Rascunho", "muted"],
    POSTED: ["Lançado", "success"],
    VOIDED: ["Anulado", "neutral"],
  },
  STATEMENT: {
    UNRECONCILED: ["Não conciliado", "warning"],
    RECONCILED: ["Conciliado", "success"],
  },
};

export function statusLabel(kind: string, status: string): { label: string; tone: Tone } {
  const entry = LABELS[kind]?.[status];
  return entry ? { label: entry[0], tone: entry[1] } : { label: status, tone: "neutral" };
}

/** Fatura/conta vencida: aprovada, com saldo devido e vencimento anterior a hoje. */
export function isOverdue(
  doc: { status: string; dueDate: Date | null; amountDue: number },
  today: Date,
): boolean {
  return (
    doc.status === "AUTHORISED" &&
    doc.amountDue > 0 &&
    !!doc.dueDate &&
    dateOnly(doc.dueDate).getTime() < dateOnly(today).getTime()
  );
}

/** Status de exibição: inclui "Vencida" derivada. */
export function displayStatus(
  doc: { type: string; status: string; dueDate: Date | null; amountDue: number },
  today: Date,
): string {
  if ((doc.type === "INVOICE" || doc.type === "BILL") && isOverdue(doc, today)) return "OVERDUE";
  if (doc.type === "QUOTE" && doc.status === "SENT" && doc.dueDate && dateOnly(doc.dueDate) < dateOnly(today)) return "EXPIRED";
  return doc.status;
}

/** Transições permitidas por tipo. */
const TRANSITIONS: Record<string, Record<string, string[]>> = {
  INVOICE: {
    DRAFT: ["SUBMITTED", "AUTHORISED", "DELETED"],
    SUBMITTED: ["DRAFT", "AUTHORISED", "DELETED"],
    AUTHORISED: ["PAID", "VOIDED"],
    PAID: [],
    VOIDED: [],
  },
  QUOTE: {
    DRAFT: ["SENT", "DELETED"],
    SENT: ["ACCEPTED", "DECLINED", "DRAFT"],
    ACCEPTED: ["INVOICED", "SENT"],
    DECLINED: ["SENT"],
    INVOICED: [],
  },
  PURCHASE_ORDER: {
    DRAFT: ["SUBMITTED", "AUTHORISED", "DELETED"],
    SUBMITTED: ["DRAFT", "AUTHORISED", "DELETED"],
    AUTHORISED: ["BILLED", "VOIDED"],
    BILLED: [],
    VOIDED: [],
  },
};
TRANSITIONS.BILL = TRANSITIONS.INVOICE;
TRANSITIONS.CREDIT_NOTE = TRANSITIONS.INVOICE;

export function canTransition(type: string, from: string, to: string): boolean {
  return TRANSITIONS[type]?.[from]?.includes(to) ?? false;
}

/** Aplica um pagamento: reduz o saldo; saldo zerado → paga. */
export function applyPayment(
  doc: { status: string; total: number; amountPaid: number; amountDue: number },
  amount: number,
): { amountPaid: number; amountDue: number; status: string } {
  if (doc.status !== "AUTHORISED") throw new Error("Só é possível registrar pagamento de documento aprovado.");
  if (amount <= 0) throw new Error("O valor do pagamento deve ser maior que zero.");
  if (amount > doc.amountDue) throw new Error("O pagamento é maior que o saldo devido.");
  const amountPaid = doc.amountPaid + amount;
  const amountDue = doc.amountDue - amount;
  return { amountPaid, amountDue, status: amountDue === 0 ? "PAID" : "AUTHORISED" };
}

/** Desfaz um pagamento (estorno). */
export function revertPayment(
  doc: { status: string; amountPaid: number; amountDue: number },
  amount: number,
): { amountPaid: number; amountDue: number; status: string } {
  return { amountPaid: doc.amountPaid - amount, amountDue: doc.amountDue + amount, status: "AUTHORISED" };
}

/** Próximo número da sequência: FAT-0001. Números nunca são reutilizados. */
export function formatSequence(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}
