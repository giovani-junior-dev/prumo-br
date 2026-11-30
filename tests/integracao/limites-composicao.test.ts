// Spec 14, 2ª revisão G1: texto que o próprio sistema compõe (referência derivada, cópia, descrição
// montada, registro antigo) cabe no campo de destino com "…" e nunca para um fluxo interno ou uma rotina.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { caber, LIMITES } from "@/lib/limites";
import { saveDocument } from "@/lib/servicos/documentos";
import { comoUsuario } from "./sessao";

const a = (n: number, c = "a") => c.repeat(n);
const cliente = async () => (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
const fornecedor = async () => (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id;
const cortado = (s: string | null | undefined, limite: number) => {
  expect(s!.length).toBe(limite);
  expect(s!.endsWith("…")).toBe(true);
};

afterAll(async () => {
  await prisma.$disconnect();
});

describe("G1 caber()", () => {
  it("corta com reticências no limite de destino e deixa o texto curto como está", () => {
    expect(caber("abcdef", 4)).toBe("abc…");
    expect(caber("abcd", 4)).toBe("abcd");
    expect(caber("", 4)).toBe("");
  });
});

describe("G1 fluxos internos com texto acima do limite de destino", () => {
  it("conciliar linha do extrato com histórico de 82 caracteres com a fatura (referência do pagamento)", async () => {
    await comoUsuario("ADMIN");
    const { importStatement, reconcileMatch } = await import("@/lib/servicos/banco");
    const docId = await saveDocument({ type: "INVOICE", contactId: await cliente(), issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 15_000 }] }, "approve", "Teste");
    const banco = await prisma.bankAccount.findFirstOrThrow({ orderBy: { account: { code: "asc" } } });
    const payee = "PIX RECEBIDO - CLINICA ODONTOLOGICA SAO JOSE DOS CAMPOS LTDA - CNPJ 12345678000190";
    expect(payee.length).toBeGreaterThan(LIMITES.referencia);
    await importStatement(banco.id, "extrato.csv", `data;historico;valor\n02/11/2026;${payee};150,00\n`);
    const linha = await prisma.statementLine.findFirstOrThrow({ where: { bankAccountId: banco.id, payee } });
    await reconcileMatch(linha.id, "DOCUMENT", docId, "Teste");
    cortado((await prisma.payment.findFirstOrThrow({ where: { documentId: docId } })).reference, LIMITES.referencia);
  });

  it("faturar projeto com nome de 80 caracteres e apontamento com descrição longa", async () => {
    await comoUsuario("ADMIN");
    const { invoiceProject } = await import("@/lib/servicos/projetos");
    const u = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const nome = "Implantação do ERP e migração de dados da Clínica Odontológica São José — fase 2";
    const p = await prisma.project.create({ data: { name: nome, contactId: await cliente(), status: "IN_PROGRESS" } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Desenvolvimento", rate: 15_000 } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: today(), minutes: 90, description: a(LIMITES.descricao) } });
    const id = await invoiceProject(p.id, "Teste", { horas: "DETALHADO", despesas: "NENHUMA" });
    const doc = await prisma.document.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    cortado(doc.reference, LIMITES.referencia);
    // integração com a frente B: a linha de horas termina em "(1h30 × R$ 150,00/h)", que observacaoDoRateio lê de
    // volta; o corte é no texto do apontamento, e o fim fica inteiro
    const linha = doc.lines[0].description;
    expect(linha.length).toBe(LIMITES.descricao);
    expect(linha).toMatch(/a… \(1h30 × R\$\s?150,00\/h\)$/);
  });

  it("registrar como ativo a linha de conta a pagar com descrição de 500 caracteres", async () => {
    await comoUsuario("ADMIN");
    const { criarAtivoDaLinha } = await import("@/lib/servicos/ativos");
    const conta = await prisma.account.findFirstOrThrow({ where: { type: "FIXED_ASSET", code: "1.2.02" } });
    const id = await saveDocument({ type: "BILL", contactId: await fornecedor(), issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: a(LIMITES.descricao, "c"), quantity: 1, unitPrice: 500_000, accountId: conta.id }] }, "approve", "Teste");
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: id } });
    const ativo = await prisma.asset.findUniqueOrThrow({ where: { id: await criarAtivoDaLinha(linha.id) } });
    cortado(ativo.name, LIMITES.nome);
    cortado(ativo.description, LIMITES.descricao);
  });

  it("conta a pagar com mais de 500 linhas (NF-e tem até 990 itens, mais as linhas de crédito)", async () => {
    await comoUsuario("ADMIN");
    const linhas = Array.from({ length: 995 }, (_, i) => ({ description: `Item ${i + 1}`, quantity: 1, unitPrice: 100 }));
    const id = await saveDocument({ type: "BILL", contactId: await fornecedor(), issueDate: today(), dueDate: today(), taxMode: "NONE", lines: linhas }, "draft", "Teste");
    expect(await prisma.documentLine.count({ where: { documentId: id } })).toBe(995);
    expect(LIMITES.linhasDocumento).toBe(1000);
  }, 120_000);

  it("rotina de recorrência com modelo antigo de texto acima dos limites gera o documento", async () => {
    await comoUsuario("ADMIN");
    const { gerarRecorrentes } = await import("@/lib/servicos/vendas");
    const modelo = await saveDocument(
      { type: "INVOICE", contactId: await cliente(), issueDate: today(), dueDate: today(), taxMode: "NONE", recurring: true, frequency: "MENSAL", nextRunDate: today(), endDate: today(), lines: [{ description: "Mensalidade", quantity: 1, unitPrice: 10_000 }] },
      "draft",
      "Teste",
    );
    // gravado antes dos limites: maior que qualquer limite novo
    await prisma.document.update({ where: { id: modelo }, data: { reference: a(300, "r"), title: a(300, "t"), terms: a(6000, "x") } });
    await prisma.documentLine.updateMany({ where: { documentId: modelo }, data: { description: a(900, "d") } });
    const r = await gerarRecorrentes(today());
    expect(r.erros).toEqual([]);
    const gerado = await prisma.document.findFirstOrThrow({ where: { generatedFromId: modelo }, include: { lines: true } });
    cortado(gerado.reference, LIMITES.referencia);
    cortado(gerado.title, LIMITES.assunto);
    cortado(gerado.terms, LIMITES.observacao);
    cortado(gerado.lines[0].description, LIMITES.descricao);
  });

  it("copiar documento antigo com termos e linha acima dos limites", async () => {
    await comoUsuario("ADMIN");
    const { copiarDocumento } = await import("@/lib/servicos/vendas");
    const id = await saveDocument({ type: "QUOTE", contactId: await cliente(), issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 10_000 }] }, "draft", "Teste");
    await prisma.document.update({ where: { id }, data: { terms: a(6000, "x") } });
    await prisma.documentLine.updateMany({ where: { documentId: id }, data: { description: a(900, "d") } });
    const copia = await prisma.document.findUniqueOrThrow({ where: { id: await copiarDocumento(id, "INVOICE", "Teste") }, include: { lines: true } });
    cortado(copia.terms, LIMITES.observacao);
    cortado(copia.lines[0].description, LIMITES.descricao);
  });
});

describe("S2 cópias gravadas direto no banco cabem no limite com reticências", () => {
  it("duplicar projeto, tema e visão com o nome no limite", async () => {
    await comoUsuario("ADMIN");
    const { duplicateProject } = await import("@/lib/servicos/projetos");
    const { duplicarTema } = await import("@/lib/documentos/temas");
    const { duplicarVisao } = await import("@/app/acoes/listas");
    const { form } = await import("./sessao");
    const p = await prisma.project.create({ data: { name: a(LIMITES.nome, "p"), contactId: await cliente(), status: "IN_PROGRESS" } });
    cortado((await prisma.project.findUniqueOrThrow({ where: { id: await duplicateProject(p.id) } })).name, LIMITES.nome);
    const tema = await prisma.documentTheme.create({ data: { name: a(LIMITES.nomeCurto, "t") } });
    cortado((await duplicarTema(tema.id)).name, LIMITES.nomeCurto);
    const u = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const visao = await prisma.savedView.create({ data: { userId: u.id, list: "contatos", name: a(LIMITES.nomeCurto, "v"), query: "" } });
    expect((await duplicarVisao(undefined, form({ id: visao.id })))?.error).toBeUndefined();
    cortado((await prisma.savedView.findFirstOrThrow({ where: { userId: u.id, name: { startsWith: "vvv" }, NOT: { id: visao.id } } })).name, LIMITES.nomeCurto);
  });
});
