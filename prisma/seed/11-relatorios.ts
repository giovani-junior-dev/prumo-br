// Seed da spec 11: orçamento do ano, entradas e saídas manuais do fluxo de caixa,
// relatórios personalizados, um envio agendado e uma nota de relatório.
import type { PrismaClient } from "@prisma/client";
import { addDays, endOfMonth, startOfMonth } from "../../src/lib/contabil/datas";

export async function seedRelatorios(prisma: PrismaClient, hoje: Date) {
  await prisma.$transaction([prisma.budgetLine.deleteMany(), prisma.budget.deleteMany(), prisma.cashflowItem.deleteMany(), prisma.cashflowExclusion.deleteMany(), prisma.customReport.deleteMany(), prisma.reportNote.deleteMany(), prisma.reportSchedule.deleteMany()]);
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@aurora.example" } });
  const conta = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;
  const ano = hoje.getUTCFullYear();

  // Orçamento do ano corrente: receitas crescendo 2% ao mês, despesas fixas.
  const plano: [string, number, number][] = [
    ["4.1.01", 4_200_000, 0.02],
    ["4.1.02", 900_000, 0.01],
    ["4.1.03", 350_000, 0],
    ["5.1.03", 600_000, 0],
    ["6.1.01", 250_000, 0],
    ["6.1.07", 450_000, 0],
    ["6.1.08", 90_000, 0],
    ["6.1.11", 1_800_000, 0],
    ["6.1.12", 120_000, 0],
  ];
  const budget = await prisma.budget.create({ data: { name: `Orçamento ${ano}`, year: ano, status: "ACTIVE" } });
  for (const [code, base, growth] of plano) {
    const accountId = await conta(code);
    await prisma.budgetLine.createMany({ data: Array.from({ length: 12 }, (_, m) => ({ budgetId: budget.id, accountId, month: m + 1, amount: Math.round(base * (1 + growth) ** m) })) });
  }
  await prisma.budget.create({ data: { name: `Orçamento ${ano + 1} (rascunho)`, year: ano + 1 } });

  // Fluxo de caixa: salários e aluguel recorrentes, um aporte único.
  const banco = await prisma.bankAccount.findFirstOrThrow({ orderBy: { number: "asc" } });
  await prisma.cashflowItem.createMany({
    data: [
      { date: endOfMonth(hoje), description: "Folha de pagamento", amount: -1_800_000, recurring: true, frequency: "MENSAL" },
      { date: addDays(startOfMonth(hoje), 34), description: "Aluguel do escritório", amount: -450_000, recurring: true, frequency: "MENSAL", bankAccountId: banco.id },
      { date: addDays(hoje, 20), description: "Aporte dos sócios", amount: 2_000_000 },
    ],
  });

  // Relatório personalizado publicado e nota do administrador na DRE do mês.
  const dreDiretoria = await prisma.customReport.create({
    data: {
      baseSlug: "dre",
      name: "DRE para a diretoria",
      params: "comparar=anterior",
      layout: JSON.stringify({ hiddenRows: ["Outras receitas", "Total de outras receitas"], footer: "Uso interno · Aurora Serviços Digitais", showLogo: true, notes: "Valores sem impostos sobre vendas." }),
      status: "PUBLISHED",
      createdBy: admin.id,
    },
  });
  await prisma.customReport.create({ data: { baseSlug: "faturas-resumido", name: "Faturas por cliente (rascunho)", layout: JSON.stringify({ groupBy: "contato" }), createdBy: admin.id } });
  // Envio mensal da DRE da diretoria no primeiro dia do mês seguinte.
  await prisma.reportSchedule.create({
    data: { customReportId: dreDiretoria.id, frequency: "MENSAL", nextRunDate: addDays(endOfMonth(hoje), 1), recipients: "diretoria@aurora.example", format: "PDF", createdBy: admin.id },
  });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  await prisma.reportNote.create({ data: { userId: admin.id, slug: "dre", period: `${iso(startOfMonth(hoje))}..${iso(endOfMonth(hoje))}`, text: "Mês com contrato anual da Universidade Serra Azul faturado de uma vez." } });
}
