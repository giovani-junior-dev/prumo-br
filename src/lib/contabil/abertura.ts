// Saldos de abertura (spec 03, S11). Função pura: monta o lançamento de conversão a partir dos
// saldos digitados por conta de balanço; a diferença entre débitos e créditos vai para a conta
// 3.9.99 Ajuste de abertura.
import { validateJournal, type PostingLine } from "./razao";

export interface SaldoAbertura {
  accountId: string;
  debit: number;
  credit: number;
}

const BALANCO = ["BANK", "CURRENT_ASSET", "FIXED_ASSET", "CURRENT_LIABILITY", "LONG_TERM_LIABILITY", "EQUITY"];

/** Conta de balanço (ativo, passivo, patrimônio): é a que tem saldo de abertura. */
export function contaDeBalanco(type: string): boolean {
  return BALANCO.includes(type);
}

/** Linhas do lançamento de abertura: uma por conta com saldo (líquido) e o ajuste que fecha. Vazio quando nada foi informado. */
export function montarAbertura(saldos: SaldoAbertura[], contaAjuste: string): PostingLine[] {
  const linhas: PostingLine[] = [];
  for (const s of saldos) {
    const liquido = s.debit - s.credit;
    if (liquido === 0) continue;
    linhas.push({ accountId: s.accountId, debit: liquido > 0 ? liquido : 0, credit: liquido < 0 ? -liquido : 0, description: "Saldo de abertura" });
  }
  if (!linhas.length) return [];
  const diferenca = linhas.reduce((a, l) => a + l.debit - l.credit, 0);
  if (diferenca !== 0) linhas.push({ accountId: contaAjuste, debit: diferenca < 0 ? -diferenca : 0, credit: diferenca > 0 ? diferenca : 0, description: "Ajuste de abertura" });
  validateJournal(linhas);
  return linhas;
}
