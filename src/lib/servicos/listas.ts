// Leitura de visões salvas e preferências de lista (colunas) no banco.
import { prisma } from "@/lib/db";

/** Visões da lista: as do usuário e as compartilhadas pelos outros. */
export function visoesDe(userId: string, list: string) {
  return prisma.savedView.findMany({ where: { list, OR: [{ userId }, { shared: true }] }, orderBy: [{ name: "asc" }, { createdAt: "asc" }] });
}

export const chaveColunas = (lista: string) => `colunas:${lista}`;

/** Colunas visíveis salvas pelo usuário, ou o padrão da lista. */
export async function lerColunas(userId: string, lista: string, padrao: string[]): Promise<string[]> {
  const p = await prisma.userPreference.findUnique({ where: { userId_key: { userId, key: chaveColunas(lista) } } });
  if (!p) return padrao;
  try {
    const v = JSON.parse(p.value);
    return Array.isArray(v) ? v.map(String) : padrao;
  } catch {
    return padrao;
  }
}

/** Tira da query o que não faz parte da visão (a página atual). */
export function limparQuery(query: string): string {
  const q = new URLSearchParams(query.replace(/^\?/, ""));
  q.delete("pagina");
  return q.toString();
}
