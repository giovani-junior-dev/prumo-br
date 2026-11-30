// Geração de lançamentos em partidas dobradas. Funções puras: recebem ids de contas
// e valores, devolvem linhas de débito/crédito balanceadas.

import { sum } from "./dinheiro";

export interface PostingLine {
  accountId: string;
  debit: number;
  credit: number;
  description?: string;
  contactId?: string | null;
  documentId?: string | null;
  taxRateId?: string | null;
  projectId?: string | null;
  tracking1Id?: string | null;
  tracking2Id?: string | null;
}

export class LancamentoInvalido extends Error {}

/** Débito = crédito, valores positivos, cada linha só débito ou só crédito. */
export function validateJournal(lines: PostingLine[]): void {
  const active = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  if (active.length < 2) throw new LancamentoInvalido("O lançamento precisa de pelo menos duas linhas com valor.");
  for (const l of active) {
    if (!l.accountId) throw new LancamentoInvalido("Toda linha precisa de uma conta.");
    if (l.debit < 0 || l.credit < 0) throw new LancamentoInvalido("Valores não podem ser negativos.");
    if (l.debit > 0 && l.credit > 0) throw new LancamentoInvalido("Uma linha não pode ter débito e crédito ao mesmo tempo.");
    if (!Number.isInteger(l.debit) || !Number.isInteger(l.credit)) throw new LancamentoInvalido("Valores devem estar em centavos inteiros.");
  }
  const d = sum(active.map((l) => l.debit));
  const c = sum(active.map((l) => l.credit));
  if (d !== c) throw new LancamentoInvalido(`Débito (${d}) diferente de crédito (${c}).`);
}

export function isBalanced(lines: PostingLine[]): boolean {
  try {
    validateJournal(lines);
    return true;
  } catch {
    return false;
  }
}

export interface DocLineForPosting {
  accountId: string;
  net: number;
  taxAmount: number;
  taxRateId?: string | null;
  projectId?: string | null;
  tracking1Id?: string | null;
  tracking2Id?: string | null;
  description?: string;
}

export interface DocForPosting {
  id: string;
  type: "INVOICE" | "CREDIT_NOTE" | "BILL";
  contactId: string;
  number: string;
  total: number;
  lines: DocLineForPosting[];
}

export interface SystemAccounts {
  receivable: string; // Contas a receber
  payable: string; // Fornecedores a pagar
  taxPayable: string; // Impostos a recolher
  taxRecoverable: string; // Impostos a recuperar
}

/** Junta linhas iguais (mesma conta, projeto, imposto, rastreio e lado) para um razão mais limpo. */
function merge(lines: PostingLine[]): PostingLine[] {
  const map = new Map<string, PostingLine>();
  for (const l of lines) {
    if (l.debit === 0 && l.credit === 0) continue;
    const side = l.debit > 0 ? "D" : "C";
    const key = `${l.accountId}|${l.projectId ?? ""}|${l.taxRateId ?? ""}|${l.tracking1Id ?? ""}|${l.tracking2Id ?? ""}|${side}`;
    const cur = map.get(key);
    if (cur) {
      cur.debit += l.debit;
      cur.credit += l.credit;
    } else map.set(key, { ...l });
  }
  return [...map.values()];
}

/**
 * Fatura aprovada: D Contas a receber (total) / C Receitas (líquido) / C Impostos a recolher.
 * Nota de crédito de venda: o inverso.
 * Conta a pagar aprovada: D Despesas (líquido) / D Impostos a recuperar / C Fornecedores (total).
 */
export function postDocument(doc: DocForPosting, acc: SystemAccounts): PostingLine[] {
  const base = { contactId: doc.contactId, documentId: doc.id };
  const out: PostingLine[] = [];
  const isSale = doc.type === "INVOICE" || doc.type === "CREDIT_NOTE";
  const reverse = doc.type === "CREDIT_NOTE";
  const control = isSale ? acc.receivable : acc.payable;
  const taxAcc = isSale ? acc.taxPayable : acc.taxRecoverable;

  // lado "natural" das linhas do documento: venda credita receita; compra debita despesa
  const lineSide = (v: number) => {
    const creditSide = isSale !== reverse;
    return creditSide ? { debit: 0, credit: v } : { debit: v, credit: 0 };
  };
  const controlSide = (v: number) => {
    const debitSide = isSale !== reverse;
    return debitSide ? { debit: v, credit: 0 } : { debit: 0, credit: v };
  };

  out.push({ ...base, accountId: control, ...controlSide(doc.total), description: doc.number });
  for (const l of doc.lines) {
    out.push({ ...base, accountId: l.accountId, ...lineSide(l.net), taxRateId: l.taxRateId, projectId: l.projectId, tracking1Id: l.tracking1Id, tracking2Id: l.tracking2Id, description: l.description ?? doc.number });
    if (l.taxAmount) out.push({ ...base, accountId: taxAcc, ...lineSide(l.taxAmount), taxRateId: l.taxRateId, description: `Impostos ${doc.number}` });
  }
  // spec 05 [X05]: linha negativa (ex.: sinal descontado) vai para o lado oposto.
  const merged = merge(out.map((l) => (l.debit < 0 || l.credit < 0 ? { ...l, debit: Math.max(0, l.debit) + Math.max(0, -l.credit), credit: Math.max(0, l.credit) + Math.max(0, -l.debit) } : l)));
  validateJournal(merged);
  return merged;
}

/**
 * Pagamento: fatura/recebimento → D Banco / C Contas a receber.
 * Conta a pagar → D Fornecedores / C Banco. Nota de crédito (reembolso) → D Contas a receber / C Banco.
 */
export function postPayment(
  p: { amount: number; bankAccountId: string; documentId: string; contactId: string; docType: string; number: string },
  acc: SystemAccounts,
): PostingLine[] {
  const base = { contactId: p.contactId, documentId: p.documentId, description: `Pagamento ${p.number}` };
  let lines: PostingLine[];
  if (p.docType === "INVOICE") {
    lines = [
      { ...base, accountId: p.bankAccountId, debit: p.amount, credit: 0 },
      { ...base, accountId: acc.receivable, debit: 0, credit: p.amount },
    ];
  } else if (p.docType === "CREDIT_NOTE") {
    lines = [
      { ...base, accountId: acc.receivable, debit: p.amount, credit: 0 },
      { ...base, accountId: p.bankAccountId, debit: 0, credit: p.amount },
    ];
  } else {
    lines = [
      { ...base, accountId: acc.payable, debit: p.amount, credit: 0 },
      { ...base, accountId: p.bankAccountId, debit: 0, credit: p.amount },
    ];
  }
  validateJournal(lines);
  return lines;
}

/**
 * Movimento direto no banco (conciliação "Criar"): valor positivo = recebido.
 * Recebido: D Banco / C conta escolhida. Pago: D conta escolhida / C Banco. Com imposto opcional.
 */
export function postBankTransaction(
  t: {
    amount: number;
    bankAccountId: string;
    accountId: string;
    taxAmount?: number;
    taxAccountId?: string;
    contactId?: string | null;
    description: string;
    tracking1Id?: string | null;
    tracking2Id?: string | null;
  },
): PostingLine[] {
  const abs = Math.abs(t.amount);
  const tax = t.taxAmount ?? 0;
  const base = { contactId: t.contactId ?? null, description: t.description };
  const rastreio = { tracking1Id: t.tracking1Id ?? null, tracking2Id: t.tracking2Id ?? null };
  const lines: PostingLine[] = [];
  if (t.amount >= 0) {
    lines.push({ ...base, accountId: t.bankAccountId, debit: abs, credit: 0 });
    lines.push({ ...base, ...rastreio, accountId: t.accountId, debit: 0, credit: abs - tax });
    if (tax && t.taxAccountId) lines.push({ ...base, accountId: t.taxAccountId, debit: 0, credit: tax });
  } else {
    lines.push({ ...base, ...rastreio, accountId: t.accountId, debit: abs - tax, credit: 0 });
    if (tax && t.taxAccountId) lines.push({ ...base, accountId: t.taxAccountId, debit: tax, credit: 0 });
    lines.push({ ...base, accountId: t.bankAccountId, debit: 0, credit: abs });
  }
  validateJournal(lines);
  return lines;
}

/** Transferência entre contas bancárias: D destino / C origem. */
export function postTransfer(t: { amount: number; fromAccountId: string; toAccountId: string; description: string }): PostingLine[] {
  if (t.fromAccountId === t.toAccountId) throw new LancamentoInvalido("Origem e destino devem ser contas diferentes.");
  const lines = [
    { accountId: t.toAccountId, debit: t.amount, credit: 0, description: t.description },
    { accountId: t.fromAccountId, debit: 0, credit: t.amount, description: t.description },
  ];
  validateJournal(lines);
  return lines;
}

/** Saldo de uma conta pelo seu lado natural. */
export function naturalBalance(type: string, debit: number, credit: number): number {
  return isDebitNature(type) ? debit - credit : credit - debit;
}

export function isDebitNature(type: string): boolean {
  return ["BANK", "CURRENT_ASSET", "FIXED_ASSET", "DIRECT_COST", "EXPENSE"].includes(type);
}
