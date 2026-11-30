// Fluxo de caixa: quais contas bancárias entram na projeção.

/** Lê `?contas=` da URL: lista separada por vírgula ou parâmetro repetido. Vazio significa todas. */
export function parseContas(raw: string | string[] | undefined): string[] {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
}
