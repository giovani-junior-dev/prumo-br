// Seções recolhidas da lista de relatórios, guardadas no navegador como JSON.

export const COLLAPSED_KEY = "prumo:relatorios:recolhidas";

export function toggleCollapsed(collapsed: string[], id: string): string[] {
  return collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id];
}

/** Lê o valor salvo; qualquer coisa que não seja lista de textos vira lista vazia. */
export function readCollapsed(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
