// Sinal (adiantamento de cliente) [X05]: conta de sistema DEPOSITS e desconto dos sinais pagos na
// fatura final. Sem dependência de documentos.ts (que importa este módulo).
import type { Tx } from "@/lib/db";

/** Conta 2.1.08 Adiantamentos de clientes (systemKey DEPOSITS); criada se ainda não existir. */
export async function contaDeSinal(tx: Tx): Promise<string> {
  const c = await tx.account.findUnique({ where: { systemKey: "DEPOSITS" } });
  if (c) return c.id;
  const porCodigo = await tx.account.findUnique({ where: { code: "2.1.08" } });
  if (porCodigo) return (await tx.account.update({ where: { id: porCodigo.id }, data: { systemKey: "DEPOSITS", locked: true } })).id;
  const nova = await tx.account.create({
    data: { code: "2.1.08", name: "Adiantamentos de clientes", type: "CURRENT_LIABILITY", systemKey: "DEPOSITS", locked: true, description: "Sinais recebidos antes da fatura final" },
  });
  return nova.id;
}

/** Spec 07: conta 1.1.40 Adiantamentos a fornecedores (systemKey SUPPLIER_DEPOSITS); criada se ainda não existir. */
export async function contaDeSinalFornecedor(tx: Tx): Promise<string> {
  const c = await tx.account.findUnique({ where: { systemKey: "SUPPLIER_DEPOSITS" } });
  if (c) return c.id;
  const porCodigo = await tx.account.findUnique({ where: { code: "1.1.40" } });
  if (porCodigo) return (await tx.account.update({ where: { id: porCodigo.id }, data: { systemKey: "SUPPLIER_DEPOSITS", locked: true } })).id;
  const nova = await tx.account.create({
    data: { code: "1.1.40", name: "Adiantamentos a fornecedores", type: "CURRENT_ASSET", systemKey: "SUPPLIER_DEPOSITS", locked: true, description: "Sinais pagos antes da conta a pagar final" },
  });
  return nova.id;
}

/**
 * Desconta no documento `docId` os sinais já pagos dos documentos de sinal de `deIds` (o orçamento
 * ou pedido de origem, ou o próprio documento): uma linha negativa por sinal, sem imposto. Fatura
 * desconta faturas de sinal (conta DEPOSITS); conta a pagar desconta contas de sinal (SUPPLIER_DEPOSITS).
 * Sinal já descontado no documento não entra de novo.
 */
export async function aplicarSinais(tx: Tx, docId: string, deIds: string[]) {
  const doc = await tx.document.findUniqueOrThrow({ where: { id: docId }, include: { lines: true } });
  const compra = doc.type === "BILL";
  const sinais = await tx.document.findMany({ where: { type: compra ? "BILL" : "INVOICE", depositForId: { in: deIds }, status: { in: ["AUTHORISED", "PAID"] }, amountPaid: { gt: 0 } }, orderBy: { number: "asc" } });
  if (!sinais.length) return;
  const conta = compra ? await contaDeSinalFornecedor(tx) : await contaDeSinal(tx);
  let posicao = Math.max(-1, ...doc.lines.map((l) => l.position)) + 1;
  let desconto = 0;
  for (const s of sinais) {
    const descricao = `Sinal pago (${s.number})`;
    if (doc.lines.some((l) => l.accountId === conta && l.description === descricao)) continue;
    await tx.documentLine.create({
      data: { documentId: docId, position: posicao++, description: descricao, quantity: 1, unitPrice: -s.amountPaid, accountId: conta, taxAmount: 0, lineAmount: -s.amountPaid },
    });
    desconto += s.amountPaid;
  }
  if (!desconto) return;
  const total = doc.total - desconto;
  if (total <= 0) throw new Error("Os sinais pagos passam do total do documento.");
  await tx.document.update({ where: { id: docId }, data: { subtotal: doc.subtotal - desconto, total, amountDue: total - doc.amountPaid } });
  await tx.history.create({ data: { documentId: docId, userName: "Sistema", action: "Sinal descontado", detail: sinais.map((s) => s.number).join(", ") } });
}
