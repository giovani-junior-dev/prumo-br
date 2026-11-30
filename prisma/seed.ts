/* Dados de demonstração. Uso:
 *   npx tsx prisma/seed.ts           → carrega a demonstração se o banco estiver vazio
 *   npx tsx prisma/seed.ts --forcar  → apaga tudo e recria a demonstração
 *   npx tsx prisma/seed.ts --minimo  → só a base (empresa, contas, impostos, sequências,
 *                                      3 usuários, 2 contatos, 2 bancos, 2 produtos); usado nos testes de integração
 * Datas relativas a hoje, para que vencidos e "esta semana" façam sentido.
 */
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/db";
import { addDays, dateOnly, today } from "../src/lib/contabil/datas";
import { saveDocument, recordPayment, convertDocument, type Intent } from "../src/lib/servicos/documentos";
import { createJournal, nextNumber, systemAccounts } from "../src/lib/servicos/razao";
import { postBankTransaction } from "../src/lib/contabil/razao";
import { semearBase } from "./seed-base";
import { seedCorrecoes } from "./seed/01-correcoes";
import { limpezaAtivos, seedAtivos } from "./seed/09-ativos";
import { seedProjetos } from "./seed/10-projetos";

const HOJE = today();
const D = (offset: number) => dateOnly(addDays(HOJE, offset));
const R = (reais: number) => Math.round(reais * 100);

async function wipe() {
  await prisma.$transaction([
    ...limpezaAtivos(prisma),
    prisma.reportFavorite.deleteMany(),
    prisma.task.deleteMany(),
    prisma.note.deleteMany(),
    prisma.history.deleteMany(),
    prisma.timeEntry.deleteMany(),
    prisma.projectTask.deleteMany(),
    prisma.expenseClaim.deleteMany(),
    prisma.statementLine.deleteMany(),
    prisma.payment.deleteMany(),
    prisma.batchPayment.deleteMany(), // spec 07
    prisma.journalLine.deleteMany(),
    prisma.journal.deleteMany(),
    prisma.documentLine.deleteMany(),
    prisma.document.deleteMany(),
    prisma.project.deleteMany(),
    prisma.item.deleteMany(),
    prisma.contact.deleteMany(),
    prisma.bankAccount.deleteMany(),
    prisma.account.deleteMany(),
    prisma.taxComponent.deleteMany(),
    prisma.taxRate.deleteMany(),
    prisma.sequence.deleteMany(),
    prisma.currency.deleteMany(),
    prisma.company.deleteMany(),
    prisma.instalacao.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}

/** Devolve false quando não semeou (banco já tinha dados sem --forcar). */
async function main(): Promise<boolean> {
  const forcar = process.argv.includes("--forcar");
  const minimo = process.argv.includes("--minimo");
  if (!forcar && (await prisma.user.count()) > 0) {
    console.error("O banco já tem dados. Use npm run demo -- --forcar para apagar tudo e carregar a demonstração.");
    process.exitCode = 1;
    return false;
  }
  await wipe();
  await semearBase(prisma);

  // ---------- Empresa, usuários, moedas, sequências ----------
  await prisma.company.create({
    data: {
      name: "Aurora Serviços Digitais",
      legalName: "Aurora Serviços Digitais Ltda.",
      cnpj: "12.345.678/0001-95", // fictício, com DV correto
      email: "financeiro@aurora.example",
      phone: "(11) 3456-7890",
      address: "Rua das Palmeiras, 230, sala 41",
      city: "São Paulo",
      state: "SP",
      zip: "01310-100",
      invoiceColor: "#0f766e",
      invoiceTerms: 15,
      invoiceFooter: "Obrigado pela preferência. Dúvidas: financeiro@aurora.example",
      paymentInfo: "PIX: 12.345.678/0001-95 · Banco Horizonte, ag. 0001, c/c 12345-6",
      demo: true,
    },
  });
  const hash = (s: string) => bcrypt.hashSync(s, 10);
  const admin = await prisma.user.create({ data: { name: "Ana Beatriz Souza", email: "admin@aurora.example", passwordHash: hash("admin123"), role: "ADMIN" } });
  const fin = await prisma.user.create({ data: { name: "Carlos Mendes", email: "financeiro@aurora.example", passwordHash: hash("financeiro123"), role: "FINANCEIRO" } });
  await prisma.user.create({ data: { name: "Juliana Prado", email: "leitura@aurora.example", passwordHash: hash("leitura123"), role: "LEITURA" } });

  // ---------- Impostos e plano de contas (já criados por semearBase) ----------
  const taxas = await prisma.taxRate.findMany();
  const taxaPorNome = (nome: string) => {
    const t = taxas.find((x) => x.name === nome);
    if (!t) throw new Error(`Alíquota base não encontrada: ${nome}`);
    return t;
  };
  const tIsento = taxaPorNome("Isento");
  const tServ = taxaPorNome("Serviços (ISS + PIS + COFINS)");
  const tMerc = taxaPorNome("Mercadorias (ICMS)");
  const tCompra = taxaPorNome("Compras com crédito (ICMS)");
  const tCompraSem = taxaPorNome("Compras sem crédito");

  const acc: Record<string, string> = {};
  for (const a of await prisma.account.findMany()) {
    acc[a.code] = a.id;
  }
  for (const [code, name] of [
    ["1.1.01", "Banco Horizonte — Conta Movimento"],
    ["1.1.02", "Banco Horizonte — Conta Aplicação"],
  ] as const) {
    const a = await prisma.account.create({
      data: { code, name, type: "BANK", taxRateId: tIsento.id, description: "" },
    });
    acc[code] = a.id;
  }

  const bank1 = await prisma.bankAccount.create({ data: { accountId: acc["1.1.01"], bankName: "Banco Horizonte", agency: "0001", number: "12345-6" } });
  const bank2 = await prisma.bankAccount.create({ data: { accountId: acc["1.1.02"], bankName: "Banco Horizonte", agency: "0001", number: "98765-4" } });

  // ---------- Contatos ----------
  type C = { name: string; cust?: boolean; sup?: boolean; email?: string; phone?: string; person?: string; street?: string; city?: string; uf?: string; zip?: string; group?: string; doc?: string; archived?: boolean; terms?: number };
  const contactsData: C[] = [
    { name: "24 Cadeados Serralheria", sup: true },
    { name: "Mercadinho 7 Dias", sup: true },
    { name: "Abreu & Wells Contadores", cust: true, email: "contato@abreuwells.example", phone: "(11) 4002-1100", person: "Marina Abreu", group: "Serviços profissionais" },
    { name: "Móveis ABC", sup: true, email: "vendas@moveisabc.example", phone: "0800 124 578", person: "Rogério Alves" },
    { name: "Banco Oeste", cust: true, street: "Av. Brasil, 1234", city: "Campinas", uf: "SP", zip: "13010-000", phone: "(19) 2023-4560", group: "Grandes contas" },
    { name: "Cesta Básica Mercearia", cust: true, street: "Rua do Comércio, 500, loja 14", city: "Santo André", uf: "SP", zip: "09010-100" },
    { name: "Clube Baía Azul", cust: true, sup: true, email: "secretaria@baiaazul.example", phone: "(13) 2202-4455", person: "Roberto Paiva", street: "Av. Beira-Mar, 3354", city: "Santos", uf: "SP", zip: "11010-010", group: "Clubes", doc: "45.987.321/0001-60" },
    { name: "Atacado Baía Azul", sup: true, email: "pedidos@atacadobaia.example", phone: "(13) 3300-1200" },
    { name: "Cervejaria Berry", cust: true },
    { name: "Táxi Executivo Lima", cust: true, email: "financeiro@taxilima.example", phone: "(11) 98877-6655", person: "Sérgio Lima", group: "Transporte" },
    { name: "Agência Urbana", cust: true, email: "contas@urbana.example" },
    { name: "Secretaria de Apoio a Pequenos Negócios", cust: true, email: "pagamentos@sapn.example", group: "Setor público" },
    { name: "Hamilton & Silva Advogados", cust: true, email: "adm@hamiltonsilva.example", group: "Serviços profissionais" },
    { name: "Sistemas Marinhos Ltda.", cust: true, email: "ap@sistemasmarinhos.example", phone: "(21) 3030-4040" },
    { name: "Petrópolis Consultoria Associados", cust: true, email: "financeiro@petropolis.example", group: "Serviços profissionais" },
    { name: "Porto Leste Logística", cust: true, group: "Transporte" },
    { name: "Rádio Onda FM", cust: true, email: "comercial@ondafm.example" },
    { name: "Agência Mídia Rex", cust: true, email: "pagar@midiarex.example", person: "Patrícia Rex" },
    { name: "Universidade Serra Azul", cust: true, email: "compras@serraazul.example", phone: "(31) 3409-1000", person: "Prof. Helena Costa", group: "Grandes contas", terms: 21 },
    { name: "Transportes Irmãos Jovem", cust: true, group: "Transporte" },
    { name: "Café Lua Nova", cust: true, email: "ola@luanova.example", person: "Lúcia Nogueira" },
    { name: "Clube Leste", cust: true },
    { name: "Agência Rito Eventos", cust: true, email: "eventos@rito.example" },
    { name: "Net Conecta Telecom", sup: true, email: "faturas@netconecta.example" },
    { name: "Cooperativa Táxi Capital", sup: true },
    { name: "Energia Direta", sup: true },
    { name: "Auto Peças Portal", sup: true },
    { name: "Limpeza Brilho Serviços", sup: true, email: "cobranca@brilho.example" },
    { name: "PC Completo Informática", sup: true, email: "vendas@pccompleto.example" },
    { name: "Agência SMART Marketing", sup: true, email: "financeiro@smart.example" },
    { name: "Imobiliária Horizonte", sup: true },
    { name: "Depósito Covinhas", sup: true, email: "pedidos@covinhas.example" },
    { name: "Nuvem Software SaaS", sup: true },
    { name: "Gráfica Expressa", sup: true, archived: true },
    { name: "Studio Antigo Design", cust: true, archived: true },
  ];
  const ct: Record<string, string> = {};
  const CONTATOS_MINIMOS = ["Abreu & Wells Contadores", "Atacado Baía Azul"];
  for (const c of minimo ? contactsData.filter((x) => CONTATOS_MINIMOS.includes(x.name)) : contactsData) {
    const [first, ...rest] = (c.person ?? "").split(" ");
    const r = await prisma.contact.create({
      data: {
        name: c.name,
        isCustomer: !!c.cust,
        isSupplier: !!c.sup,
        archived: !!c.archived,
        group: c.group ?? null,
        document: c.doc ?? "",
        email: c.email ?? "",
        phone: c.phone ?? "",
        mobile: c.name === "Clube Baía Azul" ? "(13) 97774-4550" : "",
        fax: c.name === "Clube Baía Azul" ? "(13) 2202-5566" : "",
        personFirstName: first ?? "",
        personLastName: rest.join(" "),
        billingAttn: c.street ? "A/C Tesouraria" : "",
        billingStreet: c.street ?? "",
        billingCity: c.city ?? "",
        billingState: c.uf ?? "",
        billingZip: c.zip ?? "",
        deliveryAttn: c.name === "Clube Baía Azul" ? "A/C Secretaria do clube" : "",
        deliveryStreet: c.name === "Clube Baía Azul" ? "Rua do Porto, 148" : "",
        deliveryCity: c.name === "Clube Baía Azul" ? "Santos" : "",
        deliveryState: c.name === "Clube Baía Azul" ? "SP" : "",
        deliveryZip: c.name === "Clube Baía Azul" ? "11013-000" : "",
        paymentTerms: c.terms ?? null,
      },
    });
    ct[c.name] = r.id;
  }
  if (!minimo) await prisma.note.create({ data: { contactId: ct["Clube Baía Azul"], userName: admin.name, text: "Prefere receber boleto e fatura no mesmo e-mail.", at: D(-20) } });
  if (!minimo) await prisma.note.create({ data: { contactId: ct["Universidade Serra Azul"], userName: fin.name, text: "Pagamentos só após aprovação do empenho; ligar para a Prof. Helena.", at: D(-9) } });

  // ---------- Produtos e serviços ----------
  type I = [code: string, name: string, cost: number | null, sale: number | null, opts?: { tracked?: number; acc?: string; tax?: string; active?: boolean; desc?: string }];
  const items: I[] = [
    ["LIVRO", "Livro: Fora da Caixa — Construindo sua Marca", 9.5, 49.9, { tracked: 42, acc: "4.1.02", tax: tMerc.id }],
    ["DEV-D", "Desenvolvimento — diária presencial", null, 1650, { acc: "4.1.01", tax: tServ.id }],
    ["DEV-H", "Desenvolvimento — hora técnica", null, 180, { acc: "4.1.01", tax: tServ.id }],
    ["BG-1", "Bolas de golfe brancas — unidade", 4.2, 7.6, { tracked: 310, acc: "4.1.02", tax: tMerc.id }],
    ["BG-3", "Bolas de golfe brancas — pacote com 3", 12, 19.9, { tracked: 120, acc: "4.1.02", tax: tMerc.id }],
    ["BG-6", "Bolas de golfe brancas — pacote com 6", 20, 34.9, { tracked: 64, acc: "4.1.02", tax: tMerc.id }],
    ["BG-9", "Bolas de golfe brancas — pacote com 9", 25, 45, { tracked: 8, acc: "4.1.02", tax: tMerc.id }],
    ["GP-BR", "Gestão de projeto — branding", null, 650, { acc: "4.1.01", tax: tServ.id }],
    ["GP-D", "Gestão de projeto — diária", null, 1400, { acc: "4.1.01", tax: tServ.id }],
    ["GP-DD", "Gestão de projeto — diagnóstico", null, 420, { acc: "4.1.01", tax: tServ.id }],
    ["GP-WEB", "Gestão de projeto — site", null, 900, { acc: "4.1.01", tax: tServ.id }],
    ["SUP-M", "Suporte técnico mensal (e-mail e telefone)", null, 1100, { acc: "4.1.01", tax: tServ.id, desc: "Suporte remoto por e-mail e telefone. Franquia mensal de 20 horas." }],
    ["TREIN", "Treinamento in company — turma", null, 3200, { acc: "4.1.03", tax: tServ.id }],
    ["HOSP", "Hospedagem de site — anual", 380, 960, { acc: "4.1.01", tax: tServ.id }],
    ["CABO-HD", "Cabo HDMI 2 m", 18, 39.9, { tracked: 0, acc: "4.1.02", tax: tMerc.id, active: false }],
  ];
  const it: Record<string, { id: string; name: string; price: number; acc?: string; tax?: string; desc?: string }> = {};
  const PRODUTOS_MINIMOS = ["LIVRO", "DEV-H"];
  for (const [code, name, cost, sale, o] of minimo ? items.filter(([c]) => PRODUTOS_MINIMOS.includes(c)) : items) {
    const r = await prisma.item.create({
      data: {
        code,
        name,
        description: o?.desc ?? name,
        costPrice: cost === null ? null : R(cost),
        salePrice: sale === null ? null : R(sale),
        tracked: o?.tracked !== undefined,
        quantityOnHand: o?.tracked ?? 0,
        salesAccountId: o?.acc ? acc[o.acc] : null,
        purchaseAccountId: o?.tracked !== undefined ? acc["5.1.02"] : null,
        taxRateId: o?.tax ?? null,
        active: o?.active ?? true,
      },
    });
    it[code] = { id: r.id, name, price: R(sale ?? 0), acc: o?.acc, tax: o?.tax, desc: o?.desc };
  }

  await seedAtivos(prisma, { minimo });
  if (minimo) {
    console.log("Seed mínimo concluído.");
    return true;
  }

  // ---------- Projetos (antes das faturas, para vincular linhas) ----------
  const proj = async (name: string, contact: string, status: string, estimate: number, deadline: number | null, tasks: [string, number, number, [number, number, string][]][]) => {
    const p = await prisma.project.create({ data: { name, contactId: ct[contact], status, estimate: R(estimate), deadline: deadline === null ? null : D(deadline), createdAt: D(-60) } });
    for (const [tname, rate, estH, entries] of tasks) {
      const t = await prisma.projectTask.create({ data: { projectId: p.id, name: tname, rate: R(rate), estimatedMinutes: estH * 60 } });
      for (const [off, minutes, desc] of entries) {
        await prisma.timeEntry.create({ data: { taskId: t.id, userId: fin.id, date: D(off), minutes, description: desc } });
      }
    }
    return p.id;
  };
  const pAbreu = await proj("Adequação fiscal 2026", "Abreu & Wells Contadores", "IN_PROGRESS", 6000, 48, [
    ["Levantamento de obrigações", 190, 10, [[-12, 150, "Reunião inicial"]]],
    ["Revisão de processos", 190, 20, []],
  ]);
  await proj("Novo site institucional", "Clube Leste", "IN_PROGRESS", 16000, 35, [
    ["Design de interface", 180, 40, []],
    ["Desenvolvimento", 180, 60, []],
  ]);
  const pLua = await proj("Novo deck externo", "Café Lua Nova", "IN_PROGRESS", 4000, 7, [
    ["Pedido extra: paisagismo (mão de obra)", 100, 0, []],
    ["Remoção do piso antigo (mão de obra)", 100, 8, [[-20, 240, "Retirada do piso"], [-19, 180, "Descarte de entulho"]]],
    ["Montagem do novo deck (mão de obra)", 100, 16, [[-15, 480, "Estrutura"], [-14, 480, "Tábuas"], [-8, 90, "Acabamento"]]],
  ]);
  const pRito = await proj("Evento de lançamento de marca", "Agência Rito Eventos", "IN_PROGRESS", 11000, 21, [
    ["Planejamento do evento", 200, 12, [[-25, 360, "Briefing e cronograma"], [-18, 300, "Fornecedores"]]],
    ["Produção de peças", 160, 30, [[-10, 600, "Convites e banners"], [-6, 600, "Sinalização"], [-3, 438, "Ajustes finais"]]],
  ]);
  await proj("Auditoria de TI", "Porto Leste Logística", "DRAFT", 8000, 75, [["Inventário de equipamentos", 170, 16, []]]);
  await proj("Treinamento de equipe comercial", "Banco Oeste", "CLOSED", 9600, -30, [["Turmas presenciais", 200, 48, [[-50, 1440, "3 turmas"]]]]);

  // ---------- Documentos ----------
  type L = { code?: string; desc?: string; qty?: number; price?: number; acc?: string; tax?: string | null; disc?: number; project?: string };
  type Pay = { off: number; amount?: number; bank?: string; stmt?: "reconciled" | "unreconciled" | "none" };
  const userName = admin.name;
  const lineOf = (l: L, sale: boolean) => {
    const item = l.code ? it[l.code] : undefined;
    return {
      itemId: item?.id ?? null,
      description: l.desc ?? item?.desc ?? item?.name ?? "Serviço",
      quantity: l.qty ?? 1,
      unitPrice: l.price !== undefined ? R(l.price) : (item?.price ?? 0),
      discountPct: l.disc ?? 0,
      accountId: l.acc ? acc[l.acc] : item?.acc ? acc[item.acc] : sale ? acc["4.1.01"] : acc["6.1.99"],
      taxRateId: l.tax === null ? null : (l.tax ?? item?.tax ?? (sale ? tServ.id : tCompraSem.id)),
      projectId: l.project ?? null,
      costCenter: "",
    };
  };

  const CUT = -45; // extrato bancário começa aqui
  const pendingStatement: { date: Date; payee: string; reference: string; amount: number; journalId: string | null; status: string }[] = [];

  const doc = async (
    type: "INVOICE" | "CREDIT_NOTE" | "QUOTE" | "PURCHASE_ORDER" | "BILL",
    contact: string,
    issue: number,
    due: number | null,
    reference: string,
    lines: L[],
    intent: Intent | "none",
    pays: Pay[] = [],
    opts: { taxMode?: "EXCLUSIVE" | "INCLUSIVE" | "NONE"; recurring?: boolean; send?: boolean; projectId?: string } = {},
  ) => {
    const sale = type === "INVOICE" || type === "CREDIT_NOTE" || type === "QUOTE";
    const id = await saveDocument(
      {
        type,
        contactId: ct[contact],
        issueDate: D(issue),
        dueDate: due === null ? null : D(due),
        reference,
        taxMode: opts.taxMode ?? "EXCLUSIVE",
        currency: "BRL",
        title: "",
        terms: "",
        recurring: opts.recurring ?? false,
        frequency: opts.recurring ? "MENSAL" : null,
        projectId: opts.projectId ?? null,
        lines: lines.map((l) => lineOf(l, sale)),
      },
      intent === "none" ? "draft" : intent,
      userName,
    );
    if (opts.send) await prisma.document.update({ where: { id }, data: { sentAt: D(issue) } });
    for (const p of pays) {
      const d = await prisma.document.findUniqueOrThrow({ where: { id } });
      const amount = p.amount !== undefined ? R(p.amount) : d.amountDue;
      const bankId = p.bank === "aplicacao" ? bank2.id : bank1.id;
      const { journal } = await recordPayment({ documentId: id, amount, date: D(p.off), bankAccountId: bankId, reference: d.reference || d.number }, userName);
      const stmt = p.stmt ?? (p.off >= CUT ? "reconciled" : "none");
      if (stmt !== "none" && bankId === bank1.id) {
        const signed = type === "INVOICE" ? amount : -amount;
        pendingStatement.push({
          date: D(p.off + (stmt === "unreconciled" ? 1 : 0)),
          payee: (type === "INVOICE" ? "PIX recebido " : "Pagamento ") + contact,
          reference: d.number,
          amount: signed,
          journalId: stmt === "reconciled" ? journal.id : null,
          status: stmt === "reconciled" ? "RECONCILED" : "UNRECONCILED",
        });
      }
    }
    return id;
  };

  // Saldo inicial: capital integralizado no início do ano
  const sys = await systemAccounts();
  const jan2 = new Date(Date.UTC(HOJE.getUTCFullYear(), 0, 2, 12));
  await createJournal(prisma, {
    date: jan2,
    narration: "Saldo inicial — integralização de capital",
    sourceType: "MANUAL",
    number: await prisma.$transaction((tx) => nextNumber(tx, "JOURNAL")),
    lines: [
      { accountId: acc["1.1.01"], debit: R(38000), credit: 0, description: "Saldo inicial" },
      { accountId: acc["1.2.02"], debit: R(12000), credit: 0, description: "Computadores" },
      { accountId: acc["3.1.01"], debit: 0, credit: R(50000), description: "Capital social" },
    ],
  });

  // Histórico de 6 meses: faturas e contas pagas (alimenta gráficos e DRE)
  const monthly = [
    { m: -170, inv: [["Banco Oeste", "TREIN", 1], ["Rádio Onda FM", "GP-BR", 2]], bills: [["Imobiliária Horizonte", "6.1.07", 2800], ["Agência SMART Marketing", "6.1.01", 900]] },
    { m: -140, inv: [["Hamilton & Silva Advogados", "SUP-M", 1], ["Porto Leste Logística", "DEV-H", 12]], bills: [["Imobiliária Horizonte", "6.1.07", 2800], ["Net Conecta Telecom", "6.1.08", 189.9]] },
    { m: -110, inv: [["Abreu & Wells Contadores", "GP-DD", 3], ["Agência Urbana", "DEV-D", 2]], bills: [["Imobiliária Horizonte", "6.1.07", 2800], ["Limpeza Brilho Serviços", "6.1.03", 640]] },
    { m: -80, inv: [["Universidade Serra Azul", "TREIN", 2], ["Agência Mídia Rex", "SUP-M", 1], ["Sistemas Marinhos Ltda.", "GP-WEB", 3]], bills: [["Imobiliária Horizonte", "6.1.07", 2800], ["PC Completo Informática", "6.1.10", 1240], ["Agência SMART Marketing", "6.1.01", 2400]] },
    { m: -60, inv: [["Petrópolis Consultoria Associados", "GP-D", 4], ["Rádio Onda FM", "DEV-H", 20], ["Banco Oeste", "TREIN", 1]], bills: [["Imobiliária Horizonte", "6.1.07", 2800], ["Agência SMART Marketing", "6.1.01", 3100], ["Contabilidade", "6.1.04", 0]] },
  ] as const;
  for (const mo of monthly) {
    for (const [c, code, q] of mo.inv) {
      await doc("INVOICE", c, mo.m, mo.m + 15, "Serviços", [{ code, qty: q }], "approve", [{ off: mo.m + 12 }], { send: true });
    }
    for (const [c, a, v] of mo.bills) {
      if (!v) continue;
      await doc("BILL", c, mo.m, mo.m + 10, "Mensal", [{ desc: a === "6.1.07" ? "Aluguel do escritório" : "Serviços do mês", price: v, acc: a, tax: tCompraSem.id }], "approve", [{ off: mo.m + 9 }]);
    }
  }
  // Compra de estoque (com crédito de ICMS)
  await doc("BILL", "Atacado Baía Azul", -95, -80, "NF 88213", [{ code: "BG-1", desc: "Bolas de golfe brancas — unidade", qty: 300, price: 4.2, acc: "5.1.02", tax: tCompra.id }, { code: "BG-3", desc: "Bolas de golfe — pacote com 3", qty: 100, price: 12, acc: "5.1.02", tax: tCompra.id }], "approve", [{ off: -82 }]);

  // Faturas recentes (as que aparecem na lista)
  await doc("INVOICE", "Hamilton & Silva Advogados", -52, -37, "Suporte mensal", [{ code: "SUP-M" }], "approve", [{ off: -40 }], { recurring: true, send: true });
  await doc("INVOICE", "Agência Mídia Rex", -52, -37, "Suporte mensal", [{ code: "SUP-M" }], "approve", [{ off: -38 }], { recurring: true, send: true });
  await doc("INVOICE", "Transportes Irmãos Jovem", -52, -37, "Suporte mensal", [{ code: "SUP-M" }], "approve", [{ off: -39 }], { recurring: true });
  await doc("INVOICE", "Porto Leste Logística", -52, -37, "Suporte mensal", [{ code: "SUP-M" }], "approve", [{ off: -36 }], { recurring: true });
  await doc("INVOICE", "Secretaria de Apoio a Pequenos Negócios", -31, -21, "Empenho 08-143", [{ code: "GP-DD", qty: 1 }], "approve", [{ off: -20 }], { send: true });
  await doc("INVOICE", "Táxi Executivo Lima", -40, -25, "Contrato 0006", [{ code: "GP-WEB", qty: 1 }, { code: "HOSP" }], "approve", [{ off: -24, amount: 500 }], { send: true });
  await doc("INVOICE", "Universidade Serra Azul", -22, -1, "Empenho 08-12", [{ code: "TREIN", qty: 1 }, { code: "GP-D", qty: 1 }, { code: "DEV-H", qty: 4.5 }], "approve", [], { send: true });
  await doc("INVOICE", "Agência Urbana", -16, -9, "Bolas de golfe", [{ code: "BG-6", qty: 6 }], "approve", [{ off: -8 }], { taxMode: "INCLUSIVE" });
  await doc("INVOICE", "Banco Oeste", -16, -9, "Site", [{ code: "GP-BR", qty: 1 }], "approve", [{ off: -6 }]);
  await doc("INVOICE", "Rádio Onda FM", -11, -4, "Treinamento", [{ code: "TREIN", qty: 1, disc: 10 }], "approve", [{ off: -5 }], { send: true });
  await doc("INVOICE", "Rádio Onda FM", -8, -1, "Consultoria", [{ code: "GP-D", qty: 2 }, { code: "DEV-H", qty: 6 }], "approve", [{ off: -5 }], { send: true });
  await doc("INVOICE", "Petrópolis Consultoria Associados", -8, -1, "Consultoria", [{ code: "GP-D", qty: 1 }], "approve", [{ off: -3 }], { send: true });
  await doc("INVOICE", "Táxi Executivo Lima", -6, 9, "P.O. 9711", [{ code: "SUP-M" }, { code: "HOSP" }], "approve", [], { send: true });
  await doc("INVOICE", "Sistemas Marinhos Ltda.", -60, -30, "Ref. MK815", [{ code: "GP-DD", qty: 2 }], "approve", [], { send: true });
  await doc("INVOICE", "Cesta Básica Mercearia", -1, 9, "", [{ code: "BG-9", qty: 10 }, { code: "LIVRO", qty: 3 }], "approve");
  await doc("INVOICE", "Sistemas Marinhos Ltda.", -1, 5, "Ref. MK830", [{ code: "GP-DD", qty: 1 }], "approve");
  await doc("INVOICE", "Clube Baía Azul", -1, 18, "BG-1 Branca", [{ code: "BG-1", qty: 50 }], "approve");
  await doc("INVOICE", "Secretaria de Apoio a Pequenos Negócios", -35, -20, "Empenho 08-150", [{ code: "GP-WEB", qty: 1 }], "approve", [{ off: -19, amount: 300 }]);
  await doc("INVOICE", "Agência Mídia Rex", -2, 13, "Suporte mensal", [{ code: "SUP-M" }], "draft", [], { recurring: true });
  await doc("INVOICE", "Hamilton & Silva Advogados", -2, 13, "Suporte mensal", [{ code: "SUP-M" }], "draft", [], { recurring: true, taxMode: "INCLUSIVE" });
  await doc("INVOICE", "Café Lua Nova", 0, 15, "Deck — etapa 1", [{ desc: "Mão de obra — remoção do piso (7 h)", qty: 7, price: 100, project: pLua }, { desc: "Mão de obra — montagem do deck (17,5 h)", qty: 17.5, price: 100, project: pLua }], "submit", [], { projectId: pLua });
  await prisma.timeEntry.updateMany({ where: { task: { projectId: pLua } }, data: { invoiced: true } });
  await doc("INVOICE", "Agência Rito Eventos", -3, 12, "Lançamento — sinal", [{ desc: "Planejamento do evento — sinal de 30%", qty: 1, price: 3300, project: pRito }], "approve", [], { send: true, projectId: pRito });
  await doc("INVOICE", "Abreu & Wells Contadores", -12, 3, "Adequação fiscal", [{ desc: "Levantamento de obrigações acessórias", qty: 1, price: 2500, project: pAbreu }], "approve", [{ off: -2 }], { projectId: pAbreu });
  // Notas de crédito
  await doc("CREDIT_NOTE", "Hamilton & Silva Advogados", -21, null, "Suporte mensal — ajuste", [{ code: "SUP-M", price: 150 }], "approve");
  const nc2 = await doc("CREDIT_NOTE", "Secretaria de Apoio a Pequenos Negócios", -26, null, "Desconto pontualidade", [{ desc: "Desconto comercial", price: 120 }], "approve");
  void nc2;

  // Orçamentos
  await doc("QUOTE", "Clube Baía Azul", -1, 29, "", [{ code: "BG-6", qty: 5 }], "draft");
  await doc("QUOTE", "Universidade Serra Azul", -2, 28, "Treinamento 2027", [{ code: "TREIN", qty: 1 }, { code: "GP-D", qty: 1 }], "send");
  await doc("QUOTE", "Atacado Baía Azul", -4, 26, "Revenda", [{ code: "BG-9", qty: 100 }, { code: "LIVRO", qty: 20 }], "send");
  await prisma.document.updateMany({ where: { type: "QUOTE", contactId: ct["Atacado Baía Azul"] }, data: { status: "ACCEPTED" } });
  await doc("QUOTE", "Cervejaria Berry", -20, -5, "Identidade visual", [{ code: "GP-BR", qty: 3 }], "send");
  await prisma.document.updateMany({ where: { type: "QUOTE", contactId: ct["Cervejaria Berry"] }, data: { status: "DECLINED" } });
  const qConv = await doc("QUOTE", "Agência Urbana", -30, 0, "Site novo", [{ code: "GP-WEB", qty: 2 }], "send");
  await prisma.document.update({ where: { id: qConv }, data: { status: "ACCEPTED" } });
  const fromQuote = await convertDocument(qConv, "INVOICE", userName);
  await prisma.$transaction(async (tx) => {
    const { applyIntent } = await import("../src/lib/servicos/documentos");
    await applyIntent(tx, fromQuote, "approve_send", userName);
  });

  // Contas a pagar
  await doc("BILL", "Net Conecta Telecom", 0, 10, "Mensal", [{ desc: "Internet fibra 500 MB", price: 189.9, acc: "6.1.08", tax: tCompraSem.id }], "approve", [], { recurring: true });
  await doc("BILL", "Cooperativa Táxi Capital", 0, 6, "CS815", [{ desc: "Corridas de táxi — outubro", price: 242, acc: "6.1.05" }], "approve");
  await doc("BILL", "Energia Direta", -1, 9, "Mensal", [{ desc: "Energia elétrica — escritório", price: 318.6, acc: "6.1.08" }], "approve");
  await doc("BILL", "Atacado Baía Azul", -3, 8, "BG-1 Branca", [{ code: "BG-1", desc: "Bolas de golfe brancas", qty: 200, price: 4.2, acc: "5.1.02", tax: tCompra.id }], "approve");
  await doc("BILL", "Nuvem Software SaaS", -4, -4, "AP", [{ desc: "Assinatura do sistema de e-mail", price: 89.9, acc: "6.1.12" }], "approve", [{ off: 0, stmt: "none" }]);
  await doc("BILL", "Transportes Irmãos Jovem", -4, 9, "", [{ desc: "Frete de mercadorias", price: 225.03, acc: "6.1.06" }], "approve");
  await doc("BILL", "Auto Peças Portal", -5, 26, "", [{ desc: "Revisão do veículo da empresa", price: 411.35, acc: "6.1.13" }], "approve", [{ off: -4, stmt: "unreconciled" }]);
  await doc("BILL", "Limpeza Brilho Serviços", -6, 1, "M000471", [{ desc: "Limpeza do escritório — mensal", price: 640, acc: "6.1.03" }], "approve", [{ off: -1 }]);
  await doc("BILL", "PC Completo Informática", -6, 30, "", [{ desc: "Notebook 14\" para equipe", price: 4299, acc: "1.2.02", tax: tCompraSem.id }, { desc: "Mouse e teclado sem fio", qty: 2, price: 129.9, acc: "6.1.10" }], "approve");
  await doc("BILL", "Clube Baía Azul", -6, 4, "", [{ desc: "Locação de salão para evento", price: 1300, acc: "6.1.05" }], "approve");
  await doc("BILL", "Agência SMART Marketing", -11, -1, "SM0210", [{ desc: "Campanha digital — novembro", price: 2500, acc: "6.1.01" }], "approve");
  await doc("BILL", "Imobiliária Horizonte", -11, -1, "ALUGUEL", [{ desc: "Aluguel do escritório", price: 2800, acc: "6.1.07", tax: tIsento.id }], "approve", [{ off: -2 }], { recurring: true });
  await doc("BILL", "Depósito Covinhas", -20, -6, "NF 1182", [{ desc: "Embalagens", price: 362, acc: "6.1.99" }], "approve");
  await doc("BILL", "Mercadinho 7 Dias", -25, -10, "", [{ desc: "Copa e cozinha", price: 186.4, acc: "6.1.99" }], "approve");
  await doc("BILL", "24 Cadeados Serralheria", -33, -18, "OS 552", [{ desc: "Troca de fechaduras", price: 460, acc: "6.1.99" }], "approve");
  await doc("BILL", "Móveis ABC", -1, 29, "711", [{ desc: "Cadeiras ergonômicas", qty: 4, price: 225, acc: "1.2.01", tax: tCompraSem.id }], "draft");
  await doc("BILL", "Gráfica Expressa", -2, 12, "", [{ desc: "Cartões de visita", price: 180, acc: "6.1.01" }], "submit");

  // Pedidos de compra
  await doc("PURCHASE_ORDER", "Depósito Covinhas", 1, null, "COV-Reg-5", [{ desc: "Embalagens personalizadas", price: 362, acc: "6.1.99" }], "draft");
  await doc("PURCHASE_ORDER", "Móveis ABC", -1, null, "710-B", [{ desc: "Mesa de reunião", price: 900, acc: "1.2.01", tax: tCompraSem.id }], "approve");
  await doc("PURCHASE_ORDER", "Depósito Covinhas", -4, 3, "COV-Reg-4", [{ desc: "Fita adesiva e caixas", price: 42, acc: "6.1.99" }], "approve");
  await doc("PURCHASE_ORDER", "Depósito Covinhas", -5, 2, "COV-Reg-3", [{ desc: "Caixas de papelão", price: 250, acc: "6.1.99" }], "approve");
  await doc("PURCHASE_ORDER", "Depósito Covinhas", -5, 2, "COV-Reg-2", [{ desc: "Etiquetas térmicas", price: 362, acc: "6.1.99" }], "approve");
  await doc("PURCHASE_ORDER", "Atacado Baía Azul", -10, -8, "BG-1 Branca", [{ desc: "Bolas de golfe brancas", qty: 100, price: 4.7, acc: "5.1.02", tax: tCompra.id }], "approve");
  await doc("PURCHASE_ORDER", "PC Completo Informática", -2, 10, "TI-22", [{ desc: "Monitor 27\"", qty: 2, price: 1290, acc: "1.2.02", tax: tCompraSem.id }], "submit");
  const poBilled = await doc("PURCHASE_ORDER", "Móveis ABC", -26, -25, "710", [{ desc: "Estantes de aço", qty: 4, price: 250, acc: "1.2.01", tax: tCompraSem.id }], "approve");
  const billFromPo = await convertDocument(poBilled, "BILL", userName);
  await prisma.$transaction(async (tx) => {
    const { applyIntent } = await import("../src/lib/servicos/documentos");
    await applyIntent(tx, billFromPo, "approve", userName);
  });

  // ---------- Despesas de funcionários ----------
  const expense = async (payee: string, description: string, off: number, amount: number, accCode: string, status: string, opts: { km?: number; reimb?: boolean; user?: string } = {}) => {
    const number = await prisma.$transaction((tx) => nextNumber(tx, "EXPENSE"));
    const e = await prisma.expenseClaim.create({
      data: { number, userId: opts.user ?? admin.id, payee, description, date: D(off), amount: R(amount), accountId: acc[accCode], reimbursable: opts.reimb ?? true, kind: opts.km ? "MILEAGE" : "RECEIPT", km: opts.km ?? null, status: status === "PAID" ? "APPROVED" : status, createdAt: D(off) },
    });
    if (status === "APPROVED" || status === "PAID") {
      const credit = e.reimbursable ? sys.expenseClaims : acc["2.1.05"];
      await createJournal(prisma, { date: D(off + 1), narration: `Despesa ${number} · ${payee}`, sourceType: "EXPENSE", sourceId: e.id, lines: [{ accountId: acc[accCode], debit: e.amount, credit: 0 }, { accountId: credit, debit: 0, credit: e.amount }] });
    }
    if (status === "PAID") {
      const j = await createJournal(prisma, { date: D(off + 3), narration: `Reembolso ${number}`, sourceType: "EXPENSE_PAYMENT", sourceId: e.id, lines: [{ accountId: sys.expenseClaims, debit: e.amount, credit: 0 }, { accountId: acc["1.1.01"], debit: 0, credit: e.amount }] });
      await prisma.expenseClaim.update({ where: { id: e.id }, data: { status: "PAID" } });
      if (off + 3 >= CUT) pendingStatement.push({ date: D(off + 3), payee: `Reembolso ${number}`, reference: number, amount: -e.amount, journalId: j.id, status: "RECONCILED" });
    }
  };
  await expense("(Novo rascunho)", "", -10, 0, "6.1.99", "DRAFT");
  await expense("Quilometragem 33 km", "Visita a cliente", -3, 33 * 0.7, "6.1.13", "SUBMITTED", { km: 33 });
  await expense("Restaurante Provisões", "Almoço com cliente", -5, 243.92, "6.1.05", "SUBMITTED");
  await expense("Papelaria Guilherme", "Banners para conferência", -7, 549.99, "6.1.01", "SUBMITTED", { reimb: false });
  await expense("Quilometragem 27 km", "Congresso de contabilidade", -1, 27 * 0.7, "6.1.13", "APPROVED", { user: fin.id });
  await expense("Hotel Centro", "Hospedagem — feira", -9, 457.89, "6.1.05", "APPROVED", { user: fin.id });
  await expense("Estacionamento Paulista", "Reunião com fornecedor", -30, 38, "6.1.05", "PAID");
  await expense("Livraria Técnica", "Livro de gestão", -60, 89.9, "6.1.99", "PAID", { user: fin.id });

  // ---------- Lançamentos manuais ----------
  for (const off of [-75, -45, -15]) {
    await createJournal(prisma, {
      date: D(off),
      narration: "Depreciação mensal do imobilizado",
      sourceType: "MANUAL",
      number: await prisma.$transaction((tx) => nextNumber(tx, "JOURNAL")),
      lines: [
        { accountId: acc["6.1.14"], debit: R(166.67), credit: 0, description: "Depreciação" },
        { accountId: acc["1.2.09"], debit: 0, credit: R(166.67), description: "Depreciação acumulada" },
      ],
    });
  }
  await createJournal(prisma, {
    date: D(-1),
    narration: "Provisão de salários de novembro",
    sourceType: "MANUAL",
    status: "DRAFT",
    number: await prisma.$transaction((tx) => nextNumber(tx, "JOURNAL")),
    lines: [
      { accountId: acc["6.1.11"], debit: R(8400), credit: 0, description: "Salários" },
      { accountId: acc["2.1.03"], debit: 0, credit: R(8400), description: "Salários a pagar" },
    ],
  });
  // Salários pagos em meses anteriores (banco)
  for (const off of [-160, -130, -100, -70, -40, -10]) {
    const j = await createJournal(prisma, {
      date: D(off),
      narration: "Folha de pagamento",
      sourceType: "BANK",
      lines: postBankTransaction({ amount: -R(3900), bankAccountId: acc["1.1.01"], accountId: acc["6.1.11"], description: "Folha de pagamento" }),
    });
    if (off >= CUT) pendingStatement.push({ date: D(off), payee: "Folha de pagamento", reference: "FOLHA", amount: -R(3900), journalId: j.id, status: "RECONCILED" });
  }

  // ---------- Extrato bancário ----------
  // Saldo de abertura do extrato = saldo no razão no dia anterior ao corte
  const before = await prisma.journalLine.aggregate({
    where: { accountId: acc["1.1.01"], journal: { status: "POSTED", date: { lt: D(CUT) } } },
    _sum: { debit: true, credit: true },
  });
  await prisma.bankAccount.update({ where: { id: bank1.id }, data: { openingBalance: (before._sum.debit ?? 0) - (before._sum.credit ?? 0) } });

  // Linhas que ainda não estão no sistema (para conciliar)
  const uni = await prisma.document.findFirstOrThrow({ where: { type: "INVOICE", contactId: ct["Universidade Serra Azul"], status: "AUTHORISED" } });
  const energia = await prisma.document.findFirstOrThrow({ where: { type: "BILL", contactId: ct["Energia Direta"] } });
  const extra = [
    { date: D(-1), payee: "TED recebida Universidade Serra Azul", reference: uni.number.replace(/\D/g, ""), amount: uni.amountDue },
    { date: D(-11), payee: "Agência SMART Marketing 01950210", reference: "Eft", amount: -R(4500) },
    { date: D(-11), payee: "Táxi Executivo Lima", reference: "0006-PARC", amount: R(100), comment: "Parece ser de uma fatura antiga; confirmar com o cliente antes de lançar." },
    { date: D(-3), payee: "Tarifa pacote de serviços", reference: "TAR", amount: -R(35.9) },
    { date: D(-33), payee: "Tarifa pacote de serviços", reference: "TAR", amount: -R(35.9) },
    { date: D(0), payee: "Débito automático Energia Direta", reference: "Mensal", amount: -energia.amountDue },
    { date: D(-7), payee: "Transferência para Conta Aplicação", reference: "TRF", amount: -R(2000) },
    { date: D(-2), payee: "Rendimento de aplicação", reference: "REND", amount: R(12.37) },
    { date: D(0), payee: "Mercadinho 7 Dias", reference: "", amount: -R(6) },
    { date: D(-2), payee: "Estacionamento Zona Azul", reference: "", amount: -R(12) },
    { date: D(-9), payee: "Telefonia Vox", reference: "", amount: -R(110) },
    { date: D(-14), payee: "Depósito em dinheiro", reference: "", amount: R(380) },
  ];
  for (const s of pendingStatement) {
    await prisma.statementLine.create({ data: { bankAccountId: bank1.id, date: s.date, payee: s.payee, reference: s.reference, amount: s.amount, journalId: s.journalId, status: s.status, importBatch: "seed" } });
  }
  for (const s of extra) {
    await prisma.statementLine.create({ data: { bankAccountId: bank1.id, date: s.date, payee: s.payee, reference: s.reference, amount: s.amount, comment: s.comment ?? "", status: "UNRECONCILED", importBatch: "seed" } });
  }

  // ---------- Tarefas e favoritos ----------
  await prisma.task.create({ data: { title: "Enviar documentos do mês para a contabilidade", userId: admin.id } });
  await prisma.task.create({ data: { title: "Renegociar contrato de internet", userId: admin.id } });
  for (const slug of ["dre", "balanco", "contas-a-receber", "contas-a-pagar", "fluxo-de-caixa", "razao"]) {
    await prisma.reportFavorite.create({ data: { userId: admin.id, slug } });
  }

  await (await import("./seed/02-fundacao")).seedFundacao(); // spec 02: e-mail, rotinas, anexos, rastreio, visões
  await (await import("./seed/04-contatos")).seedContatos(); // spec 04: grupos, links e dados bancários
  await seedProjetos();
  await (await import("./seed/06-produtos-estoque")).seedProdutosEstoque(); // spec 06: categorias, movimentos, ajustes
  await (await import("./seed/08-banco-contabilidade")).seedBancoContabilidade(); // spec 08: regras, documentos, recorrentes
  await (await import("./seed/11-relatorios")).seedRelatorios(prisma, HOJE);
  await (await import("./seed/07-compras")).seedCompras(); // spec 07: aprovação, lote, créditos, despesas
  await (await import("./seed/12-painel")).seedPainel(); // spec 12: painel configurável por usuário
  await (await import("./seed/13-compras-banco")).seedComprasBanco(); // spec 13 (frente B): retorno do lote

  const counts = {
    contatos: await prisma.contact.count(),
    documentos: await prisma.document.count(),
    lancamentos: await prisma.journal.count(),
    extrato: await prisma.statementLine.count(),
  };
  console.log("Seed concluído:", counts);
  console.log("Acesso: admin@aurora.example / admin123");
  return true;
}

main()
  .then(async (semeou) => {
    if (semeou) await seedCorrecoes(prisma, { minimo: process.argv.includes("--minimo") });
    if (semeou) await (await import("./seed/03-configuracoes")).seedConfiguracoes(prisma, { minimo: process.argv.includes("--minimo") });
    if (semeou) await (await import("./seed/05-vendas")).seedVendas(prisma, { minimo: process.argv.includes("--minimo") }); // spec 05: vendas
    if (semeou) await (await import("../src/lib/servicos/boletos")).garantirContasDaCobranca(); // spec 13: contas de tarifa, juros e desconto
    if (semeou && !process.argv.includes("--minimo")) await (await import("./seed/13-boletos")).seedBoletos(); // spec 13: boleto, remessa e retorno
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
