// Liga e desliga o "faturado" das horas, tarefas e despesas de projeto.
// Fica fora de servicos/projetos.ts para que documentos.ts (anular, excluir rascunho) use sem import circular.
import type { Tx } from "@/lib/db";
import { emReais, MOEDA_BASE } from "@/lib/contabil/cambio";

export interface ItensFaturados {
  apontamentos: string[];
  tarefas: string[];
  despesas: string[];
}

/** Marca como faturado; sem `invoiceId`, foi cobrado fora do sistema. */
export async function markBilled(tx: Tx, itens: ItensFaturados, invoiceId: string | null) {
  if (itens.apontamentos.length) await tx.timeEntry.updateMany({ where: { id: { in: itens.apontamentos } }, data: { invoiced: true, invoiceId } });
  if (itens.tarefas.length) await tx.projectTask.updateMany({ where: { id: { in: itens.tarefas } }, data: { billed: true, invoiceId } });
  // spec 07: "LINHA:<id>" é linha de conta a pagar faturável; o resto, despesa de funcionário.
  const linhas = itens.despesas.filter((d) => d.startsWith(PREFIXO_LINHA)).map((d) => d.slice(PREFIXO_LINHA.length));
  const despesas = itens.despesas.filter((d) => !d.startsWith(PREFIXO_LINHA));
  if (despesas.length) await tx.expenseClaim.updateMany({ where: { id: { in: despesas } }, data: { invoiced: true, invoiceId } });
  if (linhas.length) await tx.documentLine.updateMany({ where: { id: { in: linhas } }, data: { billed: true, billedInvoiceId: invoiceId } });
}

/** Spec 07: prefixo do id de linha de conta a pagar faturável nas listas de despesas a faturar. */
export const PREFIXO_LINHA = "LINHA:";

/** Spec 07: linha de conta a pagar faturável ainda não cobrada (aprovada ou paga). */
export const LINHA_FATURAVEL = { billable: true, billed: false, document: { type: "BILL", status: { in: ["AUTHORISED", "PAID"] } } };

/**
 * Spec 07: valor da linha pago ao fornecedor (com o imposto destacado por fora), em reais: conta em
 * moeda estrangeira converte pela cotação gravada na aprovação (spec 14, F3: `emReais`, sem erro de float).
 */
export const valorDaLinha = (l: { lineAmount: number; taxAmount: number }, doc: { taxMode: string; currency: string; exchangeRate: number }) => {
  const valor = l.lineAmount + (doc.taxMode === "EXCLUSIVE" ? l.taxAmount : 0);
  return doc.currency === MOEDA_BASE ? valor : emReais(valor, doc.exchangeRate);
};

/**
 * Spec 13 [Z10]: `DocumentLine.repasseOrigem` guarda uma ou várias origens separadas por vírgula
 * ("DESPESA:a,LINHA:b"); a linha gravada antes, com uma origem só, continua valendo.
 */
const SEPARADOR_ORIGENS = ",";
export const lerOrigens = (repasseOrigem: string) => repasseOrigem.split(SEPARADOR_ORIGENS).map((o) => o.trim()).filter(Boolean);
export const juntarOrigens = (origens: string[]) => origens.join(SEPARADOR_ORIGENS);

/**
 * Spec 07: origens de repasse que saíram da fatura numa edição (estavam em `antes` e não estão mais
 * nas linhas) voltam ao "a faturar". Spec 13 [Z10]: cada linha pode ter várias origens.
 */
export async function liberarRepassesRemovidos(tx: Tx, invoiceId: string, antes: string[]) {
  if (!antes.length) return;
  const agora = new Set((await tx.documentLine.findMany({ where: { documentId: invoiceId }, select: { repasseOrigem: true } })).flatMap((l) => lerOrigens(l.repasseOrigem)));
  const saiu = [...new Set(antes.flatMap(lerOrigens))].filter((o) => !agora.has(o));
  const ids = (prefixo: string) => saiu.filter((o) => o.startsWith(prefixo)).map((o) => o.slice(prefixo.length));
  const linhas = ids(PREFIXO_LINHA);
  const despesas = ids(PREFIXO_DESPESA);
  if (linhas.length) await tx.documentLine.updateMany({ where: { id: { in: linhas }, billedInvoiceId: invoiceId }, data: { billed: false, billedInvoiceId: null } });
  if (despesas.length) await tx.expenseClaim.updateMany({ where: { id: { in: despesas }, invoiceId }, data: { invoiced: false, invoiceId: null } });
}

/** Spec 07: prefixo da despesa de funcionário na origem da linha de repasse. */
export const PREFIXO_DESPESA = "DESPESA:";

/**
 * Spec 07: origem do repasse de uma despesa do projeto (`DespesaFat.id`): a linha de conta a pagar
 * já vem com `LINHA:`; a despesa de funcionário ganha `DESPESA:`.
 */
export const origemDaDespesaDoProjeto = (id: string) => (id.startsWith(PREFIXO_LINHA) ? id : `${PREFIXO_DESPESA}${id}`);

/** A fatura anulada ou excluída devolve ao "a faturar" tudo o que ela cobrava. */
export async function releaseBilled(tx: Tx, invoiceId: string) {
  await tx.timeEntry.updateMany({ where: { invoiceId }, data: { invoiced: false, invoiceId: null } });
  await tx.projectTask.updateMany({ where: { invoiceId }, data: { billed: false, invoiceId: null } });
  await tx.expenseClaim.updateMany({ where: { invoiceId }, data: { invoiced: false, invoiceId: null } });
  await tx.documentLine.updateMany({ where: { billedInvoiceId: invoiceId }, data: { billed: false, billedInvoiceId: null } }); // spec 07
}
