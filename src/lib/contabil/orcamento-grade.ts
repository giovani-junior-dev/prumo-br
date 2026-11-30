// Partes do orçamento usadas também no navegador (sem dependências de exportação).

export const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Repete o valor do mês `fromMonth` (1 a 12) nos meses seguintes. */
export function repeatAcross(row: number[], fromMonth: number): number[] {
  const v = row[fromMonth - 1];
  return row.map((x, i) => (i >= fromMonth - 1 ? v : x));
}
