// Prévia do editor de regra bancária (spec 14, R32): linhas não conciliadas, as mais recentes primeiro.

export const LINHAS_PREVIA = 10;

/** As linhas do banco escolhido no editor; sem banco (regra para todos), as mais recentes de todos. */
export function previaDoBanco<T extends { bankAccountId: string }>(linhas: T[], bankAccountId: string): T[] {
  return (bankAccountId ? linhas.filter((l) => l.bankAccountId === bankAccountId) : linhas).slice(0, LINHAS_PREVIA);
}
