// Moeda estrangeira no banco (spec 03, S05): cotação na aprovação, conta de variação cambial e
// linhas do pagamento. A regra pura fica em src/lib/contabil/cambio.ts.
import type { Tx } from "@/lib/db";
import { cotacaoDoDocumento, MOEDA_BASE, pagamentoEmMoeda } from "@/lib/contabil/cambio";
import type { PostingLine, SystemAccounts } from "@/lib/contabil/razao";

export const CONTA_FX = { systemKey: "FX", code: "4.2.90", name: "Variação cambial", type: "OTHER_INCOME", description: "Ganhos (crédito) e perdas (débito) de câmbio nos pagamentos" } as const;

/** Conta de sistema FX; criada se faltar (o seed já cria). */
export async function contaVariacaoCambial(tx: Tx): Promise<string> {
  const a = await tx.account.findUnique({ where: { systemKey: CONTA_FX.systemKey } });
  if (a) return a.id;
  return (await tx.account.create({ data: { ...CONTA_FX, locked: true } })).id;
}

/** Cotação na aprovação: a gravada no documento (informada no editor) ou a atual da moeda. Valor 1 em moeda estrangeira = não informada. */
export async function cotacaoNaAprovacao(tx: Tx, doc: { currency: string; exchangeRate: number }): Promise<number> {
  if (doc.currency === MOEDA_BASE) return 1;
  const moeda = await tx.currency.findUnique({ where: { code: doc.currency } });
  return cotacaoDoDocumento(doc.currency, doc.exchangeRate !== 1 ? doc.exchangeRate : null, moeda?.rate);
}

/** Saldo em reais que o documento ainda tem na conta de controle (clientes ou fornecedores). */
async function saldoEmReais(tx: Tx, documentId: string, contaControle: string): Promise<number> {
  const r = await tx.journalLine.aggregate({ where: { documentId, accountId: contaControle, journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
  return Math.abs((r._sum.debit ?? 0) - (r._sum.credit ?? 0));
}

/** Linhas do pagamento de documento em moeda estrangeira; a última baixa fecha o saldo em reais. */
export async function linhasPagamentoEmMoeda(
  tx: Tx,
  doc: { id: string; type: string; number: string; contactId: string; exchangeRate: number },
  p: { amount: number; exchangeRate?: number | null; bankAccountId: string; quita: boolean },
  acc: SystemAccounts,
): Promise<PostingLine[]> {
  if (!p.exchangeRate) throw new Error("Informe a cotação do dia do pagamento (documento em moeda estrangeira).");
  const controle = doc.type === "BILL" ? acc.payable : acc.receivable;
  return pagamentoEmMoeda(
    {
      docType: doc.type,
      amount: p.amount,
      taxaDocumento: doc.exchangeRate,
      taxaPagamento: p.exchangeRate,
      bankAccountId: p.bankAccountId,
      documentId: doc.id,
      contactId: doc.contactId,
      number: doc.number,
      fxAccountId: await contaVariacaoCambial(tx),
      baixaFinal: p.quita ? await saldoEmReais(tx, doc.id, controle) : undefined,
    },
    acc,
  );
}
