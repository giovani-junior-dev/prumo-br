// Recorrência (faturas e contas a pagar da spec 05, lançamentos manuais da spec 08): próxima data
// por frequência, sem banco. Uma implementação só para as duas specs.
import { addDays } from "./datas";

export type Frequencia = "SEMANAL" | "MENSAL" | "BIMESTRAL" | "TRIMESTRAL" | "SEMESTRAL" | "ANUAL";

/** Frequências e rótulos, na ordem da tela. */
export const FREQUENCIAS: Record<Frequencia, string> = {
  SEMANAL: "Semanal",
  MENSAL: "Mensal",
  BIMESTRAL: "Bimestral",
  TRIMESTRAL: "Trimestral",
  SEMESTRAL: "Semestral",
  ANUAL: "Anual",
};
export const LISTA_FREQUENCIAS = Object.keys(FREQUENCIAS) as Frequencia[];
export const ROTULO_FREQUENCIA = FREQUENCIAS;

const MESES: Record<Exclude<Frequencia, "SEMANAL">, number> = { MENSAL: 1, BIMESTRAL: 2, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 };

/** Ação aplicada a cada documento gerado (spec 05). */
export const ACOES_RECORRENCIA = ["DRAFT", "APPROVE", "APPROVE_SEND"] as const;
export type AcaoRecorrencia = (typeof ACOES_RECORRENCIA)[number];
export const ROTULO_ACAO_RECORRENCIA: Record<AcaoRecorrencia, string> = { DRAFT: "Gerar rascunho", APPROVE: "Aprovar", APPROVE_SEND: "Aprovar e enviar" };

export function ehFrequencia(f: string | null | undefined): f is Frequencia {
  return !!f && f in FREQUENCIAS;
}

const ultimoDia = (ano: number, mes: number) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();

/**
 * Próxima data da recorrência, ao meio-dia UTC.
 * - Sem `dia`: mesmo dia do mês, limitado ao último dia; se a data já é o último dia do mês, a
 *   próxima também é (31/01 → 28/02 → 31/03; 30/04 → 31/05).
 * - Com `dia` (o dia da primeira emissão, como na fatura recorrente): o mês que não tem esse dia cai
 *   no último dia, e o seguinte volta para o dia de referência (30/01 → 28/02 → 30/03). Dia 31 ou
 *   "ULTIMO" é sempre o último dia do mês.
 */
export function proximaData(data: Date, freq: Frequencia, dia?: number | "ULTIMO"): Date {
  if (freq === "SEMANAL") return addDays(data, 7);
  const n = MESES[freq as keyof typeof MESES];
  if (!n) throw new Error(`Frequência desconhecida: ${freq}.`);
  const a = data.getUTCFullYear();
  const m = data.getUTCMonth();
  const d = data.getUTCDate();
  const alvo = new Date(Date.UTC(a, m + n, 1, 12));
  const fim = ultimoDia(alvo.getUTCFullYear(), alvo.getUTCMonth());
  const ref = dia === "ULTIMO" ? 31 : (dia ?? (d === ultimoDia(a, m) ? 31 : d));
  alvo.setUTCDate(Math.min(ref, fim));
  return alvo;
}

/**
 * Datas de emissão devidas até `hoje` (inclusive), a partir de `proxima`, uma por período,
 * sem passar de `fim`. Devolve também a próxima data depois delas.
 */
export function datasDevidas(proxima: Date, freq: Frequencia, hoje: Date, opts: { fim?: Date | null; dia?: number; limite?: number } = {}): { datas: Date[]; proxima: Date } {
  const datas: Date[] = [];
  let d = proxima;
  const limite = opts.limite ?? 120;
  while (d.getTime() <= hoje.getTime() && (!opts.fim || d.getTime() <= opts.fim.getTime()) && datas.length < limite) {
    datas.push(d);
    d = proximaData(d, freq, opts.dia);
  }
  return { datas, proxima: d };
}
