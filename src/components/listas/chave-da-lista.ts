type Params = Record<string, string | string[] | undefined>;

/**
 * Chave do componente cliente da lista (tabela com seleção em massa) para a consulta da URL.
 * No Next 16 trocar página, aba, filtro ou ordem só muda os searchParams e o componente seguiria
 * montado com a seleção da consulta anterior. Com a chave, cada consulta começa sem seleção;
 * a mesma consulta (ação em massa que revalida) mantém o componente e a mensagem.
 */
export function chaveDaLista(sp: Params): string {
  return Object.entries(sp)
    .flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).filter((x) => x !== undefined && x !== "").map((x) => `${k}=${x}`))
    .sort()
    .join("&");
}
