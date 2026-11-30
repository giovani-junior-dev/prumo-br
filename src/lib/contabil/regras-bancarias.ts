// Regras bancárias: condições sobre a linha do extrato e rateio do valor em várias contas.
// Funções puras; o serviço (src/lib/servicos/regras-bancarias.ts) grava e concilia.
import { parseBRL } from "./dinheiro";
import { validateJournal, type PostingLine } from "./razao";

export type CampoCondicao = "favorecido" | "descricao" | "referencia" | "valor";
export type OperadorCondicao = "contem" | "igual" | "comeca" | "maior" | "menor" | "entre";

export interface Condicao {
  campo: CampoCondicao;
  op: OperadorCondicao;
  valor: string;
  valor2?: string;
}

export interface LinhaRateio {
  accountId: string;
  taxRateId?: string | null;
  tracking1Id?: string | null;
  tracking2Id?: string | null;
  descricao: string;
  /** Valor fixo em centavos. */
  fixo?: number | null;
  /** Percentual do que sobra depois dos fixos. */
  percentual?: number | null;
}

export type TipoRegra = "SPEND" | "RECEIVE" | "TRANSFER";

export interface RegraBancaria {
  id: string;
  name: string;
  kind: TipoRegra;
  bankAccountId: string | null;
  matchMode: "ALL" | "ANY";
  conditions: Condicao[];
  contactId: string | null;
  reference: string;
  lines: LinhaRateio[];
  transferBankAccountId: string | null;
  position: number;
  active: boolean;
}

export interface LinhaExtratoRegra {
  bankAccountId: string;
  payee: string;
  description: string;
  reference: string;
  amount: number;
}

export class RegraInvalida extends Error {}

export const CAMPOS: Record<CampoCondicao, string> = { favorecido: "Favorecido", descricao: "Descrição", referencia: "Referência", valor: "Valor" };
export const OPERADORES: Record<OperadorCondicao, string> = { contem: "contém", igual: "é igual a", comeca: "começa com", maior: "maior que", menor: "menor que", entre: "entre" };
export const TIPOS_REGRA: Record<TipoRegra, string> = { SPEND: "Pagamento (saída)", RECEIVE: "Recebimento (entrada)", TRANSFER: "Transferência" };

/** Minúsculas, sem acento, espaços simples. */
export const normalizarTexto = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function texto(l: LinhaExtratoRegra, campo: CampoCondicao) {
  return normalizarTexto(campo === "favorecido" ? l.payee : campo === "descricao" ? l.description : l.reference);
}

function condicaoCasa(l: LinhaExtratoRegra, c: Condicao): boolean {
  if (c.campo === "valor") {
    const v = Math.abs(l.amount);
    const a = parseBRL(c.valor);
    if (a === null) return false;
    if (c.op === "igual") return v === a;
    if (c.op === "maior") return v > a;
    if (c.op === "menor") return v < a;
    if (c.op === "entre") {
      const b = parseBRL(c.valor2 ?? "");
      if (b === null) return false;
      return v >= Math.min(a, b) && v <= Math.max(a, b);
    }
    return false;
  }
  const t = texto(l, c.campo);
  const alvo = normalizarTexto(c.valor);
  if (!alvo) return false;
  if (c.op === "contem") return t.includes(alvo);
  if (c.op === "igual") return t === alvo;
  if (c.op === "comeca") return t.startsWith(alvo);
  return false;
}

/** A regra vale para a linha? Tipo (saída/entrada), conta e condições ("todas" ou "qualquer"). */
export function regraCasa(l: LinhaExtratoRegra, r: RegraBancaria): boolean {
  if (r.kind === "SPEND" && l.amount >= 0) return false;
  if (r.kind === "RECEIVE" && l.amount <= 0) return false;
  if (r.bankAccountId && r.bankAccountId !== l.bankAccountId) return false;
  if (!r.conditions.length) return false;
  return r.matchMode === "ANY" ? r.conditions.some((c) => condicaoCasa(l, c)) : r.conditions.every((c) => condicaoCasa(l, c));
}

/** Primeira regra ativa, pela posição, que casa com a linha. */
export function aplicarRegras<R extends RegraBancaria>(l: LinhaExtratoRegra, regras: R[]): R | null {
  return [...regras].filter((r) => r.active).sort((a, b) => a.position - b.position).find((r) => regraCasa(l, r)) ?? null;
}

/**
 * Divide o valor (centavos, positivo) entre as linhas: primeiro as de valor fixo, o resto pelos percentuais.
 * A última linha percentual leva a sobra do arredondamento, para a soma bater com o valor.
 */
export function ratear<L extends LinhaRateio>(valor: number, linhas: L[]): (L & { valor: number })[] {
  if (!linhas.length) throw new RegraInvalida("Inclua pelo menos uma linha no rateio.");
  const fixos = linhas.reduce((s, l) => s + (l.fixo ?? 0), 0);
  const pcts = linhas.filter((l) => !l.fixo);
  if (fixos > valor) throw new RegraInvalida("Os valores fixos passam do valor da linha do extrato.");
  const resto = valor - fixos;
  if (!pcts.length) {
    if (resto !== 0) throw new RegraInvalida("O rateio não fecha com o valor da linha do extrato.");
    return linhas.map((l) => ({ ...l, valor: l.fixo ?? 0 }));
  }
  const soma = pcts.reduce((s, l) => s + (l.percentual ?? 0), 0);
  if (Math.abs(soma - 100) > 0.0001) throw new RegraInvalida("Os percentuais do rateio precisam somar 100%.");
  const ultima = pcts[pcts.length - 1];
  let usado = 0;
  const valores = new Map<L, number>();
  for (const l of pcts) {
    if (l === ultima) continue;
    const v = Math.round((resto * (l.percentual ?? 0)) / 100);
    valores.set(l, v);
    usado += v;
  }
  valores.set(ultima, resto - usado);
  return linhas.map((l) => ({ ...l, valor: l.fixo ? l.fixo : valores.get(l)! }));
}

/** Referência da regra com {favorecido} e {descricao} trocados pelos dados da linha. */
export function montarReferencia(modelo: string, l: LinhaExtratoRegra): string {
  return modelo.replaceAll("{favorecido}", l.payee).replaceAll("{descricao}", l.description).replaceAll("{referencia}", l.reference).trim();
}

export interface ParteLancamento {
  accountId: string;
  valor: number;
  taxAmount: number;
  taxRateId?: string | null;
  tracking1Id?: string | null;
  tracking2Id?: string | null;
  descricao: string;
}

/**
 * Lançamento da linha do extrato rateada: recebido = D Banco / C contas (+ C imposto);
 * pago = D contas (+ D imposto) / C Banco. Imposto incluso no valor de cada parte.
 */
export function lancamentoDoRateio(t: { amount: number; bankAccountId: string; taxAccountId: string; contactId?: string | null; descricao: string; partes: ParteLancamento[] }): PostingLine[] {
  const abs = Math.abs(t.amount);
  const entrada = t.amount >= 0;
  const lado = (v: number) => (entrada ? { debit: 0, credit: v } : { debit: v, credit: 0 });
  const base = { contactId: t.contactId ?? null };
  const out: PostingLine[] = [{ ...base, accountId: t.bankAccountId, ...(entrada ? { debit: abs, credit: 0 } : { debit: 0, credit: abs }), description: t.descricao }];
  for (const p of t.partes) {
    out.push({ ...base, accountId: p.accountId, ...lado(p.valor - p.taxAmount), taxRateId: p.taxRateId ?? null, tracking1Id: p.tracking1Id ?? null, tracking2Id: p.tracking2Id ?? null, description: p.descricao || t.descricao });
    if (p.taxAmount) out.push({ ...base, accountId: t.taxAccountId, ...lado(p.taxAmount), taxRateId: p.taxRateId ?? null, description: `Impostos · ${p.descricao || t.descricao}` });
  }
  validateJournal(out);
  return out;
}
