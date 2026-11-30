// Estoque no banco: todo movimento de quantidade passa por registrarMovimento (fatura, conta a pagar,
// anulação, ajuste, saldo inicial). O ajuste em massa é um documento próprio (AJE) com lançamento no razão.
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { arredondarQtd, custoMedio, efeitoAjuste } from "@/lib/contabil/estoque";
import { registrar } from "@/lib/auditoria";
import { createJournal, exigirPeriodoAberto, nextNumber, voidJournals } from "./razao";
import { lim } from "@/lib/limites";

/** Origem do movimento. CREDIT_NOTE: devolução de venda. VOID: anulação de documento ou de ajuste. */
export type OrigemMovimento = "INVOICE" | "CREDIT_NOTE" | "BILL" | "VOID" | "ADJUSTMENT" | "OPENING";

export interface Movimento {
  itemId: string;
  date: Date;
  /** + entra, − sai. */
  quantity: number;
  sourceType: OrigemMovimento;
  sourceId?: string | null;
  /** Centavos. Sem valor, vale o custo padrão do item (custo médio das entradas, ou o preço de custo). */
  unitCost?: number | null;
  note?: string;
}

/**
 * Grava o movimento e atualiza Item.quantityOnHand na mesma transação.
 * Item sem controle de estoque, ou quantidade zero: não grava nada e devolve null.
 */
export async function registrarMovimento(tx: Tx, m: Movimento) {
  const item = await tx.item.findUnique({ where: { id: m.itemId }, select: { id: true, tracked: true } });
  if (!item?.tracked) return null;
  const quantity = arredondarQtd(m.quantity);
  if (quantity === 0) return null;
  const unitCost = m.unitCost ?? (await custoPadrao(tx, item.id));
  const mov = await tx.stockMovement.create({
    data: { itemId: item.id, date: m.date, quantity, unitCost, sourceType: m.sourceType, sourceId: m.sourceId ?? null, note: m.note ?? "" },
  });
  await tx.item.update({ where: { id: item.id }, data: { quantityOnHand: { increment: quantity } } });
  return mov;
}

/** Custo padrão do item: custo médio das entradas com custo; sem histórico, o preço de custo. */
export async function custoPadrao(tx: Tx, itemId: string): Promise<number> {
  const [item, entradas] = await Promise.all([
    tx.item.findUniqueOrThrow({ where: { id: itemId }, select: { costPrice: true } }),
    tx.stockMovement.findMany({ where: { itemId, quantity: { gt: 0 } }, select: { quantity: true, unitCost: true } }),
  ]);
  return custoMedio(entradas) ?? item.costPrice ?? 0;
}

/** Custo padrão de vários itens de uma vez (grade do ajuste). */
export async function custosPadrao(itens: { id: string; costPrice: number | null }[]): Promise<Map<string, number>> {
  const entradas = await prisma.stockMovement.findMany({ where: { itemId: { in: itens.map((i) => i.id) }, quantity: { gt: 0 } }, select: { itemId: true, quantity: true, unitCost: true } });
  return new Map(itens.map((i) => [i.id, custoMedio(entradas.filter((e) => e.itemId === i.id)) ?? i.costPrice ?? 0]));
}

// ---------- Ajuste de estoque ----------

export const SEQ_AJUSTE = "STOCK_ADJUSTMENT";
export const CONTA_AJUSTES = { code: "6.1.20", name: "Ajustes de estoque" };
const JOURNAL_AJUSTE = "STOCK_ADJUSTMENT";

/** Conta 6.1.20 Ajustes de estoque; cria se faltar (bancos anteriores à spec 06). */
export async function contaAjustes(tx: Tx): Promise<string> {
  const a = await tx.account.findUnique({ where: { code: CONTA_AJUSTES.code } });
  if (a) return a.id;
  const nova = await tx.account.create({ data: { ...CONTA_AJUSTES, type: "EXPENSE", description: "Diferenças de inventário apuradas no ajuste de estoque" } });
  return nova.id;
}

async function contaEstoque(tx: Tx): Promise<string> {
  const a = await tx.account.findUnique({ where: { systemKey: "INVENTORY" } });
  if (!a) throw new Error("Conta do sistema INVENTORY (estoque) não encontrada no plano de contas.");
  return a.id;
}

async function proximoNumeroAjuste(tx: Tx): Promise<string> {
  await tx.sequence.upsert({ where: { type: SEQ_AJUSTE }, create: { type: SEQ_AJUSTE, prefix: "AJE" }, update: {} });
  return nextNumber(tx, SEQ_AJUSTE);
}

const ajusteSchema = z.object({
  id: z.string().max(...lim("id", "Ajuste")).optional(),
  date: z.date({ message: "Informe a data do ajuste." }),
  reason: z.string().trim().max(...lim("motivoAjuste", "Motivo")),
  linhas: z
    .array(
      z.object({
        itemId: z.string().max(...lim("id", "Item")).min(1),
        quantityAfter: z.number().min(0, "Quantidade contada não pode ser negativa."),
        unitCost: z.number().int().min(0, "Custo não pode ser negativo."),
      }),
    )
    .min(1, "Informe a quantidade contada de pelo menos um item."),
});
export type AjusteInput = z.input<typeof ajusteSchema>;

/** Ajuste com as linhas, sem ids das linhas, para a auditoria. */
async function fotoAjuste(tx: Tx, id: string) {
  const a = await tx.stockAdjustment.findUnique({ where: { id }, include: { lines: true } });
  if (!a) return null;
  const { lines, ...rest } = a;
  return { ...rest, lines: lines.map(({ id: _id, adjustmentId: _a, ...l }) => l) };
}

/** Grava o rascunho (novo ou existente) e, com `efetivar`, efetiva na mesma transação. Devolve o id. */
export async function salvarAjuste(input: AjusteInput, efetivar: boolean): Promise<string> {
  const a = ajusteSchema.parse(input);
  const ids = a.linhas.map((l) => l.itemId);
  if (new Set(ids).size !== ids.length) throw new Error("O mesmo item aparece duas vezes no ajuste.");
  return prisma.$transaction(async (tx) => {
    const itens = await tx.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, tracked: true, quantityOnHand: true } });
    const semControle = itens.find((i) => !i.tracked);
    if (itens.length !== ids.length) throw new Error("Item do ajuste não encontrado.");
    if (semControle) throw new Error(`O item ${semControle.code} não tem controle de estoque.`);
    const atual = new Map(itens.map((i) => [i.id, i.quantityOnHand]));
    const before = a.id ? await fotoAjuste(tx, a.id) : null;
    if (a.id && before?.status !== "DRAFT") throw new Error("Só rascunho pode ser alterado.");
    const lines = a.linhas.map((l) => ({ itemId: l.itemId, quantityBefore: atual.get(l.itemId) ?? 0, quantityAfter: l.quantityAfter, unitCost: l.unitCost }));
    let id = a.id;
    if (id) {
      await tx.stockAdjustmentLine.deleteMany({ where: { adjustmentId: id } });
      await tx.stockAdjustment.update({ where: { id }, data: { date: a.date, reason: a.reason, lines: { create: lines } } });
    } else {
      id = (await tx.stockAdjustment.create({ data: { number: await proximoNumeroAjuste(tx), date: a.date, reason: a.reason, lines: { create: lines } } })).id;
    }
    await registrar(tx, { entity: "StockAdjustment", entityId: id, action: before ? "UPDATE" : "CREATE", before, after: await fotoAjuste(tx, id) });
    if (efetivar) await efetivarNaTransacao(tx, id);
    return id;
  });
}

/** Efetiva: a quantidade atual é relida agora; grava os movimentos e o lançamento da diferença. */
async function efetivarNaTransacao(tx: Tx, id: string) {
  const before = await fotoAjuste(tx, id);
  const adj = await tx.stockAdjustment.findUniqueOrThrow({ where: { id }, include: { lines: { include: { item: true } } } });
  if (adj.status !== "DRAFT") throw new Error("Só rascunho pode ser efetivado.");
  await exigirPeriodoAberto(tx, adj.date);
  const contadas = [];
  for (const l of adj.lines) {
    const quantityBefore = l.item.quantityOnHand;
    await tx.stockAdjustmentLine.update({ where: { id: l.id }, data: { quantityBefore } });
    await registrarMovimento(tx, {
      itemId: l.itemId,
      date: adj.date,
      quantity: l.quantityAfter - quantityBefore,
      unitCost: l.unitCost,
      sourceType: "ADJUSTMENT",
      sourceId: adj.id,
      note: `Ajuste ${adj.number}${adj.reason ? ` · ${adj.reason}` : ""}`,
    });
    contadas.push({ quantityBefore, quantityAfter: l.quantityAfter, unitCost: l.unitCost, description: `${l.item.code} · ${l.item.name}` });
  }
  const partidas = efeitoAjuste(contadas, { estoque: await contaEstoque(tx), ajustes: await contaAjustes(tx) });
  const journal = partidas.length
    ? await createJournal(tx, { date: adj.date, narration: `Ajuste de estoque ${adj.number}${adj.reason ? ` · ${adj.reason}` : ""}`, sourceType: JOURNAL_AJUSTE, sourceId: adj.id, lines: partidas })
    : null;
  await tx.stockAdjustment.update({ where: { id }, data: { status: "POSTED", journalId: journal?.id ?? null } });
  await registrar(tx, { entity: "StockAdjustment", entityId: id, action: "STATUS", before, after: await fotoAjuste(tx, id), summary: `Ajuste ${adj.number} efetivado` });
}

export async function efetivarAjuste(id: string) {
  await prisma.$transaction((tx) => efetivarNaTransacao(tx, id));
}

/** Anula o ajuste efetivado: movimentos de volta (origem VOID) e lançamento anulado. */
export async function anularAjuste(id: string) {
  await prisma.$transaction(async (tx) => {
    const before = await fotoAjuste(tx, id);
    const adj = await tx.stockAdjustment.findUniqueOrThrow({ where: { id } });
    if (adj.status !== "POSTED") throw new Error("Só ajuste efetivado pode ser anulado.");
    await voidJournals(tx, { sourceType: JOURNAL_AJUSTE, sourceId: id });
    const movs = await tx.stockMovement.findMany({ where: { sourceType: "ADJUSTMENT", sourceId: id } });
    for (const m of movs) {
      await registrarMovimento(tx, { itemId: m.itemId, date: adj.date, quantity: -m.quantity, unitCost: m.unitCost, sourceType: "VOID", sourceId: id, note: `Anulação do ajuste ${adj.number}` });
    }
    await tx.stockAdjustment.update({ where: { id }, data: { status: "VOIDED" } });
    await registrar(tx, { entity: "StockAdjustment", entityId: id, action: "VOID", before, after: await fotoAjuste(tx, id), summary: `Ajuste ${adj.number} anulado` });
  });
}

/** Exclui rascunho. O número não volta para a sequência. */
export async function excluirAjuste(id: string) {
  await prisma.$transaction(async (tx) => {
    const before = await fotoAjuste(tx, id);
    if (!before) throw new Error("Ajuste não encontrado.");
    if (before.status !== "DRAFT") throw new Error("Só rascunho pode ser excluído; anule o ajuste efetivado.");
    await tx.stockAdjustment.delete({ where: { id } });
    await registrar(tx, { entity: "StockAdjustment", entityId: id, action: "DELETE", before, after: null });
  });
}
