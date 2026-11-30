"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import { validateJournal } from "@/lib/contabil/razao";
import { createJournal, exigirPeriodoAberto, fotoLancamento, nextNumber, voidJournals } from "@/lib/servicos/razao";
import { registrar } from "@/lib/auditoria";
import type { Previa } from "@/lib/importar/servidor";
import { alterarContasEmMassa, confirmarPlano, excluirConta, previaPlano } from "@/lib/servicos/plano-de-contas";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const TYPES = ["BANK", "CURRENT_ASSET", "FIXED_ASSET", "CURRENT_LIABILITY", "LONG_TERM_LIABILITY", "EQUITY", "REVENUE", "OTHER_INCOME", "DIRECT_COST", "EXPENSE"] as const;

export const salvarConta = acao("ADMIN", async (fd) => {
  const id = s(fd, "id");
  const data = {
    code: z.string().max(...lim("codigo", "Código")).regex(/^\d+(\.\d+)*$/, "Código no formato 6.1.20").parse(s(fd, "code")),
    name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome.").parse(s(fd, "name")),
    type: z.enum(TYPES).parse(s(fd, "type")),
    description: s(fd, "description"),
    taxRateId: s(fd, "taxRateId") || null,
    watchlist: fd.get("watchlist") === "on",
    showInExpenses: fd.get("showInExpenses") === "on",
  };
  const dup = await prisma.account.findFirst({ where: { code: data.code, NOT: id ? { id } : undefined } });
  if (dup) return { error: `O código ${data.code} já está em uso por "${dup.name}".` };
  const cur = id ? await prisma.account.findUniqueOrThrow({ where: { id } }) : null;
  if (cur?.locked && cur.type !== data.type) return { error: "Contas do sistema não podem mudar de tipo." };
  await prisma.$transaction(async (tx) => {
    const after = cur ? await tx.account.update({ where: { id: cur.id }, data }) : await tx.account.create({ data });
    await registrar(tx, { entity: "Account", entityId: after.id, action: cur ? "UPDATE" : "CREATE", before: cur, after });
  });
  revalidatePath("/contabilidade/plano-de-contas");
  return { ok: "Conta salva." };
});

export const arquivarConta = acao("ADMIN", async (fd) => {
  const a = await prisma.account.findUniqueOrThrow({ where: { id: s(fd, "id") } });
  if (a.locked || a.systemKey) return { error: "Contas do sistema não podem ser arquivadas." };
  await prisma.$transaction(async (tx) => {
    const after = await tx.account.update({ where: { id: a.id }, data: { archived: !a.archived } });
    await registrar(tx, { entity: "Account", entityId: a.id, action: a.archived ? "UPDATE" : "ARCHIVE", before: a, after, summary: a.archived ? "Conta restaurada" : "Conta arquivada" });
  });
  revalidatePath("/contabilidade/plano-de-contas");
  return { ok: a.archived ? "Conta restaurada." : "Conta arquivada." };
});

/** Lançamento manual: débito = crédito obrigatório para lançar; rascunho pode ficar desbalanceado. */
export const salvarLancamento = acao("ESCRITA", async (fd) => {
  const date = parseDate(s(fd, "date"));
  if (!date) return { error: "Informe a data." };
  const narration = z.string().max(...lim("descricao", "Histórico")).min(3, "Descreva o lançamento.").parse(s(fd, "narration"));
  const accs = fd.getAll("accountId").map(String);
  const debits = fd.getAll("debit").map(String);
  const credits = fd.getAll("credit").map(String);
  const descs = fd.getAll("lineDesc").map(String);
  const t1 = fd.getAll("tracking1Id").map(String);
  const t2 = fd.getAll("tracking2Id").map(String);
  // Alíquota padrão da conta vai para a linha (o formulário não escolhe alíquota).
  const taxByAccount = new Map((await prisma.account.findMany({ where: { id: { in: accs } }, select: { id: true, taxRateId: true } })).map((a) => [a.id, a.taxRateId]));
  const lines = accs
    .map((accountId, i) => ({
      accountId,
      debit: parseBRL(debits[i]) ?? 0,
      credit: parseBRL(credits[i]) ?? 0,
      description: descs[i] ?? "",
      taxRateId: taxByAccount.get(accountId) ?? null,
      tracking1Id: t1[i] || null,
      tracking2Id: t2[i] || null,
    }))
    .filter((l) => l.accountId && (l.debit || l.credit));
  const post = s(fd, "intent") === "post";
  if (post) validateJournal(lines);
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    if (id) {
      const cur = await tx.journal.findUniqueOrThrow({ where: { id } });
      if (cur.status !== "DRAFT") throw new Error("Só rascunhos podem ser editados.");
      if (post) await exigirPeriodoAberto(tx, date);
      const before = await fotoLancamento(tx, id);
      await tx.journalLine.deleteMany({ where: { journalId: id } });
      await tx.journal.update({ where: { id }, data: { date, narration, status: post ? "POSTED" : "DRAFT", lines: { create: lines } } });
      await registrar(tx, { entity: "Journal", entityId: id, action: "UPDATE", before, after: await fotoLancamento(tx, id) });
    } else {
      const number = await nextNumber(tx, "JOURNAL");
      const j = await createJournal(tx, { date, narration, sourceType: "MANUAL", status: post ? "POSTED" : "DRAFT", number, lines });
      await registrar(tx, { entity: "Journal", entityId: j.id, action: "CREATE", after: await fotoLancamento(tx, j.id) });
    }
  });
  revalidatePath("/", "layout");
  redirect("/contabilidade/lancamentos");
});

export const anularLancamento = acao("ESCRITA", async (fd) => {
  const j = await prisma.journal.findUniqueOrThrow({ where: { id: s(fd, "id") } });
  if (j.sourceType !== "MANUAL") return { error: "Só lançamentos manuais podem ser anulados aqui." };
  if (j.status === "VOIDED") return { error: "Este lançamento já está anulado." };
  await prisma.$transaction(async (tx) => {
    const before = await fotoLancamento(tx, j.id);
    if (j.status === "DRAFT") await tx.journal.delete({ where: { id: j.id } });
    else await voidJournals(tx, { id: j.id });
    await registrar(tx, { entity: "Journal", entityId: j.id, action: j.status === "DRAFT" ? "DELETE" : "VOID", before, after: j.status === "DRAFT" ? null : await fotoLancamento(tx, j.id) });
  });
  revalidatePath("/", "layout");
  return { ok: "Lançamento anulado." };
});

// ==== spec 08: plano de contas ====

/** Prévia da importação do plano (passo 2 do <Importador>): só lê e valida. */
export const previaPlanoDeContas = acao<{ previa: Previa }>("ADMIN", async (fd) => ({ previa: await previaPlano(fd) }));

export const confirmarPlanoDeContas = acao("ADMIN", async (fd) => {
  const r = await confirmarPlano(fd);
  revalidatePath("/contabilidade/plano-de-contas");
  return r;
});

export const excluirContaContabil = acao("ADMIN", async (fd) => {
  await excluirConta(s(fd, "id"));
  revalidatePath("/contabilidade/plano-de-contas");
  return { ok: "Conta excluída." };
});

/** Seleção em massa: op=aliquota (com taxRateId, vazio = nenhuma) ou op=arquivar. */
export const contasEmMassa = acao("ADMIN", async (fd) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione as contas na lista." };
  const op = s(fd, "op");
  const n = op === "arquivar" ? await alterarContasEmMassa(ids, { arquivar: true }) : await alterarContasEmMassa(ids, { taxRateId: s(fd, "taxRateId") || null });
  revalidatePath("/contabilidade/plano-de-contas");
  return { ok: op === "arquivar" ? `${n} conta(s) arquivada(s).` : `Alíquota padrão alterada em ${n} conta(s).` };
});
