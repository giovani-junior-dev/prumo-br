// Spec 13, frente A (vendas): repasse cobrado duas vezes (Z1, CP18).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { convertDocument, linhasDaOrigemParaFatura, saveDocument, voidDocument, type DocumentInput } from "@/lib/servicos/documentos";
import { copiarDocumento, gerarRecorrentes } from "@/lib/servicos/vendas";
import { addDays, today } from "@/lib/contabil/datas";
import { adicionarAFatura } from "@/lib/servicos/faturaveis";
import { cliente, faturaMista, linhaFaturavel, linhasDe } from "./zero-vendas-apoio";
import { comoUsuario } from "./sessao";

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("Z1 (CP18): repasse não é cobrado duas vezes ao voltar para fatura", () => {
  it("a cópia para orçamento e nota de crédito guarda que a linha veio de repasse já cobrado", async () => {
    const { origem, fatId } = await faturaMista();
    for (const alvo of ["QUOTE", "CREDIT_NOTE"] as const) {
      const copia = await copiarDocumento(fatId, alvo, "Teste");
      const linhas = await linhasDe(copia);
      expect(linhas.map((l) => l.repasseOrigem)).toEqual(["", `LINHA:${origem.id}`]);
    }
  });

  it("fatura → orçamento → fatura (converter): a despesa sai da nova fatura, com aviso, e segue presa à original", async () => {
    const { origem, fatId } = await faturaMista();
    const orc = await copiarDocumento(fatId, "QUOTE", "Teste");
    const nova = await convertDocument(orc, "INVOICE", "Teste");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id: nova }, include: { lines: true, history: true } });
    expect(doc.lines.map((l) => l.description)).toEqual(["Consultoria"]);
    expect(doc.total).toBe(doc.lines.reduce((s, l) => s + l.lineAmount + l.taxAmount, 0));
    expect(doc.total).toBeLessThan(4_000);
    expect(doc.history.map((h) => h.action)).toContain("Despesa repassada fora da fatura");
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: origem.id } })).billedInvoiceId).toBe(fatId);
  });

  it("fatura → orçamento → fatura (copiar) e fatura → nota → fatura: a despesa não entra de novo", async () => {
    const { origem, fatId } = await faturaMista();
    for (const meio of ["QUOTE", "CREDIT_NOTE"] as const) {
      const intermediario = await copiarDocumento(fatId, meio, "Teste");
      const nova = await copiarDocumento(intermediario, "INVOICE", "Teste");
      const doc = await prisma.document.findUniqueOrThrow({ where: { id: nova }, include: { lines: true, history: true } });
      expect(doc.lines.map((l) => l.description)).toEqual(["Consultoria"]);
      expect(doc.history.map((h) => h.action)).toContain("Despesa repassada fora da fatura");
    }
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: origem.id } })).billedInvoiceId).toBe(fatId);
  });

  it("orçamento só com despesa repassada não vira fatura: recusa com o motivo", async () => {
    const cli = await cliente();
    const origem = await linhaFaturavel(cli.id);
    const fatId = await adicionarAFatura(cli.id, [`LINHA:${origem.id}`], 0, "Teste");
    const orc = await copiarDocumento(fatId, "QUOTE", "Teste");
    await expect(convertDocument(orc, "INVOICE", "Teste")).rejects.toThrow("só tem despesas repassadas");
    await expect(copiarDocumento(orc, "INVOICE", "Teste")).rejects.toThrow("só tem despesas repassadas");
    expect((await prisma.document.findUniqueOrThrow({ where: { id: orc } })).status).toBe("DRAFT");
  });

  it("editar o orçamento copiado mantém a marca da linha de repasse", async () => {
    const { origem, fatId } = await faturaMista();
    const orc = await copiarDocumento(fatId, "QUOTE", "Teste");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id: orc }, include: { lines: { orderBy: { position: "asc" } } } });
    await saveDocument(
      {
        id: orc,
        type: "QUOTE",
        contactId: doc.contactId,
        issueDate: doc.issueDate,
        dueDate: doc.dueDate,
        taxMode: "EXCLUSIVE",
        lines: doc.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice + 100, repasseOrigem: l.repasseOrigem })),
      } as DocumentInput,
      "draft",
      "Teste",
    );
    expect((await linhasDe(orc)).map((l) => l.repasseOrigem)).toEqual(["", `LINHA:${origem.id}`]);
  });
});

describe("Z1, revisão: recorrência, fatura original anulada e editor aberto do orçamento", () => {
  it("B1: fatura com despesa repassada não pode ser marcada como recorrente", async () => {
    const { cli, fatId } = await faturaMista();
    const [l] = (await linhasDe(fatId)).filter((x) => x.repasseOrigem);
    await expect(
      saveDocument(
        { type: "INVOICE", contactId: cli.id, issueDate: today(), dueDate: today(), taxMode: "EXCLUSIVE", recurring: true, frequency: "MENSAL", lines: [{ description: l.description, quantity: 1, unitPrice: l.unitPrice, repasseOrigem: l.repasseOrigem }] } as DocumentInput,
        "draft",
        "Teste",
      ),
    ).rejects.toThrow("recorrente");
  });

  it("B1: modelo recorrente antigo com repasse gera a fatura sem a despesa, com aviso", async () => {
    const { fatId } = await faturaMista();
    const ontem = addDays(today(), -1);
    await prisma.document.update({ where: { id: fatId }, data: { recurring: true, frequency: "MENSAL", nextRunDate: ontem, recurringAction: "DRAFT" } });
    try {
      const numero = (await prisma.document.findUniqueOrThrow({ where: { id: fatId } })).number;
      const r = await gerarRecorrentes(today());
      expect(r.erros.filter((e) => e.includes(numero))).toEqual([]);
      const gerada = await prisma.document.findFirstOrThrow({ where: { generatedFromId: fatId }, include: { lines: true, history: true } });
      expect(gerada.lines.map((x) => x.description)).toEqual(["Consultoria"]);
      expect(gerada.history.map((h) => h.action)).toContain("Despesa repassada fora da fatura");
    } finally {
      await prisma.document.update({ where: { id: fatId }, data: { recurring: false, nextRunDate: null } });
    }
  });

  it("S3: com a fatura original anulada, o aviso diz que a despesa voltou ao 'a faturar' (não que já foi cobrada)", async () => {
    const { origem, fatId } = await faturaMista();
    const orc = await copiarDocumento(fatId, "QUOTE", "Teste");
    await voidDocument(fatId, "Teste");
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: origem.id } })).billedInvoiceId).toBeNull();
    const nova = await convertDocument(orc, "INVOICE", "Teste");
    const aviso = await prisma.history.findFirstOrThrow({ where: { documentId: nova, action: "Despesa repassada fora da fatura" } });
    expect(aviso.detail).toContain("voltou ao \"a faturar\"");
    expect(aviso.detail).not.toContain("já cobrada");
  });

  it("S3: com a fatura original valendo, o aviso diz em qual fatura a despesa já foi cobrada", async () => {
    const { fatId } = await faturaMista();
    const numero = (await prisma.document.findUniqueOrThrow({ where: { id: fatId } })).number;
    const nova = await copiarDocumento(await copiarDocumento(fatId, "QUOTE", "Teste"), "INVOICE", "Teste");
    const aviso = await prisma.history.findFirstOrThrow({ where: { documentId: nova, action: "Despesa repassada fora da fatura" } });
    expect(aviso.detail).toContain(`já cobrada em ${numero}`);
  });

  it("C4: fatura nova aberta do orçamento no editor tira a linha de repasse e recusa orçamento só de repasse", async () => {
    const { fatId } = await faturaMista();
    const misto = await linhasDaOrigemParaFatura(await copiarDocumento(fatId, "QUOTE", "Teste"));
    expect(misto.linhas.map((l) => l.description)).toEqual(["Consultoria"]);
    expect(misto.aviso).toContain("não entraram");
    const cli = await cliente();
    const so = await linhaFaturavel(cli.id);
    const soRepasse = await copiarDocumento(await adicionarAFatura(cli.id, [`LINHA:${so.id}`], 0, "Teste"), "QUOTE", "Teste");
    await expect(linhasDaOrigemParaFatura(soRepasse)).rejects.toThrow("só tem despesas repassadas");
  });
});
