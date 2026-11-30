// Cobrança [V08, V09]: extrato do cliente com saldo corrente e regra do lembrete, sem banco.
import { addDays, dateOnly, diffDays } from "./datas";

export interface MovimentoExtrato {
  data: Date;
  numero: string;
  descricao: string;
  /** Centavos com sinal: positivo aumenta o que o cliente deve (fatura), negativo diminui (pagamento, nota). */
  valor: number;
}

export interface LinhaExtrato extends MovimentoExtrato {
  saldo: number;
}

export interface Extrato {
  saldoInicial: number;
  linhas: LinhaExtrato[];
  saldoFinal: number;
}

/**
 * Extrato de atividade no período: saldo antes de `inicio`, movimentos de `inicio` a `fim`
 * (por data, mantendo a ordem de entrada no mesmo dia) com saldo corrente, e saldo final.
 * Movimentos depois de `fim` ficam de fora.
 */
export function montarExtrato(movimentos: MovimentoExtrato[], inicio: Date, fim: Date): Extrato {
  const ini = dateOnly(inicio).getTime();
  const end = dateOnly(fim).getTime();
  const ordenados = movimentos.map((m, i) => ({ m, i, t: dateOnly(m.data).getTime() })).sort((a, b) => a.t - b.t || a.i - b.i);
  let saldo = 0;
  for (const { m, t } of ordenados) if (t < ini) saldo += m.valor;
  const saldoInicial = saldo;
  const linhas: LinhaExtrato[] = [];
  for (const { m, t } of ordenados) {
    if (t < ini || t > end) continue;
    saldo += m.valor;
    linhas.push({ ...m, saldo });
  }
  return { saldoInicial, linhas, saldoFinal: saldo };
}

/** Quantos dias depois da data do lembrete ele ainda sai, se não saiu no dia (servidor parado, por exemplo). */
export const TOLERANCIA_LEMBRETE = 3;

/**
 * O lembrete da regra (`dias` em relação ao vencimento; negativo = antes) vale hoje? Vale no dia
 * certo e, se atrasou, até 3 dias depois. Quem garante que não sai duas vezes é o ReminderLog.
 */
export function lembreteDevido(vencimento: Date, dias: number, hoje: Date): boolean {
  const atraso = diffDays(hoje, addDays(dateOnly(vencimento), dias));
  return atraso >= 0 && atraso <= TOLERANCIA_LEMBRETE;
}
