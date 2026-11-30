// Spec 13 [Z2, C6, B3]: o que a fatura faz com o boleto quando é anulada, excluída ou tem o
// pagamento do boleto estornado. Fica fora de servicos/boletos.ts para documentos.ts usar sem
// import circular (boletos.ts usa recordPayment de documentos.ts).
import type { Tx } from "@/lib/db";
import { revertPayment } from "@/lib/contabil/status";
import { voidJournals } from "./razao";

/**
 * Fatura anulada ou excluída: o boleto que não foi ao banco (emitido ou rejeitado) é cancelado na
 * hora; o que o banco conhece entra como pedido de baixa na próxima remessa.
 */
export async function cancelarBoletoDaFatura(tx: Tx, documentId: string, userName: string) {
  const b = await tx.boleto.findUnique({ where: { vigente: documentId } });
  if (!b) return;
  const noBanco = ["ENVIADO", "REGISTRADO"].includes(b.status);
  await tx.boleto.update({ where: { id: b.id }, data: { vigente: null, status: noBanco ? "BAIXA_PENDENTE" : "SUBSTITUIDO" } });
  if (noBanco) await tx.history.create({ data: { documentId, userName, action: "Baixa do boleto na próxima remessa", detail: `Nosso número ${b.nossoNumeroImpresso}` } });
}

/**
 * Estorno do pagamento que veio da liquidação do boleto: desfaz também os juros e o desconto
 * lançados com ele. A fatura volta a ter saldo e entra de novo na cobrança (próxima remessa).
 */
export async function estornarLiquidacaoDoBoleto(tx: Tx, paymentId: string, userName: string) {
  const o = await tx.boletoOcorrencia.findFirst({ where: { paymentId }, include: { boleto: true } });
  if (!o) return;
  for (const id of o.ajustes.split(",").filter(Boolean)) await voidJournals(tx, { id });
  if (o.desconto) {
    const doc = await tx.document.findUniqueOrThrow({ where: { id: o.boleto.documentId } });
    await tx.document.update({ where: { id: doc.id }, data: revertPayment(doc, o.desconto) });
  }
  await tx.boletoOcorrencia.update({ where: { id: o.id }, data: { paymentId: null, ajustes: "", desconto: 0, mensagem: `${o.mensagem} Pagamento estornado.`.trim() } });
  await tx.history.create({ data: { documentId: o.boleto.documentId, userName, action: "Pagamento do boleto estornado", detail: `Nosso número ${o.boleto.nossoNumeroImpresso}: a fatura volta para a cobrança` } });
}
