/* Seed da spec 01 (correções). Chamado por prisma/seed.ts depois da base.
 * Idempotente: pode rodar de novo no mesmo banco sem duplicar.
 *   minimo=true  → só o que as regras precisam (conta de reembolso de despesas, P07)
 *   minimo=false → também dados para as telas: despesa faturável (P07), tarefa arquivada (P04),
 *                  contato que não recebe e-mails (K07)
 */
import type { PrismaClient } from "@prisma/client";
import { addDays, dateOnly, today } from "../../src/lib/contabil/datas";
import { createJournal, nextNumber, systemAccounts } from "../../src/lib/servicos/razao";

export async function seedCorrecoes(prisma: PrismaClient, { minimo }: { minimo: boolean }) {
  const isento = await prisma.taxRate.findFirst({ where: { kind: "EXEMPT" } });
  await prisma.account.upsert({
    where: { systemKey: "EXPENSE_REBILL" },
    update: {},
    create: { code: "4.1.04", name: "Reembolso de despesas", type: "REVENUE", systemKey: "EXPENSE_REBILL", taxRateId: isento?.id ?? null, description: "Despesas de projeto cobradas do cliente" },
  });
  if (minimo) return;

  const D = (offset: number) => dateOnly(addDays(today(), offset));
  const evento = await prisma.project.findFirst({ where: { name: "Evento de lançamento de marca" }, include: { tasks: true } });
  const fin = await prisma.user.findFirst({ where: { role: "FINANCEIRO" } });
  const viagens = await prisma.account.findUnique({ where: { code: "6.1.05" } });

  // P07: despesa faturável aprovada no projeto, ainda não cobrada do cliente
  if (evento && fin && viagens && !(await prisma.expenseClaim.findFirst({ where: { projectId: evento.id, billable: true } }))) {
    const number = await prisma.$transaction((tx) => nextNumber(tx, "EXPENSE"));
    const e = await prisma.expenseClaim.create({
      data: { number, userId: fin.id, payee: "Gráfica Rápida", description: "Impressão de convites", date: D(-4), amount: 38_000, accountId: viagens.id, status: "APPROVED", projectId: evento.id, billable: true },
    });
    const sys = await systemAccounts();
    await createJournal(prisma, {
      date: D(-3),
      narration: `Despesa ${number} · ${e.payee}`,
      sourceType: "EXPENSE",
      sourceId: e.id,
      lines: [
        { accountId: viagens.id, debit: e.amount, credit: 0, projectId: evento.id },
        { accountId: sys.expenseClaims, debit: 0, credit: e.amount },
      ],
    });
  }

  // P04: tarefa com horas já faturadas, arquivada
  if (evento && fin && !evento.tasks.some((t) => t.archived)) {
    const t = await prisma.projectTask.create({ data: { projectId: evento.id, name: "Visita técnica ao local", rate: 15_000, estimatedMinutes: 120, archived: true } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: fin.id, date: D(-28), minutes: 120, description: "Vistoria do salão", invoiced: true } });
  }

  // K07: contato que pediu para não receber e-mails
  await prisma.contact.updateMany({ where: { name: "Rádio Onda FM" }, data: { receivesEmail: false } });
}
