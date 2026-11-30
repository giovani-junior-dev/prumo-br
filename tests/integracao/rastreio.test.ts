// Spec 02, fase 5: categorias de rastreio (até 2 ativas) propagadas do documento, do lançamento manual
// e da conciliação para as linhas do razão.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { reconcileCreate } from "@/lib/servicos/banco";
import { ledgerRows } from "@/lib/servicos/razao";
import { alternarCategoria, categoriasAtivas, criarCategoria, criarOpcao } from "@/lib/servicos/rastreio";
import { salvarCategoria } from "@/app/acoes/rastreio";
import { salvarLancamento } from "@/app/acoes/contabilidade";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(async () => {
  // spec 14: devolve a vaga das 2 categorias ativas; relatorios.test cria a sua e falhava quando rodava depois deste
  await prisma.trackingCategory.updateMany({ data: { active: false } });
  await prisma.$disconnect();
});

let regiao: { id: string };
let sul: { id: string };
let norte: { id: string };
let centro: { id: string };
let comercial: { id: string };

beforeAll(async () => {
  await prisma.trackingOption.deleteMany();
  await prisma.trackingCategory.deleteMany();
  regiao = await criarCategoria("Região");
  sul = await criarOpcao(regiao.id, "Sul");
  norte = await criarOpcao(regiao.id, "Norte");
  centro = await criarCategoria("Centro de custo");
  comercial = await criarOpcao(centro.id, "Comercial");
});

describe("categorias de rastreio", () => {
  it("as duas primeiras ocupam as posições 1 e 2", async () => {
    expect((await categoriasAtivas()).map((c) => [c.name, c.position])).toEqual([
      ["Região", 1],
      ["Centro de custo", 2],
    ]);
  });

  it("terceira categoria ativa é recusada; arquivando uma, a vaga volta", async () => {
    await expect(criarCategoria("Filial")).rejects.toThrow("No máximo 2 categorias de rastreio ativas.");
    const filial = await prisma.trackingCategory.create({ data: { name: "Filial", position: 0, active: false } });
    await expect(alternarCategoria(filial.id)).rejects.toThrow("No máximo 2 categorias de rastreio ativas.");
    await alternarCategoria(centro.id);
    await alternarCategoria(filial.id);
    expect((await categoriasAtivas()).map((c) => [c.name, c.position])).toEqual([
      ["Região", 1],
      ["Filial", 2],
    ]);
    await alternarCategoria(filial.id);
    await alternarCategoria(centro.id);
  });

  it("nome repetido e opção repetida são recusados", async () => {
    await expect(criarOpcao(regiao.id, "sul")).rejects.toThrow('Já existe a opção "Sul" nesta categoria.');
  });

  it("só ADMIN mexe nas categorias", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await salvarCategoria(undefined, form({ name: "Projeto especial" }))).toEqual({ error: "Só administradores podem alterar isso." });
  });
});

describe("rastreio no razão", () => {
  it('fatura com opção "Sul" gera linhas do razão com a mesma opção', async () => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument(
      {
        type: "INVOICE",
        contactId: cliente.id,
        issueDate: today(),
        dueDate: today(),
        taxMode: "NONE",
        lines: [
          { description: "Venda Sul", quantity: 1, unitPrice: 10_000, tracking1Id: sul.id, tracking2Id: comercial.id },
          { description: "Venda Norte", quantity: 1, unitPrice: 4_000, tracking1Id: norte.id },
        ],
      },
      "approve",
      "Teste",
    );
    const linhas = await prisma.documentLine.findMany({ where: { documentId: id }, orderBy: { position: "asc" } });
    expect(linhas.map((l) => [l.tracking1Id, l.tracking2Id])).toEqual([
      [sul.id, comercial.id],
      [norte.id, null],
    ]);
    const razao = await prisma.journalLine.findMany({ where: { documentId: id, credit: { gt: 0 } } });
    expect(razao.map((l) => [l.credit, l.tracking1Id, l.tracking2Id]).sort()).toEqual(
      [
        [10_000, sul.id, comercial.id],
        [4_000, norte.id, null],
      ].sort(),
    );
  });

  it("lançamento manual grava o rastreio de cada linha", async () => {
    await comoUsuario("FINANCEIRO");
    const [a, b] = await prisma.account.findMany({ where: { type: "EXPENSE" }, take: 2 });
    const fd = form({ date: "2026-11-06", narration: "Rateio rastreado", intent: "post" });
    for (const [acc, d, c, t1] of [[a.id, "50,00", "", sul.id], [b.id, "", "50,00", ""]]) {
      fd.append("accountId", acc);
      fd.append("debit", d);
      fd.append("credit", c);
      fd.append("lineDesc", "");
      fd.append("tracking1Id", t1);
      fd.append("tracking2Id", "");
    }
    await destinoDoRedirect(salvarLancamento(undefined, fd));
    const j = await prisma.journal.findFirstOrThrow({ where: { narration: "Rateio rastreado" }, include: { lines: true } });
    expect(j.lines.find((l) => l.debit > 0)?.tracking1Id).toBe(sul.id);
    expect(j.lines.find((l) => l.credit > 0)?.tracking1Id).toBeNull();
  });

  it("conciliação Criar leva o rastreio para a conta escolhida", async () => {
    const banco = await prisma.bankAccount.findFirstOrThrow();
    const linha = await prisma.statementLine.create({ data: { bankAccountId: banco.id, date: today(), payee: "Frete", amount: -2_500 } });
    const conta = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" } });
    await reconcileCreate(linha.id, { accountId: conta.id, description: "Frete", tracking1Id: norte.id, tracking2Id: comercial.id });
    const l = await prisma.statementLine.findUniqueOrThrow({ where: { id: linha.id }, include: { journal: { include: { lines: true } } } });
    const despesa = l.journal!.lines.find((x) => x.accountId === conta.id)!;
    expect([despesa.tracking1Id, despesa.tracking2Id]).toEqual([norte.id, comercial.id]);
    expect(l.journal!.lines.find((x) => x.accountId !== conta.id)!.tracking1Id).toBeNull();
  });

  it("ledgerRows filtra por opção de rastreio", async () => {
    const sulRows = await ledgerRows({ tracking1Id: sul.id });
    expect(sulRows.length).toBeGreaterThan(0);
    const ids = await prisma.journalLine.findMany({ where: { tracking1Id: sul.id, journal: { status: "POSTED" } } });
    expect(sulRows.length).toBe(ids.length);
    const ambos = await ledgerRows({ tracking1Id: sul.id, tracking2Id: comercial.id });
    expect(ambos.reduce((s, r) => s + r.credit, 0)).toBe(10_000);
  });
});
