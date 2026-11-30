// Filtro das listas de documentos. A lista e a exportação CSV usam o mesmo where.
import type { Prisma } from "@prisma/client";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import { busca } from "@/lib/limites";

export type ListKind = "INVOICE" | "QUOTE" | "BILL" | "PURCHASE_ORDER";
export type ListTab = { key: string; label: string; where: Prisma.DocumentWhereInput };

export const LIST_KINDS: ListKind[] = ["INVOICE", "QUOTE", "BILL", "PURCHASE_ORDER"];

export const TABS: Record<ListKind, ListTab[]> = {
  INVOICE: [
    { key: "todas", label: "Todas", where: { type: { in: ["INVOICE", "CREDIT_NOTE"] } } },
    { key: "rascunho", label: "Rascunho", where: { type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: "DRAFT" } },
    { key: "aprovacao", label: "Aguardando aprovação", where: { type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: "SUBMITTED" } },
    { key: "pagamento", label: "Aguardando pagamento", where: { type: "INVOICE", status: "AUTHORISED" } },
    { key: "pagas", label: "Pagas", where: { type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: "PAID" } },
    { key: "recorrentes", label: "Recorrentes", where: { type: "INVOICE", recurring: true } },
  ],
  BILL: [
    { key: "todas", label: "Todas", where: { type: "BILL" } },
    { key: "rascunho", label: "Rascunho", where: { type: "BILL", status: "DRAFT" } },
    { key: "aprovacao", label: "Aguardando aprovação", where: { type: "BILL", status: "SUBMITTED" } },
    { key: "pagamento", label: "Aguardando pagamento", where: { type: "BILL", status: "AUTHORISED" } },
    { key: "pagas", label: "Pagas", where: { type: "BILL", status: "PAID" } },
    { key: "recorrentes", label: "Recorrentes", where: { type: "BILL", recurring: true } },
  ],
  QUOTE: [
    { key: "todos", label: "Todos", where: { type: "QUOTE" } },
    { key: "rascunho", label: "Rascunho", where: { type: "QUOTE", status: "DRAFT" } },
    { key: "enviado", label: "Enviado", where: { type: "QUOTE", status: "SENT" } },
    { key: "recusado", label: "Recusado", where: { type: "QUOTE", status: "DECLINED" } },
    { key: "aceito", label: "Aceito", where: { type: "QUOTE", status: "ACCEPTED" } },
    { key: "faturado", label: "Faturado", where: { type: "QUOTE", status: "INVOICED" } },
  ],
  PURCHASE_ORDER: [
    { key: "todos", label: "Todos", where: { type: "PURCHASE_ORDER" } },
    { key: "rascunho", label: "Rascunho", where: { type: "PURCHASE_ORDER", status: "DRAFT" } },
    { key: "aprovacao", label: "Aguardando aprovação", where: { type: "PURCHASE_ORDER", status: "SUBMITTED" } },
    { key: "aprovado", label: "Aprovado", where: { type: "PURCHASE_ORDER", status: "AUTHORISED" } },
    { key: "faturado", label: "Faturado", where: { type: "PURCHASE_ORDER", status: "BILLED" } },
  ],
};

type Params = Record<string, string | undefined>;

/** Listas em que a primeira aba (Todas) esconde os anulados, a não ser com ?anuladas=1. */
const ESCONDE_ANULADAS: ListKind[] = ["INVOICE"];

/**
 * Aba, busca (contato, número, referência ou valor), período por emissão ou vencimento,
 * "só não enviadas" (?naoEnviadas=1) e "incluir anuladas" (?anuladas=1).
 */
export function filtroDocumentos(kind: ListKind, sp: Params): { tab: ListTab; q: string; where: Prisma.DocumentWhereInput } {
  const tab = TABS[kind].find((t) => t.key === sp.aba) ?? TABS[kind][0];
  const q = busca(sp.q);
  const inicio = parseDate(sp.inicio);
  const fim = parseDate(sp.fim);
  const campo = sp.campo === "vencimento" ? "dueDate" : "issueDate";
  const and: Prisma.DocumentWhereInput[] = [tab.where];
  if (q) {
    const cents = parseBRL(q);
    and.push({
      OR: [
        { number: { contains: q } },
        { reference: { contains: q } },
        { contact: { name: { contains: q } } },
        ...(cents && cents > 0 ? [{ total: cents }, { amountDue: cents }] : []),
      ],
    });
  }
  if (inicio) and.push({ [campo]: { gte: inicio } });
  if (fim) and.push({ [campo]: { lte: fim } });
  if (sp.naoEnviadas === "1") and.push({ sentAt: null, status: "AUTHORISED" });
  if (tab === TABS[kind][0] && ESCONDE_ANULADAS.includes(kind) && sp.anuladas !== "1") and.push({ status: { not: "VOIDED" } });
  return { tab, q, where: { AND: and } };
}

/** Link do CSV com os mesmos filtros da lista. */
export function exportHref(kind: ListKind, sp: Params): string {
  const p = new URLSearchParams({ tipo: kind });
  for (const k of ["aba", "q", "inicio", "fim", "campo", "naoEnviadas", "anuladas"]) if (sp[k]) p.set(k, sp[k]!);
  return `/api/exportar/documentos?${p.toString()}`;
}
