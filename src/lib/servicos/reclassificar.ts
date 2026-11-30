// Localizar e reclassificar (spec 08, C26): troca conta, alíquota ou rastreio de linhas já lançadas.
// Documento: atualiza a linha do documento e refaz o lançamento (relancarDocumento). Manual e banco:
// anula o lançamento e lança outro com a linha trocada (a linha do extrato passa a apontar para ele).
import type { JournalLine, Prisma } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { usuarioAtual } from "@/lib/contexto";
import { checarBloqueio } from "@/lib/contabil/bloqueio";
import type { PostingLine } from "@/lib/contabil/razao";
import { createJournal, nextNumber, voidJournals } from "./razao";
import { relancarDocumento } from "./documentos"; // caminho único com a edição após aprovação (spec 05)

export type OrigemLinha = "fatura" | "conta" | "banco" | "manual";

export const ORIGENS: Record<OrigemLinha, { rotulo: string; tipos: string[] }> = {
  fatura: { rotulo: "Fatura e nota de crédito", tipos: ["INVOICE", "CREDIT_NOTE"] },
  conta: { rotulo: "Conta a pagar", tipos: ["BILL"] },
  banco: { rotulo: "Banco", tipos: ["BANK"] },
  manual: { rotulo: "Lançamento manual", tipos: ["MANUAL"] },
};
const TIPOS = Object.values(ORIGENS).flatMap((o) => o.tipos);
const DOCUMENTOS = ["INVOICE", "CREDIT_NOTE", "BILL"];

export interface FiltroReclassificar {
  accountId?: string;
  taxRateId?: string;
  contactId?: string;
  tracking1Id?: string;
  tracking2Id?: string;
  de?: Date | null;
  ate?: Date | null;
  origem?: OrigemLinha | "";
}

export function filtroReclassificar(f: FiltroReclassificar): Prisma.JournalLineWhereInput {
  return {
    accountId: f.accountId || undefined,
    taxRateId: f.taxRateId || undefined,
    contactId: f.contactId || undefined,
    tracking1Id: f.tracking1Id || undefined,
    tracking2Id: f.tracking2Id || undefined,
    journal: {
      status: "POSTED",
      sourceType: { in: f.origem ? ORIGENS[f.origem].tipos : TIPOS },
      date: f.de || f.ate ? { ...(f.de ? { gte: f.de } : {}), ...(f.ate ? { lte: f.ate } : {}) } : undefined,
    },
  };
}

export function buscarLinhasParaReclassificar(f: FiltroReclassificar, take = 500) {
  return prisma.journalLine.findMany({
    where: filtroReclassificar(f),
    include: { journal: true, account: true, contact: true },
    orderBy: [{ journal: { date: "desc" } }, { id: "asc" }],
    take,
  });
}

export interface Mudanca {
  accountId?: string;
  taxRateId?: string | null;
  tracking1Id?: string | null;
  tracking2Id?: string | null;
}

export interface ResultadoReclassificar {
  alteradas: number;
  recusadas: { lineId: string; motivo: string }[];
}

/** Só os campos que mudam (undefined = não mexe). */
function aplicar<T extends Mudanca>(l: T, m: Mudanca): T {
  return {
    ...l,
    ...(m.accountId !== undefined ? { accountId: m.accountId } : {}),
    ...(m.taxRateId !== undefined ? { taxRateId: m.taxRateId || null } : {}),
    ...(m.tracking1Id !== undefined ? { tracking1Id: m.tracking1Id || null } : {}),
    ...(m.tracking2Id !== undefined ? { tracking2Id: m.tracking2Id || null } : {}),
  };
}

const igual = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

/** Anula o lançamento (manual ou de banco) e lança outro igual, com as linhas escolhidas trocadas. */
async function refazerLancamento(tx: Tx, journalId: string, ids: Set<string>, m: Mudanca) {
  const old = await tx.journal.findUniqueOrThrow({ where: { id: journalId }, include: { lines: true } });
  await voidJournals(tx, { id: old.id });
  const lines: PostingLine[] = old.lines.map((l) => {
    const base: PostingLine = {
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
      description: l.description,
      contactId: l.contactId,
      documentId: l.documentId,
      taxRateId: l.taxRateId,
      projectId: l.projectId,
      tracking1Id: l.tracking1Id,
      tracking2Id: l.tracking2Id,
    };
    return ids.has(l.id) ? aplicar(base, m) : base;
  });
  const novo = await createJournal(tx, {
    date: old.date,
    narration: old.narration,
    sourceType: old.sourceType,
    sourceId: old.sourceId,
    number: old.sourceType === "MANUAL" ? await nextNumber(tx, "JOURNAL") : null,
    lines,
  });
  await tx.statementLine.updateMany({ where: { journalId: old.id }, data: { journalId: novo.id } });
  return novo;
}

/**
 * Reclassifica as linhas numa transação só, com AuditLog "Reclassificado" (antes e depois) por linha.
 * Linha em data bloqueada, de controle ou de origem que não se reclassifica fica de fora, com o motivo.
 */
export async function reclassificar(lineIds: string[], m: Mudanca): Promise<ResultadoReclassificar> {
  if (!lineIds.length) throw new Error("Selecione as linhas.");
  if (m.accountId === undefined && m.taxRateId === undefined && m.tracking1Id === undefined && m.tracking2Id === undefined) throw new Error("Escolha o que trocar.");
  if (m.accountId !== undefined) {
    const destino = await prisma.account.findUnique({ where: { id: m.accountId } });
    if (!destino || destino.archived || destino.systemKey || destino.type === "BANK") throw new Error("Escolha uma conta ativa que não seja de banco nem do sistema.");
  }
  const [linhas, empresa] = await Promise.all([
    prisma.journalLine.findMany({ where: { id: { in: lineIds } }, include: { journal: true, account: true } }),
    prisma.company.findFirst({ select: { lockDate: true, hardLockDate: true } }),
  ]);
  const role = usuarioAtual().role;
  const recusadas: ResultadoReclassificar["recusadas"] = [];
  const porLancamento = new Map<string, typeof linhas>();
  for (const l of linhas) {
    let motivo = "";
    if (l.journal.status !== "POSTED") motivo = "O lançamento não está efetivado.";
    else if (!TIPOS.includes(l.journal.sourceType)) motivo = "Esta origem não é reclassificada aqui.";
    else if (l.account.systemKey || l.account.type === "BANK") motivo = "Linha de controle (banco, clientes, fornecedores ou impostos) não é reclassificada.";
    else if (m.taxRateId !== undefined && DOCUMENTOS.includes(l.journal.sourceType)) motivo = "A alíquota de documento muda o valor do imposto: troque editando o documento.";
    else {
      try {
        if (empresa) checarBloqueio(l.journal.date, empresa, role);
      } catch (e) {
        motivo = e instanceof Error ? e.message : "Período bloqueado.";
      }
    }
    if (motivo) recusadas.push({ lineId: l.id, motivo });
    else porLancamento.set(l.journalId, [...(porLancamento.get(l.journalId) ?? []), l]);
  }
  let alteradas = 0;
  await prisma.$transaction(
    async (tx) => {
      for (const [journalId, ls] of porLancamento) {
        const j = ls[0].journal;
        let novoId: string;
        if (DOCUMENTOS.includes(j.sourceType) && j.sourceId) {
          const docLines = await tx.documentLine.findMany({ where: { documentId: j.sourceId } });
          for (const l of ls) {
            const alvo = docLines.filter(
              (d) => d.accountId === l.accountId && igual(d.taxRateId, l.taxRateId) && igual(d.projectId, l.projectId) && igual(d.tracking1Id, l.tracking1Id) && igual(d.tracking2Id, l.tracking2Id),
            );
            for (const d of alvo) {
              const depois = aplicar({ accountId: d.accountId ?? undefined, tracking1Id: d.tracking1Id, tracking2Id: d.tracking2Id }, { ...m, taxRateId: undefined });
              await tx.documentLine.update({ where: { id: d.id }, data: { accountId: depois.accountId, tracking1Id: depois.tracking1Id, tracking2Id: depois.tracking2Id } });
            }
          }
          novoId = (await relancarDocumento(tx, j.sourceId)).id;
          await tx.history.create({ data: { documentId: j.sourceId, userName: usuarioAtual().userName, action: "Reclassificado", detail: "Lançamento refeito com a nova classificação" } });
        } else {
          novoId = (await refazerLancamento(tx, journalId, new Set(ls.map((l) => l.id)), m)).id;
        }
        for (const l of ls) {
          const antes = foto(l);
          const depois = { ...aplicar(antes, m), journalId: novoId };
          await registrar(tx, { entity: "JournalLine", entityId: l.id, action: "RECLASSIFY", before: antes, after: depois, summary: resumo(l, m) });
          alteradas++;
        }
      }
    },
    { timeout: 60_000 },
  );
  return { alteradas, recusadas };
}

function foto(l: JournalLine) {
  return { journalId: l.journalId, accountId: l.accountId, taxRateId: l.taxRateId, tracking1Id: l.tracking1Id, tracking2Id: l.tracking2Id, debit: l.debit, credit: l.credit, description: l.description, contactId: l.contactId };
}

function resumo(l: JournalLine & { account: { code: string; name: string } }, m: Mudanca) {
  const partes = [];
  if (m.accountId !== undefined) partes.push(`conta ${l.account.code}`);
  if (m.taxRateId !== undefined) partes.push("alíquota");
  if (m.tracking1Id !== undefined || m.tracking2Id !== undefined) partes.push("rastreio");
  return `Reclassificado: ${partes.join(", ")} · ${l.description || "linha"}`;
}
