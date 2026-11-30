// Listas: página, tamanho, ordem e direção lidos da URL, com lista permitida. Funções puras.

export const TAMANHOS = [25, 50, 100, 200] as const;
export type Direcao = "asc" | "desc";

export interface Lista {
  pagina: number;
  tamanho: number;
  ordem: string;
  dir: Direcao;
  skip: number;
  take: number;
}

type Params = Record<string, string | string[] | undefined>;
const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Lê ?pagina=&tamanho=&ordem=&dir=. Valor fora do permitido vira o padrão. */
export function lerLista(sp: Params, opts: { ordens: readonly string[]; padrao: string; dirPadrao?: Direcao }): Lista {
  const p = Number.parseInt(um(sp.pagina) ?? "", 10);
  const pagina = Number.isFinite(p) && p >= 1 ? p : 1;
  const t = Number(um(sp.tamanho));
  const tamanho = (TAMANHOS as readonly number[]).includes(t) ? t : TAMANHOS[0];
  const o = um(sp.ordem) ?? "";
  const ordem = opts.ordens.includes(o) ? o : opts.padrao;
  const d = um(sp.dir);
  const dir: Direcao = d === "asc" || d === "desc" ? d : (opts.dirPadrao ?? "desc");
  return { pagina, tamanho, ordem, dir, skip: (pagina - 1) * tamanho, take: tamanho };
}

/** "contact.name" → { contact: { name: dir } } */
function caminho(campo: string, dir: Direcao): Record<string, unknown> {
  return campo
    .split(".")
    .reverse()
    .reduce<unknown>((acc, k) => ({ [k]: acc }), dir) as Record<string, unknown>;
}

/**
 * orderBy do Prisma para a ordem escolhida. O mapa liga a chave da URL a um ou mais campos
 * (com relação por ponto). Sempre desempata por id para a paginação ser estável.
 */
export function orderByDe(mapa: Record<string, string | string[]>, ordem: string, dir: Direcao): Record<string, unknown>[] {
  const campos = mapa[ordem] ?? [];
  return [...(Array.isArray(campos) ? campos : [campos]).map((c) => caminho(c, dir)), { id: dir }];
}

/** URL da lista com alguns parâmetros trocados (undefined remove), mantendo os outros. */
export function hrefLista(base: string, sp: Params, mudar: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const x = um(v);
    if (x !== undefined && x !== "" && !(k in mudar)) q.set(k, x);
  }
  for (const [k, v] of Object.entries(mudar)) if (v !== undefined && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}
