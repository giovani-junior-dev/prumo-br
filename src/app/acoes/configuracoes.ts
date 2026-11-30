"use server";
// Configurações da spec 03: financeiro, despesas, saldos de abertura e integrações. Só ADMIN.
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { formatDate, parseDate } from "@/lib/contabil/datas";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { FUSOS } from "@/lib/contabil/exercicio";
import { trocarFuso } from "@/lib/fuso";
import { aberturaAtual, gravarAbertura } from "@/lib/servicos/abertura";
import { hashToken, novoToken } from "@/lib/tokens";
import { EVENTOS, type Evento } from "@/lib/webhooks";
import { validarUrlWebhook } from "@/lib/rede";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const dataOpcional = (fd: FormData, k: string, rotulo: string) => {
  const v = s(fd, k);
  if (!v) return null;
  const d = parseDate(v);
  if (!d) throw new Error(`Data inválida em "${rotulo}".`);
  return d;
};

/** Exercício, datas de bloqueio, fuso e regime dos relatórios. */
export const salvarFinanceiro = acao("ADMIN", async (fd) => {
  const timezone = s(fd, "timezone");
  if (!FUSOS.some((f) => f.id === timezone)) throw new Error(`Fuso horário desconhecido: ${timezone || "vazio"}.`);
  const data = {
    fiscalYearStart: z.coerce.number().int().min(1).max(12, "Mês de início inválido.").parse(s(fd, "fiscalYearStart") || "1"),
    lockDate: dataOpcional(fd, "lockDate", "bloqueio para não administradores"),
    hardLockDate: dataOpcional(fd, "hardLockDate", "bloqueio para todos"),
    timezone,
    reportBasis: z.enum(["ACCRUAL", "CASH"], { errorMap: () => ({ message: "Escolha o regime: competência ou caixa." }) }).parse(s(fd, "reportBasis")),
    // spec 13 (S3): regime de PIS/COFINS, que decide o crédito desses impostos nas NF-e de compra
    ...(fd.has("pisCofinsRegime")
      ? { pisCofinsRegime: z.enum(["NAO_CUMULATIVO", "CUMULATIVO"], { errorMap: () => ({ message: "Escolha o regime de PIS/COFINS." }) }).parse(s(fd, "pisCofinsRegime")) }
      : {}),
    // spec 13 (S9): empresa industrial, com o IPI das NF-e de compra recuperável
    ...(fd.has("ipiRecuperavel") ? { ipiRecuperavel: z.enum(["SIM", "NAO"], { errorMap: () => ({ message: "Diga se a empresa é industrial (IPI recuperável)." }) }).parse(s(fd, "ipiRecuperavel")) === "SIM" } : {}),
  };
  if (data.lockDate && data.hardLockDate && data.hardLockDate > data.lockDate)
    throw new Error("O bloqueio para todos não pode ser depois do bloqueio para não administradores.");
  await prisma.$transaction(async (tx) => {
    const before = await tx.company.findFirstOrThrow();
    const after = await tx.company.update({ where: { id: before.id }, data });
    await registrar(tx, { entity: "Company", entityId: before.id, action: "UPDATE", before, after });
  });
  trocarFuso(timezone);
  revalidatePath("/", "layout");
  return { ok: "Configurações financeiras salvas." };
});

/** Despesas: taxa por km, quem pode lançar e as contas que aparecem na nova despesa. */
export const salvarDespesas = acao("ADMIN", async (fd) => {
  const taxa = parseBRL(s(fd, "mileageRate"));
  if (taxa === null || taxa < 0 || taxa > 100_000) throw new Error("Informe a taxa por km em reais (ex.: 0,70).");
  const usuarios = fd.getAll("usuarios").map(String);
  const contas = fd.getAll("contas").map(String);
  await prisma.$transaction(async (tx) => {
    const before = await tx.company.findFirstOrThrow();
    const after = await tx.company.update({ where: { id: before.id }, data: { mileageRate: taxa } });
    await registrar(tx, { entity: "Company", entityId: before.id, action: "UPDATE", before, after });
    await tx.user.updateMany({ data: { canClaimExpenses: false }, where: { id: { notIn: usuarios } } });
    await tx.user.updateMany({ data: { canClaimExpenses: true }, where: { id: { in: usuarios } } });
    await tx.account.updateMany({ data: { showInExpenses: false }, where: { id: { notIn: contas } } });
    await tx.account.updateMany({ data: { showInExpenses: true }, where: { id: { in: contas }, type: { in: ["EXPENSE", "DIRECT_COST"] } } });
    await registrar(tx, { entity: "Company", entityId: before.id, action: "UPDATE", summary: `Despesas: ${usuarios.length} usuário(s) e ${contas.length} conta(s) liberados` });
  });
  revalidatePath("/", "layout");
  return { ok: "Configurações de despesas salvas." };
});

/** Saldos de abertura: data de conversão e saldos por conta (campos d_<id> e c_<id>, em reais). */
export const salvarAbertura = acao("ADMIN", async (fd) => {
  const data = parseDate(s(fd, "date"));
  if (!data) throw new Error("Informe a data de conversão.");
  const saldos = new Map<string, { accountId: string; debit: number; credit: number }>();
  for (const [k, v] of fd.entries()) {
    const m = /^([dc])_(.+)$/.exec(k);
    if (!m || !String(v).trim()) continue;
    const valor = parseBRL(String(v));
    if (valor === null || valor < 0) throw new Error(`Valor inválido: "${String(v)}".`);
    const linha = saldos.get(m[2]) ?? { accountId: m[2], debit: 0, credit: 0 };
    if (m[1] === "d") linha.debit += valor;
    else linha.credit += valor;
    saldos.set(m[2], linha);
  }
  await gravarAbertura(data, [...saldos.values()]);
  revalidatePath("/", "layout");
  return { ok: `Saldos de abertura gravados em ${formatDate(data)}. Sugestão: bloqueie os lançamentos até essa data para não alterar o período convertido.` };
});

/** Aplica a sugestão: bloqueio para não administradores na data de conversão. */
export const bloquearAteAbertura = acao("ADMIN", async () => {
  const j = await aberturaAtual();
  if (!j) throw new Error("Grave os saldos de abertura antes.");
  await prisma.$transaction(async (tx) => {
    const before = await tx.company.findFirstOrThrow();
    const after = await tx.company.update({ where: { id: before.id }, data: { lockDate: j.date } });
    await registrar(tx, { entity: "Company", entityId: before.id, action: "UPDATE", before, after });
  });
  revalidatePath("/", "layout");
  return { ok: `Lançamentos bloqueados até ${formatDate(j.date)} para quem não é administrador.` };
});

// ---------- Aplicativos conectados (S15) ----------

/** Cria token de API; o token volta em `link` e não fica salvo (só o hash). */
export const criarTokenApi = acao("ADMIN", async (fd, u) => {
  const name = z.string().trim().max(...lim("nome", "Nome")).min(2, "Dê um nome ao token (ex.: ERP, planilha).").parse(s(fd, "name"));
  const scope = z.enum(["READ", "WRITE"], { errorMap: () => ({ message: "Escolha o escopo: leitura ou leitura e escrita." }) }).parse(s(fd, "scope"));
  const token = `prm_${novoToken().token}`;
  await prisma.$transaction(async (tx) => {
    const t = await tx.apiToken.create({ data: { name, scope, tokenHash: hashToken(token), createdBy: u.name } });
    await registrar(tx, { entity: "ApiToken", entityId: t.id, action: "CREATE", after: t, summary: `Token de API "${name}" criado` });
  });
  revalidatePath("/configuracoes/integracoes");
  return { ok: "Token criado. Copie agora: ele não aparece de novo.", link: token };
});

export const revogarTokenApi = acao("ADMIN", async (fd) => {
  await prisma.$transaction(async (tx) => {
    const before = await tx.apiToken.findUniqueOrThrow({ where: { id: s(fd, "id") } });
    if (before.revokedAt) return;
    const after = await tx.apiToken.update({ where: { id: before.id }, data: { revokedAt: new Date() } });
    await registrar(tx, { entity: "ApiToken", entityId: before.id, action: "UPDATE", before, after, summary: `Token de API "${before.name}" revogado` });
  });
  revalidatePath("/configuracoes/integracoes");
  return { ok: "Token revogado." };
});

/** Cria ou altera webhook: URL https pública e eventos assinados. O segredo é gerado na criação. */
export const salvarWebhook = acao("ADMIN", async (fd) => {
  const url = s(fd, "url");
  const erroUrl = validarUrlWebhook(url);
  if (erroUrl) throw new Error(erroUrl);
  const eventos = fd.getAll("eventos").map(String).filter((e): e is Evento => e in EVENTOS);
  if (!eventos.length) throw new Error("Escolha pelo menos um evento.");
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.webhook.findUniqueOrThrow({ where: { id } }) : null;
    const data = { url, events: JSON.stringify(eventos) };
    const after = before ? await tx.webhook.update({ where: { id }, data }) : await tx.webhook.create({ data: { ...data, secret: randomBytes(24).toString("hex") } });
    await registrar(tx, { entity: "Webhook", entityId: after.id, action: before ? "UPDATE" : "CREATE", before: before && { ...before, secret: "***" }, after: { ...after, secret: "***" } });
  });
  revalidatePath("/configuracoes/integracoes");
  return { ok: "Webhook salvo." };
});

/** Liga/desliga ou exclui o webhook. */
export const acaoWebhook = acao("ADMIN", async (fd) => {
  const op = s(fd, "op");
  await prisma.$transaction(async (tx) => {
    const before = await tx.webhook.findUniqueOrThrow({ where: { id: s(fd, "id") } });
    if (op === "excluir") {
      await tx.webhook.delete({ where: { id: before.id } });
      await registrar(tx, { entity: "Webhook", entityId: before.id, action: "DELETE", before: { ...before, secret: "***" } });
    } else {
      const after = await tx.webhook.update({ where: { id: before.id }, data: { active: !before.active } });
      await registrar(tx, { entity: "Webhook", entityId: before.id, action: "UPDATE", before: { ...before, secret: "***" }, after: { ...after, secret: "***" } });
    }
  });
  revalidatePath("/configuracoes/integracoes");
  return { ok: op === "excluir" ? "Webhook excluído." : "Webhook atualizado." };
});
