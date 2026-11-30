// Movimento da conta bancária: filtros lidos da URL e o where do Prisma. Funções puras.
import type { Prisma } from "@prisma/client";
import { parseBRL } from "./dinheiro";
import { parseDate } from "./datas";
import { busca } from "@/lib/limites";

export interface FiltroMovimento {
  q: string;
  de: Date | null;
  ate: Date | null;
  min: number | null;
  max: number | null;
  situacao: "" | "conciliada" | "nao-conciliada";
  tipo: "" | "entrada" | "saida";
}

type Params = Record<string, string | string[] | undefined>;
const um = (sp: Params, k: string) => {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** ?q=&de=&ate=&min=&max=&situacao=&tipo=. Valor inválido vira "sem filtro". */
export function lerFiltroMovimento(sp: Params): FiltroMovimento {
  const valor = (k: string) => {
    const v = parseBRL(um(sp, k));
    return v === null || v < 0 ? null : v;
  };
  const situacao = um(sp, "situacao");
  const tipo = um(sp, "tipo");
  return {
    q: busca(sp.q),
    de: parseDate(um(sp, "de")),
    ate: parseDate(um(sp, "ate")),
    min: valor("min"),
    max: valor("max"),
    situacao: situacao === "conciliada" || situacao === "nao-conciliada" ? situacao : "",
    tipo: tipo === "entrada" || tipo === "saida" ? tipo : "",
  };
}

export const temFiltro = (f: FiltroMovimento) => Boolean(f.q || f.de || f.ate || f.min !== null || f.max !== null || f.situacao || f.tipo);

/** Spec 07: pagamento de lote conciliado pelo lote inteiro (a linha do extrato fica no lote, não no lançamento). */
export const LOTE_CONCILIADO: Prisma.JournalWhereInput = { payment: { is: { batch: { is: { statementLineId: { not: null } } } } } };

/** Linhas do razão da conta do banco (entrada = débito no banco, saída = crédito). */
export function filtroMovimento(accountId: string, f: FiltroMovimento): Prisma.JournalLineWhereInput {
  const journal: Prisma.JournalWhereInput = { status: "POSTED" };
  if (f.de || f.ate) journal.date = { ...(f.de ? { gte: f.de } : {}), ...(f.ate ? { lte: f.ate } : {}) };
  if (f.situacao === "conciliada") journal.OR = [{ statementLines: { some: {} } }, LOTE_CONCILIADO];
  if (f.situacao === "nao-conciliada") Object.assign(journal, { statementLines: { none: {} }, NOT: LOTE_CONCILIADO });

  const and: Prisma.JournalLineWhereInput[] = [];
  if (f.q) {
    const c = { contains: f.q };
    and.push({
      OR: [
        { description: c },
        { journal: { narration: c } },
        { journal: { number: c } },
        { contact: { name: c } },
        { journal: { payment: { document: { number: c } } } },
        { journal: { statementLines: { some: { OR: [{ payee: c }, { reference: c }] } } } },
      ],
    });
  }
  const faixa = { ...(f.min !== null ? { gte: f.min } : {}), ...(f.max !== null ? { lte: f.max } : {}) };
  const temFaixa = f.min !== null || f.max !== null;
  if (f.tipo === "entrada") and.push({ debit: temFaixa ? faixa : { gt: 0 } });
  else if (f.tipo === "saida") and.push({ credit: temFaixa ? faixa : { gt: 0 } });
  else if (temFaixa) and.push({ OR: [{ debit: { gt: 0, ...faixa } }, { credit: { gt: 0, ...faixa } }] });

  return { accountId, journal, ...(and.length ? { AND: and } : {}) };
}
