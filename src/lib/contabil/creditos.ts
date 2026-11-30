// Créditos de contato [X09]: adiantamento (PREPAYMENT) ou pagamento a maior (OVERPAYMENT), do cliente
// (AR) ou ao fornecedor (AP). Regras puras: alocação, devolução e lançamentos.
// O crédito fica na própria conta de controle (Clientes a receber ou Fornecedores) com o contato,
// por isso alocar não gera lançamento; receber, pagar e devolver passam pelo banco.
import { validateJournal, type PostingLine } from "./razao";

export type LadoCredito = "AR" | "AP";
export type TipoCredito = "PREPAYMENT" | "OVERPAYMENT";

export const ROTULO_LADO: Record<LadoCredito, string> = { AR: "Do cliente", AP: "Ao fornecedor" };
export const ROTULO_TIPO_CREDITO: Record<TipoCredito, string> = { PREPAYMENT: "Adiantamento", OVERPAYMENT: "Pagamento a maior" };

/** Tipo de documento em que cada lado do crédito é usado. */
const DOC_DO_LADO: Record<string, string> = { AR: "INVOICE", AP: "BILL" };

/** Confere a alocação e devolve o saldo do crédito depois dela. */
export function validarAlocacao(
  credito: { side: string; remaining: number; contactId: string },
  doc: { type: string; status: string; amountDue: number; contactId: string },
  valor: number,
): number {
  if (!Number.isInteger(valor) || valor <= 0) throw new Error("O valor a usar do crédito deve ser maior que zero.");
  if (doc.type !== DOC_DO_LADO[credito.side]) throw new Error(credito.side === "AR" ? "Crédito de cliente só é usado em fatura." : "Crédito com fornecedor só é usado em conta a pagar.");
  if (doc.contactId !== credito.contactId) throw new Error("O crédito e o documento precisam ser do mesmo contato.");
  if (doc.status !== "AUTHORISED") throw new Error("Use o crédito em documento aprovado e ainda devido.");
  if (valor > credito.remaining) throw new Error("O valor passa do saldo do crédito.");
  if (valor > doc.amountDue) throw new Error("O valor passa do saldo devido do documento.");
  return credito.remaining - valor;
}

/** Confere a devolução e devolve o saldo do crédito depois dela. */
export function validarDevolucao(credito: { remaining: number }, valor: number): number {
  if (!Number.isInteger(valor) || valor <= 0) throw new Error("O valor da devolução deve ser maior que zero.");
  if (valor > credito.remaining) throw new Error("O valor passa do saldo do crédito.");
  return credito.remaining - valor;
}

/** Parte do pagamento que passa do saldo devido (vira crédito do contato). */
export function excedenteDoPagamento(saldoDevido: number, valor: number): number {
  return Math.max(0, valor - saldoDevido);
}

/**
 * Lançamento pelo banco. Cliente: receber D Banco / C Clientes; devolver o inverso.
 * Fornecedor: pagar D Fornecedores / C Banco; devolução recebida o inverso. Sempre com o contato.
 */
export function lancamentoDoCredito(
  c: { side: LadoCredito; amount: number; bankAccountId: string; contactId: string; devolucao: boolean; descricao: string },
  contas: { receivable: string; payable: string },
): PostingLine[] {
  const controle = c.side === "AR" ? contas.receivable : contas.payable;
  const entraNoBanco = (c.side === "AR") !== c.devolucao;
  const base = { contactId: c.contactId, description: c.descricao };
  const linhas: PostingLine[] = entraNoBanco
    ? [
        { ...base, accountId: c.bankAccountId, debit: c.amount, credit: 0 },
        { ...base, accountId: controle, debit: 0, credit: c.amount },
      ]
    : [
        { ...base, accountId: controle, debit: c.amount, credit: 0 },
        { ...base, accountId: c.bankAccountId, debit: 0, credit: c.amount },
      ];
  validateJournal(linhas);
  return linhas;
}
