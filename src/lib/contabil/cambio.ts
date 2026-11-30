// Moeda estrangeira (spec 03, S05). Funções puras.
// O documento guarda valores na própria moeda e a cotação (Document.exchangeRate: quantos reais vale
// 1 unidade). O razão é sempre em reais: na aprovação, cada linha é convertida e a diferença de
// arredondamento vai para a maior linha; no pagamento, a baixa usa a cotação do documento, o banco
// usa a cotação do dia e a diferença vai para a conta de sistema FX ("Variação cambial").
import { LancamentoInvalido, validateJournal, type DocForPosting, type PostingLine, type SystemAccounts } from "./razao";

export const MOEDA_BASE = "BRL";

/** F8: maior cotação aceita (reais por unidade da moeda); bem acima de qualquer moeda e dentro da conta exata. */
export const COTACAO_MAXIMA = 1_000_000;
export const ERRO_COTACAO = "Cotação inválida: informe um valor maior que zero e até 1.000.000.";

function exigirCotacao(taxa: number) {
  if (!Number.isFinite(taxa) || taxa <= 0 || taxa > COTACAO_MAXIMA) throw new LancamentoInvalido(ERRO_COTACAO);
}

/** Casas da cotação na conta exata (a cotação tem poucas casas; 10 sobra). */
const CASAS_DA_COTACAO = 10;
const ESCALA = 10n ** BigInt(CASAS_DA_COTACAO);

/**
 * R13: centavos na moeda × cotação, em centavos de real, arredondado com o meio para longe do zero. A cotação
 * entra pela forma decimal (1,005 = 1005/1000): 100 × 1,005 dá 101, e não 100 (100,4999… em ponto flutuante).
 */
export function emReais(centavos: number, taxa: number): number {
  exigirCotacao(taxa);
  const produto = BigInt(Math.abs(Math.round(centavos))) * BigInt(taxa.toFixed(CASAS_DA_COTACAO).replace(".", ""));
  const r = Number((2n * produto + ESCALA) / (2n * ESCALA));
  return centavos < 0 ? -r : r;
}

/** Centavos na moeda → centavos de real. A soma das linhas convertidas = total convertido. */
export function converter(valores: number[], taxa: number): number[] {
  exigirCotacao(taxa);
  if (taxa === 1) return [...valores];
  const out = valores.map((v) => emReais(v, taxa));
  const total = emReais(valores.reduce((a, b) => a + b, 0), taxa);
  const diferenca = total - out.reduce((a, b) => a + b, 0);
  if (diferenca !== 0 && out.length) {
    let maior = 0;
    out.forEach((v, i) => {
      if (Math.abs(v) > Math.abs(out[maior])) maior = i;
    });
    out[maior] += diferenca;
  }
  return out;
}

/** Documento convertido para reais, pronto para postDocument. Líquido e imposto de cada linha entram na conversão. */
export function converterDocumento(doc: DocForPosting, taxa: number): DocForPosting {
  if (taxa === 1) return doc;
  const partes = converter(
    doc.lines.flatMap((l) => [l.net, l.taxAmount]),
    taxa,
  );
  return {
    ...doc,
    total: partes.reduce((a, b) => a + b, 0),
    lines: doc.lines.map((l, i) => ({ ...l, net: partes[2 * i], taxAmount: partes[2 * i + 1] })),
  };
}

/** Cotação a gravar no documento: a informada no editor ou a da moeda; real é sempre 1. */
export function cotacaoDoDocumento(moeda: string, informada: number | null | undefined, daMoeda: number | null | undefined): number {
  if (moeda === MOEDA_BASE) return 1;
  const taxa = informada ?? daMoeda ?? 1;
  exigirCotacao(taxa);
  return taxa;
}

export interface PagamentoEmMoeda {
  docType: string;
  /** Centavos na moeda do documento. */
  amount: number;
  taxaDocumento: number;
  taxaPagamento: number;
  bankAccountId: string;
  documentId: string;
  contactId: string;
  number: string;
  fxAccountId: string;
  /** Na última baixa: quanto falta do total convertido em reais (fecha o arredondamento das parcelas). */
  baixaFinal?: number;
}

/**
 * Pagamento de documento em moeda estrangeira. Recebimento de fatura: D Banco (cotação do dia) /
 * C Clientes (cotação do documento). Conta a pagar e reembolso de nota de crédito: o inverso.
 * A diferença fecha na conta de variação cambial (crédito = ganho, débito = perda).
 */
export function pagamentoEmMoeda(p: PagamentoEmMoeda, acc: SystemAccounts): PostingLine[] {
  exigirCotacao(p.taxaDocumento);
  exigirCotacao(p.taxaPagamento);
  const banco = emReais(p.amount, p.taxaPagamento);
  const baixa = p.baixaFinal ?? emReais(p.amount, p.taxaDocumento);
  const base = { contactId: p.contactId, documentId: p.documentId, description: `Pagamento ${p.number}` };
  const entra = p.docType === "INVOICE";
  const controle = p.docType === "INVOICE" || p.docType === "CREDIT_NOTE" ? acc.receivable : acc.payable;
  const lines: PostingLine[] = entra
    ? [
        { ...base, accountId: p.bankAccountId, debit: banco, credit: 0 },
        { ...base, accountId: controle, debit: 0, credit: baixa },
      ]
    : [
        { ...base, accountId: controle, debit: baixa, credit: 0 },
        { ...base, accountId: p.bankAccountId, debit: 0, credit: banco },
      ];
  const sobra = lines.reduce((a, l) => a + l.debit - l.credit, 0);
  if (sobra !== 0) lines.push({ ...base, accountId: p.fxAccountId, debit: sobra < 0 ? -sobra : 0, credit: sobra > 0 ? sobra : 0, description: `Variação cambial ${p.number}` });
  validateJournal(lines);
  return lines;
}

const formatos = new Map<string, Intl.NumberFormat>();

/** Valor em centavos na moeda indicada, no formato brasileiro (US$ 1.234,56). */
export function formatarMoeda(cents: number, moeda: string): string {
  let f = formatos.get(moeda);
  if (!f) {
    f = new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda });
    formatos.set(moeda, f);
  }
  return f.format(cents / 100).replace(/ /g, " ");
}

/**
 * Nota de crédito aplicada numa fatura da mesma moeda: D Clientes (nota, pela cotação da nota) /
 * C Clientes (fatura, pela cotação da fatura); a diferença fecha na variação cambial.
 */
export function alocacaoEmMoeda(p: {
  amount: number;
  taxaNota: number;
  taxaFatura: number;
  receivable: string;
  fxAccountId: string;
  notaId: string;
  faturaId: string;
  contactId: string;
  descricao: string;
}): PostingLine[] {
  exigirCotacao(p.taxaNota);
  exigirCotacao(p.taxaFatura);
  const lines: PostingLine[] = [
    { accountId: p.receivable, debit: emReais(p.amount, p.taxaNota), credit: 0, contactId: p.contactId, documentId: p.notaId, description: p.descricao },
    { accountId: p.receivable, debit: 0, credit: emReais(p.amount, p.taxaFatura), contactId: p.contactId, documentId: p.faturaId, description: p.descricao },
  ];
  const sobra = lines[0].debit - lines[1].credit;
  if (sobra !== 0) lines.push({ accountId: p.fxAccountId, debit: sobra < 0 ? -sobra : 0, credit: sobra > 0 ? sobra : 0, contactId: p.contactId, description: `Variação cambial · ${p.descricao}` });
  validateJournal(lines);
  return lines;
}
