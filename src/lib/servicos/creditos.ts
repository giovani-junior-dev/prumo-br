// Créditos de contato [X09]: receber adiantamento do cliente, pagar adiantamento ao fornecedor,
// pagamento a maior, alocar em fatura ou conta a pagar e devolver pelo banco. Sem import de
// documentos.ts (que usa este módulo no pagamento a maior).
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { applyPayment, revertPayment } from "@/lib/contabil/status";
import { lancamentoDoCredito, validarAlocacao, validarDevolucao, type LadoCredito, type TipoCredito } from "@/lib/contabil/creditos";
import { createJournal, systemAccounts, voidJournals } from "./razao";
import { soltarExtratoDoLancamento } from "./extrato";

export interface NovoCredito {
  contactId: string;
  side: LadoCredito;
  amount: number;
  date: Date;
  bankAccountId: string;
  reference: string;
}

/** Grava o crédito e o lançamento pelo banco (dentro da transação). */
export async function criarCredito(tx: Tx, c: NovoCredito & { kind: TipoCredito; paymentId?: string | null }, userName: string) {
  if (!Number.isInteger(c.amount) || c.amount <= 0) throw new Error("Informe o valor.");
  const [contato, banco, contas] = await Promise.all([tx.contact.findUniqueOrThrow({ where: { id: c.contactId } }), tx.bankAccount.findUniqueOrThrow({ where: { id: c.bankAccountId } }), systemAccounts(tx)]);
  const descricao = `${c.kind === "OVERPAYMENT" ? "Pagamento a maior" : "Adiantamento"} ${c.side === "AR" ? "de" : "a"} ${contato.name}${c.reference ? ` · ${c.reference}` : ""}`;
  const journal = await createJournal(tx, {
    date: c.date,
    narration: descricao,
    sourceType: "CREDIT",
    lines: lancamentoDoCredito({ side: c.side, amount: c.amount, bankAccountId: banco.accountId, contactId: contato.id, devolucao: false, descricao }, contas),
  });
  const credito = await tx.credit.create({
    data: { contactId: contato.id, side: c.side, kind: c.kind, date: c.date, amount: c.amount, remaining: c.amount, bankAccountId: banco.id, journalId: journal.id, reference: c.reference.trim(), paymentId: c.paymentId ?? null },
  });
  await tx.journal.update({ where: { id: journal.id }, data: { sourceId: credito.id } });
  await registrar(tx, { entity: "Credit", entityId: credito.id, action: "CREATE", after: credito, summary: `${descricao}: ${formatBRL(c.amount)} (${userName})` });
  return credito;
}

/** Recebe adiantamento do cliente (AR) ou paga adiantamento ao fornecedor (AP). */
export async function receberAdiantamento(c: NovoCredito, userName: string): Promise<string> {
  const contato = await prisma.contact.findUniqueOrThrow({ where: { id: c.contactId } });
  if (c.side === "AR" && !contato.isCustomer) throw new Error("O contato não é cliente.");
  if (c.side === "AP" && !contato.isSupplier) throw new Error("O contato não é fornecedor.");
  return (await prisma.$transaction((tx) => criarCredito(tx, { ...c, kind: "PREPAYMENT" }, userName))).id;
}

/**
 * Usa o crédito em fatura (AR) ou conta a pagar (AP) do mesmo contato. Não gera lançamento: o crédito
 * já está na conta de controle com o contato; o documento é baixado como pago.
 */
export async function alocarCredito(creditId: string, documentId: string, amount: number, userName: string) {
  await prisma.$transaction(async (tx) => {
    const credito = await tx.credit.findUniqueOrThrow({ where: { id: creditId } });
    const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId } });
    if (doc.currency !== "BRL") throw new Error("Crédito só é usado em documento em reais.");
    const restante = validarAlocacao(credito, doc, amount);
    const before = { ...credito };
    await tx.document.update({ where: { id: doc.id }, data: applyPayment(doc, amount) });
    await tx.creditAllocation.create({ data: { creditId, documentId, amount, date: new Date() } });
    const after = await tx.credit.update({ where: { id: creditId }, data: { remaining: restante } });
    await tx.history.create({ data: { documentId, userName, action: "Crédito do contato usado", detail: formatBRL(amount) } });
    await registrar(tx, { entity: "Credit", entityId: creditId, action: "UPDATE", before, after, summary: `Crédito usado em ${doc.number}: ${formatBRL(amount)}` });
  });
}

/** Devolve (ao cliente) ou recebe de volta (do fornecedor) parte do crédito pelo banco. */
export async function devolverCredito(creditId: string, d: { amount: number; date: Date; bankAccountId: string }, userName: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const credito = await tx.credit.findUniqueOrThrow({ where: { id: creditId } });
    const restante = validarDevolucao(credito, d.amount);
    const [contato, banco, contas] = await Promise.all([tx.contact.findUniqueOrThrow({ where: { id: credito.contactId } }), tx.bankAccount.findUniqueOrThrow({ where: { id: d.bankAccountId } }), systemAccounts(tx)]);
    const descricao = `Devolução de crédito ${credito.side === "AR" ? "a" : "de"} ${contato.name}`;
    const journal = await createJournal(tx, {
      date: d.date,
      narration: descricao,
      sourceType: "CREDIT",
      sourceId: credito.id,
      lines: lancamentoDoCredito({ side: credito.side as LadoCredito, amount: d.amount, bankAccountId: banco.accountId, contactId: contato.id, devolucao: true, descricao }, contas),
    });
    const a = await tx.creditAllocation.create({ data: { creditId, documentId: null, amount: d.amount, date: d.date, journalId: journal.id } });
    const after = await tx.credit.update({ where: { id: creditId }, data: { remaining: restante } });
    await registrar(tx, { entity: "Credit", entityId: creditId, action: "UPDATE", before: credito, after, summary: `${descricao}: ${formatBRL(d.amount)} (${userName})` });
    return a.id;
  });
}

/**
 * Desfaz um uso do crédito: no documento, devolve o saldo devido (reverte o pago); na devolução pelo
 * banco, anula o lançamento. O valor volta ao saldo do crédito.
 */
export async function desfazerAlocacao(allocationId: string, userName: string) {
  await prisma.$transaction(async (tx) => {
    const a = await tx.creditAllocation.findUniqueOrThrow({ where: { id: allocationId }, include: { credit: true } });
    const { credit: before, ...uso } = a;
    let onde = "devolução pelo banco";
    if (a.documentId) {
      const doc = await tx.document.findUniqueOrThrow({ where: { id: a.documentId } });
      if (!["AUTHORISED", "PAID"].includes(doc.status)) throw new Error("O documento deste uso não está mais aprovado; não há o que desfazer.");
      await tx.document.update({ where: { id: doc.id }, data: revertPayment(doc, a.amount) });
      await tx.history.create({ data: { documentId: doc.id, userName, action: "Uso do crédito desfeito", detail: formatBRL(a.amount) } });
      onde = doc.number;
    }
    if (a.journalId) {
      await soltarExtratoDoLancamento(tx, a.journalId);
      await voidJournals(tx, { id: a.journalId });
    }
    await tx.creditAllocation.delete({ where: { id: a.id } });
    const after = await tx.credit.update({ where: { id: a.creditId }, data: { remaining: before.remaining + a.amount } });
    await registrar(tx, { entity: "Credit", entityId: a.creditId, action: "UPDATE", before: { ...before, uso }, after, summary: `Uso do crédito desfeito (${onde}): ${formatBRL(a.amount)} (${userName})` });
  });
}

/**
 * Estorno do pagamento a maior: o crédito do excedente sai junto (lançamento anulado). Recusa quando
 * parte do crédito já foi usada ou devolvida.
 */
export async function anularCreditoDoPagamento(tx: Tx, paymentId: string, userName: string) {
  const credito = await tx.credit.findFirst({ where: { paymentId } });
  if (!credito) return;
  if (credito.remaining !== credito.amount) {
    throw new Error(`O excedente deste pagamento virou crédito do contato e ${formatBRL(credito.amount - credito.remaining)} já foram usados. Desfaça o uso do crédito antes de estornar.`);
  }
  if (credito.journalId) {
    await soltarExtratoDoLancamento(tx, credito.journalId);
    await voidJournals(tx, { id: credito.journalId });
  }
  await tx.credit.delete({ where: { id: credito.id } });
  await registrar(tx, { entity: "Credit", entityId: credito.id, action: "DELETE", before: credito, summary: `Crédito do excedente anulado com o estorno do pagamento (${userName})` });
}

export function creditosDoContato(contactId: string) {
  return prisma.credit.findMany({ where: { contactId }, include: { allocations: { orderBy: { date: "asc" } } }, orderBy: { date: "desc" } });
}

/** Saldo de crédito do contato num lado (para o aviso "Usar crédito"). */
export async function creditoDisponivel(contactId: string, side: LadoCredito): Promise<number> {
  const r = await prisma.credit.aggregate({ where: { contactId, side, remaining: { gt: 0 } }, _sum: { remaining: true } });
  return r._sum.remaining ?? 0;
}
