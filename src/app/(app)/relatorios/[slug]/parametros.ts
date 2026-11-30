import { prisma } from "@/lib/db";

/**
 * Parâmetro repetido na URL (?data=a&data=b) chega como lista; os relatórios leem texto.
 * Fica o primeiro valor, como o URLSearchParams.get faz (spec 14, R37).
 */
export function parametrosSimples(sp: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const x = Array.isArray(v) ? v[0] : v;
    if (x !== undefined) out[k] = x;
  }
  return out;
}

/** Relatórios que abrem um registro pelo id da URL: qual parâmetro e como conferir que ele existe. */
const REGISTRO: Record<string, { param: string; existe: (id: string) => Promise<unknown> }> = {
  razao: { param: "conta", existe: (id) => prisma.account.findUnique({ where: { id }, select: { id: true } }) },
  "projeto-detalhes": { param: "projeto", existe: (id) => prisma.project.findUnique({ where: { id }, select: { id: true } }) },
};

/** Revisão da spec 14 (F2): id que não existe vira página de não encontrado, não erro do relatório. */
export async function registroDoRelatorioExiste(slug: string, sp: Record<string, string>): Promise<boolean> {
  const r = REGISTRO[slug];
  const id = r && sp[r.param];
  return !id || !!(await r.existe(id));
}
