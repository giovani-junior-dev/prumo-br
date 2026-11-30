// Spec 05 (vendas): regras que gravam no banco — importação, cópia, edição após aprovação,
// recorrência, sinal, envio, link público e lembretes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { confirmarImportacao, previaImportacao } from "@/lib/importar/servidor";
import { configImportacaoFaturas } from "@/lib/vendas/importar";
import { comoUsuario } from "./sessao";
import { hashToken } from "@/lib/tokens";

// Arquivos gerados (anexos, PDFs dos e-mails) numa pasta temporária, apagada no fim.
const pastaArquivos = mkdtempSync(path.join(tmpdir(), "prumo-vendas-"));
afterAll(async () => {
  delete process.env.STORAGE_DIR;
  rmSync(pastaArquivos, { recursive: true, force: true });
  await prisma.$disconnect();
});
beforeAll(async () => {
  process.env.STORAGE_DIR = pastaArquivos;
  await comoUsuario("FINANCEIRO");
});

const arquivo = (texto: string) => {
  const fd = new FormData();
  fd.set("arquivo", new File([texto], "faturas.csv", { type: "text/csv" }));
  return fd;
};

describe("V07: importar faturas", () => {
  const CSV = [
    "numero;contato;emissao;vencimento;referencia;item;descricao;quantidade;preco;desconto;conta;aliquota",
    "IMP-001;Abreu & Wells Contadores;01/11/2026;16/11/2026;Contrato 12;;Consultoria;2;150,00;;4.1.01;",
    "IMP-001;Abreu & Wells Contadores;01/11/2026;16/11/2026;Contrato 12;DEV-H;Hora técnica;1;180,00;10;;",
    ";Padaria Nova do Arquivo;02/11/2026;;;;Treinamento;1;500,00;;4.1.03;Isento",
  ].join("\n");

  it("prévia agrupa por número, mostra o contato novo e não grava nada", async () => {
    const antes = await prisma.document.count();
    const p = await previaImportacao(arquivo(CSV), await configImportacaoFaturas("DRAFT"));
    expect(p.erros).toEqual([]);
    expect(p.validas).toBe(3);
    expect(p.amostra.map((l) => l.contatoNovo)).toEqual(["false", "false", "true"]);
    expect(await prisma.document.count()).toBe(antes);
    expect(await prisma.contact.count({ where: { name: "Padaria Nova do Arquivo" } })).toBe(0);
  });

  it("número que já existe é erro na prévia", async () => {
    const existente = await prisma.document.create({
      data: { type: "INVOICE", number: "IMP-EXISTE", contactId: (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id, issueDate: new Date(), status: "DRAFT" },
    });
    const p = await previaImportacao(arquivo(`numero;contato;emissao;descricao;quantidade;preco\n${existente.number};Abreu & Wells Contadores;01/11/2026;X;1;10,00`), await configImportacaoFaturas("DRAFT"));
    expect(p.erros).toEqual([{ linha: 2, campo: "numero", mensagem: `Já existe a fatura ${existente.number}.` }]);
  });

  it("confirmar grava uma fatura por número, cria o contato e aprova quando pedido", async () => {
    const r = await confirmarImportacao(arquivo(CSV), await configImportacaoFaturas("AUTHORISED"));
    expect(r).toEqual({ ok: "2 fatura(s) importada(s), 1 contato(s) criado(s)." });
    const f1 = await prisma.document.findUniqueOrThrow({ where: { type_number: { type: "INVOICE", number: "IMP-001" } }, include: { lines: { orderBy: { position: "asc" } } } });
    expect(f1.status).toBe("AUTHORISED");
    expect(f1.reference).toBe("Contrato 12");
    expect(f1.lines.map((l) => [l.description, l.quantity, l.unitPrice, l.discountPct])).toEqual([
      ["Consultoria", 2, 15_000, 0],
      ["Hora técnica", 1, 18_000, 10],
    ]);
    expect(f1.total).toBe(30_000 + 16_200);
    expect(await prisma.journal.count({ where: { sourceId: f1.id, status: "POSTED" } })).toBe(1);
    const novo = await prisma.contact.findFirstOrThrow({ where: { name: "Padaria Nova do Arquivo" } });
    expect(novo.isCustomer).toBe(true);
    const f2 = await prisma.document.findFirstOrThrow({ where: { type: "INVOICE", contactId: novo.id } });
    expect(f2.number).toMatch(/^FAT-\d{4}$/);
    expect(f2.total).toBe(50_000);
  });
});

// ---------- Fase 1.4 ----------
import { orcamentosEmMassa } from "@/lib/servicos/vendas";
import { saveDocument, type DocumentInput, type Intent } from "@/lib/servicos/documentos";
import { today } from "@/lib/contabil/datas";

const cliente = async () => (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
const linhas = (unitPrice = 100_000) => [{ description: "Serviço", quantity: 1, unitPrice }];
const novoDoc = async (type: DocumentInput["type"], extra: Partial<DocumentInput> = {}, intent: Intent = "draft") =>
  saveDocument({ type, contactId: await cliente(), issueDate: today(), dueDate: today(), taxMode: "NONE", lines: linhas(), ...extra }, intent, "Teste");
const orcamento = async (status: string) => {
  const id = await novoDoc("QUOTE", {}, "send");
  if (status !== "SENT") await prisma.document.update({ where: { id }, data: { status } });
  return id;
};
const statusDe = async (id: string) => (await prisma.document.findUniqueOrThrow({ where: { id } })).status;

describe("X04: ações em massa de orçamento", () => {
  it("recusa os enviados e ignora os que o status não permite", async () => {
    const [a, b, c] = [await orcamento("SENT"), await orcamento("SENT"), await orcamento("INVOICED")];
    const r = await orcamentosEmMassa([a, b, c], "recusar", "Teste");
    expect(r).toMatchObject({ feitos: 2, ignorados: 1, mensagem: "2 orçamento(s) recusado(s). 1 ignorado(s): o status não permite." });
    expect([await statusDe(a), await statusDe(b), await statusDe(c)]).toEqual(["DECLINED", "DECLINED", "INVOICED"]);
    expect(await prisma.history.count({ where: { documentId: a, action: "Marcado como recusado" } })).toBe(1);
  });

  it("marca os aceitos como faturados", async () => {
    const a = await orcamento("ACCEPTED");
    expect((await orcamentosEmMassa([a], "faturado", "Teste")).feitos).toBe(1);
    expect(await statusDe(a)).toBe("INVOICED");
  });

  it("fatura recorrente criada do orçamento aceito guarda a origem e fatura o orçamento", async () => {
    const q = await orcamento("ACCEPTED");
    const id = await novoDoc("INVOICE", { sourceId: q, recurring: true, frequency: "MENSAL" });
    const f = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(f).toMatchObject({ sourceId: q, recurring: true, frequency: "MENSAL" });
    expect(await statusDe(q)).toBe("INVOICED");
    expect(await prisma.history.count({ where: { documentId: q, action: "Convertido em fatura" } })).toBe(1);
  });
});

// ---------- Fase 2.2 ----------
import { salvarDocumento } from "@/app/acoes/documentos";
import { destinoDoRedirect, form } from "./sessao";

describe("V19: salvar e seguir", () => {
  const payload = async (type: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      type,
      contactId: (await prisma.contact.findFirstOrThrow({ where: type === "BILL" ? { isSupplier: true } : { isCustomer: true } })).id,
      issueDate: "2026-11-10",
      dueDate: "2026-11-20",
      taxMode: "NONE",
      lines: [{ description: "Serviço", quantity: 1, unitPrice: 1_237 }], // valor incomum: não casa com linhas de extrato de outros testes
      ...extra,
    });
  const salvar = async (type: string, intent: string, then: string, extra: Record<string, unknown> = {}) =>
    destinoDoRedirect(salvarDocumento(undefined, form({ payload: await payload(type, extra), intent, then })));

  it("Salvar e criar outra volta para o editor vazio do mesmo tipo", async () => {
    expect(await salvar("INVOICE", "draft", "nova")).toBe("/vendas/faturas/nova");
    expect(await salvar("CREDIT_NOTE", "draft", "nova")).toBe("/vendas/faturas/nova?tipo=nota");
    expect(await salvar("QUOTE", "draft", "nova")).toBe("/vendas/orcamentos/novo");
  });

  it("Aprovar e criar outra aprova e abre o editor vazio", async () => {
    const antes = await prisma.document.count({ where: { type: "INVOICE", status: "AUTHORISED" } });
    expect(await salvar("INVOICE", "approve", "nova")).toBe("/vendas/faturas/nova");
    expect(await prisma.document.count({ where: { type: "INVOICE", status: "AUTHORISED" } })).toBe(antes + 1);
  });

  it("Aprovar e ver a próxima abre a próxima aguardando aprovação pela emissão", async () => {
    const segunda = await novoDoc("INVOICE", { issueDate: new Date(Date.UTC(2020, 0, 3, 12)) }, "submit");
    const primeira = await novoDoc("INVOICE", { issueDate: new Date(Date.UTC(2020, 0, 2, 12)) }, "submit");
    expect(await salvar("INVOICE", "approve", "proxima")).toBe(`/vendas/faturas/${primeira}`);
    expect(await salvar("INVOICE", "approve", "proxima", { id: primeira, number: undefined })).toBe(`/vendas/faturas/${segunda}`);
  });

  it("sem próxima, volta para a aba Aguardando aprovação", async () => {
    expect(await salvar("BILL", "approve", "proxima")).toBe("/compras/contas?aba=aprovacao");
  });
});

// ---------- Fase 2.3 ----------
import { copiarDocumento } from "@/lib/servicos/vendas";

describe("V23: copiar para", () => {
  const LINHAS = [
    { description: "Consultoria", quantity: 2, unitPrice: 5_000, discountPct: 10 },
    { description: "Deslocamento", quantity: 1, unitPrice: 1_500 },
  ];
  const resumo = (ls: { description: string; quantity: number; unitPrice: number; discountPct: number }[]) => ls.map((l) => [l.description, l.quantity, l.unitPrice, l.discountPct]);

  it("fatura vira orçamento, nova fatura ou nota de crédito em rascunho, com linhas, contato e referência", async () => {
    const id = await novoDoc("INVOICE", { lines: LINHAS }, "approve");
    const f = await prisma.document.findUniqueOrThrow({ where: { id } });
    for (const alvo of ["QUOTE", "INVOICE", "CREDIT_NOTE"] as const) {
      const c = await prisma.document.findUniqueOrThrow({ where: { id: await copiarDocumento(id, alvo, "Teste") }, include: { lines: { orderBy: { position: "asc" } } } });
      expect(c).toMatchObject({ type: alvo, status: "DRAFT", contactId: f.contactId, reference: `Cópia de ${f.number}`, total: f.total });
      expect(resumo(c.lines)).toEqual([
        ["Consultoria", 2, 5_000, 10],
        ["Deslocamento", 1, 1_500, 0],
      ]);
    }
    expect(await prisma.history.count({ where: { documentId: id, action: "Copiado" } })).toBe(3);
  });

  it("para conta a pagar o cliente que não é fornecedor não passa: pede o fornecedor", async () => {
    const id = await novoDoc("INVOICE", { lines: LINHAS });
    await expect(copiarDocumento(id, "BILL", "Teste")).rejects.toThrow("Escolha o fornecedor da cópia.");
    const fornecedor = await prisma.contact.findFirstOrThrow({ where: { isSupplier: true, isCustomer: false } });
    const despesa = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.99" } });
    const c = await prisma.document.findUniqueOrThrow({ where: { id: await copiarDocumento(id, "BILL", "Teste", { contactId: fornecedor.id }) }, include: { lines: true } });
    expect(c).toMatchObject({ type: "BILL", status: "DRAFT", contactId: fornecedor.id });
    expect(c.lines.every((l) => l.accountId === despesa.id)).toBe(true);
  });

  it("contato que é cliente e fornecedor é mantido na conta a pagar", async () => {
    const ambos = await prisma.contact.create({ data: { name: "Cliente e Fornecedor Cópia", isCustomer: true, isSupplier: true } });
    const id = await novoDoc("QUOTE", { contactId: ambos.id, lines: LINHAS });
    const c = await prisma.document.findUniqueOrThrow({ where: { id: await copiarDocumento(id, "BILL", "Teste") } });
    expect(c.contactId).toBe(ambos.id);
  });
});

// ---------- Fase 2.4 ----------
import { editarAprovada } from "@/lib/servicos/vendas";
import { recordPayment } from "@/lib/servicos/documentos";

describe("V25: editar fatura aprovada", () => {
  const umaLinha = (quantity: number, unitPrice = 10_000, itemId: string | null = null) => [{ itemId, description: "Serviço", quantity, unitPrice }];
  const edicao = async (id: string, quantity: number, unitPrice = 10_000, itemId: string | null = null) => {
    const d = await prisma.document.findUniqueOrThrow({ where: { id } });
    return editarAprovada({ id, type: "INVOICE", contactId: d.contactId, issueDate: d.issueDate, dueDate: d.dueDate, taxMode: "NONE", lines: umaLinha(quantity, unitPrice, itemId) }, "Teste");
  };
  const lancamentos = (id: string) => prisma.journal.findMany({ where: { sourceId: id, sourceType: "INVOICE" }, include: { lines: true }, orderBy: { createdAt: "asc" } });
  const pagar = async (documentId: string, amount: number) =>
    recordPayment({ documentId, amount, date: today(), bankAccountId: (await prisma.bankAccount.findFirstOrThrow()).id }, "Teste");

  it("sem pagamento: anula o lançamento antigo e lança o novo, no mesmo número", async () => {
    const id = await novoDoc("INVOICE", { lines: umaLinha(1) }, "approve");
    const antes = await prisma.document.findUniqueOrThrow({ where: { id } });
    await edicao(id, 2);
    const depois = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(depois).toMatchObject({ number: antes.number, status: "AUTHORISED", total: 20_000, amountDue: 20_000 });
    const js = await lancamentos(id);
    expect(js.map((j) => j.status)).toEqual(["VOIDED", "POSTED"]);
    expect(js[1].lines.reduce((s, l) => s + l.debit, 0)).toBe(20_000);
    expect(await prisma.history.count({ where: { documentId: id, action: "Editada após aprovação" } })).toBe(1);
  });

  it("com pagamento: só aceita novo total maior ou igual ao valor pago", async () => {
    const id = await novoDoc("INVOICE", { lines: umaLinha(1) }, "approve");
    await pagar(id, 6_000);
    await expect(edicao(id, 1, 5_000)).rejects.toThrow("O novo total não pode ser menor que o valor já pago (R$ 60,00).");
    await edicao(id, 1, 8_000);
    expect(await prisma.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "AUTHORISED", total: 8_000, amountPaid: 6_000, amountDue: 2_000 });
    await edicao(id, 1, 6_000);
    expect(await prisma.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "PAID", amountDue: 0 });
  });

  it("refaz o estoque pela diferença", async () => {
    const livro = await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" } });
    const id = await novoDoc("INVOICE", { lines: umaLinha(3, 4_990, livro.id) }, "approve");
    const depoisDeAprovar = (await prisma.item.findUniqueOrThrow({ where: { id: livro.id } })).quantityOnHand;
    await edicao(id, 5, 4_990, livro.id);
    expect((await prisma.item.findUniqueOrThrow({ where: { id: livro.id } })).quantityOnHand).toBe(depoisDeAprovar - 2);
  });

  it("respeita a data de bloqueio e não muda nada quando recusa", async () => {
    const id = await novoDoc("INVOICE", { issueDate: new Date(Date.UTC(2026, 0, 10, 12)), dueDate: new Date(Date.UTC(2026, 0, 20, 12)), lines: umaLinha(1) }, "approve");
    await prisma.company.update({ where: { id: "empresa" }, data: { hardLockDate: new Date(Date.UTC(2026, 0, 31, 12)) } });
    try {
      await expect(edicao(id, 4)).rejects.toThrow("Período bloqueado até 31/01/2026.");
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).total).toBe(10_000);
    } finally {
      await prisma.company.update({ where: { id: "empresa" }, data: { hardLockDate: null } });
    }
  });

  it("rascunho não passa por aqui", async () => {
    const id = await novoDoc("INVOICE", { lines: umaLinha(1) });
    await expect(edicao(id, 2)).rejects.toThrow("Só documentos aprovados são editados assim.");
  });
});

// ---------- Fase 2.5 ----------
import { gerarRecorrentes } from "@/lib/servicos/vendas";
import { rotinas } from "@/lib/agenda";

describe("V10: recorrência que gera", () => {
  const D = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d, 12));
  const HOJE = D(2026, 11, 14);
  const modelo = async (extra: Partial<DocumentInput>, intent: Intent = "draft") =>
    novoDoc("INVOICE", { issueDate: D(2026, 8, 31), dueDate: D(2026, 9, 10), recurring: true, frequency: "MENSAL", ...extra }, intent);
  const geradas = (id: string) => prisma.document.findMany({ where: { generatedFromId: id }, orderBy: { issueDate: "asc" } });

  it("gera as devidas até hoje, uma por período, aplica a ação e avança a próxima data", async () => {
    const id = await modelo({ nextRunDate: D(2026, 9, 30), recurringAction: "APPROVE", dueDays: 10 }, "approve");
    const r = await gerarRecorrentes(HOJE);
    expect(r.erros).toEqual([]);
    const gs = await geradas(id);
    expect(gs.map((g) => [g.issueDate, g.dueDate, g.status, g.recurring])).toEqual([
      [D(2026, 9, 30), D(2026, 10, 10), "AUTHORISED", false],
      [D(2026, 10, 31), D(2026, 11, 10), "AUTHORISED", false],
    ]);
    expect(await prisma.journal.count({ where: { sourceId: { in: gs.map((g) => g.id) }, status: "POSTED" } })).toBe(2);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).nextRunDate).toEqual(D(2026, 11, 30));
  });

  it("rodar de novo no mesmo dia não duplica", async () => {
    const id = await modelo({ nextRunDate: D(2026, 10, 31) });
    await gerarRecorrentes(HOJE);
    await gerarRecorrentes(HOJE);
    expect((await geradas(id)).length).toBe(1);
  });

  it("documento já gerado para a data (execução interrompida) não é gerado de novo", async () => {
    const id = await modelo({ nextRunDate: D(2026, 10, 31) });
    const m = await prisma.document.findUniqueOrThrow({ where: { id } });
    await prisma.document.create({ data: { type: "INVOICE", number: `${m.number}-R`, contactId: m.contactId, issueDate: D(2026, 10, 31), status: "DRAFT", generatedFromId: id } });
    await gerarRecorrentes(HOJE);
    expect((await geradas(id)).length).toBe(1);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).nextRunDate).toEqual(D(2026, 11, 30));
  });

  it("para no fim e não gera recorrência pausada", async () => {
    const fim = await modelo({ issueDate: D(2026, 8, 1), dueDate: D(2026, 8, 10), nextRunDate: D(2026, 9, 1), endDate: D(2026, 10, 15) });
    const pausada = await modelo({ nextRunDate: D(2026, 9, 30), recurringPaused: true });
    await gerarRecorrentes(HOJE);
    expect((await geradas(fim)).map((g) => g.issueDate)).toEqual([D(2026, 9, 1), D(2026, 10, 1)]);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: fim } })).nextRunDate).toBeNull();
    expect(await geradas(pausada)).toEqual([]);
  });

  it("vale também para conta a pagar recorrente", async () => {
    const fornecedor = await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } });
    const id = await novoDoc("BILL", { contactId: fornecedor.id, issueDate: D(2026, 10, 5), dueDate: D(2026, 10, 15), recurring: true, frequency: "MENSAL", nextRunDate: D(2026, 11, 5), recurringAction: "APPROVE" });
    await gerarRecorrentes(HOJE);
    expect((await geradas(id)).map((g) => [g.type, g.status])).toEqual([["BILL", "AUTHORISED"]]);
  });

  it("a rotina faturas:recorrentes está na agenda", () => {
    expect(rotinas().map((r) => r.chave)).toContain("faturas:recorrentes");
  });
});

// ---------- Fase 2.6 ----------
import { definirTemaPadrao, duplicarTema, garantirTemaPadrao, temaDoDocumento } from "@/lib/documentos/temas";
import { pdfDoDocumento, pdfDePrevia } from "@/lib/documentos/pdf";
import { salvarAnexo } from "@/lib/anexos";

describe("V17: temas de documento", () => {
  it("o tema padrão nasce dos campos de modelo da empresa, uma vez só", async () => {
    // qualquer arquivo que gera PDF (compras, boletos, SMTP...) cria o tema padrão; a ordem dos arquivos muda com o
    // cache do vitest. Esta é a única isolação do V17: o teste começa sem tema.
    await prisma.document.updateMany({ where: { themeId: { not: null } }, data: { themeId: null } });
    await prisma.documentTheme.deleteMany();
    await prisma.company.update({ where: { id: "empresa" }, data: { invoiceColor: "#123456", invoiceFooter: "Rodapé da empresa", paymentInfo: "Pix na chave CNPJ", showTaxColumn: false } });
    const t = await garantirTemaPadrao();
    expect(t).toMatchObject({ isDefault: true, color: "#123456", footer: "Rodapé da empresa", paymentInfo: "Pix na chave CNPJ", showTaxColumn: false, layout: "CLASSICO" });
    expect((await garantirTemaPadrao()).id).toBe(t.id);
    expect(await prisma.documentTheme.count()).toBe(1);
  });

  it("duplicar cria cópia que não é padrão; definir padrão deixa só um", async () => {
    const padrao = await garantirTemaPadrao();
    const copia = await duplicarTema(padrao.id);
    expect(copia).toMatchObject({ name: `${padrao.name} (cópia)`, isDefault: false, color: padrao.color });
    await definirTemaPadrao(copia.id);
    expect((await prisma.documentTheme.findMany({ where: { isDefault: true } })).map((t) => t.id)).toEqual([copia.id]);
    await definirTemaPadrao(padrao.id);
  });

  it("o documento usa o tema escolhido ou, sem tema, o padrão", async () => {
    const padrao = await garantirTemaPadrao();
    const moderno = await prisma.documentTheme.create({ data: { name: "Moderno azul", layout: "MODERNO", color: "#1d4ed8" } });
    expect((await temaDoDocumento(moderno.id)).id).toBe(moderno.id);
    expect((await temaDoDocumento(null)).id).toBe(padrao.id);
    const id = await novoDoc("INVOICE", { themeId: moderno.id });
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).themeId).toBe(moderno.id);
  });

  it("o PDF sai nos três layouts, com e sem logo, e a prévia usa dados de exemplo", async () => {
    const id = await novoDoc("INVOICE", {}, "approve");
    for (const layout of ["CLASSICO", "MODERNO", "COMPACTO"]) {
      const t = await prisma.documentTheme.create({ data: { name: `Tema ${layout}`, layout, font: layout === "COMPACTO" ? "TIMES" : "HELVETICA", showTaxColumn: layout !== "COMPACTO" } });
      await prisma.document.update({ where: { id }, data: { themeId: t.id } });
      const bytes = await pdfDoDocumento(id);
      expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    }
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await salvarAnexo({ ownerType: "COMPANY", ownerId: "empresa", fileName: "logo.png", bytes: png });
    expect((await pdfDoDocumento(id)).byteLength).toBeGreaterThan(1000);
    expect(Buffer.from(await pdfDePrevia((await garantirTemaPadrao()).id)).subarray(0, 5).toString()).toBe("%PDF-");
  });
});

// ---------- Fase 2.7 ----------
import { pedirSinal } from "@/lib/servicos/vendas";
import { changeStatus, convertDocument } from "@/lib/servicos/documentos";

describe("X05: sinal", () => {
  const saldoSinal = async () => {
    const conta = await prisma.account.findUnique({ where: { systemKey: "DEPOSITS" } });
    if (!conta) return 0;
    const s = await prisma.journalLine.aggregate({ where: { accountId: conta.id, journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
    return (s._sum.credit ?? 0) - (s._sum.debit ?? 0);
  };
  const pagarTudo = async (documentId: string) => {
    const d = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    await recordPayment({ documentId, amount: d.amountDue, date: today(), bankAccountId: (await prisma.bankAccount.findFirstOrThrow()).id }, "Teste");
  };

  it("ponta a ponta: sinal do orçamento aceito, pago e descontado na fatura final zera o adiantamento", async () => {
    const antes = await saldoSinal();
    const q = await orcamento("ACCEPTED");
    const sinalId = await pedirSinal(q, { percentual: 30 }, "Teste");
    const sinal = await prisma.document.findUniqueOrThrow({ where: { id: sinalId }, include: { lines: { include: {} } } });
    const conta = await prisma.account.findUniqueOrThrow({ where: { systemKey: "DEPOSITS" } });
    expect(conta).toMatchObject({ code: "2.1.08", name: "Adiantamentos de clientes", type: "CURRENT_LIABILITY" });
    expect(sinal).toMatchObject({ type: "INVOICE", status: "AUTHORISED", total: 30_000, depositForId: q });
    expect(sinal.lines.map((l) => l.accountId)).toEqual([conta.id]);
    expect(await saldoSinal()).toBe(antes + 30_000);

    await pagarTudo(sinalId);
    const finalId = await convertDocument(q, "INVOICE", "Teste");
    const final = await prisma.document.findUniqueOrThrow({ where: { id: finalId }, include: { lines: { orderBy: { position: "asc" } } } });
    expect(final.total).toBe(70_000);
    expect(final.lines.at(-1)).toMatchObject({ accountId: conta.id, unitPrice: -30_000, lineAmount: -30_000, description: `Sinal pago (${sinal.number})` });

    await changeStatus(finalId, "approve", "Teste");
    expect(await saldoSinal()).toBe(antes);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: finalId } })).amountDue).toBe(70_000);
  });

  it("fatura em rascunho pede sinal em valor e desconta o pago ao aprovar", async () => {
    const antes = await saldoSinal();
    const inv = await novoDoc("INVOICE", { lines: linhas(50_000) });
    const sinalId = await pedirSinal(inv, { valor: 10_000 }, "Teste");
    await pagarTudo(sinalId);
    await changeStatus(inv, "approve", "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: inv } })).toMatchObject({ status: "AUTHORISED", total: 40_000, amountDue: 40_000 });
    expect(await saldoSinal()).toBe(antes);
  });

  it("não passa do valor em aberto e só vale para orçamento aceito ou fatura não aprovada", async () => {
    const q = await orcamento("ACCEPTED");
    await pedirSinal(q, { valor: 60_000 }, "Teste");
    await expect(pedirSinal(q, { valor: 50_000 }, "Teste")).rejects.toThrow("O sinal não pode passar do valor em aberto do documento (R$ 400,00).");
    await expect(pedirSinal(await orcamento("SENT"), { percentual: 10 }, "Teste")).rejects.toThrow("Peça o sinal de orçamento aceito ou de fatura ainda não aprovada.");
    await expect(pedirSinal(q, {}, "Teste")).rejects.toThrow("Informe o valor ou o percentual do sinal.");
  });
});

// ---------- Fase 3.2 ----------
import { abrirLink, linkDoDocumento, revogarLink } from "@/lib/servicos/link-publico";
import { GET as pdfPublico } from "@/app/p/[token]/pdf/route";
import { authConfig } from "@/auth.config";

describe("V22: link público", () => {
  const pedir = (token: string) => pdfPublico(new Request(`http://localhost/p/${token}/pdf`), { params: Promise.resolve({ token }) });

  it("token de 32 bytes em base64url, reaproveitado enquanto não é revogado", async () => {
    const id = await novoDoc("INVOICE", {}, "approve");
    const a = await linkDoDocumento(id);
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await linkDoDocumento(id)).id).toBe(a.id);
  });

  it("abrir registra a visualização uma vez por dia e o PDF público sai sem login", async () => {
    await comoUsuario(null);
    const id = await novoDoc("INVOICE", {}, "approve");
    const { token } = await linkDoDocumento(id);
    expect((await abrirLink(token))?.doc.id).toBe(id);
    await abrirLink(token);
    expect(await prisma.history.count({ where: { documentId: id, action: "Visualizada pelo cliente" } })).toBe(1);
    expect(await prisma.documentShare.findFirstOrThrow({ where: { tokenHash: hashToken(token) } })).toMatchObject({ views: 2 });
    const r = await pedir(token);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    await comoUsuario("FINANCEIRO");
  });

  it("link revogado ou desconhecido devolve 404", async () => {
    const id = await novoDoc("INVOICE", {}, "approve");
    const { token } = await linkDoDocumento(id);
    await revogarLink(id, "Teste");
    expect(await abrirLink(token)).toBeNull();
    expect((await pedir(token)).status).toBe(404);
    expect((await pedir("nao-existe")).status).toBe(404);
    expect((await linkDoDocumento(id)).token).not.toBe(token);
  });

  it("o proxy libera /p/* sem login e continua exigindo login no resto", () => {
    const autorizado = (caminho: string) =>
      authConfig.callbacks.authorized({ auth: null, request: { nextUrl: new URL(`http://localhost${caminho}`) } } as unknown as Parameters<typeof authConfig.callbacks.authorized>[0]);
    expect(autorizado("/p/abc")).toBe(true);
    expect(autorizado("/p/abc/pdf")).toBe(true);
    expect(autorizado("/vendas/faturas")).toBe(false);
  });
});

// ---------- Fase 3.1 ----------
import { existsSync } from "node:fs";
import { enviarDocumento, enviarEmMassa, rascunhoDeEnvio } from "@/lib/servicos/cobranca";

describe("V21: enviar por e-mail", () => {
  const BASE = "http://prumo.test";
  const ultimaMensagem = (id: string) => prisma.emailMessage.findFirstOrThrow({ where: { relatedType: "Document", relatedId: id }, orderBy: { createdAt: "desc" } });
  const contatoSemEmail = () => prisma.contact.create({ data: { name: `Sem e-mail ${Math.random()}`, isCustomer: true } });

  it("enfileira com o PDF anexado e o link público, marca como enviada e grava no histórico", async () => {
    const id = await novoDoc("INVOICE", {}, "approve");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id }, include: { contact: true } });
    const r = await rascunhoDeEnvio(id);
    expect(r.to).toBe(doc.contact.email);
    expect(r.subject).toContain(doc.number);
    await enviarDocumento({ documentId: id, to: "a@cliente.example; b@cliente.example", cc: "c@cliente.example", subject: r.subject, body: r.body, anexarPdf: true, incluirLink: true }, "Teste", BASE);
    const m = await ultimaMensagem(id);
    expect(m).toMatchObject({ status: "QUEUED", to: "a@cliente.example; b@cliente.example", cc: "c@cliente.example", subject: r.subject });
    const anexos = JSON.parse(m.attachments) as string[];
    expect(anexos).toHaveLength(1);
    expect(anexos[0].endsWith(`${doc.number}.pdf`) && existsSync(anexos[0])).toBe(true);
    const { token } = await prisma.documentShare.findFirstOrThrow({ where: { documentId: id, revokedAt: null } });
    expect(m.text).toContain(`${BASE}/p/${token}`);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).sentAt).not.toBeNull();
    expect(await prisma.history.findFirst({ where: { documentId: id, action: "Enviada por e-mail" } })).toMatchObject({ detail: "Para a@cliente.example; b@cliente.example" });
  });

  it("sem PDF e sem link, a mensagem sai sem anexo e sem o endereço público", async () => {
    const id = await novoDoc("INVOICE", {}, "approve");
    const r = await rascunhoDeEnvio(id);
    await enviarDocumento({ documentId: id, to: "a@cliente.example", subject: r.subject, body: r.body, anexarPdf: false, incluirLink: false }, "Teste", BASE);
    const m = await ultimaMensagem(id);
    expect(JSON.parse(m.attachments)).toEqual([]);
    expect(m.text).not.toContain("/p/");
    expect(m.text).not.toContain("{link}");
  });

  it("orçamento em rascunho passa a Enviado; fatura em rascunho não é enviada", async () => {
    const q = await novoDoc("QUOTE");
    await enviarDocumento({ documentId: q, to: "a@cliente.example", subject: "Orçamento", body: "Segue.", anexarPdf: false, incluirLink: false }, "Teste", BASE);
    expect(await statusDe(q)).toBe("SENT");
    const f = await novoDoc("INVOICE");
    await expect(enviarDocumento({ documentId: f, to: "a@cliente.example", subject: "x", body: "y", anexarPdf: false, incluirLink: false }, "Teste", BASE)).rejects.toThrow("Aprove o documento antes de enviar.");
  });

  it("Aprovar e enviar enfileira de verdade; contato sem e-mail fica sem envio, com aviso no histórico", async () => {
    const id = await novoDoc("INVOICE", {}, "approve_send");
    expect((await ultimaMensagem(id)).status).toBe("QUEUED");
    const sem = await contatoSemEmail();
    const outro = await novoDoc("INVOICE", { contactId: sem.id }, "approve_send");
    expect(await prisma.emailMessage.count({ where: { relatedId: outro } })).toBe(0);
    expect(await prisma.document.findUniqueOrThrow({ where: { id: outro } })).toMatchObject({ status: "AUTHORISED", sentAt: null });
    expect(await prisma.history.count({ where: { documentId: outro, action: "Não enviada" } })).toBe(1);
  });

  it("envio em massa manda as selecionadas e pula contato sem e-mail ou que não recebe", async () => {
    const a = await novoDoc("INVOICE", {}, "approve");
    const b = await novoDoc("INVOICE", { contactId: (await contatoSemEmail()).id }, "approve");
    const naoRecebe = await prisma.contact.create({ data: { name: "Não recebe e-mail", isCustomer: true, email: "x@cliente.example", receivesEmail: false } });
    const c = await novoDoc("INVOICE", { contactId: naoRecebe.id }, "approve");
    expect(await enviarEmMassa([a, b, c], "Teste", BASE)).toEqual({ enviadas: 1, ignoradas: 2, falhas: [] });
    expect(await prisma.emailMessage.count({ where: { relatedId: { in: [b, c] } } })).toBe(0);
  });
});

// ---------- Fase 3.3 ----------
import { pixDoDocumento } from "@/lib/documentos/pix-documento";
import { salvarPagamentosOnline } from "@/app/acoes/vendas";

describe("V28/S16: Pix no documento", () => {
  const ligar = (data: Record<string, unknown>) => prisma.company.update({ where: { id: "empresa" }, data });

  it("Pagamentos online grava a chave validada, nome até 25 e cidade até 15 (só ADMIN)", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarPagamentosOnline(undefined, form({ pixKey: "pix@aurora.example", pixName: "Aurora", pixCity: "Sao Paulo", pixEnabled: "on" })))?.error).toBeTruthy();
    await comoUsuario("ADMIN");
    // Integração com a spec 04: a chave é validada por validarChavePix, com o tipo.
    const salvar = (pixKeyType: string, pixKey: string) => salvarPagamentosOnline(undefined, form({ pixKeyType, pixKey, pixName: "Aurora", pixCity: "Sao Paulo", pixEnabled: "on" }));
    expect(await salvar("EMAIL", "chave ruim")).toEqual({ error: "Chave Pix: e-mail inválido." });
    expect(await salvar("CPF", "12345678901")).toEqual({ error: "Chave Pix: CPF inválido." });
    expect(await salvar("TELEFONE", "(11) 98765-4321")).toEqual({ error: "Chave Pix: telefone deve ter +55, DDD e número." });
    expect(await salvar("TELEFONE", "+55 11 98765-4321")).toEqual({ ok: "Pagamentos online salvos." });
    expect(await prisma.company.findFirstOrThrow()).toMatchObject({ pixKeyType: "TELEFONE", pixKey: "+5511987654321" });
    // spec 14 (R39): nome acima de 25 e cidade acima de 15 (BR Code) são recusados, não cortados
    expect(await salvarPagamentosOnline(undefined, form({ pixKeyType: "EMAIL", pixKey: "Pix@Aurora.example", pixName: "Aurora Serviços Digitais Ltda.", pixCity: "São Paulo", pixEnabled: "on" }))).toEqual({ error: "Nome no Pix: no máximo 25 caracteres." });
    expect(await salvarPagamentosOnline(undefined, form({ pixKeyType: "EMAIL", pixKey: "Pix@Aurora.example", pixName: "Aurora", pixCity: "São José dos Campos", pixEnabled: "on" }))).toEqual({ error: "Cidade no Pix: no máximo 15 caracteres." });
    expect(await salvarPagamentosOnline(undefined, form({ pixKeyType: "EMAIL", pixKey: "Pix@Aurora.example", pixName: "Aurora Serviços Digitais ", pixCity: "São Paulo", pixEnabled: "on" }))).toEqual({ ok: "Pagamentos online salvos." });
    expect(await prisma.company.findFirstOrThrow()).toMatchObject({ pixKeyType: "EMAIL", pixKey: "pix@aurora.example", pixName: "Aurora Serviços Digitais", pixCity: "São Paulo", pixEnabled: true });
    await comoUsuario("FINANCEIRO");
  });

  it("fatura aprovada com saldo ganha o Pix com o valor devido e o txid; desligado ou paga, não", async () => {
    await ligar({ pixKey: "pix@aurora.example", pixName: "Aurora", pixCity: "Sao Paulo", pixEnabled: true });
    const id = await novoDoc("INVOICE", {}, "approve");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
    const pix = await pixDoDocumento(doc, prisma);
    expect(pix?.payload).toContain("0118pix@aurora.example");
    expect(pix?.payload).toContain(`54${String((doc.amountDue / 100).toFixed(2).length).padStart(2, "0")}${(doc.amountDue / 100).toFixed(2)}`);
    expect(pix?.payload).toContain(txidPix(doc.number));
    expect(Buffer.from(pix!.png).subarray(1, 4).toString()).toBe("PNG");
    expect(await pixDoDocumento({ ...doc, status: "PAID", amountDue: 0 }, prisma)).toBeNull();
    expect(await pixDoDocumento({ ...doc, type: "QUOTE" }, prisma)).toBeNull();
    await ligar({ pixEnabled: false });
    expect(await pixDoDocumento(doc, prisma)).toBeNull();
  });
});
import { txidPix } from "@/lib/contabil/pix";

// ---------- Fase 4.1 ----------
import { enviarExtrato, extratoDoCliente } from "@/lib/servicos/cobranca";
import { GET as pdfExtrato } from "@/app/api/extratos/[contactId]/pdf/route";

describe("V08: extratos de cliente", () => {
  const D = (m: number, d: number) => new Date(Date.UTC(2026, m - 1, d, 12));
  const montar = async () => {
    const c = await prisma.contact.create({ data: { name: `Cliente Extrato ${Math.random()}`, isCustomer: true, email: "extrato@cliente.example" } });
    const f1 = await novoDoc("INVOICE", { contactId: c.id, issueDate: D(9, 20), dueDate: D(10, 5), lines: linhas(100_000) }, "approve");
    await recordPayment({ documentId: f1, amount: 60_000, date: D(10, 5), bankAccountId: (await prisma.bankAccount.findFirstOrThrow()).id }, "Teste");
    const f2 = await novoDoc("INVOICE", { contactId: c.id, issueDate: D(10, 10), dueDate: D(10, 25), lines: linhas(50_000) }, "approve");
    await novoDoc("CREDIT_NOTE", { contactId: c.id, issueDate: D(10, 12), dueDate: D(10, 12), lines: linhas(5_000) }, "approve");
    return { c, f1, f2 };
  };

  it("atividade: saldo inicial, faturas, notas, pagamentos e saldo final no período", async () => {
    const { c } = await montar();
    const e = await extratoDoCliente(c.id, "ATIVIDADE", D(10, 1), D(10, 31));
    expect(e.saldoInicial).toBe(100_000);
    expect(e.linhas.map((l) => [l.valor, l.saldo])).toEqual([
      [-60_000, 40_000],
      [50_000, 90_000],
      [-5_000, 85_000],
    ]);
    expect(e.saldoFinal).toBe(85_000);
  });

  it("em aberto: só o que deve, por vencimento, com a nota de crédito abatendo", async () => {
    const { c } = await montar();
    const e = await extratoDoCliente(c.id, "ABERTO", D(1, 1), D(12, 31));
    expect(e.linhas.map((l) => l.valor)).toEqual([40_000, -5_000, 50_000]);
    expect(e.saldoFinal).toBe(85_000);
  });

  it("enviar extrato enfileira o modelo STATEMENT com o PDF; a rota baixa o PDF", async () => {
    const { c } = await montar();
    await enviarExtrato({ contactId: c.id, tipo: "ATIVIDADE", inicio: D(10, 1), fim: D(10, 31) }, "Teste");
    const m = await prisma.emailMessage.findFirstOrThrow({ where: { relatedType: "Contact", relatedId: c.id } });
    expect(m.to).toBe("extrato@cliente.example");
    expect(m.text).toContain("R$ 850,00");
    expect(JSON.parse(m.attachments)).toHaveLength(1);
    const r = await pdfExtrato(new Request(`http://localhost/api/extratos/${c.id}/pdf?tipo=ATIVIDADE&inicio=2026-10-01&fim=2026-10-31`), { params: Promise.resolve({ contactId: c.id }) });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
  });
});

// ---------- Fase 4.2 ----------
import { enviarLembretes } from "@/lib/servicos/cobranca";
import { addDays } from "@/lib/contabil/datas";

describe("V09: lembretes automáticos", () => {
  // Cada teste cria a regra que testa; as regras padrão do seed ficam desligadas durante o bloco.
  let doSeed: string[] = [];
  beforeAll(async () => {
    doSeed = (await prisma.reminderRule.findMany({ where: { active: true } })).map((r) => r.id);
    await prisma.reminderRule.updateMany({ where: { id: { in: doSeed } }, data: { active: false } });
  });
  afterAll(() => prisma.reminderRule.updateMany({ where: { id: { in: doSeed } }, data: { active: true } }));
  const HOJE = today();
  const regra = (days: number, templateKey: string) => prisma.reminderRule.create({ data: { days, templateKey } });
  const fatura = async (dueOffset: number, contato: { email?: string; receivesEmail?: boolean; remindersOff?: boolean } = {}) => {
    const c = await prisma.contact.create({ data: { name: `Cliente Lembrete ${Math.random()}`, isCustomer: true, email: contato.email ?? "cobranca@cliente.example", receivesEmail: contato.receivesEmail ?? true, remindersOff: contato.remindersOff ?? false } });
    return novoDoc("INVOICE", { contactId: c.id, issueDate: addDays(HOJE, dueOffset - 30), dueDate: addDays(HOJE, dueOffset) }, "approve");
  };
  const mensagens = (id: string) => prisma.emailMessage.count({ where: { relatedType: "Document", relatedId: id } });

  it("manda no dia da regra, uma vez só, e grava o log", async () => {
    const r = await regra(-3, "REMINDER_1");
    const id = await fatura(3);
    await enviarLembretes(HOJE);
    await enviarLembretes(HOJE);
    expect(await mensagens(id)).toBe(1);
    expect(await prisma.reminderLog.count({ where: { documentId: id, ruleId: r.id } })).toBe(1);
    expect(await prisma.history.count({ where: { documentId: id, action: "Lembrete na caixa de saída" } })).toBe(1);
  });

  it("atrasado sai até 3 dias depois da data da regra", async () => {
    await regra(7, "REMINDER_2");
    const dentro = await fatura(-9);
    const fora = await fatura(-11);
    await enviarLembretes(HOJE);
    expect(await mensagens(dentro)).toBe(1);
    expect(await mensagens(fora)).toBe(0);
  });

  it("contato com lembretes desligados, que não recebe e-mail ou sem e-mail não recebe; paga também não", async () => {
    await regra(21, "REMINDER_3");
    const desligado = await fatura(-21, { remindersOff: true });
    const naoRecebe = await fatura(-21, { receivesEmail: false });
    const semEmail = await fatura(-21, { email: "" });
    const paga = await fatura(-21);
    await recordPayment({ documentId: paga, amount: (await prisma.document.findUniqueOrThrow({ where: { id: paga } })).amountDue, date: HOJE, bankAccountId: (await prisma.bankAccount.findFirstOrThrow()).id }, "Teste");
    await enviarLembretes(HOJE);
    for (const id of [desligado, naoRecebe, semEmail, paga]) expect(await mensagens(id)).toBe(0);
  });

  it("regra inativa não manda e a rotina faturas:lembretes está na agenda", async () => {
    const r = await prisma.reminderRule.create({ data: { days: 14, templateKey: "REMINDER_2", active: false } });
    const id = await fatura(-14);
    await enviarLembretes(HOJE);
    expect(await prisma.reminderLog.count({ where: { ruleId: r.id } })).toBe(0);
    expect(await mensagens(id)).toBe(0);
    expect(rotinas().map((x) => x.chave)).toContain("faturas:lembretes");
  });
});

// ---------- Correção da revisão: preço negativo só no abatimento de sinal ----------
import { contaDeSinal } from "@/lib/servicos/sinal";

describe("revisão: preço negativo só em linha de abatimento de sinal", () => {
  const receita = async () => (await prisma.account.findUniqueOrThrow({ where: { code: "4.1.01" } })).id;
  const sinal = () => prisma.$transaction((tx) => contaDeSinal(tx));

  it("recusa linha negativa solta, em qualquer outra conta", async () => {
    await expect(novoDoc("INVOICE", { lines: [...linhas(10_000), { description: "Desconto solto", quantity: 1, unitPrice: -2_000, accountId: await receita() }] })).rejects.toThrow(
      "Preço negativo só em linha de abatimento de sinal.",
    );
  });

  it("aceita na conta de adiantamentos, com total positivo", async () => {
    const id = await novoDoc("INVOICE", { lines: [...linhas(10_000), { description: "Sinal pago", quantity: 1, unitPrice: -2_000, accountId: await sinal() }] });
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).total).toBe(8_000);
  });

  it("o total nunca fica negativo", async () => {
    await expect(novoDoc("INVOICE", { lines: [...linhas(1_000), { description: "Sinal pago", quantity: 1, unitPrice: -2_000, accountId: await sinal() }] })).rejects.toThrow(
      "O total do documento não pode ficar negativo.",
    );
  });
});

// ---------- Integração: edição após aprovação com registrarMovimento (spec 06) e câmbio (spec 03) ----------
describe("V25 integrado: estoque pelo histórico de movimentos e cotação gravada", () => {
  it("a edição grava um movimento só com a diferença, sem anular e relançar o estoque", async () => {
    const livro = await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" } });
    const id = await novoDoc("INVOICE", { lines: [{ itemId: livro.id, description: "Livro", quantity: 3, unitPrice: 4_990 }] }, "approve");
    const d = await prisma.document.findUniqueOrThrow({ where: { id } });
    await editarAprovada({ id, type: "INVOICE", contactId: d.contactId, issueDate: d.issueDate, dueDate: d.dueDate, taxMode: "NONE", lines: [{ itemId: livro.id, description: "Livro", quantity: 5, unitPrice: 4_990 }] }, "Teste");
    const movs = await prisma.stockMovement.findMany({ where: { sourceId: id }, orderBy: { createdAt: "asc" } });
    expect(movs.map((m) => [m.sourceType, m.quantity])).toEqual([
      ["INVOICE", -3],
      ["INVOICE", -2],
    ]);
    expect(movs[1].note).toBe(`Edição após aprovação: Fatura ${d.number}`);
  });

  it("fatura em moeda estrangeira editada relança com a cotação gravada no documento", async () => {
    await prisma.currency.upsert({ where: { code: "USD" }, update: { enabled: true, rate: 5.42 }, create: { code: "USD", name: "Dólar americano", symbol: "US$", rate: 5.42 } });
    const id = await novoDoc("INVOICE", { currency: "USD", exchangeRate: 5, lines: linhas(10_000) }, "approve");
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).exchangeRate).toBe(5);
    await prisma.currency.update({ where: { code: "USD" }, data: { rate: 6 } });
    const d = await prisma.document.findUniqueOrThrow({ where: { id } });
    await editarAprovada({ id, type: "INVOICE", contactId: d.contactId, issueDate: d.issueDate, dueDate: d.dueDate, taxMode: "NONE", currency: "USD", lines: linhas(20_000) }, "Teste");
    const ar = await prisma.account.findUniqueOrThrow({ where: { systemKey: "AR" } });
    const posted = await prisma.journal.findFirstOrThrow({ where: { sourceId: id, sourceType: "INVOICE", status: "POSTED" }, include: { lines: true } });
    expect(posted.lines.find((l) => l.accountId === ar.id)?.debit).toBe(100_000);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).exchangeRate).toBe(5);
  });
});

// ---------- Integração: logo pela lerLogo da spec 03 ----------
import { dadosPdf } from "@/lib/documentos/pdf";
import { lerLogo } from "@/lib/logo";

describe("V17 integrado: logo do tema é o logo da empresa da spec 03", () => {
  it("o PDF do documento usa exatamente o que lerLogo devolve", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await salvarAnexo({ ownerType: "COMPANY", ownerId: "empresa", fileName: "logo-integrado.png", bytes: png });
    const id = await novoDoc("INVOICE", {}, "approve");
    const logo = await lerLogo();
    expect(logo).not.toBeNull();
    expect((await dadosPdf(id))?.logo).toEqual(logo);
  });
});

// ---------- Integração f993b23: um só caminho para relançar documento aprovado ----------
import { reclassificar } from "@/lib/servicos/reclassificar";

describe("relançar documento aprovado: reclassificar (spec 08) usa o mesmo caminho da edição", () => {
  it("reclassificar linha de fatura em dólar mantém o lançamento em reais pela cotação gravada", async () => {
    await prisma.currency.upsert({ where: { code: "USD" }, update: { enabled: true }, create: { code: "USD", name: "Dólar americano", symbol: "US$", rate: 5.42 } });
    const id = await novoDoc("INVOICE", { currency: "USD", exchangeRate: 5, lines: linhas(10_000) }, "approve");
    const ar = await prisma.account.findUniqueOrThrow({ where: { systemKey: "AR" } });
    const outra = await prisma.account.findUniqueOrThrow({ where: { code: "4.1.03" } });
    const antigo = await prisma.journal.findFirstOrThrow({ where: { sourceId: id, sourceType: "INVOICE", status: "POSTED" }, include: { lines: true } });
    const receita = antigo.lines.find((l) => l.accountId !== ar.id)!;
    expect((await reclassificar([receita.id], { accountId: outra.id })).alteradas).toBe(1);
    const novo = await prisma.journal.findFirstOrThrow({ where: { sourceId: id, sourceType: "INVOICE", status: "POSTED" }, include: { lines: true } });
    expect(novo.id).not.toBe(antigo.id);
    expect(novo.lines.find((l) => l.accountId === ar.id)?.debit).toBe(50_000);
    expect(novo.lines.find((l) => l.accountId === outra.id)?.credit).toBe(50_000);
  });
});
