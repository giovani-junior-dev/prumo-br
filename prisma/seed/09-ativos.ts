// Spec 09: contas, tipos e ativos de exemplo do imobilizado.
// Contas, tipos e sequência entram também no seed mínimo (testes de integração).
import type { PrismaClient } from "@prisma/client";
import { addMonths, dateOnly, endOfMonth, startOfMonth, startOfYear, today } from "../../src/lib/contabil/datas";
import { createJournal, nextNumber } from "../../src/lib/servicos/razao";
import { baixarAtivo, rodarDepreciacao } from "../../src/lib/servicos/ativos";

/** Ordem de exclusão das tabelas da spec 09, para o wipe do seed. */
export function limpezaAtivos(prisma: PrismaClient) {
  return [prisma.depreciationEntry.deleteMany(), prisma.depreciationRun.deleteMany(), prisma.assetDisposal.deleteMany(), prisma.asset.deleteMany(), prisma.assetType.deleteMany()];
}

const CONTAS: [code: string, name: string, type: string, systemKey?: string][] = [
  ["1.2.03", "Máquinas e equipamentos", "FIXED_ASSET"],
  ["1.2.04", "Veículos", "FIXED_ASSET"],
  ["1.2.05", "Edificações", "FIXED_ASSET"],
  ["4.2.10", "Ganho na venda de imobilizado", "OTHER_INCOME", "ASSET_GAIN"],
  ["6.3.10", "Perda na baixa de imobilizado", "EXPENSE", "ASSET_LOSS"],
];

// Taxas anuais usuais da Receita Federal (IN RFB 1.700/2017, anexo III).
const TIPOS: [name: string, assetCode: string, rate: number][] = [
  ["Edificações", "1.2.05", 4],
  ["Máquinas e equipamentos", "1.2.03", 10],
  ["Móveis e utensílios", "1.2.01", 10],
  ["Veículos", "1.2.04", 20],
  ["Computadores e periféricos", "1.2.02", 20],
];

export async function seedAtivos(prisma: PrismaClient, { minimo }: { minimo: boolean }) {
  for (const [code, name, type, systemKey] of CONTAS) {
    await prisma.account.upsert({ where: { code }, update: {}, create: { code, name, type, systemKey: systemKey ?? null, locked: !!systemKey } });
  }
  const conta = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;
  const acumulada = await conta("1.2.09");
  const despesa = await conta("6.1.14");
  const tipos: Record<string, string> = {};
  for (const [name, assetCode, rate] of TIPOS) {
    const t = await prisma.assetType.create({
      data: { name, assetAccountId: await conta(assetCode), accumulatedAccountId: acumulada, expenseAccountId: despesa, method: "STRAIGHT_LINE", rate, averaging: "FULL_MONTH" },
    });
    tipos[name] = t.id;
  }
  await prisma.sequence.upsert({ where: { type: "ASSET" }, update: {}, create: { type: "ASSET", prefix: "FA" } });
  if (minimo) return;

  const hoje = today();
  const mes = (n: number) => dateOnly(addMonths(startOfMonth(hoje), n));
  await prisma.company.update({ where: { id: "empresa" }, data: { assetStartDate: startOfYear(addMonths(hoje, -36)) } });

  const exemplos: { name: string; tipo: string; compra: Date; custo: number; residual?: number; status: string; serial?: string; averaging?: string }[] = [
    { name: "Notebook Dell Latitude 5440", tipo: "Computadores e periféricos", compra: mes(-14), custo: 789_000, status: "REGISTERED", serial: "DL5440-77812" },
    { name: "Mesa de reunião 8 lugares", tipo: "Móveis e utensílios", compra: mes(-20), custo: 420_000, status: "REGISTERED" },
    { name: "Impressora multifuncional laser", tipo: "Computadores e periféricos", compra: dateOnly(addMonths(hoje, -8)), custo: 235_000, status: "REGISTERED", averaging: "ACTUAL_DAYS" },
    { name: "Veículo utilitário Fiorino", tipo: "Veículos", compra: mes(-10), custo: 9_850_000, residual: 3_000_000, status: "REGISTERED", serial: "Placa FRN-2J47" },
    { name: "Servidor de arquivos NAS", tipo: "Computadores e periféricos", compra: mes(-26), custo: 540_000, status: "REGISTERED" },
    { name: "Cadeiras ergonômicas (10 un.)", tipo: "Móveis e utensílios", compra: mes(-2), custo: 680_000, status: "DRAFT" },
  ];
  const capital = await conta("3.1.01");
  for (const e of exemplos) {
    const t = await prisma.assetType.findUniqueOrThrow({ where: { id: tipos[e.tipo] } });
    const number = await prisma.$transaction((tx) => nextNumber(tx, "ASSET"));
    await prisma.asset.create({
      data: {
        number,
        name: e.name,
        serial: e.serial ?? "",
        typeId: t.id,
        purchaseDate: e.compra,
        purchasePrice: e.custo,
        startDate: e.status === "REGISTERED" ? e.compra : null,
        method: t.method,
        rate: t.rate,
        averaging: e.averaging ?? t.averaging,
        residual: e.residual ?? 0,
        status: e.status,
      },
    });
    // A compra já está no razão: aqui, bens entregues pelos sócios como capital.
    await createJournal(prisma, {
      date: e.compra,
      narration: `Integralização de capital em bens · ${number} ${e.name}`,
      sourceType: "MANUAL",
      number: await prisma.$transaction((tx) => nextNumber(tx, "JOURNAL")),
      lines: [
        { accountId: t.assetAccountId, debit: e.custo, credit: 0 },
        { accountId: capital, debit: 0, credit: e.custo },
      ],
    });
  }

  // Duas rodadas (a última pode ser desfeita na tela) e o servidor antigo baixado sem venda entre elas.
  await rodarDepreciacao(endOfMonth(addMonths(hoje, -2)), "Carlos Mendes");
  const nas = await prisma.asset.findFirstOrThrow({ where: { name: "Servidor de arquivos NAS" } });
  await baixarAtivo({ id: nas.id, date: dateOnly(addMonths(startOfMonth(hoje), -1)), price: 0 }, "Carlos Mendes");
  await rodarDepreciacao(endOfMonth(addMonths(hoje, -1)), "Carlos Mendes");
}
