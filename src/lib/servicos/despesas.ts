// Despesas de funcionários (spec 07) [CP13, CP14, CP15, X15]: lançar (inclusive em nome de outro),
// editar rascunho ou recusada, enviar, aprovar (com regra de aprovação), recusar com motivo, pagar
// em massa (um lançamento por solicitante) e cartão corporativo (lança contra a conta do cartão).
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { today } from "@/lib/contabil/datas";
import { createJournal, nextNumber, systemAccounts } from "./razao";
import { exigirAprovador } from "./aprovacao";
import type { DespesaAnalise } from "@/lib/contabil/despesas";
import { lim } from "@/lib/limites";

export const despesaSchema = z
  .object({
    id: z.string().max(...lim("id", "Identificador")).nullable().optional(),
    userId: z.string().max(...lim("id", "Solicitante")).min(1, "Escolha o solicitante."),
    kind: z.enum(["RECEIPT", "MILEAGE", "CARD"]).default("RECEIPT"),
    payee: z.string().trim().max(...lim("nome", "Favorecido")).default(""),
    description: z.string().max(...lim("descricao", "Descrição")).default(""),
    date: z.date({ invalid_type_error: "Informe a data.", required_error: "Informe a data." }),
    amount: z.number().int().nullable().optional(),
    km: z.number().positive("Informe os km.").nullable().optional(),
    accountId: z.string().max(...lim("id", "Conta")).min(1, "Escolha a conta de despesa."),
    taxRateId: z.string().max(...lim("id", "Alíquota")).nullable().optional(),
    reimbursable: z.boolean().default(true),
    cardAccountId: z.string().max(...lim("id", "Cartão")).nullable().optional(),
    projectId: z.string().max(...lim("id", "Projeto")).nullable().optional(),
    billable: z.boolean().default(false),
    contactId: z.string().max(...lim("id", "Contato")).nullable().optional(),
    intent: z.enum(["draft", "submit"]).default("draft"),
  })
  .refine((d) => d.kind !== "CARD" || !!d.cardAccountId, "Escolha a conta do cartão.");

export type DespesaInput = z.input<typeof despesaSchema>;

/** Conta padrão do cartão corporativo (2.1.05), quando existir. */
export async function contaDoCartaoPadrao(tx: Tx = prisma): Promise<string | null> {
  return (await tx.account.findUnique({ where: { code: "2.1.05" } }))?.id ?? null;
}

/**
 * Cria ou edita a despesa. Editar só em rascunho ou recusada (recusada volta para rascunho, sem o
 * motivo). Quilometragem usa a taxa da empresa. Cartão corporativo não é reembolsável.
 */
export async function salvarDespesa(input: DespesaInput, autor: { id: string; name: string }): Promise<string> {
  const d = despesaSchema.parse(input);
  const [solicitante, empresa, conta] = await Promise.all([
    prisma.user.findUnique({ where: { id: d.userId } }),
    prisma.company.findFirstOrThrow(),
    prisma.account.findUnique({ where: { id: d.accountId } }),
  ]);
  if (d.id) {
    const atual = await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } });
    if (!["DRAFT", "DECLINED"].includes(atual.status)) throw new Error("Só rascunho ou recusada pode ser editada.");
  }
  if (!solicitante || !solicitante.active) throw new Error("Solicitante não encontrado.");
  if (!conta?.showInExpenses || conta.archived) throw new Error("Esta conta não aparece em despesas. Escolha outra ou peça ao administrador para liberar.");
  if (d.kind === "CARD") {
    const cartao = await prisma.account.findUnique({ where: { id: d.cardAccountId! } });
    if (!cartao || !["CURRENT_LIABILITY", "BANK"].includes(cartao.type)) throw new Error("A conta do cartão precisa ser de passivo ou banco.");
  }
  const amount = d.kind === "MILEAGE" ? Math.round((d.km ?? 0) * empresa.mileageRate) : (d.amount ?? 0);
  if (!amount || amount <= 0) throw new Error("Informe o valor.");
  const payee = d.kind === "MILEAGE" ? `Quilometragem ${String(d.km).replace(".", ",")} km` : d.payee;
  if (payee.length < 2) throw new Error("Informe onde foi o gasto.");
  const dados = {
    userId: d.userId,
    kind: d.kind,
    payee,
    description: d.description,
    date: d.date,
    amount,
    km: d.kind === "MILEAGE" ? (d.km ?? null) : null,
    accountId: d.accountId,
    taxRateId: d.taxRateId || null,
    reimbursable: d.kind === "CARD" ? false : d.reimbursable,
    cardAccountId: d.kind === "CARD" ? d.cardAccountId! : null,
    projectId: d.projectId || null,
    billable: d.billable,
    contactId: d.billable ? d.contactId || null : null,
    status: d.intent === "submit" ? "SUBMITTED" : "DRAFT",
    declineReason: "",
  };
  return prisma.$transaction(async (tx) => {
    if (d.id) {
      const before = await tx.expenseClaim.findUniqueOrThrow({ where: { id: d.id } });
      if (!["DRAFT", "DECLINED"].includes(before.status)) throw new Error("Só rascunho ou recusada pode ser editada.");
      const after = await tx.expenseClaim.update({ where: { id: d.id }, data: dados });
      await registrar(tx, { entity: "ExpenseClaim", entityId: d.id, action: "UPDATE", before, after, summary: `Despesa ${after.number} editada por ${autor.name}` });
      return d.id;
    }
    const number = await nextNumber(tx, "EXPENSE");
    const e = await tx.expenseClaim.create({ data: { ...dados, number } });
    await registrar(tx, { entity: "ExpenseClaim", entityId: e.id, action: "CREATE", after: e, summary: `Despesa ${number} lançada por ${autor.name}${autor.id !== d.userId ? ` para ${solicitante.name}` : ""}` });
    return e.id;
  });
}

async function mudarStatus(tx: Tx, id: string, data: { status: string; declineReason?: string; paymentJournalId?: string }, summary: string) {
  const before = await tx.expenseClaim.findUniqueOrThrow({ where: { id } });
  const after = await tx.expenseClaim.update({ where: { id }, data });
  await registrar(tx, { entity: "ExpenseClaim", entityId: id, action: "STATUS", before, after, summary: `${summary}: ${after.number}` });
}

/** Envia para aprovação os rascunhos (com valor); devolve quantos. */
export async function enviarDespesas(ids: string[], userName: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const es = await tx.expenseClaim.findMany({ where: { id: { in: ids }, status: "DRAFT", amount: { gt: 0 } } });
    for (const e of es) await mudarStatus(tx, e.id, { status: "SUBMITTED" }, `Enviada por ${userName}`);
    return es.length;
  });
}

/**
 * Aprova as enviadas, cada uma com o seu lançamento (D despesa, C reembolsos a pagar; cartão: C conta
 * do cartão e já fica paga). Confere a regra de aprovação de despesa.
 */
export async function aprovarDespesas(ids: string[], userName: string): Promise<number> {
  const acc = await systemAccounts();
  const cartaoPadrao = await contaDoCartaoPadrao();
  return prisma.$transaction(async (tx) => {
    const es = await tx.expenseClaim.findMany({ where: { id: { in: ids }, status: "SUBMITTED" }, orderBy: { number: "asc" } });
    for (const e of es) {
      if (!e.accountId) throw new Error(`A despesa ${e.number} não tem conta contábil.`);
      await exigirAprovador(tx, { type: "EXPENSE", total: e.amount });
      const reembolso = e.kind !== "CARD" && e.reimbursable;
      const credito = e.kind === "CARD" ? e.cardAccountId! : reembolso ? acc.expenseClaims : (cartaoPadrao ?? acc.payable);
      await createJournal(tx, {
        date: today(),
        narration: `Despesa ${e.number} · ${e.payee}`,
        sourceType: "EXPENSE",
        sourceId: e.id,
        lines: [
          { accountId: e.accountId, debit: e.amount, credit: 0, projectId: e.projectId },
          { accountId: credito, debit: 0, credit: e.amount },
        ],
      });
      await mudarStatus(tx, e.id, { status: reembolso ? "APPROVED" : "PAID" }, `Aprovada por ${userName}`);
    }
    return es.length;
  });
}

/** Recusa as enviadas com o motivo (mostrado ao solicitante). */
export async function recusarDespesas(ids: string[], motivo: string, userName: string): Promise<number> {
  if (!motivo.trim()) throw new Error("Informe o motivo da recusa.");
  return prisma.$transaction(async (tx) => {
    const es = await tx.expenseClaim.findMany({ where: { id: { in: ids }, status: "SUBMITTED" } });
    for (const e of es) await mudarStatus(tx, e.id, { status: "DECLINED", declineReason: motivo.trim() }, `Recusada por ${userName}`);
    return es.length;
  });
}

/** Paga as aprovadas: um lançamento por solicitante (D reembolsos a pagar, C banco), na data e conta escolhidas. */
export async function pagarDespesas(ids: string[], p: { bankAccountId: string; date: Date }, userName: string): Promise<{ pagas: number; lancamentos: number }> {
  if (!p.bankAccountId) throw new Error("Escolha a conta bancária do pagamento.");
  const bank = await prisma.bankAccount.findUnique({ where: { id: p.bankAccountId } });
  if (!bank) throw new Error("Conta bancária não encontrada.");
  const acc = await systemAccounts();
  return prisma.$transaction(async (tx) => {
    const es = await tx.expenseClaim.findMany({ where: { id: { in: ids }, status: "APPROVED" }, include: { user: true }, orderBy: { number: "asc" } });
    const porSolicitante = new Map<string, typeof es>();
    for (const e of es) porSolicitante.set(e.userId, [...(porSolicitante.get(e.userId) ?? []), e]);
    for (const grupo of porSolicitante.values()) {
      const total = grupo.reduce((s, e) => s + e.amount, 0);
      const j = await createJournal(tx, {
        date: p.date,
        narration: grupo.length === 1 ? `Reembolso ${grupo[0].number}` : `Reembolso de ${grupo[0].user.name} (${grupo.map((e) => e.number).join(", ")})`,
        sourceType: "EXPENSE_PAYMENT",
        sourceId: grupo[0].id,
        lines: [
          { accountId: acc.expenseClaims, debit: total, credit: 0, description: grupo[0].user.name },
          { accountId: bank.accountId, debit: 0, credit: total, description: `Reembolso ${formatBRL(total)}` },
        ],
      });
      for (const e of grupo) await mudarStatus(tx, e.id, { status: "PAID", paymentJournalId: j.id }, `Paga por ${userName}`);
    }
    return { pagas: es.length, lancamentos: porSolicitante.size };
  });
}

/** Exclui rascunho. */
export async function excluirDespesa(id: string) {
  await prisma.$transaction(async (tx) => {
    const e = await tx.expenseClaim.findUniqueOrThrow({ where: { id } });
    if (e.status !== "DRAFT") throw new Error("Só rascunhos podem ser excluídos.");
    await tx.expenseClaim.delete({ where: { id } });
    await registrar(tx, { entity: "ExpenseClaim", entityId: id, action: "DELETE", before: e, summary: `Despesa ${e.number} excluída` });
  });
}

export interface FiltroAnalise {
  inicio: Date | null;
  fim: Date | null;
  /** vazio = enviadas, aprovadas e pagas */
  status: string;
}

/** Despesas no formato da análise [CP16] (conta, pessoa, mês, projeto), no período e status. */
export async function despesasParaAnalise(f: FiltroAnalise): Promise<DespesaAnalise[]> {
  const es = await prisma.expenseClaim.findMany({
    where: {
      status: f.status ? f.status : { in: ["SUBMITTED", "APPROVED", "PAID"] },
      ...(f.inicio || f.fim ? { date: { ...(f.inicio ? { gte: f.inicio } : {}), ...(f.fim ? { lte: f.fim } : {}) } } : {}),
    },
    include: { user: true, project: true },
  });
  const contas = new Map((await prisma.account.findMany({ where: { id: { in: es.map((e) => e.accountId).filter((x): x is string => !!x) } } })).map((a) => [a.id, `${a.code} ${a.name}`]));
  return es.map((e) => ({ amount: e.amount, conta: e.accountId ? (contas.get(e.accountId) ?? "") : "", pessoa: e.user.name, data: e.date, projeto: e.project?.name ?? "" }));
}
