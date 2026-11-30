// Consulta das listas de documentos com paginação e ordenação reais (no banco).
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { filtroDocumentos, type ListKind } from "./filtro";
import { lerLista, orderByDe } from "@/lib/listas";

/** Chave da URL (?ordem=) → campo(s) do documento. */
export const ORDENS_DOCUMENTOS: Record<string, string | string[]> = {
  numero: "number",
  contato: "contact.name",
  emissao: ["issueDate", "number"],
  vencimento: "dueDate",
  total: "total",
  devido: "amountDue",
  status: "status",
};

type Params = Record<string, string | undefined>;

export async function consultarDocumentos(kind: ListKind, sp: Params) {
  const { tab, q, where } = filtroDocumentos(kind, sp);
  const lista = lerLista(sp, { ordens: Object.keys(ORDENS_DOCUMENTOS), padrao: "emissao" });
  const [docs, total, somas, creditos] = await Promise.all([
    prisma.document.findMany({
      where,
      include: { contact: true, project: { select: { id: true, name: true } } },
      orderBy: orderByDe(ORDENS_DOCUMENTOS, lista.ordem, lista.dir) as Prisma.DocumentOrderByWithRelationInput[],
      skip: lista.skip,
      take: lista.take,
    }),
    prisma.document.count({ where }),
    prisma.document.aggregate({ where, _sum: { total: true, amountDue: true } }),
    prisma.document.aggregate({ where: { AND: [where, { type: "CREDIT_NOTE" }] }, _sum: { amountDue: true } }),
  ]);
  // Nota de crédito reduz o devido da lista de faturas.
  const somaDevido = (somas._sum.amountDue ?? 0) - 2 * (creditos._sum.amountDue ?? 0);
  return { tab, q, lista, docs, total, somaTotal: somas._sum.total ?? 0, somaDevido };
}
