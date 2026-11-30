"use server";
// Fluxo de caixa: lançamentos manuais, atualização em massa de datas e exclusões da previsão. Tudo com AuditLog.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import { FREQUENCIES } from "@/lib/contabil/fluxo-projecao";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const PATH = "/relatorios/fluxo-de-caixa";

const itemSchema = z.object({
  description: z.string().max(...lim("descricao", "Descrição")).min(2, "Informe a descrição."),
  date: z.date({ invalid_type_error: "Data inválida." }),
  value: z.number({ invalid_type_error: "Informe o valor." }).int().positive("Informe o valor."),
  kind: z.enum(["IN", "OUT"]),
  recurring: z.boolean(),
  frequency: z.enum(Object.keys(FREQUENCIES) as [keyof typeof FREQUENCIES]).nullable(),
  endDate: z.date().nullable(),
  bankAccountId: z.string().max(...lim("id", "Conta bancária")).nullable(),
});

export const salvarItemFluxo = acao("ESCRITA", async (fd) => {
  const recurring = fd.get("recorrente") === "on";
  const d = itemSchema.parse({
    description: s(fd, "descricao"),
    date: parseDate(s(fd, "data")) ?? undefined,
    value: parseBRL(s(fd, "valor")) ?? undefined,
    kind: s(fd, "tipo"),
    recurring,
    frequency: recurring ? s(fd, "frequencia") || "MENSAL" : null,
    endDate: recurring ? parseDate(s(fd, "fim")) : null,
    bankAccountId: s(fd, "banco") || null,
  });
  const data = { description: d.description, date: d.date, amount: d.kind === "IN" ? d.value : -d.value, recurring: d.recurring, frequency: d.frequency, endDate: d.endDate, bankAccountId: d.bankAccountId };
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.cashflowItem.findUniqueOrThrow({ where: { id } });
      const after = await tx.cashflowItem.update({ where: { id }, data });
      await registrar(tx, { entity: "CashflowItem", entityId: id, action: "UPDATE", before, after });
    } else {
      const after = await tx.cashflowItem.create({ data });
      await registrar(tx, { entity: "CashflowItem", entityId: after.id, action: "CREATE", after, summary: `Fluxo de caixa: ${after.description}` });
    }
  });
  revalidatePath(PATH);
  return { ok: "Item salvo." };
});

export const excluirItemFluxo = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    const before = await tx.cashflowItem.findUniqueOrThrow({ where: { id } });
    await tx.cashflowItem.delete({ where: { id } });
    await registrar(tx, { entity: "CashflowItem", entityId: id, action: "DELETE", before, summary: `Fluxo de caixa: ${before.description} excluído` });
  });
  revalidatePath(PATH);
  return { ok: "Item excluído." };
});

/** Atualização em massa: leva os itens escolhidos para a nova data prevista. */
export const moverItensFluxo = acao("ESCRITA", async (fd) => {
  const ids = [...new Set(fd.getAll("ids").flatMap((v) => String(v).split(",")).map((v) => v.trim()).filter(Boolean))];
  const date = parseDate(s(fd, "data"));
  if (!ids.length) return { error: "Escolha pelo menos um item." };
  if (!date) return { error: "Informe a nova data." };
  const count = await prisma.$transaction(async (tx) => {
    const items = await tx.cashflowItem.findMany({ where: { id: { in: ids } } });
    for (const before of items) {
      const after = await tx.cashflowItem.update({ where: { id: before.id }, data: { date } });
      await registrar(tx, { entity: "CashflowItem", entityId: before.id, action: "UPDATE", before, after });
    }
    return items.length;
  });
  revalidatePath(PATH);
  return { ok: `${count} ${count === 1 ? "item movido" : "itens movidos"}.` };
});

/** Liga e desliga um contato ou conta na lista de exclusões da previsão. */
export const alternarExclusaoFluxo = acao("ESCRITA", async (fd) => {
  const kind = z.enum(["CONTACT", "ACCOUNT"]).parse(s(fd, "tipo"));
  const refId = z.string().max(...lim("id", "Contato ou conta")).min(1, "Escolha o contato ou a conta.").parse(s(fd, "ref"));
  const removed = await prisma.$transaction(async (tx) => {
    const cur = await tx.cashflowExclusion.findUnique({ where: { kind_refId: { kind, refId } } });
    if (cur) {
      await tx.cashflowExclusion.delete({ where: { id: cur.id } });
      await registrar(tx, { entity: "CashflowExclusion", entityId: cur.id, action: "DELETE", before: cur, summary: "Voltou para a previsão do fluxo" });
    } else {
      const after = await tx.cashflowExclusion.create({ data: { kind, refId } });
      await registrar(tx, { entity: "CashflowExclusion", entityId: after.id, action: "CREATE", after, summary: "Tirado da previsão do fluxo" });
    }
    return !!cur;
  });
  revalidatePath(PATH);
  return { ok: removed ? "Voltou para a previsão." : "Fora da previsão." };
});
