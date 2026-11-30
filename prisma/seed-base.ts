/* Dado-base do Prumo: moedas, sequências, alíquotas e plano de contas padrão.
 * Idempotente (upsert por chave natural). Não cria empresa, usuário nem movimento.
 * Uso direto: npx tsx prisma/seed-base.ts
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../src/lib/db";

type Db = PrismaClient | Prisma.TransactionClient;

type ContaBase = [
  code: string,
  name: string,
  type: string,
  extra?: { systemKey?: string; tax?: string; watch?: boolean; desc?: string; locked?: boolean },
];

export async function semearBase(db: Db): Promise<void> {
  const moedas = [
    { code: "BRL", name: "Real brasileiro", symbol: "R$", rate: 1, enabled: true },
    { code: "USD", name: "Dólar americano", symbol: "US$", rate: 5.42, enabled: true },
    { code: "EUR", name: "Euro", symbol: "€", rate: 5.87, enabled: false },
  ];
  for (const m of moedas) {
    await db.currency.upsert({
      where: { code: m.code },
      update: {},
      create: m,
    });
  }

  const sequencias = [
    { type: "INVOICE", prefix: "FAT" },
    { type: "CREDIT_NOTE", prefix: "NC" },
    { type: "QUOTE", prefix: "ORC" },
    { type: "PURCHASE_ORDER", prefix: "PC" },
    { type: "BILL", prefix: "CP" },
    { type: "JOURNAL", prefix: "LM" },
    { type: "EXPENSE", prefix: "DSP" },
  ];
  for (const s of sequencias) {
    await db.sequence.upsert({
      where: { type: s.type },
      update: {},
      create: s,
    });
  }

  const garantirAliquota = async (name: string, kind: string, components: [string, number][]) => {
    const existente = await db.taxRate.findFirst({ where: { name } });
    if (existente) return existente;
    return db.taxRate.create({
      data: { name, kind, components: { create: components.map(([n, rate]) => ({ name: n, rate })) } },
    });
  };

  const tIsento = await garantirAliquota("Isento", "EXEMPT", []);
  const tServ = await garantirAliquota("Serviços (ISS + PIS + COFINS)", "SALES", [
    ["ISS", 5],
    ["PIS", 0.65],
    ["COFINS", 3],
  ]);
  await garantirAliquota("Simples Nacional", "SALES", [["DAS", 6]]);
  const tMerc = await garantirAliquota("Mercadorias (ICMS)", "SALES", [["ICMS", 18]]);
  const tCompra = await garantirAliquota("Compras com crédito (ICMS)", "PURCHASES", [["ICMS a recuperar", 12]]);
  const tCompraSem = await garantirAliquota("Compras sem crédito", "PURCHASES", []);

  const contas: ContaBase[] = [
    ["1.1.10", "Clientes a receber", "CURRENT_ASSET", { systemKey: "AR", locked: true, desc: "Faturas emitidas e ainda não recebidas" }],
    ["1.1.20", "Impostos a recuperar", "CURRENT_ASSET", { systemKey: "TAX_RECOVERABLE", locked: true, desc: "Créditos de impostos sobre compras" }],
    ["1.1.30", "Estoque de mercadorias", "CURRENT_ASSET", { systemKey: "INVENTORY", watch: true, desc: "Mercadorias para revenda" }],
    ["1.1.40", "Adiantamentos a fornecedores", "CURRENT_ASSET"],
    ["1.1.21", "CBS a recuperar", "CURRENT_ASSET", { systemKey: "CBS_RECUPERAR", desc: "Fiscal-reforma: crédito de CBS nas compras" }],
    ["1.1.22", "IBS a recuperar", "CURRENT_ASSET", { systemKey: "IBS_RECUPERAR", desc: "Fiscal-reforma: crédito de IBS nas compras" }],
    ["1.2.01", "Móveis e utensílios", "FIXED_ASSET"],
    ["1.2.02", "Computadores e periféricos", "FIXED_ASSET"],
    ["1.2.09", "(−) Depreciação acumulada", "FIXED_ASSET", { desc: "Redutora do imobilizado" }],
    ["2.1.01", "Fornecedores a pagar", "CURRENT_LIABILITY", { systemKey: "AP", locked: true, desc: "Contas a pagar aprovadas" }],
    ["2.1.02", "Impostos a recolher", "CURRENT_LIABILITY", { systemKey: "TAX_PAYABLE", locked: true, desc: "Impostos sobre vendas" }],
    ["2.1.03", "Salários a pagar", "CURRENT_LIABILITY"],
    ["2.1.04", "Reembolsos a pagar", "CURRENT_LIABILITY", { systemKey: "EXPENSE_CLAIMS", locked: true, desc: "Despesas de funcionários a reembolsar" }],
    ["2.1.05", "Cartão de crédito empresarial", "CURRENT_LIABILITY"],
    ["2.1.06", "CBS a recolher", "CURRENT_LIABILITY", { systemKey: "CBS_RECOLHER", desc: "Fiscal-reforma: débito de CBS nas vendas" }],
    ["2.1.07", "IBS a recolher", "CURRENT_LIABILITY", { systemKey: "IBS_RECOLHER", desc: "Fiscal-reforma: débito de IBS nas vendas" }],
    ["2.2.01", "Empréstimos bancários", "LONG_TERM_LIABILITY"],
    ["3.1.01", "Capital social", "EQUITY"],
    ["3.1.02", "Lucros acumulados", "EQUITY", { systemKey: "RETAINED", locked: true }],
    ["3.1.03", "Retiradas dos sócios", "EQUITY"],
    ["4.1.01", "Receita de serviços", "REVENUE", { tax: tServ.id, watch: true, desc: "Receita da atividade principal" }],
    ["4.1.02", "Venda de mercadorias", "REVENUE", { tax: tMerc.id }],
    ["4.1.03", "Receita de treinamentos", "REVENUE", { tax: tServ.id }],
    ["4.2.01", "Receitas financeiras", "OTHER_INCOME", { tax: tIsento.id, desc: "Juros e rendimentos" }],
    ["5.1.01", "Custo das mercadorias vendidas", "DIRECT_COST", { tax: tCompra.id }],
    ["5.1.02", "Compras de mercadorias", "DIRECT_COST", { tax: tCompra.id, desc: "Mercadorias compradas para revenda" }],
    ["5.1.03", "Serviços terceirizados", "DIRECT_COST", { tax: tCompraSem.id }],
    ["6.1.01", "Publicidade e propaganda", "EXPENSE", { tax: tCompraSem.id, watch: true }],
    ["6.1.02", "Tarifas bancárias", "EXPENSE", { tax: tIsento.id }],
    ["6.1.03", "Limpeza e conservação", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.04", "Contabilidade e consultoria", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.05", "Viagens e representação", "EXPENSE", { tax: tCompraSem.id, watch: true }],
    ["6.1.06", "Fretes e entregas", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.07", "Aluguel", "EXPENSE", { tax: tIsento.id }],
    ["6.1.08", "Energia, água e internet", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.09", "Telefonia", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.10", "Material de escritório", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.11", "Salários e encargos", "EXPENSE", { tax: tIsento.id }],
    ["6.1.12", "Software e assinaturas", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.13", "Combustível e quilometragem", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.14", "Depreciação", "EXPENSE", { tax: tIsento.id }],
    ["6.1.99", "Despesas gerais", "EXPENSE", { tax: tCompraSem.id }],
    ["6.1.22", "CBS e IBS sobre vendas", "EXPENSE", { systemKey: "REFORMA_DESPESA", desc: "Fiscal-reforma: contrapartida de CBS e IBS nas vendas" }],
    ["6.1.23", "(−) Créditos de CBS e IBS", "EXPENSE", { systemKey: "REFORMA_CREDITO", desc: "Fiscal-reforma: créditos de CBS e IBS nas compras" }],
    ["6.9.01", "Brindes (desativada)", "EXPENSE", {}],
  ];

  for (const [code, name, type, extra] of contas) {
    await db.account.upsert({
      where: { code },
      update: {},
      create: {
        code,
        name,
        type,
        systemKey: extra?.systemKey,
        taxRateId: extra?.tax,
        watchlist: extra?.watch ?? false,
        description: extra?.desc ?? "",
        locked: extra?.locked ?? false,
        archived: code === "6.9.01",
      },
    });
  }
  // fiscal-reforma: alíquotas nominais de 2026 (cbs 0.9, ibsUf 0.1, ibsMun 0). Upsert sem update:
  // uma edição do usuário na tela nunca é sobrescrita pelo seed.
  await db.aliquotaNominal.upsert({
    where: { ano: 2026 },
    update: {},
    create: { ano: 2026, cbs: 0.9, ibsUf: 0.1, ibsMun: 0 },
  });
}

if (/seed-base\.ts$/.test(process.argv[1] ?? "")) {
  semearBase(defaultPrisma)
    .then(() => {
      console.log("Dado-base semeado.");
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => defaultPrisma.$disconnect());
}
