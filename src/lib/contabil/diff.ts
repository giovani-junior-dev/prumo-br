// Diferença entre duas versões de um registro, para a auditoria. Função pura.

export type Diferenca = Record<string, { antes: unknown; depois: unknown }>;

/** Campos que mudam sozinhos e não contam como alteração. */
const IGNORAR = new Set(["updatedAt", "createdAt"]);

/** Datas viram ISO, undefined vira null, listas e objetos são normalizados campo a campo. */
export function normalizar(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(normalizar);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, normalizar(x)]));
  return v;
}

/** Só os campos que mudaram, com o valor antes e depois. `null` de um lado = registro criado ou apagado. */
export function diff(antes: Record<string, unknown> | null | undefined, depois: Record<string, unknown> | null | undefined): Diferenca {
  const a = antes ?? {};
  const b = depois ?? {};
  const out: Diferenca = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (IGNORAR.has(k)) continue;
    const x = normalizar(a[k]);
    const y = normalizar(b[k]);
    if (JSON.stringify(x) !== JSON.stringify(y)) out[k] = { antes: x, depois: y };
  }
  return out;
}
