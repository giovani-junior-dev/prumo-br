"use server";
// Orçamento: criar, preencher do realizado, salvar a grade, importar CSV e mudar a situação. Tudo com AuditLog.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";
import { fillFromActual, parseBudgetCsv, type MonthGrid } from "@/lib/contabil/orcamento";
import { actualForYear, budgetAccounts, saveBudgetGrid } from "@/lib/servicos/relatorios/orcamento";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const touch = (id?: string) => {
  revalidatePath("/relatorios/orcamentos");
  if (id) revalidatePath(`/relatorios/orcamentos/${id}`);
};

export const criarOrcamento = acao("ESCRITA", async (fd) => {
  const name = z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome do orçamento.").parse(s(fd, "nome"));
  const year = z.coerce.number({ invalid_type_error: "Ano inválido." }).int().min(2000, "Ano inválido.").max(2100, "Ano inválido.").parse(s(fd, "ano"));
  await prisma.$transaction(async (tx) => {
    const b = await tx.budget.create({ data: { name, year, tracking1Id: s(fd, "rastreio1") || null, tracking2Id: s(fd, "rastreio2") || null } });
    await registrar(tx, { entity: "Budget", entityId: b.id, action: "CREATE", after: b, summary: `Orçamento ${name} (${year})` });
  });
  touch();
  return { ok: "Orçamento criado." };
});

/** Preenche a grade com o realizado do ano anterior ao do orçamento, com ajuste percentual. */
export const preencherOrcamento = acao("ESCRITA", async (fd) => {
  const b = await prisma.budget.findUniqueOrThrow({ where: { id: s(fd, "id") } });
  const pct = z.coerce.number({ invalid_type_error: "Ajuste inválido." }).min(-100, "Ajuste inválido.").max(1000, "Ajuste inválido.").parse(s(fd, "ajuste").replace(",", ".") || "0");
  const grid = fillFromActual(await actualForYear(b.year - 1, b), pct);
  const sign = pct > 0 ? `+${pct}` : `${pct}`;
  await saveBudgetGrid(b.id, grid, `Preenchido com o realizado de ${b.year - 1} (${sign}%)`);
  touch(b.id);
  return { ok: `Preenchido com o realizado de ${b.year - 1} (${sign}%).` };
});

const gridSchema = z.record(z.array(z.number().int()).length(12));

export const salvarGradeOrcamento = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  const parsed = gridSchema.parse(JSON.parse(s(fd, "grade") || "{}"));
  const valid = new Set((await budgetAccounts()).map((a) => a.id));
  const grid: MonthGrid = new Map(Object.entries(parsed).filter(([acc]) => valid.has(acc)));
  await saveBudgetGrid(id, grid, "Grade alterada");
  touch(id);
  return { ok: "Orçamento salvo." };
});

export const importarOrcamentoCsv = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  const file = fd.get("arquivo");
  const text = file instanceof File && file.size ? await file.text() : s(fd, "csv");
  if (!text) return { error: "Escolha o arquivo CSV." };
  if (text.length > LIMITES_ARQUIVO.csv.bytes) return { error: LIMITES_ARQUIVO.csv.mensagem };
  const { lines, errors } = parseBudgetCsv(text, await budgetAccounts());
  if (lines.size) await saveBudgetGrid(id, lines, "Importado de CSV");
  touch(id);
  const msg = `${lines.size} ${lines.size === 1 ? "conta importada" : "contas importadas"}.`;
  return lines.size ? { ok: [msg, ...errors].join(" ") } : { error: [msg, ...errors].join(" ") };
});

export const statusOrcamento = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  const status = z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).parse(s(fd, "status"));
  await prisma.$transaction(async (tx) => {
    const before = await tx.budget.findUniqueOrThrow({ where: { id } });
    const after = await tx.budget.update({ where: { id }, data: { status } });
    await registrar(tx, { entity: "Budget", entityId: id, action: "STATUS", before, after });
  });
  touch(id);
  return { ok: "Situação alterada." };
});

export const excluirOrcamento = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    const before = await tx.budget.findUniqueOrThrow({ where: { id }, include: { lines: { select: { accountId: true, month: true, amount: true } } } });
    await tx.budget.delete({ where: { id } });
    await registrar(tx, { entity: "Budget", entityId: id, action: "DELETE", before, summary: `Orçamento ${before.name} excluído` });
  });
  touch();
  redirect("/relatorios/orcamentos");
});
