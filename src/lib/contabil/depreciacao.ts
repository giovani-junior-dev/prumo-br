// Depreciação do ativo imobilizado. Funções puras, valores em centavos (Int).
// Toda conta parte da depreciação acumulada até uma data: o valor de um período é a
// diferença entre o acumulado no fim e o acumulado no dia anterior ao começo. Assim o
// arredondamento nunca se acumula e o último período sempre fecha exato.

import { addDays, dateOnly, endOfMonth } from "./datas";
import { validateJournal, type PostingLine } from "./razao";

export const METODOS = ["NONE", "STRAIGHT_LINE", "DECLINING_150", "DECLINING_200", "FULL_PURCHASE"] as const;
export type Metodo = (typeof METODOS)[number];

export const RATEIOS = ["FULL_MONTH", "ACTUAL_DAYS"] as const;
export type Rateio = (typeof RATEIOS)[number];

export interface AtivoCalculo {
  custo: number;
  residual: number;
  inicio: Date;
  metodo: Metodo;
  /** Percentual ao ano, ex.: 20 = 20% a.a. */
  taxaAnual?: number | null;
  vidaMeses?: number | null;
  rateio: Rateio;
}

const EPS = 1e-9;

const indiceMes = (x: Date) => x.getUTCFullYear() * 12 + x.getUTCMonth();
const diasNoMes = (x: Date) => new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();

/**
 * Meses de depreciação do início até `ate` (inclusive).
 * Mês cheio: cada mês tocado conta inteiro. Dias corridos: o mês conta pela fração de dias.
 */
export function mesesDecorridos(inicio: Date, ate: Date, rateio: Rateio): number {
  const i = dateOnly(inicio);
  const a = dateOnly(ate);
  if (a < i) return 0;
  const meses = indiceMes(a) - indiceMes(i);
  if (rateio === "FULL_MONTH") return meses + 1;
  if (meses === 0) return (a.getUTCDate() - i.getUTCDate() + 1) / diasNoMes(i);
  const primeiro = (diasNoMes(i) - i.getUTCDate() + 1) / diasNoMes(i);
  const ultimo = a.getUTCDate() / diasNoMes(a);
  return primeiro + (meses - 1) + ultimo;
}

export function depreciavel(a: Pick<AtivoCalculo, "custo" | "residual">): number {
  return Math.max(0, a.custo - a.residual);
}

function exigirVidaOuTaxa(a: AtivoCalculo) {
  if (!a.vidaMeses && !a.taxaAnual) throw new Error("Informe a vida útil ou taxa anual de depreciação.");
}

function linhaReta(a: AtivoCalculo, meses: number): number {
  exigirVidaOuTaxa(a);
  const base = depreciavel(a);
  if (a.vidaMeses) {
    if (meses >= a.vidaMeses - EPS) return base;
    const mensal = Math.round(base / a.vidaMeses);
    return Math.min(base, Math.round(mensal * meses));
  }
  const mensal = Math.round((a.custo * (a.taxaAnual ?? 0)) / 100 / 12);
  return Math.min(base, Math.round(mensal * meses));
}

/**
 * Saldo decrescente: a cada ano de uso, valor contábil do começo do ano × (taxa linear × fator).
 * Dentro do ano, o valor do ano é repartido pelos meses. Nunca passa do depreciável.
 */
function saldoDecrescente(a: AtivoCalculo, meses: number, fator: number): number {
  exigirVidaOuTaxa(a);
  const base = depreciavel(a);
  const taxa = Math.min(1, (a.taxaAnual ? a.taxaAnual / 100 : 12 / a.vidaMeses!) * fator);
  const anos = Math.floor(meses / 12 + EPS);
  let acumulada = 0;
  let contabil = a.custo;
  for (let ano = 0; ano < anos && acumulada < base; ano++) {
    const valor = Math.round(contabil * taxa);
    acumulada += valor;
    contabil -= valor;
  }
  const resto = Math.max(0, meses - anos * 12);
  acumulada += Math.round((contabil * taxa * resto) / 12);
  return Math.min(base, acumulada);
}

/** Depreciação acumulada do início até `ate` (inclusive). */
export function acumuladaAte(a: AtivoCalculo, ate: Date): number {
  const meses = mesesDecorridos(a.inicio, ate, a.rateio);
  if (meses <= 0) return 0;
  switch (a.metodo) {
    case "NONE":
      return 0;
    case "STRAIGHT_LINE":
      return linhaReta(a, meses);
    case "DECLINING_150":
      return saldoDecrescente(a, meses, 1.5);
    case "DECLINING_200":
      return saldoDecrescente(a, meses, 2);
    case "FULL_PURCHASE":
      return depreciavel(a);
  }
}

/** Valor da depreciação no período de `de` até `ate` (inclusive), em centavos. */
export function depreciar(a: AtivoCalculo, de: Date, ate: Date): number {
  if (dateOnly(ate) < dateOnly(de)) return 0;
  return acumuladaAte(a, ate) - acumuladaAte(a, addDays(dateOnly(de), -1));
}

export interface LinhaCronograma {
  /** Fim do mês, ou a data pedida no último mês. */
  mes: Date;
  valor: number;
  acumulada: number;
  valorContabil: number;
}

/** Cronograma mês a mês, do mês de início até `ate`. */
export function cronograma(a: AtivoCalculo, ate: Date): LinhaCronograma[] {
  const fim = dateOnly(ate);
  const linhas: LinhaCronograma[] = [];
  if (fim < dateOnly(a.inicio)) return linhas;
  let anterior = 0;
  for (let mes = endOfMonth(a.inicio); ; mes = endOfMonth(addDays(mes, 1))) {
    const corte = mes < fim ? mes : fim;
    const acumulada = acumuladaAte(a, corte);
    linhas.push({ mes: corte, valor: acumulada - anterior, acumulada, valorContabil: a.custo - acumulada });
    anterior = acumulada;
    if (corte >= fim) return linhas;
  }
}

export interface ContasBaixa {
  imobilizado: string;
  acumulada: string;
  banco?: string | null;
  ganho: string;
  perda: string;
}

/**
 * Baixa ou venda: D Depreciação acumulada, D Banco (preço), C Imobilizado (custo),
 * e a diferença em ganho (crédito) ou perda (débito). Ganho/perda = preço − valor contábil.
 */
export function baixa(b: { custo: number; acumulada: number; preco: number; contas: ContasBaixa; descricao?: string }): {
  linhas: PostingLine[];
  ganhoPerda: number;
} {
  if (b.preco < 0) throw new Error("O preço de venda não pode ser negativo.");
  if (b.preco > 0 && !b.contas.banco) throw new Error("Escolha a conta bancária que recebeu a venda.");
  const description = b.descricao ?? "";
  const ganhoPerda = b.preco - (b.custo - b.acumulada);
  const linhas: PostingLine[] = [{ accountId: b.contas.acumulada, debit: b.acumulada, credit: 0, description }];
  if (b.preco > 0) linhas.push({ accountId: b.contas.banco!, debit: b.preco, credit: 0, description });
  linhas.push({ accountId: b.contas.imobilizado, debit: 0, credit: b.custo, description });
  if (ganhoPerda > 0) linhas.push({ accountId: b.contas.ganho, debit: 0, credit: ganhoPerda, description });
  if (ganhoPerda < 0) linhas.push({ accountId: b.contas.perda, debit: -ganhoPerda, credit: 0, description });
  const ativas = linhas.filter((l) => l.debit || l.credit);
  validateJournal(ativas);
  return { linhas: ativas, ganhoPerda };
}

export interface EntradaRodada {
  numero: string;
  contaDespesa: string;
  contaAcumulada: string;
  valor: number;
}

/** Um lançamento por rodada: D despesa / C acumulada, somados por par de contas, com os ativos na descrição. */
export function lancamentoDepreciacao(entradas: EntradaRodada[]): PostingLine[] {
  const grupos = new Map<string, { despesa: string; acumulada: string; valor: number; numeros: string[] }>();
  for (const e of entradas) {
    if (e.valor <= 0) continue;
    const chave = `${e.contaDespesa}|${e.contaAcumulada}`;
    const g = grupos.get(chave) ?? { despesa: e.contaDespesa, acumulada: e.contaAcumulada, valor: 0, numeros: [] };
    g.valor += e.valor;
    g.numeros.push(e.numero);
    grupos.set(chave, g);
  }
  return [...grupos.values()].flatMap((g) => {
    const description = `Depreciação ${g.numeros.join(", ")}`;
    return [
      { accountId: g.despesa, debit: g.valor, credit: 0, description },
      { accountId: g.acumulada, debit: 0, credit: g.valor, description },
    ];
  });
}
