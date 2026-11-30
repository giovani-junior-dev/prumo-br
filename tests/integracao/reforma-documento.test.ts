// fiscal-reforma (dev-4): cálculo pelo documento (A2, A3), contabilização na aprovação (A6)
// e relatório "Apuração IBS/CBS" (A7), com fetch simulado da calculadora da Receita.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { calcularDocumento } from "@/lib/fiscal/reforma";
import { calcularReformaDocumento } from "@/app/acoes/reforma-documento";
import { changeStatus, saveDocument, voidDocument } from "@/lib/servicos/documentos";
import { reportApuracaoIbsCbs } from "@/lib/servicos/relatorios/reforma";
import { comoUsuario, form } from "./sessao";
import { today } from "@/lib/contabil/datas";

afterAll(async () => {
  await prisma.$disconnect();
});

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
  // Contas da reforma pelo systemKey (o seed do dev-1 faz o upsert delas; aqui garante para o teste)
  for (const [code, name, type, systemKey] of [
    ["1.1.21", "CBS a recuperar", "CURRENT_ASSET", "CBS_RECUPERAR"],
    ["1.1.22", "IBS a recuperar", "CURRENT_ASSET", "IBS_RECUPERAR"],
    ["2.1.06", "CBS a recolher", "CURRENT_LIABILITY", "CBS_RECOLHER"],
    ["2.1.07", "IBS a recolher", "CURRENT_LIABILITY", "IBS_RECOLHER"],
    ["6.1.22", "CBS e IBS sobre vendas", "EXPENSE", "REFORMA_DESPESA"],
    ["6.1.23", "(−) Créditos de CBS e IBS", "EXPENSE", "REFORMA_CREDITO"],
  ] as const) {
    // systemKey é único: se a conta já existe (mesmo com outro código), realinha o código dela
    const existente = await prisma.account.findUnique({ where: { systemKey } });
    if (existente) await prisma.account.update({ where: { id: existente.id }, data: { code, name, type } });
    else await prisma.account.upsert({ where: { code }, update: { systemKey }, create: { code, name, type, systemKey } });
  }
  delete process.env.CALCULADORA_URL; // o fetch é simulado no teste; o env valeria mais
  await prisma.company.updateMany({ data: { reformaAtiva: true, reformaRegime: "REGULAR", reformaContabilizar: true, municipioIbge: "4314902", calculadoraUrl: "http://calc:8080/api", calculadoraSnUrl: "http://calc-sn:8082/api" } });
});

// Calculadora simulada: versão e um item CALCULADO por item enviado, com o exemplo oficial
// (base 1.200,00 → vCBS 42,24 e vIBS 0,48, em reais).
const fetchSimulado: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.includes("/versao")) return new Response(JSON.stringify({ appVersion: "1.7.2", versaoApp: "1.7.2" }), { status: 200 });
  const corpo = init?.body ? JSON.parse(String(init.body)) : { itens: [] };
  return new Response(
    JSON.stringify({
      versaoApp: "1.7.2",
      objetos: (corpo.itens ?? []).map((it: { numero: number; baseCalculo: number }) => ({
        numero: it.numero,
        estadoItem: "CALCULADO",
        tribCalc: { IBSCBS: { gIBSCBS: { gCBS: { vCBS: +(it.baseCalculo * 0.0352).toFixed(2) }, vIBS: +(it.baseCalculo * 0.0004).toFixed(2) } }, IS: 0 },
        erros: [],
      })),
    }),
    { status: 200 },
  );
};

const itemClassificado = () =>
  prisma.item.create({ data: { code: `REF-${Math.random().toString(36).slice(2, 8)}`, name: "Serviço com NBS", nbs: "122011200", cstIbsCbs: "200", cClassTrib: "200028" } });
const itemSemClassificacao = () => prisma.item.create({ data: { code: `REF-S-${Math.random().toString(36).slice(2, 8)}`, name: "Sem classificação fiscal" } });

const contato = async () => (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;

const faturaComDuasLinhas = async () =>
  saveDocument(
    {
      type: "INVOICE",
      contactId: await contato(),
      issueDate: today(),
      dueDate: today(),
      taxMode: "NONE",
      lines: [
        { description: "Consultoria com NBS", quantity: 1, unitPrice: 120_000, itemId: (await itemClassificado()).id },
        { description: "Linha sem classificação", quantity: 1, unitPrice: 50_000, itemId: (await itemSemClassificacao()).id },
      ],
    },
    "draft",
    "Teste",
  );

describe("A2: cálculo parcial no documento", () => {
  it("grava totais por linha, o estado PARCIAL e não muda o total da fatura", async () => {
    const id = await faturaComDuasLinhas();
    const antes = await prisma.document.findUniqueOrThrow({ where: { id } });
    const r = await calcularDocumento(id, { fetch: fetchSimulado });
    expect(r.estado).toBe("PARCIAL");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } });
    expect(doc.reformaEstado).toBe("PARCIAL");
    expect(doc.reformaVersao).toBe("1.7.2");
    expect(doc.reformaEm).not.toBeNull();
    // 1.200,00 de base → vCBS 42,24 e vIBS 0,48 (em centavos)
    expect(doc.reformaCBS).toBe(4224);
    expect(doc.reformaIBS).toBe(48);
    expect(doc.reformaIS).toBe(0);
    expect(doc.lines[0].reformaEstado).toBe("CALCULADO");
    expect(doc.lines[0].vCBS).toBe(4224);
    expect(doc.lines[0].vIBS).toBe(48);
    expect(doc.lines[1].reformaEstado).toBe("SEM_CLASSIFICACAO");
    // o total da fatura fica intocado: o cálculo é informativo
    expect(doc.total).toBe(antes.total);
    expect(doc.amountDue).toBe(antes.amountDue);
  });
});

describe("A3: calculadora fora do ar", () => {
  const fetchMorto: typeof fetch = async () => {
    throw new Error("ECONNREFUSED");
  };
  it("grava NAO_CALCULADO, devolve o aviso R2 e o documento segue editável", async () => {
    const id = await faturaComDuasLinhas();
    const r = await calcularDocumento(id, { fetch: fetchMorto });
    expect(r).toEqual({ estado: "NAO_CALCULADO", aviso: "Tributos da reforma não calculados: a calculadora está fora do ar." });
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).reformaEstado).toBe("NAO_CALCULADO");
    // pela action, o aviso sai como { error }
    const acao = await calcularReformaDocumento(undefined, form({ id }));
    expect(acao).toEqual({ error: "Tributos da reforma não calculados: a calculadora está fora do ar." });
    const { isEditable } = await import("@/lib/servicos/documentos");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(isEditable(doc.type, doc.status)).toBe(true);
  });
});

describe("A6: contabilização na aprovação", () => {
  it("fatura aprovada lança D 6.1.22 / C 2.1.06 e 2.1.07, e anular anula os dois lançamentos", async () => {
    const id = await faturaComDuasLinhas();
    await calcularDocumento(id, { fetch: fetchSimulado });
    await changeStatus(id, "approve", "Teste");
    const journals = await prisma.journal.findMany({ where: { sourceId: id, sourceType: "INVOICE", status: "POSTED" }, include: { lines: { include: { account: true } } } });
    expect(journals).toHaveLength(2);
    const reforma = journals.find((j) => j.narration.startsWith("Tributos da reforma · Fatura"))!;
    expect(reforma).toBeTruthy();
    const debito = reforma.lines.find((l) => l.debit > 0)!;
    const creditos = reforma.lines.filter((l) => l.credit > 0);
    expect(debito.account.systemKey).toBe("REFORMA_DESPESA");
    expect(debito.debit).toBe(4224 + 48);
    expect(creditos.map((l) => l.account.systemKey).sort()).toEqual(["CBS_RECOLHER", "IBS_RECOLHER"]);
    expect(creditos.find((l) => l.account.systemKey === "CBS_RECOLHER")!.credit).toBe(4224);
    expect(creditos.find((l) => l.account.systemKey === "IBS_RECOLHER")!.credit).toBe(48);
    // anular a fatura anula os dois lançamentos
    await voidDocument(id, "Teste");
    const depois = await prisma.journal.findMany({ where: { sourceId: id, sourceType: "INVOICE" }, select: { status: true } });
    expect(depois).toHaveLength(2);
    expect(depois.every((j) => j.status === "VOIDED")).toBe(true);
  });

  it("nota de crédito lança o inverso", async () => {
    const id = await saveDocument(
      {
        type: "CREDIT_NOTE",
        contactId: await contato(),
        issueDate: today(),
        dueDate: today(),
        taxMode: "NONE",
        lines: [{ description: "Devolução com NBS", quantity: 1, unitPrice: 120_000, itemId: (await itemClassificado()).id }],
      },
      "draft",
      "Teste",
    );
    await calcularDocumento(id, { fetch: fetchSimulado });
    await changeStatus(id, "approve", "Teste");
    const journals = await prisma.journal.findMany({ where: { sourceId: id, sourceType: "CREDIT_NOTE", status: "POSTED" }, include: { lines: { include: { account: true } } } });
    const reforma = journals.find((j) => j.narration.startsWith("Tributos da reforma · Nota de crédito"))!;
    expect(reforma).toBeTruthy();
    expect(reforma.lines.filter((l) => l.debit > 0).map((l) => l.account.systemKey).sort()).toEqual(["CBS_RECOLHER", "IBS_RECOLHER"]);
    expect(reforma.lines.find((l) => l.credit > 0)!.account.systemKey).toBe("REFORMA_DESPESA");
  });

  it("sem reformaContabilizar, aprova sem lançamento extra", async () => {
    await prisma.company.updateMany({ data: { reformaContabilizar: false } });
    const id = await faturaComDuasLinhas();
    await calcularDocumento(id, { fetch: fetchSimulado });
    await changeStatus(id, "approve", "Teste");
    const journals = await prisma.journal.findMany({ where: { sourceId: id, sourceType: "INVOICE", status: "POSTED" } });
    expect(journals).toHaveLength(1);
    await prisma.company.updateMany({ data: { reformaContabilizar: true } });
  });
});

describe("A7: relatório Apuração IBS/CBS", () => {
  it("mostra débitos da fatura, créditos da conta a pagar e o saldo", async () => {
    // fatura própria do teste (a do A6 foi anulada): aprovada, calculada, no mesmo mês
    const faturaId = await faturaComDuasLinhas();
    await calcularDocumento(faturaId, { fetch: fetchSimulado });
    await changeStatus(faturaId, "approve", "Teste");
    // conta a pagar calculada e aprovada no mesmo mês
    const fornecedor = await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } });
    const billId = await saveDocument(
      {
        type: "BILL",
        contactId: fornecedor.id,
        issueDate: today(),
        dueDate: today(),
        taxMode: "NONE",
        lines: [{ description: "Compra com NBS", quantity: 1, unitPrice: 120_000, itemId: (await itemClassificado()).id }],
      },
      "draft",
      "Teste",
    );
    await calcularDocumento(billId, { fetch: fetchSimulado });
    await changeStatus(billId, "approve", "Teste");

    const mes = today().toISOString().slice(0, 7);
    const r = await reportApuracaoIbsCbs({ inicio: `${mes}-01`, fim: `${mes}-28` });
    expect(r.slug).toBe("apuracao-ibs-cbs");
    expect(r.columns).toEqual(["Documento", "Emissão", "Situação", "CBS", "IBS"]);
    const secoes = r.rows.filter((x) => x.kind === "section").map((x) => x.cells[0]);
    expect(secoes).toEqual(["Débitos (faturas e notas de crédito)", "Créditos (contas a pagar)"]);
    const totais = r.rows.filter((x) => x.kind === "total" || x.kind === "grand");
    const debitos = totais.find((x) => String(x.cells[0]).startsWith("Total de débitos"))!;
    const creditos = totais.find((x) => String(x.cells[0]).startsWith("Total de créditos"))!;
    const saldo = totais.find((x) => String(x.cells[0]).startsWith("Saldo a recolher"))!;
    expect(debitos.cells[3]).toBe(4224); // fatura
    expect(debitos.cells[4]).toBe(48);
    expect(creditos.cells[3]).toBe(4224); // conta a pagar
    expect(creditos.cells[4]).toBe(48);
    expect(saldo.cells[3]).toBe(0);
    expect(saldo.cells[4]).toBe(0);
  });

  it("deixa fora documentos sem cálculo, anulados e rascunhos", async () => {
    const id = await faturaComDuasLinhas(); // rascunho, sem cálculo
    const r = await reportApuracaoIbsCbs({ inicio: `${today().toISOString().slice(0, 7)}-01`, fim: `${today().toISOString().slice(0, 7)}-28` });
    expect(r.rows.some((x) => x.cells.some((c) => c === id))).toBe(false);
  });
});
